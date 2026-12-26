import cp from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from '@jest/globals';
import {
  fullName,
  leafCommands,
  loadCommandTree,
} from '../utils/CommandExamples.js';

const launch = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../dist/launch.cjs'
);

/**
 * A positional argument of a command is one of the four login arguments, which
 * say where to log in and as whom. What a command works on, in a tenant or in
 * a file, is named by an option (`-i`, `-n`, `-f` and so on), so that its
 * help, its picker and the command preview treat it as they treat the same
 * thing on every other command. A command that only changes local settings may
 * take the value it sets as a positional argument. Those are listed below.
 */

const LOGIN_ARGUMENTS = ['[host]', '[realm]', '[username]', '[password]'];

/**
 * The value arguments of the commands that only change local settings, by
 * command. A new command is added only if it changes nothing but a local
 * setting.
 */
const VALUE_ARGUMENTS = {
  'conn alias add': ['<alias>'],
  'settings theme autodetect': ['[state]'],
  'settings theme background': ['<name>'],
  'settings theme contrast': ['<tier>'],
  'settings theme set': ['<name>'],
};

const termOf = (argument) => {
  const name = `${argument.name()}${argument.variadic ? '...' : ''}`;
  return argument.required ? `<${name}>` : `[${name}]`;
};

/** Every command of the tree, the groups included, by its path. */
function allCommands(commands, parent = '', found = []) {
  for (const command of commands) {
    const path = `${parent}${command.name()}`;
    found.push({ path, terms: command.registeredArguments.map(termOf) });
    allCommands(command.commands, `${path} `, found);
  }
  return found;
}

let commands = [];
let leaves = [];

beforeAll(async () => {
  const { groups } = await loadCommandTree();
  commands = allCommands(groups);
  leaves = groups.flatMap((group) => leafCommands(group));
});

describe('positional arguments', () => {
  it('finds the arguments of the command tree', () => {
    const terms = new Map(commands.map((c) => [c.path, c.terms]));
    expect(commands.length).toBeGreaterThan(300);
    expect(terms.get('journey list')).toEqual(LOGIN_ARGUMENTS);
  });

  it('are the login arguments, or a listed value of a local setting', () => {
    const offending = commands.flatMap(({ path, terms }) =>
      terms
        .filter(
          (term) =>
            !LOGIN_ARGUMENTS.includes(term) &&
            !VALUE_ARGUMENTS[path]?.includes(term)
        )
        .map((term) => `frodo ${path} ${term}`)
    );
    expect(offending).toEqual([]);
  });

  it('are listed only while the command takes them', () => {
    const terms = new Map(commands.map((c) => [c.path, c.terms]));
    const stale = Object.entries(VALUE_ARGUMENTS).flatMap(([path, listed]) =>
      listed
        .filter((term) => !terms.get(path)?.includes(term))
        .map((term) => `frodo ${path} ${term}`)
    );
    expect(stale).toEqual([]);
  });
});

/**
 * The line that has one argument too many is usually one that holds a password
 * (a realm typed on a command that takes none), and what is refused goes to the
 * terminal, to CI logs and to any log that keeps stderr. So the refusal gives
 * the counts and no value.
 */
describe('the refusal of an extra argument', () => {
  const SECRET = 'Made-Up-Passw0rd-7';

  /** What the command prints when one argument too many is given, and how it ends. */
  async function refusalOf(command) {
    let output = '';
    let code;
    command.exitOverride().configureOutput({
      writeOut: (text) => (output += text),
      writeErr: (text) => (output += text),
    });
    const values = command.registeredArguments.map(
      (_argument, index) => `Made-Up-Value-${index}`
    );
    try {
      await command.parseAsync([...values, SECRET], { from: 'user' });
    } catch (error) {
      code = error.code;
    }
    return { output, code, expected: values.length };
  }

  it('names no value, on any command', async () => {
    const offending = [];
    let refused = 0;
    for (const leaf of leaves) {
      // a variadic argument takes any number of values
      if (leaf.registeredArguments.some((a) => a.variadic)) continue;
      const { output, code, expected } = await refusalOf(leaf);
      if (code === undefined || /Made-Up-/.test(output)) {
        offending.push(`${fullName(leaf)} (${code})`);
      }
      if (code === 'commander.excessArguments') {
        refused += 1;
        const count = `Expected ${expected} argument${expected === 1 ? '' : 's'} but got ${expected + 1}.`;
        if (!output.includes(count)) offending.push(`${fullName(leaf)}: count`);
      }
    }
    expect(offending).toEqual([]);
    expect(refused).toBeGreaterThan(300);
  });

  it('names no value on the built command line', () => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        'esv',
        'secret',
        'list',
        'https://tenant.example.com/am',
        'alpha',
        'admin',
        SECRET,
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, FRODO_NO_PROMPT: '1', NO_COLOR: '1' },
        timeout: 60000,
      }
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "error: too many arguments for 'list'. Expected 3 arguments but got 4."
    );
    expect(`${result.stdout}${result.stderr}`).not.toContain(SECRET);
    expect(`${result.stdout}${result.stderr}`).not.toContain(
      'tenant.example.com'
    );
  });
});
