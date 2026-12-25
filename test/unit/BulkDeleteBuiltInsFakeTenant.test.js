import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * What the deletes of endpoints, schedules and email templates do with the IDM
 * configuration that the product or Identity Governance provides: the REAL CLI
 * of this checkout against a fake tenant (test/utils/FakeAm.mjs, in a separate
 * process) with the real library, so that the rule of the library for built-in
 * configuration is the one that runs. A delete of everything and a delete by
 * name are told apart by what the tenant received: the first leaves what is
 * built in, the second takes what is named.
 *
 * No tenant, no secrets, no terminal; a temporary HOME keeps it away from real
 * profiles and files.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const TIMEOUT = 120000;

let jwk;
beforeAll(() => {
  ensureFrodoArtifact();
  jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
});

const entities = (...ids) =>
  Object.fromEntries(ids.map((id) => [id, { _id: id }]));

/** The IGA schedules, endpoints and email templates of the tenant, a few of each. */
const IGA = {
  schedules: ['CheckRequestExpiration', 'RefreshAllItems'],
  endpoints: ['iga-api', 'igaScheduleHandler', 'igaapi'],
  emailTemplates: ['requestAssigned', 'violationExpired'],
};

/**
 * What the tenant holds: the items that Identity Governance provides, items of
 * the user (one of each type has a name that only almost matches an item of
 * Identity Governance), and the endpoints that every delete of endpoints spares.
 */
const store = () => ({
  ...entities(
    ...IGA.schedules.map((name) => `schedule/${name}`),
    'schedule/refreshallitems',
    'schedule/zion-sync',
    ...IGA.endpoints.map((name) => `endpoint/${name}`),
    'endpoint/iga-api-zion',
    'endpoint/zion-health',
    'endpoint/linkedView',
    ...IGA.emailTemplates.map((name) => `emailTemplate/${name}`),
    'emailTemplate/requestAssignedZion',
    'emailTemplate/welcome'
  ),
  'endpoint/zion-file': { _id: 'endpoint/zion-file', file: 'zion.js' },
  'endpoint/zion-util': { _id: 'endpoint/zion-util', context: 'util/zion' },
});

/**
 * Runs a command line once against a fresh tenant of the store.
 * @param {string} line the command line without the host
 * @param {object} [what] the tenant
 * @param {boolean | 'unknown'} [what.iga] true for a tenant that has Identity Governance, false for one without it, 'unknown'
 * for one that does not tell: the read of the scopes of its service accounts fails
 * @param {Record<string, string>} [what.env] what the environment has besides
 * @param {object} [what.fake] what the fake tenant has besides (`startFakeAm`)
 * @returns {Promise<{ status: number, output: string, deleted: string[] }>} what the command printed, and the ids that the tenant was asked to delete, sorted
 */
async function run(line, { iga = true, env = {}, fake: extra = {} } = {}) {
  const home = createShellTestHome();
  const record = path.join(home, 'requests.jsonl');
  const fake = await startFakeAm({
    recordPath: record,
    journey: 'service-account',
    idmEntities: store(),
    // a service account login finds out from the scopes that the tenant offers
    // whether it has Identity Governance. A tenant without it offers others;
    // one whose scopes cannot be read (the fake answers 404) is not known to be
    // without it.
    ...(iga === true ? { igaWorkflows: [] } : {}),
    ...(iga === false
      ? {
          answerRequests: [
            {
              method: 'GET',
              path: '/environment/scopes/service-accounts',
              body: [{ scope: 'fr:idm:*' }],
            },
          ],
        }
      : {}),
    ...extra,
  });
  try {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...line.split(' '),
        `http://127.0.0.1:${fake.port}/am`,
        '--type',
        'cloud',
      ],
      {
        cwd: home,
        input: '',
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          FRODO_CREDENTIAL: '',
          FRODO_IGA: '',
          ...env,
        },
      }
    );
    const output = result.stdout + result.stderr;
    const deleted = readRequests(record)
      .filter((request) => request.method === 'DELETE')
      .map((request) =>
        decodeURIComponent(request.url.split('/openidm/config/')[1])
      )
      .sort();
    return { status: result.status, output, deleted };
  } finally {
    fake.stop();
    removeShellTestHome(home);
  }
}

/** The names that the lines of a plan or a run say are deleted, sorted. */
const said = (output, start) =>
  output
    .split('\n')
    .filter((line) => line.startsWith(start))
    .map((line) => line.slice(start.length))
    .sort();

const TYPES = [
  {
    command: 'idm schedule delete',
    prefix: 'schedule/',
    line: 'Deleting schedule: ',
    noun: 'schedule',
    iga: IGA.schedules,
    own: ['refreshallitems', 'zion-sync'],
  },
  {
    command: 'idm endpoint delete',
    prefix: 'endpoint/',
    line: 'Deleting endpoint: ',
    noun: 'endpoint',
    iga: IGA.endpoints,
    own: ['iga-api-zion', 'zion-health'],
  },
  {
    command: 'email template delete',
    prefix: 'emailTemplate/',
    line: 'Deleting emailTemplate: ',
    noun: 'email template',
    iga: IGA.emailTemplates,
    own: ['requestAssignedZion', 'welcome'],
  },
];

const ids = (type, names) =>
  names.map((name) => `${type.prefix}${name}`).sort();

describe.each(TYPES)('$command on an IGA tenant', (type) => {
  const own = [...type.own].sort();
  const all = [...type.iga, ...type.own].sort();
  const kept = `Keeping built-in ${type.noun}: `;

  test(
    '-a -y deletes the items of the user, and keeps and names the items of Identity Governance',
    async () => {
      const result = await run(`${type.command} -a -y`);

      expect(result.status).toBe(0);
      expect(result.deleted).toEqual(ids(type, own));
      expect(said(result.output, type.line)).toEqual(own);
      // nothing but the items of Identity Governance is named as kept
      expect(said(result.output, kept)).toEqual([...type.iga].sort());
    },
    TIMEOUT
  );

  test(
    '-a -d names what the run deletes and what it keeps, and sends no delete',
    async () => {
      const result = await run(`${type.command} -a -d`);

      expect(result.status).toBe(0);
      expect(result.deleted).toEqual([]);
      expect(said(result.output, `Dry run: ${type.line}`)).toEqual(own);
      expect(said(result.output, kept)).toEqual([...type.iga].sort());
    },
    TIMEOUT
  );

  test(
    '-i <name of an item of Identity Governance> deletes that one, as before',
    async () => {
      const result = await run(`${type.command} -i ${type.iga[0]}`);

      expect(result.status).toBe(0);
      expect(result.deleted).toEqual(ids(type, [type.iga[0]]));
    },
    TIMEOUT
  );

  test(
    'a tenant that does not tell whether it has Identity Governance: -a -y keeps its items',
    async () => {
      const result = await run(`${type.command} -a -y`, { iga: 'unknown' });

      expect(result.status).toBe(0);
      expect(result.deleted).toEqual(ids(type, own));
      expect(said(result.output, kept)).toEqual([...type.iga].sort());
    },
    TIMEOUT
  );

  test(
    'FRODO_IGA=false says that there is no Identity Governance: -a -y deletes them all',
    async () => {
      const result = await run(`${type.command} -a -y`, {
        env: { FRODO_IGA: 'false' },
      });

      expect(result.status).toBe(0);
      expect(result.deleted).toEqual(ids(type, all));
    },
    TIMEOUT
  );
});

describe.each(TYPES)('$command on a tenant without IGA', (type) => {
  const all = [...type.iga, ...type.own].sort();

  test(
    '-a -y deletes them all: the names are not built in there',
    async () => {
      const result = await run(`${type.command} -a -y`, { iga: false });

      expect(result.status).toBe(0);
      expect(result.deleted).toEqual(ids(type, all));
      expect(result.output).not.toContain('Keeping built-in');
    },
    TIMEOUT
  );
});

describe('config delete --all on an IGA tenant', () => {
  test(
    'the steps of schedules, email templates and endpoints keep the items of Identity Governance, and the run says so',
    async () => {
      // some of the other steps find no route on this tenant and fail: only
      // what was deleted is looked at. The run reads the realms first.
      const result = await run('config delete --all --global-only -y', {
        fake: { realms: ['alpha'], emptyCollections: true },
      });

      expect(result.deleted).toEqual(
        TYPES.flatMap((type) => ids(type, type.own)).sort()
      );
      expect(result.output).toMatch(
        /Never touched: [^\n]*the endpoints, schedules and email templates of Identity Governance/
      );
      for (const type of TYPES) {
        expect(said(result.output, `Keeping built-in ${type.noun}: `)).toEqual(
          [...type.iga].sort()
        );
      }
    },
    TIMEOUT
  );

  test(
    'with FRODO_IGA=false the run deletes them all and its line of what is never touched names none of them',
    async () => {
      const result = await run('config delete --all --global-only -y', {
        env: { FRODO_IGA: 'false' },
        fake: { realms: ['alpha'], emptyCollections: true },
      });

      expect(result.deleted).toEqual(
        TYPES.flatMap((type) => ids(type, [...type.iga, ...type.own])).sort()
      );
      expect(result.output).toContain('Never touched: ');
      expect(result.output).not.toContain(
        'the endpoints, schedules and email templates of Identity Governance'
      );
    },
    TIMEOUT
  );
});
