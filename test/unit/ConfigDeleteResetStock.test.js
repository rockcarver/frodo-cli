import { jest } from '@jest/globals';

/**
 * A default that names a stock object is written only when that object is verified to exist
 * (src/ops/ConfigDeleteResetStock.ts, asked by the writers): the sign-in journey of the authentication settings of a
 * realm and the admin client of the UI configuration. The tenant is a stub of the library, so nothing here can reach one.
 * The rows are the ones that ship.
 */
const tenant = {
  realm: 'alpha',
  journeys: new Set(),
  /** The journeys that are disabled, as `<realm>:<id>`. */
  disabled: new Set(),
  clients: new Set(),
  /** Errors by what is read, thrown instead of an answer: `journey:<realm>:<id>` or `client:<realm>:<id>`. */
  errors: {},
  /** What the sign-in answers without a login: true for a redirect to the sign-in page. */
  adminRedirects: false,
  probeFails: false,
  instances: [],
  anonymous: [],
  reads: [],
  settings: {},
  entities: {},
  writes: [],
};

const notFound = () => Object.assign(new Error('not found'), { httpStatus: 404 });
const forbidden = () => Object.assign(new Error('forbidden'), { httpStatus: 403 });

const read = (kind, id, set, value) => {
  const key = `${kind}:${tenant.realm}:${id}`;
  tenant.reads.push(key);
  if (tenant.errors[key]) throw tenant.errors[key];
  if (!set.has(`${tenant.realm}:${id}`)) throw notFound();
  return value;
};

/** The library that the probe is made with: a state of its own, which the test reads. */
const anonymous = () => {
  const settings = {};
  tenant.anonymous.push(settings);
  return {
    state: {
      setAllowInsecureConnection: (value) => (settings.insecure = value),
      setAuthenticationHeaderOverrides: (value) => (settings.headers = value),
      setDebug: (value) => (settings.debug = value),
      setCurlirize: (value) => (settings.curlirize = value),
    },
    login: {
      probeDeploymentType: async (host) => {
        tenant.reads.push(`probe:${host}`);
        if (tenant.probeFails) throw new Error('no answer');
        return {
          responses: {
            idmAdminClient: {
              status: tenant.adminRedirects ? 302 : 400,
              redirected: tenant.adminRedirects,
            },
            idmAdminUi: { status: 400, redirected: false },
          },
        };
      },
    },
  };
};

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: {
    getRealm: () => tenant.realm,
    setRealm: (realm) => {
      tenant.realm = realm;
    },
    getHost: () => 'https://tenant.example.com/am',
    getEnvs: () => ({}),
    getAllowInsecureConnection: () => true,
    getAuthenticationHeaderOverrides: () => ({ 'x-gateway': 'g' }),
    getDebug: () => false,
    getCurlirize: () => false,
  },
  frodo: {
    createInstance: (config) => {
      tenant.instances.push(config);
      return anonymous();
    },
    authn: {
      journey: {
        readJourney: async (id) =>
          read('journey', id, tenant.journeys, {
            _id: id,
            ...(tenant.disabled.has(`${tenant.realm}:${id}`)
              ? { enabled: false }
              : {}),
          }),
      },
      settings: {
        readAuthenticationSettings: async () => tenant.settings[tenant.realm],
        updateAuthenticationSettings: async (value) => {
          tenant.writes.push(`authentication:${tenant.realm}`);
          tenant.settings[tenant.realm] = value;
          return value;
        },
      },
    },
    oauth2oidc: {
      client: {
        readOAuth2Client: async (id) =>
          read('client', id, tenant.clients, { _id: id }),
      },
    },
    idm: {
      config: {
        readConfigEntity: async (id) => tenant.entities[id],
        updateConfigEntity: async (id, value) => {
          tenant.writes.push(id);
          tenant.entities[id] = value;
          return value;
        },
      },
    },
    cloud: { env: {} },
  },
}));

const { SHIPPED_ROWS } =
  await import('../../src/ops/configDeleteBaseline/cloud.ts');
const { resetTargetOf } =
  await import('../../src/ops/ConfigDeleteResetCore.ts');
const { RESET_RUNS } = await import('../../src/ops/ConfigDeleteResetRuns.ts');
const { deploymentMapReset } =
  await import('../../src/ops/ConfigDeleteReset.ts');
const { STOCK_REFERENCES, stockProblemsOf } =
  await import('../../src/ops/ConfigDeleteResetStock.ts');

const rowOf = (type) => SHIPPED_ROWS.settings.find((row) => row.type === type);
const entryOf = (type) =>
  deploymentMapReset.cloud.find((entry) => entry.type === type);

/** Runs the writer of a type over the shipped row, as the phase and the reset command do. */
const reset = (type, { dryRun = false, realm } = {}) =>
  RESET_RUNS[type]({
    step: entryOf(type),
    ...(realm ? { realm } : {}),
    row: rowOf(type),
    dryRun,
  });

const authnDefault = (realm = 'alpha') =>
  resetTargetOf({ current: {}, row: rowOf('authn'), realm });
const uiDefault = () =>
  resetTargetOf({ current: {}, row: rowOf('ui-config') });

beforeEach(() => {
  tenant.realm = 'alpha';
  tenant.journeys = new Set(['alpha:Login', 'bravo:Login']);
  tenant.disabled = new Set();
  tenant.clients = new Set(['/:idmAdminClient']);
  tenant.errors = {};
  tenant.adminRedirects = false;
  tenant.probeFails = false;
  tenant.instances = [];
  tenant.anonymous = [];
  tenant.reads = [];
  tenant.writes = [];
  tenant.settings = {
    alpha: {
      ...authnDefault(),
      core: { adminAuthModule: 'Other', orgConfig: 'Other' },
    },
    bravo: {
      ...authnDefault('bravo'),
      core: { adminAuthModule: 'Other', orgConfig: 'Other' },
    },
  };
  const ui = uiDefault();
  ui.configuration.lang = 'fr';
  tenant.entities = { 'ui/configuration': ui };
});

describe('the places of the shipped defaults that name a stock object', () => {
  test('are the sign-in journey of the authentication settings and the admin client of the UI configuration', () => {
    const named = (type, target) =>
      STOCK_REFERENCES[type].map(({ kind, path }) => [
        kind,
        path.reduce((node, key) => node[key], target),
      ]);
    expect(named('authn', authnDefault())).toEqual([
      ['journey', 'Login'],
      ['journey', 'Login'],
    ]);
    expect(named('ui-config', uiDefault())).toEqual([
      ['oauth2-client', 'idmAdminClient'],
    ]);
    expect(Object.keys(STOCK_REFERENCES)).toEqual(['authn', 'ui-config']);
  });

  test('no other shipped default has a text that is the name of the journey or of the admin client', () => {
    const others = SHIPPED_ROWS.settings.filter(
      (row) => !['authn', 'ui-config'].includes(row.type)
    );
    expect(JSON.stringify(others)).not.toMatch(/"(Login|idmAdminClient)"/);
  });
});

describe('the authentication settings of a realm', () => {
  test('are written when the journey that the default names exists, which is read once', async () => {
    const result = await reset('authn', { realm: 'alpha' });
    expect(result.outcome).toBe('reset');
    expect(tenant.reads).toEqual(['journey:alpha:Login']);
    expect(tenant.writes).toEqual(['authentication:alpha']);
    expect(tenant.realm).toBe('alpha');
  });

  test.each([false, true])(
    'are refused and nothing is written when the realm has no such journey (dry run: %s)',
    async (dryRun) => {
      tenant.journeys = new Set(['bravo:Login']);
      const result = await reset('authn', { realm: 'alpha', dryRun });
      expect(result).toEqual({
        outcome: 'refused',
        message:
          'its default names the sign-in journey Login, which does not exist',
        unread: false,
      });
      expect(tenant.writes).toEqual([]);
    }
  );

  test.each([false, true])(
    'are refused and nothing is written when the journey is disabled (dry run: %s)',
    async (dryRun) => {
      tenant.disabled = new Set(['alpha:Login']);
      expect(await reset('authn', { realm: 'alpha', dryRun })).toEqual({
        outcome: 'refused',
        message: 'its default names the sign-in journey Login, which is disabled',
        unread: false,
      });
      expect(tenant.writes).toEqual([]);
    }
  );

  test('are written where the journey is disabled in another realm only', async () => {
    tenant.disabled = new Set(['bravo:Login']);
    expect((await reset('authn', { realm: 'alpha' })).outcome).toBe('reset');
  });

  test('are read in the realm of the item, and the active realm is put back', async () => {
    tenant.realm = 'alpha';
    await reset('authn', { realm: 'bravo' });
    expect(tenant.reads).toEqual(['journey:bravo:Login']);
    expect(tenant.realm).toBe('alpha');
  });

  test('are refused when it cannot be told whether the journey exists, with the status of the read', async () => {
    tenant.errors['journey:alpha:Login'] = forbidden();
    const result = await reset('authn', { realm: 'alpha' });
    expect(result).toEqual({
      outcome: 'refused',
      message:
        'its default names the sign-in journey Login, and whether it exists cannot be verified (HTTP 403)',
      unread: true,
    });
    expect(tenant.writes).toEqual([]);
  });

  test('read no journey when nothing would be written', async () => {
    tenant.journeys = new Set();
    tenant.settings.alpha = authnDefault();
    expect(await reset('authn', { realm: 'alpha' })).toEqual({
      outcome: 'already',
    });
    expect(tenant.reads).toEqual([]);
  });

  test('check every journey that the default names, and say each one that is missing', async () => {
    const problems = await stockProblemsOf(
      'authn',
      { core: { adminAuthModule: 'AdminTree', orgConfig: 'OrgTree' } },
      'alpha'
    );
    expect(problems.map(({ what, unread }) => [what, unread])).toEqual([
      ['the sign-in journey AdminTree', false],
      ['the sign-in journey OrgTree', false],
    ]);
  });

  test('do not send a journey name that is not a plain name', async () => {
    const problems = await stockProblemsOf(
      'authn',
      { core: { orgConfig: 'a/../b' } },
      'alpha'
    );
    expect(problems).toHaveLength(1);
    expect(problems[0].unread).toBe(true);
    expect(tenant.reads).toEqual([]);
  });

  test('name no object when the default holds no text at the place', async () => {
    for (const core of [undefined, {}, { orgConfig: '' }, { orgConfig: 7 }]) {
      expect(await stockProblemsOf('authn', { core }, 'alpha')).toEqual([]);
    }
    expect(tenant.reads).toEqual([]);
  });
});

describe('the UI configuration', () => {
  test('is written when the admin client of the root realm can be read, without a sign-in probe', async () => {
    const result = await reset('ui-config');
    expect(result.outcome).toBe('reset');
    expect(tenant.reads).toEqual(['client:/:idmAdminClient']);
    expect(tenant.writes).toEqual(['ui/configuration']);
    expect(tenant.realm).toBe('alpha');
  });

  test.each([
    ['is not found', notFound],
    ['is refused to this login', forbidden],
  ])(
    'is written when the root realm read %s and the sign-in answers for the client',
    async (_what, error) => {
      tenant.errors['client:/:idmAdminClient'] = error();
      tenant.adminRedirects = true;
      const result = await reset('ui-config');
      expect(result.outcome).toBe('reset');
      expect(tenant.reads).toEqual([
        'client:/:idmAdminClient',
        'probe:https://tenant.example.com/am',
      ]);
      expect(tenant.writes).toEqual(['ui/configuration']);
      // asked by a library of its own for the host, with the settings of the connection and no login
      expect(tenant.instances).toEqual([
        { host: 'https://tenant.example.com/am', env: {} },
      ]);
      expect(tenant.anonymous).toEqual([
        {
          insecure: true,
          headers: { 'x-gateway': 'g' },
          debug: false,
          curlirize: false,
        },
      ]);
    }
  );

  test.each([false, true])(
    'is refused when the client is not found and the sign-in does not answer for it (dry run: %s)',
    async (dryRun) => {
      tenant.clients = new Set();
      expect(await reset('ui-config', { dryRun })).toEqual({
        outcome: 'refused',
        message:
          'its default names the OAuth2 client idmAdminClient of the root realm, which does not exist',
        unread: false,
      });
      expect(tenant.writes).toEqual([]);
    }
  );

  test('is refused as unverified when the root realm cannot be read and the sign-in does not answer', async () => {
    tenant.errors['client:/:idmAdminClient'] = forbidden();
    tenant.probeFails = true;
    expect(await reset('ui-config')).toEqual({
      outcome: 'refused',
      message:
        'its default names the OAuth2 client idmAdminClient of the root realm, and whether it exists cannot be verified (HTTP 403)',
      unread: true,
    });
    expect(tenant.writes).toEqual([]);
  });

  test('asks the sign-in only about the admin client that the cloud ships', async () => {
    tenant.adminRedirects = true;
    const problems = await stockProblemsOf('ui-config', {
      configuration: { platformSettings: { adminOauthClient: 'ourClient' } },
    });
    expect(problems.map((problem) => problem.what)).toEqual([
      'the OAuth2 client ourClient of the root realm',
    ]);
    expect(tenant.reads).toEqual(['client:/:ourClient']);
  });
});

describe('a settings type that names no stock object', () => {
  test('reads nothing before its write', async () => {
    for (const entry of deploymentMapReset.cloud) {
      if (Object.hasOwn(STOCK_REFERENCES, entry.type)) continue;
      expect(await stockProblemsOf(entry.type, { core: {} }, 'alpha')).toEqual(
        []
      );
    }
    expect(tenant.reads).toEqual([]);
  });

  test.each(['__proto__', 'constructor', 'toString'])(
    'is not found under the name %s',
    async (type) => {
      expect(await stockProblemsOf(type, {}, 'alpha')).toEqual([]);
    }
  );
});
