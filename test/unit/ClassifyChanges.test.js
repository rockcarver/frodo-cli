import { describe, expect, it } from '@jest/globals';
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * The classifier behind the `Detect code changes` job (.github/scripts/
 * classify-changes.sh): which pull requests skip the long test matrix, which
 * run only the fast `guidance` job, and which need everything. The rule that
 * matters most is that it can only ever skip work, never hide it, so most
 * cases here are paths that must count as code. A path that moves between the
 * lists in the script needs its case moved here too (docs/PIPELINE.md).
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SCRIPT = path.join(ROOT, '.github/scripts/classify-changes.sh');
const LIMIT = 3000;

// The script is bash; a Windows checkout without bash cannot run these.
const describeIfBash = process.platform === 'win32' ? describe.skip : describe;

/** Runs the script with the given lines on stdin and parses `key=value` output. */
function run(input) {
  const result = spawnSync('bash', [SCRIPT], { input, encoding: 'utf8' });
  const lines = result.stdout.split('\n').filter((l) => l !== '');
  return { status: result.status, stderr: result.stderr, lines };
}

/** `classify(['a', 'b'])` is what the pipeline pipes in: one name per line. */
function classify(files) {
  const { status, lines, stderr } = run(files.map((f) => `${f}\n`).join(''));
  expect(stderr).toBe('');
  expect(status).toBe(0);
  expect(lines.map((l) => l.split('=')[0])).toEqual(['code', 'guidance']);
  const out = Object.fromEntries(lines.map((l) => l.split('=')));
  return { code: out.code, guidance: out.guidance };
}

const NON_CODE_ONLY = { code: 'false', guidance: 'false' };
const GUIDANCE_ONLY = { code: 'false', guidance: 'true' };
const CODE = { code: 'true', guidance: 'false' };

describeIfBash('classify-changes.sh', () => {
  it('prints exactly the two lines code= and guidance=, in that order', () => {
    const { status, lines } = run('docs/PIPELINE.md\n');
    expect(status).toBe(0);
    expect(lines).toEqual(['code=false', 'guidance=false']);
  });

  describe('files that cannot change what the test jobs build or test', () => {
    it.each([
      'docs/PIPELINE.md',
      'docs/images/flow.gif',
      'docs/nested/deeper/page.md',
      'README.md',
      'CHANGELOG.md',
      'CODE_OF_CONDUCT.md',
      'SECURITY.md',
      'LICENSE',
      '.github/ISSUE_TEMPLATE/bug.yml',
      // nothing builds or reads the pull request templates or the pin of the Record Keeper
      '.github/PULL_REQUEST_TEMPLATE/skill.md',
      '.github/PULL_REQUEST_TEMPLATE.md',
      '.github/pull_request_template.md',
      '.github/record-keeper.yml',
      // only the three guides that a test reads are code (below); the other pages of docs/ are not,
      // and neither is a page of the same name in a deeper folder
      'docs/BUILD-ENV.md',
      'docs/SECURITY_WORKFLOW.md.bak',
      'docs/BROWSER_LOGIN_md', // and so is the dot of the four documents that are code
      'docs/nested/MIGRATION.md',
      'docs/nested/ESV_PLACEHOLDER_RECOVERY.md',
      '.github/issue-concierge/scope.md',
      '.github/aw/actions-lock.json',
      '.github/issue-concierge.yml',
      '.github/scripts/janitor.mjs',
      '.github/workflows/janitor.yml',
      '.github/workflows/plan-worker.lock.yml',
      '.github/workflows/plan-worker.md',
      '.github/CODEOWNERS',
      '.github/copilot-instructions.md',
    ])('%s is not code', (file) => {
      expect(classify([file])).toEqual(NON_CODE_ONLY);
    });
  });

  describe('files that a guidance test reads', () => {
    it.each([
      'docs/decisions/0001-realm-picker.md',
      'docs/decisions/README.md',
      'docs/decisions/template.md',
      'AGENTS.md',
      'CLAUDE.md',
      'docs/CONTRIBUTE.md',
      '.claude/skills/add-a-cli-command/SKILL.md',
      '.claude/skills/review-a-copilot-pr/mutation-check.py',
      '.github/instructions/tests.instructions.md',
      // the generated twins of the instruction files (core 0026): ClaudeRules.test.js compares them
      '.claude/rules/tests.instructions.md',
      '.claude/rules/cli-commands.instructions.md',
      // the Record Keeper kit and its settings: DecisionRecords.test.js runs the kit's validate
      '.github/record-keeper/record-keeper.mjs',
      '.github/record-keeper/settings.yml',
      // the Dependabot policy (core 0023): its tests read dependabot.yml
      '.github/dependabot.yml',
      '.github/workflows/dependabot-auto-merge.yml',
    ])('%s needs the guidance job and not the test matrix', (file) => {
      expect(classify([file])).toEqual(GUIDANCE_ONLY);
    });
  });

  describe('files that count as code', () => {
    it.each([
      'src/cli/journey/journey-list.ts',
      'src/app.ts',
      'test/unit/Skills.test.js',
      'test/e2e/mocks/journey_1/recording.har',
      'tools/run-guidance-tests.mjs',
      'scripts/build-sea.mjs',
      // the test of the Dependabot policy is not on the non-code list: Test runs it
      'test/unit/DependabotPolicy.test.js',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'Dockerfile',
      'eslint.config.mjs',
      'notes.txt',
      // the pipeline and the classifier decide what judges a pull request
      '.github/workflows/pipeline.yml',
      '.github/scripts/classify-changes.sh',
      '.github/scripts/classify-changes.test.sh',
      // documents that tests of the Test job read: a pull request that changes one runs them. The
      // guidance job runs no build and cannot stand in
      'MIGRATION.md', // ServiceDeleteHelp.test.js, UnresolvedEsvOption.test.js and about twenty more
      'docs/BROWSER_LOGIN.md', // AccessCommandAreas.test.js
      'docs/ESV_PLACEHOLDER_RECOVERY.md', // EsvPlaceholderRecoveryGuide.test.js
      'docs/SECURITY_WORKFLOW.md', // SecurityWorkflowHelp.test.js
      // the README of .github is read by SecurityWorkflowHelp.test.js (the `frodo security` row), so it
      // stays code: it is not a Markdown file of the root
      '.github/README.md',
      // look-alikes of the new non-code and guidance paths: only the exact names count
      '.claude/rules.json',
      '.claude/rulesets/a.md',
      '.claude/rule/a.md',
      'x/.claude/rules/a.md',
      '.github/PULL_REQUEST_TEMPLATES/a.md',
      '.github/PULL_REQUEST_TEMPLATE.md.bak',
      '.github/record-keeper.mjs',
      '.github/record-keeper.yaml',
      '.github/record-keeper.yml.bak',
      '.github/record-keeper_yml', // the dot of the names above is a dot
      '.github/PULL_REQUEST_TEMPLATE_md',
      '.github/pull_request_template_md',
      'x/.github/record-keeper/a.mjs',
      'sub/MIGRATION.md',
      'MIGRATION.mdx',
      'MIGRATION.md.bak',
      // .gitattributes decides how files are checked out (frodo-lib keeps its golden files byte for
      // byte with it), so it stays code in both repositories
      '.gitattributes',
      // anything not named on the lists, however docs-like it looks
      '.claude/settings.json',
      '.claude/commands/review.md',
      '.github/workflows/steps/build.sh',
      '.github/workflows/nested/deeper.yml',
      '.github/ISSUE_TEMPLATE.md/extra.ts',
      // look-alikes of the two Dependabot files: only the exact names are guidance
      '.github/dependabot.yml.bak',
      '.github/dependabot.yaml',
      '.github/dependabot/dependabot.yml',
      '.github/workflows/dependabot-auto-merge.yml.bak',
      '.github/workflows/nested/dependabot-auto-merge.yml',
      'sub/.github/dependabot.yml',
      'LICENSE.js',
      'LICENSEX/payload.js',
      'docs',
      'sub/docs/page.md',
      'sub/README.md',
      'sub/AGENTS.md',
      'decisions/0001-x.md',
    ])('%s is code', (file) => {
      expect(classify([file])).toEqual(CODE);
    });

    it('treats a path with spaces like any other', () => {
      expect(classify(['docs/my notes.md'])).toEqual(NON_CODE_ONLY);
      expect(classify(['src/my file.ts'])).toEqual(CODE);
    });
  });

  describe('pull requests that mix files', () => {
    it('is code when one file is code, even next to guidance and docs', () => {
      expect(classify(['docs/PIPELINE.md', 'src/app.ts'])).toEqual(CODE);
      expect(classify(['AGENTS.md', 'src/app.ts'])).toEqual(CODE);
      expect(classify(['src/app.ts', 'docs/decisions/0001-x.md'])).toEqual(CODE);
    });

    it('is code when the pipeline or the classifier is among the files', () => {
      expect(classify(['AGENTS.md', '.github/workflows/pipeline.yml'])).toEqual(CODE);
      expect(
        classify(['docs/decisions/0001-x.md', '.github/scripts/classify-changes.sh'])
      ).toEqual(CODE);
    });

    it('needs the guidance job when guidance and docs change together', () => {
      expect(
        classify(['docs/PIPELINE.md', '.claude/skills/x/SKILL.md', '.github/workflows/janitor.yml'])
      ).toEqual(GUIDANCE_ONLY);
    });

    it('needs the guidance job for the Dependabot files, alone or next to docs and guidance', () => {
      expect(classify(['.github/dependabot.yml', '.github/workflows/dependabot-auto-merge.yml'])).toEqual(GUIDANCE_ONLY);
      expect(classify(['docs/PIPELINE.md', '.github/dependabot.yml'])).toEqual(GUIDANCE_ONLY);
      expect(classify(['.github/workflows/dependabot-auto-merge.yml', 'README.md'])).toEqual(GUIDANCE_ONLY);
    });

    it('is code when a test of the Dependabot policy changes with its files', () => {
      expect(classify(['.github/dependabot.yml', 'test/unit/DependabotPolicy.test.js'])).toEqual(CODE);
      expect(classify(['.github/workflows/dependabot-auto-merge.yml', 'package.json'])).toEqual(CODE);
    });

    it('is code when a document that a test reads changes, next to docs and guidance', () => {
      for (const file of ['MIGRATION.md', 'docs/BROWSER_LOGIN.md', 'docs/ESV_PLACEHOLDER_RECOVERY.md', 'docs/SECURITY_WORKFLOW.md']) {
        expect(classify([file, 'docs/PIPELINE.md'])).toEqual(CODE);
        expect(classify([file, 'AGENTS.md'])).toEqual(CODE);
        expect(classify([file, '.claude/rules/tests.instructions.md'])).toEqual(CODE);
      }
    });

    it('needs the guidance job for the rule files and the kit of the Record Keeper, alone or next to docs', () => {
      expect(classify(['.claude/rules/tests.instructions.md', '.github/instructions/tests.instructions.md'])).toEqual(GUIDANCE_ONLY);
      expect(classify(['.github/record-keeper.yml', '.github/record-keeper/record-keeper.mjs', '.github/workflows/records-audit.yml'])).toEqual(GUIDANCE_ONLY);
      expect(classify(['docs/PIPELINE.md', '.github/record-keeper/settings.yml'])).toEqual(GUIDANCE_ONLY);
    });

    it('needs nothing extra for the pin of the Record Keeper and the pull request templates', () => {
      expect(classify(['.github/record-keeper.yml', '.github/PULL_REQUEST_TEMPLATE.md', 'README.md'])).toEqual(NON_CODE_ONLY);
    });

    it('is code when the README of .github changes with guidance or docs', () => {
      expect(classify(['.github/README.md', 'docs/PIPELINE.md'])).toEqual(CODE);
      expect(classify(['.github/README.md', '.claude/rules/tests.instructions.md'])).toEqual(CODE);
    });

    it('needs nothing extra for docs, workflows and scripts that no test reads', () => {
      expect(
        classify(['docs/PIPELINE.md', 'README.md', '.github/workflows/janitor.yml', '.github/scripts/janitor.mjs'])
      ).toEqual(NON_CODE_ONLY);
    });

    it('counts a duplicate name once and in either order', () => {
      expect(classify(['AGENTS.md', 'AGENTS.md'])).toEqual(GUIDANCE_ONLY);
      expect(classify(['src/app.ts', 'AGENTS.md'])).toEqual(classify(['AGENTS.md', 'src/app.ts']));
    });
  });

  describe('renamed files list their previous name too', () => {
    it('is code when a code file is renamed into docs', () => {
      expect(classify(['docs/old-code.md', 'src/cli/old.ts'])).toEqual(CODE);
    });

    it('is code when a docs file is renamed into code', () => {
      expect(classify(['src/cli/new.ts', 'docs/old.md'])).toEqual(CODE);
    });

    it('is code when a document that a test reads is moved or renamed, whichever name it has', () => {
      expect(classify(['docs/archive/ESV_PLACEHOLDER_RECOVERY.md', 'docs/ESV_PLACEHOLDER_RECOVERY.md'])).toEqual(CODE);
      expect(classify(['docs/ESV_PLACEHOLDER_RECOVERY.md', 'docs/old-recovery.md'])).toEqual(CODE);
      expect(classify(['docs/MIGRATION.md', 'MIGRATION.md'])).toEqual(CODE);
    });

    it('needs the guidance job when a record or skill moves between folders', () => {
      expect(
        classify(['.claude/skills/new/SKILL.md', '.claude/skills/old/SKILL.md'])
      ).toEqual(GUIDANCE_ONLY);
      expect(classify(['docs/archive/0001-x.md', 'docs/decisions/0001-x.md'])).toEqual(GUIDANCE_ONLY);
    });
  });

  describe('fail safe', () => {
    it('is code for an empty list', () => {
      expect(run('').lines).toEqual(['code=true', 'guidance=false']);
    });

    it('is code for a list of blank lines only', () => {
      expect(run('\n\n  \n').lines).toEqual(['code=true', 'guidance=false']);
    });

    it('ignores blank lines between names', () => {
      expect(run('docs/a.md\n\n  \ndocs/b.md\n').lines).toEqual(['code=false', 'guidance=false']);
    });

    it('does not need a trailing newline', () => {
      expect(run('docs/a.md').lines).toEqual(['code=false', 'guidance=false']);
    });

    const names = (n) => Array.from({ length: n }, (_, i) => `docs/page-${i}.md`);

    it(`accepts ${LIMIT - 1} names and treats ${LIMIT} or more as unknown, so as code`, () => {
      expect(classify(names(LIMIT - 1))).toEqual(NON_CODE_ONLY);
      expect(classify(names(LIMIT))).toEqual(CODE);
      expect(classify(names(LIMIT + 1))).toEqual(CODE);
    });

    it('counts previous names toward the limit, because they are lines too', () => {
      const pairs = Array.from({ length: LIMIT / 2 }, (_, i) => [`docs/new-${i}.md`, `docs/old-${i}.md`]).flat();
      expect(classify(pairs)).toEqual(CODE);
    });

    it('does not report guidance for a list that may be cut short', () => {
      expect(classify(['AGENTS.md', ...names(LIMIT)])).toEqual(CODE);
    });
  });
});
