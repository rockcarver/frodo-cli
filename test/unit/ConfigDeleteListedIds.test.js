import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  PLAIN_NAME_RULE,
  shownIdInSingleQuotes,
} from '../../src/utils/PlainName.ts';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { tenantData } from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * An id that the tenant lists and that is not a plain name is never put into the
 * path of a delete by `frodo config delete`
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * a listed id is a plain name too). Here the real CLI runs the real library
 * against a fake tenant that lists, for each type that a step deletes by an id in
 * a path, a plain item `a` and the ids `a?b`, `a%zz`, ` x`, `a/b` and one that is
 * no text. The request log is the proof: the plain item is deleted, and no
 * request was sent for any other, in the plan, in the run and with
 * `--allow-failures`; every other request is one that a tenant with the plain
 * item alone gets too, so nothing was sent outside the collection either.
 *
 * The internal roles are in the list too: their delete is the one of `frodo role
 * delete -a`, asked to refuse an id that is not a plain name before the plan and
 * before the request, because the library refuses some of them (a slash, a `?`,
 * a `%`, a blank at an end) and sends others (a `;`, a text direction control, an
 * invisible separator).
 *
 * One type is asked in the last describe, so that the answer of the real
 * library is on record: the SAML providers are looked up by a query on their
 * entity id and deleted by the provider's own base64 id, so a listed entity id
 * never becomes a path segment (and an entity id is a URL as a rule, which a plain
 * name is not). The agents are read by the library as a list that it sorts by id,
 * so it cannot read one whose id is no text (the describe of that agent). The
 * commands run `dist/`: build with `npx tsdown` first.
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
 * The ids that are not plain names: a query, a bad escape, a blank at the start, a slash, an id that is no text, a `;`,
 * a text direction control (U+202E) and an invisible separator (U+200B).
 */
const NOT_PLAIN = [
  'a?b',
  'a%zz',
  ' x',
  'a/b',
  7,
  'a;b',
  '\u202eevil',
  'a\u200bb',
];
/** What a raw or an escaped form of each of them looks like in a request line. */
const FORMS_OF_NOT_PLAIN = [
  'a?b',
  'a%3Fb',
  'a%3fb',
  'a%zz',
  'a%25zz',
  '%20x',
  '/ x',
  'a/b',
  'a%2Fb',
  'a%2fb',
  'a;b',
  'a%3Bb',
  'a%3bb',
  '\u202e',
  '%E2%80%AE',
  '\u200b',
  '%E2%80%8B',
];

/**
 * A fake tenant for one test and the real CLI against it, with a service
 * account and no terminal.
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
  tenant.run = (line) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...line.split(' ').filter(Boolean),
        `http://127.0.0.1:${tenant.fake.port}/am`,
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
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  return tenant;
}

/**
 * The types whose delete takes an id from a listing into the path. `data` puts
 * the given ids into the listing of a tenant, `plain` is the request that
 * deletes the plain item, `scope` the words of the command that limit the run
 * to the type, and `unit`, `where` how a refusal names the object.
 */
const LISTINGS = [
  {
    name: 'policies',
    noun: 'policy',
    planned: "'a'",
    forgiven: false,
    unit: 'Policy',
    where: " in realm 'alpha'",
    scope: '--realm-only --dynamic',
    plain: 'DELETE /am/json/realms/root/realms/alpha/policies/a',
    data: (ids) => {
      const data = tenantData();
      data.authz.alpha.policies.push(
        ...ids.map((_id) => ({
          _id,
          applicationName: 'set-a',
          resourceTypeUuid: 'rt-1',
        }))
      );
      return data;
    },
  },
  {
    name: 'policy sets',
    noun: 'policy set',
    planned: "'a'",
    forgiven: false,
    unit: 'Policy set',
    where: " in realm 'alpha'",
    scope: '--realm-only --dynamic',
    plain: 'DELETE /am/json/realms/root/realms/alpha/applications/a',
    data: (ids) => {
      const data = tenantData();
      data.authz.alpha.policySets.push(
        ...ids.map((name) => ({ name, resourceTypeUuids: ['rt-1'] }))
      );
      return data;
    },
  },
  {
    name: 'resource types',
    noun: 'resource type',
    planned: "'Type a (a)'",
    unit: 'Resource type',
    where: " in realm 'alpha'",
    scope: '--realm-only --dynamic',
    plain: 'DELETE /am/json/realms/root/realms/alpha/resourcetypes/a',
    data: (ids) => {
      const data = tenantData();
      data.authz.alpha.resourceTypes.push(
        ...ids.map((uuid) => ({ uuid, name: `Type ${uuid}` }))
      );
      return data;
    },
  },
  {
    name: 'OAuth2 clients',
    noun: 'OAuth2 client',
    planned: "'a'",
    unit: 'OAuth2 client',
    where: " in realm 'alpha'",
    scope: '--realm-only --dynamic',
    plain:
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/a',
    data: (ids) => tenantData({ clients: ids.map((_id) => ({ _id })) }),
  },
  {
    name: 'agents',
    noun: 'agent',
    planned: "'a'",
    unit: 'Agent',
    where: " in realm 'alpha'",
    scope: '--realm-only --dynamic',
    plain:
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/WebAgent/a',
    // the library sorts the agents by id, so an id that is no text makes the read fail (its own test below)
    notPlain: NOT_PLAIN.filter((id) => typeof id === 'string'),
    data: (ids) => tenantData({ webAgents: ids.map((_id) => ({ _id })) }),
  },
  {
    name: 'AI agents',
    noun: 'AI agent',
    planned: "'a'",
    unit: 'AI agent',
    where: " in realm 'alpha'",
    scope: '--realm-only --dynamic',
    plain:
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/AIAgent/a',
    data: (ids) =>
      tenantData({
        aiAgents: ids.map((_id) => ({
          _id,
          _type: { _id: 'AIAgent', name: 'AIAgent', collection: true },
        })),
      }),
  },
  {
    name: 'circles of trust',
    noun: 'circle of trust',
    planned: "'a'",
    unit: 'Circle of trust',
    where: " in realm 'alpha'",
    scope: '--realm-only --dynamic',
    plain:
      'DELETE /am/json/realms/root/realms/alpha/realm-config/federation/circlesoftrust/a',
    data: (ids) =>
      tenantData({
        circlesOfTrust: {
          alpha: ids.map((_id) => ({
            _id,
            status: 'active',
            trustedProviders: [],
          })),
          '/': [{ _id: 'cot-root', status: 'active', trustedProviders: [] }],
        },
      }),
  },
  {
    name: 'IGA workflows',
    noun: 'workflow',
    planned: "'a (draft)'",
    unit: 'Workflow',
    where: '',
    scope: '--global-only --dynamic',
    plain: 'DELETE /iga/governance/workflow/a/draft',
    data: (ids) => ({
      ...tenantData(),
      igaWorkflows: ids.map((id) => ({ id, status: 'draft', mutable: true })),
    }),
  },
  {
    name: 'remote proxies',
    noun: 'remote proxy',
    planned: "'a'",
    unit: 'Remote proxy',
    where: '',
    scope: '--global-only --static',
    plain: 'DELETE /openidm/config/external.idm/a',
    data: (ids) => {
      const data = tenantData();
      delete data.idmEntities['external.idm/proxy-a'];
      for (const id of ids) {
        data.idmEntities[`external.idm/${id}`] = {
          _id: typeof id === 'string' ? `external.idm/${id}` : id,
          enabled: true,
        };
      }
      return data;
    },
  },
  {
    name: 'internal roles',
    noun: 'internal role',
    // the plan of the internal roles is the one of `frodo role delete -a`
    planLine: 'Dry run: Deleting internal role: Role a',
    unit: 'Internal role',
    where: '',
    scope: '--global-only --dynamic',
    plain: 'DELETE /openidm/internal/role/a',
    data: (ids) => ({
      ...tenantData(),
      internalRoles: [
        ...ids.map((_id) => ({ _id, name: `Role ${_id}` })),
        { _id: 'openidm-admin', name: 'Administrator' },
      ],
    }),
  },
];

describe.each(LISTINGS)('the $name that a tenant lists', (listing) => {
  const control = useTenant(() => listing.data(['a']));
  const notPlain = listing.notPlain ?? NOT_PLAIN;
  const hostile = useTenant(() => listing.data(['a', ...notPlain]));
  const line = (flag) => `config delete --all ${listing.scope} ${flag}`;
  const refusal = (id) =>
    `${listing.unit} ${shownIdInSingleQuotes(id)} is listed${listing.where} with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`;
  const refusedLines = (output) =>
    output
      .split('\n')
      .filter((text) => text.includes('with an id that is not a plain name'));

  test('a run deletes the plain item, sends no request for any other, and exits 1', () => {
    const baseline = control.run(line('-y'));
    expect(baseline.status).toBe(0);
    expect(control.writes()).toContain(listing.plain);

    const result = hostile.run(line('-y'));

    expect([result.status, result.output]).toEqual([1, expect.any(String)]);
    // the plain item is deleted, and every write is one that the tenant with the plain item alone gets too
    expect(hostile.writes()).toContain(listing.plain);
    const allowed = new Set(control.writes());
    expect(hostile.writes().filter((write) => !allowed.has(write))).toEqual([]);
    // no request names an id that is not a plain name, in any form
    for (const request of hostile.requests()) {
      for (const form of FORMS_OF_NOT_PLAIN) {
        expect([form, request.method, request.url.includes(form)]).toEqual([
          form,
          request.method,
          false,
        ]);
      }
    }
    // each refused id is named once, with the words that the other delete commands use
    expect(refusedLines(result.output).sort()).toEqual(
      notPlain.map((id) => refusal(id)).sort()
    );
    expect(result.output).toMatch(/\d+ of \d+ .* failed/);
  });

  test('a plan says the same and sends nothing that changes the tenant: exit 1', () => {
    const plan = hostile.run(line('-d'));

    expect(plan.status).toBe(1);
    expect(hostile.writes()).toEqual([]);
    expect(refusedLines(plan.output).sort()).toEqual(
      notPlain.map((id) => refusal(id)).sort()
    );
    expect(plan.output).toContain(
      listing.planLine ??
        `Dry run: would delete ${listing.noun} ${listing.planned}`
    );
    // the plan sent no request for a refused id either
    for (const request of hostile.requests()) {
      for (const form of FORMS_OF_NOT_PLAIN) {
        expect([form, request.method, request.url.includes(form)]).toEqual([
          form,
          request.method,
          false,
        ]);
      }
    }
  });

  test('a plan and a run summarise alike: the same count of failed items out of the same total', () => {
    const summary = (output) =>
      output.split('\n').filter((text) => /\d+ of \d+ .* failed/.test(text));
    const plan = hostile.run(line('-d'));
    const run = hostile.run(line('-y'));

    // the summary of the items and the one of the steps
    expect(summary(run.output).length).toBeGreaterThanOrEqual(2);
    expect(summary(plan.output)).toEqual(summary(run.output));
  });

  test('--allow-failures forgives a refused id as it forgives a failed delete, and still sends no request for it', () => {
    control.run(line('-y'));
    const result = hostile.run(line('-y --allow-failures'));

    // a policy or a policy set that is left keeps the types that it names, which is a refusal that no option forgives
    expect([result.status, result.output]).toEqual([
      listing.forgiven === false ? 1 : 0,
      expect.any(String),
    ]);
    expect(refusedLines(result.output)).toHaveLength(notPlain.length);
    expect(hostile.writes()).toContain(listing.plain);
    const allowed = new Set(control.writes());
    expect(hostile.writes().filter((write) => !allowed.has(write))).toEqual([]);
  });
});

describe.each(LISTINGS)(
  'the $name that a tenant lists, with --force',
  (listing) => {
    const hostile = useTenant(() =>
      listing.data(['a', ...(listing.notPlain ?? NOT_PLAIN)])
    );
    const refusedLines = (output) =>
      output
        .split('\n')
        .filter((text) => text.includes('with an id that is not a plain name'));

    test.each([['-y --force'], ['-d --force']])(
      '%s refuses the same ids and sends no request that names one',
      (flags) => {
        const result = hostile.run(
          `config delete --all ${listing.scope} ${flags}`
        );

        expect(result.status).toBe(1);
        expect(refusedLines(result.output)).toHaveLength(
          (listing.notPlain ?? NOT_PLAIN).length
        );
        if (flags.startsWith('-d')) expect(hostile.writes()).toEqual([]);
        else expect(hostile.writes()).toContain(listing.plain);
        for (const request of hostile.requests()) {
          for (const form of FORMS_OF_NOT_PLAIN) {
            expect([form, request.method, request.url.includes(form)]).toEqual([
              form,
              request.method,
              false,
            ]);
          }
        }
      }
    );
  }
);

describe('a plain internal role with an id of 300 characters', () => {
  // the lines show at most 128 characters of the id, and the request that deletes the role carries all of it
  const LONG = 'r'.repeat(300);
  const tenant = useTenant(() => ({
    ...tenantData(),
    internalRoles: [
      { _id: LONG },
      { _id: 'openidm-admin', name: 'Administrator' },
    ],
  }));

  test.each([['-d'], ['-y']])(
    '%s shows the id cut and sends it whole',
    (flag) => {
      const result = tenant.run(
        `config delete --all --global-only --dynamic ${flag}`
      );

      expect(result.status).toBe(0);
      expect(result.output).toContain(
        `${flag === '-d' ? 'Dry run: ' : ''}Deleting internal role: ${'r'.repeat(128)}...`
      );
      expect(
        result.output
          .split('\n')
          .filter((text) => text.includes('r'.repeat(129)))
      ).toEqual([]);
      if (flag === '-d') expect(tenant.writes()).toEqual([]);
      else {
        expect(tenant.writes()).toContain(
          `DELETE /openidm/internal/role/${LONG}`
        );
      }
    }
  );
});

describe('an id of 10,000 characters that a tenant lists', () => {
  // one hostile name must not fill the screen: every line shows at most 128 characters of it, and the request that
  // deletes a plain one carries it whole
  const LONG = 'n'.repeat(10000);
  const tenant = useTenant(() =>
    tenantData({
      clients: ['a', LONG, `a?${LONG}`].map((_id) => ({ _id })),
    })
  );
  const OAUTH2 =
    '/am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/';

  test.each([['-d'], ['-y']])(
    '%s names a long plain id and a long id that is not a plain name cut, and sends the plain one whole',
    (flags) => {
      const result = tenant.run(
        `config delete --all --realm-only --dynamic ${flags}`
      );

      expect(result.status).toBe(1);
      expect(result.output).toContain(`'${'n'.repeat(128)}...'`);
      expect(result.output).toContain(
        `OAuth2 client 'a?${'n'.repeat(126)}...' is listed in realm 'alpha' with an id that is not a plain name`
      );
      expect(
        result.output.split('\n').filter((text) => text.length > 700)
      ).toEqual([]);
      const writes = tenant.writes();
      if (flags === '-d') expect(writes).toEqual([]);
      else {
        expect(writes).toContain(`DELETE ${OAUTH2}${LONG}`);
        expect(writes).toContain(`DELETE ${OAUTH2}a`);
      }
    }
  );
});

describe('an agent whose id is no text', () => {
  const tenant = useTenant(() =>
    tenantData({ webAgents: [{ _id: 'a' }, { _id: 7 }] })
  );

  test('the library cannot read the agents, so the step fails as a step that cannot read what it deletes, and no agent is deleted', () => {
    const result = tenant.run(
      'config delete --all --realm-only --dynamic -y --allow-failures'
    );

    // nothing was tried, and no option forgives that
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "Error reading the agents in realm 'alpha'"
    );
    expect(
      tenant.writes().filter((write) => write.includes('/agents/WebAgent/'))
    ).toEqual([]);
  });
});

/**
 * The two types whose delete does not take the listed id into a path as a
 * segment that this step writes: the answer of the real library is on record.
 */
describe('the SAML providers that a tenant lists', () => {
  const entityIds = [
    'a',
    'a?b',
    'a%zz',
    ' x',
    'a/b',
    'https://sp.example.com/a?b=c',
  ];
  const tenant = useTenant(() => ({
    ...tenantData({
      circlesOfTrust: {
        alpha: [],
        '/': [{ _id: 'cot-root', status: 'active', trustedProviders: [] }],
      },
    }),
    samlProviders: entityIds.map((entityId) => ({
      location: 'hosted',
      entityId,
      config: {},
    })),
  }));
  const SAML = '/am/json/realms/root/realms/alpha/realm-config/saml2/';

  test('each is deleted by the id that the tenant minted for it, never by its entity id, so no request leaves the collection, and every one is deleted', () => {
    const result = tenant.run('config delete --all --realm-only --dynamic -y');

    expect([result.status, result.output]).toEqual([0, expect.any(String)]);
    const writes = tenant
      .requests()
      .filter(
        (request) => request.method === 'DELETE' && request.url.startsWith(SAML)
      );
    expect(writes.map((request) => request.url).sort()).toEqual(
      entityIds
        .map(
          (entityId) =>
            `${SAML}hosted/${Buffer.from(entityId).toString('base64url')}`
        )
        .sort()
    );
    // the entity id is only ever a query, and the delete path is the id that the tenant minted
    for (const write of writes) {
      expect(write.url.slice(SAML.length)).toMatch(/^hosted\/[A-Za-z0-9_-]+$/);
    }
  });
});
