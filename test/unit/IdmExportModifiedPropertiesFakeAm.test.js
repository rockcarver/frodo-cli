import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * `-M, --modified-properties` of `frodo idm export` and `frodo config export`
 * through the REAL CLI of this checkout and the REAL library against the fake
 * tenant of test/utils/FakeAm.mjs, in a separate process: no tenant, no
 * recording. Every route that writes an IDM configuration object runs twice,
 * with and without -M, and the files it wrote say what reached the library:
 * without -M none of them holds a modified property, with -M each one that the
 * tenant stamped does.
 *
 * The routes are the places that hand the option on to the library: one
 * object (`-i`, extracted or not), all objects in one file (`-a`), all
 * objects in separate files (`-A`, extracted or not, each type of object on
 * its own: sync mappings, managed objects, mappings, the others) and the same
 * objects when `config export` writes them. A route that drops the option
 * writes the stamps although -M was not given, or leaves them out although it
 * was.
 *
 * The three keys that the IDM locales page writes under `_meta` (`lastUpdated`,
 * `updatedBy`, `updatedByFullName`) are the last test: they are left out by
 * default only by a library that has them in its list of modified properties
 * (frodo-lib#1324), so that test fails against an older library.
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** What IDM stamps into a configuration object that was changed. */
const STAMP = {
  lastModifiedBy: 'neo',
  lastModifiedDate: '2026-12-01T10:00:00.000Z',
  createdBy: 'morpheus',
  creationDate: '2026-11-01T10:00:00.000Z',
};
const STAMP_KEYS = Object.keys(STAMP);
const LOCALE_KEYS = ['lastUpdated', 'updatedBy', 'updatedByFullName'];
const LOCALE_META = {
  lastUpdated: '2026-12-01T10:00:00.000Z',
  updatedBy: 'neo',
  updatedByFullName: 'Neo Admin',
  status: true,
};

const MAPPING_NAME = 'managedAlpha_user_systemLdap';

function withIds(objects) {
  return Object.fromEntries(
    Object.entries(objects).map(([id, object]) => [id, { _id: id, ...object }])
  );
}

/** The configuration objects of the tenant; each gets its `_id`, as IDM serves it. */
const ENTITIES = withIds({
  sync: {
    ...STAMP,
    mappings: [
      {
        ...STAMP,
        name: MAPPING_NAME,
        source: 'managed/alpha_user',
        target: 'system/ldap/account',
        onCreate: {
          type: 'text/javascript',
          source: 'object.userName = source.userName;',
        },
      },
    ],
  },
  managed: {
    ...STAMP,
    objects: [
      {
        ...STAMP,
        name: 'alpha_user',
        schema: { type: 'object', properties: {} },
        onCreate: { type: 'text/javascript', source: 'object.created = true;' },
      },
      // an object without a script is written to the managed folder itself, not to a folder of its own
      {
        ...STAMP,
        name: 'alpha_role',
        schema: { type: 'object', properties: {} },
      },
    ],
  },
  [`mapping/${MAPPING_NAME}`]: {
    ...STAMP,
    name: MAPPING_NAME,
    source: 'managed/alpha_user',
    target: 'system/ldap/account',
    onCreate: { type: 'text/javascript', source: 'object.mapped = true;' },
  },
  'provisioner.openicf/zion': {
    ...STAMP,
    name: 'zion',
    connectorRef: { connectorName: 'org.zion.Connector' },
  },
  script: { ...STAMP, 'engine.js': { enabled: true } },
  'uilocale/fr': {
    _meta: LOCALE_META,
    login: { overrides: { UserName: "Nom d'utilisateur" } },
  },
});

suite('-M, --modified-properties of the exports of IDM configuration', () => {
  let home;
  let work;
  let fake;

  beforeAll(async () => {
    ensureFrodoArtifact();
    fake = await startFakeAm({
      journey: 'service-account',
      idmEntities: structuredClone(ENTITIES),
      // the config export asks for every collection of the tenant: it holds none
      emptyCollections: true,
      secrets: [],
      variables: [],
      telemetry: { otlp: [], splunk: [] },
    });
  });

  afterAll(() => {
    fake?.stop();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-idm-m-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-idm-m-work-'));
  });

  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Runs `frodo <args>` in the working directory, without a terminal, and answers its exit code and both outputs. */
  function frodo(args) {
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [...args, `http://127.0.0.1:${fake.port}/am`, '--type', 'cloud'],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_TEST: '',
            FRODO_NO_CACHE: 'true',
            FRODO_HOST: '',
            FRODO_REALM: '',
            FRODO_USERNAME: '',
            FRODO_PASSWORD: '',
            FRODO_CREDENTIAL: '',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
  }

  /** Every key of an object at every depth. */
  function keysOf(value, found = new Set()) {
    if (Array.isArray(value)) {
      for (const item of value) keysOf(item, found);
    } else if (value && typeof value === 'object') {
      for (const [key, member] of Object.entries(value)) {
        found.add(key);
        keysOf(member, found);
      }
    }
    return found;
  }

  /** The JSON files below the working directory, by relative path, each with the keys it holds. */
  function written() {
    const files = {};
    const walk = (directory) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.name.endsWith('.json')) {
          files[path.relative(work, file)] = keysOf(
            JSON.parse(fs.readFileSync(file, 'utf8'))
          );
        }
      }
    };
    walk(work);
    return files;
  }

  /** The files that hold all the stamp keys, and the ones that hold some but not all, sorted. */
  function stamped(files) {
    const all = [];
    const some = [];
    for (const [file, keys] of Object.entries(files)) {
      const held = STAMP_KEYS.filter((key) => keys.has(key));
      if (held.length === STAMP_KEYS.length) all.push(file);
      else if (held.length) some.push(file);
    }
    return { all: all.sort(), some: some.sort() };
  }

  /**
   * Runs the route without and with -M (the option goes after the command, the
   * way a user types it), and answers what each run wrote.
   */
  async function bothWays(command, args) {
    const without = await frodo([...command, ...args]);
    const filesWithout = written();
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work);
    const withM = await frodo([...command, '-M', ...args]);
    const filesWith = written();
    return { without, filesWithout, withM, filesWith };
  }

  const MAPPING_FILE = `${MAPPING_NAME}/${MAPPING_NAME}`;

  // [route, command, arguments, the files that carry the stamps with -M]
  const ROUTES = [
    [
      '-i, an object, extracted',
      ['idm', 'export'],
      ['-i', 'script'],
      ['script.idm.json'],
    ],
    [
      '-i, an object, not extracted',
      ['idm', 'export'],
      ['-x', '-i', 'script'],
      ['script.idm.json'],
    ],
    [
      '-i, a connector, extracted',
      ['idm', 'export'],
      ['-i', 'provisioner.openicf/zion'],
      ['provisioner.openicf/zion.idm.json'],
    ],
    [
      '-i, the sync mappings, extracted',
      ['idm', 'export'],
      ['-i', 'sync'],
      ['sync/sync.idm.json', `sync/${MAPPING_FILE}.sync.json`],
    ],
    [
      '-i, the sync mappings, not extracted',
      ['idm', 'export'],
      ['-x', '-i', 'sync'],
      ['sync.idm.json'],
    ],
    [
      '-i, the managed objects, extracted',
      ['idm', 'export'],
      ['-i', 'managed'],
      [
        'managed/managed.idm.json',
        'managed/alpha_role.managed.json',
        'managed/alpha_user/alpha_user.managed.json',
      ],
    ],
    [
      '-i, the managed objects, not extracted',
      ['idm', 'export'],
      ['-x', '-i', 'managed'],
      ['managed.idm.json'],
    ],
    ['-a, one file', ['idm', 'export'], ['-a'], ['all.idm.json']],
    [
      '-A, separate files, extracted',
      ['idm', 'export'],
      ['-A', '-D', 'out'],
      [
        'out/managed/managed.idm.json',
        'out/managed/alpha_role.managed.json',
        'out/managed/alpha_user/alpha_user.managed.json',
        `out/mapping/${MAPPING_FILE}.mapping.json`,
        'out/provisioner.openicf/zion.idm.json',
        'out/script.idm.json',
        'out/sync/sync.idm.json',
        `out/sync/${MAPPING_FILE}.sync.json`,
      ],
    ],
    [
      '-A, separate files, not extracted',
      ['idm', 'export'],
      ['-A', '-x', '-D', 'out'],
      [
        'out/managed.idm.json',
        `out/mapping/${MAPPING_NAME}.idm.json`,
        'out/provisioner.openicf/zion.idm.json',
        'out/script.idm.json',
        'out/sync.idm.json',
      ],
    ],
    [
      'config export -A, extracted',
      ['config', 'export'],
      ['-A', '--global-only', '-D', 'out'],
      [
        'out/global/idm/managed/managed.idm.json',
        'out/global/idm/managed/alpha_role.managed.json',
        'out/global/idm/managed/alpha_user/alpha_user.managed.json',
        'out/global/idm/provisioner.openicf/zion.idm.json',
        'out/global/idm/script.idm.json',
        `out/global/mapping/${MAPPING_FILE}.mapping.json`,
        `out/global/sync/${MAPPING_FILE}.sync.json`,
      ],
    ],
    [
      'config export -A, not extracted',
      ['config', 'export'],
      ['-A', '-x', '--global-only', '-D', 'out'],
      [
        'out/global/idm/managed.idm.json',
        'out/global/idm/provisioner.openicf/zion.idm.json',
        'out/global/idm/script.idm.json',
        `out/global/mapping/${MAPPING_NAME}.mapping.json`,
        `out/global/sync/${MAPPING_NAME}.sync.json`,
      ],
    ],
  ];

  it.each(ROUTES)(
    '%s: the files carry the modified properties with -M and none without it',
    async (route, command, args, expected) => {
      const { without, filesWithout, withM, filesWith } = await bothWays(
        command,
        args
      );

      expect(without).toMatchObject({ code: 0 });
      expect(withM).toMatchObject({ code: 0 });
      // -M changes what is in the files, not which files there are
      expect(Object.keys(filesWith).sort()).toEqual(
        Object.keys(filesWithout).sort()
      );
      expect(stamped(filesWithout)).toEqual({ all: [], some: [] });
      expect(stamped(filesWith)).toEqual({
        all: [...expected].sort(),
        some: [],
      });
    },
    TIMEOUT
  );

  it(
    'a short option group (-MA) is the same as -M -A',
    async () => {
      const { code } = await frodo(['idm', 'export', '-MA', '-D', 'out']);

      expect(code).toBe(0);
      expect(stamped(written()).all).toContain('out/script.idm.json');
    },
    TIMEOUT
  );

  // The IDM locales page writes these three under `_meta`. A library that has them in its list of modified
  // properties (frodo-lib#1324) leaves them out unless -M is given: this test fails against an older library.
  it(
    'a locale keeps the three keys of its _meta (and status) with -M, and loses the three keys without it',
    async () => {
      const { without, filesWithout, withM, filesWith } = await bothWays(
        ['idm', 'export'],
        ['-x', '-i', 'uilocale/fr']
      );

      expect(without).toMatchObject({ code: 0 });
      expect(withM).toMatchObject({ code: 0 });
      const read = (name) =>
        JSON.parse(fs.readFileSync(path.join(work, name), 'utf8'));
      expect(Object.keys(filesWithout)).toEqual(['uilocalefr.idm.json']);
      // the files of the second run are in work now, the first run's are gone: read what -M wrote
      expect(read('uilocalefr.idm.json').idm['uilocale/fr']._meta).toEqual(
        LOCALE_META
      );
      for (const key of LOCALE_KEYS)
        expect(filesWith['uilocalefr.idm.json'].has(key)).toBe(true);
      for (const key of LOCALE_KEYS)
        expect(filesWithout['uilocalefr.idm.json'].has(key)).toBe(false);
      expect(filesWithout['uilocalefr.idm.json'].has('status')).toBe(true);
    },
    TIMEOUT
  );
});
