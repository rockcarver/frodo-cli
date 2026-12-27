import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import {
  fakePullCircles,
  fakePullProviders,
  fakePushCircles,
  fakePushProviders,
} from '../utils/FakeSamlFileSets.js';

/**
 * Decision records 0040 and 0041 for `config-manager pull saml` and
 * `config-manager push saml`. When one SAML provider or circle of trust cannot
 * be exported or imported, the others still run, one summary names it and the
 * cause, and the command fails, unless --allow-failures was given. A file that
 * does not exist, a named SAML entity that is in no file, a named realm without
 * SAML config and a config folder without a realms folder fail the command
 * whatever the flag says (record 0041, cli#1112).
 *
 * The library is a set of fakes (its file-set functions of the SAML providers and circles of trust are the
 * stand-ins of test/utils/FakeSamlFileSets.js), the console is a set of spies, and every other module of the CLI
 * is real, so the run tracker, the writer and the reader of the files of the folder are the ones of the command.
 * The files of the config folder are real, in a temporary folder. What the library itself does with a file is
 * tested with the real library in ConfigManagerSamlFakeTenant.test.js.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

const realLib = await import('@rockcarver/frodo-lib');

let tmp;
let failing;
let attempted;

// the export of the tenant: a provider is exported as remote when its id starts with r
const readProvider = async (_realm, entityId) => {
  attempted.push(entityId);
  if (failing.has(entityId)) throw new Error(`could not export ${entityId}`);
  return {
    location: entityId.startsWith('r') ? 'remote' : 'hosted',
    config: { entityId, note: 'a' },
    metadata: `meta-${entityId}`,
  };
};
const readCircle = async (_realm, id) => {
  attempted.push(id);
  if (failing.has(id)) throw new Error(`could not export ${id}`);
  return { _id: id };
};
// the import of the tenant: one call for each object
const importObject = async (id) => {
  attempted.push(id);
  if (failing.has(id)) throw new Error(`could not import ${id}`);
};

const saml2 = {
  entityProvider: {
    pullSaml2ProvidersConfig: jest.fn(),
    pushSaml2ProvidersConfig: jest.fn(),
  },
  circlesOfTrust: {
    pullCirclesOfTrustConfig: jest.fn(),
    pushCirclesOfTrustConfig: jest.fn(),
  },
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  ...realLib,
  state: {
    getDeploymentType: () => 'classic',
    getRealm: () => 'alpha',
    setRealm: () => {},
  },
  frodo: {
    utils: {
      constants: realLib.frodo.utils.constants,
      json: realLib.frodo.utils.json,
      assertFileSetPath: realLib.frodo.utils.assertFileSetPath,
      fillFileSetPlaceholders: (text) => text,
      getWorkingDirectory: () => tmp,
    },
    saml2,
    realm: { readRealms: async () => [] },
    app: {},
  },
}));
const consoleSpies = {
  printError: jest.fn(),
  printMessage: jest.fn(),
  verboseMessage: jest.fn(),
  createProgressIndicator: jest.fn(() => 'indicator'),
  updateProgressIndicator: jest.fn(),
  stopProgressIndicator: jest.fn(),
};
jest.unstable_mockModule(
  path.resolve(root, 'src/utils/terminal/Console'),
  () => consoleSpies
);
const { printError, printMessage, stopProgressIndicator } = consoleSpies;

const ops = await import(
  path.resolve(root, 'src/ops/configManager/FrConfigSamlOps.ts')
);

// the summary is the one message of the shape "N of M <units> failed"
const SUMMARY = /^\d+ of \d+ [\w ]+ failed/;
const summaries = () =>
  printMessage.mock.calls.filter(([text]) => SUMMARY.test(String(text)));
const summary = () =>
  summaries()
    .map(([text]) => text)
    .join('\n');
const level = () => summaries()[0]?.[1];
const messages = () =>
  printMessage.mock.calls.map(([text]) => String(text)).join('\n');

const PROVIDERS = ['p1', 'p2', 'p3'];
const COTS = ['c1', 'c2'];
const samlDir = (realm = 'alpha') => `realms/${realm}/realm-config/saml`;

/** Writes a file below the temporary config folder. */
function put(relative, content) {
  const file = path.join(tmp, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    typeof content === 'string' ? content : JSON.stringify(content)
  );
}
/** The files that were written below the realms folder. */
const written = (folder = 'realms') =>
  fs.existsSync(path.join(tmp, folder))
    ? fs
        .readdirSync(path.join(tmp, folder), { withFileTypes: true })
        .flatMap((entry) =>
          entry.isDirectory()
            ? written(`${folder}/${entry.name}`)
            : [`${folder}/${entry.name}`]
        )
        .sort()
    : [];
const read = (relative) =>
  JSON.parse(fs.readFileSync(path.join(tmp, relative), 'utf8'));
const lastStop = () => stopProgressIndicator.mock.calls.at(-1);

beforeEach(() => {
  jest.clearAllMocks();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-saml-failures-'));
  failing = new Set();
  attempted = [];
  saml2.entityProvider.pullSaml2ProvidersConfig.mockImplementation(
    fakePullProviders({ list: async () => [], read: readProvider })
  );
  saml2.circlesOfTrust.pullCirclesOfTrustConfig.mockImplementation(
    fakePullCircles({ list: async () => [], read: readCircle })
  );
  saml2.entityProvider.pushSaml2ProvidersConfig.mockImplementation(
    fakePushProviders(({ entityId }) => importObject(entityId))
  );
  saml2.circlesOfTrust.pushCirclesOfTrustConfig.mockImplementation(
    fakePushCircles((circle) => importObject(circle._id))
  );
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('config-manager pull saml', () => {
  const run = (allowFailures, file = path.join(tmp, 'saml.json')) =>
    ops.configManagerExportSaml(file, allowFailures);

  beforeEach(() => {
    failing = new Set(['p2', 'c1']);
    put('saml.json', {
      alpha: {
        samlProviders: PROVIDERS.map((entityId) => ({ entityId })),
        circlesOfTrust: COTS,
      },
    });
  });

  test('runs every provider and circle of trust after some failed, names them in one summary and fails', async () => {
    expect(await run()).toBe(false);

    expect(attempted).toEqual([...PROVIDERS, ...COTS]);
    expect(written()).toEqual([
      `${samlDir()}/COT/c2.json`,
      `${samlDir()}/hosted/p1.json`,
      `${samlDir()}/hosted/p3.json`,
    ]);
    // the failures themselves are shown too, not only counted
    expect(messages()).toContain(
      "SAML provider 'alpha/p2': could not export p2"
    );
    expect(messages()).toContain(
      "SAML circle of trust 'alpha/c1': could not export c1"
    );
    expect(summaries()).toHaveLength(1);
    expect(level()).toBe('error');
    expect(summary()).toMatch(
      /^2 of 5 items failed:\n {2}- alpha\/p2: could not export p2\n {2}- alpha\/c1: could not export c1/
    );
  });

  test('--allow-failures keeps the command successful, still printing the summary as a warning', async () => {
    expect(await run(true)).toBe(true);

    expect(attempted).toEqual([...PROVIDERS, ...COTS]);
    expect(level()).toBe('warn');
    expect(summary()).toContain('alpha/p2');
    expect(summary()).toContain(
      'The exit code stays 0 because --allow-failures was given.'
    );
  });

  test('prints no summary when everything is exported', async () => {
    failing = new Set();

    expect(await run()).toBe(true);
    expect(written()).toHaveLength(5);
    expect(summaries()).toHaveLength(0);
    expect(printError).not.toHaveBeenCalled();
  });

  test('writes a remote provider below remote and applies its replacements to its configuration', async () => {
    failing = new Set();
    put('saml.json', {
      alpha: {
        samlProviders: [
          {
            entityId: 'r1',
            replacements: [
              { search: '"a"', replacement: '"${ZION}"' },
              // only the value of the metadata holds this text: the replacements leave the metadata alone
              { search: 'meta-r1', replacement: 'changed' },
            ],
          },
        ],
        circlesOfTrust: [],
      },
    });

    expect(await run()).toBe(true);
    expect(written()).toEqual([`${samlDir()}/remote/r1.json`]);
    const object = read(`${samlDir()}/remote/r1.json`);
    expect(object.config).toEqual({ entityId: 'r1', note: '${ZION}' });
    expect(object.metadata).toBe('meta-r1');
  });

  test('two providers of a config file that ask for one file name: the second fails, the first is not written over', async () => {
    failing = new Set();
    put('saml.json', {
      alpha: {
        samlProviders: [
          { entityId: 'p1', fileName: 'same' },
          { entityId: 'p2', fileName: 'same' },
        ],
      },
    });

    expect(await run()).toBe(false);
    expect(written()).toEqual([`${samlDir()}/hosted/same.json`]);
    expect(read(`${samlDir()}/hosted/same.json`).config.entityId).toBe('p1');
    expect(summary()).toMatch(/^1 of 2 items failed:\n {2}- provider p2 /);
  });

  test('a replacement that makes no JSON fails that provider alone', async () => {
    failing = new Set();
    put('saml.json', {
      alpha: {
        samlProviders: [
          {
            entityId: 'p1',
            replacements: [{ search: '"a"', replacement: '"' }],
          },
          { entityId: 'p2' },
        ],
      },
    });

    expect(await run()).toBe(false);
    expect(written()).toEqual([`${samlDir()}/hosted/p2.json`]);
    expect(summary()).toMatch(/^1 of 2 items failed:\n {2}- provider p1 /);
  });

  test('a pull that throws fails the command whatever --allow-failures says', async () => {
    failing = new Set();
    saml2.circlesOfTrust.pullCirclesOfTrustConfig.mockRejectedValue(
      new Error('the library threw')
    );

    expect(await run(true)).toBe(false);
    expect(printError).toHaveBeenCalledTimes(1);
  });

  test('a realm that lists no circles of trust, or no providers, is not an error', async () => {
    failing = new Set();
    put('saml.json', {
      alpha: { samlProviders: [{ entityId: 'p1' }] },
      bravo: { circlesOfTrust: ['c1'] },
    });

    expect(await run()).toBe(true);
    expect(written()).toEqual([
      `${samlDir()}/hosted/p1.json`,
      `${samlDir('bravo')}/COT/c1.json`,
    ]);
  });

  test('a file that does not exist fails with a plain message, whatever --allow-failures says', async () => {
    expect(await run(true, path.join(tmp, 'missing.json'))).toBe(false);

    expect(messages()).toContain(
      `The SAML config file '${path.join(tmp, 'missing.json')}' does not exist.`
    );
    expect(attempted).toEqual([]);
    expect(printError).not.toHaveBeenCalled();
  });

  test('a file that is not JSON fails, whatever --allow-failures says', async () => {
    put('saml.json', 'not json');

    expect(await run(true)).toBe(false);
    expect(attempted).toEqual([]);
    expect(printError).toHaveBeenCalledTimes(1);
    expect(summaries()).toHaveLength(0);
  });
});

describe('config-manager push saml', () => {
  const run = (allowFailures, { realm = 'alpha', name } = {}) =>
    ops.configManagerImportSaml(realm, name, allowFailures);

  beforeEach(() => {
    failing = new Set(['h2', 'c2']);
    for (const id of ['h1', 'h2']) {
      put(`${samlDir()}/hosted/${id}.json`, {
        config: { entityId: id },
        metadata: `meta-${id}`,
      });
    }
    put(`${samlDir()}/remote/r1.json`, {
      config: { entityId: 'r1' },
      metadata: 'meta-r1',
    });
    for (const id of COTS) {
      put(`${samlDir()}/COT/${id}.json`, { _id: id, trustedProviders: [] });
    }
  });

  test('imports every provider and circle of trust after some failed, names them in one summary and fails', async () => {
    expect(await run()).toBe(false);

    // hosted providers first, then remote ones, then the circles of trust
    expect(attempted).toEqual(['h1', 'h2', 'r1', 'c1', 'c2']);
    expect(printError).toHaveBeenCalledTimes(2);
    expect(summaries()).toHaveLength(1);
    expect(level()).toBe('error');
    expect(summary()).toMatch(
      /^2 of 5 items failed:\n {2}- alpha\/h2: could not import h2\n {2}- alpha\/c2: could not import c2/
    );
    expect(lastStop().slice(1)).toEqual([
      'SAML import finished with errors.',
      'fail',
    ]);
  });

  test('--allow-failures keeps the command successful, still printing the summary as a warning', async () => {
    expect(await run(true)).toBe(true);

    expect(attempted).toEqual(['h1', 'h2', 'r1', 'c1', 'c2']);
    expect(level()).toBe('warn');
    expect(summary()).toContain('alpha/h2');
    expect(summary()).toContain(
      'The exit code stays 0 because --allow-failures was given.'
    );
  });

  test('prints no summary when everything is imported', async () => {
    failing = new Set();

    expect(await run()).toBe(true);
    expect(attempted).toEqual(['h1', 'h2', 'r1', 'c1', 'c2']);
    expect(summaries()).toHaveLength(0);
    expect(printError).not.toHaveBeenCalled();
    expect(lastStop().slice(1)).toEqual(['SAML import completed.', 'success']);
  });

  test('gives the library the realm and a reader that lists the provider files of the folder', async () => {
    failing = new Set();
    put(`${samlDir()}/hosted/notes.txt`, 'not read');

    await run();

    const [[reader, realm]] =
      saml2.entityProvider.pushSaml2ProvidersConfig.mock.calls;
    expect(realm).toBe('alpha');
    expect(
      (await reader.listDirectory(`${samlDir()}/hosted`)).map((e) => e.name)
    ).toEqual(['h1.json', 'h2.json', 'notes.txt']);
    expect(saml2.circlesOfTrust.pushCirclesOfTrustConfig).toHaveBeenCalledTimes(
      1
    );
  });

  test('a push that throws fails the command whatever --allow-failures says, and the circles of trust are still pushed', async () => {
    failing = new Set();
    saml2.entityProvider.pushSaml2ProvidersConfig.mockRejectedValue(
      new Error('the library threw')
    );

    expect(await run(true)).toBe(false);
    expect(attempted).toEqual(['c1', 'c2']);
    expect(printError).toHaveBeenCalledTimes(1);
    expect(lastStop().slice(1)).toEqual([
      'SAML import finished with errors.',
      'fail',
    ]);
  });

  test('a provider file that is not JSON fails on its own and the others still run', async () => {
    failing = new Set();
    put(`${samlDir()}/hosted/broken.json`, 'not json');

    expect(await run()).toBe(false);
    expect(attempted.sort()).toEqual(['c1', 'c2', 'h1', 'h2', 'r1']);
    expect(summary()).toMatch(
      /^1 of 6 items failed:\n {2}- realms\/alpha\/realm-config\/saml\/hosted\/broken\.json: /
    );
  });

  test('a circle of trust file that is not JSON fails on its own and the others still run', async () => {
    failing = new Set();
    put(`${samlDir()}/COT/broken.json`, 'not json');

    expect(await run()).toBe(false);
    expect(attempted).toEqual(['h1', 'h2', 'r1', 'c1', 'c2']);
    expect(summary()).toMatch(
      /^1 of 6 items failed:\n {2}- realms\/alpha\/realm-config\/saml\/COT\/broken\.json: /
    );
  });

  test('a named entity imports only that provider', async () => {
    failing = new Set();

    expect(await run(false, { name: 'r1' })).toBe(true);
    expect(attempted.filter((id) => id.startsWith('h') || id === 'r1')).toEqual(
      ['r1']
    );
  });

  // https://github.com/rockcarver/frodo-cli/issues/1776: -i used to push every circle of trust of the realm
  test('a named entity imports only the circles of trust that list it', async () => {
    failing = new Set();
    put(`${samlDir()}/COT/c1.json`, {
      _id: 'c1',
      trustedProviders: ['h1|saml2', 'r1|saml2'],
    });
    put(`${samlDir()}/COT/c2.json`, {
      _id: 'c2',
      // the id of the provider inside another member, or with another protocol, is not the provider
      trustedProviders: ['r10|saml2', 'r1|wsfed', 'xr1|saml2'],
    });
    put(`${samlDir()}/COT/c3.json`, { _id: 'c3', trustedProviders: ['r1|saml2'] });

    expect(await run(false, { name: 'r1' })).toBe(true);
    expect(attempted).toEqual(['r1', 'c1', 'c3']);
  });

  test('a named entity that no circle of trust lists imports no circle of trust', async () => {
    failing = new Set();

    expect(await run(false, { name: 'r1' })).toBe(true);
    expect(attempted).toEqual(['r1']);
  });

  test('a named entity that is in no file fails the command whatever --allow-failures says', async () => {
    failing = new Set();

    expect(await run(true, { name: 'zzz' })).toBe(false);
    // no provider and no circle of trust: nothing is written for a name that no provider file holds
    expect(attempted).toEqual([]);
    expect(messages()).toContain("SAML entity 'zzz' not found");
    expect(summaries()).toHaveLength(0);
    expect(lastStop().slice(1)).toEqual([
      'SAML import finished with errors.',
      'fail',
    ]);
  });

  test('a name needs a single realm', async () => {
    fs.mkdirSync(path.join(tmp, 'realms/bravo'));

    expect(await run(false, { realm: null, name: 'r1' })).toBe(false);
    expect(attempted).toEqual([]);
    expect(lastStop().slice(1)).toEqual([
      'For a named SAML entity, specify a single realm.',
      'fail',
    ]);
  });

  test('a realm folder without SAML config has nothing to push and is not a failure', async () => {
    failing = new Set();
    fs.mkdirSync(path.join(tmp, 'realms/bravo'));

    expect(await run(false, { realm: null })).toBe(true);
    expect(attempted).toEqual(['h1', 'h2', 'r1', 'c1', 'c2']);
    expect(summaries()).toHaveLength(0);
  });

  test('a named realm without SAML config fails the command whatever --allow-failures says', async () => {
    failing = new Set();
    fs.mkdirSync(path.join(tmp, 'realms/bravo'));

    expect(await run(true, { realm: 'bravo' })).toBe(false);
    expect(attempted).toEqual([]);
    expect(messages()).toContain("There is no SAML config for realm 'bravo'");
    expect(summaries()).toHaveLength(0);
  });

  // the library reads this key as "every realm": passed on, it would push every realm a second time
  test('a realm folder that is called like the library key for every realm is a failure, and nothing is pushed for it', async () => {
    failing = new Set();
    put('realms/__default__realm__/realm-config/saml/COT/c3.json', {
      _id: 'c3',
    });

    expect(await run(false, { realm: null })).toBe(false);
    for (const push of [
      saml2.entityProvider.pushSaml2ProvidersConfig,
      saml2.circlesOfTrust.pushCirclesOfTrustConfig,
    ]) {
      expect(push.mock.calls.map(([, realm]) => realm)).toEqual(['alpha']);
    }
    expect(summary()).toContain('realm __default__realm__');
  });

  test('a config folder without a realms folder fails with a plain message, whatever --allow-failures says', async () => {
    fs.rmSync(path.join(tmp, 'realms'), { recursive: true });

    expect(await run(true, { realm: null })).toBe(false);
    expect(attempted).toEqual([]);
    expect(lastStop()[1]).toContain(`There is no 'realms' folder in '${tmp}'`);
    expect(lastStop()[2]).toBe('fail');
    // not the file-system error that the missing folder used to surface as
    expect(printError).not.toHaveBeenCalled();
  });
});
