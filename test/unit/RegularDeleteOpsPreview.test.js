import { jest } from '@jest/globals';

/**
 * The preview of a regular delete where the fake tenant has no route
 * (`esv variable delete`): the operations of the command with a mocked
 * facade, so that the requests that reach the library are the proof. A
 * preview reads and never deletes, a variable that is not there fails it
 * whatever `--allow-failures` would say, and the real delete of everything
 * still deletes what the library lists.
 */
const calls = [];
let variables = [];

const asFunction = () => () => undefined;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class extends Error {},
  state: {},
  frodo: {
    utils: {
      constants: { CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud' },
      decodeBase64: asFunction(),
      getFilePath: asFunction(),
      getTypedFilename: asFunction(),
      getWorkingDirectory: asFunction(),
      saveJsonToFile: asFunction(),
      readJsonFile: asFunction(),
    },
    idm: { managed: { resolveIdentity: asFunction() } },
    cloud: {
      variable: {
        readVariables: async () => {
          calls.push('read');
          return variables;
        },
        deleteVariable: async (id) => {
          calls.push(`delete ${id}`);
          return {};
        },
      },
    },
  },
}));

const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));
const realConsole = await import('../../src/utils/terminal/Console.ts');
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...realConsole,
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({ msg: `${message ?? ''} ${error.message}`, type: 'error' }),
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
jest.unstable_mockModule('../../src/utils/Config', () => ({
  getFullExportConfig: asFunction(),
  getFullExportConfigForSearch: asFunction(),
  getIdLocations: asFunction(),
}));

const { previewVariableDelete, deleteVariables } =
  await import('../../src/ops/cloud/VariablesOps.ts');

beforeEach(() => {
  calls.length = 0;
  printed.length = 0;
  variables = ['esv-one', 'esv-two'].map((_id) => ({ _id }));
  process.exitCode = undefined;
});

const messages = () => printed.map((entry) => entry.msg).join('\n');

describe('previewVariableDelete', () => {
  it('names every variable, reads once and deletes none', async () => {
    expect(await previewVariableDelete()).toBe(true);
    expect(calls).toEqual(['read']);
    expect(messages()).toContain('Dry run: Deleting variable: esv-one');
    expect(messages()).toContain('Dry run: Deleting variable: esv-two');
  });

  it('names the one variable that was asked for and deletes none', async () => {
    expect(await previewVariableDelete('esv-two')).toBe(true);
    expect(calls).toEqual(['read']);
    expect(messages()).toContain('Dry run: Deleting variable: esv-two');
    expect(messages()).not.toContain('esv-one');
  });

  it('fails for a variable that is not there', async () => {
    expect(await previewVariableDelete('esv-missing')).toBe(false);
    expect(messages()).toContain("Variable 'esv-missing' not found.");
    expect(calls).toEqual(['read']);
  });

  it('is not a delete: the delete of everything does delete', async () => {
    expect(await deleteVariables(false)).toBe(true);
    expect(calls).toEqual(['read', 'delete esv-one', 'delete esv-two']);
  });
});
