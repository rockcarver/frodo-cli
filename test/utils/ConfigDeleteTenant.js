import { DELETE_STEPS } from '../../src/ops/ConfigDeleteSteps.ts';

/**
 * The fake Cloud tenant that the tests of `frodo config delete` run against
 * (test/utils/FakeAm.mjs through startFakeAm): one or two of every type that the
 * command deletes, and what no delete may touch.
 */

/**
 * The settings objects of the thirteen types that `frodo config delete --all --reset` can reset: one object of each
 * type, with made-up values that are not the default of any type, so that a reset would have a reason to write each of
 * them. The values stand for nothing (no value is taken from a recording or a tenant). A delete that has no `--reset`
 * must leave every one of them as it is, and the tests of the plain run assert that.
 * @returns {{ idmEntities: Record<string, object>, authnSettings: Record<string, object>, cookieDomains: object, contentSecurityPolicy: object }} the objects, by the options of `startFakeAm` that serve them (made again for every call: the fake changes what it is given)
 */
export function settingsData() {
  return {
    idmEntities: {
      access: { _id: 'access', configs: [{ pattern: 'synthetic/*' }] },
      audit: { _id: 'audit', eventTopics: { synthetic: true } },
      authentication: { _id: 'authentication', rules: ['synthetic'] },
      'external.email': { _id: 'external.email', host: 'mail.synthetic.test' },
      'selfservice.kba': { _id: 'selfservice.kba', minimumAnswersToDefine: 9 },
      'ui/configuration': {
        _id: 'ui/configuration',
        configuration: { synthetic: true },
      },
      'custom-config.metadata': {
        _id: 'custom-config.metadata',
        synthetic: true,
      },
      alphaOrgPrivileges: { _id: 'alphaOrgPrivileges', privileges: [] },
      bravoOrgPrivileges: { _id: 'bravoOrgPrivileges', privileges: [] },
      'fieldPolicy/alpha_user': {
        _id: 'fieldPolicy/alpha_user',
        policies: [{ synthetic: 'alpha' }],
      },
      'fieldPolicy/bravo_user': {
        _id: 'fieldPolicy/bravo_user',
        policies: [{ synthetic: 'bravo' }],
      },
    },
    authnSettings: {
      alpha: { _id: '', core: { adminAuthModule: 'synthetic' } },
      bravo: { _id: '', core: { adminAuthModule: 'synthetic' } },
    },
    cookieDomains: { domains: ['synthetic.example.test'] },
    contentSecurityPolicy: {
      enforced: { active: true, synthetic: 'enforced' },
      'report-only': { active: false, synthetic: 'report-only' },
    },
  };
}

/** What a request that changes one of the settings objects of {@link settingsData} looks like in the log, by the address (a pattern for the `METHOD url` of the log). */
export const SETTINGS_ADDRESSES = [
  /\/openidm\/config\/(access|audit|authentication|external\.email|selfservice\.kba|custom-config\.metadata)( |$)/,
  /\/openidm\/config\/ui\/configuration( |$)/,
  /\/openidm\/config\/(alpha|bravo)OrgPrivileges( |$)/,
  /\/openidm\/config\/fieldPolicy\/(alpha|bravo)_user( |$)/,
  /\/realm-config\/authentication( |$)/,
  /\/environment\/cookie-domains( |$)/,
  /\/environment\/content-security-policy\//,
];

/** A named CORS configuration as the global CORS service lists it. */
const corsConfiguration = (id) => ({
  _id: id,
  _type: { _id: 'configuration', name: 'Cors Configuration', collection: true },
});

/**
 * What the tenant holds: one or two of everything, and what no delete may
 * touch (the root realm and its service, `DataStoreService`, a default script,
 * the settings of the scheduler, the entity of the terms).
 * @param {object} options what differs
 * @param {object[]} options.clients the OAuth2 clients of realm alpha
 * @param {string[]} options.realms the realms the tenant offers
 * @param {object[]} options.webAgents the agents (not OAuth2 clients, not publishers) of realm alpha
 * @param {object[]} options.aiAgents the AI agents of the tenant (the fake serves them in every realm)
 * @param {object} options.circlesOfTrust the circles of trust of each realm; the one of alpha lists the SAML provider of the tenant
 */
export function tenantData({
  clients = [{ _id: 'rp-a' }],
  realms = ['/', 'alpha'],
  webAgents = [{ _id: 'web-a' }],
  aiAgents = [
    {
      _id: 'ai-a',
      _type: { _id: 'AIAgent', name: 'AIAgent', collection: true },
    },
  ],
  circlesOfTrust = {
    alpha: [
      {
        _id: 'cot-a',
        status: 'active',
        trustedProviders: ['urn:example:sp-a|saml2'],
      },
    ],
    // the root realm holds one that no run deletes
    '/': [{ _id: 'cot-root', status: 'active', trustedProviders: [] }],
  },
} = {}) {
  const settings = settingsData();
  return {
    realms,
    emptyCollections: true,
    enforceJourneyReferences: true,
    // an export of a journey reads its nodes, which a reset of the authentication settings does for `Login`
    journeyNodeReads: true,
    journeys: {
      Login: { n1: 'ScriptedDecisionNode' },
      Checkout: { n2: 'ScriptedDecisionNode' },
      Payment: { n3: 'ScriptedDecisionNode' },
    },
    nodes: { orphan1: 'PasswordCollectorNode' },
    scriptStore: [
      { name: 'Mine', _id: 's-1' },
      { name: 'Built In', default: true, _id: 'd-1' },
    ],
    realmServices: {
      realms: {
        alpha: [
          { _id: 'baseurl' },
          { _id: 'DataStoreService' },
          { _id: 'email' },
        ],
        bravo: [{ _id: 'baseurl' }],
        '/': [{ _id: 'rootOnly' }],
      },
      global: [
        {
          _id: 'CorsService',
          singleton: true,
          nextDescendents: [corsConfiguration('cors')],
        },
      ],
    },
    secretStores: {
      stores: [{ _id: 'ESV', type: 'GoogleSecretManagerSecretStoreProvider' }],
      mappings: { ESV: [{ secretId: 'am.a', aliases: ['a1'] }] },
    },
    agents: {
      alpha: {
        SoftwarePublisher: [{ _id: 'pub-a' }],
        OAuth2Client: clients,
        WebAgent: webAgents,
      },
      bravo: { SoftwarePublisher: [{ _id: 'pub-b' }] },
      // the admin client of the root realm, which the default of the UI configuration names
      '/': { OAuth2Client: [{ _id: 'idmAdminClient' }] },
    },
    aiAgents,
    // policies name their set and their resource type, and a set names its types; the root realm holds a set that no run deletes
    authz: {
      alpha: {
        policies: [
          { _id: 'pol-a', applicationName: 'set-a', resourceTypeUuid: 'rt-1' },
          { _id: 'pol-b', applicationName: 'set-a', resourceTypeUuid: 'rt-1' },
        ],
        policySets: [{ name: 'set-a', resourceTypeUuids: ['rt-1'] }],
        resourceTypes: [{ uuid: 'rt-1', name: 'URL' }],
      },
      '/': {
        policies: [],
        policySets: [{ name: 'root-set', resourceTypeUuids: [] }],
        resourceTypes: [{ uuid: 'rt-root', name: 'Root type' }],
      },
    },
    samlProviders: [
      { location: 'hosted', entityId: 'urn:example:sp-a', config: {} },
    ],
    circlesOfTrust,
    // the internal system role is served like any other: it is the command that must keep it
    internalRoles: [
      { _id: 'role-a', name: 'Role A' },
      { _id: 'openidm-admin', name: 'Administrator' },
    ],
    oauthIssuers: [],
    managedObjects: { alpha_application: [], bravo_application: [] },
    secrets: ['esv-a', 'esv-b'],
    variables: ['var-a'],
    telemetry: { otlp: [{ id: 'o1' }], splunk: [] },
    // the settings objects of the thirteen types of --reset: a delete without it never touches them
    authnSettings: settings.authnSettings,
    cookieDomains: settings.cookieDomains,
    contentSecurityPolicy: settings.contentSecurityPolicy,
    idmEntities: {
      ...settings.idmEntities,
      'ui/themerealm': {
        _id: 'ui/themerealm',
        realm: {
          alpha: [{ _id: 't1', name: 'Zion', isDefault: false }],
          bravo: [],
        },
      },
      'schedule/s1': { _id: 'schedule/s1' },
      scheduler: { _id: 'scheduler' },
      'uilocale/fr': { _id: 'uilocale/fr' },
      'endpoint/e1': {
        _id: 'endpoint/e1',
        context: 'endpoint/e1',
        type: 'text/javascript',
        source: 'x',
      },
      'emailTemplate/welcome': { _id: 'emailTemplate/welcome', enabled: true },
      'selfservice.terms': {
        _id: 'selfservice.terms',
        active: '0.1',
        versions: [{ version: '0.1' }],
      },
      'servletfilter/cors': {
        _id: 'servletfilter/cors',
        initParams: {},
        urlPatterns: ['/*'],
      },
      sync: { _id: 'sync', mappings: [] },
      'external.idm/proxy-a': { _id: 'external.idm/proxy-a', enabled: true },
      'provisioner.openicf/zion': {
        _id: 'provisioner.openicf/zion',
        name: 'zion',
      },
      'provisioner.openicf.connectorinfoprovider': {
        _id: 'provisioner.openicf.connectorinfoprovider',
        remoteConnectorClients: [{ name: 'rcs' }],
      },
    },
  };
}

/** An OAuth2 client of realm alpha that names a journey, in the plain shape that the fake serves. */
export const clientNaming = (journey) => ({
  _id: 'rp',
  advancedOAuth2ClientConfig: { treeName: journey },
});

/**
 * The step of the command that a write belongs to, by the address that it
 * changes (the table of the commands is in src/ops/ConfigDeleteSteps.ts).
 */
const STEP_OF_WRITE = [
  [/\/realm-config\/agents\/SoftwarePublisher\//, 'oauth-software-publishers'],
  [/\/realm-config\/agents\/OAuth2Client\//, 'oauth-clients'],
  // the agents and the AI agents: every type that is neither a publisher nor an OAuth2 client
  [
    /\/realm-config\/agents\/(?!SoftwarePublisher\/|OAuth2Client\/)[^/]+\//,
    'agents',
  ],
  [/\/(policies|applications|resourcetypes)\//, 'authz-policies'],
  [/\/realm-config\/saml2\//, 'saml'],
  [/\/realm-config\/federation\/circlesoftrust\//, 'saml'],
  [/\/openidm\/config\/external\.idm\//, 'remote-proxies'],
  [/\/openidm\/internal\/role\//, 'internal-roles'],
  [/\/openidm\/config\/ui\/themerealm$/, 'themes'],
  [/\/realm-config\/services\//, 'services'],
  [/\/authenticationtrees\//, 'journeys'],
  [/\/scripts\//, 'scripts'],
  [/\/realm-config\/secrets\/stores\//, 'secretstore-mappings'],
  [/\/openidm\/config\/schedule\//, 'schedules'],
  [/\/openidm\/config\/sync$/, 'connector-mappings'],
  [/\/openidm\/config\/provisioner\.openicf\//, 'connectors'],
  [
    /\/openidm\/config\/provisioner\.openicf\.connectorinfoprovider$/,
    'connector-servers',
  ],
  [/\/openidm\/config\/emailTemplate\//, 'email-templates'],
  [/\/openidm\/config\/endpoint\//, 'endpoints'],
  [/\/openidm\/config\/uilocale\//, 'locales'],
  [/\/openidm\/config\/selfservice\.terms$/, 'terms-and-conditions'],
  [/\/global-config\/services\/CorsService\//, 'cors'],
  [/\/environment\/telemetry\//, 'telemetry'],
  [/\/environment\/variables\//, 'variables'],
  [/\/environment\/secrets\//, 'secrets'],
];

/**
 * The step that a write (`METHOD url`) belongs to, or undefined.
 * @param {string} write the write as `METHOD url`
 * @returns {string | undefined} the name of the step
 */
export const stepOfWrite = (write) => {
  const url = write.split(' ')[1];
  // the connector server entity is also a provisioner entity: the longer pattern wins
  const found = STEP_OF_WRITE.filter(([pattern]) => pattern.test(url));
  return found.length > 0 ? found[found.length - 1][1] : undefined;
};

const LABELS = DELETE_STEPS.map((step) => step.label).sort(
  (a, b) => b.length - a.length
);
const STEP_LINE = new RegExp(
  `Step (\\d+)/(\\d+) (${LABELS.join('|')})(?: \\(realm ([\\w/-]+)\\))?`,
  'g'
);

/**
 * The lines that announce a step in the output of a plan or a run, as
 * `Step 11/29 journeys (realm alpha)`, in the order they were printed.
 * @param {string} text what the command printed
 * @returns {string[]} the lines
 */
export const stepLines = (text) =>
  [...text.matchAll(STEP_LINE)].map((match) => match[0]);

/**
 * The name of the step that a label of the output belongs to.
 * @param {string} line a line of {@link stepLines}
 * @returns {string} the name of the step
 */
export const stepNameOfLine = (line) => {
  const label = line
    .replace(/^Step \d+\/\d+ /, '')
    .replace(/ \(realm .*\)$/, '');
  return DELETE_STEPS.find((step) => step.label === label)?.name;
};

const NEW_NOUNS =
  'policy|policy set|resource type|OAuth2 client|agent|AI agent|SAML provider|circle of trust|remote proxy|workflow';
const OBJECT_LINE = new RegExp(
  `^(?:Dry run: would delete|Deleted) ((?:${NEW_NOUNS}) '.*)$|^(?:Dry run: )?(Deleting internal role: .*)$|^(Keeping .*)$`
);

/**
 * What the steps that select what to delete name, as one line each: the object
 * that a plan would delete and a run deleted in the same words (a plan and a run
 * differ in the verb only), the internal roles, and what is kept and why. A plan
 * and a run of one scope have the same list.
 * @param {string} text what the command printed
 * @returns {string[]} the lines, in the order they were printed
 */
export const objectLines = (text) =>
  text.split('\n').flatMap((line) => {
    const match = line.match(OBJECT_LINE);
    return match ? [match[1] ?? match[2] ?? match[3]] : [];
  });
