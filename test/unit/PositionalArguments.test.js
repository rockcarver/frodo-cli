import { beforeAll, describe, expect, it } from '@jest/globals';
import { loadCommandTree } from '../utils/CommandExamples.js';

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

beforeAll(async () => {
  commands = allCommands((await loadCommandTree()).groups);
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
