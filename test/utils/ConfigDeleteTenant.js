import { DELETE_STEPS } from '../../src/ops/ConfigDeleteSteps.ts';

/**
 * The fake Cloud tenant that the tests of `frodo config delete` run against
 * (test/utils/FakeAm.mjs through startFakeAm): one or two of every type that the
 * command deletes, and what no delete may touch.
 */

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
 */
export function tenantData({ clients = [], realms = ['/', 'alpha'] } = {}) {
  return {
    realms,
    emptyCollections: true,
    enforceJourneyReferences: true,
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
      },
      bravo: { SoftwarePublisher: [{ _id: 'pub-b' }] },
    },
    oauthIssuers: [],
    managedObjects: { alpha_application: [], bravo_application: [] },
    secrets: ['esv-a', 'esv-b'],
    variables: ['var-a'],
    telemetry: { otlp: [{ id: 'o1' }], splunk: [] },
    idmEntities: {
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
 * `Step 7/22 journeys (realm alpha)`, in the order they were printed.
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
