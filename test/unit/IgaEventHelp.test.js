import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import * as sample from '../../src/help/SampleData.ts';
import {
  extractExamples,
  fullName,
  loadCommandTree,
  renderFullHelp,
} from '../utils/CommandExamples.js';

/**
 * The help of the options of the `frodo iga event` commands says what the code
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
      .filter((leaf) => fullName(leaf).startsWith('frodo iga event '))
      .map((leaf) => [fullName(leaf).replace('frodo iga event ', ''), leaf])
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

describe('the options of the event commands', () => {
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

  it('leaves an empty event id or name to the check of the selectors, which refuses it before the command runs, so that an empty variable selects nothing', () => {
    // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md
    // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md
    // (an id selector is a plain name in every command): FrodoCommand gives an option that is declared with
    // `selectorOption` the parser that passes the value on to that check (the refusal itself is run against the
    // real CLI in test/client_cli/en/iga-event-arguments.test.js)
    const selectors = [];
    for (const [verb, command] of commands) {
      for (const option of command.options) {
        if (['--event-id', '--event-name'].includes(option.long)) {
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
      expect.arrayContaining(['eventId', 'eventName'])
    );
    expect(optionOf('delete', '--event-id').conflictsWith).toContain('all');
    expect(optionOf('delete', '--event-name').conflictsWith).toContain('all');
  });
});

describe('the file options', () => {
  it('import takes a file name with -f, requires it with -i, -n and -a, and says what it does alone', () => {
    const file = optionOf('import', '--file');

    expect(file.required).toBe(true);
    expect(file.description).toContain('Required with -i, -n and -a');
    expect(file.description).toContain('first event');
    expect(file.description).not.toContain('Defaults to');
  });

  it('export names the default file of each form', () => {
    const file = optionOf('export', '--file');

    // with -i the id as typed, with -n the name of the event, with -a one file for all
    expect(file.description).toContain('<event-id>.event.json with -i');
    expect(file.description).toContain('<event-name>.event.json with -n');
    expect(file.description).toContain('allEvents.event.json with -a');
  });

  it('the -A of export names the files after the event name, says that events of one name get their id, and the -A of import reads *.event.json', () => {
    const named = optionOf('export', '--all-separate').description;
    expect(named).toContain('<event-name>.event.json');
    // event names are not unique: the description says how two events of one name are told apart
    expect(named).toContain('share a name');
    expect(named).toContain('<event-name>-(<event-id>).event.json');
    expect(named).not.toContain('is not unique');
    expect(optionOf('import', '--all-separate').description).toContain(
      '*.event.json'
    );
  });

  it('the -n of import says what happens when the file holds several events of that name', () => {
    expect(optionOf('import', '--event-name').description).toContain(
      'if it holds several, none is imported'
    );
  });
});

describe('the descriptions of the group', () => {
  it('say what each command does to events, in the plural where it takes several', () => {
    expect(
      VERBS.map((verb) => [verb, commands.get(verb).description()])
    ).toEqual([
      ['delete', 'Delete events.'],
      ['describe', 'Describe an event.'],
      ['export', 'Export events.'],
      ['import', 'Import events.'],
      ['list', 'List events.'],
    ]);
  });
});

describe('the usage examples', () => {
  const originalArgv = process.argv;
  const examples = new Map();

  beforeAll(() => {
    // the examples are only rendered for -hhh
    process.argv = [...originalArgv, '--help-all'];
    for (const [verb, command] of commands) {
      examples.set(verb, extractExamples(renderFullHelp(command)));
    }
  });
  afterAll(() => {
    process.argv = originalArgv;
  });

  it('give every command an example that logs in with a connection profile', () => {
    for (const verb of VERBS) {
      expect(
        examples.get(verb).some((line) => line.endsWith(` ${sample.connId}`))
      ).toBe(true);
    }
  });

  it('give every command an example that logs in with the AM base URL, the realm, the user and the password', () => {
    for (const verb of VERBS) {
      expect(
        examples
          .get(verb)
          .some((line) => line.includes(`${sample.amBaseUrl} ${sample.realm}`))
      ).toBe(true);
    }
  });

  it('name events by the sample values, never by a placeholder of their own', () => {
    const named = [...examples.values()]
      .flat()
      .filter((line) => /-[in] /.test(line));
    expect(named.length).toBeGreaterThanOrEqual(7);
    for (const line of named) {
      expect(line).toMatch(
        new RegExp(`(${sample.eventId}|'${sample.eventName}')`)
      );
    }
    expect(JSON.stringify([...examples])).not.toMatch(/myName|myEvents/);
  });

  it('show a dry run of the delete of one event and of all of them', () => {
    const lines = examples.get('delete');
    expect(lines.some((line) => / -n .* -d /.test(line))).toBe(true);
    expect(lines.some((line) => line.includes(' -a -d '))).toBe(true);
  });
});
