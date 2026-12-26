import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { getOptionAliases } from '../../src/cli/OptionAlias.ts';
import * as samples from '../../src/help/SampleData.ts';
import { getOneOfGroups } from '../../src/utils/interactive/OptionRequirements.ts';
import {
  extractExamples,
  fullName,
  loadCommandTree,
  renderFullHelp,
} from '../utils/CommandExamples.js';
import { lettersOf } from '../utils/OptionLetters.js';
import * as exceptions from './CommandConventionsExceptions.js';

/**
 * The command line conventions that a program can check, over the whole command
 * tree and the command templates:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md
 * (every command follows one set of command line conventions). What a check
 * allows for one command is a line of
 * test/unit/CommandConventionsExceptions.js; those lists only shrink.
 *
 * Held by other tests: which positional arguments there are (PositionalArguments), the
 * names of groups (CommandNames), the aliases of commands (CommandAliases),
 * usage examples (UsageExamples, UsageExampleOperands), requirements and
 * conflicts that contradict each other (OptionConflicts), multi-op commands
 * (MultiOpCommands).
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const TEMPLATE_FOLDER = 'src/cli/_template';
const VERB_FILE = /-(?:list|describe|export|import|delete)\.ts$/;

const originalArgv = process.argv;
let leaves = [];
let commands = [];
let templates = [];

beforeAll(async () => {
  process.argv = [...originalArgv, '--help-all'];
  const tree = await loadCommandTree();
  leaves = tree.leaves;
  const walk = (command, found) => {
    found.push(command);
    command.commands
      .filter((c) => c.name() !== 'help')
      .forEach((c) => walk(c, found));
    return found;
  };
  commands = tree.groups.flatMap((group) => walk(group, []));
  for (const file of fs
    .readdirSync(path.join(ROOT, TEMPLATE_FOLDER))
    .filter((name) => VERB_FILE.test(name))
    .sort()) {
    const module = await import(`../../${TEMPLATE_FOLDER}/${file}`);
    templates.push(module.default());
  }
});

afterAll(() => {
  process.argv = originalArgv;
});

/** The name a problem names a command by: its path, or the name a template gives itself. */
const nameOf = (command) =>
  command.parent ? fullName(command) : command.name();

/** The leaves of the tree and the command templates, which a new command is copied from. */
const checked = () => [...leaves, ...templates];

const verbOf = (command) => nameOf(command).split(' ').pop();

const option = (command, long) =>
  command.options.find((candidate) => candidate.long === long);

const selectorOfLetter = (command, letter) =>
  command.options.find((candidate) => candidate.short === letter);

/** Names a list that no problem uses any more, for a command that exists. */
const staleRows = (listed, problems) => {
  const existing = new Set(checked().map(nameOf));
  return listed.filter((row) => {
    const command = [...existing].find(
      (name) => row === name || row.startsWith(`${name} -`)
    );
    return command !== undefined && !problems.includes(row);
  });
};

/** `actual` holds nothing but the rows of `listed`, and every row of an existing command is still needed. */
function expectOnlyListed(actual, listed) {
  expect({
    notListed: actual.filter((row) => !listed.includes(row)),
    noLongerNeeded: staleRows(listed, actual),
  }).toEqual({ notListed: [], noLongerNeeded: [] });
}

describe('the command tree', () => {
  it('is found, with the templates', () => {
    expect(leaves.length).toBeGreaterThan(300);
    expect(templates.length).toBeGreaterThan(10);
  });
});

describe('option names', () => {
  it('are written in lower case words joined by hyphens', () => {
    const problems = checked().flatMap((command) =>
      command.options
        .filter((o) => o.long && !/^--[a-z0-9]+(?:-[a-z0-9]+)*$/.test(o.long))
        .map((o) => `${nameOf(command)} ${o.long}`)
    );
    expect(problems).toEqual([]);
  });

  it('keep the old spelling of a renamed option as a spelling of it', () => {
    const problems = exceptions.RENAMED_OPTIONS.flatMap(([name, long, old]) => {
      const command = leaves.find((leaf) => fullName(leaf) === name);
      const renamed = command && option(command, long);
      return renamed && getOptionAliases(renamed).includes(old)
        ? []
        : [`${name} ${long} does not answer to ${old}`];
    });
    expect(problems).toEqual([]);
  });

  it('select by -i with --<kind>-id and by -n with --<kind>-name', () => {
    const problems = checked().flatMap((command) =>
      command.options.flatMap((o) => {
        const bare = o.long === '--id' || o.long === '--name';
        const form =
          (o.short === '-i' &&
            !exceptions.LETTER_MEANINGS['-i'].test(o.long)) ||
          (o.short === '-n' && !exceptions.LETTER_MEANINGS['-n'].test(o.long));
        return bare || form ? [`${nameOf(command)} ${o.long}`] : [];
      })
    );
    expectOnlyListed(problems, exceptions.BARE_SELECTORS);
  });
});

describe('short letters', () => {
  const data = () =>
    checked().map((command) => ({
      name: nameOf(command),
      options: command.options.map((o) => ({
        short: o.short,
        long: o.long,
        aliases: getOptionAliases(o),
      })),
    }));
  const means = (meaning, long) =>
    meaning instanceof RegExp ? meaning.test(long) : meaning === long;

  it('have one meaning, or one that is listed', () => {
    const problems = [];
    const used = new Set();
    for (const [letter, longs] of Object.entries(lettersOf(data()))) {
      const meaning = exceptions.LETTER_MEANINGS[letter];
      const listed = exceptions.OTHER_LETTER_MEANINGS[letter] ?? [];
      const names = Object.keys(longs);
      for (const long of names) {
        if (meaning && means(meaning, long)) continue;
        if (!meaning && names.length === 1) continue;
        if (listed.includes(long)) used.add(`${letter} ${long}`);
        else
          problems.push(
            `${letter} ${long} (${longs[long].slice(0, 3).join(', ')})`
          );
      }
    }
    const stale = Object.entries(exceptions.OTHER_LETTER_MEANINGS)
      .flatMap(([letter, longs]) => longs.map((long) => `${letter} ${long}`))
      .filter((row) => !used.has(row));
    expect({ problems, stale }).toEqual({ problems: [], stale: [] });
  });

  it('do not turn -d or -f into something else on a command that writes or deletes', () => {
    const writes =
      /^(?:add|apply|create|delete|deploy|import|prune|push|remove|reset|set|update)\b/;
    const problems = checked()
      .filter((command) => writes.test(verbOf(command)))
      .flatMap((command) =>
        command.options
          .filter(
            (o) =>
              (o.short === '-d' && o.long !== '--dry-run') ||
              (o.short === '-f' && o.long !== '--file')
          )
          .map((o) => `${nameOf(command)} ${o.short} ${o.long}`)
      );
    expectOnlyListed(problems, exceptions.WRITE_COMMANDS_WITH_ANOTHER_D_OR_F);
  });

  it('give --yes -y, --all -a and --dry-run -d', () => {
    const problems = checked().flatMap((command) =>
      [
        ['--yes', '-y'],
        ['--all', '-a'],
        ['--dry-run', '-d'],
      ].flatMap(([long, short]) => {
        const found = option(command, long);
        if (!found || found.short === short) return [];
        if (long === '--all' && exceptions.ALL_WITHOUT_A[nameOf(command)])
          return [];
        return [`${nameOf(command)} ${long}`];
      })
    );
    expect(problems).toEqual([]);
  });

  it('give an option that makes a command destructive a long form only', () => {
    const problems = checked().flatMap((command) =>
      ['--clean', '--force']
        .filter((long) => option(command, long)?.short)
        .map((long) => `${nameOf(command)} ${long}`)
    );
    expect(problems).toEqual([]);
  });
});

describe('arguments', () => {
  it('are no more than the command declares: an extra one is refused', () => {
    const problems = [...commands, ...templates]
      .filter((command) => command._allowExcessArguments !== false)
      .map(nameOf);
    expect(problems).toEqual([]);
  });
});

describe('verbs', () => {
  it('use describe, not show, to show one thing', () => {
    const problems = leaves
      .map(fullName)
      .filter((name) => /^show(?:-|$)/.test(name.split(' ').pop()));
    expectOnlyListed(problems, exceptions.SHOW_COMMANDS);
  });
});

describe('options that cannot be combined', () => {
  const PAIRS = [
    ['-i', '-n'],
    ['-i', '--all'],
    ['-n', '--all'],
    ['-i', '--all-separate'],
    ['-n', '--all-separate'],
    ['--all', '--all-separate'],
    ['--file', '--all-separate'],
  ];
  const find = (command, spec) =>
    spec.startsWith('--')
      ? option(command, spec)
      : selectorOfLetter(command, spec);
  const declares = (one, other) =>
    (one.conflictsWith ?? []).includes(other.attributeName());

  it('are declared: a selector, --all, --all-separate and --file', () => {
    const problems = [];
    const used = new Set();
    for (const command of checked()) {
      for (const [a, b] of PAIRS) {
        const one = find(command, a);
        const other = find(command, b);
        if (!one || !other || one === other) continue;
        if (declares(one, other) && declares(other, one)) continue;
        const row = `${nameOf(command)} ${one.long} ${other.long}`;
        if (exceptions.PAIRS_THAT_COMBINE[row]) used.add(row);
        else problems.push(row);
      }
    }
    const stale = Object.keys(exceptions.PAIRS_THAT_COMBINE).filter(
      (row) => !used.has(row)
    );
    expect({ problems, stale }).toEqual({ problems: [], stale: [] });
  });

  it('are declared on both options', () => {
    const problems = checked().flatMap((command) =>
      command.options.flatMap((one) =>
        (one.conflictsWith ?? []).flatMap((attribute) => {
          const other = command.options.find(
            (o) => o.attributeName() === attribute
          );
          return other && declares(other, one)
            ? []
            : [`${nameOf(command)} ${one.long} -> ${attribute}`];
        })
      )
    );
    expect(problems).toEqual([]);
  });

  it('are said by the help with "Cannot be used with", and only declared ones are', () => {
    const problems = [];
    for (const command of checked()) {
      const byFlag = new Map();
      for (const o of command.options) {
        if (o.short) byFlag.set(o.short, o);
        if (o.long) byFlag.set(o.long, o);
      }
      for (const o of command.options) {
        const sentences = [
          ...o.description.matchAll(/cannot be used with ([^.;)]*)/gi),
        ].map((match) => match[1]);
        const conflicts = o.conflictsWith ?? [];
        if (conflicts.length > 0 && sentences.length === 0) {
          problems.push(`${nameOf(command)} ${o.long}: says nothing`);
        }
        const named = sentences
          .flatMap((sentence) => sentence.match(/(?<![\w-])--?[A-Za-z][\w-]*/g))
          .filter(Boolean);
        for (const flag of named) {
          const other = byFlag.get(flag);
          if (other && other !== o && !declares(o, other)) {
            problems.push(
              `${nameOf(command)} ${o.long}: says ${flag}, which is not declared`
            );
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });
});

describe('deleting', () => {
  const bulkDeletes = () =>
    checked().filter(
      (command) =>
        (verbOf(command) === 'delete' && option(command, '--all')) ||
        verbOf(command) === 'prune'
    );

  it('a delete of many has -y, --yes and a dry run with -d', () => {
    const problems = bulkDeletes().flatMap((command) =>
      ['--yes', '--dry-run']
        .filter((long) => !option(command, long))
        .map((long) => `${nameOf(command)} lacks ${long}`)
    );
    expect(problems).toEqual([]);
  });

  it('a delete of many takes --allow-failures', () => {
    const problems = bulkDeletes()
      .filter((command) => !option(command, '--allow-failures'))
      .map(nameOf);
    expectOnlyListed(problems, exceptions.BULK_DELETES_OF_ONE_WRITE);
  });

  it('every --clean that writes to a tenant asks, and -y skips the question', () => {
    const problems = checked()
      .filter(
        (command) => option(command, '--clean') && !option(command, '--yes')
      )
      .map(nameOf);
    expectOnlyListed(problems, exceptions.CLEANS_LOCAL_FILES_ONLY);
  });

  it('no command refuses a delete without naming its dry run', () => {
    const problems = sourceFiles('src/cli').filter((file) =>
      /checkBulkDelete\(\{[^}]*dryRunAvailable:\s*false/.test(read(file))
    );
    expect(problems).toEqual([]);
  });
});

describe('selectors of a describe or a delete', () => {
  it('are required, or in a one-of group, or the help says what happens without one', () => {
    const problems = checked()
      .filter((command) => ['describe', 'delete'].includes(verbOf(command)))
      .flatMap((command) =>
        command.options
          .filter(
            (o) =>
              ['-i', '-n'].includes(o.short) ||
              ['--id', '--name'].includes(o.long)
          )
          .filter(
            (o) =>
              !o.mandatory &&
              !getOneOfGroups(command).some((group) =>
                group.options.includes(o.attributeName())
              ) &&
              !/Without (?:it|them)\b/.test(o.description)
          )
          .map((o) => `${nameOf(command)} ${o.long}`)
      );
    expect(problems).toEqual([]);
  });
});

/** The `.ts` files of a folder of `src/`, without the unit tests among them. */
function sourceFiles(folder) {
  return fs
    .readdirSync(path.join(ROOT, folder), { withFileTypes: true })
    .flatMap((entry) => {
      const relative = `${folder}/${entry.name}`;
      if (entry.isDirectory()) return sourceFiles(relative);
      return relative.endsWith('.ts') && !relative.endsWith('.test.ts')
        ? [relative]
        : [];
    });
}

/** The source without its comments. */
function read(file) {
  return fs
    .readFileSync(path.join(ROOT, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

describe('exit codes', () => {
  it('are 0 or 1, 130 only where Ctrl+C is noted, and 2 only where the files are listed', () => {
    const codesOf = (file) =>
      [...read(file).matchAll(/process\.exitCode\s*=(?!=)\s*([^;,)]+)/g)].map(
        (match) => match[1].trim()
      );
    // Ctrl+C at a prompt, in the one module that notes it (record 0074)
    const interrupt = 'src/utils/interactive/PromptInterrupt.ts';
    expect(codesOf(interrupt)).toEqual(['INTERRUPTED_EXIT_CODE']);
    const problems = sourceFiles('src').filter(
      (file) =>
        file !== interrupt &&
        codesOf(file).some((code) => !['0', '1'].includes(code))
    );
    expect(problems.sort()).toEqual(
      [...exceptions.FILES_WITH_OTHER_EXIT_CODES].sort()
    );
  });
});

describe('descriptions', () => {
  const ENDS =
    /(?:[.!?]["')\]]?|https?:\/\/\S+)\s*(?:\((?:alias(?:es)?|formerly): [^)]+\))?\s*$/;

  it('of a command end with a period or a link, and do not start in the third person', () => {
    const problems = [...commands, ...templates].flatMap((command) => {
      const text = command.description();
      if (!text) return [];
      return [
        ...(ENDS.test(text) ? [] : [`${nameOf(command)}: no period`]),
        ...(/^[A-Z][a-z]+s\s/.test(text)
          ? [`${nameOf(command)}: third person`]
          : []),
      ];
    });
    expect(problems).toEqual([]);
  });

  it('of an option end with a period, or an example that is listed', () => {
    const problems = checked().flatMap((command) =>
      command.options
        .filter(
          (o) =>
            o.description &&
            !ENDS.test(o.description) &&
            !exceptions.DESCRIPTIONS_THAT_END_IN_AN_EXAMPLE.includes(o.long)
        )
        .map((o) => `${nameOf(command)} ${o.long}`)
    );
    expect(problems).toEqual([]);
  });
});

describe('time spans', () => {
  it('are asked for in seconds', () => {
    const span = /(?:timeout|ttl|interval|delay|unlock-after|wait-seconds)$/;
    const problems = checked().flatMap((command) =>
      command.options
        .filter(
          (o) =>
            (o.required || o.optional) &&
            span.test(o.long ?? '') &&
            !o.flags.includes('<seconds>') &&
            !/seconds/i.test(o.description)
        )
        .map((o) => `${nameOf(command)} ${o.flags}`)
    );
    expect(problems).toEqual([]);
  });
});

describe('help snapshots and --json', () => {
  /** The commands whose help a snapshot of test/client_cli holds, by its usage line. */
  const snapshotted = () => {
    const folder = path.join(ROOT, 'test/client_cli/en/__snapshots__');
    return new Set(
      fs
        .readdirSync(folder)
        .filter((name) => name.endsWith('.snap'))
        .flatMap((name) => [
          ...fs
            .readFileSync(path.join(folder, name), 'utf8')
            .matchAll(/^"Usage: (frodo(?: [a-z0-9][a-z0-9-]*)+) /gm),
        ])
        .map((match) => match[1])
    );
  };

  it('every command has a -h snapshot test, or is on the list', () => {
    const have = snapshotted();
    const problems = leaves.map(fullName).filter((name) => !have.has(name));
    expectOnlyListed(problems, exceptions.COMMANDS_WITHOUT_A_HELP_SNAPSHOT);
  });

  it('every list and describe command has --json, or is on the list', () => {
    const problems = leaves
      .filter(
        (command) =>
          ['list', 'describe'].includes(verbOf(command)) &&
          !option(command, '--json')
      )
      .map(fullName);
    expectOnlyListed(problems, exceptions.COMMANDS_WITHOUT_JSON);
  });
});

describe('the command templates', () => {
  it('have examples that name the command and put the realm after the host', () => {
    const problems = templates.flatMap((command) => {
      const examples = extractExamples(renderFullHelp(command));
      if (examples.length === 0) return [`${command.name()}: no example`];
      const withoutRealm = `${samples.amBaseUrl} ${samples.username}`;
      return examples
        .filter(
          (example) =>
            !example.startsWith(`${command.name()} `) ||
            example.includes(withoutRealm)
        )
        .map((example) => `${command.name()}: ${example}`);
    });
    expect(problems).toEqual([]);
  });
});
