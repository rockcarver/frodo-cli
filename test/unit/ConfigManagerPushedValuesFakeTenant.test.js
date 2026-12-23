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
 * A push of a file set puts a value whose placeholder stands inside a string of a file in as the content of that string
 * (https://github.com/rockcarver/frodo-lib/pull/1412), so a value with a quote or a backslash no longer breaks the file. The
 * commands that name one object, and the replacement of the `sync` configuration that asks before it deletes, read the files
 * first and decide from them what the library is given and what is asked. They must read what the library parses: a file that
 * they take for unreadable is left for the library to fail, and a library that can read it writes it, so a push that names
 * one object would write another, and a replacement would delete without asking.
 *
 * Driven as the real CLI of this checkout against a fake tenant (test/utils/FakeAm.mjs, in a separate process) through the
 * real library. No tenant, no secret, no master key, no terminal; a temporary HOME and working directory keep it away from
 * real profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** A value that is not JSON when it is put into a string of a file as it is, and one that is JSON then but other text. */
const QUOTED = 'a "quoted" text';
const BACKSLASHES = 'C:\\new\\quarter';

const endpoint = (name, extra = {}) => ({
  _id: `endpoint/${name}`,
  context: `endpoint/${name}`,
  type: 'text/javascript',
  ...extra,
});

const schedule = (name, extra = {}) => ({
  _id: `schedule/${name}`,
  enabled: true,
  persisted: true,
  type: 'cron',
  schedule: '0 0 2 * * ?',
  invokeService: 'sync',
  invokeContext: { action: 'reconcile', mapping: 'zion' },
  ...extra,
});

const template = (name, extra = {}) => ({
  _id: `emailTemplate/${name}`,
  enabled: true,
  from: 'neo@example.com',
  ...extra,
});

const connector = (name, extra = {}) => ({
  _id: `provisioner.openicf/${name}`,
  connectorRef: { connectorName: 'org.example.Connector', systemType: 'x' },
  enabled: true,
  ...extra,
});

const mapping = (name, extra = {}) => ({
  name,
  source: 'managed/alpha_user',
  target: 'managed/alpha_role',
  properties: [],
  policies: [],
  ...extra,
});

/** The types of the named pushes: the tenant's object, the files of one object, and the option that names one. */
const TYPES = {
  endpoints: {
    option: '-i',
    object: endpoint,
    files: (name, extra) => ({
      [`endpoints/${name}/${name}.json`]: json(
        endpoint(name, { file: `${name}.js`, ...extra })
      ),
      [`endpoints/${name}/${name}.js`]: `return '${name}';\n`,
    }),
  },
  schedules: {
    option: '-i',
    object: schedule,
    files: (name, extra) => ({
      [`schedules/${name}/${name}.json`]: json(schedule(name, extra)),
    }),
  },
  'email-templates': {
    option: '-n',
    object: template,
    files: (name, extra) => ({
      [`email-templates/${name}/${name}.json`]: json(template(name, extra)),
    }),
  },
  // a type with one file for each object
  connectors: {
    option: '-n',
    object: connector,
    files: (name, extra) => ({
      [`sync/connectors/${name}.json`]: json(connector(name, extra)),
    }),
  },
};

suite('a value with a quote or a backslash in a push', () => {
  let home;
  let work;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-values-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-values-work-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /**
   * Runs one push and answers its exit code, its output and the writes that reached the tenant (the id of the object that
   * each one wrote and what it sent).
   */
  async function push({ type, args = [], files, entities }) {
    const record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      idmEntities: Object.fromEntries(
        entities.map((entity) => [entity._id, entity])
      ),
    });
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.writeFileSync(path.join(work, file), text);
    }
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'config',
          'push',
          type,
          `http://127.0.0.1:${fakeAm.port}/am`,
          '--type',
          'cloud',
          ...args,
        ],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: '1',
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
    const writes = readRequests(record)
      .filter(
        ({ method, url }) =>
          ['PUT', 'POST', 'PATCH', 'DELETE'].includes(method) &&
          url.includes('/openidm/config/')
      )
      .map(({ method, url, body }) => ({
        method,
        id: decodeURIComponent(url).replace(/^.*\/openidm\/config\//, ''),
        sent: body ? JSON.parse(body) : undefined,
      }));
    return { ...result, writes };
  }

  /**
   * Two objects of a type, `zion` and `matrix`; the file of `holder` has a placeholder inside a string.
   */
  const twoObjects = (type, holder) => ({
    type,
    entities: ['zion', 'matrix'].map((name) => TYPES[type].object(name)),
    files: {
      ...TYPES[type].files(
        'zion',
        holder === 'zion' ? { description: '${DESC}' } : {}
      ),
      ...TYPES[type].files(
        'matrix',
        holder === 'matrix' ? { description: '${DESC}' } : {}
      ),
    },
  });

  const written = ({ writes }) => writes.map(({ method, id }) => [method, id]);

  describe.each(Object.keys(TYPES))('config push %s', (type) => {
    const { option, object } = TYPES[type];
    const idOf = (name) => object(name)._id;

    it.each([
      ['a quote', QUOTED],
      ['backslashes', BACKSLASHES],
    ])(
      'writes only the object that is named when the file of another one holds a value with %s',
      async (_what, value) => {
        const run = await push({
          ...twoObjects(type, 'matrix'),
          args: ['-E', `DESC=${value}`, option, 'zion'],
        });
        expect(written(run)).toEqual([['PUT', idOf('zion')]]);
        expect(run.code).toBe(0);
      },
      TIMEOUT
    );

    it(
      'writes nothing when the name is of no object and another file holds a value with a quote',
      async () => {
        const run = await push({
          ...twoObjects(type, 'matrix'),
          args: ['-E', `DESC=${QUOTED}`, option, 'zoin'],
        });
        expect(written(run)).toEqual([]);
        expect(run.output).toMatch(/not found/i);
        expect(run.code).toBe(1);
      },
      TIMEOUT
    );

    it(
      'writes the object that is named, with the value as it is, when its own file holds it',
      async () => {
        const value = `${QUOTED} ${BACKSLASHES}`;
        const run = await push({
          ...twoObjects(type, 'zion'),
          args: ['-E', `DESC=${value}`, option, 'zion'],
        });
        expect(written(run)).toEqual([['PUT', idOf('zion')]]);
        expect(run.writes[0].sent.description).toBe(value);
        expect(run.output).not.toMatch(/not found/i);
        expect(run.code).toBe(0);
      },
      TIMEOUT
    );
  });

  describe('config push connector-mappings, which replaces the sync configuration', () => {
    /** The tenant holds two mappings and the folder one of them, with a placeholder inside a string. */
    const replacement = {
      type: 'connector-mappings',
      entities: [
        {
          _id: 'sync',
          mappings: [mapping('zionMapping'), mapping('oracleMapping')],
        },
      ],
      files: {
        'sync/mappings/zionMapping/zionMapping.json': json(
          mapping('zionMapping', { displayName: '${DESC}' })
        ),
      },
    };

    it.each([
      ['a plain value', 'plain'],
      ['a value with a quote', QUOTED],
      ['a value with backslashes', BACKSLASHES],
    ])(
      'does not delete a mapping of the tenant without -y, with %s',
      async (_what, value) => {
        const run = await push({
          ...replacement,
          args: ['-E', `DESC=${value}`],
        });
        expect(written(run)).toEqual([]);
        expect(run.output).toContain(
          'Refusing to delete 1 connector mapping that the tenant holds and the folder sync/mappings lacks (oracleMapping)'
        );
        expect(run.code).toBe(1);
      },
      TIMEOUT
    );

    it(
      'says in the dry run what would be deleted, and that the file can be used',
      async () => {
        const run = await push({
          ...replacement,
          args: ['-E', `DESC=${QUOTED}`, '--dry-run'],
        });
        expect(written(run)).toEqual([]);
        expect(run.output).toContain(
          'deleted (only on the tenant): oracleMapping'
        );
        expect(run.output).not.toContain('cannot be used');
        expect(run.code).toBe(0);
      },
      TIMEOUT
    );

    it(
      'replaces the configuration with -y and sends the value as it is',
      async () => {
        const run = await push({
          ...replacement,
          args: ['-E', `DESC=${QUOTED}`, '-y'],
        });
        expect(written(run)).toEqual([['PUT', 'sync']]);
        expect(run.writes[0].sent.mappings).toEqual([
          mapping('zionMapping', { displayName: QUOTED }),
        ]);
        expect(run.code).toBe(0);
      },
      TIMEOUT
    );
  });
});
