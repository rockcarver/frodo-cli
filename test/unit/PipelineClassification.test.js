import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';

/**
 * How .github/workflows/pipeline.yml uses the classifier (the rules themselves
 * are tested in ClassifyChanges.test.js). The `Detect code changes` step and
 * the `Test gate` step are real bash, so this runs them: the first against a
 * stand-in for the `gh` CLI, the second with every combination of job results
 * that matters. Plus the facts about the file that a ruleset or a record
 * depends on. Nothing here talks to GitHub.
 *
 * Wired in docs/PIPELINE.md ("Detect code changes", "Validate guidance",
 * "Test gate"); core 0012 and core 0016 say why.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github/workflows/pipeline.yml'), 'utf8');
const CLASSIFIER = path.join(ROOT, '.github/scripts/classify-changes.sh');

const describeIfBash = process.platform === 'win32' ? describe.skip : describe;

/** The `run: |` block of the step that follows `marker`, dedented. */
function stepRun(marker) {
  const lines = WORKFLOW.split('\n');
  const at = lines.findIndex((l) => l.includes(marker));
  if (at < 0) throw new Error(`no step with ${marker}`);
  const runAt = lines.findIndex((l, i) => i > at && /^\s+run: \|\s*$/.test(l));
  const indent = lines[runAt].match(/^\s*/)[0].length;
  const body = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() !== '' && line.match(/^\s*/)[0].length <= indent) break;
    body.push(line.trim() === '' ? '' : line.slice(indent + 2));
  }
  return body.join('\n');
}

/** The lines of one job, from its key to the next job. */
function job(id) {
  const lines = WORKFLOW.split('\n');
  const at = lines.findIndex((l) => l === `  ${id}:`);
  if (at < 0) throw new Error(`no job ${id}`);
  const next = lines.findIndex((l, i) => i > at && /^ {2}[a-z][a-z0-9-]*:/.test(l));
  return lines.slice(at, next < 0 ? undefined : next).join('\n');
}

describe('pipeline.yml facts that rulesets and records rely on', () => {
  it('keeps the required checks under their names', () => {
    expect(job('build')).toContain("name: 'Build'");
    expect(job('test-gate')).toContain("name: 'Test gate'");
    expect(job('linux-x64-binary-release')).toContain('linux-x64-binary-release');
    expect(job('changes')).toContain("name: 'Detect code changes'");
  });

  it('has no paths-ignore on the pull_request trigger (a skipped required check never merges)', () => {
    const on = WORKFLOW.slice(WORKFLOW.indexOf('  pull_request:'), WORKFLOW.indexOf('  push:'));
    expect(on).not.toMatch(/^\s*paths(-ignore)?:/m);
  });

  it('exports both answers of the classifier from the changes job', () => {
    const changes = job('changes');
    expect(changes).toContain('code: ${{ steps.classify.outputs.code }}');
    expect(changes).toContain('guidance: ${{ steps.classify.outputs.guidance }}');
  });

  it('reads the classifier from the base commit of the pull request, not its head', () => {
    const run = stepRun('id: classify');
    expect(run).toContain('classify-changes.sh?ref=${BASE_SHA}');
    expect(job('changes')).toContain('BASE_SHA: ${{ github.event.pull_request.base.sha }}');
    // no checkout of the pull request in this job: its script must not run
    expect(job('changes')).not.toContain('actions/checkout');
  });

  it('runs the guidance job only when no code changed and guidance did, on the PR head', () => {
    const guidance = job('guidance');
    expect(guidance).toContain("name: 'Validate guidance'");
    expect(guidance).toContain('needs: [changes]');
    expect(guidance).toContain(
      "if: needs.changes.outputs.code == 'false' && needs.changes.outputs.guidance == 'true'"
    );
    expect(guidance).toContain('ref: ${{ github.event.pull_request.head.sha }}');
    expect(guidance).toContain('run: npm run test:guidance');
  });

  it('gives the guidance job a read-only token, because it runs the pull request\'s own code', () => {
    expect(job('guidance')).toMatch(/permissions:\n {6}contents: read\n/);
    expect(job('guidance')).not.toContain('write');
    expect(job('guidance')).not.toContain('id-token');
  });

  it('makes the gate wait for the guidance job', () => {
    expect(job('test-gate')).toMatch(/needs: \[build, changes, test, test-refresh, guidance\]/);
    expect(job('test-gate')).toContain('if: ${{ !cancelled() }}');
  });

  it('has the guidance script that the job runs, listing tests that exist', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.scripts['test:guidance']).toBe('node tools/run-guidance-tests.mjs');
    const tool = fs.readFileSync(path.join(ROOT, 'tools/run-guidance-tests.mjs'), 'utf8');
    const listed = [...tool.matchAll(/'(test\/[^']+\.test\.js)'/g)].map((m) => m[1]);
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.filter((t) => !fs.existsSync(path.join(ROOT, t)))).toEqual([]);
  });
});

/**
 * The `test` job runs the Jest suites in SHARDS shards, one runner each
 * (`jest --shard=i/N`, balanced by tools/TimingSequencer.cjs). A matrix cannot
 * read `env`, so the list of shards and the number the Jest step divides by are
 * written twice, and nothing else would notice them drifting apart: a shard
 * that no job runs silently drops its share of the suites, and a job whose
 * shard is larger than the count fails only on that runner. The required checks
 * do not name these jobs; `Test gate` reads their combined result.
 * docs/PIPELINE.md, "Test" and "Test gate".
 */
describe('pipeline.yml splits the test job into shards', () => {
  const topEnv = WORKFLOW.slice(WORKFLOW.indexOf('\nenv:\n'), WORKFLOW.indexOf('\npermissions:\n'));
  const shardsDeclared = [...topEnv.matchAll(/^ {2}SHARDS: (\S+)\s*$/gm)].map((m) => m[1]);
  const SHARDS = Number(shardsDeclared[0]);
  const test = job('test');
  const strategy = test.slice(test.indexOf('    strategy:'), test.indexOf('    steps:'));
  const step = (name) => steps('test').find((text) => text.split('\n')[0].trim() === `- name: ${name}`);
  const jestStep = () => step('CLI Tests');

  it('declares the number of shards once, as a whole number of 2 or more, in the workflow env', () => {
    expect(shardsDeclared).toHaveLength(1);
    expect(Number.isInteger(SHARDS)).toBe(true);
    expect(SHARDS).toBeGreaterThanOrEqual(2);
    expect(WORKFLOW.match(/^\s+SHARDS:/gm)).toHaveLength(1);
  });

  it('lists exactly the shards 1 to SHARDS in the matrix of the test job', () => {
    const listed = [...strategy.matchAll(/^ {8}shard: \[([^\]]*)\]\s*$/gm)];
    expect(listed).toHaveLength(1);
    const shards = listed[0][1].split(',').map((n) => Number(n.trim()));
    expect(shards).toEqual(Array.from({ length: SHARDS }, (_, i) => i + 1));
  });

  it('does not take a shard out of the matrix by an exclude, or add one by an include', () => {
    expect(strategy).not.toMatch(/^\s+(exclude|include):/m);
  });

  it('reports every red shard (fail-fast is false)', () => {
    expect(strategy).toMatch(/^ {6}fail-fast: false\s*$/m);
    expect(strategy).not.toMatch(/fail-fast: true/);
  });

  it('hands the Jest step its shard and the same number of shards as the matrix has', () => {
    const jest = jestStep();
    expect(jest).toContain('run: npm run test:binary -- ');
    expect(jest).toContain('--shard=${{ matrix.shard }}/${{ env.SHARDS }}');
    expect(jest).toContain('--json --outputFile=jest-shard-${{ matrix.shard }}.json');
    // no second, hand-written count that could differ from the env one
    expect(jest).not.toMatch(/matrix\.shard \}\}\/\d/);
    expect(jest.match(/--shard=/g)).toHaveLength(1);
  });

  it('lets only the Jest step decide the result: it is not skipped, not allowed to fail', () => {
    const jest = jestStep();
    expect(jest).toBeDefined();
    expect(jest).not.toMatch(/^\s+if:/m);
    expect(jest).not.toContain('continue-on-error');
    // no other shell than the default one (which stops at the first failure)
    expect(jest).not.toMatch(/^\s+shell:/m);
  });

  it('runs exactly one command in the Jest step, so that nothing is appended that hides its exit code', () => {
    // `|| true`, `; true`, `|| exit 0`, `set +e` and a second line would all
    // turn a red shard green. The command is compared as a whole on purpose.
    const run = jestStep().match(/^\s+run: (.*)$/m)[1];
    expect(run).toBe(
      'npm run test:binary -- --shard=${{ matrix.shard }}/${{ env.SHARDS }} --json --outputFile=jest-shard-${{ matrix.shard }}.json'
    );
    expect(jestStep().match(/^\s+run:/gm)).toHaveLength(1);
  });

  it('does not let the job as a whole pass when a shard fails (no continue-on-error on the job, whatever its value)', () => {
    // At job level a failed job reaches `needs.test.result` as success. The
    // steps have their own `continue-on-error` (eight spaces), the job has none.
    expect(test).not.toMatch(/^ {4}continue-on-error:/m);
  });

  it('ends a hung shard after a time that no healthy shard comes near (timeout-minutes between 20 and 45)', () => {
    // The slowest of 32 shard jobs took 13.1 minutes; GitHub's default is 360,
    // and a hung shard keeps `Test gate` and the release path pending that long.
    const limit = test.match(/^ {4}timeout-minutes: (\d+)\s*$/m);
    expect(limit).not.toBeNull();
    expect(Number(limit[1])).toBeGreaterThanOrEqual(20);
    expect(Number(limit[1])).toBeLessThanOrEqual(45);
  });

  it('runs the version check on every shard, because every shard builds its own binary', () => {
    expect(step('Build SEA binary')).toContain('npm run build:binary');
    expect(step('Version Test')).toContain('./dist-sea/frodo -v');
    expect(step('Version Test')).not.toMatch(/^\s+if:/m);
  });

  it('reports and uploads after a red shard too, under names that differ per shard, without deciding the result', () => {
    const summary = step('Summary of this shard');
    expect(summary).toContain('if: always()');
    expect(summary).toContain('continue-on-error: true');
    expect(summary).toContain('node tools/jest-shard-summary.mjs jest-shard-${{ matrix.shard }}.json');
    expect(summary).toContain('>> "$GITHUB_STEP_SUMMARY"');
    const upload = step('Upload the Jest result of this shard');
    expect(upload).toContain('if: always()');
    expect(upload).toContain('continue-on-error: true');
    expect(upload).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40} # v\d+\.\d+\.\d+$/m);
    expect(upload).toMatch(/^ {10}name: jest-results-.*shard-\$\{\{ matrix\.shard \}\}\s*$/m);
    expect(upload).toContain('jest-shard-${{ matrix.shard }}.json');
    expect(upload).toContain('retention-days: 14');
    // the same version of the action as every other upload in the file
    const versions = new Set([...WORKFLOW.matchAll(/uses: actions\/upload-artifact@(\S+)/g)].map((m) => m[1]));
    expect(versions.size).toBe(1);
  });

  it('replaces the artifact of a shard that is run again (the action refuses an existing name by default)', () => {
    // "Re-run failed jobs" repeats one shard inside the same run: without
    // overwrite its upload fails (hidden by continue-on-error) and the red
    // attempt's file stays instead of the green one.
    expect(step('Upload the Jest result of this shard')).toMatch(/^ {10}overwrite: true\s*$/m);
  });

  it('gives the summary and the upload the file that the sequencer writes for this shard', () => {
    const planned = jestStep().match(/^ {10}TIMING_SEQUENCER_REPORT: (.+?)\s*$/m);
    expect(planned).not.toBeNull();
    expect(planned[1]).toBe('jest-shard-${{ matrix.shard }}-plan.json');
    expect(step('Summary of this shard')).toContain(` ${planned[1]} >>`);
    expect(step('Upload the Jest result of this shard')).toMatch(
      new RegExp(`^ {12}${planned[1].replace(/[.${}]/g, '\\$&')}\\s*$`, 'm')
    );
  });

  it('starts the shards together (max-parallel would run them one after the other)', () => {
    expect(strategy).not.toMatch(/max-parallel/);
  });

  it('keeps the job name, its needs and its condition, and the gate and the binary job keep waiting for it', () => {
    expect(test).toContain("name: 'Test'");
    expect(test).toContain('needs: [build, changes]');
    // the whole line: `... || true` would run the tests for every pull request
    expect(test).toMatch(/^ {4}if: needs\.changes\.outputs\.code == 'true' && github\.head_ref != 'automated\/lockfile-refresh'\s*$/m);
    expect(test).toContain('node-version: [26]');
    expect(job('test-gate')).toContain("result='${{ needs.test.result }}'");
    expect(job('test-gate')).toMatch(/needs: \[build, changes, test, test-refresh, guidance\]/);
    expect(job('test-gate')).toContain("name: 'Test gate'");
    expect(job('test-gate')).toContain('if: ${{ !cancelled() }}');
    // the five binary jobs (the release path and the gate's check) wait for every shard too
    for (const id of [
      'macos-intel-binary-release',
      'macos-arm64-binary-release',
      'linux-x64-binary-release',
      'linux-arm64-binary-release',
      'windows-x64-binary-release',
    ]) {
      expect(job(id)).toContain('needs: [build, test]');
    }
    // besides the gate only the condition of the linux-x64 binary job reads the result of the test job
    expect(WORKFLOW.match(/needs\.test\./g)).toHaveLength(3);
    expect(job('linux-x64-binary-release').match(/needs\.test\.result/g)).toHaveLength(2);
  });

  it('keeps the sequencer, the file it reads and its base class where the Jest step expects them', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.jest.testSequencer).toBe('<rootDir>/tools/TimingSequencer.cjs');
    expect(fs.existsSync(path.join(ROOT, 'tools/TimingSequencer.cjs'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'test/jest-timings.json'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'tools/jest-shard-summary.mjs'))).toBe(true);
  });
});

describe('the concurrency block of pipeline.yml', () => {
  // A newer run cancels the run that it supersedes (same event, same ref), on a
  // pull request and on main. A dispatch (a release, or `ci-only` by hand) is
  // never cancelled: its event name keeps it out of the group of a push or a
  // pull request, and a second dispatch on the same ref waits behind the
  // running one. docs/PIPELINE.md, "Triggers".
  const block = WORKFLOW.match(/^concurrency:\n((?: {2}.+\n)+)/m)?.[1] ?? '';
  const line = (key) => block.match(new RegExp(`^ {2}${key}: (.+)$`, 'm'))?.[1];

  /** Fills in a line like Actions does. The expressions of these two lines are plain JavaScript over `github`. */
  const fill = (text, github) =>
    text.replace(/\$\{\{\s*(.+?)\s*\}\}/g, (_, expression) => String(vm.runInNewContext(expression, { github })));
  const run = (event_name, ref, run_id) => ({ event_name, ref, run_id });
  const group = (github) => fill(line('group'), github);
  const cancels = (github) => fill(line('cancel-in-progress'), github);

  const MAIN = 'refs/heads/main';
  const PR = (n) => `refs/pull/${n}/merge`;

  it('has a group and cancel-in-progress, and nothing else', () => {
    expect(block.split('\n').filter(Boolean).map((l) => l.trim().split(':')[0])).toEqual(['group', 'cancel-in-progress']);
  });

  it('cancels the earlier run of a pull request when a newer one starts for it', () => {
    expect(cancels(run('pull_request', PR(7), 1))).toBe('true');
    expect(group(run('pull_request', PR(7), 1))).toBe(group(run('pull_request', PR(7), 2)));
  });

  it('cancels the earlier run for main when a newer push starts', () => {
    expect(cancels(run('push', MAIN, 1))).toBe('true');
    expect(group(run('push', MAIN, 1))).toBe(group(run('push', MAIN, 2)));
  });

  it('keeps the runs of different pull requests, and of a pull request and a push, apart', () => {
    expect(group(run('pull_request', PR(7), 1))).not.toBe(group(run('pull_request', PR(8), 1)));
    expect(group(run('pull_request', MAIN, 1))).not.toBe(group(run('push', MAIN, 1)));
  });

  it('never cancels a dispatch, and keeps it out of the group of a push or a pull request', () => {
    expect(cancels(run('workflow_dispatch', MAIN, 1))).toBe('false');
    expect(group(run('workflow_dispatch', MAIN, 1))).not.toBe(group(run('push', MAIN, 1)));
    expect(group(run('workflow_dispatch', PR(7), 1))).not.toBe(group(run('pull_request', PR(7), 1)));
  });

  it('puts two dispatches on one ref in one group, so that the second waits for the first', () => {
    expect(group(run('workflow_dispatch', MAIN, 1))).toBe(group(run('workflow_dispatch', MAIN, 2)));
    expect(group(run('workflow_dispatch', MAIN, 1))).not.toBe(group(run('workflow_dispatch', 'refs/heads/other', 1)));
    // the run id is not part of any group: it would let two releases run side by side
    expect(line('group')).not.toContain('run_id');
  });

  it('is decided for every event that starts the pipeline', () => {
    // `cancel-in-progress` is true for every event but a dispatch, so an event
    // added to `on:` later (a schedule, a release, a merge group) would be
    // cancelled by a newer run without anybody having decided that. When this
    // fails, look at the group and at `cancel-in-progress` for the new event,
    // change them if it must not be cancelled, and add the event here.
    const on = WORKFLOW.match(/^on:\n((?:(?: {2}.*)?\n)+)/m)?.[1] ?? '';
    const events = on.split('\n').map((l) => l.match(/^ {2}(\w+):/)?.[1]).filter(Boolean);
    expect(events).toEqual(['pull_request', 'push', 'workflow_dispatch']);
  });
});

/** The entries of `paths-ignore` under the push trigger (comments left out). */
function pushIgnored() {
  const push = WORKFLOW.slice(WORKFLOW.indexOf('  push:'), WORKFLOW.indexOf('  workflow_dispatch:'));
  return push
    .slice(push.indexOf('paths-ignore:'))
    .split('\n')
    .map((l) => l.match(/^\s+- '(.+)'\s*$/)?.[1])
    .filter(Boolean);
}

/** Whether a `paths-ignore` pattern covers a file, with the two wildcards pipeline.yml uses: `*` stays in a folder, `**` crosses them. */
function ignoredOnPush(file) {
  return pushIgnored().some((pattern) => {
    const wildcards = { '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*' };
    const source = pattern
      .split(/(\*\*\/|\*\*|\*)/)
      .map((part) => wildcards[part] ?? part.replace(/[.+^${}()|[\]\\]/g, '\\$&'))
      .join('');
    return new RegExp(`^${source}$`).test(file);
  });
}

describe('the push trigger of pipeline.yml', () => {
  // What an update of the Issue Concierge changes: the pin, the files of its
  // own folder, the compiled lock data, scripts, workflow sources and locks.
  const CONCIERGE_FILES = [
    '.github/issue-concierge.yml',
    '.github/issue-concierge/related-repos.md',
    '.github/aw/actions-lock.json',
    '.github/scripts/commands.mjs',
    '.github/workflows/commands.yml',
    '.github/workflows/plan-worker.md',
    '.github/workflows/plan-worker.lock.yml',
  ];

  it('does not start the pipeline for a push of the Issue Concierge files alone', () => {
    expect(CONCIERGE_FILES.filter((f) => !ignoredOnPush(f))).toEqual([]);
  });

  // The rest of what the classifier calls non-code: agent entry points and the
  // other Markdown files of the root, the licence, skills, instruction files,
  // the generated rule files of Claude Code, issue and pull request templates,
  // the Record Keeper's pin and kit, and the repository settings. MIGRATION.md
  // is not here: tests read it, so the classifier calls it code (below).
  const OTHER_NON_CODE_FILES = [
    'AGENTS.md',
    'CLAUDE.md',
    'CHANGELOG.md',
    'SECURITY.md',
    'LICENSE',
    '.claude/skills/release-the-cli/SKILL.md',
    '.claude/rules/tests.instructions.md',
    '.github/ISSUE_TEMPLATE/issue-report.md',
    '.github/PULL_REQUEST_TEMPLATE/skill.md',
    '.github/PULL_REQUEST_TEMPLATE.md',
    '.github/pull_request_template.md',
    '.github/instructions/tests.instructions.md',
    '.github/record-keeper.yml',
    '.github/record-keeper/record-keeper.mjs',
    '.github/CODEOWNERS',
    '.github/dependabot.yml',
    '.github/copilot-instructions.md',
  ];

  it('does not start the pipeline for a push of the other non-code files alone', () => {
    expect(OTHER_NON_CODE_FILES.filter((f) => !ignoredOnPush(f))).toEqual([]);
  });

  it('keeps the earlier entries: documentation and the pipeline itself', () => {
    for (const file of ['docs/PIPELINE.md', 'README.md', 'CODE_OF_CONDUCT.md', '.github/workflows/pipeline.yml']) {
      expect(ignoredOnPush(file)).toBe(true);
    }
  });

  it('still starts it for code, the classifier and files in a deeper folder', () => {
    const mustRun = [
      'package.json',
      'package-lock.json',
      'src/cli/frodo.ts',
      '.github/scripts/classify-changes.sh',
      '.github/workflows/nested/commands.yml',
      '.github/scripts/nested/commands.mjs',
      // `*.md` stays in the root folder, as the classifier's does
      'test/unit/notes.md',
      'src/cli/notes.md',
      'Dockerfile',
      'tools/run-guidance-tests.mjs',
    ];
    expect(mustRun.filter(ignoredOnPush)).toEqual([]);
  });

  describeIfBash('against the classifier', () => {
    function classify(files) {
      const run = spawnSync('bash', [CLASSIFIER], { input: files.map((f) => `${f}\n`).join(''), encoding: 'utf8' });
      return run.stdout.trim().split('\n');
    }

    // The pull request judged these files as not code and skipped its long tests;
    // the push may only skip what that judgement allows, or it hides work. A
    // guidance file is allowed: its pull request ran `Validate guidance`, and
    // docs/decisions/ is ignored on push through docs/** in the same way. The
    // `**/` patterns match in any folder, so the classifier (root files only)
    // does not speak for them.
    it('ignores only what the classifier calls not code', () => {
      const patterns = pushIgnored().filter((p) => !p.startsWith('**/'));
      expect(patterns.length).toBeGreaterThan(0);
      for (const pattern of patterns) {
        const sample = pattern.replace('**', 'deeper/example').replace('*', 'example');
        expect({ sample, answer: classify([sample])[0] }).toEqual({ sample, answer: 'code=false' });
      }
    });

    it('calls every file named above that it ignores not code', () => {
      for (const file of [...CONCIERGE_FILES, ...OTHER_NON_CODE_FILES]) {
        expect({ file, answer: classify([file])[0] }).toEqual({ file, answer: 'code=false' });
      }
    });

    // `*.md`, `docs/**` and `**/README.md` cannot leave single files out (a
    // negation is not allowed in `paths-ignore`), so the push also ignores the
    // documents that tests read, which the classifier counts as code. Their pull
    // request ran the long tests; the push after the merge does not repeat
    // them, as for pipeline.yml. These are the files known to be in that case.
    it('ignores some files that the classifier calls code, because their pull request ran the tests', () => {
      const ignoredAsCode = [
        'MIGRATION.md',
        'docs/BROWSER_LOGIN.md',
        'docs/ESV_PLACEHOLDER_RECOVERY.md',
        'docs/SECURITY_WORKFLOW.md',
        '.github/README.md',
        '.github/workflows/pipeline.yml',
      ];
      for (const file of ignoredAsCode) {
        expect({ file, ignored: ignoredOnPush(file), answer: classify([file])[0] }).toEqual({
          file,
          ignored: true,
          answer: 'code=true',
        });
      }
    });
  });
});

describeIfBash('Test gate step', () => {
  const script = stepRun('name: Fail if any test matrix leg did not succeed');

  function gate({ build = 'success', changes = 'success', code, guidanceNeeded = 'false', test, refresh = 'skipped', headRef = 'some-branch', guidance }) {
    const values = {
      'needs.build.result': build,
      'needs.changes.result': changes,
      'needs.changes.outputs.code': code,
      'needs.changes.outputs.guidance': guidanceNeeded,
      'needs.test.result': test,
      'needs.test-refresh.result': refresh,
      'needs.guidance.result': guidance,
    };
    const filled = script.replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_, expr) => {
      if (!(expr in values)) throw new Error(`the gate uses an expression this test does not set: ${expr}`);
      return values[expr];
    });
    // set in every case: CI runs these tests with the branch of its own pull request
    const env = { ...process.env, GITHUB_HEAD_REF: headRef };
    const result = spawnSync('bash', ['-e', '-c', filled], { encoding: 'utf8', env });
    return { ok: result.status === 0, out: result.stdout };
  }

  describe('a pull request with code', () => {
    it('passes when the tests passed and the guidance job was skipped', () => {
      expect(gate({ code: 'true', test: 'success', guidance: 'skipped' }).ok).toBe(true);
    });

    it.each(['failure', 'cancelled', 'skipped'])('fails when the tests %s', (test) => {
      expect(gate({ code: 'true', test, guidance: 'skipped' }).ok).toBe(false);
    });

    it('fails when the guidance job ran anyway, because the filter and the job disagree', () => {
      expect(gate({ code: 'true', test: 'success', guidance: 'success' }).ok).toBe(false);
    });
  });

  describe('a pull request of the lockfile refresh', () => {
    const run = { code: 'true', guidance: 'skipped', headRef: 'automated/lockfile-refresh', test: 'skipped' };

    it('passes when the job without the secret passed and the usual one was skipped', () => {
      expect(gate({ ...run, refresh: 'success' }).ok).toBe(true);
    });

    it.each(['failure', 'cancelled', 'skipped'])('fails when the job without the secret %s', (refresh) => {
      expect(gate({ ...run, refresh }).ok).toBe(false);
    });

    it('fails when the job with the secret ran on that branch', () => {
      expect(gate({ ...run, test: 'success', refresh: 'success' }).ok).toBe(false);
    });

    it('fails on any other branch when the job without the secret ran', () => {
      expect(gate({ code: 'true', test: 'success', refresh: 'success', guidance: 'skipped' }).ok).toBe(false);
    });
  });

  describe('a pull request without code or guidance files', () => {
    it('passes when the tests and the guidance job were skipped and Build passed', () => {
      expect(gate({ code: 'false', test: 'skipped', guidance: 'skipped' }).ok).toBe(true);
    });

    it.each(['failure', 'skipped', 'cancelled'])('fails when Build %s', (build) => {
      expect(gate({ build, code: 'false', test: 'skipped', guidance: 'skipped' }).ok).toBe(false);
    });

    it('fails when the tests ran although the filter said no code', () => {
      expect(gate({ code: 'false', test: 'success', guidance: 'skipped' }).ok).toBe(false);
    });

    it('fails when the guidance job ran although it was not needed', () => {
      expect(gate({ code: 'false', test: 'skipped', guidance: 'success' }).ok).toBe(false);
    });
  });

  describe('a pull request that only changes guidance files', () => {
    const needed = { code: 'false', guidanceNeeded: 'true', test: 'skipped' };

    it('passes when the guidance job succeeded and Build passed', () => {
      expect(gate({ ...needed, guidance: 'success' }).ok).toBe(true);
    });

    it.each(['failure', 'skipped', 'cancelled'])('fails when the guidance job %s', (guidance) => {
      const { ok, out } = gate({ ...needed, guidance });
      expect(ok).toBe(false);
      expect(out).toContain("Expected guidance result 'success'");
    });

    it('fails when Build did not pass, even if the guidance job did', () => {
      expect(gate({ ...needed, build: 'failure', guidance: 'success' }).ok).toBe(false);
    });
  });

  it('fails when change detection itself failed', () => {
    expect(gate({ changes: 'failure', code: '', test: 'skipped', guidance: 'skipped' }).ok).toBe(false);
  });
});

describeIfBash('Detect code changes step', () => {
  const script = stepRun('id: classify');
  let dir;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classify-step-'));
    fs.mkdirSync(path.join(dir, 'bin'));
    // A stand-in for `gh`: serves the classifier and the changed files, or fails.
    fs.writeFileSync(
      path.join(dir, 'bin/gh'),
      [
        '#!/usr/bin/env bash',
        'echo "$*" >> "$FAKE_GH_LOG"',
        'case "$*" in',
        '  *contents/.github/scripts/classify-changes.sh*) [ -n "${FAKE_SCRIPT:-}" ] || exit 1; cat "$FAKE_SCRIPT" ;;',
        '  *pulls/*/files*) [ -z "${FAKE_FILES_FAIL:-}" ] || exit 1; printf "%s\\n" "$FAKE_FILES" ;;',
        '  *) echo "unexpected gh call: $*" >&2; exit 2 ;;',
        'esac',
        '',
      ].join('\n'),
      { mode: 0o755 }
    );
    fs.writeFileSync(path.join(dir, 'garbage.sh'), 'echo "code=maybe"\n');
    fs.writeFileSync(path.join(dir, 'half.sh'), 'echo "code=false"\necho "guidance=maybe"\n');
    fs.writeFileSync(path.join(dir, 'fails.sh'), 'echo "code=false"\necho "guidance=false"\nexit 3\n');
  });

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  function classify({ event = 'pull_request', files = [], classifier = CLASSIFIER, filesFail = false }) {
    const out = path.join(dir, 'github-output');
    const log = path.join(dir, 'gh-calls');
    fs.writeFileSync(out, '');
    fs.writeFileSync(log, '');
    const result = spawnSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      env: {
        PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
        GH_TOKEN: 'token',
        EVENT: event,
        PR: '42',
        REPO: 'owner/repo',
        BASE_SHA: '0123abc',
        RUNNER_TEMP: dir,
        GITHUB_OUTPUT: out,
        FAKE_GH_LOG: log,
        FAKE_SCRIPT: classifier ?? '',
        FAKE_FILES: files.join('\n'),
        FAKE_FILES_FAIL: filesFail ? '1' : '',
      },
    });
    const answers = Object.fromEntries(
      fs
        .readFileSync(out, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split('='))
    );
    return { status: result.status, answers, calls: fs.readFileSync(log, 'utf8') };
  }

  const CODE = { code: 'true', guidance: 'false' };

  it('applies the classifier to the changed files of a pull request', () => {
    expect(classify({ files: ['docs/PIPELINE.md'] }).answers).toEqual({ code: 'false', guidance: 'false' });
    expect(classify({ files: ['docs/decisions/0001-x.md'] }).answers).toEqual({ code: 'false', guidance: 'true' });
    expect(classify({ files: ['docs/PIPELINE.md', 'src/app.ts'] }).answers).toEqual(CODE);
  });

  it('asks for the classifier at the base commit, and for the files of the pull request', () => {
    const { calls } = classify({ files: ['docs/PIPELINE.md'] });
    expect(calls).toContain('repos/owner/repo/contents/.github/scripts/classify-changes.sh?ref=0123abc');
    expect(calls).toContain('repos/owner/repo/pulls/42/files');
  });

  it('passes the previous name of a renamed file on', () => {
    const { calls } = classify({ files: ['docs/PIPELINE.md'] });
    expect(calls).toContain('.previous_filename');
  });

  it.each(['push', 'workflow_dispatch', 'release', 'schedule'])('is code for a %s event, without asking GitHub', (event) => {
    const { status, answers, calls } = classify({ event, files: ['docs/PIPELINE.md'] });
    expect(status).toBe(0);
    expect(answers).toEqual(CODE);
    expect(calls).toBe('');
  });

  it('is code when the base commit has no classifier yet', () => {
    expect(classify({ files: ['docs/PIPELINE.md'], classifier: null }).answers).toEqual(CODE);
  });

  it('is code when the list of changed files cannot be read', () => {
    expect(classify({ files: ['docs/PIPELINE.md'], filesFail: true }).answers).toEqual(CODE);
  });

  it.each(['garbage.sh', 'half.sh', 'fails.sh'])('is code when the classifier misbehaves (%s)', (name) => {
    expect(classify({ files: ['docs/PIPELINE.md'], classifier: path.join(dir, name) }).answers).toEqual(CODE);
  });

  it('is code when the pull request lists no files', () => {
    expect(classify({ files: [] }).answers).toEqual(CODE);
  });

  it('always writes both outputs, one line each', () => {
    const { status, answers } = classify({ files: ['AGENTS.md'] });
    expect(status).toBe(0);
    expect(Object.keys(answers)).toEqual(['code', 'guidance']);
  });
});

describeIfBash('tools/run-guidance-tests.mjs', () => {
  const TOOL = path.join(ROOT, 'tools/run-guidance-tests.mjs');
  const listed = [...fs.readFileSync(TOOL, 'utf8').matchAll(/'(test\/[^']+\.test\.js)'/g)].map((m) => m[1]);
  let dir;

  beforeAll(() => {
    // A copy of the tool in a throwaway checkout (the tool finds its root from
    // its own location) and a stand-in for `npx` that records how it is called.
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guidance-tool-'));
    fs.mkdirSync(path.join(dir, 'tools'));
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.copyFileSync(TOOL, path.join(dir, 'tools/run-guidance-tests.mjs'));
    fs.writeFileSync(
      path.join(dir, 'bin/npx'),
      '#!/usr/bin/env bash\necho "$*" > "$FAKE_NPX_LOG"\necho "$NODE_OPTIONS" >> "$FAKE_NPX_LOG"\nexit "${FAKE_NPX_STATUS:-0}"\n',
      { mode: 0o755 }
    );
  });

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const runTool = (status = '0') =>
    spawnSync('node', [path.join(dir, 'tools/run-guidance-tests.mjs')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
        FAKE_NPX_LOG: path.join(dir, 'npx-call'),
        FAKE_NPX_STATUS: status,
      },
    });

  const addTests = (names) => {
    for (const t of names) {
      fs.mkdirSync(path.dirname(path.join(dir, t)), { recursive: true });
      fs.writeFileSync(path.join(dir, t), '');
    }
  };

  it('fails, and says which, when a listed test file is missing, without running the others', () => {
    fs.rmSync(path.join(dir, 'test'), { recursive: true, force: true });
    addTests(listed.slice(1));
    const result = runTool();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(listed[0]);
    expect(fs.existsSync(path.join(dir, 'npx-call'))).toBe(false);
  });

  it('runs exactly the listed tests with jest and the settings the suite needs, and passes its status on', () => {
    addTests(listed);
    expect(runTool('0').status).toBe(0);
    const [args, nodeOptions] = fs.readFileSync(path.join(dir, 'npx-call'), 'utf8').split('\n');
    expect(args.split(' ')).toEqual(['jest', '--silent', ...listed]);
    expect(nodeOptions).toContain('--experimental-vm-modules');
    expect(runTool('7').status).toBe(7);
  });

  it('lists the tests that validate decision records and skills', () => {
    expect(listed).toEqual(expect.arrayContaining(['test/unit/DecisionRecords.test.js', 'test/unit/Skills.test.js']));
  });

  // A pull request that changes only .github/dependabot.yml or the auto-merge workflow runs `Validate guidance`
  // and nothing else (core 0023); without this test that job would not look at the policy at all.
  it('lists the test of the Dependabot policy, which the classifier sends guidance pull requests to', () => {
    expect(listed).toEqual(expect.arrayContaining(['test/unit/DependabotPolicy.test.js']));
  });
});

/** The steps of one job, each as its own text (a step starts at `      - `). */
function steps(id) {
  const out = [];
  for (const line of job(id).split('\n')) {
    if (/^ {6}- /.test(line)) out.push([line]);
    else if (out.length) out[out.length - 1].push(line);
  }
  return out.map((s) => s.join('\n'));
}

/** The job ids, in file order. */
function jobIds() {
  const afterJobs = WORKFLOW.slice(WORKFLOW.indexOf('\njobs:\n'));
  return afterJobs
    .split('\n')
    .filter((l) => /^ {2}[a-z][a-z0-9-]*:\s*$/.test(l))
    .map((l) => l.trim().slice(0, -1));
}

describe('pipeline.yml dry run (workflow_dispatch with dry-run = true)', () => {
  it('offers a boolean dry-run input that is off by default', () => {
    const input = WORKFLOW.slice(WORKFLOW.indexOf('      dry-run:'), WORKFLOW.indexOf('# Cancel superseded runs'));
    expect(input).toContain('type: boolean');
    expect(input).toContain('default: false');
  });

  it('pushes, tags and creates a GitHub release only when it is not a dry run', () => {
    const publishes = /git push|git tag|action-gh-release|gh release/;
    const unguarded = [];
    for (const id of jobIds()) {
      const jobGuarded = job(id).split('    steps:')[0].includes('!inputs.dry-run');
      for (const step of steps(id)) {
        if (publishes.test(step) && !jobGuarded && !step.includes('!inputs.dry-run')) {
          unguarded.push(`${id}: ${step.split('\n')[0].trim()}`);
        }
      }
    }
    expect(unguarded).toEqual([]);
  });

  it('hands the flag to the npm publish action, which then publishes nothing', () => {
    const publish = steps('npm-release').find((s) => s.includes('npm-trusted-publish-action'));
    expect(publish).toContain("dry-run: ${{ inputs.dry-run && 'true' || 'false' }}");
  });

  it('skips the Homebrew tap update, because a dry run creates no release zips to read', () => {
    expect(job('homebrew-formula-update')).toContain("&& !inputs.dry-run");
  });

  it('still builds, signs, smoke-tests and runs the release jobs, so the dry run proves them', () => {
    const jobGuard = (id) => job(id).split('    steps:')[0];
    for (const id of [
      'test-live',
      'macos-intel-binary-release',
      'macos-arm64-binary-release',
      'linux-x64-binary-release',
      'linux-arm64-binary-release',
      'windows-x64-binary-release',
      'npm-release',
      'release',
    ]) {
      expect(jobGuard(id)).not.toContain('dry-run');
    }
  });
});

/**
 * `ci-only` is how a maintainer starts the whole validation by hand (the build,
 * every test job, the live smoke test, the linux-x64 binary) for a change the
 * classifier skipped, or for `main`. It must publish nothing, and a dispatch
 * from the Actions page must not release by accident, so it is the default.
 * docs/PIPELINE.md, "Full CI by hand".
 */
describe('pipeline.yml ci-only (workflow_dispatch with release-type = ci-only)', () => {
  const input = WORKFLOW.slice(WORKFLOW.indexOf('      release-type:'), WORKFLOW.indexOf('      dry-run:'));

  it('offers ci-only as the first choice and as the default', () => {
    expect(input).toMatch(/options:\n\s+- ci-only\n/);
    expect(input).toContain("default: 'ci-only'");
  });

  it('keeps every release type that the release skill passes', () => {
    for (const type of ['prerelease', 'premajor', 'patch', 'minor', 'major']) {
      expect(input).toMatch(new RegExp(`\\n\\s+- ${type}\\n`));
    }
  });

  it('skips every job and step that is only for a dispatch when the type is ci-only', () => {
    const unguarded = WORKFLOW.split('\n')
      .filter((l) => /^\s+if:.*github\.event_name == 'workflow_dispatch'/.test(l))
      .filter((l) => !l.includes("inputs.release-type != 'ci-only'"));
    expect(unguarded).toEqual([]);
  });

  it('guards the same seven jobs that the release path is made of', () => {
    const guarded = jobIds().filter((id) =>
      job(id).split('    steps:')[0].includes("inputs.release-type != 'ci-only'")
    );
    expect(guarded).toEqual([
      'release',
      'npm-release',
      'homebrew-formula-update',
      'macos-intel-binary-release',
      'macos-arm64-binary-release',
      'linux-arm64-binary-release',
      'windows-x64-binary-release',
    ]);
  });

  it('runs the build, the tests and the live smoke test, as any other non-pull-request run does', () => {
    for (const id of ['build', 'test', 'test-live', 'test-gate', 'linux-x64-binary-release']) {
      expect(job(id).split('    steps:')[0]).not.toContain('ci-only');
    }
    expect(job('test-live').split('    steps:')[0]).toContain("github.event_name != 'pull_request'");
  });

  it('never hands ci-only to the version bump (it is not a release kind)', () => {
    const run = stepRun('id: release-type');
    expect(run).toContain('"ci-only"');
    expect(run).toContain('echo "value=prerelease"');
  });
});

/**
 * A release publishes what the dispatched ref contains, and core 0005 makes a
 * release a dispatch on `main`. Nothing in the release jobs checks the ref, so
 * a step of `build` (which every release job needs) in front of the checkout
 * refuses a real release from any other ref. Dry runs and `ci-only` publish
 * nothing and stay possible from a branch. docs/PIPELINE.md, "Dry run".
 */
describe('pipeline.yml refuses a release that is not dispatched from main', () => {
  const REFUSAL = 'Refuse a release that is not dispatched from main';
  const refusal = () => steps('build').find((s) => s.includes(`name: ${REFUSAL}`));

  /** Evaluates the `if:` of the refusal step for one run, with the few expression forms it may use. */
  function refuses({ event, ref, type, dry = false }) {
    const condition = refusal().match(/\n\s+if: (.+)\n/)[1];
    const values = { 'github.event_name': event, 'github.ref': ref, 'inputs.release-type': type, 'inputs.dry-run': dry };
    const js = condition.replace(/github\.event_name|github\.ref|inputs\.release-type|inputs\.dry-run/g, (name) => `values[${JSON.stringify(name)}]`);
    const leftover = js.replace(/values\["[a-z_.-]+"\]|'[^']*'|==|!=|&&|!|\s/g, '');
    if (leftover) throw new Error(`the condition uses something this test does not evaluate: ${leftover}`);
    // eslint-disable-next-line no-new-func
    return Boolean(new Function('values', `return ${js};`)(values));
  }

  it('comes before the checkout of the build job, so nothing is checked out, built or signed before it', () => {
    // Only the refusal of the lockfile refresh branch is in front of it.
    expect(steps('build')[1]).toBe(refusal());
    expect(steps('build')[2]).toContain('uses: actions/checkout@');
  });

  it('fails the job with a message that says what to do, and reads the ref from the environment', () => {
    const step = refusal();
    expect(step).toContain('exit 1');
    expect(step).toContain('--ref main');
    expect(step).toContain('DISPATCHED_REF: ${{ github.ref }}');
    expect(step).not.toMatch(/run: \|[\s\S]*\$\{\{/);
  });

  it.each(['prerelease', 'premajor', 'patch', 'minor', 'major'])(
    'refuses a real %s release from a branch, and from a tag',
    (type) => {
      expect(refuses({ event: 'workflow_dispatch', ref: 'refs/heads/feature', type })).toBe(true);
      expect(refuses({ event: 'workflow_dispatch', ref: 'refs/tags/v1.0.0', type })).toBe(true);
    }
  );

  it.each(['prerelease', 'premajor', 'patch', 'minor', 'major'])('lets a real %s release run from main', (type) => {
    expect(refuses({ event: 'workflow_dispatch', ref: 'refs/heads/main', type })).toBe(false);
  });

  it('lets a dry run and ci-only run from a branch, because they publish nothing', () => {
    expect(refuses({ event: 'workflow_dispatch', ref: 'refs/heads/feature', type: 'patch', dry: true })).toBe(false);
    expect(refuses({ event: 'workflow_dispatch', ref: 'refs/heads/feature', type: 'ci-only' })).toBe(false);
    expect(refuses({ event: 'workflow_dispatch', ref: 'refs/heads/feature', type: 'ci-only', dry: true })).toBe(false);
  });

  it('never touches a pull request or a push, whatever their ref is', () => {
    expect(refuses({ event: 'pull_request', ref: 'refs/pull/1/merge' })).toBe(false);
    expect(refuses({ event: 'push', ref: 'refs/heads/main' })).toBe(false);
  });

  it('is in front of every job that can release, because each of them needs the build job', () => {
    const releaseJobs = jobIds().filter((id) => job(id).split('    steps:')[0].includes("inputs.release-type != 'ci-only'"));
    expect(releaseJobs).toHaveLength(7);
    const withoutBuild = releaseJobs.filter((id) => !/needs:\s*\[[^\]]*\bbuild\b[^\]]*\]/.test(job(id).split('    steps:')[0]));
    expect(withoutBuild).toEqual([]);
  });
});

/**
 * The release publishes to npm first and the `Release` job pushes the version
 * commit afterwards. A push to the branch while the tests ran makes that push
 * fail with the package already published (npm refuses a second publish of the
 * version), so the first step of `npm-release` stops the run while nothing is
 * published yet. docs/PIPELINE.md, "Release".
 */
describe('the `npm-release` job', () => {
  const GUARD = 'Refuse to publish when the branch has moved';
  const DISPATCHED = '1111111111111111111111111111111111111111';
  const MOVED = '2222222222222222222222222222222222222222';

  /** The names (or actions) of the steps of a job, in order. */
  function stepNames(id) {
    return job(id)
      .split('\n')
      .filter((l) => /^ {6}- (name|uses): /.test(l))
      .map((l) => l.replace(/^ {6}- (name|uses): /, ''));
  }

  /** Runs the shell of the guard step with a stand-in for the `gh` CLI. */
  function runGuard({ branchAt, apiFails } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-guard-'));
    const calls = path.join(dir, 'calls.txt');
    const stub = apiFails
      ? `#!/bin/sh\necho "$@" >> "${calls}"\necho 'gh: HTTP 502' >&2\nexit 1\n`
      : `#!/bin/sh\necho "$@" >> "${calls}"\necho "${branchAt}"\n`;
    fs.writeFileSync(path.join(dir, 'gh'), stub, { mode: 0o755 });
    const result = spawnSync('bash', ['-c', stepRun(GUARD)], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_REPOSITORY: 'owner/repo',
        DISPATCHED_SHA: DISPATCHED,
        DISPATCHED_REF: 'refs/heads/main',
      },
    });
    const asked = fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '';
    fs.rmSync(dir, { recursive: true, force: true });
    return { ...result, asked };
  }

  it('asks whether the branch has moved, as its first step and before it publishes', () => {
    const names = stepNames('npm-release');
    expect(names[0]).toBe(GUARD);
    expect(names).toContain('Publish package');
    expect(names.indexOf(GUARD)).toBeLessThan(names.indexOf('Publish package'));
  });

  describeIfBash('the guard step', () => {
    it('lets the release go on when the branch is where it was dispatched from', () => {
      const result = runGuard({ branchAt: DISPATCHED });
      expect(result.status).toBe(0);
      expect(result.asked).toContain('repos/owner/repo/git/ref/heads/main');
    });

    it('stops the release when the branch has moved, and says nothing was published', () => {
      const result = runGuard({ branchAt: MOVED });
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('::error::');
      expect(result.stdout).toContain(MOVED);
      expect(result.stdout).toContain(DISPATCHED);
      expect(result.stdout).toContain('Nothing was published');
    });

    it('stops the release when the branch cannot be read (it fails closed)', () => {
      const result = runGuard({ apiFails: true });
      expect(result.status).not.toBe(0);
    });
  });
});

/**
 * The audit in the Build job only checks. `npm audit fix` rewrote the
 * lockfile inside the build, the artifact carried it, and the Release job
 * committed it to main, so the locked version of a dependency changed from
 * release to release. docs/PIPELINE.md, "Build".
 */
describe('the `Security Audit` of the `build` job', () => {
  it('checks at the critical level and never fixes', () => {
    // the comment above the step names the command; only a run line counts
    expect(WORKFLOW).not.toMatch(/^\s*run:.*npm audit fix/m);
    const lines = job('build').split('\n');
    const at = lines.findIndex((l) => l.trim() === '- name: Security Audit');
    expect(at).toBeGreaterThan(-1);
    expect(lines[at + 1].replace(/^\s*run:\s*/, '').trim()).toBe('npm audit --audit-level critical');
  });
});

/**
 * The `Proxy Tests` step of the live job runs the CLI through a squid proxy
 * (`HTTPS_PROXY`). Two commands that succeed prove nothing if the proxy
 * setting is ignored, so the step ends with a negative control: the same
 * command through a proxy nobody listens on must fail, and a success fails
 * the step. The step is real bash here, run the way GitHub runs `run:`
 * (`bash -eo pipefail`) against a stand-in for `frodo` that fails exactly when
 * its proxy is the closed port, as the real one does (ProxySupport.test.js
 * shows that for the built CLI). docs/PIPELINE.md, "Test"; frodo-lib#982.
 */
describe('the `Proxy Tests` step of the `test-live` job', () => {
  const STEP = 'name: Proxy Tests';
  const SQUID = 'http://127.0.0.1:3128';
  const DEAD = 'http://127.0.0.1:9';

  /** The lines of the step, from its name to the next step. */
  const stepText = () => {
    const lines = job('test-live').split('\n');
    const at = lines.findIndex((l) => l.includes(STEP));
    const next = lines.findIndex((l, i) => i > at && /^ {6}- /.test(l));
    return lines.slice(at, next < 0 ? undefined : next).join('\n');
  };

  it('keeps the squid service and sends the commands through it', () => {
    expect(job('test-live')).toContain('- 3128:3128');
    expect(stepText()).toContain(`HTTPS_PROXY: '${SQUID}'`);
  });

  it('runs after the direct commands, in the live job that does not run for pull requests', () => {
    const names = job('test-live')
      .split('\n')
      .filter((l) => /^ {6}- name: /.test(l))
      .map((l) => l.replace(/^ {6}- name: /, ''));
    expect(names.indexOf('Proxy Tests')).toBeGreaterThan(names.indexOf('Direct Tests'));
    expect(job('test-live')).toContain("if: github.event_name != 'pull_request'");
  });

  it('holds the negative control: the same command through the closed port, inside an if', () => {
    const script = stepRun(STEP);
    expect(script).toMatch(/^frodo conn save "\$FIDC_TENANT_URL" --no-log-api$/m);
    expect(script).toMatch(/^frodo info "\$FIDC_TENANT_URL"$/m);
    expect(script).toMatch(/^if HTTPS_PROXY=http:\/\/127\.0\.0\.1:9 frodo info "\$FIDC_TENANT_URL"; then$/m);
  });

  describeIfBash('as bash', () => {
    const script = stepRun(STEP);
    let dir;

    beforeAll(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-step-'));
      fs.mkdirSync(path.join(dir, 'bin'));
      // A stand-in for `frodo`: logs what it was asked and with which proxy,
      // and fails the way the real one does through a proxy that is not there.
      fs.writeFileSync(
        path.join(dir, 'bin/frodo'),
        [
          '#!/usr/bin/env bash',
          'echo "$1 ${HTTPS_PROXY:-}" >> "$FAKE_FRODO_LOG"',
          'case "$1" in',
          '  conn) exit "${FAKE_CONN_EXIT:-0}" ;;',
          '  info)',
          '    case "${HTTPS_PROXY:-}" in',
          `      ${DEAD}) exit "\${FAKE_DEAD_PROXY_EXIT:-1}" ;;`,
          '      *) exit "${FAKE_INFO_EXIT:-0}" ;;',
          '    esac ;;',
          'esac',
          'exit 2',
          '',
        ].join('\n'),
        { mode: 0o755 }
      );
    });

    afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

    function runStep(env = {}) {
      const log = path.join(dir, 'frodo-calls');
      fs.writeFileSync(log, '');
      const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
        encoding: 'utf8',
        env: {
          PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
          HTTPS_PROXY: SQUID,
          FIDC_TENANT_URL: 'https://tenant.example.invalid/am',
          FAKE_FRODO_LOG: log,
          ...env,
        },
      });
      return { ...result, calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) };
    }

    it('passes when the commands work through the proxy and fail through the closed port', () => {
      const result = runStep();
      expect(result.status).toBe(0);
      expect(result.calls).toEqual([`conn ${SQUID}`, `info ${SQUID}`, `info ${DEAD}`]);
      expect(result.stdout).toContain('as it must');
    });

    it('fails when the command succeeds through the closed port: the proxy setting is not honoured', () => {
      const result = runStep({ FAKE_DEAD_PROXY_EXIT: '0' });
      expect(result.status).toBe(1);
      expect(result.calls).toEqual([`conn ${SQUID}`, `info ${SQUID}`, `info ${DEAD}`]);
      expect(result.stdout).toContain('::error::');
      expect(result.stdout).toContain('closed port');
      expect(result.stdout).not.toContain('as it must');
    });

    it('fails, without the control, when the command does not work through the proxy', () => {
      const result = runStep({ FAKE_INFO_EXIT: '1' });
      expect(result.status).not.toBe(0);
      expect(result.calls).toEqual([`conn ${SQUID}`, `info ${SQUID}`]);
    });

    it('fails, without the control, when the connection cannot be saved', () => {
      const result = runStep({ FAKE_CONN_EXIT: '1' });
      expect(result.status).not.toBe(0);
      expect(result.calls).toEqual([`conn ${SQUID}`]);
    });

    it.each(['1', '2', '255'])('does not let the failure the control expects stop the step (exit code %s)', (code) => {
      const result = runStep({ FAKE_DEAD_PROXY_EXIT: code });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('as it must');
    });
  });
});

/**
 * The pull request of the lockfile refresh (.github/workflows/lockfile-refresh.yml)
 * brings dependency versions that nobody has looked at yet, and CI runs them.
 * Its run gets what a Dependabot pull request gets: no secret and a token that
 * only reads. A secret that a job refers to is sent to its runner whatever the
 * condition of the step, so no job that runs for that branch refers to one.
 * docs/PIPELINE.md, "Lockfile refresh".
 */
describe('pipeline.yml and the branch of the lockfile refresh', () => {
  const BRANCH = 'automated/lockfile-refresh';
  const header = (id) => job(id).split('    steps:')[0];
  /** A job without its comment lines: what GitHub reads. */
  const code = (id) => job(id).split('\n').filter((l) => !l.trim().startsWith('#')).join('\n');
  const runsForIt = (id) =>
    !header(id).includes("github.event_name == 'workflow_dispatch'") &&
    !header(id).includes("github.event_name != 'pull_request'") &&
    !header(id).includes(`github.head_ref != '${BRANCH}'`);

  it('is the branch that the refresh pushes', () => {
    const refresh = fs.readFileSync(path.join(ROOT, '.github/workflows/lockfile-refresh.yml'), 'utf8');
    expect(refresh).toContain(`branch='${BRANCH}'`);
  });

  it('gives no job that runs for it a secret', () => {
    const ids = jobIds().filter(runsForIt);
    expect(ids).toEqual(expect.arrayContaining(['changes', 'guidance', 'build', 'test-refresh', 'test-gate', 'linux-x64-binary-release']));
    expect(ids).not.toContain('test');
    expect(ids.filter((id) => /\bsecrets\s*[.[]/.test(code(id)))).toEqual([]);
  });

  it('gives every job that runs npm for it a token that only reads', () => {
    const npmJobs = jobIds().filter(runsForIt).filter((id) => /\bnpm (ci|i|run|test)\b/.test(code(id)));
    expect(npmJobs).toEqual(expect.arrayContaining(['guidance', 'build', 'test-refresh', 'linux-x64-binary-release']));
    const readsOnly = (id) => /\n {4}permissions:\n {6}contents: read\n(?! {6})/.test(job(id));
    expect(npmJobs.filter((id) => !readsOnly(id))).toEqual([]);
    expect(readsOnly('test')).toBe(true);
  });

  it('tests it with the suites of the test job, in the same shards', () => {
    const shards = (id) => job(id).match(/^ {8}shard: \[([^\]]*)\]/m)[1];
    expect(shards('test-refresh')).toBe(shards('test'));
    const JEST = 'run: npm run test:binary -- --shard=${{ matrix.shard }}/${{ env.SHARDS }}';
    expect(job('test')).toContain(JEST);
    for (const line of [JEST, 'run: npm ci', 'run: npm run build:binary', 'run: ./dist-sea/frodo -v']) {
      expect(job('test-refresh')).toContain(line);
    }
  });

  /** Evaluates the condition of the linux-x64 binary job. */
  function binaryRuns({ build = 'success', test, headRef = '' }) {
    const condition = header('linux-x64-binary-release').match(/\n {4}if: \$\{\{ (.+) \}\}\n/)[1];
    const values = { 'needs.build.result': build, 'needs.test.result': test, 'github.head_ref': headRef };
    const js = condition
      .replace('!cancelled()', 'true')
      .replace(/needs\.build\.result|needs\.test\.result|github\.head_ref/g, (name) => `values[${JSON.stringify(name)}]`);
    // eslint-disable-next-line no-new-func
    return Boolean(new Function('values', `return ${js};`)(values));
  }

  it('still builds the binary for it, and elsewhere only after the tests passed', () => {
    expect(binaryRuns({ test: 'success' })).toBe(true);
    expect(binaryRuns({ test: 'skipped', headRef: BRANCH })).toBe(true);
    expect(binaryRuns({ test: 'skipped', headRef: 'some-branch' })).toBe(false);
    expect(binaryRuns({ test: 'skipped' })).toBe(false);
    expect(binaryRuns({ test: 'failure', headRef: BRANCH })).toBe(false);
    expect(binaryRuns({ test: 'success', build: 'failure' })).toBe(false);
  });

  it('puts no job that a release needs behind the job that every other run skips', () => {
    const others = jobIds().filter((id) => id !== 'test-gate' && id !== 'test-refresh');
    expect(others.filter((id) => code(id).split('    steps:')[0].includes('test-refresh'))).toEqual([]);
  });

  describe('a run on the branch that is not a pull request', () => {
    const REFUSAL = 'Refuse a run on the lockfile refresh branch that is not a pull request';
    const refusal = () => steps('build').find((s) => s.includes(`name: ${REFUSAL}`));
    const ref = `refs/heads/${BRANCH}`;

    /** Evaluates the `if:` of the refusal step for one run. */
    function refuses(values) {
      const condition = refusal().match(/\n\s+if: (.+)\n/)[1];
      const js = condition.replace(/github\.event_name|github\.ref/g, (name) => `values[${JSON.stringify(name)}]`);
      const leftover = js.replace(/values\["[a-z_.]+"\]|'[^']*'|==|!=|&&|\s/g, '');
      if (leftover) throw new Error(`the condition uses something this test does not evaluate: ${leftover}`);
      return Boolean(new Function('values', `return ${js};`)(values));
    }

    it('fails in the first step of the build job', () => {
      expect(steps('build')[0]).toBe(refusal());
      expect(refusal()).toContain('exit 1');
      expect(refusal()).not.toContain('continue-on-error');
      expect(header('build')).not.toContain('continue-on-error');
    });

    it.each(['push', 'workflow_dispatch'])('refuses a %s on the branch', (event) => {
      expect(refuses({ 'github.event_name': event, 'github.ref': ref })).toBe(true);
    });

    it('lets its pull request, and every run of another ref, through', () => {
      expect(refuses({ 'github.event_name': 'pull_request', 'github.ref': 'refs/pull/1/merge' })).toBe(false);
      expect(refuses({ 'github.event_name': 'push', 'github.ref': 'refs/heads/main' })).toBe(false);
      expect(refuses({ 'github.event_name': 'workflow_dispatch', 'github.ref': 'refs/heads/main' })).toBe(false);
      expect(refuses({ 'github.event_name': 'workflow_dispatch', 'github.ref': 'refs/heads/feature' })).toBe(false);
    });

    it('leaves no job with a secret or an id-token that runs when the build job failed', () => {
      const needs = (id) => {
        const found = header(id).match(/^ {4}needs:\s*(\[[^\]]*\]|[a-z0-9-]+)/m);
        return found ? found[1].match(/[a-z0-9-]+/g) : [];
      };
      // A job is skipped when a job it needs failed or was skipped, unless its
      // own condition asks for the status (always, cancelled, failure).
      const skippedWithBuild = (id) =>
        !/^ {4}if:.*\b(always|cancelled|failure)\(\)/m.test(header(id)) &&
        needs(id).some((need) => need === 'build' || skippedWithBuild(need));
      // `release` and `npm-release` take the token of the workflow, which can write.
      const trusted = jobIds().filter((id) => /\bsecrets\s*[.[]/.test(code(id)) || id === 'npm-release');
      expect(trusted).toEqual(
        expect.arrayContaining(['test', 'test-live', 'release', 'npm-release', 'macos-intel-binary-release', 'macos-arm64-binary-release'])
      );
      expect(trusted.filter((id) => !skippedWithBuild(id))).toEqual([]);
    });
  });
});
