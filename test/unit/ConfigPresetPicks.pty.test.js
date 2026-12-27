import cp from 'child_process';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { loadCommandTree } from '../utils/CommandExamples.js';
import { answerReady } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';

/**
 * Decision record 0038 for the selectors of `frodo config preset`: the built-in preset of `describe -i`, the type of
 * `object list -i` and the settings type of `value list -i` get their picker from the registry. Each list is part of the
 * program, so no pick needs a login, and it offers what the option takes.
 */
const { familyEntityPicks } =
  await import('../../src/utils/interactive/EntityPickRegistry.ts');

const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 120000;

describe('the picks of the preset selectors', () => {
  let leaves;
  beforeAll(async () => {
    const { groups } = await loadCommandTree();
    const config = groups.find((group) => group.name() === 'config');
    const preset = config.commands.find((c) => c.name() === 'preset');
    const walk = (command) =>
      command.commands.length === 0
        ? [command]
        : command.commands.flatMap(walk);
    leaves = Object.fromEntries(
      walk(preset).map((leaf) => [
        `${leaf.parent.name()} ${leaf.name()}`,
        leaf,
      ])
    );
  });

  test.each([
    ['preset describe', 'presetId', '-i, --preset-id <id>'],
    ['object list', 'typeId', '-i, --type-id <type>'],
    ['value list', 'settingId', '-i, --setting-id <setting>'],
  ])(
    '%s picks its %s from the values that the option takes, without a login',
    async (leaf, name, flags) => {
      const command = leaves[leaf];
      const option = command.options.find((o) => o.attributeName() === name);
      expect(option.flags).toBe(flags);
      const [pick, ...others] = familyEntityPicks(command);
      expect(others).toEqual([]);
      expect([pick.name, pick.needsLogin]).toEqual([name, false]);
      const offered = await pick.loadFor(command);
      expect(offered).toEqual(option.argChoices);
      expect(offered.length).toBeGreaterThan(1);
    }
  );

  test('the other preset commands pick nothing', () => {
    for (const leaf of ['preset list', 'type list', 'preset check']) {
      expect(familyEntityPicks(leaves[leaf])).toEqual([]);
    }
  });
});

suite('config preset describe, on a real terminal', () => {
  let home;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = createShellTestHome();
  });

  afterEach(() => removeShellTestHome(home));

  test(
    'asks which preset, offers the built-in ones for -i, and describes the pick',
    () => {
      const result = runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: { FRODO_NO_PROMPT: '', NO_COLOR: '__FRODO_PTY_DELETE__' },
        args: ['config', 'preset', 'describe'],
        actions: [
          { type: 'wait_plain', regex: 'which preset', timeoutMs: 30000 },
          { type: 'sleep', ms: 500 },
          { type: 'key', name: 'enter' },
          {
            type: 'wait_plain',
            regex: 'Select built-in preset',
            timeoutMs: 30000,
          },
          { type: 'sleep', ms: 500 },
          { type: 'key', name: 'down' },
          { type: 'key', name: 'enter' },
          ...answerReady({ clear: true }),
          { type: 'wait_exit', timeoutMs: 30000 },
          { type: 'sleep', ms: 300 },
        ],
      });
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).toContain('Types left alone');
      expect(result.plainOutput).toContain('keep services: baseurl');
    },
    TIMEOUT
  );
});
