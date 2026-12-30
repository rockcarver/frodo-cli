/**
 * Unit tests for the delete of variables, without a tenant: the ops function
 * configManagerDeleteVariables (src/ops/configManager/FrConfigVariableOps.ts),
 * which `frodo esv variable delete` runs for the plan of a dry run. The wiring of
 * the command is tested in RegularDeleteCommands.test.js.
 *
 * The facade and the console are mocked before the module is imported (the
 * bundled ESM of frodo-lib cannot load under jest's ESM runtime); OperationRun,
 * ErrorCause and the ops function stay real. The errors of the mocked library
 * have the text of the real ones (a FrodoError whose combined message holds the
 * nested message).
 *
 * What these tests guard (a command that runs many operations runs them all,
 * then fails if any failed:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md
 * and the plain form that an unattended pipeline needs:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md):
 * every variable is deleted, one by one, and one that cannot be deleted is named
 * once and does not hide the others; the run ends with one summary and is false,
 * unless --allow-failures was given; a listing that fails ends the run; a variable
 * that is named but does not exist, and a name that is empty, are errors and
 * never mean "all"; a tenant without variables is not an error; a dry run
 * deletes nothing.
 */
import { jest } from '@jest/globals';

const printed = [];
const messages = (type) =>
  printed.filter((entry) => entry.type === type).map((entry) => entry.msg);
const everything = () => printed.map((entry) => entry.msg).join('\n');

/** The requests that reached the (mocked) library, in order. */
const calls = [];
const deleted = () =>
  calls.filter((call) => call.startsWith('delete ')).map((c) => c.slice(7));
let variables = [];
let failingIds = new Set();
let readFails = false;

const variable = (id) => ({ _id: id, description: `the ${id}` });

/** An error like the library's: the outer message names the variable, the nested one is the cause. */
const libraryError = (outer, inner) =>
  Object.assign(new Error(outer), {
    name: 'FrodoError',
    originalErrors: [new Error(inner)],
    getCombinedMessage: () => `${outer}\n  ${inner}`,
  });

const printError = jest.fn((error, message) =>
  printed.push({
    msg: `${message ?? ''} ${error.getCombinedMessage?.() ?? error.message}`.trim(),
    type: 'error',
  })
);

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: {},
  FrodoError: class FrodoError extends Error {},
  frodo: {
    utils: {
      constants: { CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud' },
      getFilePath: (file) => file,
      saveJsonToFile: () => {},
      readJsonFile: () => ({}),
    },
    cloud: {
      variable: {
        readVariables: async () => {
          calls.push('read');
          if (readFails) {
            throw libraryError('Error reading variables', 'read refused');
          }
          return variables;
        },
        importVariables: async () => {},
        deleteVariable: async (id) => {
          calls.push(`delete ${id}`);
          if (failingIds.has(id)) {
            throw libraryError(
              `Error deleting variable ${id}`,
              `${id} is in use`
            );
          }
          return {};
        },
      },
    },
  },
}));

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError,
  verboseMessage: () => {},
  createProgressIndicator: () => 'indicator',
  updateProgressIndicator: () => {},
  stopProgressIndicator: () => {},
}));
jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({
  csvEscape: (value) => value,
  escapePlaceholders: (value) => value,
  esvToEnv: (value) => value,
  friendlyTimestamp: () => 'now',
}));
jest.unstable_mockModule('../../src/utils/operation/ImportItems', () => ({
  countItems: () => 0,
  recordImportOfFile: () => {},
}));

const { configManagerDeleteVariables } =
  await import('../../src/ops/configManager/FrConfigVariableOps.ts');

const IDS = ['esv-alpha-one', 'esv-bravo-two', 'esv-zion-three'];

beforeEach(() => {
  printed.length = 0;
  calls.length = 0;
  failingIds = new Set();
  readFails = false;
  variables = IDS.map(variable);
  jest.clearAllMocks();
});

describe('configManagerDeleteVariables: all variables', () => {
  test('every variable is deleted, in the order the tenant lists them, and each is named', async () => {
    expect(await configManagerDeleteVariables()).toBe(true);

    expect(calls).toEqual([
      'read',
      'delete esv-alpha-one',
      'delete esv-bravo-two',
      'delete esv-zion-three',
    ]);
    expect(messages(undefined)).toEqual([
      'Deleted variable: esv-alpha-one',
      'Deleted variable: esv-bravo-two',
      'Deleted variable: esv-zion-three',
    ]);
    // a run that went well prints no summary and no error
    expect(messages('error')).toEqual([]);
    expect(messages('warn')).toEqual([]);
  });

  test('a variable that cannot be deleted does not hide the others, is named once, and the result is false', async () => {
    failingIds = new Set(['esv-bravo-two']);

    expect(await configManagerDeleteVariables()).toBe(false);

    expect(deleted()).toEqual(IDS);
    expect(messages(undefined)).toEqual([
      'Deleted variable: esv-alpha-one',
      'Deleted variable: esv-zion-three',
    ]);
    // the failure is printed once: the library's own message names the variable
    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0]).toHaveLength(1);
    expect(
      everything().match(/Error deleting variable esv-bravo-two/g)
    ).toHaveLength(1);
    expect(everything()).not.toContain('Failed to delete variable');
    // and then one summary, with the cause
    expect(messages('error')).toEqual([
      'Error deleting variable esv-bravo-two\n  esv-bravo-two is in use',
      '1 of 3 variables failed:\n  - esv-bravo-two: esv-bravo-two is in use',
    ]);
  });

  test('every failure is counted and named in the one summary', async () => {
    failingIds = new Set(['esv-alpha-one', 'esv-zion-three']);

    expect(await configManagerDeleteVariables()).toBe(false);

    expect(deleted()).toEqual(IDS);
    const summary = messages('error').filter((text) =>
      /^\d+ of \d+/.test(text)
    );
    expect(summary).toEqual([
      '2 of 3 variables failed:\n  - esv-alpha-one: esv-alpha-one is in use\n  - esv-zion-three: esv-zion-three is in use',
    ]);
  });

  test('--allow-failures keeps the result true, and the summary is still printed as a warning', async () => {
    failingIds = new Set(['esv-bravo-two']);

    expect(await configManagerDeleteVariables(undefined, false, true)).toBe(
      true
    );

    expect(deleted()).toEqual(IDS);
    expect(messages('warn')).toEqual([
      '1 of 3 variables failed:\n  - esv-bravo-two: esv-bravo-two is in use\nThe exit code stays 0 because --allow-failures was given.',
    ]);
  });

  test('a listing that fails ends the run: nothing is deleted and the result is false', async () => {
    readFails = true;

    expect(await configManagerDeleteVariables()).toBe(false);

    expect(deleted()).toEqual([]);
    expect(messages('error')).toEqual([
      'Error reading variables\n  read refused',
    ]);
  });

  test('a listing that fails is a failure whatever --allow-failures says', async () => {
    readFails = true;

    expect(await configManagerDeleteVariables(undefined, false, true)).toBe(
      false
    );
    expect(deleted()).toEqual([]);
  });

  test('a tenant without variables is told so and it is not an error', async () => {
    variables = [];

    expect(await configManagerDeleteVariables()).toBe(true);

    expect(deleted()).toEqual([]);
    expect(messages('warn')).toEqual(['No variables found to delete.']);
    expect(messages('error')).toEqual([]);
  });
});

describe('configManagerDeleteVariables: a dry run', () => {
  test('lists what would be deleted and sends no delete request', async () => {
    expect(await configManagerDeleteVariables(undefined, true)).toBe(true);

    expect(calls).toEqual(['read']);
    expect(messages(undefined)).toEqual([
      'Dry run: Deleting variable: esv-alpha-one',
      'Dry run: Deleting variable: esv-bravo-two',
      'Dry run: Deleting variable: esv-zion-three',
    ]);
  });

  test('a tenant without variables is told so', async () => {
    variables = [];

    expect(await configManagerDeleteVariables(undefined, true)).toBe(true);

    expect(messages('warn')).toEqual(['No variables found to delete.']);
  });

  test('a listing that fails is an error', async () => {
    readFails = true;

    expect(await configManagerDeleteVariables(undefined, true)).toBe(false);
  });

  test('the dry run of one variable lists only that one', async () => {
    expect(await configManagerDeleteVariables('esv-bravo-two', true)).toBe(
      true
    );

    expect(deleted()).toEqual([]);
    expect(messages(undefined)).toEqual([
      'Dry run: Deleting variable: esv-bravo-two',
    ]);
  });

  test('the dry run of a variable that does not exist is an error too, and deletes nothing', async () => {
    expect(await configManagerDeleteVariables('esv-matrix-missing', true)).toBe(
      false
    );

    expect(deleted()).toEqual([]);
    expect(messages('error')).toEqual([
      "Variable 'esv-matrix-missing' not found.",
    ]);
  });
});

describe('configManagerDeleteVariables: one variable by its id', () => {
  test('only that variable is deleted', async () => {
    expect(await configManagerDeleteVariables('esv-bravo-two')).toBe(true);

    expect(deleted()).toEqual(['esv-bravo-two']);
    expect(messages(undefined)).toEqual(['Deleted variable: esv-bravo-two']);
  });

  test('a variable that does not exist is an error and nothing is deleted', async () => {
    expect(await configManagerDeleteVariables('esv-matrix-missing')).toBe(
      false
    );

    expect(deleted()).toEqual([]);
    expect(messages('error')).toEqual([
      "Variable 'esv-matrix-missing' not found.",
    ]);
    expect(messages('warn')).toEqual([]);
  });

  test('a variable that does not exist is an error whatever --allow-failures says', async () => {
    expect(
      await configManagerDeleteVariables('esv-matrix-missing', false, true)
    ).toBe(false);
  });

  test('the id must match exactly, not as a prefix', async () => {
    expect(await configManagerDeleteVariables('esv-bravo')).toBe(false);

    expect(deleted()).toEqual([]);
  });

  test('a variable that cannot be deleted is an error', async () => {
    failingIds = new Set(['esv-bravo-two']);

    expect(await configManagerDeleteVariables('esv-bravo-two')).toBe(false);

    expect(deleted()).toEqual(['esv-bravo-two']);
    expect(messages('error').join('\n')).toContain('esv-bravo-two is in use');
  });

  test('an empty name is an error, not "all": nothing is deleted', async () => {
    expect(await configManagerDeleteVariables('')).toBe(false);

    expect(deleted()).toEqual([]);
    expect(messages('error')).toEqual(["Variable '' not found."]);
  });

  test('an empty name does not mean "all" in a dry run either', async () => {
    expect(await configManagerDeleteVariables('', true)).toBe(false);

    expect(messages(undefined)).toEqual([]);
  });
});
