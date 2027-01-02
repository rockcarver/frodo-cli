import fs from 'fs';
import { fileURLToPath } from 'url';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import setupSecretCreate from '../../src/cli/esv/esv-secret-create.ts';
import setupAliasCreate from '../../src/cli/secretstore/secretstore-mapping-alias-create.ts';
import setupMappingCreate from '../../src/cli/secretstore/secretstore-mapping-create.ts';
import setupSecurity from '../../src/cli/security/security.ts';
import {
  SECURITY_COMMAND_KEYS,
  SECURITY_FITS_LABEL,
  SECURITY_WORKFLOW_DOCS,
  SECURITY_WORKFLOW_HELP,
  SECURITY_WRITES_BASELINE,
  securityDescription,
} from '../../src/cli/security/SecurityWorkflowHelp.ts';
import {
  exampleViolations,
  extractExamples,
  fullName,
  hasUnbalancedQuote,
  parseExample,
  renderFullHelp,
  resolveCommand,
  splitSegments,
  tokenize,
} from '../utils/CommandExamples.js';

/**
 * The help of the `frodo security` commands teaches the workflow: each says whether it reads or writes,
 * and where it fits; the group and the scan show the five steps; one page of docs tells it in full. These tests
 * keep that text true: every command and option that it names exists, the five steps are shown at the levels
 * that were agreed, and the text lives in one module.
 */

const root = fileURLToPath(new URL('../../', import.meta.url));
const originalArgv = process.argv;
// eslint-disable-next-line no-control-regex -- strips colour codes from rendered help
const ANSI = /\x1b\[[0-9;]*m/g;

const LEVELS = { '-h': [], '-hh': ['--help-more'], '-hhh': ['--help-all'] };

/** The help of a command at a level, as the terminal shows it (`-h`, `-hh` or `-hhh`). */
function helpAt(command, level) {
  process.argv = [...originalArgv, ...LEVELS[level]];
  try {
    return renderFullHelp(command).replace(ANSI, '');
  } finally {
    process.argv = originalArgv;
  }
}

/** Every command of the group with its key (`scan`, `baseline create`, ...; `security` for the group itself). */
function commandsOf(group) {
  const found = new Map([['security', group]]);
  const walk = (command, path) => {
    for (const child of command.commands.filter((c) => c.name() !== 'help')) {
      const key = [...path, child.name()].join(' ');
      found.set(key, child);
      walk(child, [...path, child.name()]);
    }
  };
  walk(group, []);
  return found;
}

/** The paragraphs of a help text, as single lines of words. */
const paragraphsOf = (text) =>
  text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/**
 * The mentions of a `frodo security` command in a text: from `frodo security` to the end of the sentence (a full
 * stop that ends a word, or a semicolon) or to the next `frodo security`, with the punctuation taken off every
 * word. A sentence that names two commands holds two mentions, and each one is judged on its own.
 */
function mentionsOf(text) {
  const flat = text.replace(/\s+/g, ' ');
  return [
    ...flat.matchAll(/frodo security(?:(?!frodo security)[^.;]|\.(?=\S))*/g),
  ].map((match) => ({
    sentence: match[0],
    tokens: match[0]
      .split(' ')
      .map((word) => word.replace(/[,.;:)]+$/g, ''))
      .filter(Boolean),
  }));
}

let group;
let commands;

beforeAll(() => {
  group = setupSecurity();
  commands = commandsOf(group);
});

afterAll(() => {
  process.argv = originalArgv;
});

describe('the five steps', () => {
  it('are shown by frodo security at every level of help', () => {
    for (const level of Object.keys(LEVELS))
      expect(helpAt(group, level)).toContain(SECURITY_WORKFLOW_HELP);
  });

  it('are shown by frodo security scan from -hh on, and not by -h', () => {
    const scan = commands.get('scan');
    expect(helpAt(scan, '-h')).not.toContain(SECURITY_WORKFLOW_HELP);
    expect(helpAt(scan, '-h')).not.toContain('Workflow:');
    expect(helpAt(scan, '-hh')).toContain(SECURITY_WORKFLOW_HELP);
    expect(helpAt(scan, '-hhh')).toContain(SECURITY_WORKFLOW_HELP);
  });

  it('are shown by no other command, and end with the page that tells them in full', () => {
    for (const [key, command] of commands) {
      if (key === 'security' || key === 'scan') continue;
      expect(helpAt(command, '-hhh')).not.toContain('Workflow:');
    }
    expect(SECURITY_WORKFLOW_HELP.endsWith(SECURITY_WORKFLOW_DOCS)).toBe(true);
  });

  it('start after exactly one blank line, at every level that shows them', () => {
    for (const [key, level] of [
      ['security', '-h'],
      ['security', '-hh'],
      ['security', '-hhh'],
      ['scan', '-hh'],
      ['scan', '-hhh'],
    ]) {
      const text = helpAt(commands.get(key), level);
      const before = text.slice(0, text.indexOf(SECURITY_WORKFLOW_HELP));
      expect([key, level, before.endsWith('\n')]).toEqual([key, level, true]);
      expect([key, level, /[^\n]\n\n$/.test(before)]).toEqual([
        key,
        level,
        true,
      ]);
    }
  });

  it('keep the commands of the group in their list, each with the line it had before', () => {
    const rows = helpAt(group, '-h').replace(/\s+/g, ' ');
    for (const row of [
      '[Experimental] Inspect security posture.',
      'Scan security posture. Without a realm, every realm is scanned; with a realm, only that one.',
      'Describe one current security finding and its mitigation plans, one for each level of its check. Without a realm, every realm is searched for the finding; with a realm, only that one.',
      'Create, compare, update, and accept security baselines.',
      'Inspect and validate security catalogue definitions.',
    ])
      expect(rows).toContain(row);
    // a row holds the line of the command: the notes are on its own page
    expect(rows.match(new RegExp(SECURITY_FITS_LABEL, 'g'))).toHaveLength(1);
  });
});

describe('the notes of every command', () => {
  it('cover exactly the commands of the group', () => {
    expect([...commands.keys()].sort()).toEqual(
      [...SECURITY_COMMAND_KEYS].sort()
    );
    expect(SECURITY_COMMAND_KEYS).toHaveLength(20);
  });

  it.each(SECURITY_COMMAND_KEYS)(
    '%s has one paragraph that says where it fits, and it names a neighbour that exists',
    (key) => {
      const command = commands.get(key);
      for (const level of Object.keys(LEVELS)) {
        const fits = paragraphsOf(helpAt(command, level)).filter((paragraph) =>
          paragraph.startsWith(SECURITY_FITS_LABEL)
        );
        expect(fits).toHaveLength(1);
        const neighbours = mentionsOf(fits[0]).map((mention) =>
          resolveCommand([group], mention.tokens)
        );
        expect(neighbours.length).toBeGreaterThan(0);
        expect(neighbours.every(Boolean)).toBe(true);
        expect(neighbours.some((n) => n.command !== command)).toBe(true);
      }
    }
  );

  it('say that they write the baseline file for create, update and accept, and for no other command', () => {
    const writers = [...commands]
      .filter(([, command]) =>
        helpAt(command, '-h')
          .replace(/\s+/g, ' ')
          .includes(SECURITY_WRITES_BASELINE)
      )
      .map(([key]) => key);
    expect(writers.sort()).toEqual([
      'baseline accept',
      'baseline create',
      'baseline update',
    ]);
  });

  it('say that the commands that only read write no result and no file in your project', () => {
    const flat = (text) => text.replace(/\s+/g, ' ');
    for (const key of ['scan', 'describe', 'baseline diff']) {
      const help = flat(helpAt(commands.get(key), '-h'));
      expect(help).toContain('Reads the tenant');
      expect(help).toContain('writes no result and no file in your project');
    }
    const checkKeys = SECURITY_COMMAND_KEYS.filter((k) =>
      k.startsWith('check ')
    );
    // a filter that matches no key would pass this test without looking at a command
    expect(checkKeys).toEqual([
      'check list',
      'check describe',
      'check validate',
      'check status',
    ]);
    for (const key of checkKeys)
      expect(helpAt(commands.get(key), '-h')).toContain(
        'Local: no tenant, writes no file in your project.'
      );
    // the groups say it too, and so do the five steps
    expect(flat(helpAt(commands.get('security'), '-h'))).toContain(
      'Scan, describe and baseline diff read the tenant and write no result and no file in your project; the check, profile and journal commands are local. Only mitigate and revert change the tenant, and they keep a journal file of their changes. Only baseline create, update and accept write the other file there, the baseline.'
    );
    expect(flat(helpAt(commands.get('baseline'), '-h'))).toContain(
      'diff reads the tenant and the file, and writes no result and no file in your project.'
    );
    expect(flat(SECURITY_WORKFLOW_HELP)).toContain(
      'frodo security baseline diff scans again, compares with the baseline and writes no result and no file in your project.'
    );
    // "writes nothing" was too wide: frodo keeps its own files under the home folder, whatever the command
    for (const [key, command] of commands)
      for (const level of ['-h', '-hh'])
        expect([
          key,
          level,
          /writes? nothing/.test(helpAt(command, level)),
        ]).toEqual([key, level, false]);
  });

  it('say that update and diff read the baseline file as well as the tenant', () => {
    for (const key of ['baseline update', 'baseline diff'])
      expect(helpAt(commands.get(key), '-h').replace(/\s+/g, ' ')).toContain(
        'Reads the tenant and the baseline file'
      );
  });

  it('say that scan and describe read the baseline file if there is one', () => {
    for (const key of ['scan', 'describe'])
      expect(helpAt(commands.get(key), '-h').replace(/\s+/g, ' ')).toContain(
        'and the baseline file if there is one'
      );
  });

  it('say that accept needs a finding that the baseline holds, from create or from update', () => {
    const text = helpAt(commands.get('baseline accept'), '-h').replace(
      /\s+/g,
      ' '
    );
    expect(text).toContain('must already be in the baseline');
    expect(text).toContain(
      'frodo security baseline create makes the baseline the first time'
    );
    expect(text).toContain(
      'frodo security baseline update adds a finding that appeared later'
    );
    expect(text).toContain('For a reopened finding, run update first');
    expect(text).not.toContain('create comes first');
  });

  it('say, wherever they send the reader to accept, that update comes before it', () => {
    const text = (key) => helpAt(commands.get(key), '-h').replace(/\s+/g, ' ');
    expect(text('baseline update')).toContain(
      'run update first, then frodo security baseline accept'
    );
    for (const key of [
      'scan',
      'describe',
      'baseline',
      'baseline create',
      'baseline accept',
    ])
      expect([
        key,
        text(key).includes('frodo security baseline update'),
      ]).toEqual([key, true]);
    expect(SECURITY_WORKFLOW_HELP.replace(/\s+/g, ' ')).toContain(
      'Run update first, then accept what you decided to accept.'
    );
  });

  it('say what becomes of a record that is gone, and when an accepted finding is reopened', () => {
    const text = (key) => helpAt(commands.get(key), '-h').replace(/\s+/g, ' ');
    expect(text('baseline diff')).toContain(
      'it also lists the records that are gone: withdrawn when nothing that the check read changed and a newer catalogue or a changed policy reports the finding no more, superseded when another check reports the journey now, and resolved otherwise.'
    );
    expect(text('baseline accept')).toContain(
      'reopened the day after its expiry (--expires, default 90 days), when its risk rises, or, for a journey, when a new way to Success that no gate stops appears; where the baseline records no ways, when its evidence changes.'
    );
    expect(SECURITY_WORKFLOW_HELP.replace(/\s+/g, ' ')).toContain(
      '--prune drops the resolved and superseded records and keeps the withdrawn ones.'
    );
  });

  it('say what update does to a new, a reopened and an acceptance that has not ended', () => {
    const text = helpAt(commands.get('baseline update'), '-h').replace(
      /\s+/g,
      ' '
    );
    expect(text).toContain('A new finding becomes known');
    expect(text).toContain(
      'a reopened one becomes known and loses its acceptance'
    );
    expect(text).toContain('an acceptance that has not ended stays');
    expect(text).not.toContain('Every finding of the scan becomes known');
  });

  it('say that a scan stores no result, and that create and update make a scan of their own', () => {
    const flat = (text) => text.replace(/\s+/g, ' ');
    const text = (key) => flat(helpAt(commands.get(key), '-h'));
    const steps = flat(SECURITY_WORKFLOW_HELP);
    expect(steps).toContain(
      'A scan stores no result: create and update scan the tenant themselves.'
    );
    expect(steps).toContain(
      'frodo security baseline create scans the tenant itself and makes every finding of that scan known, without asking. It needs no scan before it, but read one first.'
    );
    expect(steps).toContain(
      'frodo security baseline update scans the tenant itself and writes the baseline'
    );
    expect(steps).toContain(
      'A scan alone never changes the baseline, so a new finding stays new until update adds it.'
    );
    expect(text('scan')).toContain(
      'A scan is a look at the tenant: it stores no result, and no other command uses it.'
    );
    expect(text('baseline')).toContain(
      'frodo security baseline create, which scans the tenant itself; read a first frodo security scan before it.'
    );
    expect(text('baseline create')).toContain('it makes its own scan');
    expect(text('baseline create')).toContain(
      'It scans the tenant itself, so it needs no scan before it, but read a frodo security scan first, so that you know what it records: every finding of its own scan becomes known, without asking.'
    );
    expect(text('baseline create')).toContain(
      'It records the tenant as it is when it runs, which can differ from what an earlier scan showed.'
    );
    expect(text('baseline update')).toContain('it makes its own scan');
    expect(text('baseline update')).toContain(
      'It scans the tenant itself and does not use a scan that you ran before; a scan alone never changes the baseline, so a new finding stays new until update adds it.'
    );
    expect(text('baseline diff')).toContain('It scans the tenant again');
    // the old words, as if create saved the scan that was run before it, are gone
    expect(steps).not.toMatch(/of the scan known/);
    for (const key of SECURITY_COMMAND_KEYS)
      expect([key, /of the scan (as )?known/.test(text(key))]).toEqual([
        key,
        false,
      ]);
  });

  it('say that one baseline file serves the realms of a connection, and update adds a realm', () => {
    const flat = (text) => text.replace(/\s+/g, ' ');
    const text = (key) => flat(helpAt(commands.get(key), '-h'));
    expect(flat(SECURITY_WORKFLOW_HELP)).toContain(
      'so run it once per file: the file belongs to the connection, and update adds a realm later.'
    );
    expect(text('baseline')).toContain(
      'The default file belongs to the connection, not to a realm: a realm that is not in it yet is added by frodo security baseline update.'
    );
    expect(text('baseline create')).toContain(
      'an existing file is never replaced, also when the realm is another one.'
    );
    expect(text('baseline create')).toContain(
      'It refuses a file that exists, and the default file belongs to the connection, not to a realm: a finding that appears later, and a realm that is not in the file yet, are added by frodo security baseline update, with that realm.'
    );
    expect(text('baseline update')).toContain(
      'Named with a realm, it works on that realm only: it adds the realm to the file if it is not in it yet, and leaves the records of the other realms as they are.'
    );
    expect(text('baseline update')).toContain(
      '--prune also drops the resolved and superseded records of the scanned realm, and keeps the withdrawn ones.'
    );
    expect(flat(SECURITY_WORKFLOW_HELP)).not.toMatch(/so run it once\./);
  });

  it('put the notes after the description that the command had, and in no list of commands', () => {
    const description = securityDescription('Before.', 'scan');
    expect(description.startsWith('Before.\n\nReads the tenant')).toBe(true);
    expect(
      description.match(new RegExp(SECURITY_FITS_LABEL, 'g'))
    ).toHaveLength(1);
  });

  it('never write "fails" for a scan without saying when, and never offer what no command does', () => {
    const everything = [
      SECURITY_WORKFLOW_HELP,
      ...[...commands.values()].map((command) => command.description()),
    ].join('\n');
    // no command marks a finding of the baseline as mitigated
    expect(everything).not.toMatch(/mitigated/i);
    for (const sentence of everything.split(/(?<=[.;])\s/))
      if (/\bfails?\b/.test(sentence))
        expect(sentence).toMatch(/--fail-on|exit code/i);
  });
});

describe('what the text names exists', () => {
  const optionsOfTheGroup = () =>
    new Set(
      [...commands.values()].flatMap((command) =>
        command.options.map((option) => option.long)
      )
    );

  /** Every command path and the options of its sentence in `text` must be real. */
  function problemsOf(text) {
    const problems = [];
    for (const mention of mentionsOf(text)) {
      const target = resolveCommand([group], mention.tokens);
      if (!target) {
        problems.push(`no command: ${mention.sentence}`);
        continue;
      }
      for (const flag of parseExample(target.command, target.args).unknown)
        problems.push(`no option ${flag} for: ${mention.sentence}`);
    }
    for (const flag of text.match(/--[a-z][a-z-]*/g) ?? [])
      if (!optionsOfTheGroup().has(flag)) problems.push(`no option ${flag}`);
    return problems;
  }

  it('is true of the five steps: every command and option in them exists', () => {
    expect(mentionsOf(SECURITY_WORKFLOW_HELP).length).toBeGreaterThanOrEqual(6);
    expect(problemsOf(SECURITY_WORKFLOW_HELP)).toEqual([]);
  });

  it('is true of the notes of every command', () => {
    for (const [key, command] of commands)
      expect([key, problemsOf(command.description())]).toEqual([key, []]);
  });

  it('would find a command or an option that does not exist', () => {
    expect(problemsOf('frodo security scan --fail-at high.')).toHaveLength(2);
    expect(problemsOf('frodo security baseline creat first.')).toHaveLength(1);
    expect(problemsOf('frodo security baseline.')).toEqual([]);
    expect(problemsOf('Run frodo security scan --fail-on high.')).toEqual([]);
  });

  it('shows no line that a usage example is read from', () => {
    expect(
      SECURITY_WORKFLOW_HELP.split('\n').filter((line) =>
        /^\s+\$ frodo/.test(line)
      )
    ).toEqual([]);
    expect(extractExamples(SECURITY_WORKFLOW_HELP)).toEqual([]);
    // the examples of the scan are its own six
    expect(extractExamples(helpAt(commands.get('scan'), '-hhh'))).toHaveLength(
      6
    );
  });
});

describe('the text is written once', () => {
  const files = [
    'security',
    'security-scan',
    'security-describe',
    'security-baseline',
    'security-baseline-create',
    'security-baseline-update',
    'security-baseline-diff',
    'security-baseline-accept',
    'security-check',
    'security-check-list',
    'security-check-describe',
    'security-check-validate',
    'security-check-status',
    'security-profile',
    'security-profile-list',
    'security-profile-describe',
    'security-mitigate',
    'security-revert',
  ];
  const read = (name) =>
    fs.readFileSync(`${root}src/cli/security/${name}.ts`, 'utf8');

  // the words of the notes and of the five steps: a command file that holds one has copied it
  const COPIED_TEXT = [
    SECURITY_FITS_LABEL,
    SECURITY_WRITES_BASELINE,
    'Local: no tenant',
    'what you already know',
    'Workflow:',
    SECURITY_WORKFLOW_DOCS,
  ];

  it.each(files)(
    '%s asks the module for its notes and holds none of its own',
    (name) => {
      const source = read(name);
      expect(source).toContain('securityDescription(');
      for (const text of COPIED_TEXT) expect(source).not.toContain(text);
    }
  );

  it('is imported by the two commands that show the five steps', () => {
    for (const name of ['security', 'security-scan'])
      expect(read(name)).toContain('SECURITY_WORKFLOW_HELP');
  });
});

describe('the page of docs', () => {
  const docsPath = SECURITY_WORKFLOW_DOCS.replace(
    'https://github.com/rockcarver/frodo-cli/blob/main/',
    ''
  );
  const page = () => fs.readFileSync(`${root}${docsPath}`, 'utf8');

  /** The lines of the fenced blocks of a page that name a `frodo security` command, from `frodo` on. */
  function commandLinesOf(markdown) {
    const lines = [];
    let fenced = false;
    for (const line of markdown.split('\n')) {
      if (/^\s*```/.test(line)) {
        fenced = !fenced;
        continue;
      }
      const at = line.indexOf('frodo security');
      if (fenced && at >= 0) lines.push(line.slice(at).trim());
    }
    return lines;
  }

  /** What is wrong with one command line of the page, as the usage examples are judged. */
  function problemsOfLine(line) {
    if (hasUnbalancedQuote(line)) return ['a quote is never closed'];
    const problems = [];
    for (const segment of splitSegments(tokenize(line))) {
      const target = resolveCommand([group], segment);
      if (!target) problems.push(`no command: ${line}`);
      else
        for (const violation of exampleViolations(target.command, target.args))
          problems.push(`[${violation.rule}] ${line}`);
    }
    return problems;
  }

  it('is the file that the help links to', () => {
    expect(SECURITY_WORKFLOW_DOCS).toMatch(
      /^https:\/\/github\.com\/rockcarver\/frodo-cli\/blob\/main\/docs\/[A-Z_]+\.md$/
    );
    expect(fs.existsSync(`${root}${docsPath}`)).toBe(true);
  });

  it('shows the five steps with commands that run as written and open no picker', () => {
    const lines = commandLinesOf(page());
    const verbs = new Set(
      lines.map((line) =>
        fullName(resolveCommand([group], tokenize(line)).command)
      )
    );
    for (const verb of [
      'scan',
      'describe',
      'baseline create',
      'baseline accept',
      'baseline diff',
      'baseline update',
    ])
      expect(verbs).toContain(`frodo security ${verb}`);
    expect(lines.length).toBeGreaterThanOrEqual(8);
    expect(lines.flatMap(problemsOfLine)).toEqual([]);
  });

  it('would find a command line that does not run as written', () => {
    expect(
      problemsOfLine('frodo security scan matrix /alpha --fail-at high')
    ).toHaveLength(1);
    expect(
      problemsOfLine(
        "frodo security baseline accept -b a.json --reason 'x --owner y"
      )
    ).toHaveLength(1);
    expect(
      problemsOfLine(
        'frodo security baseline accept -b a.json --reason x --owner y'
      )
    ).toHaveLength(1);
    expect(problemsOfLine('frodo security scan matrix /alpha')).toEqual([]);
  });

  it('gives commands for an own HMAC secret whose options exist', () => {
    const commandsOfOtherGroups = {
      'frodo esv secret create': setupSecretCreate(),
      'frodo secretstore mapping create': setupMappingCreate(),
      'frodo secretstore mapping alias create': setupAliasCreate(),
    };
    const lines = page()
      .split('\n')
      .filter((line) => /^\$ frodo (esv|secretstore) /.test(line));
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      const [path, command] = Object.entries(commandsOfOtherGroups).find(
        ([path]) => line.startsWith(`$ ${path} `)
      );
      const known = command.options.flatMap((option) => [
        option.short,
        option.long,
      ]);
      const used = line
        .slice(path.length + 2)
        .split(' ')
        .filter((word) => word.startsWith('-'));
      expect(used.filter((flag) => !known.includes(flag))).toEqual([]);
    }
  });

  it('names only commands and options that exist, in its text as well', () => {
    const prose = page()
      .split('\n')
      .filter((line) => !/^\s*```/.test(line))
      // the commands of other groups that give a realm its own HMAC secret are checked in the next test
      .filter((line) => !/^\$ frodo (esv|secretstore) /.test(line))
      .join('\n');
    const optionsOfTheGroup = new Set(
      [...commands.values()].flatMap((command) =>
        command.options.map((option) => option.long)
      )
    );
    const missing = (prose.match(/--[a-z][a-z-]*/g) ?? []).filter(
      (flag) => !optionsOfTheGroup.has(flag)
    );
    expect(missing).toEqual([]);
    const spans = [...prose.matchAll(/`(frodo security[^`]*)`/g)].map(
      (match) => match[1]
    );
    expect(spans.length).toBeGreaterThanOrEqual(8);
    const wrong = spans.filter(
      (span) => !resolveCommand([group], tokenize(span))
    );
    expect(wrong).toEqual([]);
  });

  /** The rows of the table of exit codes of a page: the code and what it says. */
  function exitCodeRows(markdown) {
    const section = markdown.split(/^## Exit codes$/m)[1] ?? '';
    return new Map(
      [...section.split(/^## /m)[0].matchAll(/^\| (\d) \| (.*) \|$/gm)].map(
        (match) => [match[1], match[2]]
      )
    );
  }

  it('has the exit codes that the help names, and says about each what the help says', () => {
    const rows = exitCodeRows(page());
    expect([...rows.keys()]).toEqual(['0', '1', '2']);
    const scan = commands.get('scan');
    const helpText = [
      SECURITY_WORKFLOW_HELP,
      scan.description(),
      ...scan.options.map((option) => option.description),
    ].join('\n');
    const named = [...helpText.matchAll(/(?:[Ee]xits?(?: code)?|code) (\d)/g)];
    expect(named.length).toBeGreaterThanOrEqual(3);
    for (const [, code] of named) expect(rows.has(code)).toBe(true);
    // the help says code 2 for a scan that looked at nothing, for a definition that is not loaded, and for
    // incomplete coverage; code 1 is the finding at --fail-on
    expect(rows.get('2')).toContain('no realm was scanned');
    expect(rows.get('2')).toContain('--strict-catalogue');
    expect(rows.get('2')).toContain('coverage was incomplete');
    expect(rows.get('1')).toContain('--fail-on');
    expect(rows.get('0')).toContain('--fail-on');
    // every code that the prose of the page names is a row of its table
    const prose = page().replace(/^\| \d \|.*$/gm, '');
    const codes = [...prose.matchAll(/(?:exits?(?: code)?|code) (\d)/gi)];
    expect(codes.length).toBeGreaterThanOrEqual(5);
    for (const [, code] of codes) expect(rows.has(code)).toBe(true);
    // a code that the page names with the word "exits" is one that the help names: 1 for a finding
    expect(prose).toContain(
      'A scan exits 1 (see [Exit codes](#exit-codes)) for a'
    );
  });

  it('says in the table of exit codes what --allow-failures does to each code', () => {
    const rows = exitCodeRows(page());
    for (const code of ['0', '1', '2'])
      expect([code, rows.get(code).includes('--allow-failures')]).toEqual([
        code,
        true,
      ]);
    expect(rows.get('2')).toContain('no realm was scanned at all');
    expect(rows.get('1')).toContain('the realms could not be listed');
  });

  it('says the same number of days as the help for how long an acceptance lasts', () => {
    const daysIn = (text) =>
      new Set(
        [...text.replace(/\s+/g, ' ').matchAll(/\b(\d+)[ -]days?\b/g)].map(
          (match) => match[1]
        )
      );
    const helpText = [
      SECURITY_WORKFLOW_HELP,
      helpAt(commands.get('baseline accept'), '-hhh'),
    ].join('\n');
    expect([...daysIn(helpText)]).toEqual(['90']);
    expect([...daysIn(page())]).toEqual(['90']);
  });

  /** The rows of the table that follows the sentence that starts with `lead`, as status -> what it says. */
  function tableAfter(markdown, lead) {
    const rest = markdown.slice(markdown.indexOf(lead));
    return new Map(
      [
        ...rest.split(/\n\n(?=\S)/)[1].matchAll(/^\| `(\w+)` \| (.*) \|$/gm),
      ].map((match) => [match[1], match[2]])
    );
  }

  it('says what update does with a finding of each status, as the library does', () => {
    const update = tableAfter(
      page(),
      '`baseline update` scans the tenant itself, compares its scan with the baseline'
    );
    const words = new Map(
      [
        ...page().matchAll(
          /^\| `(new|known|acknowledged|reopened|resolved|withdrawn|superseded)` \|/gm
        ),
      ].map((match) => [match[1], true])
    );
    expect([...update.keys()].sort()).toEqual([...words.keys()].sort());
    expect(update.get('new')).toContain('adds it to the baseline');
    expect(update.get('reopened')).toContain('drops its acknowledgement');
    expect(update.get('known')).toContain('keeps it `known`');
    expect(update.get('acknowledged')).toContain(
      'keeps it `acknowledged`, with its acknowledgement'
    );
    expect(update.get('resolved')).toContain(
      'unless you give `--prune`, which removes the resolved findings of the realms that were scanned'
    );
    expect(update.get('superseded')).toContain(
      'unless you give `--prune`, which removes the superseded ones too'
    );
    expect(update.get('withdrawn')).toContain('also with `--prune`');
    // the old advice, that an update makes every finding known, is not on the page
    expect(page()).not.toMatch(/makes every finding of the scan known/);
  });

  it('says what becomes of a finding that is gone and what reopens an accepted one', () => {
    const text = page().replace(/\s+/g, ' ');
    for (const sentence of [
      'The same holds for a `withdrawn` and a `superseded` one, which the line names when there are any.',
      '`baseline diff` lists the records of all three, and so does the list `gone` with `--json`.',
      '**A new way** to Success reopens an accepted journey finding, also a new way inside an inner journey.',
      'A renamed step reopens nothing.',
      'keeps the acceptance, and the line of an accepted finding ends with `(changed since you reviewed it)` until you accept it again.',
      '**Ways that are gone** keep the status, and the line of the finding ends with `(reduced)`.',
    ])
      expect(text).toContain(sentence);
  });

  it('says that a resolved finding is counted and not printed, and a known one is printed', () => {
    const text = page().replace(/\s+/g, ' ');
    expect(text).toContain(
      'A `resolved` finding is not printed: the scan only counts it'
    );
    expect(text).toContain(
      '`known` and `acknowledged` findings are still printed, with their status'
    );
    for (const sentence of text.split(/(?<=[.;:])\s/))
      if (/\bresolved\b/.test(sentence) && /\bprinted\b/.test(sentence))
        expect(sentence).toMatch(/not printed|are still printed/);
  });

  it('puts update before accept, wherever the page tells the order', () => {
    const text = page().replace(/\s+/g, ' ');
    expect(text).toContain('run `update` first, then `accept`');
    expect(text).toContain('run `baseline update` first');
    expect(text).toContain('`create` refuses to replace a file');
    expect(text).toContain(
      'Then run `baseline update`, and after it `baseline accept`'
    );
    // the order that this page used to give, and that loses a decision
    expect(text).not.toMatch(/update after that/i);
    expect(text).not.toMatch(/accept or fix what you decided about/);
    expect(text).not.toContain('so run `baseline create` first');
  });

  it('says only what holds for a repeated scan: only what is new or reopened makes it exit 1', () => {
    const text = page().replace(/\s+/g, ' ');
    expect(text).toContain(
      'only a new or reopened one at or above `--fail-on` makes a repeated scan exit 1'
    );
    expect(text).not.toMatch(/fails? only on/);
    expect(text).not.toContain('A finding that is in the baseline is `known`');
  });

  it('keeps the facts of the baseline file that the code decides', () => {
    const text = page().replace(/\s+/g, ' ');
    expect(text).toContain(
      '`.frodo/security-scan/<connection alias>.baseline.json`'
    );
    expect(text).toContain(
      '`baseline create` never replaces a file that exists'
    );
    expect(text).toContain(
      'the finding is `reopened` the day after `--expires`'
    );
    expect(text).toContain('`Baseline metadata changed:`');
    expect(text).toContain('without one it ends with exit code 1');
    expect(text).toContain('`--expires` takes a day as `YYYY-MM-DD`');
    // an example date goes stale: the page gives the form, not a day
    expect(text).not.toMatch(/--expires 20\d\d-/);
  });

  it('says in its table what each command reads and writes, as the help of the command does', () => {
    const section = page().split(/^## What each command reads and writes$/m)[1];
    const rows = new Map(
      [
        ...section.matchAll(
          /^\| `frodo security ([a-z ]+)` \| (.*) \| (.*) \|$/gm
        ),
      ].map((match) => [match[1], { reads: match[2], writes: match[3] }])
    );
    expect([...rows.keys()].sort()).toEqual(
      SECURITY_COMMAND_KEYS.filter(
        (key) =>
          !['security', 'journal', 'baseline', 'check', 'profile'].includes(key)
      ).sort()
    );
    for (const [key, row] of rows) {
      const help = helpAt(commands.get(key), '-h').replace(/\s+/g, ' ');
      expect([key, row.writes.startsWith('the baseline file')]).toEqual([
        key,
        help.includes(SECURITY_WRITES_BASELINE),
      ]);
      expect([key, row.reads.includes('the tenant')]).toEqual([
        key,
        /Reads the tenant/.test(help),
      ]);
    }
    // the baseline file is read by the commands that compare, update or accept, and by describe
    for (const key of [
      'scan',
      'describe',
      'baseline update',
      'baseline diff',
      'baseline accept',
    ])
      expect([key, rows.get(key).reads.includes('the baseline file')]).toEqual([
        key,
        true,
      ]);
    expect(rows.get('baseline create').reads).not.toContain('baseline file');
    expect(rows.get('describe').reads).toContain(
      'the baseline file if there is one'
    );
    // describe looks one finding up: it reads what that finding needs
    expect(rows.get('describe').reads).toContain(
      '(the lists and the subject of the finding)'
    );
    // a command that reads the tenant for a comparison or a baseline makes a scan of its own
    for (const key of ['baseline create', 'baseline update', 'baseline diff'])
      expect([
        key,
        rows.get(key).reads.includes('(it makes its own scan)'),
      ]).toEqual([key, true]);
    expect(rows.get('scan').reads).not.toContain('own scan');
    // what the commands that write the file do to a file that exists, and to the realms in it
    expect(rows.get('baseline create').writes).toContain(
      'it never replaces a file that exists'
    );
    expect(rows.get('baseline update').writes).toContain(
      'the other realms stay as they are'
    );
  });

  it('says wherever it tells the order that accept works only on a finding that the baseline holds', () => {
    const text = page().replace(/\s+/g, ' ');
    expect(
      text.match(
        /works only on a finding that the baseline (?:already )?holds/g
      ).length
    ).toBeGreaterThanOrEqual(4);
  });

  it('says how the commands connect: a scan is a look, and the baseline file is the only link', () => {
    const text = page().replace(/\s+/g, ' ');
    const section = text
      .split('## How the commands connect ')[1]
      .split(' ## ')[0];
    for (const sentence of [
      'Each command that needs the tenant looks at the tenant itself, when you run it.',
      'No command uses the scan of an earlier command: a scan stores no result, so there is nothing for `baseline create` or `baseline update` to pick up.',
      'The only thing that one command leaves for another is the baseline file',
      '`baseline create`, `baseline update` and `baseline accept` write it, and `scan`, `describe`, `baseline diff` and `baseline update` read it to compare with.',
      'What the runs that scan also have in common is the checks that they run: those that come with frodo, and the layers and the policy that you give them with `--catalogue` and `--policy`. Give the same layers and the same policy each time.',
      '`baseline diff` adds the lines `Baseline metadata changed:` when a catalogue layer that the baseline recorded (the bundled catalogue or one of your own) has changed or is gone, or when the policy is not the one that made the baseline; a layer that you added since the baseline was made gets no such line.',
      '**`scan` is a look, not a step that feeds the others.** It compares the tenant with the baseline file if there is one, and prints the report. It writes no result and no file in your project.',
      'It is a good first look because `baseline create` makes every finding that it finds known, without asking you; but `create` does not need a scan before it, and it records the tenant as it is when `create` runs, which can differ from what an earlier scan showed.',
      '**`baseline create` and `baseline update` make their own scan** and write the baseline file from it. `baseline diff` also makes its own scan.',
      '`describe` looks its finding up by the id. It scans a realm only where the search cannot say what a scan says: when the finding may take the place of a record of another journey check in the baseline (`Supersedes`), and when the search finds nothing, you gave a layer of your own, and a check (of any layer, the bundled one included) could not be searched by id (its subjects are in no list that can be searched, or the list could not be read).',
      '`baseline accept` needs no tenant, only the baseline file.',
      'A scan never changes the baseline. A finding that appeared after the baseline was made therefore stays `new` in every later scan, and makes the scan exit 1 when it is at or above `--fail-on`, until `baseline update` writes it into the baseline as known.',
    ])
      expect(section).toContain(sentence);
  });

  it('does not say that create or update use a scan that was run before', () => {
    const text = page().replace(/\s+/g, ' ');
    for (const sentence of [
      'A scan is a look at the tenant: it writes no result and no file in your project, and no later command uses its result (see [How the commands connect](#how-the-commands-connect)).',
      '`baseline create` scans the tenant itself and saves every finding of that scan as known, without asking you. It needs no scan before it, but read one first, so that you know what you record.',
      '`baseline diff` scans the tenant again, compares the scan with the baseline, prints the same report as `scan`, and writes no result and no file in your project.',
      '`baseline update` scans the tenant itself and writes the baseline',
      'A finding that appeared after the baseline was made gets into it only with `update`, and `baseline accept` works only on a finding that the baseline holds: run `update` first, then `accept`.',
      'The scan finds the baseline file by itself (see [The baseline file](#the-baseline-file)). It runs the checks that come with frodo and the layers of your own that you give it with `--catalogue`, and it applies the policy that you give it with `--policy` (see [The checks](#the-checks)).',
      'a scan alone never changes the baseline',
      'run `baseline create`: it scans the tenant itself, so it records the tenant as it is then, and makes every finding of its own scan known.',
      '`baseline update` scans the tenant itself, compares its scan with the baseline, and writes the baseline. It does not use a scan that you ran before.',
      'it records the tenant as it is when it runs, not as the scan or the diff before it showed it',
      'refuse to write when their own scan had a realm that failed',
    ])
      expect(text).toContain(sentence);
    // the words that made the scan before create look like its input
    expect(text).not.toMatch(/every finding of the scan as known/);
    expect(text).not.toMatch(/create the baseline when you want/);
  });

  it('says what happens when a connection is used for different realms', () => {
    const text = page().replace(/\s+/g, ' ');
    const section = text
      .split('## One baseline file, many realms ')[1]
      .split(' ## ')[0];
    for (const sentence of [
      'The baseline file belongs to the connection, or to the file that you name with `-b`; it does not belong to a realm. The default file name has no realm in it, so, by default, every realm of one connection uses the same file. Each record in the file carries its realm, and the file lists the realms that it covers.',
      '`baseline create` makes the file once: for the realm that you name, or for every realm of the tenant when you name none. A second `baseline create` for another realm is refused (`Baseline already exists: <file>. To add a realm to it, use baseline update.`, exit code 1), and nothing is written.',
      'To add a realm later, run `baseline update` with that realm. It adds the findings of that realm as known, leaves the records of the realms that are already in the file as they are, and adds the realm to the realms that the file covers, also when the realm has no finding.',
      'A `scan`, a `baseline diff` or a `baseline update` that names a realm works on that realm only. The records of the other realms are not counted as `resolved`, and an update leaves them as they are, also with `--prune`, which removes only the resolved and superseded records of the realm that was scanned.',
      'A scan of every realm compares each realm with the records that the file holds for it. A finding for which the file holds no record is `new`, also when its realm is not one that the file covers.',
      'To keep a separate file for each realm, give `-b` a different file for each realm, in every command that reads or writes it.',
    ])
      expect(section).toContain(sentence);
    expect(text).toContain('The file name has no realm in it.');
    expect(text).toContain(
      'so you run it once per file (see [One baseline file, many realms](#one-baseline-file-many-realms))'
    );
    expect(text).toContain(
      'or for a realm that the file does not hold yet, run `baseline update` first'
    );
    // the message that the page quotes is the one of the code, word for word, with the sentence that names `baseline update`
    const code = fs.readFileSync(`${root}src/ops/SecurityOps.ts`, 'utf8');
    const message =
      '`Baseline already exists: ${file}. To add a realm to it, use baseline update.`';
    expect(code).toContain(message);
    const quoted = section.match(
      /\(`(Baseline already exists: [^`]*)`, exit code 1\)/
    );
    expect(quoted).not.toBeNull();
    expect(`\`${quoted[1].replace('<file>', '${file}')}\``).toBe(message);
  });

  it('has an anchor for every link inside the page', () => {
    const markdown = page();
    const slug = (heading) =>
      heading
        .toLowerCase()
        .replace(/`/g, '')
        .replace(/[^a-z0-9 -]/g, '')
        .replace(/ /g, '-');
    const anchors = new Set(
      [...markdown.matchAll(/^#{1,6} (.*)$/gm)].map((match) => slug(match[1]))
    );
    const links = [...markdown.matchAll(/\]\(#([a-z0-9-]+)\)/g)].map(
      (match) => match[1]
    );
    expect(links.length).toBeGreaterThanOrEqual(6);
    expect(links.filter((link) => !anchors.has(link))).toEqual([]);
    expect(links).toContain('how-the-commands-connect');
    expect(links).toContain('one-baseline-file-many-realms');
  });

  it('is linked from the frodo security row of the README', () => {
    const row = fs
      .readFileSync(`${root}.github/README.md`, 'utf8')
      .split('\n')
      .find((line) => line.startsWith('| `frodo security`'));
    expect(row).toContain(`](../${docsPath})`);
  });

  it('says that the commands are experimental, and says what a first scan does', () => {
    const text = page();
    expect(text).toMatch(/experimental/);
    expect(text).toContain('reports every finding as `new`');
    expect(text).toContain('No baseline at <file>: every finding is new');
    // the exit code of a first scan: the condition is named, for a failed realm and the login as well
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain(
      'The exit code is 1 when a new finding is at or above `--fail-on` (or, as for any scan, when a realm could not be scanned or the login failed), 2 when the coverage was incomplete'
    );
    expect(flat).toContain('which is `high` unless you say otherwise');
  });

  it('says what baseline diff prints and what its metadata lines name', () => {
    const text = page().replace(/\s+/g, ' ');
    expect(text).toContain('prints the same report, not a list of changes');
    expect(text).toContain(
      'a catalogue layer that the baseline recorded (the bundled catalogue or one of your own)'
    );
    expect(text).toContain(
      'or when the policy is not the one that made the baseline'
    );
    // the same words as in the section on how the commands connect: a layer that was added gets no line
    expect(text).toContain(
      'a catalogue layer that the baseline recorded (the bundled catalogue or one of your own) has changed or is gone, or when the policy is not the one that made the baseline; after an upgrade of frodo with a newer bundled catalogue, expect such a line.'
    );
  });

  it('says the facts of the exit codes, of --expires, of an accept before the update and of the realms that the code decides', () => {
    const text = page().replace(/\s+/g, ' ');
    for (const sentence of [
      // the default file of another host is refused, a file named with -b only gets a warning
      'or the baseline file is not a baseline at all (not JSON, another schema, or `findings` that is not an object); or the default baseline file was made for another host or deployment type, which is refused (a file named with `-b` only gets a warning).',
      // --check, --realm and --expires
      '`--check` accepts every finding of one check; when the baseline holds several realms, `--realm` says which one. `--expires` takes a day as `YYYY-MM-DD`, today or later, and ends the acceptance on that day instead of after 90 days.',
      // an accept before the update
      'To accept a `reopened` finding again, run `baseline update` first, which sets it back to known and drops the old acceptance, and then `baseline accept`. An accept before the update has no effect when the finding was reopened for something that changed, and the update drops it.',
      // one realm or all
      'Without one they work on every realm of the tenant: `describe` searches the realms in turn until one holds the finding, and a baseline of every realm holds the findings of each. With one, they work on that realm only; a baseline of several realms keeps the records of the others unchanged.',
    ])
      expect(text).toContain(sentence);
  });

  it('says what no result and no file in your project leaves out', () => {
    const text = page().replace(/\s+/g, ' ');
    expect(text).toContain(
      '`frodo security check` is local: no connection and no tenant, and no file is written in your project.'
    );
    expect(text).toContain(
      '"In your project" leaves out the files that frodo keeps for itself under the `.frodo` folder of your home folder, such as the token cache and the master key: any frodo command may write them.'
    );
    // "nothing" was too wide for a command that logs in: the cells of the table say what is meant
    const section = page().split(/^## What each command reads and writes$/m)[1];
    for (const key of ['scan', 'describe', 'baseline diff'])
      expect(section).toContain(
        `| \`frodo security ${key}\` | ${key === 'scan' ? 'the tenant, and the baseline file if there is one' : key === 'describe' ? 'the tenant (the lists and the subject of the finding), and the baseline file if there is one' : 'the tenant (it makes its own scan), and the baseline file'} | no result and no file in your project |`
      );
    for (const key of ['list', 'describe', 'status', 'validate'])
      expect(section).toMatch(
        new RegExp(
          `\\| \`frodo security check ${key}\` \\| [^|]+ \\| no file in your project \\|`
        )
      );
    expect(section).not.toMatch(/\| nothing \|/);
    expect(text).not.toMatch(/writes nothing/);
  });
});
