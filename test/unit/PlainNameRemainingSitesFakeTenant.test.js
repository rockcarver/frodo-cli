import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { printable, shownIdInSingleQuotes } from '../../src/utils/PlainName.ts';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { tenantData } from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The delete commands that look an object up by its name, or list the objects, and then delete by the id that the tenant
 * lists (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command): `frodo node delete -n`, `frodo oauth client delete -a` and
 * `frodo app delete -a`, the real CLI against a fake Cloud tenant that records every request, with no terminal. A listed id
 * that is not a plain name names another object than the one that was listed once it is put into a path, and the library no
 * longer refuses a `?`, a `;`, a slash or a blank at an end there, so the command does: the item is a failed item of the run,
 * named on the error stream, counted in the summary, and no request that holds the id is sent. The other items are deleted.
 * The id that a plain item has is sent exactly as it was: the request log of a run with plain ids is the one the command sent
 * before the check.
 *
 * Every hostile id here is listed next to a plain sibling, and the assertion is on the request log: the only change that a run
 * sends is the delete of the plain sibling.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');

let jwk;
beforeAll(() => {
  ensureFrodoArtifact();
  jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
});

/**
 * Ids that a tenant can list and that are no plain names: the characters that end or change a path, the percent-encoded
 * slash and dot segment, a backslash, a blank at either end, a control character, and the dot segments.
 */
const HOSTILE_IDS = [
  'qa?b',
  'qa#b',
  'qa;b',
  'qa/b',
  'qa%2Fb',
  'qa\\b',
  ' qa',
  'qa ',
  'qa\u0001b',
  'qa/../b',
  '..',
  '%2e%2e',
];

/**
 * A fake tenant for one test, and `run('node delete -n Plain')` for the real CLI against it with a service account and no
 * terminal.
 * @param {() => object} data what the tenant holds, made again for every test
 */
function useTenant(data) {
  const tenant = {};
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...data(),
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  /**
   * @param {string | string[]} line the words after `frodo`
   * @param {object} [options] `realm`: the realm operand
   */
  tenant.run = (line, { realm } = {}) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...(Array.isArray(line) ? line : line.split(' ').filter(Boolean)),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        ...(realm ? [realm] : []),
        '--type',
        'cloud',
      ],
      {
        cwd: tenant.home,
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: tenant.home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(
            tenant.home,
            'Connections.json'
          ),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          FRODO_CREDENTIAL: '',
        },
      }
    );
    return { ...result, output: result.stdout + result.stderr };
  };
  tenant.requests = () => readRequests(tenant.record);
  /** Every request that is not part of the login, as `METHOD url`, in order. */
  tenant.log = () =>
    tenant
      .requests()
      .filter(
        (request) =>
          !/\/authenticate|\/sessions|\/oauth2\/|\/serverinfo|\/svcacct|\/environment\/scopes/.test(
            request.url
          )
      )
      .map((request) => `${request.method} ${request.url}`);
  /** Requests that change the tenant, as `METHOD url`. */
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  return tenant;
}

const customNodeList = (nodes) => ({
  result: nodes.map(([id, displayName]) => ({ _id: id, displayName })),
  resultCount: nodes.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  remainingPagedResults: -1,
});

describe('node delete -n', () => {
  // the library looks the display name up in the list of the custom nodes and deletes the node by the id that the tenant
  // lists for it: that id is what goes into the path, so it is checked before anything is sent for it
  const NODES = [
    ['plain-1', 'Plain'],
    ...HOSTILE_IDS.map((id, index) => [id, `Hostile ${index}`]),
  ];
  const tenant = useTenant(() => ({
    answerRequests: [
      {
        method: 'GET',
        path: '/node-designer/node-type',
        body: customNodeList(NODES),
      },
      { method: 'DELETE', path: '/node-designer/node-type/', body: {} },
    ],
  }));

  test('a plain id is deleted as it always was: one read of the list and one delete of that id', () => {
    const run = tenant.run(['node', 'delete', '-n', 'Plain']);

    expect(run.status).toBe(0);
    expect(tenant.log()).toEqual([
      'GET /am/json/node-designer/node-type?_queryFilter=true',
      'DELETE /am/json/node-designer/node-type/plain-1',
    ]);
  });

  test('a node whose listed id is not a plain name is refused, with no request for the id, and the command exits 1', () => {
    HOSTILE_IDS.forEach((id, index) => {
      const run = tenant.run(['node', 'delete', '-n', `Hostile ${index}`]);

      expect([id, run.status]).toEqual([id, 1]);
      // on the error stream, in the words of the other delete commands
      expect([
        id,
        run.stderr.includes(
          `Custom node ${shownIdInSingleQuotes(id)} is listed with an id that is not a plain name`
        ),
      ]).toEqual([id, true]);
      expect(run.output).toContain(
        'it is not deleted, and no request was sent for it'
      );
      // the summary names it, with the id written out
      expect(run.output).toContain(
        `  - custom node Hostile ${index} (${printable(id)}): its id is not a plain name`
      );
      expect(run.output).not.toContain('\u0001');
    });
    // the list was read each time, and nothing was ever deleted
    expect(tenant.writes()).toEqual([]);
    expect(tenant.log().every((entry) => entry.startsWith('GET '))).toBe(true);
  });

  test('--allow-failures does not forgive the refusal of the one node that was named', () => {
    const run = tenant.run([
      'node',
      'delete',
      '-n',
      'Hostile 0',
      '--allow-failures',
    ]);

    expect(run.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });

  test('a name that is not listed is still the error that it always was', () => {
    const run = tenant.run(['node', 'delete', '-n', 'Missing']);

    expect(run.status).toBe(1);
    expect(run.output).toContain('Error deleting custom node Missing');
    expect(run.output).toContain('Error reading custom node Missing');
    expect(run.output).toContain("Custom node 'Missing' not found");
    expect(tenant.writes()).toEqual([]);
  });

  test('the dry run of a node whose listed id is not a plain name says the same as the delete: refused, exit 1', () => {
    const plain = tenant.run(['node', 'delete', '-n', 'Plain', '-d']);
    const hostile = tenant.run(['node', 'delete', '-n', 'Hostile 0', '-d']);

    expect(plain.status).toBe(0);
    expect(plain.output).toContain(
      'Dry run: Deleting node with displayName Plain'
    );
    expect(hostile.status).toBe(1);
    expect(hostile.stderr).toContain(
      `Custom node ${shownIdInSingleQuotes(HOSTILE_IDS[0])} is listed with an id that is not a plain name`
    );
    expect(hostile.output).not.toContain('Dry run: Deleting node');
    expect(tenant.writes()).toEqual([]);
  });
});

describe('oauth client delete -a', () => {
  const tenant = useTenant(() => ({
    agents: {
      alpha: {
        OAuth2Client: [
          { _id: 'client-a' },
          ...HOSTILE_IDS.map((id) => ({ _id: id })),
          { _id: 'client-b' },
        ],
      },
    },
  }));
  const clientDeleted = (id) =>
    `DELETE /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/${id}`;

  test('the clients that the tenant lists with an id that is not a plain name are refused: no request holds one, the others are deleted, exit 1', () => {
    const run = tenant.run('oauth client delete -a -y', { realm: 'alpha' });

    expect(run.status).toBe(1);
    expect(tenant.writes()).toEqual([
      clientDeleted('client-a'),
      clientDeleted('client-b'),
    ]);
    for (const id of HOSTILE_IDS) {
      expect([
        id,
        run.stderr.includes(
          `OAuth2 client ${shownIdInSingleQuotes(id)} is listed in realm 'alpha' with an id that is not a plain name`
        ),
        run.stdout.includes(
          `OAuth2 client ${shownIdInSingleQuotes(id)} is listed`
        ),
        run.output.includes(`  - ${printable(id)}: its id is not a plain name`),
      ]).toEqual([id, true, false, true]);
    }
    expect(run.output).toMatch(/12 of 14 clients failed/);
    expect(run.output).not.toContain('\u0001');
  });

  test('--allow-failures reports the same ids and exits 0, with the same requests', () => {
    const run = tenant.run('oauth client delete -a -y --allow-failures', {
      realm: 'alpha',
    });

    expect(run.status).toBe(0);
    expect(run.output).toMatch(/12 of 14 clients failed/);
    expect(tenant.writes()).toEqual([
      clientDeleted('client-a'),
      clientDeleted('client-b'),
    ]);
  });
});

describe('oauth client delete -a, when every listed id is a plain name', () => {
  const tenant = useTenant(() => ({
    agents: {
      alpha: {
        OAuth2Client: [{ _id: 'client-a' }, { _id: 'client-b' }],
      },
    },
  }));

  test('the requests are the ones that the command sent before the check, and the exit code is 0', () => {
    const run = tenant.run('oauth client delete -a -y', { realm: 'alpha' });

    expect(run.status).toBe(0);
    expect(run.output).toContain('Deleted 2 OAuth2 clients.');
    expect(tenant.log().filter((entry) => !entry.startsWith('GET '))).toEqual([
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/client-a',
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/client-b',
    ]);
    expect(tenant.log().filter((entry) => entry.startsWith('GET '))).toEqual([
      'GET /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client?_queryFilter=true',
    ]);
  });
});

describe('app delete -a', () => {
  const APPLICATIONS = () => [
    { _id: 'app-1', _rev: '1', name: 'Plain' },
    ...HOSTILE_IDS.map((id, index) => ({
      _id: id,
      _rev: '1',
      name: `Hostile ${index}`,
    })),
    { _id: 'app-2', _rev: '1', name: 'Plain Two' },
  ];
  const tenant = useTenant(() => ({
    realms: ['alpha', 'bravo'],
    idmEntities: {
      'provisioner.openicf.connectorinfoprovider': {
        _id: 'provisioner.openicf.connectorinfoprovider',
        remoteConnectorClients: [],
      },
    },
    managedObjects: { alpha_application: APPLICATIONS() },
    // the fake serves no delete of a managed object: these two are the plain ones
    answerRequests: ['app-1', 'app-2'].map((id) => ({
      method: 'DELETE',
      path: `/openidm/managed/alpha_application/${id}`,
      body: { _id: id, _rev: '2' },
    })),
  }));
  const deleted = (id) => `DELETE /openidm/managed/alpha_application/${id}`;

  describe.each([
    ['the delete with the objects that the application owns', ['-a', '-y']],
    ['the delete of the record alone (--no-deep)', ['-a', '-y', '--no-deep']],
  ])('%s', (_what, flags) => {
    test('a listed application whose id is not a plain name is refused: no request holds the id, the others are deleted, exit 1', () => {
      const run = tenant.run(['app', 'delete', ...flags], { realm: 'alpha' });

      expect(run.status).toBe(1);
      expect(tenant.writes().sort()).toEqual(
        [deleted('app-1'), deleted('app-2')].sort()
      );
      for (const id of HOSTILE_IDS) {
        expect([
          id,
          run.stderr.includes(
            `Application ${shownIdInSingleQuotes(id)} is listed in realm 'alpha' with an id that is not a plain name`
          ),
          run.stdout.includes(
            `Application ${shownIdInSingleQuotes(id)} is listed`
          ),
        ]).toEqual([id, true, false]);
      }
      expect(run.output).toContain('its id is not a plain name');
      expect(run.output).not.toContain('\u0001');
    });

    test('--allow-failures reports the same ids and exits 0, with the same requests', () => {
      const run = tenant.run(['app', 'delete', ...flags, '--allow-failures'], {
        realm: 'alpha',
      });

      expect(run.status).toBe(0);
      expect(tenant.writes().sort()).toEqual(
        [deleted('app-1'), deleted('app-2')].sort()
      );
      expect(run.output).toContain('its id is not a plain name');
    });
  });

  test('the plan (-d) names every one of them as refused, exits 1, and sends nothing that changes the tenant', () => {
    const plan = tenant.run('app delete -a -d', { realm: 'alpha' });

    expect(plan.status).toBe(1);
    for (const id of HOSTILE_IDS) {
      expect([
        id,
        plan.stderr.includes(
          `Application ${shownIdInSingleQuotes(id)} is listed in realm 'alpha' with an id that is not a plain name`
        ),
      ]).toEqual([id, true]);
    }
    expect(plan.output).toContain('Dry run: application "Plain"');
    expect(plan.output).toContain('Dry run: application "Plain Two"');
    expect(plan.output).not.toContain('Dry run: application "Hostile');
    expect(tenant.writes()).toEqual([]);
  });

  test('--allow-failures keeps the exit code of the plan at 0', () => {
    const plan = tenant.run('app delete -a -d --allow-failures', {
      realm: 'alpha',
    });

    expect(plan.status).toBe(0);
    expect(plan.output).toContain('its id is not a plain name');
  });
});

describe('app delete -a, when every listed id is a plain name', () => {
  const tenant = useTenant(() => ({
    realms: ['alpha', 'bravo'],
    idmEntities: {
      'provisioner.openicf.connectorinfoprovider': {
        _id: 'provisioner.openicf.connectorinfoprovider',
        remoteConnectorClients: [],
      },
    },
    managedObjects: {
      alpha_application: [
        { _id: 'app-1', _rev: '1', name: 'Plain' },
        { _id: 'app-2', _rev: '1', name: 'Plain Two' },
      ],
    },
    answerRequests: ['app-1', 'app-2'].map((id) => ({
      method: 'DELETE',
      path: `/openidm/managed/alpha_application/${id}`,
      body: { _id: id, _rev: '2' },
    })),
  }));

  // the reads are the list of the applications (twice with the objects that they own: the second read is the one of the
  // statuses of their connectors)
  const LIST =
    'GET /openidm/managed/alpha_application?_queryFilter=true&_pageSize=1000&_fields=authoritative,connectorId,description,icon,mappingNames,name,ssoEntities,templateName,templateVersion,uiConfig,url';

  test.each([
    ['', ['-a', '-y'], [LIST, LIST]],
    [' with --no-deep', ['-a', '-y', '--no-deep'], [LIST]],
  ])(
    'the delete%s sends the requests that it sent before the check, and exits 0',
    (_what, flags, reads) => {
      const run = tenant.run(['app', 'delete', ...flags], { realm: 'alpha' });

      expect(run.status).toBe(0);
      expect(tenant.log().filter((entry) => !entry.startsWith('GET '))).toEqual(
        [
          'DELETE /openidm/managed/alpha_application/app-1',
          'DELETE /openidm/managed/alpha_application/app-2',
        ]
      );
      expect(tenant.log().filter((entry) => entry.startsWith('GET '))).toEqual(
        reads
      );
    }
  );

  test('the plan sends only reads and exits 0', () => {
    const plan = tenant.run('app delete -a -d', { realm: 'alpha' });

    expect(plan.status).toBe(0);
    expect(plan.output).toContain('Dry run: application "Plain"');
    expect(tenant.writes()).toEqual([]);
  });
});

describe('the applications step of config delete', () => {
  // the step is the delete of all applications of `frodo app delete -a`: the same function, so the same rule
  const tenant = useTenant(() => ({
    ...tenantData(),
    managedObjects: {
      alpha_application: [
        { _id: 'app-1', _rev: '1', name: 'Plain' },
        { _id: 'qa?b', _rev: '1', name: 'Hostile' },
        { _id: 'qa/b', _rev: '1', name: 'Hostile Two' },
      ],
    },
    answerRequests: [
      {
        method: 'DELETE',
        path: '/openidm/managed/alpha_application/app-1',
        body: { _id: 'app-1', _rev: '2' },
      },
    ],
  }));

  test('refuses the application whose id is not a plain name, sends no request for it, deletes the plain one and exits 1', () => {
    const run = tenant.run('config delete --all --dynamic -y');

    expect(run.status).toBe(1);
    expect(
      tenant
        .writes()
        .filter((write) => write.includes('/openidm/managed/alpha_application'))
    ).toEqual(['DELETE /openidm/managed/alpha_application/app-1']);
    expect(run.stderr).toContain(
      "Application 'qa?b' is listed in realm 'alpha' with an id that is not a plain name"
    );
    expect(run.stderr).toContain(
      "Application 'qa/b' is listed in realm 'alpha' with an id that is not a plain name"
    );
  });

  test('--allow-failures reports them and does not change what is sent', () => {
    const run = tenant.run('config delete --all --dynamic -y --allow-failures');

    expect(run.status).toBe(0);
    expect(
      tenant
        .writes()
        .filter((write) => write.includes('/openidm/managed/alpha_application'))
    ).toEqual(['DELETE /openidm/managed/alpha_application/app-1']);
    expect(run.output).toContain('its id is not a plain name');
  });
});
