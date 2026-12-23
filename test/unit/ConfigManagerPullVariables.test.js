import { execFileSync } from 'child_process';
import { beforeEach, describe, expect, it } from '@jest/globals';
import setupPullVariables from '../../src/cli/config-manager/config-manager-pull/config-manager-pull-variables.ts';
import {
  formatEnvAssignment,
  readerOfVariableFiles,
} from '../../src/configManagerOps/FrConfigVariableOps.ts';

/**
 * `frodo config-manager pull variables --dump` prints `NAME='value'` lines that
 * are meant to be sourced into a shell, so a value must come back unchanged
 * whatever it contains. `--dump` and `-r` cannot be combined: the report path
 * returns before the dump, so `--dump` would be silently ignored
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0032-mutually-exclusive-options-are-declared-and-never-contradict-a-requirement.md,
 * mutually exclusive options are declared).
 */

const sourced = (line) =>
  execFileSync('sh', ['-c', `${line}\nprintf %s "$ESV_X"`], {
    encoding: 'utf8',
  });

describe('formatEnvAssignment', () => {
  it('writes a plain value as it always did', () => {
    expect(formatEnvAssignment('ESV_X', 'plain value')).toBe(
      "ESV_X='plain value'"
    );
    expect(formatEnvAssignment('ESV_X', 'a,b,c,d')).toBe("ESV_X='a,b,c,d'");
  });

  it("escapes a single quote as '\\''", () => {
    expect(formatEnvAssignment('ESV_X', "it's")).toBe("ESV_X='it'\\''s'");
  });

  it('writes a missing value as an empty string, not as the word undefined', () => {
    expect(formatEnvAssignment('ESV_X', undefined)).toBe("ESV_X=''");
    expect(formatEnvAssignment('ESV_X', null)).toBe("ESV_X=''");
  });

  const values = [
    'plain',
    "it's",
    "a 'quoted' word",
    "'",
    "''",
    "'; echo pwned; '",
    '$(echo pwned)',
    '`echo pwned`',
    '$HOME',
    '"double"',
    'back\\slash',
    '{"allow":["145.118.0.0/16"],"note":"x\'y"}',
    'two\nlines',
    '',
  ];

  (process.platform === 'win32' ? it.skip : it).each(values)(
    'sourced in a shell, %j comes back unchanged',
    (value) => {
      expect(sourced(formatEnvAssignment('ESV_X', value))).toBe(value);
    }
  );
});

describe('frodo config-manager pull variables options', () => {
  const options = setupPullVariables().options;
  const dump = options.find((o) => o.long === '--dump');
  const report = options.find((o) => o.long === '--report');

  it('reports with -r and dumps with a long form only', () => {
    // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md
    // (options of the configuration commands): -u is the unlock of a promotion
    expect(dump.short).toBeUndefined();
    expect(report.short).toBe('-r');
  });

  it('declares the conflict on both options, and says so in the help', () => {
    expect(dump.conflictsWith).toContain('report');
    expect(report.conflictsWith).toContain('dump');
    expect(dump.description).toContain('Cannot be used with -r');
    expect(report.description).toContain('Cannot be used with --dump');
  });
});

/**
 * The reader of `push variables` hands the library every file that the command has always taken for a variable file: any letter
 * case of the ending `.json` (the library takes the lower case only), and a folder with such a name.
 */
describe('readerOfVariableFiles', () => {
  const file = (name, isDirectory = false) => ({ name, isDirectory });
  const reads = [];
  const reader = (entries) => ({
    listDirectory: async (path) =>
      path === 'esvs/variables' ? entries : [file('X.JSON')],
    readFile: async (path) => {
      reads.push(path);
      return path;
    },
  });
  const listed = async (entries) =>
    (
      await readerOfVariableFiles(reader(entries)).listDirectory(
        'esvs/variables'
      )
    ).map(({ name, isDirectory }) => [name, isDirectory]);

  beforeEach(() => {
    reads.length = 0;
  });

  it('lists every ending of .json in the lower case and reads the file under its own name', async () => {
    const wrapped = readerOfVariableFiles(
      reader([file('a.JSON'), file('b.Json'), file('c.json'), file('d.txt')])
    );

    expect(
      (await wrapped.listDirectory('esvs/variables')).map(({ name }) => name)
    ).toEqual(['a.json', 'b.json', 'c.json', 'd.txt']);
    await wrapped.readFile('esvs/variables/a.json');
    await wrapped.readFile('esvs/variables/c.json');
    expect(reads).toEqual(['esvs/variables/a.JSON', 'esvs/variables/c.json']);
  });

  it('hides neither of two names that differ in the case of the ending only', async () => {
    const wrapped = readerOfVariableFiles(
      reader([file('a.JSON'), file('a.json')])
    );

    expect(
      (await wrapped.listDirectory('esvs/variables')).map(({ name }) => name)
    ).toEqual(['a.JSON.json', 'a.json']);
    await wrapped.readFile('esvs/variables/a.JSON.json');
    await wrapped.readFile('esvs/variables/a.json');
    expect(reads).toEqual(['esvs/variables/a.JSON', 'esvs/variables/a.json']);
  });

  it('lists a folder with such a name as a file, so that reading it fails it', async () => {
    expect(
      await listed([
        file('a.json', true),
        file('b.JSON', true),
        file('c', true),
      ])
    ).toEqual([
      ['a.json', false],
      ['b.json', false],
      ['c', true],
    ]);
  });

  it('leaves another folder as the reader lists it', async () => {
    expect(
      await readerOfVariableFiles(reader([])).listDirectory('esvs/secrets')
    ).toEqual([file('X.JSON')]);
  });

  it('is nothing for a folder that is not there', async () => {
    expect(
      await readerOfVariableFiles(reader(undefined)).listDirectory(
        'esvs/variables'
      )
    ).toBeUndefined();
  });
});
