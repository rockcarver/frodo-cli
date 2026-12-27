import { jest } from '@jest/globals';

import { configOfStub } from '../utils/SupportedConfigTypes.js';

/**
 * The look-up of what uses the ESVs (src/ops/ConfigDeleteEsvScan.ts): every
 * sort of configuration of the library is a place that is read, a place that
 * cannot be read is reported, and a place that the tenant does not offer holds
 * nothing. The library is replaced by one that answers what a test gives it.
 */

/** What each read of the fake library answers, by the path of the facade. */
let answers = {};
/** The errors that each read throws, by the path of the facade. */
let failures = {};
let calls = [];
let realm = 'alpha';
/** What the library calls to log in with another credential of the connection. */
let escalation;

const readOf = (path, empty) =>
  jest.fn(async (...args) => {
    calls.push(`${path}@${realm}`);
    if (failures[path]) throw failures[path](...args);
    const answer = answers[path];
    return typeof answer === 'function'
      ? answer(...args)
      : (answer ?? (typeof empty === 'function' ? empty() : empty));
  });

const list = (path) => readOf(path, []);

const frodo = {
  config: configOfStub,
  realm: {
    readRealms: readOf('realm.readRealms', () => [
      { name: '/' },
      { name: 'alpha' },
      { name: 'bravo' },
    ]),
  },
  authz: {
    policy: { readPolicies: list('policies') },
    policySet: { readPolicySets: list('policySets') },
    resourceType: { readResourceTypes: list('resourceTypes') },
  },
  script: { readScripts: list('scripts') },
  authn: {
    journey: { readJourneys: list('journeys') },
    node: { readNodes: list('nodes'), readCustomNodes: list('customNodes') },
    settings: {
      readAuthenticationSettings: readOf('authnSettings', () => ({})),
    },
  },
  oauth2oidc: {
    client: { readOAuth2Clients: list('oauthClients') },
    issuer: { readOAuth2TrustedJwtIssuers: list('issuers') },
    cimd: { readCIMDProfiles: list('cimd') },
    external: { readSocialIdentityProviders: list('idps') },
  },
  agent: {
    readAgents: list('agents'),
    readAIAgents: list('aiAgents'),
    readAgentGroups: list('agentGroups'),
  },
  saml2: {
    entityProvider: {
      readSaml2ProviderStubs: list('samlStubs'),
      readSaml2Provider: readOf('samlProvider', () => ({})),
    },
    circlesOfTrust: { readCirclesOfTrust: list('circles') },
  },
  service: {
    getFullServices: readOf('services', () => []),
    exportService: readOf('cors', () => ({ service: {} })),
  },
  app: {
    readApplications: list('applications'),
    getApplicationOwnership: (applications) => ({
      entries: applications.flatMap((application) => application.owns ?? []),
    }),
  },
  secretStore: {
    readSecretStores: list('secretStores'),
    readSecretStoreMappings: list('mappings'),
    canSecretStoreHaveMappings: () => true,
  },
  am: {
    config: {
      exportAmConfigEntities: readOf('amConfig', () => ({
        global: {},
        realm: {},
      })),
    },
  },
  idm: {
    config: {
      readConfigEntities: list('idm'),
      isBuiltInConfigEntity: (entity) => entity.builtIn === true,
    },
  },
  cloud: {
    telemetry: { readTelemetry: readOf('telemetry', () => ({})) },
    adminFed: { readAdminFederationProviders: list('adminFed') },
    iga: {
      workflow: { readWorkflows: list('workflows') },
      requestType: { readRequestTypes: list('requestTypes') },
      requestForm: { readRequestForms: list('requestForms') },
      event: { readEvents: list('events') },
      scope: { readScopes: list('scopes') },
      certificationTemplate: {
        readCertificationTemplates: list('certificationTemplates'),
      },
      glossary: { readGlossarySchemas: list('glossary') },
    },
    variable: { readVariables: list('variables') },
    secret: { readSecrets: list('secrets') },
  },
};

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo,
  state: {
    getRealm: () => realm,
    setRealm: (name) => {
      realm = name;
    },
    getPrivilegeEscalationHandler: () => escalation,
    setPrivilegeEscalationHandler: (handler) => {
      escalation = handler;
    },
  },
}));

const {
  ADMIN_FEDERATION_NOTE,
  esvNotesBeforeDelete,
  nothingThere,
  notPermitted,
  readEsvPlaces,
  scanEsvUses,
} = await import('../../src/ops/ConfigDeleteEsvScan.ts');

const base64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const variable = (id, value = 'plain') => ({
  _id: id,
  valueBase64: base64(value),
});

const self = [{ category: 'service account', id: 'sa-1' }];
const scan = (more = {}) =>
  scanEsvUses({ self, iga: true, secrets: false, ...more });

const httpError = (status, message = 'x') =>
  Object.assign(new Error(message), {
    name: 'FrodoError',
    httpStatus: status,
    httpMessage: message,
    originalErrors: [
      Object.assign(new Error(message), {
        response: { status, data: { message } },
      }),
    ],
  });
const NOT_AVAILABLE =
  'This operation is not available in PingOne Advanced Identity Cloud.';

beforeEach(() => {
  answers = { variables: [variable('esv-x')] };
  failures = {};
  calls = [];
  realm = 'alpha';
  escalation = undefined;
});

/**
 * Every configuration type of the library: where a test puts a reference to
 * `esv-x` that must keep it, or why the type holds no ESV.
 */
const IDM = (id) => ({ idm: [{ _id: id, value: '&{esv.x}' }] });
const ALPHA = (path, item) => ({
  [path]: () => (realm === 'alpha' ? [item] : []),
});
const PLACES = {
  'access-config': IDM('access'),
  audit: IDM('audit'),
  authn: { authnSettings: { setting: '&{esv.x}' } },
  'authz-policies': ALPHA('policies', { _id: 'p', description: 'esv.x' }),
  'custom-nodes': { customNodes: [{ _id: 'c', script: "get('esv.x')" }] },
  'email-provider': IDM('external.email'),
  'email-templates': IDM('emailTemplate/welcome'),
  endpoints: IDM('endpoint/zion'),
  'idm-authentication': IDM('authentication'),
  journeys: ALPHA('nodes', { _id: 'n', url: '&{esv.x}' }),
  kba: IDM('selfservice.kba'),
  locales: IDM('uilocale/en'),
  'managed-objects': IDM('managed'),
  'org-privileges': IDM('alphaOrgPrivileges'),
  'password-policy': IDM('fieldPolicy/alpha_user'),
  'remote-proxies': IDM('external.idm/trinity'),
  'connector-servers': IDM('provisioner.openicf.connectorinfoprovider'),
  schedules: IDM('schedule/matrix'),
  scripts: ALPHA('scripts', {
    _id: 's',
    name: 'S',
    script: base64("systemEnv.getProperty('esv.x')"),
  }),
  'secret-mappings': {
    secretStores: () =>
      realm === 'alpha' ? [{ _id: 'ESV', _type: { _id: 'gsm' } }] : [],
    mappings: [{ _id: 'm', secretId: 'am.a', aliases: ['esv-x'] }],
  },
  services: ALPHA('services', {
    _type: { _id: 'email' },
    password: '&{esv.x}',
  }),
  'terms-and-conditions': IDM('selfservice.terms'),
  themes: IDM('ui/themerealm'),
  'ui-config': IDM('ui/configuration'),
  'oauth-cimd-profiles': ALPHA('cimd', { _id: 'c', a: '&{esv.x}' }),
  'oauth-issuers': ALPHA('issuers', { _id: 'i', a: '&{esv.x}' }),
  'oauth-software-publishers': ALPHA('agents', {
    _id: 'p',
    _type: { _id: 'SoftwarePublisher' },
    a: '&{esv.x}',
  }),
  'connector-definitions': IDM('provisioner.openicf/ldap'),
  agents: ALPHA('agents', { _id: 'a', a: '&{esv.x}' }),
  'connector-mappings': IDM('sync'),
  'saml-providers': {
    samlStubs: () => (realm === 'alpha' ? [{ entityId: 'urn:sp' }] : []),
    samlProvider: { url: '&{esv.x}' },
  },
  'saml-circles-of-trust': ALPHA('circles', {
    _id: 'cot',
    description: 'esv.x',
  }),
  applications: ALPHA('applications', { _id: 'a', description: 'esv.x' }),
  aiagents: ALPHA('aiAgents', { _id: 'ai', a: '&{esv.x}' }),
  telemetry: {
    telemetry: { splunk: [{ id: 's', headers: ['esv-x'] }] },
  },
  'iga-workflows': {
    workflows: [{ id: 'w', mutable: true, script: "get('esv.x')" }],
  },
  cors: IDM('servletfilter/cors'),
};

const NO_ESV = {
  'cookie-domains': 'an environment API: what it holds is used as it is',
  csp: 'an environment API: what it holds is used as it is',
  'internal-roles': 'data of IDM, not configuration',
  'service-objects': 'data of IDM, not configuration',
  secrets: 'the ESVs themselves',
  variables: 'the ESVs themselves, whose values are read for what they name',
};

describe('every configuration type of the library is looked at', () => {
  test('each type is a place that is read, or is named with why it holds no ESV', () => {
    const types = frodo.config
      .getSupportedConfigTypes()
      .map((type) => type.key)
      .sort();

    expect([...Object.keys(PLACES), ...Object.keys(NO_ESV)].sort()).toEqual(
      types
    );
  });

  test.each(Object.entries(PLACES))(
    'an ESV that %s uses is kept',
    async (_type, place) => {
      answers = { ...answers, ...place };

      const report = await scan();

      expect([...report.keeps.keys()]).toEqual(['esv-x']);
      expect(report.keeps.get('esv-x').doubt).toBe(false);
      expect(report.unread).toEqual([]);
    }
  );

  test.each([
    ['nodes of journeys', ALPHA('journeys', { _id: 'J', a: '&{esv.x}' })],
    [
      'OAuth2 clients',
      ALPHA('oauthClients', { _id: 'rp', uris: ['&{esv.x}'] }),
    ],
    ['agent groups', ALPHA('agentGroups', { _id: 'g', a: '&{esv.x}' })],
    ['social identity providers', ALPHA('idps', { _id: 'g', a: '&{esv.x}' })],
    ['policy sets', ALPHA('policySets', { name: 's', a: '&{esv.x}' })],
    [
      'resource types',
      ALPHA('resourceTypes', { uuid: 'r', name: 'r', a: '&{esv.x}' }),
    ],
    [
      'secret stores',
      ALPHA('secretStores', { _id: 'f', path: '&{esv.x}', _type: {} }),
    ],
    [
      'other Access Management configuration (webhooks)',
      {
        amConfig: {
          global: {},
          realm: { alpha: { webhookService: { url: '&{esv.x}' } } },
        },
      },
    ],
    [
      'the CORS service',
      {
        cors: {
          service: {
            CorsService: {
              nextDescendents: [{ _id: 'c', origins: ['&{esv.x}'] }],
            },
          },
        },
      },
    ],
    ['the admin federation providers', { adminFed: [{ a: '&{esv.x}' }] }],
    ['the request types of governance', { requestTypes: [{ a: 'esv.x' }] }],
    ['the request forms of governance', { requestForms: [{ a: 'esv.x' }] }],
    ['the events of governance', { events: [{ a: 'esv.x' }] }],
    ['the scopes of governance', { scopes: [{ a: 'esv.x' }] }],
    [
      'the certification templates of governance',
      { certificationTemplates: [{ a: 'esv.x' }] },
    ],
    ['the glossary of governance', { glossary: [{ a: 'esv.x' }] }],
  ])('an ESV that %s uses is kept', async (_what, place) => {
    answers = { ...answers, ...place };

    expect([...(await scan()).keeps.keys()]).toEqual(['esv-x']);
  });
});

describe('what is read', () => {
  test('nothing is read for a tenant with no variable to delete, and the secrets only when they are deleted', async () => {
    answers = {};

    await scan();

    expect(calls).toEqual(['variables@alpha']);
  });

  test('the secrets are listed only for a run that deletes them', async () => {
    await scan();
    expect(calls.some((call) => call.startsWith('secrets@'))).toBe(false);

    answers.secrets = [{ _id: 'esv-s' }];
    answers.idm = [{ _id: 'secrets', a: 'esv-s' }];
    const report = await scan({ secrets: true });

    expect([...report.checked].sort()).toEqual(['esv-s', 'esv-x']);
    expect([...report.keeps.keys()]).toEqual(['esv-s']);
  });

  test('every realm is read, the root realm for its authorization objects only, and the active realm is put back', async () => {
    // not the realm that is read last
    realm = 'alpha';

    await scan();

    for (const name of ['alpha', 'bravo']) {
      expect(calls).toContain(`scripts@${name}`);
      expect(calls).toContain(`services@${name}`);
    }
    expect(calls).toContain('policies@/');
    expect(calls).not.toContain('scripts@/');
    expect(realm).toBe('alpha');
  });

  test('no governance object is read on a tenant without Identity Governance', async () => {
    await scan({ iga: false });

    expect(calls.some((call) => call.startsWith('workflows@'))).toBe(false);
  });

  test('a plan counts only what the run leaves, and a run counts all that it reads', async () => {
    answers.scripts = () =>
      realm === 'alpha' ? [{ _id: 's', name: 'S', a: '&{esv.x}' }] : [];
    const standing = {
      emptied: new Set(['alpha/scripts']),
      stays: new Set(),
      reset: new Set(),
    };

    expect([...(await scan({ standing })).keeps.keys()]).toEqual([]);
    expect([...(await scan()).keeps.keys()]).toEqual(['esv-x']);
  });

  test('what the delete never removes is counted in a plan that empties every step', async () => {
    const emptied = new Set(
      [
        'apps',
        'authz-policies',
        'oauth-clients',
        'agents',
        'oauth-software-publishers',
        'scripts',
        'services',
        'journeys',
      ].map((step) => `alpha/${step}`)
    );
    for (const step of ['schedules', 'endpoints', 'email-templates']) {
      emptied.add(`/${step}`);
    }
    const one = (id, more = {}) => ({ _id: id, a: `esv-${id}`, ...more });
    answers = {
      variables: [
        'default-script',
        'store-service',
        'own-client',
        'own-agent',
        'builtin-schedule',
        'agent-group',
        'deleted',
      ].map((id) => variable(`esv-${id}`)),
      scripts: () =>
        realm === 'alpha'
          ? [
              { _id: 'd', name: 'D', default: true, a: 'esv-default-script' },
              { _id: 'm', name: 'M', a: 'esv-deleted' },
            ]
          : [],
      services: () =>
        realm === 'alpha'
          ? [{ _type: { _id: 'DataStoreService' }, a: 'esv-store-service' }]
          : [],
      oauthClients: () =>
        realm === 'alpha' ? [{ _id: 'sa-1', a: 'esv-own-client' }] : [],
      aiAgents: () =>
        realm === 'alpha' ? [{ _id: 'sa-1', a: 'esv-own-agent' }] : [],
      agentGroups: () =>
        realm === 'alpha' ? [one('agent-group')] : [],
      idm: [
        { _id: 'schedule/b', builtIn: true, a: 'esv-builtin-schedule' },
        { _id: 'schedule/m', a: 'esv-deleted' },
      ],
    };

    const report = await scan({
      standing: { emptied, stays: new Set(), reset: new Set() },
    });

    expect([...report.keeps.keys()].sort()).toEqual([
      'esv-agent-group',
      'esv-builtin-schedule',
      'esv-default-script',
      'esv-own-agent',
      'esv-own-client',
      'esv-store-service',
    ]);
  });

  test('a connector that an application owns goes with the applications of its realm', async () => {
    answers.applications = () =>
      realm === 'alpha'
        ? [{ _id: 'a', owns: [{ kind: 'connector', id: 'ldap' }] }]
        : [];
    answers.idm = [{ _id: 'provisioner.openicf/ldap', a: '&{esv.x}' }];
    const standing = {
      emptied: new Set(['alpha/apps']),
      stays: new Set(),
      reset: new Set(),
    };

    expect([...(await scan({ standing })).keeps.keys()]).toEqual([]);
  });

  test('a node of a journey that is kept stays, also inside a page node', async () => {
    answers.journeys = () =>
      realm === 'alpha' ? [{ _id: 'Kept', nodes: { page: {} } }] : [];
    answers.nodes = () =>
      realm === 'alpha'
        ? [
            { _id: 'page', nodes: [{ _id: 'inner' }] },
            { _id: 'inner', url: '&{esv.x}' },
          ]
        : [];
    const emptied = new Set(['alpha/journeys']);
    const none = { emptied, stays: new Set(), reset: new Set() };
    const stays = { ...none, stays: new Set(['alpha/journeys:Kept']) };

    expect((await scan({ standing: none })).keeps.size).toBe(0);
    expect((await scan({ standing: stays })).keeps.size).toBe(1);
  });
});

describe('a place that cannot be read', () => {
  test.each([
    ['the scripts', 'scripts', "the scripts in realm 'alpha'"],
    ['the IDM configuration', 'idm', 'the IDM configuration'],
    ['the nodes', 'nodes', "the journey nodes in realm 'alpha'"],
    ['the list of the realms', 'realm.readRealms', 'the list of the realms'],
    ['the CORS service', 'cors', 'the CORS service'],
    ['the log exporters', 'telemetry', 'the log exporters'],
    [
      'the Access Management configuration',
      'amConfig',
      'the Access Management configuration',
    ],
  ])('%s: every variable is kept on doubt', async (_what, path, label) => {
    failures[path] = () => httpError(500, 'broken');

    const report = await scan();

    expect(report.unread[0].label).toBe(label);
    expect(report.unread[0].why).toContain('broken');
    expect(report.keeps.get('esv-x').doubt).toBe(true);
  });

  test('a secret store mapping that cannot be read keeps the secrets, not the variables', async () => {
    answers.secretStores = [{ _id: 'ESV', _type: { _id: 'gsm' } }];
    answers.secrets = [{ _id: 'esv-s' }];
    failures.mappings = () => httpError(500);

    const report = await scan({ secrets: true });

    expect([...report.keeps.keys()]).toEqual(['esv-s']);
  });

  test('a service that cannot be read, and a configuration of Access Management that cannot, are reported', async () => {
    answers.services = (_global, callback) => {
      if (realm === 'alpha') callback(httpError(500, 'no service'));
      return [];
    };
    answers.amConfig = (_a, _b, _c, callback) => {
      callback(httpError(500, 'no webhooks'));
      return { global: {}, realm: {} };
    };

    const report = await scan();

    expect(report.unread.map((place) => place.label)).toEqual([
      "one of the services in realm 'alpha'",
      'one of the Access Management configurations',
    ]);
    expect(report.keeps.get('esv-x').doubt).toBe(true);
  });

  test.each([
    ['is not found', () => httpError(404)],
    [
      'is not offered by Identity Cloud',
      () => httpError(403, NOT_AVAILABLE),
    ],
    [
      'carries the code of an operation that is not available',
      () =>
        Object.assign(new Error('x'), {
          code: 'OPERATION_NOT_AVAILABLE',
        }),
    ],
  ])('a read that %s has nothing there', async (_what, error) => {
    failures.scripts = error;

    const report = await scan();

    expect(report.unread).toEqual([]);
    expect(report.keeps.size).toBe(0);
  });

  test('a failure that wraps a missing object and a real failure is a real failure', () => {
    const both = Object.assign(new Error('x'), {
      httpStatus: 404,
      originalErrors: [httpError(404), httpError(500)],
    });

    expect(nothingThere(both)).toBe(false);
    expect(nothingThere(httpError(403, 'Forbidden'))).toBe(false);
    expect(notPermitted(both)).toBe(false);
  });

  test('admin federation that the identity may not read is said and keeps nothing', async () => {
    failures.adminFed = () => httpError(403, 'Forbidden');

    const report = await scan();

    expect(report.unread).toEqual([]);
    expect(report.keeps.size).toBe(0);
    expect(report.notes).toEqual([
      expect.stringContaining('admin federation providers'),
    ]);
  });

  test('admin federation that fails in any other way keeps on doubt', async () => {
    failures.adminFed = () => httpError(500);

    const report = await scan();

    expect(report.keeps.get('esv-x').doubt).toBe(true);
  });

  /** What the library throws for a request that needs a scope that the token lacks, as a read wraps it: it has no HTTP status. */
  const lacksScope = () =>
    Object.assign(new Error('Error reading admin federation providers.'), {
      name: 'FrodoError',
      httpStatus: null,
      originalErrors: [
        Object.assign(new Error('requires scope(s) [fr:idc:federation:*]'), {
          name: 'FrodoError',
          code: 'INSUFFICIENT_SCOPE',
          originalErrors: [],
        }),
      ],
    });

  test('a scope that the token lacks, which the library refuses before it sends, is a refusal of the identity', async () => {
    failures.adminFed = lacksScope;

    const report = await scan();

    expect(notPermitted(lacksScope())).toBe(true);
    expect(report.unread).toEqual([]);
    expect(report.keeps.size).toBe(0);
    expect(report.notes).toEqual([ADMIN_FEDERATION_NOTE]);
    expect(await esvNotesBeforeDelete()).toEqual([ADMIN_FEDERATION_NOTE]);
  });

  test.each([
    ['the look-up', () => scan()],
    ['what is asked before anything is deleted', () => esvNotesBeforeDelete()],
  ])(
    'no other credential of the connection is logged in for admin federation by %s, and the handler is put back',
    async (_what, read) => {
      const handler = async () => true;
      escalation = handler;
      const during = [];
      answers.adminFed = () => {
        during.push(escalation);
        return [];
      };

      await read();

      expect(during).toEqual([undefined]);
      expect(escalation).toBe(handler);
    }
  );

  test('the handler is put back also when the read fails', async () => {
    const handler = async () => true;
    escalation = handler;
    failures.adminFed = lacksScope;

    await esvNotesBeforeDelete();

    expect(escalation).toBe(handler);
  });

  test.each([
    ['can be read', undefined],
    ['is not offered', () => httpError(403, NOT_AVAILABLE)],
    ['fails in another way, which the look-up reports', () => httpError(500)],
  ])(
    'nothing is said before the delete when admin federation %s',
    async (_what, error) => {
      failures.adminFed = error;

      expect(await esvNotesBeforeDelete()).toEqual([]);
    }
  );

  describe('one SAML provider or one secret store of several', () => {
    const providers = (error) => {
      answers.samlStubs = () =>
        realm === 'alpha'
          ? [{ entityId: 'urn:gone' }, { entityId: 'urn:sp' }]
          : [];
      answers.samlProvider = (entityId) => {
        if (entityId === 'urn:gone') throw error;
        return { url: '&{esv.x}' };
      };
    };
    const stores = (error) => {
      answers.secrets = [{ _id: 'esv-s' }, { _id: 'esv-other' }];
      answers.secretStores = () =>
        realm === 'alpha'
          ? [
              { _id: 'gone', _type: { _id: 't' } },
              { _id: 'ESV', _type: { _id: 't' } },
            ]
          : [];
      answers.mappings = (storeId) => {
        if (storeId === 'gone') throw error;
        return [{ _id: 'm', secretId: 'am.a', aliases: ['esv-s'] }];
      };
    };

    test('a provider that is gone holds nothing, and the others are still counted', async () => {
      providers(httpError(404));

      const report = await scan();

      expect([...report.keeps.keys()]).toEqual(['esv-x']);
      expect(report.keeps.get('esv-x').doubt).toBe(false);
      expect(report.unread).toEqual([]);
    });

    test('a provider that cannot be read is an unread place, and the others are still counted', async () => {
      providers(httpError(500));
      answers.variables = [variable('esv-x'), variable('esv-y')];

      const report = await scan();

      expect(report.unread.map((place) => place.label)).toEqual([
        "SAML provider 'urn:gone' in realm 'alpha'",
      ]);
      expect(report.keeps.get('esv-x').doubt).toBe(false);
      expect(report.keeps.get('esv-y').doubt).toBe(true);
    });

    test('mappings that are gone hold nothing, and the mappings of the other stores are still counted', async () => {
      stores(httpError(404));

      const report = await scan({ secrets: true });

      expect([...report.keeps.keys()]).toEqual(['esv-s']);
      expect(report.keeps.get('esv-s').doubt).toBe(false);
    });

    test('mappings that cannot be read keep the other secrets on doubt, no variable, and the rest is still counted', async () => {
      stores(httpError(500));

      const report = await scan({ secrets: true });

      expect(report.unread).toEqual([
        expect.objectContaining({
          label: "the mappings of secret store 'gone' in realm 'alpha'",
          secretsOnly: true,
        }),
      ]);
      expect(report.keeps.get('esv-s').doubt).toBe(false);
      expect(report.keeps.get('esv-other').doubt).toBe(true);
      expect(report.keeps.has('esv-x')).toBe(false);
    });
  });

  test('a list of variables that cannot be read is an error', async () => {
    failures.variables = () => httpError(500);

    await expect(scan()).rejects.toThrow();
  });

  test('a read of the places alone answers what it could not read', async () => {
    failures.scripts = () => httpError(500);

    const read = await readEsvPlaces({ self, iga: false });

    expect(read.unread.map((place) => place.label)).toEqual([
      "the scripts in realm 'alpha'",
      "the scripts in realm 'bravo'",
    ]);
  });
});
