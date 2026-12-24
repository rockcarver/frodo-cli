import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull all` and `config pull all-static`, driven as the real CLI of this checkout against a fake tenant through the
 * real library (the table runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the
 * snapshot holds). What a run did is pinned whole: the exit code, every request that reached the tenant after the login, in
 * the order in which it arrived, the files that were written, and the lines that were printed (the warnings of a skipped step
 * and the summary of failed steps among them).
 *
 * The snapshot was recorded on the code that runs the steps from the two tables of `src/configManagerOps/FrConfigAllOps.ts`
 * (`deploymentMapAll` and `deploymentMapAllStatic`). A change that replaces those tables (for example with a list of types
 * that the library has) is to leave every row as it is: a row that changes is a change of behaviour, and the commit that
 * changes it says why. ConfigManagerAggregateSteps.test.js pins the steps and their arguments beside this, and
 * `push all-static` is pinned by ConfigManagerPushAllStatic.test.js and ConfigManagerPushAllStaticFakeTenant.test.js.
 *
 * The tenant is made up: two realms (and the root realm on a ForgeOps and a Classic deployment), and one object for some of
 * the types, so that the steps that read one object after the other have one to read.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The realms of the tenant, without the root realm. */
const REALMS = ['alpha', 'bravo'];

/** The configuration of IDM that the tenant holds, one entity for each id. */
const idmEntities = () => ({
  access: {
    _id: 'access',
    configs: [{ pattern: 'info/*', roles: '*', methods: 'read' }],
  },
  audit: { _id: 'audit', auditServiceConfig: {} },
  'external.email': { _id: 'external.email', host: 'smtp.example.com' },
  'emailTemplate/zionWelcome': {
    _id: 'emailTemplate/zionWelcome',
    enabled: true,
    defaultLocale: 'en',
    message: { en: 'welcome' },
    subject: { en: 'welcome' },
  },
  'endpoint/zion': {
    _id: 'endpoint/zion',
    context: 'endpoint/zion',
    type: 'text/javascript',
    source: 'var zion = 1;',
  },
  'selfservice.kba': { _id: 'selfservice.kba', questions: {} },
  'selfservice.terms': { _id: 'selfservice.terms', active: '0', versions: [] },
  'schedule/zion': {
    _id: 'schedule/zion',
    enabled: false,
    type: 'cron',
    schedule: '0 0 * * * ?',
    invokeService: 'script',
    invokeContext: {
      script: { type: 'text/javascript', source: 'var zion = 2;' },
    },
  },
  'uilocale/fr': { _id: 'uilocale/fr', admin: {} },
  'ui/configuration': { _id: 'ui/configuration', configuration: {} },
  'ui/dashboard': { _id: 'ui/dashboard', dashboard: {} },
  'ui/themerealm': {
    _id: 'ui/themerealm',
    realm: Object.fromEntries(REALMS.map((realm) => [realm, []])),
  },
  'servletfilter/cors': { _id: 'servletfilter/cors', urlPatterns: ['/*'] },
  managed: {
    _id: 'managed',
    objects: REALMS.map((realm) => ({
      name: `${realm}_user`,
      schema: { properties: {} },
    })),
  },
  'repo.ds': { _id: 'repo.ds', resourceMapping: {} },
  privilegeAssignments: { _id: 'privilegeAssignments', assignments: [] },
  privileges: { _id: 'privileges', privileges: [] },
  'fieldPolicy/user': { _id: 'fieldPolicy/user', validator: [] },
  ...Object.fromEntries(
    REALMS.flatMap((realm) => [
      [
        `${realm}OrgPrivileges`,
        { _id: `${realm}OrgPrivileges`, privileges: [] },
      ],
      [
        `fieldPolicy/${realm}_user`,
        { _id: `fieldPolicy/${realm}_user`, validator: [] },
      ],
    ])
  ),
  'provisioner.openicf.connectorinfoprovider': {
    _id: 'provisioner.openicf.connectorinfoprovider',
    connectorsLocation: 'connectors',
  },
  'idm.authentication': { _id: 'idm.authentication' },
  authentication: { _id: 'authentication', rsFilter: {} },
  'provisioner.openicf/zion': {
    _id: 'provisioner.openicf/zion',
    name: 'zion',
    connectorRef: { connectorName: 'x', bundleName: 'y', bundleVersion: '1' },
    configurationProperties: {},
    objectTypes: {},
  },
  'external.idm/zion': {
    _id: 'external.idm/zion',
    authType: 'bearer',
    enabled: false,
    instanceUrl: 'https://zion.example.com/openidm/',
  },
  sync: {
    _id: 'sync',
    mappings: [
      {
        name: 'zionUsers',
        source: 'managed/alpha_user',
        target: 'system/zion/account',
        properties: [],
      },
    ],
  },
});

/** What the fake tenant of a scenario holds. A scenario's own `fake` is added to it. */
const fakeOf = (scenario, forgeops) => {
  const realms =
    forgeops || scenario.deploy === 'classic' ? ['/', ...REALMS] : REALMS;
  return {
    // every list that no other option answers is an empty one
    emptyCollections: true,
    realms,
    idmEntities: idmEntities(),
    authnSettings: Object.fromEntries(
      realms.map((realm) => [realm, { _id: '', core: {} }])
    ),
    cookieDomains: { domains: ['example.com'] },
    contentSecurityPolicy: {
      enforced: { active: false, directives: {} },
      'report-only': { active: false, directives: {} },
    },
    secrets: [],
    variables: [],
    internalRoles: [],
    realmServices: {
      realms: Object.fromEntries(realms.map((realm) => [realm, []])),
      global: [{ _id: 'CorsService', body: { enabled: true } }],
    },
    // the search of the service objects step: the fake lists no managed object of its own for a search
    answerRequests: [
      {
        method: 'GET',
        path: '/openidm/managed/alpha_role?',
        body: {
          result: [{ _id: 'r1', name: 'zion-role' }],
          resultCount: 1,
          pagedResultsCookie: null,
        },
      },
    ],
  };
};

/** The config folder of a `pull all`: the two files without which a step has nothing to pull. */
const CONFIG_FILES = {
  'config/raw.json': json([{ path: '/openidm/config/ui/dashboard' }]),
  'config/service-objects.json': json({
    alpha_role: [{ searchField: 'name', searchValue: 'zion-role' }],
  }),
};

const withConfigFolder = ['pull', 'all', '-C', 'config'];

defineTypeTable(
  'config pull all and pull all-static against a fake tenant',
  [
    {
      id: 'pull all: a Cloud tenant, with the raw and the service objects config files',
      args: withConfigFolder,
      files: CONFIG_FILES,
    },
    {
      id: 'pull all: a Cloud tenant, a named realm and no config file',
      args: ['pull', 'all', 'alpha'],
    },
    {
      id: 'pull all: a Cloud tenant, two steps fail',
      args: withConfigFolder,
      files: CONFIG_FILES,
      fake: {
        failRequests: [
          { method: 'GET', path: '/openidm/config/audit' },
          { method: 'GET', path: '/openidm/config/ui/configuration' },
        ],
      },
    },
    {
      id: 'pull all: a ForgeOps tenant, with the raw and the service objects config files',
      deploy: 'forgeops',
      args: withConfigFolder,
      files: CONFIG_FILES,
    },
    {
      id: 'pull all: a ForgeOps tenant, a named realm and no config file',
      deploy: 'forgeops',
      args: ['pull', 'all', 'alpha'],
    },
    {
      id: 'pull all: a Classic tenant, with the raw config file',
      deploy: 'classic',
      args: withConfigFolder,
      files: CONFIG_FILES,
    },
    {
      id: 'pull all: a Classic tenant, a named realm and no config file',
      deploy: 'classic',
      args: ['pull', 'all', 'alpha'],
    },
    {
      id: 'pull all-static: a Cloud tenant',
      args: ['pull', 'all-static'],
    },
    {
      id: 'pull all-static: a Cloud tenant, a named realm',
      args: ['pull', 'all-static', 'alpha'],
    },
    {
      id: 'pull all-static: a Cloud tenant, two steps fail',
      args: ['pull', 'all-static'],
      fake: {
        failRequests: [
          { method: 'GET', path: '/openidm/config/audit' },
          { method: 'GET', path: '/openidm/config/ui/configuration' },
        ],
      },
    },
    {
      id: 'pull all-static: a ForgeOps tenant',
      deploy: 'forgeops',
      args: ['pull', 'all-static'],
    },
    {
      id: 'pull all-static: a ForgeOps tenant, a named realm',
      deploy: 'forgeops',
      args: ['pull', 'all-static', 'alpha'],
    },
    {
      id: 'pull all-static: a Classic tenant',
      deploy: 'classic',
      args: ['pull', 'all-static'],
    },
    {
      id: 'pull all-static: a Classic tenant, a named realm',
      deploy: 'classic',
      args: ['pull', 'all-static', 'alpha'],
    },
  ],
  fakeOf
);
