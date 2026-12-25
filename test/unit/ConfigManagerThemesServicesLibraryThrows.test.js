import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

/**
 * `config pull` and `config push` of `themes` and `services` run the file-set functions of the library through
 * `pullIntoFolder` and `pushIntoFolder`, and both answer `undefined` when the library function THROWS (it prints the error).
 * The fake tenant of ConfigManagerThemesFakeTenant.test.js and ConfigManagerServicesFakeTenant.test.js turns every answer of
 * the tenant into a finding of the library, so a throw never reaches the commands there; here the library is a stub that
 * throws, and what the two commands do with it is pinned:
 *
 * - the command exits with 1 (an error that was printed must never be an exit code 0), whatever `--allow-failures` says;
 * - a pull still tries the realms after the one whose pull threw, and writes what they gave;
 * - a push that threw stops the command with 1, as the other file-set commands do.
 *
 * The library is a deep stub (the bundled ESM of frodo-lib cannot load under jest's ESM runtime); everything of the CLI is
 * real, and the files are real, in a temporary folder that the working directory points to.
 */

/** A function that is a spy and, for any property read, another such function. */
function deepStub() {
  const children = new Map();
  return new Proxy(jest.fn(), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (!children.has(prop)) children.set(prop, deepStub());
      return children.get(prop);
    },
  });
}

class FrodoError extends Error {}
const frodo = deepStub();
const state = deepStub();
// read when the modules under test are loaded
frodo.utils.constants.DEFAULT_REALM_KEY = '__default__realm__';
frodo.utils.constants.CLOUD_DEPLOYMENT_TYPE_KEY = 'cloud';
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo,
  state,
  FrodoError,
}));

/** What the commands printed, one text for each call. */
let printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (message) => printed.push(String(message)),
  printError: (error, message) =>
    printed.push(`${message ?? ''} ${error?.message ?? error}`.trim()),
  createProgressIndicator: () => 'indicator',
  stopProgressIndicator: (_id, message) => printed.push(String(message)),
}));

let realms = ['alpha', 'bravo'];
jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({
  realmList: async () => realms,
}));

const themes = await import('../../src/ops/configManager/FrConfigThemeOps.ts');
const services =
  await import('../../src/ops/configManager/FrConfigServiceOps.ts');

let tmp;

const exists = (relative) => fs.existsSync(path.join(tmp, relative));
const write = (relative, content) => {
  const file = path.join(tmp, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};

/** What a pull of the library gives for one object: the file set of one file and no finding. */
const pulled = (file, content) => ({
  fileSet: { files: [{ path: file, content }], ownedFolders: [] },
  findings: [],
});

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-throws-'));
  printed = [];
  realms = ['alpha', 'bravo'];
  frodo.utils.getWorkingDirectory.mockReset().mockReturnValue(tmp);
  state.getDeploymentType.mockReset().mockReturnValue('forgeops');
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe.each([
  {
    type: 'themes',
    pull: () => frodo.theme.pullThemesConfig,
    push: () => frodo.theme.pushThemesConfig,
    exportAll: (allowFailures) =>
      themes.configManagerExportThemes(undefined, allowFailures),
    importRealm: (allowFailures) =>
      themes.configManagerImportThemes('alpha', allowFailures),
    file: (realm) => `realms/${realm}/themes/Zion/Zion.json`,
    folder: (realm) => `realms/${realm}/themes`,
  },
  {
    type: 'services',
    pull: () => frodo.service.pullServicesConfig,
    push: () => frodo.service.pushServicesConfig,
    exportAll: (allowFailures) =>
      services.configManagerExportServices(undefined, undefined, allowFailures),
    importRealm: (allowFailures) =>
      services.configManagerImportServices(undefined, 'alpha', allowFailures),
    file: (realm) => `realms/${realm}/services/email.json`,
    folder: (realm) => `realms/${realm}/services`,
  },
])('$type', ({ pull, push, exportAll, importRealm, file, folder }) => {
  test.each([[false], [true]])(
    'a pull whose library function throws fails the command (--allow-failures %s), and the realm after it is still pulled',
    async (allowFailures) => {
      const asked = [];
      pull()
        .mockReset()
        .mockImplementation(async (realm) => {
          asked.push(realm);
          if (realm === 'alpha') throw new Error('the library threw');
          return pulled(file(realm), '{}\n');
        });

      expect(await exportAll(allowFailures)).toBe(false);

      expect(asked).toEqual(['alpha', 'bravo']);
      expect(exists(file('alpha'))).toBe(false);
      expect(exists(file('bravo'))).toBe(true);
      expect(printed.join('\n')).toContain('the library threw');
    }
  );

  test('a pull whose library function throws for the only realm fails the command', async () => {
    realms = ['alpha'];
    pull().mockReset().mockRejectedValue(new Error('the library threw'));

    expect(await exportAll(false)).toBe(false);
  });

  test.each([[false], [true]])(
    'a push whose library function throws fails the command (--allow-failures %s)',
    async (allowFailures) => {
      write(`${folder('alpha')}/placeholder.json`, '{}');
      const asked = [];
      push()
        .mockReset()
        .mockImplementation(async (_reader, realm) => {
          asked.push(realm);
          throw new Error('the library threw');
        });

      expect(await importRealm(allowFailures)).toBe(false);

      expect(asked).toEqual(['alpha']);
      expect(printed.join('\n')).toContain('the library threw');
    }
  );
});
