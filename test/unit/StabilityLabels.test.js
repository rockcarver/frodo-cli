import { beforeAll, describe, expect, it } from '@jest/globals';
import {
  fullName,
  leafCommands,
  loadCommandTree,
} from '../utils/CommandExamples.js';

/**
 * Which commands are still experimental: the whole-configuration delete, reset
 * and presets of `frodo config`, and the `reset` command of each settings type.
 * `frodo dcc` carries no label, and neither do the four verbs of `config` (they
 * are pinned in ConfigGroupAlias.test.js).
 */

// eslint-disable-next-line no-control-regex -- strips colour codes from rendered help
const ANSI = /\x1b\[[0-9;]*m/g;

/** The label of a command, or undefined: the start of the description paragraph of its page. */
function labelOf(command) {
  let text = '';
  command.configureOutput({
    writeOut: (chunk) => (text += chunk),
    writeErr: () => {},
  });
  command.outputHelp();
  const description = text.replace(ANSI, '').split('\n\n')[1] ?? '';
  return /^\[(Experimental|Preview|Deprecated)\]/.exec(description)?.[1];
}

/** Every command below a command, the stubs between and the leaves. */
const allCommands = (command) => [
  command,
  ...command.commands.flatMap(allCommands),
];

describe('the stability labels', () => {
  let groups;

  beforeAll(async () => {
    ({ groups } = await loadCommandTree());
  });

  const group = (name) => groups.find((g) => g.name() === name);

  it('are on none of the commands of dcc', () => {
    const labelled = allCommands(group('dcc'))
      .filter((command) => labelOf(command))
      .map(fullName);
    expect(labelled).toEqual([]);
  });

  it('mark config delete, config reset and every preset command experimental', () => {
    const config = group('config');
    const commands = ['delete', 'reset', 'preset'].flatMap((name) =>
      leafCommands(config.commands.find((c) => c.name() === name))
    );
    expect(commands.length).toBeGreaterThan(2);
    expect(
      commands
        .filter((command) => labelOf(command) !== 'Experimental')
        .map(fullName)
    ).toEqual([]);
  });

  it('mark the reset command of each settings type experimental', () => {
    const resets = groups
      .flatMap((g) => leafCommands(g))
      .filter((command) => command.name() === 'reset');
    expect(resets.map(fullName).sort()).toEqual([
      'frodo admin cookie-domain reset',
      'frodo admin csp reset',
      'frodo authn reset',
      'frodo config reset',
      'frodo email provider reset',
      'frodo idm access-config reset',
      'frodo idm audit reset',
      'frodo idm authentication reset',
      'frodo idm kba reset',
      'frodo idm org-privilege reset',
      'frodo idm password-policy reset',
      'frodo idm ui-config reset',
      'frodo service cors reset',
    ]);
    expect(
      resets
        .filter((command) => labelOf(command) !== 'Experimental')
        .map(fullName)
    ).toEqual([]);
  });
});
