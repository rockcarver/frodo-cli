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
 * `--include secrets` chosen in the invocation editor (`frodo config delete --all --prompt`) must
 * reach the command as typing it does: the editor keeps the values of an option that repeats as a
 * list, and it decides that from the default of the option, so `--include` has a list as its default.
 * Without it the editor stored the plain text `secrets`, the command refused it as "not a list of
 * names" and the run deleted nothing, while the preview of the editor showed the command as valid
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0019-the-command-preview-shows-the-exact-command-to-retype.md,
 * the command preview shows the exact command to retype, so the command must run as the preview says).
 *
 * The prompt that lists the options is replaced by one that picks what a test says and types what a
 * test says into its value box (`onValue`, as the inline editor does); the command file, the editor,
 * the conflict check, the preview, the defaults store and `parseInclude` are the real ones.
 */

let picked = [];
let typedValues = [];
const prompts = [];
jest.unstable_mockModule(
  '../../src/utils/interactive/EscapableMultiSelectPrompt',
  () => ({
    MULTISEL_ESCAPE: Symbol('escapableMultiSelect:escape'),
    escapableMultiSelect: async (config) => {
      prompts.push(config);
      for (const [attributeName, value] of typedValues) {
        config.onValue(attributeName, value);
      }
      return picked;
    },
  })
);

const { runInvocationEditorForCommand } =
  await import('../../src/cli/ResolveInteractiveInputs.ts');
const { serializeCommand } =
  await import('../../src/utils/interactive/CommandPreview.ts');
const { readCommandDefaults, setDefaultsBaseDirForTests } =
  await import('../../src/utils/interactive/DefaultsStore.ts');
const { parseInclude } = await import('../../src/ops/ConfigDeleteInclude.ts');
const configDelete = (await import('../../src/cli/config/config-delete.ts'))
  .default;

/** The command with nothing typed but the connection, parsed so that commander has set its defaults. */
async function parsed(flags = []) {
  const command = configDelete();
  // no login, no prompt of the pass and no action: only what the options hold
  command._lifeCycleHooks = {};
  command.action(async () => {});
  await command.parseAsync([...flags, 'matrix'], { from: 'user' });
  return command;
}

/** Every option of the command: its value and where the value came from. */
const optionsOf = (command) =>
  Object.fromEntries(
    command.options.map((option) => [
      option.attributeName(),
      [
        command.getOptionValue(option.attributeName()),
        command.getOptionValueSource(option.attributeName()),
      ],
    ])
  );

let stateBefore;
beforeEach(() => {
  picked = [];
  typedValues = [];
  prompts.length = 0;
  stateBefore = state.getUseTokenCache();
});
afterEach(() => {
  state.setUseTokenCache(stateBefore);
  process.exitCode = 0;
});

describe('--include secrets chosen in the invocation editor', () => {
  test('is a list of one name, as it is when typed, and the command accepts it', async () => {
    const typed = await parsed(['--all', '--include', 'secrets']);
    const edited = await parsed(['--all']);
    picked = ['include'];
    typedValues = [['include', 'secrets']];

    await runInvocationEditorForCommand(edited);

    expect(edited.getOptionValue('include')).toEqual(['secrets']);
    expect(edited.getOptionValueSource('include')).toBe('cli');
    const parsedValue = parseInclude(edited.getOptionValue('include'));
    expect(Object.hasOwn(parsedValue, 'refusal')).toBe(false);
    expect([...parsedValue.include]).toEqual(['secrets']);
    // and it is the command that was typed: the same options, the same preview
    expect(optionsOf(edited)).toEqual(optionsOf(typed));
    expect(serializeCommand(edited)).toBe(serializeCommand(typed));
    expect(serializeCommand(edited)).toContain('--include secrets');
  });

  test('chosen twice is a list of two, which the command counts once', async () => {
    const edited = await parsed(['--all']);
    picked = ['include'];
    typedValues = [
      ['include', 'secrets'],
      ['include', 'secrets'],
    ];

    await runInvocationEditorForCommand(edited);

    expect(edited.getOptionValue('include')).toEqual(['secrets', 'secrets']);
    expect([...parseInclude(edited.getOptionValue('include')).include]).toEqual(
      ['secrets']
    );
  });

  test('added to one that was typed is a list of both', async () => {
    const edited = await parsed(['--all', '--include', 'secrets']);
    picked = ['include'];
    typedValues = [['include', 'secrets']];

    await runInvocationEditorForCommand(edited);

    expect(edited.getOptionValue('include')).toEqual(['secrets', 'secrets']);
  });

  test('a name that the option does not take is still refused, with the fixed sentence that names what it takes', async () => {
    const edited = await parsed(['--all']);
    picked = ['include'];
    typedValues = [['include', 'bogus']];

    await runInvocationEditorForCommand(edited);

    expect(edited.getOptionValue('include')).toEqual(['bogus']);
    const refusal = parseInclude(edited.getOptionValue('include')).refusal;
    expect(refusal).toContain('does not take that name');
    expect(refusal).toContain('secrets');
    expect(refusal).not.toContain('bogus');
  });

  test('is listed in the editor with nothing said of a value, and is not picked until it is chosen', async () => {
    const edited = await parsed(['--all']);
    picked = [];

    await runInvocationEditorForCommand(edited);

    const choice = prompts
      .at(-1)
      .choices.find((candidate) => candidate.value === 'include');
    expect(choice.name).toBe('--include <type>');
    expect(prompts.at(-1).defaultValues ?? []).not.toContain('include');
    expect(edited.getOptionValue('include')).toEqual([]);
    expect(serializeCommand(edited)).not.toContain('--include');
  });

  test('is never saved as a default, and the editor says that it is used for this run only', async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-include-'));
    setDefaultsBaseDirForTests(folder);
    try {
      const edited = await parsed(['--all', '--save-defaults']);
      picked = ['include'];
      typedValues = [['include', 'secrets']];

      await runInvocationEditorForCommand(edited);

      expect(edited.getOptionValue('include')).toEqual(['secrets']);
      expect(readCommandDefaults(edited)).toEqual({});
    } finally {
      setDefaultsBaseDirForTests(undefined);
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
