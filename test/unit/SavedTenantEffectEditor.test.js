import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';

/**
 * What the invocation editor does with an option that changes what a run does to a tenant or to its
 * connection (https://github.com/rockcarver/frodo-cli/issues/1673), on the real command of each of the
 * attributes of the rule: it still lets a person pick it for the run in front of them, it holds for that run,
 * `--save-defaults` does not write it, the other options of the same save are written, and the editor says
 * what it did not keep. The prompt that lists the options is replaced by one that picks what a test
 * says; the command files, the editor, the store and the state handlers are the real ones. The store of
 * the rule for every command of the tree is ConfirmationBypassDefaults.test.js, what a terminal does with
 * an entry that is already in the file is SavedTenantEffectDefaults.pty.test.js.
 */

let picked = [];
jest.unstable_mockModule(
  '../../src/utils/interactive/EscapableMultiSelectPrompt',
  () => ({
    MULTISEL_ESCAPE: Symbol('escapableMultiSelect:escape'),
    escapableMultiSelect: async () => picked,
  })
);

const { runInvocationEditorForCommand } =
  await import('../../src/cli/ResolveInteractiveInputs.ts');
const { commandStoreKey, readCommandDefaults, setDefaultsBaseDirForTests } =
  await import('../../src/utils/interactive/DefaultsStore.ts');
const load = async (file) => (await import(`../../src/cli/${file}.ts`)).default;

/**
 * One row for each attribute of the rule: a real command that declares it, the flag words that make
 * the command parse, the option that is picked next to it (an ordinary one) and what it saves as.
 */
const ROWS = [
  {
    attribute: 'insecure',
    flags: '-k, --insecure',
    command: 'journey/journey-list',
    ordinary: ['long', true],
  },
  {
    attribute: 'allowInsecure',
    flags: '--allow-insecure',
    command: 'conn/conn-set',
  },
  {
    attribute: 'allowLocalMasterKey',
    flags: '--allow-local-master-key',
    command: 'conn/conn-set',
  },
  {
    attribute: 'allowFailures',
    flags: '--allow-failures',
    command: 'journey/journey-delete',
    args: ['-i', 'Login'],
    ordinary: ['dryRun', true],
  },
  {
    attribute: 'allowUnauthenticated',
    flags: '--allow-unauthenticated',
    command: 'mcp/server/server-start',
    ordinary: ['dryRun', true],
  },
  {
    attribute: 'llt',
    flags: '--llt',
    command: 'admin/admin-create-oauth2-client-with-admin-privileges',
  },
  {
    attribute: 'clean',
    flags: '--clean',
    command: 'service/service-import',
    ordinary: ['all', true],
  },
  {
    attribute: 'deep',
    flags: '--deep',
    command: 'journey/journey-delete',
    args: ['-i', 'Login'],
    ordinary: ['dryRun', true],
  },
];

let home;
let messages;
beforeEach(() => {
  picked = [];
  messages = [];
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-tenant-effect-'));
  setDefaultsBaseDirForTests(home);
  jest.spyOn(console, 'error').mockImplementation((...args) => {
    messages.push(args.join(' '));
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  setDefaultsBaseDirForTests(undefined);
  fs.rmSync(home, { recursive: true, force: true });
  state.setUseTokenCache(true);
  process.exitCode = 0;
});

/** The command with its arguments parsed, so that commander has set its defaults; no login, no action. */
async function parsed(setup, args) {
  const command = setup();
  command._lifeCycleHooks = {};
  command.action(async () => {});
  await command.parseAsync([...args, '--save-defaults'], { from: 'user' });
  return command;
}

const storeFile = () => path.join(home, 'Defaults.json');

describe.each(ROWS.map((row) => [row.attribute, row]))(
  '%s picked in the editor with --save-defaults',
  (_attribute, row) => {
    const ordinary = row.ordinary;
    const [other, otherValue] = ordinary ?? [];

    test('holds for this run, is not written, and the editor says so', async () => {
      const command = await parsed(await load(row.command), row.args ?? []);
      picked = [row.attribute];

      await runInvocationEditorForCommand(command);

      expect(command.getOptionValue(row.attribute)).toBe(true);
      expect(command.getOptionValueSource(row.attribute)).toBe('cli');
      expect(fs.existsSync(storeFile())).toBe(false);
      expect(readCommandDefaults(command)).toEqual({});
      const text = messages.join('\n');
      expect(text).toContain(
        `Not saved as a default, used for this run only: ${row.flags}.`
      );
      expect(text).not.toMatch(/Saved \d+ option/);
    });

    if (ordinary) {
      test('with another option: that one is written, this one is not, and the message names it alone', async () => {
        const command = await parsed(await load(row.command), row.args ?? []);
        picked = [row.attribute, other];

        await runInvocationEditorForCommand(command);

        expect(command.getOptionValue(row.attribute)).toBe(true);
        expect(command.getOptionValue(other)).toBe(otherValue);
        expect(readCommandDefaults(command)).toEqual({ [other]: otherValue });
        expect(
          JSON.parse(fs.readFileSync(storeFile(), 'utf8'))[
            commandStoreKey(command)
          ]
        ).toEqual({ [other]: otherValue });
        const text = messages.join('\n');
        expect(text).toMatch(/Saved 1 option as defaults for '[^']+'\./);
        expect(text).toContain(
          `Not saved as a default, used for this run only: ${row.flags}.`
        );
      });

      test('without --save-defaults nothing is written and nothing is said', async () => {
        const command = (await load(row.command))();
        command._lifeCycleHooks = {};
        command.action(async () => {});
        await command.parseAsync(row.args ?? [], { from: 'user' });
        picked = [row.attribute, other];

        await runInvocationEditorForCommand(command);

        expect(fs.existsSync(storeFile())).toBe(false);
        expect(messages.join('\n')).not.toContain('Not saved as a default');
      });
    }
  }
);

describe('a run without a terminal applies nothing from the store', () => {
  // FRODO_TEST=1 closes the prompt gate, as a pipe or a script does: the pass returns before it reads the store
  const NO_TERMINAL = [
    {
      attribute: 'insecure',
      command: 'journey/journey-list',
      args: [],
      ordinary: ['long', true],
    },
    {
      attribute: 'allowFailures',
      command: 'journey/journey-delete',
      args: ['-i', 'Login'],
      ordinary: ['dryRun', true],
    },
    {
      attribute: 'deep',
      command: 'journey/journey-delete',
      args: ['-i', 'Login'],
      ordinary: ['dryRun', true],
    },
    {
      attribute: 'clean',
      command:
        'config-manager/config-manager-pull/config-manager-pull-journeys',
      args: [],
      ordinary: ['deps', false],
    },
  ];

  test.each(NO_TERMINAL.map((row) => [row.attribute, row]))(
    '%s and an ordinary option in the file: neither is applied',
    async (_attribute, row) => {
      const { resolveInteractiveInputs } =
        await import('../../src/cli/ResolveInteractiveInputs.ts');
      const { writeDefaultsStore } =
        await import('../../src/utils/interactive/DefaultsStore.ts');
      const [other] = row.ordinary;
      const command = (await load(row.command))();
      command._lifeCycleHooks = {};
      command.action(async () => {});
      await command.parseAsync(row.args, { from: 'user' });
      writeDefaultsStore({
        [commandStoreKey(command)]: {
          [row.attribute]: true,
          [row.ordinary[0]]: row.ordinary[1],
        },
      });

      await resolveInteractiveInputs(command);

      expect(command.getOptionValueSource(row.attribute)).not.toBe('cli');
      expect(command.getOptionValueSource(other)).not.toBe('cli');
      expect(command.getOptionValue(row.attribute)).not.toBe(true);
    }
  );
});
