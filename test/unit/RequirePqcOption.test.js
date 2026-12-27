/**
 * Which commands of the tree take `--require-pqc`. A command that has `-k, --insecure` makes a connection to a tenant;
 * the two commands that list their connection options themselves are named here, because a command that loses the option
 * refuses it as unknown and nothing else fails.
 */
import { beforeAll, describe, expect, test } from '@jest/globals';
import { fullName, loadLeafCommands } from '../utils/CommandExamples.js';

const takes = (command, long) =>
  command.options.some((option) => option.long === long);

describe('--require-pqc', () => {
  let commands;

  beforeAll(async () => {
    commands = await loadLeafCommands();
  });

  test('is on every command that has -k', () => {
    const connecting = commands.filter((command) =>
      takes(command, '--insecure')
    );
    expect(connecting.length).toBeGreaterThan(100);
    expect(
      connecting
        .filter((command) => !takes(command, '--require-pqc'))
        .map(fullName)
    ).toEqual([]);
  });

  test.each([
    ['frodo app template download'],
    ['frodo conn service-account add'],
  ])('is on %s', (name) => {
    const command = commands.find((candidate) => fullName(candidate) === name);
    expect(takes(command, '--require-pqc')).toBe(true);
  });
});
