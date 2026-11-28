import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * `frodo mapping rename --all` (legacy naming scheme `sync/<name>` to the new
 * one, `mapping/<name>`), the REAL CLI of this checkout against a fake tenant
 * (test/utils/FakeAm.mjs, in a separate process, with the IDM store of its
 * configuration objects) and the real library. It stands in for the end-to-end
 * replay of the same command, which cannot be recorded again: a recording of it
 * rewrites every mapping of the tenant it is made on. What the replay showed in a
 * recording, this shows in the log of the requests the tenant received, and in
 * what the tenant holds afterwards:
 *
 * - every legacy mapping is moved with one write of the new object
 *   (`PUT config/mapping/<name>`, carrying the fields of the entry and the
 *   `syncAfter` that its place in the order gives it) and one write of the whole
 *   `sync` document, and that document is the document that was stored before,
 *   without that one entry: the entries that stay are written back as they were
 *   stored, character for character (key order, a missing `_id`, a stored
 *   `syncAfter`), and the `_id` of the document stays. That is the library
 *   property of frodo-lib#1186 (from 5.0.0-58): a library that writes every
 *   entry with a derived `_id` and `syncAfter` changes entries that nobody asked
 *   to change, and this test fails with it;
 * - when the moves are done the `sync` configuration holds no mapping and the new
 *   objects exist;
 * - a legacy mapping whose name is taken by a new object is not moved: nothing is
 *   written for it, it stays in the `sync` configuration as it was stored, the
 *   other mappings are still moved, the summary names it and the exit code is 1.
 *
 * No tenant, no secrets, no recordings, no terminal; a temporary HOME and working
 * directory keep it away from real profiles and files. Skipped on Windows: the
 * CLI binary shim is a shell script. What the operation does with a failing answer
 * of the library is in MappingRenameFailures.test.js.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/**
 * What the fake tenant answers a token request with, and the private parts of the
 * service account key: none of it may be in any output of the CLI.
 */
const FAKE_ACCESS_TOKEN = 'fake-service-account-token';
const SECRETS = [
  serviceAccountJwk,
  FAKE_ACCESS_TOKEN,
  ...['d', 'p', 'q', 'dp', 'dq', 'qi'].map(
    (field) => JSON.parse(serviceAccountJwk)[field]
  ),
];

/**
 * The legacy entries of the `sync` configuration, as the tenant stores them. No key
 * order is alphabetical, `map-b` has no `_id`, `map-c` and `map-e` have a stored
 * `syncAfter` that their place does not give them, `map-d` has nested objects and
 * characters that a rewrite could change.
 */
const LEGACY = () => [
  {
    name: 'map-a',
    source: 'managed/alpha_user',
    target: 'system/Zion/User',
    _id: 'sync/map-a',
    properties: [{ target: 'uid', source: 'userName' }],
    policies: [{ situation: 'ABSENT', action: 'ASYNC' }],
  },
  {
    source: 'managed/alpha_role',
    name: 'map-b',
    target: 'system/Zion/Group',
    consentRequired: false,
    policies: [],
  },
  {
    target: 'managed/bravo_user',
    _id: 'sync/map-c',
    syncAfter: ['map-a'],
    name: 'map-c',
    source: 'managed/alpha_user',
    links: 'map-a',
  },
  {
    name: 'map-d',
    _id: 'sync/map-d',
    displayName: 'Zürich "main" users',
    source: 'managed/alpha_user',
    target: 'managed/bravo_user',
    onCreate: { type: 'text/javascript', source: 'target.mail = source.mail;' },
    icon: null,
  },
  {
    name: 'map-e',
    source: 'managed/alpha_group',
    target: 'managed/bravo_group',
    syncAfter: ['map-d', 'map-a'],
    properties: [],
    _id: 'sync/map-e',
  },
];

/** The `sync` document as the tenant stores it: `_id` first, then the entries. */
const syncDocument = (entries) => ({ _id: 'sync', mappings: entries });

/** A new object that is in the tenant before the command runs, under a name that a legacy entry has too. */
const TAKEN = () => ({
  _id: 'mapping/map-x',
  name: 'map-x',
  source: 'managed/bravo_user',
  target: 'system/Zion/Account',
  properties: [{ source: 'mail', target: 'email' }],
});

/** The legacy entries of the second test: the middle one has the name that `TAKEN` has. */
const LEGACY_WITH_TAKEN_NAME = () => [
  {
    name: 'map-a',
    source: 'managed/alpha_user',
    target: 'system/Zion/User',
    _id: 'sync/map-a',
    policies: [],
  },
  {
    source: 'managed/alpha_role',
    name: 'map-x',
    target: 'system/Zion/Group',
    properties: [{ target: 'cn', source: 'name' }],
  },
  {
    target: 'managed/bravo_user',
    syncAfter: ['map-a'],
    name: 'map-c',
    source: 'managed/alpha_user',
  },
];

/** The fields of an entry without the two that the command sets itself. */
const fieldsOf = (entry) => {
  const { _id, syncAfter, ...fields } = entry;
  return fields;
};

suite('mapping rename --all (fake tenant)', () => {
  let home;
  let work;
  let record;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-rename-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-rename-work-'));
    record = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Starts a Cloud tenant that holds the configuration objects; it keeps its state until the test ends. */
  async function startTenant(idmEntities) {
    fakeAm?.stop();
    fs.rmSync(record, { force: true });
    fakeAm = await startFakeAm({
      recordPath: record,
      journey: 'service-account',
      realms: ['alpha', 'bravo'],
      idmEntities: structuredClone(idmEntities),
    });
  }

  /** Runs `frodo mapping rename <args>` once against the running tenant, without a terminal. */
  function runRename(args) {
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'mapping',
          'rename',
          ...args,
          `http://127.0.0.1:${fakeAm.port}/am`,
          '-m',
          'cloud',
        ],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: '',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
  }

  /**
   * Every request that the tenant got for its configuration objects, in order: the
   * method, what it was for (`sync`, `mapping/<name>`, or `list` for the list of
   * the new objects) and the body that was sent.
   */
  const configRequests = () =>
    readRequests(record)
      .filter(({ url }) => /\/openidm\/config(\/|\?|$)/.test(url))
      .map(({ method, url, body }) => {
        const what = decodeURIComponent(url)
          .replace(/^.*\/openidm\/config\/?/, '')
          .replace(/^\?.*$/, 'list');
        return { step: `${method} ${what}`, body };
      });
  /** The same requests as one line each, for the sequence that the command sends. */
  const steps = () => configRequests().map(({ step }) => step);
  /** The bodies of the writes of one configuration object, in order, as they were sent (text). */
  const writesOf = (what) =>
    configRequests()
      .filter(({ step }) => step === `PUT ${what}`)
      .map(({ body }) => body);
  /** What the tenant holds for a configuration id now, read straight from the fake. */
  async function held(id) {
    const response = await fetch(
      `http://127.0.0.1:${fakeAm.port}/openidm/config/${id}`
    );
    return response.status === 200 ? response.json() : undefined;
  }

  /** What the command sends to read what the tenant holds: the `sync` configuration and the list of the new objects. */
  const READ = ['GET sync', 'GET list'];
  /** What the command sends for one legacy mapping that is moved: it finds it, finds that the new name is free, writes the new object, then takes the entry out of `sync`. */
  const MOVE = (name) => [
    ...READ,
    ...READ,
    `PUT mapping/${name}`,
    'GET sync',
    'PUT sync',
  ];

  /** The text of the `sync` document without the entries that were moved. */
  const syncWithout = (entries, moved) =>
    JSON.stringify(
      syncDocument(entries.filter(({ name }) => !moved.includes(name)))
    );

  /** No secret reached what the command printed. */
  const expectNoSecret = (output) => {
    for (const secret of SECRETS) {
      expect(secret).toBeTruthy();
      expect(output).not.toContain(secret);
    }
  };

  test(
    'moves every legacy mapping with one write of the new object and one write of the sync document without that entry, as it was stored',
    async () => {
      const entries = LEGACY();
      await startTenant({ sync: syncDocument(LEGACY()) });

      const { code, output } = await runRename(['--all']);

      expect(output).toContain(
        'Successfully renamed 5 mappings to new naming scheme.'
      );
      expect(code).toBe(0);
      expectNoSecret(output);

      const names = entries.map(({ name }) => name);
      // the order of the requests: one read of what the tenant holds, then the same sequence for every mapping
      expect(steps()).toEqual([...READ, ...names.flatMap(MOVE)]);

      // the new objects: the fields of the entry as stored, and the place in the order as `syncAfter`
      names.forEach((name, index) => {
        const bodies = writesOf(`mapping/${name}`);
        expect(bodies).toHaveLength(1);
        const sent = JSON.parse(bodies[0]);
        expect(fieldsOf(sent)).toEqual(fieldsOf(entries[index]));
        expect(sent.syncAfter).toEqual(names.slice(0, index));
      });

      // the sync document: after each move it is the document before it, without that one entry,
      // the same characters for every entry that stays, and the `_id` of the document is kept
      const documents = writesOf('sync');
      expect(documents).toEqual(
        names.map((name, index) =>
          syncWithout(entries, names.slice(0, index + 1))
        )
      );
      expect(documents.at(-1)).toBe('{"_id":"sync","mappings":[]}');

      // what the tenant holds in the end: no mapping in sync, and the new objects
      expect(await held('sync')).toEqual({ _id: 'sync', mappings: [] });
      for (const [index, name] of names.entries()) {
        const stored = await held(`mapping/${name}`);
        expect(stored).toBeDefined();
        expect(stored.name).toBe(name);
        expect(fieldsOf(stored)).toEqual(fieldsOf(entries[index]));
        expect(stored.syncAfter).toEqual(names.slice(0, index));
      }
    },
    TIMEOUT
  );

  test(
    'does not move a legacy mapping whose name a new object has: nothing is written for it, it stays in sync as stored, the others are moved, exit code 1',
    async () => {
      const entries = LEGACY_WITH_TAKEN_NAME();
      await startTenant({
        sync: syncDocument(LEGACY_WITH_TAKEN_NAME()),
        'mapping/map-x': TAKEN(),
      });

      const { code, output } = await runRename(['--all']);

      expect(output).toContain('Some mappings could not be renamed.');
      expect(output).toContain(
        '1 of 4 mappings failed:\n  - map-x: Mapping mapping/map-x already exists!'
      );
      expect(code).toBe(1);
      expectNoSecret(output);

      // the order of the requests: map-a and map-c are moved; for map-x the new name is found taken after the two reads, and nothing is written; then the new object map-x gets its place in the order
      expect(steps()).toEqual([
        ...READ,
        ...MOVE('map-a'),
        ...READ,
        ...READ,
        ...MOVE('map-c'),
        'PUT mapping/map-x',
      ]);

      // the objects that are written for the moved entries carry the fields of the entries, and their places in the order
      const [objectA] = writesOf('mapping/map-a').map((body) =>
        JSON.parse(body)
      );
      expect(fieldsOf(objectA)).toEqual(fieldsOf(entries[0]));
      expect(objectA.syncAfter).toEqual([]);
      const [objectC] = writesOf('mapping/map-c').map((body) =>
        JSON.parse(body)
      );
      expect(fieldsOf(objectC)).toEqual(fieldsOf(entries[2]));
      expect(objectC.syncAfter).toEqual(['map-a', 'map-x']);

      // the one write for map-x is the new object that was there, with the fields it had: the legacy entry did not replace it
      const written = writesOf('mapping/map-x').map((body) => JSON.parse(body));
      expect(written).toHaveLength(1);
      expect(fieldsOf(written[0])).toEqual(fieldsOf(TAKEN()));
      expect(fieldsOf(await held('mapping/map-x'))).toEqual(fieldsOf(TAKEN()));

      // the sync document: after each move it is the document before it without that entry, as stored
      expect(writesOf('sync')).toEqual([
        syncWithout(entries, ['map-a']),
        syncWithout(entries, ['map-a', 'map-c']),
      ]);
      // and what stays in it is the legacy entry that was not moved, as it was stored
      expect(JSON.stringify(await held('sync'))).toBe(
        JSON.stringify(syncDocument([entries[1]]))
      );
      // the moved ones exist as new objects
      expect(await held('mapping/map-a')).toBeDefined();
      expect(await held('mapping/map-c')).toBeDefined();
    },
    TIMEOUT
  );
});
