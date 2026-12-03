import { afterAll, describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

/**
 * Two checks keep the decision records of this repository, each for its own
 * folder (docs/decisions/README.md):
 *
 * - docs/decisions/ is checked by Record Keeper. Its check of a pull request,
 *   `Records integrity`, judges what a change does to the records; the first
 *   describe below runs its `validate` on the folder as it is, as a ratchet
 *   with a baseline. That covers the file names and numbers, the front matter,
 *   the status values, the sections, the length, the credentials and e-mail
 *   addresses, and the index of the README.
 * - docs/decisions/core/ holds the core records, the decisions that bind more
 *   than one repository, kept as the same file in each of them (core 0029).
 *   Record Keeper leaves that folder alone (`shared-folder: core` and
 *   `shared-changes: allow` in .github/record-keeper/settings.yml), so the
 *   describes of the core records below are its only check.
 *
 * The entry points that lead to the records (AGENTS.md and CLAUDE.md), the
 * links to the records from everywhere else and the wording that links the
 * rule of the kit and core 0029 instead of restating them are not records of
 * this folder, and stay here too. It does not judge what a decision says.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, 'docs/decisions');
const MAX_LINES = 60;
const KEYS = ['status', 'date', 'decision-makers', 'applies-to', 'issues'];
const REQUIRED_KEYS = ['status', 'date', 'decision-makers'];
const STATUS = /^(proposed|accepted|rejected|deprecated|superseded by (\d{4}))$/;
const SECTIONS = [
  'Context and problem statement',
  'Decision',
  'Consequences',
  'Alternatives considered',
];
// Record Keeper: the program, and the settings file that names the folders it judges.
const KIT = path.join(ROOT, '.github/record-keeper/record-keeper.mjs');
const SETTINGS = path.join(ROOT, '.github/record-keeper/settings.yml');
// Core records (docs/decisions/core/): the same file serves every repository it binds.
const CORE_DIR = path.join(DIR, 'core');
const THIS_REPOSITORY = 'rockcarver/frodo-cli';
const CORE_KEYS = [...KEYS, 'repos'];
const CORE_REQUIRED_KEYS = [...REQUIRED_KEYS, 'repos'];
const CORE_SECTIONS = [...SECTIONS.slice(0, 3), 'Known deviations', SECTIONS[3]];

const read = (file, dir = DIR) => fs.readFileSync(path.join(dir, file), 'utf8');

/** Front matter of the small YAML subset the records use: `key: value` and `key:` followed by `  - item` lines. */
function parse(file, dir = DIR) {
  const text = read(file, dir);
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) return { file, text, error: 'no front matter' };
  const data = {};
  let key;
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-z-]+):\s*(.*)$/);
    const item = line.match(/^\s+-\s+(.+)$/);
    if (kv) {
      key = kv[1];
      data[key] = kv[2] === '' ? [] : kv[2];
    } else if (item && Array.isArray(data[key])) {
      data[key].push(item[1].trim());
    } else if (line.trim() !== '') {
      return { file, text, error: `cannot parse front matter line: ${line}` };
    }
  }
  const body = m[2];
  const title = (body.match(/^\s*# (.+)$/m) || [])[1];
  const headings = [...body.matchAll(/^## (.+)$/gm)].map((h) => h[1]);
  return { file, text, data, body, title, headings };
}

/** The temporary folders that the tests made, removed when the file is done. */
const made = [];
afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

describe('the records of docs/decisions (Record Keeper)', () => {
  /**
   * The problems that Record Keeper's `validate` reports for docs/decisions and
   * that are accepted until a record supersedes each of them: four records have
   * the status `deprecated`, so V-19 says that a record ends only by a
   * successor, and each still has its `decision-makers` as a single value, so
   * V-14 says that it must be a list. They were left as they were when Record
   * Keeper was adopted: any change to a deprecated record makes the pull
   * request check judge it by every rule, and V-19 then fails. A record that
   * supersedes one of them gives it the status `superseded by NNNN` and, in the
   * same pull request, the list form, and `validate` stops reporting both.
   *
   * This is a ratchet. The test fails on any problem that is not in this list,
   * and it fails as well when an entry of this list no longer occurs, so the
   * entries are removed in the pull request that supersedes their record and
   * the list only gets shorter. Never add an entry to make a run green.
   */
  const BASELINE = [
    'docs/decisions/0023-config-manager-has-its-own-layer-outside-ops.md: [V-14] has a key of the wrong kind (decision-makers must be a list)',
    'docs/decisions/0023-config-manager-has-its-own-layer-outside-ops.md: [V-19] has the status deprecated; a record ends only by a successor',
    'docs/decisions/0024-config-manager-logic-lives-in-the-cli.md: [V-14] has a key of the wrong kind (decision-makers must be a list)',
    'docs/decisions/0024-config-manager-logic-lives-in-the-cli.md: [V-19] has the status deprecated; a record ends only by a successor',
    'docs/decisions/0025-promote-compares-and-applies-configuration-in-the-cli.md: [V-14] has a key of the wrong kind (decision-makers must be a list)',
    'docs/decisions/0025-promote-compares-and-applies-configuration-in-the-cli.md: [V-19] has the status deprecated; a record ends only by a successor',
    'docs/decisions/0029-smaller-inconsistencies-with-the-documented-conventions.md: [V-14] has a key of the wrong kind (decision-makers must be a list)',
    'docs/decisions/0029-smaller-inconsistencies-with-the-documented-conventions.md: [V-19] has the status deprecated; a record ends only by a successor',
  ];

  /** The value of a single-valued key of the settings file of Record Keeper. */
  const setting = (key) => {
    const m = fs.readFileSync(SETTINGS, 'utf8').match(new RegExp(`^${key}:\\s*(\\S+)`, 'm'));
    if (!m) throw new Error(`${key} is not set in ${SETTINGS}`);
    return m[1];
  };

  /**
   * Runs `validate` of Record Keeper in `cwd` on the folder and the shared
   * folder that the settings name, and returns its problems, one for each line,
   * without the line that counts them.
   */
  function kitValidate(cwd) {
    const folder = setting('folder');
    const result = spawnSync(process.execPath, [KIT, 'validate', folder, '--shared-folder', setting('shared-folder')], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env },
    });
    const lines = `${result.stdout}${result.stderr}`.split(/\r?\n/).filter((l) => l !== '');
    const countLine = new RegExp(`^${folder}: \\d+ problems?$`);
    return {
      status: result.status,
      problems: lines.filter((l) => !countLine.test(l)),
      count: lines.find((l) => countLine.test(l)) ?? '',
    };
  }

  /** Splits the problems into those that the baseline does not hold and the entries of the baseline that did not occur. */
  function ratchet(problems, baseline) {
    const left = [...baseline];
    const added = [];
    for (const problem of problems) {
      const at = left.indexOf(problem);
      if (at < 0) added.push(problem);
      else left.splice(at, 1);
    }
    return { added, gone: left };
  }

  /** A copy of docs/decisions in a folder of its own, for a test that damages it. */
  function copyOfRecords(mutate = () => {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kit-decisions-'));
    made.push(root);
    fs.cpSync(DIR, path.join(root, setting('folder')), { recursive: true });
    mutate(root);
    return root;
  }

  it('the settings send docs/decisions to the kit and leave docs/decisions/core to the checks below', () => {
    expect(setting('folder')).toBe('docs/decisions');
    expect(setting('shared-changes')).toBe('allow');
    // The folder that the kit leaves alone is the one that the checks below judge.
    expect(path.relative(ROOT, CORE_DIR).split(path.sep).join('/')).toBe(`${setting('folder')}/${setting('shared-folder')}`);
  });

  it('the kit finds no problem in docs/decisions that the baseline does not hold', () => {
    const { status, problems, count } = kitValidate(ROOT);
    expect(count).toBe(`${setting('folder')}: ${problems.length} problem${problems.length === 1 ? '' : 's'}`);
    expect(status).toBe(problems.length === 0 ? 0 : 1);
    expect(ratchet(problems, BASELINE).added).toEqual([]);
  });

  it('every entry of the baseline is still a problem: remove it when its record is superseded', () => {
    const { problems } = kitValidate(ROOT);
    expect(ratchet(problems, BASELINE).gone).toEqual([]);
  });

  it('the ratchet reports a problem that is not in the baseline, and an entry that no longer occurs', () => {
    const extra = 'docs/decisions/0099-x.md: [V-24] does not start with a title';
    expect(ratchet([...BASELINE, extra], BASELINE)).toEqual({ added: [extra], gone: [] });
    expect(ratchet(BASELINE.slice(1), BASELINE)).toEqual({ added: [], gone: [BASELINE[0]] });
    // The same problem twice is one entry and one more problem.
    expect(ratchet([BASELINE[0], BASELINE[0]], [BASELINE[0]])).toEqual({ added: [BASELINE[0]], gone: [] });
    expect(ratchet(BASELINE, BASELINE)).toEqual({ added: [], gone: [] });
  });

  it('a record without a title is a new problem, and a baseline entry that the kit does not report is left over', () => {
    const whole = kitValidate(copyOfRecords());
    expect(ratchet(whole.problems, BASELINE)).toEqual({ added: [], gone: [] });

    const first = fs.readdirSync(DIR).find((f) => /^0001-.*\.md$/.test(f));
    const untitled = kitValidate(
      copyOfRecords((root) => {
        const file = path.join(root, setting('folder'), first);
        fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^# .*\n/m, ''));
      })
    );
    expect(untitled.status).toBe(1);
    const { added, gone } = ratchet(untitled.problems, BASELINE);
    expect(gone).toEqual([]);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/0001-.*\[V-24\]/);

    // An entry of the baseline whose problem the kit no longer reports.
    const vanished =
      'docs/decisions/0010-output-goes-through-console-and-colours-through-colortheme.md: [V-19] has the status deprecated; a record ends only by a successor';
    expect(ratchet(whole.problems, [...BASELINE, vanished]).gone).toEqual([vanished]);
  });
});

describe('entry points for every tool', () => {
  it('AGENTS.md points at the records and states that they bind', () => {
    const agents = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
    expect(agents).toContain('docs/decisions/README.md');
    expect(agents).toMatch(/accepted record is binding/i);
  });

  it('CLAUDE.md only imports AGENTS.md', () => {
    const claude = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');
    expect(claude.split('\n')).toContain('@AGENTS.md');
  });

  it('the template has the same sections', () => {
    const template = read('template.md');
    for (const section of SECTIONS) expect(template).toContain(`## ${section}`);
  });
});

describe('core decision records', () => {
  const coreFiles = fs.existsSync(CORE_DIR)
    ? fs
        .readdirSync(CORE_DIR)
        .filter((f) => f.endsWith('.md'))
        .sort()
    : [];
  const coreRecords = coreFiles.map((f) => parse(f, CORE_DIR));
  const coreByNumber = new Map(coreRecords.map((r) => [r.file.slice(0, 4), r]));

  it('has a core folder with at least one record', () => {
    expect(fs.existsSync(CORE_DIR)).toBe(true);
    expect(coreRecords.length).toBeGreaterThan(0);
  });

  it('names every file NNNN-short-title.md, numbered from 0001 without gaps', () => {
    const bad = coreFiles.filter((f) => !/^\d{4}-[a-z0-9]+(-[a-z0-9]+)*\.md$/.test(f));
    expect(bad).toEqual([]);
    expect(coreFiles.map((f) => Number(f.slice(0, 4)))).toEqual(
      coreFiles.map((_, i) => i + 1)
    );
  });

  describe.each(coreRecords)('core $file', (record) => {
    const { data } = record;
    const number = record.file.slice(0, 4);

    it('has parseable front matter with only known keys and the required ones', () => {
      expect(record.error).toBeUndefined();
      expect(Object.keys(data).filter((k) => !CORE_KEYS.includes(k))).toEqual([]);
      expect(CORE_REQUIRED_KEYS.filter((k) => !(k in data))).toEqual([]);
    });

    it('has a valid status; a superseded record points at a newer core record', () => {
      const m = String(data.status).match(STATUS);
      expect(m).not.toBeNull();
      if (m[2]) {
        expect(coreByNumber.has(m[2])).toBe(true);
        expect(Number(m[2])).toBeGreaterThan(Number(number));
      }
    });

    it('has a real date and a non-empty role in decision-makers', () => {
      const date = String(data.date);
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(date);
      expect(String(data['decision-makers']).trim()).not.toBe('');
    });

    it('lists the repositories it binds, this one among them, and issues as owner/repo#number', () => {
      expect(Array.isArray(data.repos)).toBe(true);
      expect(data.repos.length).toBeGreaterThan(0);
      for (const repo of data.repos) expect(repo).toMatch(/^[\w.-]+\/[\w.-]+$/);
      expect(data.repos).toContain(THIS_REPOSITORY);
      for (const issue of data.issues ?? []) {
        expect(issue).toMatch(/^[\w.-]+\/[\w.-]+#\d+$/);
      }
      // One file serves repositories with different layouts, so the globs are not checked against this tree.
      if ('applies-to' in data) expect(data['applies-to'].length).toBeGreaterThan(0);
    });

    it('has a title and the allowed sections in order, the first three required', () => {
      expect(record.title && record.title.trim()).toBeTruthy();
      expect(record.headings.slice(0, 3)).toEqual(CORE_SECTIONS.slice(0, 3));
      const order = record.headings.map((h) => CORE_SECTIONS.indexOf(h));
      expect(order.every((i) => i >= 0)).toBe(true);
      expect(order.every((i, n) => n === 0 || i > order[n - 1])).toBe(true);
    });

    it(`stays short (at most ${MAX_LINES} lines) and holds no e-mail address`, () => {
      expect(record.text.split('\n').length).toBeLessThanOrEqual(MAX_LINES);
      // Stricter than for the repository's own records: scoped package names such as `@scope/name` are not addresses.
      expect(record.text).not.toMatch(/\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i);
    });

    it('links only to files that exist', () => {
      const links = [...record.body.matchAll(/\]\(([^)\s]+)\)/g)]
        .map((m) => m[1])
        .filter((l) => !/^(https?:|mailto:|#)/.test(l))
        .map((l) => l.split('#')[0]);
      expect(links.filter((l) => !fs.existsSync(path.resolve(CORE_DIR, l)))).toEqual([]);
    });
  });

  describe('README "Core decisions" table', () => {
    const readme = read('README.md');
    const section = (readme.split(/^## Core decisions$/m)[1] ?? '').split(/^## /m)[0];
    const rows = section
      .split('\n')
      .filter((l) => /^\|\s*\[core \d{4}\]\(/.test(l))
      .map((l) => {
        const cells = l.split('|').slice(1, -1).map((c) => c.trim());
        const link = cells[0].match(/^\[core (\d{4})\]\(([^)]+)\)$/);
        return {
          number: link?.[1],
          target: link?.[2],
          title: cells[1],
          status: cells[2],
          appliesTo: cells[3],
          rule: cells[4],
        };
      });

    it('lists every core record exactly once, in order, and nothing else', () => {
      expect(rows.map((r) => r.target)).toEqual(coreFiles.map((f) => `core/${f}`));
      expect(rows.every((r, i) => r.number === coreFiles[i].slice(0, 4))).toBe(true);
    });

    it("shows each core record's title and status as the record says", () => {
      for (const record of coreRecords) {
        const row = rows.find((r) => r.target === `core/${record.file}`);
        expect(row.title).toBe(record.title.trim());
        expect(row.status).toBe(String(record.data.status));
      }
    });

    it('shows what each core record applies to, because the gates select records by it', () => {
      for (const record of coreRecords) {
        const row = rows.find((r) => r.target === `core/${record.file}`);
        const globs = record.data['applies-to'];
        if (globs) {
          for (const glob of globs) expect(row.appliesTo).toContain(`\`${glob}\``);
        } else {
          expect(row.appliesTo).toMatch(/repository-wide/i);
        }
      }
    });

    it('gives every row a one-sentence rule', () => {
      expect(rows.filter((r) => !r.rule || r.rule.length < 20)).toEqual([]);
    });
  });

  describe('the wording of the record rules links the kit and core 0029 (core 0029)', () => {
    const CORE_29 =
      '0029-core-decision-records-live-in-each-repository-outside-the-record-keeper-kit.md';
    const rule18 = fs.readFileSync(
      path.join(CORE_DIR, '0018-core-decision-records-are-kept-in-each-repository.md'),
      'utf8'
    );
    const rule29 = fs.readFileSync(path.join(CORE_DIR, CORE_29), 'utf8');
    const readme = fs.readFileSync(path.join(DIR, 'README.md'), 'utf8');
    const section = (name) =>
      (readme.split(new RegExp(`^## ${name}$`, 'm'))[1] ?? '').split(/^## /m)[0];
    const row = (number) =>
      readme.split('\n').find((l) => new RegExp(`^\\|\\s*\\[core ${number}\\]\\(`).test(l)) ??
      '';
    const skill = fs.readFileSync(
      path.join(ROOT, '.claude/skills/record-a-core-decision/SKILL.md'),
      'utf8'
    );

    it('core 0029 supersedes core 0018 and binds the three repositories', () => {
      expect(rule18).toMatch(/^status: superseded by 0029$/m);
      expect(rule29).toMatch(/^status: (proposed|accepted)$/m);
      expect(rule29).toMatch(
        /^repos:\n {2}- rockcarver\/frodo-cli\n {2}- rockcarver\/frodo-lib\n {2}- rockcarver\/homebrew-frodo-cli\n/m
      );
      expect(rule29).toContain(
        '](0018-core-decision-records-are-kept-in-each-repository.md)'
      );
    });

    it('core 0029 says that Known deviations is a live status note and not the kit deviation entry', () => {
      expect(rule29).toMatch(/Known deviations is a live status note/);
      expect(rule29).toMatch(/not the kit's append-only deviation entry/);
    });

    it('the README rule links the rule of the kit and core 0029, and does not restate them', () => {
      const rule = section('Superseding');
      expect(rule).toMatch(/An accepted record is never edited/);
      expect(rule).toContain('](../../.claude/skills/record-a-decision/SKILL.md)');
      expect(rule).toContain(`](core/${CORE_29})`);
      expect(rule).toContain('`supersedes:`');
      expect(rule).not.toMatch(/except to fix a typo/);
    });

    it('the README format names the keys, the sections and the length rule of the kit, and no bare deprecated', () => {
      const format = section('Format');
      const status = format.split('\n').find((l) => l.startsWith('- `status`:')) ?? '';
      expect(status).toContain('`rejected` or `superseded by NNNN`');
      expect(status).toMatch(/never write `accepted`/);
      expect(status).toMatch(/ratchet baseline/);
      expect(format).toContain('- `supersedes`');
      expect(format).toContain('- `seal`');
      expect(format).toMatch(/`Known deviations`, `Alternatives considered` and `Errata`/);
      expect(format).toMatch(/at most 60 lines, not counting/);
    });

    it('the README index shows core 0018 as superseded, has a row for core 0029, and names the tap', () => {
      expect(row('0018')).toMatch(/\| superseded by 0029 \|/);
      expect(row('0029')).toMatch(/\| (proposed|accepted) \|/);
      expect(section('Core decisions')).toContain('Homebrew tap');
    });

    it('the record-a-core-decision skill links core 0029 and not core 0018', () => {
      expect(skill).toContain(`](../../../docs/decisions/core/${CORE_29})`);
      expect(skill).not.toMatch(/\]\([^)]*core\/0018-/);
      expect(skill).toContain('binds several Frodo repositories');
    });

    it('AGENTS.md names the check Records integrity, and CONTRIBUTE.md links core 0029', () => {
      expect(fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8')).toContain(
        '`Records integrity`'
      );
      const contribute = fs.readFileSync(path.join(ROOT, 'docs/CONTRIBUTE.md'), 'utf8');
      expect(contribute).toContain(`](decisions/core/${CORE_29})`);
      expect(contribute).not.toMatch(/\]\(decisions\/core\/0018-/);
    });
  });

  describe('living documents', () => {
    const living = [
      'AGENTS.md',
      'docs/CONTRIBUTE.md',
      ...fs
        .readdirSync(path.join(ROOT, '.github/instructions'))
        .map((f) => `.github/instructions/${f}`),
      ...fs
        .readdirSync(path.join(ROOT, '.claude/skills'), { recursive: true })
        .filter((f) => f.endsWith('SKILL.md'))
        .map((f) => `.claude/skills/${f}`),
    ];

    it.each(living)('%s cites no umbrella record by URL', (file) => {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      expect(text).not.toMatch(/github\.com\/rockcarver\/frodo\/(blob|tree)\//);
      expect(text).not.toMatch(/\bumbrella (records? )?\d{4}\b/);
    });

    it.each(living)('%s links only core records that exist', (file) => {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      const targets = [...text.matchAll(/\]\(([^)\s#]*core\/\d{4}-[^)\s#]+)/g)].map((m) => m[1]);
      const missing = targets.filter(
        (l) => !fs.existsSync(path.resolve(path.dirname(path.join(ROOT, file)), l))
      );
      expect(missing).toEqual([]);
    });
  });
});

describe('links to the decision records', () => {
  // A record is renumbered or renamed now and then. The index is checked above
  // against the files; this checks the links to the records from everywhere
  // else (the guide, the instructions, the skills, the records themselves), so
  // a link to a file that is gone, or a link whose number is not its target's,
  // fails here and not in a reader's browser.
  const SCANNED_ROOTS = ['docs', '.github', '.claude/skills'];
  const SKIPPED = new Set(['node_modules', '.git', 'mocks', 'exports']);

  function markdownFiles(directory) {
    if (!fs.existsSync(directory)) return [];
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return SKIPPED.has(entry.name) ? [] : markdownFiles(full);
      }
      return entry.name.endsWith('.md') ? [full] : [];
    });
  }

  const sources = [
    ...fs
      .readdirSync(ROOT)
      .filter((f) => f.endsWith('.md') && f !== 'CHANGELOG.md')
      .map((f) => path.join(ROOT, f)),
    ...SCANNED_ROOTS.flatMap((root) => markdownFiles(path.join(ROOT, root))),
  ];

  /** Every markdown link of the scanned files that points at a file of docs/decisions. */
  const links = sources.flatMap((source) => {
    const text = fs.readFileSync(source, 'utf8');
    return [...text.matchAll(/\[([^\]\n]*)\]\(([^)\s#]+\.md)(?:#[^)\s]*)?\)/g)]
      .filter((m) => !/^[a-z][a-z0-9+.-]*:/i.test(m[2]))
      .map((m) => ({
        source: path.relative(ROOT, source),
        label: m[1],
        target: path.resolve(path.dirname(source), m[2]),
      }))
      .filter((link) => !path.relative(DIR, link.target).startsWith('..'));
  });

  it('finds links to check', () => {
    expect(links.length).toBeGreaterThan(100);
  });

  it('every link to a record points at a file that exists', () => {
    const missing = links
      .filter((link) => !fs.existsSync(link.target))
      .map((link) => `${link.source}: ${link.label} -> ${path.relative(ROOT, link.target)}`);
    expect(missing).toEqual([]);
  });

  it('a link that names a record by number names the number of the file it points at', () => {
    const wrong = links
      .map((link) => ({
        ...link,
        named: /^(?:record |core )?(\d{4})\b/i.exec(link.label)?.[1],
        actual: /^(\d{4})-/.exec(path.basename(link.target))?.[1],
      }))
      .filter((link) => link.named && link.actual && link.named !== link.actual)
      .map((link) => `${link.source}: "${link.label}" -> ${path.relative(ROOT, link.target)}`);
    expect(wrong).toEqual([]);
  });
});
