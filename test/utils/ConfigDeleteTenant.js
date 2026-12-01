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
