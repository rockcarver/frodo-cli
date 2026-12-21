import fs from 'fs';
import { describe, expect, jest, test } from '@jest/globals';
import { Command, Option } from 'commander';

/**
 * `config pull journeys` and `config push journeys` include what a journey needs by default, and
 * `--no-deps` leaves it out:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md
 * (options of the configuration commands).
 *
 * What the two commands do with the dependencies is not run here any more: the commands run on the
 * library's `pullJourneys` and `pushJourneys`, and the table of ConfigManagerJourneysFakeTenant.test.js
 * runs the real CLI against a fake tenant for it, with the real library. Its rows, by what this
 * suite used to pin with the library replaced by a stub:
 * - a named journey brings its inner journeys and the scripts of both: `pull: a journey that needs an
 *   inner journey, by its id`, `pull: a diamond of inner journeys, the top is named`, `pull: a circle of
 *   inner journeys, one is named`, `pull: a journey that is its own inner journey, it is named`;
 * - `--no-deps` leaves them out: `pull: a journey by its id, --no-deps`, `pull: a journey that needs an
 *   inner journey, --no-deps`, `push: a journey that needs an inner journey, --no-deps, the tenant does
 *   not hold it`, `push: a diamond of inner journeys, the top is named, --no-deps`;
 * - a push of a journey whose script, content file or inner journey has no usable file fails it and the
 *   journeys that need it, the others are pushed, one summary names them, exit 1 (and 0 with
 *   `--allow-failures`): the rows `push: the file of a script is missing`, `push: the content of a script is
 *   missing`, `push: an inner journey has no folder, the tenant does not hold it`, `push: the tenant fails
 *   the journey that another one needs`, with and without `--allow-failures`;
 * - a script in a page node is read and a node whose script is `[Empty]` or that does not use it needs no file:
 *   `pull: a scripted node inside a page node`, `push: a custom page node with its inner nodes`, `pull: a node that has
 *   no script, and one that uses none`, `push: a node that has no script, and a node that uses none`;
 * - a name with a control character is shown escaped: `pull: a journey whose id holds a control character`, `push: the
 *   file of a journey holds an id with a control character`;
 * - the realm as the command line gives it (`alpha`, `/alpha`, `alpha/`): `push: the realm is given as alpha`, `push: the
 *   realm is given as /alpha`, `push: the realm is given as alpha/`, and `push: a realm that the tenant does not have`.
 * What stays here is what has no request to show: the options that the two commands declare, and the
 * entry of MIGRATION.md.
 */

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  frodo: {
    authn: { journey: {} },
    utils: {
      constants: {
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        DEFAULT_REALM_KEY: '__default__realm__',
      },
    },
  },
  state: {
    getDeploymentType: () => 'classic',
    getRealm: () => undefined,
    setRealm: () => {},
    getVerbose: () => false,
  },
}));
jest.unstable_mockModule('../../src/utils/Config', () => ({
  extractFrConfigDataToFile: () => ({}),
}));
jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({
  existScript: () => false,
  realmList: async () => [],
  safeFileName: (name) => name,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  debugMessage: jest.fn(),
  printError: jest.fn(),
  printMessage: jest.fn(),
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(...args) {
      super(...args);
      this.argument('[host]')
        .argument('[realm]')
        .argument('[username]')
        .argument('[password]');
    }

    handleDefaultArgsAndOpts() {}
    usesRealm() {
      return this;
    }
    multiOp() {
      return this.addOption(new Option('--allow-failures'));
    }
    // adds --allow-unresolved-esv on a command that writes text or files that can name an ESV placeholder; the mock only lets the chain go on
    writesEsvPlaceholders() {
      return this;
    }
  },
  ListOption: class extends Option {},
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: { command: (text) => text },
}));

const pullCommand = (
  await import('../../src/cli/config-manager/config-manager-pull/config-manager-pull-journeys')
).default;
const pushCommand = (
  await import('../../src/cli/config-manager/config-manager-push/config-manager-push-journeys')
).default;

describe('the commands', () => {
  /** Parses the command as the shell would; an option that the command does not know throws. */
  async function parse(setup, ...args) {
    const program = setup();
    program.exitOverride();
    program.configureOutput({ writeErr: () => {}, writeOut: () => {} });
    program.action(() => {});
    await program.parseAsync([...args, 'matrix', 'alpha'], { from: 'user' });
  }

  test.each([
    ['pull', () => pullCommand, '--pull-dependencies'],
    ['push', () => pushCommand, '--push-dependencies'],
  ])('(j) %s: %s is not an option any more', async (_verb, setup, option) => {
    await expect(parse(setup(), option)).rejects.toMatchObject({
      code: 'commander.unknownOption',
    });
    await expect(parse(setup(), '-d')).rejects.toMatchObject({
      code: 'commander.unknownOption',
    });
  });

  test('(j) both commands declare --no-deps and nothing else for the dependencies', () => {
    for (const setup of [pullCommand, pushCommand]) {
      const program = setup();
      const options = program.options.filter((option) =>
        /dependenc|deps/.test(option.long)
      );

      expect(options.map((option) => option.flags)).toEqual(['--no-deps']);
      expect(options[0].negate).toBe(true);
      expect(options[0].short).toBeUndefined();
    }
  });
});

describe('MIGRATION.md', () => {
  const migration = fs.readFileSync(
    new URL('../../MIGRATION.md', import.meta.url),
    'utf8'
  );

  /** The entry of this change: from its first line to the entry that follows it. */
  const entry = (() => {
    const start = migration.indexOf(
      '**`pull journeys` and `push journeys` include what a journey needs'
    );
    const end = migration.indexOf('\n**', start + 1);
    return start === -1 ? undefined : migration.slice(start, end);
  })();

  test('(j) says that journeys include their dependencies by default and that --no-deps turns it off', () => {
    expect(entry).toBeDefined();
    expect(entry).toContain('--no-deps');
    expect(entry).toContain('--pull-dependencies');
    expect(entry).toContain('--push-dependencies');
    expect(entry).toContain('exit code 1');
    expect(entry).toContain('is not pushed');
    expect(entry).toContain(
      'https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md'
    );
  });

  test('the two options are not in the table of the options that are left with a long form only', () => {
    const rows = migration
      .split('\n')
      .filter((line) => /^\|\s*`-d, --(pull|push)-dependencies`/.test(line));

    expect(rows).toEqual([]);
  });
});
