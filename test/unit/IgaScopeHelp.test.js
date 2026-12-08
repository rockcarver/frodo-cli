import { beforeAll, describe, expect, it } from '@jest/globals';
import { fullName, loadCommandTree } from '../utils/CommandExamples.js';

/**
 * The help of the options of the `frodo iga scope` commands says what the code
 * does: an option that cannot be combined with another says "Cannot be used
 * with" and names it (a combination that is refused is not "ignored"), and the
 * file options say how the file is named and when it is needed.
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0032-mutually-exclusive-options-are-declared-and-never-contradict-a-requirement.md)
 */

const VERBS = ['delete', 'describe', 'export', 'import', 'list'];
let commands = new Map();

beforeAll(async () => {
  const { leaves } = await loadCommandTree();
  commands = new Map(
    leaves
      .filter((leaf) => fullName(leaf).startsWith('frodo iga scope '))
      .map((leaf) => [fullName(leaf).replace('frodo iga scope ', ''), leaf])
  );
});

const optionOf = (verb, long) =>
  commands.get(verb).options.find((option) => option.long === long);

/** The options that an option cannot be combined with, whichever side declares it. */
function conflictsOf(command, option) {
  return command.options.filter(
    (other) =>
      other !== option &&
      ((option.conflictsWith ?? []).includes(other.attributeName()) ||
        (other.conflictsWith ?? []).includes(option.attributeName()))
  );
}

describe('the options of the scope commands', () => {
  it('finds the five commands, so that the checks below cannot pass vacuously', () => {
    expect([...commands.keys()].sort()).toEqual(VERBS);
  });

  it('never says "Ignored with" for a combination that is refused', () => {
    // "Ignored without --browser" (an option of the login) is another matter
    const ignored = [];
    for (const [verb, command] of commands) {
      for (const option of command.options) {
        if (/ignored with\b/i.test(option.description)) {
          ignored.push(`${verb} ${option.flags}: ${option.description}`);
        }
      }
    }
    expect(ignored).toEqual([]);
  });

  it('says "Cannot be used with" and names each option that it conflicts with', () => {
    let checked = 0;
    for (const [verb, command] of commands) {
      for (const option of command.options) {
        const conflicting = conflictsOf(command, option);
        if (conflicting.length === 0) continue;
        checked++;
        expect([verb, option.flags, option.description]).toEqual([
          verb,
          option.flags,
          expect.stringContaining('Cannot be used with'),
        ]);
        for (const other of conflicting) {
          expect(option.description).toContain(other.short);
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(15);
  });

  it('leaves an empty scope id or name to the check of the selectors, which refuses it before the command runs, so that an empty variable selects nothing', () => {
    // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md
    // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md
    // (an id selector is a plain name in every command): FrodoCommand gives an option that is declared with
    // `selectorOption` the parser that passes the value on to that check (the refusal itself is run against the
    // real CLI in test/client_cli/en/iga-scope-arguments.test.js)
    const selectors = [];
    for (const [verb, command] of commands) {
      for (const option of command.options) {
        if (['--scope-id', '--scope-name'].includes(option.long)) {
          selectors.push([verb, option.long, option.parseArg]);
        }
      }
    }
    // delete, describe, export and import take -i and -n
    expect(selectors).toHaveLength(8);
    for (const [, , parser] of selectors) {
      expect(parser.name).toBe('emptyValueIsLeftToTheCheck');
      expect(parser('')).toBe('');
    }
  });

  it('declares the conflict of -a with -i and -n on delete on both sides', () => {
    expect(optionOf('delete', '--all').conflictsWith).toEqual(
      expect.arrayContaining(['scopeId', 'scopeName'])
    );
    expect(optionOf('delete', '--scope-id').conflictsWith).toContain('all');
    expect(optionOf('delete', '--scope-name').conflictsWith).toContain('all');
  });
});

describe('the file options', () => {
  it('import takes a file name with -f, requires it with -i, -n and -a, and says what it does alone', () => {
    const file = optionOf('import', '--file');

    expect(file.required).toBe(true);
    expect(file.description).toContain('Required with -i, -n and -a');
    expect(file.description).toContain('first scope');
    expect(file.description).not.toContain('Defaults to');
  });

  it('export names the default file of each form', () => {
    const file = optionOf('export', '--file');

    // with -i the id as typed, with -n the name of the scope, with -a one file for all
    expect(file.description).toContain('<scope-id>.scope.json with -i');
    expect(file.description).toContain('<scope-name>.scope.json with -n');
    expect(file.description).toContain('allScopes.scope.json with -a');
  });

  it('the -A of export names the files after the scope name (names are unique), and the -A of import reads *.scope.json', () => {
    const named = optionOf('export', '--all-separate').description;
    expect(named).toContain('<scope-name>.scope.json');
    expect(named).not.toContain('<scope-id>');
    expect(optionOf('import', '--all-separate').description).toContain(
      '*.scope.json'
    );
  });
});
