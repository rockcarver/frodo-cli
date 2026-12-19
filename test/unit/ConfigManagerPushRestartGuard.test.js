/**
 * `frodo config push restart` asks before it restarts the environment
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md,
 * confirmation first): a terminal is asked and the default answer is no, a run that nobody can be asked about is refused with
 * an error that names `-y, --yes`, and `-y, --yes` answers the question. `-s` only reads the status and never asks. `--check`
 * runs its check without a question and asks only when the check finds ESVs to load, which is where a run without a terminal
 * is refused: before anything restarts.
 *
 * The part that happens before the login (a plain restart without a terminal and without `-y, --yes` is refused before the
 * login) is in ConfigManagerPlainForm.test.js, which runs the real command. Here the operation is run with the library, the
 * terminal and the question stubbed, so that every branch is seen, including the ones that the fake tenant cannot reach (it
 * serves no restart status).
 */
import { jest } from '@jest/globals';

const HOST = 'https://openam-matrix.example.com/am';

const printed = [];
const messages = (type) =>
  printed.filter((entry) => entry.type === type).map((entry) => entry.msg);

let terminal = true;
let answer = true;
const asked = [];

const readStatus = jest.fn();
const checkForUpdates = jest.fn();
const applyUpdates = jest.fn();

jest.unstable_mockModule('@inquirer/confirm', () => ({
  default: async (options) => {
    asked.push(options);
    return answer;
  },
}));
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { cloud: { startup: { readStatus, checkForUpdates, applyUpdates } } },
  state: { getHost: () => HOST, getRealm: () => 'alpha' },
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({
      msg: `${message ?? ''} ${error?.message ?? error}`.trim(),
      type: 'error',
    }),
}));
jest.unstable_mockModule('../../src/utils/interactive/PromptGateState', () => ({
  canPrompt: () => terminal,
}));

const { configManagerRestart } =
  await import('../../src/configManagerOps/FrConfigRestartOps.ts.ts');

/** What the tenant has to load: nothing, or one secret that is not loaded yet. */
const NOTHING_TO_LOAD = { secrets: [], variables: [] };
const SOMETHING_TO_LOAD = { secrets: [{ _id: 'esv-a' }], variables: [] };

beforeEach(() => {
  printed.length = 0;
  asked.length = 0;
  terminal = true;
  answer = true;
  readStatus.mockReset().mockResolvedValue('ready');
  checkForUpdates.mockReset().mockResolvedValue(NOTHING_TO_LOAD);
  applyUpdates.mockReset().mockResolvedValue(true);
});

describe('a restart that nobody confirmed does not happen', () => {
  test('without a terminal and without -y it is refused with an error that names -y, --yes, and nothing restarts', async () => {
    terminal = false;

    expect(await configManagerRestart()).toBe(false);

    expect(applyUpdates).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
    expect(messages('error')).toEqual([
      expect.stringMatching(
        /^Refusing to restart the environment without confirmation: there is no interactive terminal to ask\. Pass -y\/--yes to go ahead without asking\.$/
      ),
    ]);
  });

  test('with -y it restarts without a question, with or without a terminal', async () => {
    for (terminal of [true, false]) {
      expect(await configManagerRestart(false, false, false, true)).toBe(true);
    }

    expect(applyUpdates).toHaveBeenCalledTimes(2);
    expect(applyUpdates).toHaveBeenCalledWith(false);
    expect(asked).toEqual([]);
    expect(messages('error')).toEqual([]);
  });

  test('with -y and --wait it waits for the restart to end', async () => {
    expect(await configManagerRestart(false, false, true, true)).toBe(true);

    expect(applyUpdates).toHaveBeenCalledWith(true);
  });

  test('a terminal is asked what happens and where, and the default answer is no', async () => {
    expect(await configManagerRestart()).toBe(true);

    expect(asked).toHaveLength(1);
    expect(asked[0].default).toBe(false);
    expect(asked[0].message).toBe('Restart the environment? Continue?');
    expect(messages('warn')).toEqual([
      expect.stringContaining(`restarts the AM and IDM pods of ${HOST}`),
    ]);
    expect(messages('warn')[0]).toContain('up to 10 minutes');
    expect(applyUpdates).toHaveBeenCalledTimes(1);
  });

  test('a no from the terminal restarts nothing, says so and fails', async () => {
    answer = false;

    expect(await configManagerRestart()).toBe(false);

    expect(applyUpdates).not.toHaveBeenCalled();
    expect(messages('warn')).toContain('Nothing was changed.');
  });
});

describe('-s only reads the status', () => {
  test.each([[true], [false]])(
    'it never asks and never restarts (terminal: %s)',
    async (isTerminal) => {
      terminal = isTerminal;
      readStatus.mockResolvedValue('restarting');

      expect(await configManagerRestart(true)).toBe(true);

      expect(messages('error')).toEqual([]);
      expect(asked).toEqual([]);
      expect(applyUpdates).not.toHaveBeenCalled();
      expect(checkForUpdates).not.toHaveBeenCalled();
      expect(printed).toEqual([{ msg: 'restarting', type: undefined }]);
    }
  );
});

describe('--check asks only if the check finds ESVs to load', () => {
  test('with nothing to load it is a success without a question, without a terminal and without -y', async () => {
    terminal = false;

    expect(await configManagerRestart(false, true)).toBe(true);

    expect(asked).toEqual([]);
    expect(applyUpdates).not.toHaveBeenCalled();
    expect(messages('error')).toEqual([]);
    expect(printed.map(({ msg }) => msg)).toContain(
      'All ESVs loaded - not restarting'
    );
  });

  test('with ESVs to load, without a terminal and without -y, it is refused before anything restarts', async () => {
    terminal = false;
    checkForUpdates.mockResolvedValue(SOMETHING_TO_LOAD);

    expect(await configManagerRestart(false, true)).toBe(false);

    expect(checkForUpdates).toHaveBeenCalledTimes(1);
    expect(applyUpdates).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
    expect(messages('error')).toEqual([
      expect.stringContaining('Pass -y/--yes to go ahead without asking'),
    ]);
  });

  test('with ESVs to load and -y it restarts', async () => {
    terminal = false;
    checkForUpdates.mockResolvedValue(SOMETHING_TO_LOAD);

    expect(await configManagerRestart(false, true, false, true)).toBe(true);

    expect(applyUpdates).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([]);
  });

  test('with ESVs to load a terminal is asked, after the check', async () => {
    checkForUpdates.mockResolvedValue(SOMETHING_TO_LOAD);
    answer = false;

    expect(await configManagerRestart(false, true)).toBe(false);

    expect(asked).toHaveLength(1);
    expect(applyUpdates).not.toHaveBeenCalled();
  });
});

describe('a restart that is already under way', () => {
  test('is said and fails before any question', async () => {
    readStatus.mockResolvedValue('restarting');

    expect(await configManagerRestart()).toBe(false);

    expect(asked).toEqual([]);
    expect(applyUpdates).not.toHaveBeenCalled();
    expect(messages('error')).toEqual(['Environment already restarting.']);
  });
});
