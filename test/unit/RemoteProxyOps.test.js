/**
 * Unit tests for the remote proxy commands (src/ops/RemoteProxyOps.ts), without
 * a tenant. The real import graph pulls in all of frodo-lib, whose bundled ESM
 * cannot load under jest's ESM runtime, so the facade and the console are
 * mocked before the module under test is imported. What these tests guard is
 * what the commands add to the library: secrets are never printed or written in
 * the clear, secrets that only one tenant can decrypt are flagged, names that
 * cannot be addressed are left out, and a command that cannot succeed sends no
 * request.
 */
import { jest } from '@jest/globals';

const HOST = 'https://openam-alpha.example.com/am';
const OTHER_HOST = 'https://openam-beta.example.com/am';
const CLEAR_SECRET = 'clear-text-secret-1234567890';

/** What IDM returns for a secret it encrypted: no clear text. */
const crypto = (data) => ({ $crypto: { type: 'x-simple-encryption', value: { data } } });

const printed = [];
const messages = (type) =>
  printed.filter((entry) => entry.type === type).map((entry) => entry.msg);
const everythingPrinted = () => printed.map((entry) => entry.msg).join('\n');

const saved = [];
const created = [];
const updated = [];
const imported = [];
let readProxies = [];
let exportedProxies = {};
// where getFilePath puts relative paths; empty keeps them relative to the working directory
let baseDirectory = '';
let importFailure;
let testResult;
let testFailure;
const tested = [];

const bearer = (name, overrides = {}) => ({
  _id: `external.idm/${name}`,
  enabled: true,
  authType: 'bearer',
  instanceUrl: 'https://openam-beta.example.com/openidm/',
  clientId: 'frodo-proxy',
  clientSecret: crypto('AAAA'),
  tokenEndpoint: 'https://openam-beta.example.com/am/oauth2/access_token',
  tokenEndpointAuthMethod: 'client_secret_post',
  scope: ['fr:idm:*'],
  scopeDelimiter: ' ',
  ...overrides,
});

const remoteProxy = {
  REMOTE_PROXY_TYPE: 'external.idm',
  isValidRemoteProxyName: (name) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name),
  getTenantBoundSecrets: (proxy) =>
    ['password', 'clientSecret'].filter(
      (property) => proxy[property] && typeof proxy[property] === 'object'
    ),
  readRemoteProxies: async () => readProxies,
  readRemoteProxy: async (name) => {
    const proxy = readProxies.find((p) => p._id === `external.idm/${name}`);
    if (!proxy) throw new Error(`no such remote proxy ${name}`);
    return structuredClone(proxy);
  },
  exportRemoteProxy: async (name) => ({
    meta: { origin: HOST },
    remoteProxy: { [name]: bearer(name) },
  }),
  exportRemoteProxies: async () => ({
    meta: { origin: HOST },
    remoteProxy: exportedProxies,
  }),
  createRemoteProxyExportTemplate: () => ({ meta: { origin: HOST }, remoteProxy: {} }),
  importRemoteProxies: async (data) => {
    if (importFailure) throw importFailure;
    imported.push(data);
    return Object.values(data.remoteProxy);
  },
  createRemoteProxy: async (name, data) => {
    created.push({ name, data });
    return data;
  },
  updateRemoteProxy: async (name, data) => {
    updated.push({ name, data });
    return data;
  },
  deleteRemoteProxy: async (name) => ({ _id: `external.idm/${name}` }),
  testRemoteProxy: async (name) => {
    tested.push(name);
    if (testFailure) throw testFailure;
    return testResult;
  },
  deleteRemoteProxies: async () => [],
};

const realLib = await import('@rockcarver/frodo-lib');

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  // the writer of the working directory reports a file that it cannot write through the error class of the library
  FrodoError: realLib.FrodoError,
  frodo: {
    utils: {
      getTypedFilename: (name, type) => `${name}.${type}.json`,
      saveJsonToFile: (data, file, includeMeta) => {
        saved.push({ data, file, includeMeta });
      },
      getFilePath: (file) => (baseDirectory ? path.join(baseDirectory, file) : file),
      readJsonFile: (file) => JSON.parse(fs.readFileSync(file, 'utf8')),
      getWorkingDirectory: () => baseDirectory || '.',
      assertFileSetPath: realLib.frodo.utils.assertFileSetPath,
      // the fill of a push is the library's: the narrowing of a named push reads each file as the push will
      fillFileSetPlaceholders: (content) =>
        realLib.frodo.utils.fillFileSetPlaceholders(content),
    },
    idm: { remoteProxy },
  },
  state: { getHost: () => HOST },
}));

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, header) => {
    if (header) printed.push({ msg: String(header), type: 'error' });
    printed.push({ msg: String(error?.message ?? error), type: 'error' });
  },
  createTable: () => {
    const rows = [];
    return {
      push: (row) => rows.push(row),
      toString: () => rows.map((row) => row.join(' | ')).join('\n'),
    };
  },
  createProgressIndicator: () => 'indicator',
  updateProgressIndicator: () => {},
  stopProgressIndicator: () => {},
  showSpinner: () => {},
  succeedSpinner: () => {},
  failSpinner: () => {},
}));

// the theme reads the terminal helpers of the library; the colours do not matter here
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: {
    heading: (text) => text,
    positive: (text) => text,
    negative: (text) => text,
  },
}));

const {
  configManagerExportRemoteProxies,
  configManagerImportRemoteProxies,
  createRemoteProxy,
  describeRemoteProxy,
  exportRemoteProxiesToFile,
  exportRemoteProxyToFile,
  importRemoteProxyFromFile,
  listRemoteProxies,
  testRemoteProxy,
  updateRemoteProxy,
} = await import('../../src/ops/RemoteProxyOps.ts');

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

beforeEach(() => {
  printed.length = 0;
  saved.length = 0;
  created.length = 0;
  updated.length = 0;
  imported.length = 0;
  baseDirectory = '';
  importFailure = undefined;
  testFailure = undefined;
  tested.length = 0;
  testResult = { ok: true, status: 'ok', httpStatus: 200, authenticationId: 'frodo-proxy', roles: ['internal/role/openidm-admin', 'internal/role/openidm-authorized'], message: 'ok' };
  readProxies = [
    bearer('beta'),
    bearer('alpha-two', { enabled: false, clientSecret: '&{esv.alpha.two}' }),
    bearer('zzspike/slash'),
  ];
  exportedProxies = {
    beta: bearer('beta'),
    'zzspike/slash': bearer('zzspike/slash'),
  };
});

describe('list', () => {
  test('lists the names that can be addressed in order and warns about the others', async () => {
    expect(await listRemoteProxies(false)).toBe(true);

    expect(messages('data')).toEqual(['alpha-two', 'beta']);
    expect(messages('warn').join('\n')).toContain('"zzspike/slash"');
  });

  test('says how a secret is kept and never prints it', async () => {
    expect(await listRemoteProxies(true)).toBe(true);

    const table = messages('data').join('\n');
    expect(table).toContain('encrypted for this tenant');
    expect(table).toContain('ESV placeholder &{esv.alpha.two}');
    expect(table).not.toContain('AAAA');
  });
});

describe('describe', () => {
  test('flags a secret that only this tenant can decrypt, and does not print it', async () => {
    expect(await describeRemoteProxy('beta', false)).toBe(true);

    const output = everythingPrinted();
    expect(output).toContain('Client secret | encrypted for this tenant');
    expect(output).not.toContain('AAAA');
    expect(messages('warn').join('\n')).toContain(
      'clientSecret of this remote proxy is encrypted for this tenant'
    );
  });

  test('an ESV placeholder is portable: no warning', async () => {
    expect(await describeRemoteProxy('alpha-two', false)).toBe(true);

    expect(messages('warn')).toEqual([]);
    expect(everythingPrinted()).toContain('ESV placeholder &{esv.alpha.two}');
  });

  test('--json prints what IDM returns, a warning goes to the other stream', async () => {
    expect(await describeRemoteProxy('beta', true)).toBe(true);

    const json = JSON.parse(messages('data')[0]);
    expect(json.clientSecret.$crypto).toBeDefined();
    expect(messages('warn')).toHaveLength(1);
  });

  test('a remote proxy that does not exist fails', async () => {
    expect(await describeRemoteProxy('nobody', false)).toBe(false);
  });
});

describe('export', () => {
  test('one proxy is written as the library returns it, with a warning for tenant-bound secrets', async () => {
    expect(await exportRemoteProxyToFile('beta', undefined, true)).toBe(true);

    expect(saved).toHaveLength(1);
    expect(saved[0].file).toBe('beta.remoteproxy.idm.json');
    expect(saved[0].data.remoteProxy.beta.clientSecret.$crypto).toBeDefined();
    expect(messages('warn').join('\n')).toContain('beta (clientSecret)');
  });

  test('all proxies: names that cannot be addressed are left out and said so', async () => {
    expect(await exportRemoteProxiesToFile(undefined, true)).toBe(true);

    expect(Object.keys(saved[0].data.remoteProxy)).toEqual(['beta']);
    expect(messages('warn').join('\n')).toContain('"zzspike/slash"');
  });

  test('no metadata is passed on as asked', async () => {
    await exportRemoteProxyToFile('beta', 'mine.json', false);

    expect(saved[0].file).toBe('mine.json');
    expect(saved[0].includeMeta).toBe(false);
  });
});

describe('import', () => {
  let directory;
  const writeExport = (origin, proxies) => {
    const file = path.join(directory, 'export.remoteproxy.idm.json');
    fs.writeFileSync(
      file,
      JSON.stringify({ meta: origin ? { origin } : undefined, remoteProxy: proxies })
    );
    return file;
  };

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-proxy-'));
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('secrets encrypted for another tenant are imported with a warning that names the tenant', async () => {
    const file = writeExport(OTHER_HOST, { beta: bearer('beta') });

    expect(await importRemoteProxyFromFile('beta', file)).toBe(true);

    expect(imported).toHaveLength(1);
    expect(messages('warn').join('\n')).toContain(OTHER_HOST);
    expect(messages('warn').join('\n')).toContain('beta (clientSecret)');
  });

  test('secrets of this tenant, and ESV placeholders, give no warning', async () => {
    expect(
      await importRemoteProxyFromFile('beta', writeExport(HOST, { beta: bearer('beta') }))
    ).toBe(true);
    expect(
      await importRemoteProxyFromFile(
        'portable',
        writeExport(OTHER_HOST, { portable: bearer('portable', { clientSecret: '&{esv.portable}' }) })
      )
    ).toBe(true);

    expect(messages('warn')).toEqual([]);
  });

  test('a file without metadata is an unknown tenant and warns', async () => {
    expect(
      await importRemoteProxyFromFile('beta', writeExport(undefined, { beta: bearer('beta') }))
    ).toBe(true);

    expect(messages('warn').join('\n')).toContain('an unknown tenant');
  });

  test('only the proxy asked for is imported', async () => {
    const file = writeExport(HOST, {
      beta: bearer('beta'),
      other: bearer('other'),
    });

    expect(await importRemoteProxyFromFile('beta', file)).toBe(true);

    expect(Object.keys(imported[0].remoteProxy)).toEqual(['beta']);
  });

  test('a proxy that is not in the file is an error and nothing is imported', async () => {
    const file = writeExport(HOST, { beta: bearer('beta') });

    expect(await importRemoteProxyFromFile('missing', file)).toBe(false);

    expect(imported).toEqual([]);
    expect(messages('error').join('\n')).toContain('Remote proxy missing not found');
  });
});

describe('config-manager export', () => {
  // the library's pull of the remote proxies (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
  // the library turns configuration into file sets): as far as these tests see, it gives a file and a finding for the
  // proxies of the tenant, and given a selection by name the file of that proxy only, with the finding that the list holds no
  // such proxy; the real writer of the working directory is behind it, so what the command writes is what these tests read
  const fileOf = (name) => ({
    path: `remote-proxies/${name}.json`,
    content: `${JSON.stringify({ _id: `external.idm/${name}`, authType: 'bearer' }, null, 2)}\n`,
  });
  const findingOf = (kind, name, message) => ({ kind, id: `external.idm/${name}`, message });
  const UNADDRESSABLE = findingOf('refused', 'bad name', 'its name is not a name that a remote proxy can have');
  const pulls = (names, findings = []) => {
    remoteProxy.pullRemoteProxiesConfig = jest.fn(async (select) => {
      const held = select ? names.filter((name) => name === select.name) : names;
      const missing =
        select && held.length === 0 && !findings.some((finding) => finding.id === `external.idm/${select.name}`)
          ? [{ kind: 'unreadable', name: select.name, message: 'the list holds no remote proxy with this name' }]
          : [];
      return {
        fileSet: { files: held.map(fileOf), ownedFolders: select ? [] : ['remote-proxies'] },
        findings: [...findings, ...missing],
      };
    });
  };
  const folder = () => path.join(baseDirectory, 'remote-proxies');
  /** The files of the folder of the proxies, or undefined when the folder is not there. */
  const written = () => (fs.existsSync(folder()) ? fs.readdirSync(folder()).sort() : undefined);
  const expectNoOtherRead = () => {
    expect(remoteProxy.pullRemoteProxiesConfig).toHaveBeenCalledTimes(1);
    expect(remoteProxy.readRemoteProxy).not.toHaveBeenCalled();
    expect(remoteProxy.readRemoteProxies).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    baseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-proxy-cm-'));
    pulls(['alpha', 'alpha-two', 'beta']);
    jest.spyOn(remoteProxy, 'readRemoteProxy');
    jest.spyOn(remoteProxy, 'readRemoteProxies');
  });
  afterEach(() => {
    fs.rmSync(baseDirectory, { recursive: true, force: true });
    delete remoteProxy.pullRemoteProxiesConfig;
    jest.restoreAllMocks();
  });

  test('every proxy comes from one pull of the library, and each file is written as the library gives it', async () => {
    expect(await configManagerExportRemoteProxies()).toBe(true);

    expectNoOtherRead();
    expect(written()).toEqual(['alpha-two.json', 'alpha.json', 'beta.json']);
    expect(fs.readFileSync(path.join(folder(), 'beta.json'), 'utf8')).toBe(fileOf('beta').content);
    expect(printed).toEqual([]);
  });

  test('one proxy by name keeps the file and the findings of the proxy with exactly that id, with no other read', async () => {
    pulls(['alpha', 'alpha-two', 'beta'], [findingOf('notice', 'alpha', 'a reference was made for alpha'), findingOf('notice', 'alpha-two', 'a reference was made for alpha-two')]);

    expect(await configManagerExportRemoteProxies('alpha')).toBe(true);

    expect(written()).toEqual(['alpha.json']);
    expect(messages('warn')).toEqual(["remote proxies 'external.idm/alpha': a reference was made for alpha"]);
    expectNoOtherRead();
  });

  test('a name that no file and no finding holds is not found, whatever --allow-failures says', async () => {
    expect(await configManagerExportRemoteProxies('nothing')).toBe(false);
    expect(await configManagerExportRemoteProxies('nothing', false, true)).toBe(false);

    expect(messages('error')).toEqual(["Remote proxy 'nothing' not found.", "Remote proxy 'nothing' not found."]);
    expect(written()).toBeUndefined();

    printed.length = 0;
    expect(await configManagerExportRemoteProxies('bad\u202ename')).toBe(false);

    expect(messages('error')).toEqual(["Remote proxy 'bad\\u202ename' not found."]);
  });

  test('a tenant without remote proxies gets no folder and one line, and the step of pull all says nothing', async () => {
    pulls([]);

    expect(await configManagerExportRemoteProxies()).toBe(true);

    expect(written()).toBeUndefined();
    expect(printed).toEqual([{ msg: 'No remote proxies found.', type: 'info' }]);

    printed.length = 0;
    expect(await configManagerExportRemoteProxies(undefined, true)).toBe(true);

    expect(printed).toEqual([]);
  });

  test('a proxy that the library refuses fails the run and the others are written, a notice does not fail it', async () => {
    pulls(['alpha', 'beta'], [findingOf('notice', 'beta', 'a reference was made')]);
    expect(await configManagerExportRemoteProxies()).toBe(true);

    printed.length = 0;
    pulls(['alpha', 'beta'], [UNADDRESSABLE, findingOf('notice', 'beta', 'a reference was made')]);
    expect(await configManagerExportRemoteProxies()).toBe(false);

    expect(written()).toEqual(['alpha.json', 'beta.json']);
    expect(messages('error')).toContain("remote proxies 'external.idm/bad name': its name is not a name that a remote proxy can have");
    expect(messages('error')).toContain('1 of 3 remote proxies failed:\n  - external.idm/bad name: its name is not a name that a remote proxy can have');

    // the proxy that is named is the refused one: its finding is the answer, not "not found"
    printed.length = 0;
    expect(await configManagerExportRemoteProxies('bad name')).toBe(false);

    expect(everythingPrinted()).toContain('its name is not a name that a remote proxy can have');
    expect(everythingPrinted()).not.toContain('not found');
  });

  test('--allow-failures keeps the command successful and still prints the summary as a warning', async () => {
    // a folder where the file of a proxy belongs: the write of that proxy fails
    fs.mkdirSync(path.join(folder(), 'beta.json'), { recursive: true });

    expect(await configManagerExportRemoteProxies(undefined, false, true)).toBe(true);

    expect(messages('warn').join('\n')).toContain('1 of 3 remote proxies failed');
    expect(messages('warn').join('\n')).toContain('The exit code stays 0 because --allow-failures was given.');
    expect(fs.statSync(path.join(folder(), 'alpha.json')).isFile()).toBe(true);

    printed.length = 0;
    // a proxy that cannot be written is no tenant without proxies
    pulls([], [UNADDRESSABLE]);
    expect(await configManagerExportRemoteProxies(undefined, false, true)).toBe(true);

    expect(everythingPrinted()).not.toContain('No remote proxies found.');
  });

  test('a pull that the library throws is an error that writes nothing, whatever --allow-failures says', async () => {
    remoteProxy.pullRemoteProxiesConfig = jest.fn(async () => {
      throw new Error('cannot read the remote proxies');
    });

    expect(await configManagerExportRemoteProxies()).toBe(false);
    expect(await configManagerExportRemoteProxies('alpha', false, true)).toBe(false);

    expect(messages('error')).toContain('Error exporting remote proxies');
    expect(messages('error')).toContain('cannot read the remote proxies');
    expect(everythingPrinted()).not.toContain('not found');
    expect(written()).toBeUndefined();
  });
});

describe('config-manager import', () => {
  // the library's push of the remote proxies (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md, the library turns configuration into file sets): as far as these tests see, it lists the folder `remote-proxies`
  // through the reader it is given, reads each `.json` file, and answers one outcome for each file; given a selection by name it
  // uses the file of that proxy only, leaves a file that cannot be read alone when it found it, and answers one outcome more when
  // no file holds it; the real reader of the working directory is behind it, so what the command lets the library see is what
  // these tests read
  let pushed;
  let failingProxies;
  let pushFailure;
  const pushRemoteProxiesConfig = async (reader, select) => {
    if (pushFailure) throw pushFailure;
    const outcomes = [];
    const unreadable = [];
    let found = false;
    const listing = (await reader.listDirectory('remote-proxies')) ?? [];
    for (const entry of listing) {
      if (entry.isDirectory || !entry.name.endsWith('.json')) continue;
      let proxy;
      try {
        proxy = JSON.parse(await reader.readFile(`remote-proxies/${entry.name}`));
      } catch (error) {
        unreadable.push({ id: `remote-proxies/${entry.name}`, error });
        continue;
      }
      if (select && proxy._id !== `external.idm/${select.name}`) continue;
      found = true;
      if (failingProxies.includes(proxy._id)) {
        outcomes.push({ id: proxy._id, error: new Error('http 500') });
        continue;
      }
      pushed.push(proxy);
      outcomes.push({ id: proxy._id });
    }
    outcomes.push(
      ...(select && found
        ? unreadable.map(({ id }) => ({
            id,
            skipped: 'the file cannot be used, and the remote proxy that was selected is in another file, so this one is left alone',
          }))
        : unreadable)
    );
    if (select && !found) {
      outcomes.push({ id: select.name, error: new Error('No file of the folder remote-proxies holds the remote proxy that was selected.') });
    }
    return outcomes;
  };

  const writeProxy = (name, proxy = bearer(name), file = `${name}.json`) => {
    fs.mkdirSync(path.join(baseDirectory, 'remote-proxies'), { recursive: true });
    fs.writeFileSync(path.join(baseDirectory, 'remote-proxies', file), JSON.stringify(proxy));
  };
  const writeBrokenFile = (name) => {
    fs.mkdirSync(path.join(baseDirectory, 'remote-proxies'), { recursive: true });
    fs.writeFileSync(path.join(baseDirectory, 'remote-proxies', `${name}.json`), '{ this is not json');
  };
  const ids = () => pushed.map((proxy) => proxy._id).sort();

  beforeEach(() => {
    baseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-proxy-cm-'));
    pushed = [];
    failingProxies = [];
    pushFailure = undefined;
    remoteProxy.pushRemoteProxiesConfig = pushRemoteProxiesConfig;
  });
  afterEach(() => {
    fs.rmSync(baseDirectory, { recursive: true, force: true });
    delete remoteProxy.pushRemoteProxiesConfig;
  });

  test('gives the library every json file of remote-proxies, and nothing else', async () => {
    writeProxy('beta');
    writeProxy('alpha-two', bearer('alpha-two', { clientSecret: '&{esv.alpha.two}' }));
    writeProxy('notes', {}, 'notes.txt');

    expect(await configManagerImportRemoteProxies()).toBe(true);

    expect(ids()).toEqual(['external.idm/alpha-two', 'external.idm/beta']);
    expect(pushed.find((proxy) => proxy._id === 'external.idm/beta')).toEqual(bearer('beta'));
  });

  test('says nothing about the secrets or the hosts of the files: a pull gives the references and the notices', async () => {
    writeProxy('beta');

    expect(await configManagerImportRemoteProxies()).toBe(true);

    expect(messages('warn')).toEqual([]);
    expect(printed).toEqual([]);
  });

  test('one proxy by name lets the library read only the file that holds that id, whatever the name of the file is', async () => {
    writeProxy('beta');
    writeProxy('alpha-two');
    writeProxy('renamed', bearer('gamma'));

    expect(await configManagerImportRemoteProxies('beta')).toBe(true);
    expect(ids()).toEqual(['external.idm/beta']);

    pushed.length = 0;
    expect(await configManagerImportRemoteProxies('gamma')).toBe(true);
    expect(ids()).toEqual(['external.idm/gamma']);
  });

  test('without a remote-proxies directory nothing is sent and the message names the directory', async () => {
    expect(await configManagerImportRemoteProxies()).toBe(false);

    expect(pushed).toEqual([]);
    expect(messages('error').join('\n')).toContain(
      `No remote proxy files found in ${path.join(baseDirectory, 'remote-proxies')}.`
    );
  });

  test('a directory without json files is the same error', async () => {
    writeProxy('notes', {}, 'notes.txt');

    expect(await configManagerImportRemoteProxies()).toBe(false);

    expect(pushed).toEqual([]);
    expect(messages('error').join('\n')).toContain('No remote proxy files found');
  });

  test('a name that no file holds is an error and nothing is sent', async () => {
    writeProxy('beta');

    expect(await configManagerImportRemoteProxies('nothing')).toBe(false);

    expect(pushed).toEqual([]);
    expect(messages('error').join('\n')).toContain("Remote proxy 'nothing' not found");
  });

  test('`.` and `..` name no remote proxy, and nothing is read', async () => {
    writeProxy('beta');

    expect(await configManagerImportRemoteProxies('..')).toBe(false);
    expect(await configManagerImportRemoteProxies('.')).toBe(false);

    expect(pushed).toEqual([]);
  });

  test('a push that the library throws is reported and the result is false, whatever --allow-failures says', async () => {
    writeProxy('beta');
    pushFailure = new Error('cannot list the folder');

    expect(await configManagerImportRemoteProxies()).toBe(false);
    expect(await configManagerImportRemoteProxies(undefined, true)).toBe(false);

    expect(messages('error').join('\n')).toContain('cannot list the folder');
  });

  test('a file that cannot be used is named in one summary, the other proxies are still imported, and the command fails', async () => {
    writeProxy('beta');
    writeProxy('alpha-two');
    writeBrokenFile('gamma');

    expect(await configManagerImportRemoteProxies()).toBe(false);

    expect(ids()).toEqual(['external.idm/alpha-two', 'external.idm/beta']);
    expect(messages('error').join('\n')).toMatch(/1 of 3 remote proxies failed:\n {2}- remote-proxies\/gamma\.json: .+/);
  });

  test('--allow-failures keeps the command successful for a file that cannot be used', async () => {
    writeProxy('beta');
    writeBrokenFile('gamma');

    expect(await configManagerImportRemoteProxies(undefined, true)).toBe(true);

    expect(ids()).toEqual(['external.idm/beta']);
    expect(messages('warn').join('\n')).toContain('1 of 2 remote proxies failed');
  });

  test('a named proxy that is found and written leaves a broken neighbour alone: one line says so, and the command succeeds', async () => {
    writeProxy('beta');
    writeBrokenFile('gamma');

    expect(await configManagerImportRemoteProxies('beta')).toBe(true);

    expect(ids()).toEqual(['external.idm/beta']);
    expect(messages('warn').join('\n')).toContain(
      'remote-proxies/gamma.json cannot be read as the JSON of a remote proxy, and the remote proxy that was named is in another file, so it was left alone.'
    );
    expect(messages('error')).toEqual([]);
  });

  test('a named proxy that is not found while a file could not be read fails the command with the error of that file', async () => {
    writeProxy('beta');
    writeBrokenFile('gamma');

    expect(await configManagerImportRemoteProxies('delta')).toBe(false);

    expect(ids()).toEqual([]);
    expect(messages('error').join('\n')).toContain('1 of 1 remote proxy failed');
    expect(messages('error').join('\n')).toContain('remote-proxies/gamma.json');
  });

  test('a named file that is itself broken fails the command', async () => {
    writeProxy('beta');
    writeBrokenFile('gamma');

    expect(await configManagerImportRemoteProxies('gamma')).toBe(false);

    expect(ids()).toEqual([]);
    expect(messages('error').join('\n')).toContain('remote-proxies/gamma.json');
  });

  test('a proxy that the library refuses is named by its id in one summary, the others count as imported', async () => {
    writeProxy('beta');
    writeProxy('alpha-two');
    failingProxies = ['external.idm/beta'];

    expect(await configManagerImportRemoteProxies()).toBe(false);
    expect(messages('error')).toContain('1 of 2 remote proxies failed:\n  - external.idm/beta: http 500');
    expect(ids()).toEqual(['external.idm/alpha-two']);

    printed.length = 0;
    expect(await configManagerImportRemoteProxies(undefined, true)).toBe(true);
    expect(messages('warn').join('\n')).toContain('1 of 2 remote proxies failed');
  });
});

describe('create', () => {
  const bearerProperties = {
    authType: 'bearer',
    instanceUrl: 'https://openam-beta.example.com/openidm/',
    clientId: 'frodo-proxy',
    clientSecret: '&{esv.beta.proxy.secret}',
    tokenEndpoint: 'https://openam-beta.example.com/am/oauth2/access_token',
    scope: 'fr:idm:*, fr:idc:esv:*',
  };

  test('a bearer proxy with an ESV placeholder is created as asked, without a warning', async () => {
    expect(await createRemoteProxy('beta', bearerProperties)).toBe(true);

    expect(created).toHaveLength(1);
    expect(created[0].data).toMatchObject({
      _id: 'external.idm/beta',
      enabled: true,
      authType: 'bearer',
      clientSecret: '&{esv.beta.proxy.secret}',
      scope: ['fr:idm:*', 'fr:idc:esv:*'],
    });
    expect(messages('warn')).toEqual([]);
  });

  test('a literal secret is passed on, never printed, and the warning says it stays with this tenant', async () => {
    expect(
      await createRemoteProxy('beta', { ...bearerProperties, clientSecret: CLEAR_SECRET })
    ).toBe(true);

    expect(created[0].data.clientSecret).toBe(CLEAR_SECRET);
    expect(everythingPrinted()).not.toContain(CLEAR_SECRET);
    expect(messages('warn').join('\n')).toContain('cannot be moved to another one');
  });

  test('basic authentication needs a user name and a password, and sends nothing without them', async () => {
    expect(
      await createRemoteProxy('beta', {
        authType: 'basic',
        instanceUrl: 'https://openam-beta.example.com/openidm/',
      })
    ).toBe(false);

    expect(created).toEqual([]);
    expect(messages('error').join('\n')).toContain('--basic-user-name');
    expect(messages('error').join('\n')).toContain('--basic-password');
  });

  test('a secret option that nobody resolved (a bare flag) counts as missing', async () => {
    expect(await createRemoteProxy('beta', { ...bearerProperties, clientSecret: true })).toBe(false);

    expect(created).toEqual([]);
    expect(messages('error').join('\n')).toContain('--client-secret');
  });

  test('options of the other authentication type are refused', async () => {
    expect(
      await createRemoteProxy('beta', { ...bearerProperties, basicUserName: 'someone' })
    ).toBe(false);

    expect(created).toEqual([]);
    expect(messages('error').join('\n')).toContain('--basic-user-name belongs to basic authentication');
  });

  test('--disabled creates the proxy disabled', async () => {
    await createRemoteProxy('beta', { ...bearerProperties, disabled: true });

    expect(created[0].data.enabled).toBe(false);
  });
});

describe('update', () => {
  test('changes only what is given and leaves the encrypted secret as IDM returned it', async () => {
    expect(await updateRemoteProxy('beta', { disabled: true, scope: 'fr:idm:*' })).toBe(true);

    expect(updated).toHaveLength(1);
    expect(updated[0].data.enabled).toBe(false);
    expect(updated[0].data.scope).toEqual(['fr:idm:*']);
    expect(updated[0].data.clientSecret).toEqual(crypto('AAAA'));
    expect(updated[0].data.instanceUrl).toBe('https://openam-beta.example.com/openidm/');
  });

  test('a new secret replaces the old one and is never printed', async () => {
    expect(await updateRemoteProxy('beta', { clientSecret: CLEAR_SECRET })).toBe(true);

    expect(updated[0].data.clientSecret).toBe(CLEAR_SECRET);
    expect(everythingPrinted()).not.toContain(CLEAR_SECRET);
  });

  test('a bare secret flag that nobody resolved leaves the secret alone', async () => {
    await updateRemoteProxy('beta', { clientSecret: true, disabled: true });

    expect(updated[0].data.clientSecret).toEqual(crypto('AAAA'));
  });

  test('an option for the other authentication type is refused and nothing is sent', async () => {
    expect(await updateRemoteProxy('beta', { basicUserName: 'someone' })).toBe(false);

    expect(updated).toEqual([]);
    expect(messages('error').join('\n')).toContain('uses bearer authentication');
  });
});

describe('test', () => {
  test('shows who the proxy acts as and with which roles when it works', async () => {
    expect(await testRemoteProxy('beta', false)).toBe(true);

    expect(tested).toEqual(['beta']);
    const out = messages('data').join('\n');
    expect(out).toContain('beta');
    expect(out).toContain('works');
    expect(out).toContain('frodo-proxy');
    expect(out).toContain('internal/role/openidm-admin, internal/role/openidm-authorized');
    expect(messages('error')).toEqual([]);
    expect(messages('info')).toEqual([]);
  });

  test('prints the result as JSON when asked, and still reports whether it works', async () => {
    expect(await testRemoteProxy('beta', true)).toBe(true);
    expect(JSON.parse(messages('data').join('\n'))).toMatchObject({ ok: true, status: 'ok' });

    testResult = { ok: false, status: 'not-found', httpStatus: 404, message: 'no working remote proxy' };
    printed.length = 0;
    expect(await testRemoteProxy('beta', true)).toBe(false);
    expect(JSON.parse(messages('data').join('\n'))).toMatchObject({ ok: false, status: 'not-found' });
    expect(messages('error')).toEqual([]);
  });

  test.each([
    ['not-found', 'frodo esv apply'],
    ['unavailable', 'frodo idm remote-proxy update -i beta --enabled'],
    ['token-request-failed', 'OAuth2 client exists there'],
    ['not-authorized', 'static user mapping'],
    ['unreachable', 'did not answer'],
  ])('says what is wrong, and what to do, when the status is %s', async (status, advice) => {
    testResult = { ok: false, status, httpStatus: 500, message: `the library says ${status}` };

    expect(await testRemoteProxy('beta', false)).toBe(false);

    expect(messages('error').join('\n')).toContain('Remote proxy "beta" does not work: the library says ' + status);
    expect(messages('info').join('\n')).toContain(advice);
    expect(messages('data')).toEqual([]);
  });

  test('gives no advice for a failure it cannot classify, but still shows the message', async () => {
    testResult = { ok: false, status: 'error', httpStatus: 502, message: 'unexpected answer' };

    expect(await testRemoteProxy('beta', false)).toBe(false);

    expect(messages('error').join('\n')).toContain('unexpected answer');
    expect(messages('info')).toEqual([]);
  });

  test('reports a name the library refuses without a result', async () => {
    testFailure = new Error('The name "a/b" is not allowed');

    expect(await testRemoteProxy('a/b', false)).toBe(false);

    expect(messages('error').join('\n')).toContain('is not allowed');
  });
});
