import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from '@jest/globals';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const { SHIPPED_ROWS } =
  await import('../../src/ops/configDeleteBaseline/cloud.ts');
const { resetTargetOf } =
  await import('../../src/ops/ConfigDeleteResetCore.ts');
const { IDM_CORS_FILTER_DEFAULTS } =
  await import('../../src/ops/configManager/FrConfigCorsOps.ts');
const { deploymentMapReset } =
  await import('../../src/ops/ConfigDeleteReset.ts');

/**
 * The `reset` command of every settings type, run as the built CLI against a fake Cloud tenant (test/utils/FakeAm.mjs).
 * A tenant that holds the shipped defaults is left alone; a tenant that holds something else is told the key paths by
 * `-d`, which writes nothing, and is then written once, at the address of that one object, and read back.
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

const rowOf = (type) => SHIPPED_ROWS.settings.find((row) => row.type === type);
const defaultOf = (type, realm) =>
  resetTargetOf({
    current: {},
    row: rowOf(type),
    ...(realm ? { realm } : {}),
  });

/** What a tenant holds that is at every default. */
function atTheDefaults() {
  return {
    idmEntities: {
      access: defaultOf('access-config'),
      audit: defaultOf('audit'),
      authentication: defaultOf('idm-authentication'),
      'external.email': defaultOf('email-provider'),
      'selfservice.kba': defaultOf('kba'),
      'ui/configuration': defaultOf('ui-config'),
      alphaOrgPrivileges: defaultOf('org-privileges', 'alpha'),
      bravoOrgPrivileges: defaultOf('org-privileges', 'bravo'),
      'fieldPolicy/alpha_user': defaultOf('password-policy', 'alpha'),
      'fieldPolicy/bravo_user': defaultOf('password-policy', 'bravo'),
      'servletfilter/cors': {
        _id: 'servletfilter/cors',
        filterClass: 'sample.Filter',
        ...structuredClone(IDM_CORS_FILTER_DEFAULTS),
      },
    },
    authnSettings: {
      alpha: defaultOf('authn', 'alpha'),
      bravo: defaultOf('authn', 'bravo'),
    },
    cookieDomains: defaultOf('cookie-domains'),
    contentSecurityPolicy: defaultOf('csp'),
    // the stock objects that the defaults name: the sign-in journey of a realm and the admin client of the root realm
    journeys: { Login: { n1: 'ScriptedDecisionNode' } },
    agents: { '/': { OAuth2Client: [{ _id: 'idmAdminClient' }] } },
  };
}

/** A value of no default: it must never be printed. */
const SECRET_VALUE = 'zz-held-by-the-tenant';

/** A change that a customer made to each settings object, and the address that only that object has. */
const CASES = [
  {
    type: 'kba',
    command: 'idm kba reset',
    address: /\/openidm\/config\/selfservice\.kba$/,
    change: (t) =>
      (t.idmEntities['selfservice.kba'].questions[9] = { en: SECRET_VALUE }),
    path: 'questions.9',
  },
  {
    type: 'ui-config',
    command: 'idm ui-config reset',
    address: /\/openidm\/config\/ui\/configuration$/,
    change: (t) =>
      (t.idmEntities['ui/configuration'].configuration.lang = SECRET_VALUE),
    path: 'configuration.lang',
  },
  {
    type: 'password-policy',
    command: 'idm password-policy reset',
    realm: 'alpha',
    address: /\/openidm\/config\/fieldPolicy\/alpha_user$/,
    change: (t) =>
      (t.idmEntities['fieldPolicy/alpha_user'].zzAdded = SECRET_VALUE),
    path: 'zzAdded',
  },
  {
    type: 'access-config',
    command: 'idm access-config reset',
    address: /\/openidm\/config\/access$/,
    change: (t) => t.idmEntities.access.configs.push({ pattern: SECRET_VALUE }),
    path: 'configs',
  },
  {
    type: 'audit',
    command: 'idm audit reset',
    address: /\/openidm\/config\/audit$/,
    change: (t) => (t.idmEntities.audit.zzHandler = SECRET_VALUE),
    path: 'zzHandler',
  },
  {
    type: 'idm-authentication',
    command: 'idm authentication reset',
    address: /\/openidm\/config\/authentication$/,
    change: (t) =>
      t.idmEntities.authentication.rsFilter.staticUserMapping.push({
        subject: SECRET_VALUE,
      }),
    path: 'rsFilter.staticUserMapping',
  },
  {
    type: 'org-privileges',
    command: 'idm org-privilege reset',
    realm: 'bravo',
    address: /\/openidm\/config\/bravoOrgPrivileges$/,
    change: (t) =>
      (t.idmEntities.bravoOrgPrivileges.privileges[0].name = SECRET_VALUE),
    path: 'privileges.0.name',
  },
  {
    type: 'authn',
    command: 'authn reset',
    realm: 'bravo',
    address: /\/realms\/bravo\/realm-config\/authentication$/,
    change: (t) =>
      (t.authnSettings.bravo.general.externalLoginPageUrl = SECRET_VALUE),
    path: 'general.externalLoginPageUrl',
  },
  {
    type: 'email-provider',
    command: 'email provider reset',
    address: /\/openidm\/config\/external\.email$/,
    change: (t) => (t.idmEntities['external.email'].host = SECRET_VALUE),
    path: 'host',
  },
  {
    type: 'cookie-domains',
    command: 'admin cookie-domain reset',
    address: /\/environment\/cookie-domains$/,
    change: (t) => t.cookieDomains.domains.push(SECRET_VALUE),
    path: 'domains',
  },
  {
    type: 'csp',
    command: 'admin csp reset',
    address: /\/environment\/content-security-policy\/enforced$/,
    change: (t) => (t.contentSecurityPolicy.enforced.active = true),
    path: 'enforced.active',
  },
  {
    type: 'cors',
    command: 'service cors reset',
    address: /\/openidm\/config\/servletfilter\/cors$/,
    change: (t) =>
      (t.idmEntities['servletfilter/cors'].initParams.allowedOrigins =
        SECRET_VALUE),
    path: 'initParams (allowedOrigins)',
  },
];

/**
 * A fake tenant for one test and `run(words)` for the CLI against it with a service account and no terminal. `start`
 * takes what the tenant holds and what it does wrong.
 */
function useTenant() {
  const tenant = {};
  beforeEach(() => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
  });
  afterEach(() => {
    tenant.fake?.stop();
    tenant.fake = undefined;
    removeShellTestHome(tenant.home);
  });
  tenant.start = async (data) => {
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...data,
    });
  };
  tenant.run = (words, { realm, type = 'cloud' } = {}) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...words.split(' ').filter(Boolean),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        ...(realm ? [realm] : []),
        '--type',
        type,
      ],
      {
        cwd: tenant.home,
        encoding: 'utf8',
        timeout: 60000,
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
    return { status: result.status, output: result.stdout + result.stderr };
  };
  /** The requests that change the tenant, as `METHOD url` without the query. */
  tenant.writes = () =>
    readRequests(tenant.record)
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url.split('?')[0]}`);
  tenant.requests = () => readRequests(tenant.record);
  return tenant;
}

describe('every settings type with a default has a command', () => {
  test('one case for every type of the table of the reset but the ones that no default is known for', () => {
    expect(CASES.map((c) => c.type).sort()).toEqual(
      deploymentMapReset.cloud
        .filter((entry) => entry.source !== 'none')
        .map((entry) => entry.type)
        .sort()
    );
  });
});

describe('the reset of one settings type', () => {
  const tenant = useTenant();

  test.each(CASES)(
    '$command: -d says the key path and writes nothing, the run writes the one object once, a second run finds it at the default',
    async ({ command, realm, change, address, path: keyPath }) => {
      const data = atTheDefaults();
      change(data);
      await tenant.start(data);

      const plan = tenant.run(`${command} -d`, { realm });
      expect(plan.output).toContain(keyPath);
      expect(plan.output).not.toContain(SECRET_VALUE);
      expect(plan.status).toBe(0);
      expect(tenant.writes()).toEqual([]);

      const run = tenant.run(command, { realm });
      expect(run.status).toBe(0);
      expect(run.output).not.toContain(SECRET_VALUE);
      expect(tenant.writes()).toHaveLength(1);
      expect(tenant.writes()[0]).toMatch(address);
      expect(tenant.writes()[0]).toMatch(/^PUT /);

      const again = tenant.run(command, { realm });
      expect(again.output).toMatch(/already at the default/);
      expect(again.status).toBe(0);
      expect(tenant.writes()).toHaveLength(1);
    }
  );

  test.each(CASES)(
    '$command: a tenant at the default is left alone',
    async ({ command, realm }) => {
      await tenant.start(atTheDefaults());

      const result = tenant.run(command, { realm });

      expect(result.output).toMatch(/already at the default/);
      expect(result.status).toBe(0);
      expect(tenant.writes()).toEqual([]);
    }
  );

  test('the body that is written is the default, with the realm put in', async () => {
    const data = atTheDefaults();
    data.idmEntities['fieldPolicy/bravo_user'].zzAdded = SECRET_VALUE;
    await tenant.start(data);

    expect(
      tenant.run('idm password-policy reset', { realm: 'bravo' }).status
    ).toBe(0);

    const put = tenant.requests().find((request) => request.method === 'PUT');
    expect(put.url).toMatch(/\/openidm\/config\/fieldPolicy\/bravo_user$/);
    expect(JSON.parse(put.body)).toEqual(defaultOf('password-policy', 'bravo'));
    expect(put.body).not.toContain('alpha');
  });

  test('a content security policy whose second read fails is not written, also where the first one differs', async () => {
    const data = atTheDefaults();
    data.contentSecurityPolicy.enforced.active = true;
    await tenant.start({
      ...data,
      failRequests: [
        {
          method: 'GET',
          path: '/environment/content-security-policy/report-only',
        },
      ],
    });

    const result = tenant.run('admin csp reset');

    expect(result.output).toContain(
      'Settings csp: failed: the current settings cannot be read (HTTP 500)'
    );
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });

  test('only the content security policy that differs is written', async () => {
    const data = atTheDefaults();
    data.contentSecurityPolicy['report-only'].active = false;
    await tenant.start(data);

    expect(tenant.run('admin csp reset').status).toBe(0);

    expect(tenant.writes()).toHaveLength(1);
    expect(tenant.writes()[0]).toMatch(
      /\/environment\/content-security-policy\/report-only$/
    );
  });

  test('an object that the tenant does not hold is not made: exit 1, also in a plan', async () => {
    const data = atTheDefaults();
    delete data.idmEntities['selfservice.kba'];
    await tenant.start(data);

    for (const words of ['idm kba reset -d', 'idm kba reset']) {
      const result = tenant.run(words);
      expect(result.output).toContain(
        'Settings kba: not found, nothing to reset'
      );
      expect(result.status).toBe(1);
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('a read that fails writes nothing, says the status and exits 1', async () => {
    await tenant.start({
      ...atTheDefaults(),
      failRequests: [{ method: 'GET', path: '/openidm/config/audit' }],
    });

    const result = tenant.run('idm audit reset');

    expect(result.output).toContain(
      'Settings audit: failed: the current settings cannot be read (HTTP 500)'
    );
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });

  test('a write that fails says the status and exits 1', async () => {
    const data = atTheDefaults();
    data.idmEntities.audit.zzHandler = SECRET_VALUE;
    await tenant.start({
      ...data,
      failRequests: [{ method: 'PUT', path: '/openidm/config/audit' }],
    });

    const result = tenant.run('idm audit reset');

    expect(result.output).toContain(
      'Settings audit: failed: the write failed (HTTP 500)'
    );
    expect(result.output).not.toContain(SECRET_VALUE);
    expect(result.status).toBe(1);
  });

  test('a write that the tenant accepts and does not keep is a failure that names the key paths', async () => {
    const data = atTheDefaults();
    data.idmEntities.audit.zzHandler = SECRET_VALUE;
    await tenant.start({
      ...data,
      // the second read is the one after the write
      answerRequests: [
        {
          method: 'GET',
          path: '/openidm/config/audit',
          nth: 2,
          body: data.idmEntities.audit,
        },
      ],
    });

    const result = tenant.run('idm audit reset');

    expect(result.output).toContain(
      'Settings audit: failed: the write was accepted, but these settings still differ: zzHandler'
    );
    expect(result.output).not.toContain(SECRET_VALUE);
    expect(result.status).toBe(1);
  });

  test('the realm types act in the default realm where none is named', async () => {
    const data = atTheDefaults();
    data.idmEntities['fieldPolicy/alpha_user'].zzAdded = SECRET_VALUE;
    await tenant.start(data);

    expect(tenant.run('idm password-policy reset').status).toBe(0);

    expect(tenant.writes()).toHaveLength(1);
    expect(tenant.writes()[0]).toMatch(/fieldPolicy\/alpha_user$/);
  });

  test('the root realm is refused before anything is read', async () => {
    await tenant.start(atTheDefaults());

    const result = tenant.run('authn reset', { realm: '/' });

    expect(result.output).toContain('The root realm has no authn settings');
    expect(result.status).toBe(1);
    expect(
      tenant
        .requests()
        .filter((request) =>
          request.url.includes('realm-config/authentication')
        )
    ).toEqual([]);
  });

  test.each(['forgeops', 'classic'])(
    'a %s deployment is refused, and nothing is sent that changes it',
    async (type) => {
      await tenant.start(atTheDefaults());

      const result = tenant.run('idm kba reset', { type });

      expect(result.status).toBe(1);
      expect(tenant.writes()).toEqual([]);
    }
  );
});

describe('a default that names a stock object is written only when the object is there', () => {
  const tenant = useTenant();
  /** The settings that a reset would write, with their reference to the stock object. */
  const changed = () => {
    const data = atTheDefaults();
    data.authnSettings.alpha.core = {
      adminAuthModule: 'CustomLogin',
      orgConfig: 'CustomLogin',
    };
    data.idmEntities['ui/configuration'].configuration.lang = SECRET_VALUE;
    return data;
  };
  const clientRead = '/realms/root/realm-config/agents/OAuth2Client/idmAdminClient';

  test.each([
    ['authn reset -d', ' would be'],
    ['authn reset', ' was'],
  ])(
    '%s: a realm without the sign-in journey Login is refused, naming it, and nothing is written',
    async (words, verb) => {
      await tenant.start({ ...changed(), journeys: { Other: { n1: 'x' } } });

      const result = tenant.run(words, { realm: 'alpha' });

      expect(result.output).toContain(
        `Settings authn (realm alpha): refused, nothing${verb} written: its default names the sign-in journey Login, which does not exist`
      );
      expect(result.status).toBe(1);
      expect(tenant.writes()).toEqual([]);
    }
  );

  test.each([
    ['authn reset -d', ' would be'],
    ['authn reset', ' was'],
  ])(
    '%s: a disabled sign-in journey is refused, saying that it is disabled, and nothing is written',
    async (words, verb) => {
      await tenant.start({
        ...changed(),
        journeyStore: {
          alpha: {
            trees: [{ _id: 'Login', enabled: false, nodes: {} }],
            nodes: [],
          },
        },
      });

      const result = tenant.run(words, { realm: 'alpha' });

      expect(result.output).toContain(
        `Settings authn (realm alpha): refused, nothing${verb} written: its default names the sign-in journey Login, which is disabled`
      );
      expect(result.status).toBe(1);
      expect(tenant.writes()).toEqual([]);
    }
  );

  test('the journey is read in the realm that is reset, and the reset writes when it is there', async () => {
    const data = changed();
    data.authnSettings.bravo.core = data.authnSettings.alpha.core;
    await tenant.start(data);

    expect(tenant.run('authn reset', { realm: 'bravo' }).status).toBe(0);

    expect(
      tenant
        .requests()
        .filter((request) => request.url.includes('authenticationtrees/trees'))
        .map((request) => `${request.method} ${request.url.split('?')[0]}`)
    ).toEqual([
      expect.stringMatching(
        /^GET .*\/realms\/root\/realms\/bravo\/.*\/trees\/Login$/
      ),
    ]);
    expect(tenant.writes()).toHaveLength(1);
  });

  test('the UI configuration is refused when the admin client of the root realm does not exist', async () => {
    await tenant.start({ ...changed(), agents: { '/': { OAuth2Client: [] } } });

    const result = tenant.run('idm ui-config reset');

    expect(result.output).toContain(
      'Settings ui-config: refused, nothing was written: its default names the OAuth2 client idmAdminClient of the root realm, which does not exist'
    );
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });

  test('a root realm that this login cannot read is asked about through the sign-in, without a login', async () => {
    await tenant.start({
      ...changed(),
      recordHeaders: ['authorization'],
      answerRequests: [
        {
          method: 'GET',
          path: clientRead,
          status: 403,
          body: { code: 403, message: 'not available' },
        },
        {
          method: 'POST',
          path: '/oauth2/authorize',
          status: 302,
          text: '',
          headers: { location: 'https://tenant.example.com/am/UI/Login' },
        },
      ],
    });

    const result = tenant.run('idm ui-config reset');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toHaveLength(1);
    const probes = tenant
      .requests()
      .filter((request) => request.url.includes('/oauth2/authorize'));
    expect(probes.map((request) => request.method)).toEqual(['POST', 'POST']);
    expect(probes.map((request) => request.body).join()).toContain(
      'client_id=idmAdminClient'
    );
    // the probe is anonymous: no token goes with it, while the reads of the run carry one
    expect(probes.map((request) => request.headers.authorization)).toEqual([
      undefined,
      undefined,
    ]);
    expect(
      tenant
        .requests()
        .find((request) => request.url.includes('/openidm/config/'))
        .headers.authorization
    ).toMatch(/^Bearer /);
  });

  test('a root realm that cannot be read and a sign-in that does not answer for the client refuse the type, with the status', async () => {
    await tenant.start({
      ...changed(),
      answerRequests: [
        {
          method: 'GET',
          path: clientRead,
          status: 403,
          body: { code: 403, message: 'not available' },
        },
      ],
    });

    const result = tenant.run('idm ui-config reset');

    expect(result.output).toContain(
      'its default names the OAuth2 client idmAdminClient of the root realm, and whether it exists cannot be verified (HTTP 403)'
    );
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });
});
