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
 * The delete commands that list the objects and then delete each one by the id that the tenant lists
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command): `frodo oauth client delete -a` and `frodo app delete -a` (with the
 * applications step of `frodo config delete`), the real CLI against a fake Cloud tenant that records every request, with no
 * terminal. A listed id that is not a plain name names another object than the one that was listed once it is put into a
 * path, and the library no longer refuses a `?`, a `;`, a slash or a blank at an end there, so the command does: the item is
 * a failed item of the run, named on the error stream, counted in the summary, and no request that holds the id is sent.
 * The other items are deleted. Every hostile id here is listed next to a plain sibling, and the assertion is on the request
 * log.
 *
 * The id that a plain item has is sent exactly as it was before the check: the tables of plain ids (no `-1` at the end, a
 * dot, a hyphen, an underscore, a blank inside, non-ASCII, a digit first, 300 characters, `x-2`) hold the request log that
 * the build of origin/main 045ae2154 sent for them, and the same file passes against that build.
 *
 * Two commands that look an object up by its name are pinned as they are, because this change leaves them alone: the library
 * deletes the node that `frodo node delete -n` names inside one call, and `frodo app delete -n` gets the id of the
 * application for its name from the tenant. `frodo app delete -n` sends that id as it is, apart from what the request layer
 * of the library refuses: since frodo-lib 5.0.0-94 (https://github.com/rockcarver/frodo-lib/pull/1469) it refuses to delete
 * an id that holds a slash, a `?` or a `;`. Since frodo-lib 5.0.0-83
 * (https://github.com/rockcarver/frodo-lib/pull/1391, the delete of a custom node refuses an id that is not a plain id) the
 * library refuses the listed id of `frodo node delete -n` itself: that is a fact about the library, the command still has no
 * check of its own, and https://github.com/rockcarver/frodo-cli/issues/1639 is not closed by it. A change of what they send
 * flips those tests on purpose.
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

const APPLICATION_FIELDS =
  'authoritative,connectorId,description,icon,mappingNames,name,ssoEntities,templateName,templateVersion,uiConfig,url';

/**
 * Ids that are plain names and that the commands sent as they are listed before the check: [what it is, the id, the segment of
 * the path that the build of origin/main 045ae2154 sent for it].
 */
const PLAIN_IDS = [
  ['no -1 at the end', 'plainid', 'plainid'],
  ['a dot', 'a.b', 'a.b'],
  ['a hyphen', 'a-b', 'a-b'],
  ['an underscore', 'a_b', 'a_b'],
  ['a blank inside', 'a b', 'a%20b'],
  ['non-ASCII characters', 'héllo-ünï', 'h%C3%A9llo-%C3%BCn%C3%AF'],
  ['a digit first', '1abc', '1abc'],
  ['300 characters', 'x'.repeat(300), 'x'.repeat(300)],
  ['a -1 at the end', 'svc-1', 'svc-1'],
  ['a -2 at the end', 'x-2', 'x-2'],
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

describe('node delete -n: the library refuses a listed id that is not a plain id, and the command has no check of its own', () => {
  // the library looks the display name up in the list of the custom nodes and deletes the node by the id that it found, inside
  // one call, so the command never sees the id. A plain id is sent as the tenant lists it (it does not get the `-1` that the
  // library puts on an id that it is given). Since frodo-lib 5.0.0-83 the library refuses every id that is not a plain id
  // before it sends a request, so the four ids that this table used to list as sent (`qa?b`, `qa;b`, `qa/b` and ` qa`) are
  // refused like the others: that is what the library does now, not a check of the command, and cli#1639 stays open.
  const NODES = [
    ...HOSTILE_IDS.map((id, index) => [id, `Hostile ${index}`]),
    ...PLAIN_IDS.map(([, id], index) => [id, `Plain ${index}`]),
  ];
  const tenant = useTenant(() => ({
    answerRequests: [
      {
        method: 'GET',
        path: '/node-designer/node-type',
        body: {
          result: NODES.map(([id, displayName]) => ({ _id: id, displayName })),
          resultCount: NODES.length,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'NONE',
          remainingPagedResults: -1,
        },
      },
      { method: 'DELETE', path: '/node-designer/node-type/', body: {} },
    ],
  }));
  const LIST = 'GET /am/json/node-designer/node-type?_queryFilter=true';
  const deleted = (segment) =>
    `DELETE /am/json/node-designer/node-type/${segment}`;

  test.each(
    PLAIN_IDS.map(([what, id, segment], index) => [what, index, segment])
  )(
    'a node with an id with %s is deleted by the id as it is listed: one read of the list and one delete, with no -1 added',
    (_what, index, segment) => {
      const run = tenant.run(['node', 'delete', '-n', `Plain ${index}`]);

      expect(run.status).toBe(0);
      expect(tenant.log()).toEqual([LIST, deleted(segment)]);
    }
  );

  test.each(HOSTILE_IDS.map((id, index) => [id, index]))(
    'a node whose listed id is %j: the library refuses it before it sends a request, and the command does not check it: exit 1, one read of the list, no delete',
    (_id, index) => {
      const run = tenant.run(['node', 'delete', '-n', `Hostile ${index}`]);

      // the refusal is the library's: the command's own text for an id that is not a plain name is not there
      expect(run.output).toContain('The custom node id is not a plain id');
      expect(run.output).not.toContain('is not a plain name');
      expect(run.status).toBe(1);
      expect(tenant.log()).toEqual([LIST]);
      expect(tenant.writes()).toEqual([]);
    }
  );

  test('a name that is not listed is the error that it always was', () => {
    const run = tenant.run(['node', 'delete', '-n', 'Missing']);

    expect(run.status).toBe(1);
    expect(run.output).toContain('Error deleting custom node Missing');
    expect(run.output).toContain('Error reading custom node Missing');
    expect(run.output).toContain("Custom node 'Missing' not found");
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
      alpha: { OAuth2Client: PLAIN_IDS.map(([, id]) => ({ _id: id })) },
    },
  }));
  const base =
    '/am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client';

  test('the requests are the ones that the command sent before the check (one read, one delete of each id as it is listed), and the exit code is 0', () => {
    const run = tenant.run('oauth client delete -a -y', { realm: 'alpha' });

    expect(run.status).toBe(0);
    expect(run.output).toContain('Deleted 10 OAuth2 clients.');
    expect(tenant.log()).toEqual([
      `GET ${base}?_queryFilter=true`,
      ...PLAIN_IDS.map(([, , segment]) => `DELETE ${base}/${segment}`),
    ]);
  });
});

describe('oauth client delete -a, when the tenant cannot delete a client whose id holds a joiner', () => {
  // a zero width joiner is part of a plain name (it is sent), and the summary of the failed clients writes it out
  const tenant = useTenant(() => ({
    agents: { alpha: { OAuth2Client: [{ _id: 'client\u200d1' }] } },
    answerRequests: [
      {
        method: 'DELETE',
        path: '/OAuth2Client/',
        status: 500,
        body: { code: 500, message: 'boom' },
      },
    ],
  }));

  test('names the client in the summary with the joiner written out', () => {
    const run = tenant.run('oauth client delete -a -y', { realm: 'alpha' });

    expect(run.status).toBe(1);
    expect(run.output).toContain('1 of 1 client failed');
    // the line of the summary (the message of the library, above it and after the label, names the client as the tenant spelled it)
    const line = run.output
      .split('\n')
      .find((text) => text.startsWith('  - client'));
    // the label of the item, before the message of the library that follows it
    expect(line.split(':')[0]).toBe('  - client\\u200d1');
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
      alpha_application: PLAIN_IDS.map(([, id], index) => ({
        _id: id,
        _rev: '1',
        name: `Plain ${index}`,
      })),
    },
    answerRequests: [
      {
        method: 'DELETE',
        path: '/openidm/managed/alpha_application/',
        body: { _id: 'x', _rev: '2' },
      },
    ],
  }));

  // the reads are the list of the applications (twice with the objects that they own: the second read is the one of the
  // statuses of their connectors)
  const LIST = `GET /openidm/managed/alpha_application?_queryFilter=true&_pageSize=1000&_fields=${APPLICATION_FIELDS}`;
  const deletes = PLAIN_IDS.map(
    ([, , segment]) => `DELETE /openidm/managed/alpha_application/${segment}`
  );

  // the delete of the record alone sorts the applications by id with the collation of the host, so its deletes are compared
  // as a set; the delete with the objects that the application owns deletes in the order of the list
  test.each([
    [
      'the delete with the objects that the application owns',
      ['-a', '-y'],
      [LIST, LIST],
      false,
    ],
    [
      'the delete of the record alone (--no-deep)',
      ['-a', '-y', '--no-deep'],
      [LIST],
      true,
    ],
  ])(
    '%s sends the requests that it sent before the check (the reads, and one delete of each id as it is listed), and exits 0',
    (_what, flags, reads, sorted) => {
      const run = tenant.run(['app', 'delete', ...flags], { realm: 'alpha' });

      expect(run.status).toBe(0);
      const log = tenant.log();
      expect(log.slice(0, reads.length)).toEqual(reads);
      const sent = log.slice(reads.length);
      expect(sorted ? [...sent].sort() : sent).toEqual(
        sorted ? [...deletes].sort() : deletes
      );
    }
  );

  test('the plan sends only the reads that it sent before the check, and exits 0', () => {
    const plan = tenant.run('app delete -a -d', { realm: 'alpha' });

    expect(plan.status).toBe(0);
    expect(plan.output).toContain('Dry run: application "Plain 0"');
    expect(tenant.log()).toEqual([LIST, LIST]);
  });
});

describe.each([
  ['a/b', 'a/b', 'the delete'],
  ['a?b', 'a?b', 'the delete'],
  [';x', ';x', 'the delete'],
  [' x', '%20x', 'nothing'],
  ['..', '..', 'everything'],
  ['%2e%2e', '%2e%2e', 'everything'],
  ['a\u0001b', 'a%01b', 'everything'],
])(
  'app delete -n, which this change leaves alone, for the application that the tenant gives the id %j for its name',
  (id, segment, refused) => {
    // the id comes back from the tenant for a typed name, so it is not a listed id of a delete of all applications: the
    // command sends it as it is (the read of the status and the delete, only the delete with --no-deep), apart from what
    // the library refuses: nothing, the delete of the id, or every request that holds it
    const tenant = useTenant(() => ({
      realms: ['alpha', 'bravo'],
      idmEntities: {
        'provisioner.openicf.connectorinfoprovider': {
          _id: 'provisioner.openicf.connectorinfoprovider',
          remoteConnectorClients: [],
        },
      },
      managedObjects: {
        alpha_application: [{ _id: id, _rev: '1', name: 'Target' }],
      },
      answerRequests: [
        {
          method: 'GET',
          path: '_queryFilter=name%20eq%20%27Target%27',
          body: {
            result: [{ _id: id, _rev: '1', name: 'Target' }],
            resultCount: 1,
            pagedResultsCookie: null,
            totalPagedResultsPolicy: 'NONE',
            remainingPagedResults: -1,
          },
        },
        {
          method: 'GET',
          path: '/openidm/managed/alpha_application/',
          body: { _id: id, _rev: '1', name: 'Target' },
        },
        {
          method: 'DELETE',
          path: '/openidm/managed/alpha_application/',
          body: { _id: 'x', _rev: '2' },
        },
      ],
    }));
    const byId = `GET /openidm/managed/alpha_application/${segment}?_fields=${APPLICATION_FIELDS}`;
    const deleted = `DELETE /openidm/managed/alpha_application/${segment}`;
    // what the requests of the run say about the id (the lookup of the name does not)
    const idRequests = () =>
      tenant.log().filter((entry) => entry.includes('/alpha_application/'));

    // each row: the requests that hold the id, and those that are left when the delete of it is refused (null for a
    // plan, which deletes nothing)
    test.each([
      [
        'the delete with the objects that the application owns',
        ['-y'],
        [byId, deleted],
        [byId],
      ],
      [
        'the delete of the record alone (--no-deep)',
        ['-y', '--no-deep'],
        [deleted],
        [],
      ],
      ['the plan (-d)', ['-d'], [byId], null],
    ])('%s', (_what, flags, requests, leftOfRefusedDelete) => {
      const run = tenant.run(['app', 'delete', '-n', 'Target', ...flags], {
        realm: 'alpha',
      });

      // not refused by the command, whatever the library does with the id
      expect(run.output).not.toContain('is not a plain name');
      expect(run.output).not.toContain('is listed');
      const deleteRefused =
        refused === 'the delete' && leftOfRefusedDelete !== null;
      expect(run.status).toBe(
        refused === 'everything' || deleteRefused ? 1 : 0
      );
      expect(idRequests()).toEqual(
        refused === 'everything'
          ? []
          : deleteRefused
            ? leftOfRefusedDelete
            : requests
      );
    });
  }
);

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

describe('the applications step of config delete, when every listed id is a plain name', () => {
  const tenant = useTenant(() => ({
    ...tenantData(),
    managedObjects: {
      alpha_application: PLAIN_IDS.map(([, id], index) => ({
        _id: id,
        _rev: '1',
        name: `Plain ${index}`,
      })),
    },
    answerRequests: [
      {
        method: 'DELETE',
        path: '/openidm/managed/alpha_application/',
        body: { _id: 'x', _rev: '2' },
      },
    ],
  }));
  const LIST = `GET /openidm/managed/alpha_application?_queryFilter=true&_pageSize=1000&_fields=${APPLICATION_FIELDS}`;

  test.each([
    ['', 'config delete --all --dynamic -y'],
    [' with -d', 'config delete --all --dynamic -d'],
  ])(
    'the step%s sends the requests that it sent before the check, and exits 0',
    (_what, line) => {
      const run = tenant.run(line);

      expect(run.status).toBe(0);
      // the last list is the one of the look-up of the ESVs, which comes before the variables: an application can name one
      expect(
        tenant.log().filter((entry) => entry.includes('/alpha_application'))
      ).toEqual(
        line.endsWith('-d')
          ? [LIST, LIST, LIST]
          : [
              LIST,
              LIST,
              ...PLAIN_IDS.map(
                ([, , segment]) =>
                  `DELETE /openidm/managed/alpha_application/${segment}`
              ),
              LIST,
            ]
      );
    }
  );
});
