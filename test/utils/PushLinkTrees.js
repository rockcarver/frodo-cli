/**
 * The trees of ConfigPushLinksFakeTenant.test.js: for each push the files that the matching pull writes, small ones, the
 * requests that change a tenant when the tree is pushed (`writes`), and, for each folder or file of `links` that is
 * replaced by a link that cannot be followed, the requests that the rest of the tree still sends. `<id>` is an id that
 * the fake makes up.
 */
export const REALMS = ['alpha', 'bravo'];
/** The application that owns a client in the tree of `owned-client`, and the marker that says the tree keeps it so. */
export const APPLICATION = 'Zion Portal';
export const OWNER_MARKER = 'frodo-config-manager.json';
/** The request that writes the OAuth2 client of a realm in the tree of `oauth-clients`. */
export const CLIENT = (realm) =>
  `PUT /am/json/realms/root/realms/${realm}/realm-config/agents/OAuth2Client/client-${realm}`;

/**
 * A journey of realm alpha with a page node, whose inner node has a folder of its own, and a scripted node that needs a
 * script of the tree; and a journey of realm bravo that needs neither.
 */
const PAGE = 'realms/alpha/journeys/j2/nodes/Page - n2';
const SCRIPT =
  'realms/alpha/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js';
const SCRIPT_CONFIG = 'realms/alpha/scripts/scripts-config/s1.json';
const node = (displayName, nodeType, connections = {}) => ({
  displayName,
  nodeType,
  x: 0,
  y: 0,
  connections,
});
const NODE_JOURNEYS = {
  'realms/alpha/journeys/j2/j2.json': {
    _id: 'j2',
    entryNodeId: 'n2',
    nodes: {
      n2: node('Page', 'PageNode', { outcome: 'n4' }),
      n4: node('Script', 'ScriptedDecisionNode'),
    },
    staticNodes: {},
  },
  [`${PAGE}.json`]: {
    _id: 'n2',
    _type: { _id: 'PageNode' },
    nodes: [
      { _id: 'n3', displayName: 'User', nodeType: 'UsernameCollectorNode' },
    ],
  },
  [`${PAGE}/User - n3.json`]: {
    _id: 'n3',
    _type: { _id: 'UsernameCollectorNode' },
  },
  'realms/alpha/journeys/j2/nodes/Script - n4.json': {
    _id: 'n4',
    _type: { _id: 'ScriptedDecisionNode' },
    script: 's1',
    outcomes: ['true'],
    inputs: ['*'],
    outputs: ['*'],
  },
  [SCRIPT_CONFIG]: {
    _id: 's1',
    name: 's1',
    context: 'AUTHENTICATION_TREE_DECISION_NODE',
    language: 'JAVASCRIPT',
    script: { file: 'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js' },
  },
  [SCRIPT]: 'outcome = "true";',
  'realms/bravo/journeys/j3/j3.json': {
    _id: 'j3',
    entryNodeId: 'n5',
    nodes: { n5: node('User', 'UsernameCollectorNode') },
    staticNodes: {},
  },
  'realms/bravo/journeys/j3/nodes/User - n5.json': {
    _id: 'n5',
    _type: { _id: 'UsernameCollectorNode' },
  },
};
const journeys = (realm) =>
  `/am/json/realms/root/realms/${realm}/realm-config/authentication/authenticationtrees`;
const BRAVO_JOURNEY = [
  `PUT ${journeys('bravo')}/nodes/UsernameCollectorNode/n5`,
  `PUT ${journeys('bravo')}/trees/j3`,
];
const NODE_JOURNEY_WRITES = [
  `PUT ${journeys('alpha')}/nodes/PageNode/n2`,
  `PUT ${journeys('alpha')}/nodes/ScriptedDecisionNode/n4`,
  `PUT ${journeys('alpha')}/nodes/UsernameCollectorNode/n3`,
  'PUT /am/json/realms/root/realms/alpha/scripts/s1',
  `PUT ${journeys('alpha')}/trees/j2`,
  ...BRAVO_JOURNEY,
];
/** The links that the push of those journeys meets, each with the writes of the rest. */
export const NODE_LINKS = [
  PAGE,
  'realms/alpha/scripts',
  'realms/alpha/scripts/scripts-config',
  SCRIPT_CONFIG,
  'realms/alpha/scripts/scripts-content',
  SCRIPT,
].map((relative) => [relative, BRAVO_JOURNEY]);

export const TREES = {
  'journeys-nodes': {
    args: ['journeys'],
    files: NODE_JOURNEYS,
    writes: NODE_JOURNEY_WRITES,
    links: NODE_LINKS,
  },
  'journeys-nodes-without-validation': {
    args: ['journeys', '--no-validate'],
    files: NODE_JOURNEYS,
    writes: NODE_JOURNEY_WRITES,
    links: NODE_LINKS.slice(0, 1),
  },
  'access-config': {
    args: ['access-config'],
    files: {
      'access-config/access.json': {
        _id: 'access',
        configs: [
          { pattern: 'info/*', roles: '*', methods: 'read', actions: '*' },
        ],
      },
    },
    writes: ['PUT /openidm/config/access'],
    links: [['access-config', []]],
  },
  audit: {
    args: ['audit'],
    files: { 'audit/audit.json': { _id: 'audit', auditServiceConfig: {} } },
    writes: ['PUT /openidm/config/audit'],
    links: [['audit', []]],
  },
  authentication: {
    args: ['authentication'],
    files: {
      'realms/alpha/realm-config/authentication.json': {
        _id: '',
        _type: { _id: 'EMPTY', collection: false, name: 'Core' },
        core: { adminAuthModule: 'Login' },
      },
      'realms/bravo/realm-config/authentication.json': {
        _id: '',
        _type: { _id: 'EMPTY', collection: false, name: 'Core' },
        core: { adminAuthModule: 'Login' },
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/authentication',
      'PUT /am/json/realms/root/realms/bravo/realm-config/authentication',
    ],
    links: [
      [
        'realms/alpha/realm-config',
        ['PUT /am/json/realms/root/realms/bravo/realm-config/authentication'],
      ],
      [
        'realms/alpha',
        ['PUT /am/json/realms/root/realms/bravo/realm-config/authentication'],
      ],
    ],
  },
  'authz-policies': {
    args: ['authz-policies'],
    files: {
      'realms/alpha/authorization/resource-types/RT.json': {
        uuid: 'rt-alpha',
        name: 'RT',
        actions: { a: true },
        patterns: ['*'],
      },
      'realms/alpha/authorization/policy-sets/ps/ps.json': {
        name: 'ps',
        applicationType: 'iPlanetAMWebAgentService',
        resourceTypeUuids: ['rt-alpha'],
        entitlementCombiner: 'DenyOverride',
        subjects: [],
        conditions: [],
      },
      'realms/alpha/authorization/policy-sets/ps/policies/p1.json': {
        _id: 'p1',
        name: 'p1',
        applicationName: 'ps',
        resourceTypeUuid: 'rt-alpha',
        resources: ['*'],
        actionValues: { a: true },
        subject: { type: 'NONE' },
        active: true,
      },
      'realms/bravo/authorization/resource-types/RT.json': {
        uuid: 'rt-bravo',
        name: 'RT',
        actions: { a: true },
        patterns: ['*'],
      },
      'realms/bravo/authorization/policy-sets/ps/ps.json': {
        name: 'ps',
        applicationType: 'iPlanetAMWebAgentService',
        resourceTypeUuids: ['rt-bravo'],
        entitlementCombiner: 'DenyOverride',
        subjects: [],
        conditions: [],
      },
      'realms/bravo/authorization/policy-sets/ps/policies/p1.json': {
        _id: 'p1',
        name: 'p1',
        applicationName: 'ps',
        resourceTypeUuid: 'rt-bravo',
        resources: ['*'],
        actionValues: { a: true },
        subject: { type: 'NONE' },
        active: true,
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/applications/ps',
      'PUT /am/json/realms/root/realms/alpha/policies/p1',
      'PUT /am/json/realms/root/realms/alpha/resourcetypes/rt-alpha',
      'PUT /am/json/realms/root/realms/bravo/applications/ps',
      'PUT /am/json/realms/root/realms/bravo/policies/p1',
      'PUT /am/json/realms/root/realms/bravo/resourcetypes/rt-bravo',
    ],
    links: [
      [
        'realms/alpha/authorization',
        [
          'PUT /am/json/realms/root/realms/bravo/applications/ps',
          'PUT /am/json/realms/root/realms/bravo/policies/p1',
          'PUT /am/json/realms/root/realms/bravo/resourcetypes/rt-bravo',
        ],
      ],
      [
        'realms/alpha/authorization/policy-sets/ps',
        [
          'PUT /am/json/realms/root/realms/alpha/resourcetypes/rt-alpha',
          'PUT /am/json/realms/root/realms/bravo/applications/ps',
          'PUT /am/json/realms/root/realms/bravo/policies/p1',
          'PUT /am/json/realms/root/realms/bravo/resourcetypes/rt-bravo',
        ],
      ],
    ],
  },
  'connector-definitions': {
    args: ['connector-definitions'],
    files: {
      'sync/connectors/c1.json': {
        _id: 'provisioner.openicf/c1',
        name: 'c1',
        connectorRef: {
          connectorName: 'x',
          bundleName: 'y',
          bundleVersion: '1',
        },
        configurationProperties: {},
      },
    },
    writes: ['PUT /openidm/config/provisioner.openicf/c1'],
    links: [['sync/connectors', []]],
  },
  'connector-mappings': {
    args: ['connector-mappings', '-y'],
    files: {
      'sync/mappings/m1/m1.json': {
        name: 'm1',
        source: 'managed/alpha_user',
        target: 'system/c1/account',
        properties: [],
        onCreate: { type: 'text/javascript', file: 'm1.onCreate.js' },
      },
      'sync/mappings/m1/m1.onCreate.js': 'var c = 1;',
    },
    writes: ['PUT /openidm/config/sync'],
    links: [
      ['sync', []],
      ['sync/mappings', []],
      ['sync/mappings/m1', []],
      ['sync/mappings/m1/m1.onCreate.js', []],
    ],
  },
  'cookie-domains': {
    args: ['cookie-domains'],
    files: {
      'cookie-domains/cookie-domains.json': { domains: ['example.com'] },
    },
    writes: ['PUT /environment/cookie-domains'],
    links: [['cookie-domains', []]],
  },
  cors: {
    args: ['cors'],
    files: {
      'cors/cors-config.json': {
        idmCorsConfig: {
          _id: 'servletfilter/cors',
          classPathURLs: [],
          filterClass: 'x',
          initParams: {},
          urlPatterns: ['/*'],
        },
        corsServiceGlobal: {
          _id: '',
          _type: {
            _id: 'CorsService',
            collection: false,
            name: 'CORS Service',
          },
          enabled: true,
        },
        corsServices: [
          {
            _id: 'c1',
            _type: {
              _id: 'configuration',
              collection: true,
              name: 'Cors Configuration',
            },
            acceptedOrigins: [],
            enabled: false,
          },
        ],
      },
    },
    writes: [
      'PUT /am/json/global-config/services/CorsService',
      'PUT /am/json/global-config/services/CorsService/configuration/c1',
      'PUT /openidm/config/servletfilter/cors',
    ],
    links: [['cors', []]],
  },
  csp: {
    args: ['csp'],
    files: {
      'csp/csp.json': {
        enforced: { active: false, directives: {} },
        'report-only': {
          active: true,
          directives: { 'frame-ancestors': ["'self'"] },
        },
      },
    },
    writes: [
      'PUT /environment/content-security-policy/enforced',
      'PUT /environment/content-security-policy/report-only',
    ],
    links: [['csp', []]],
  },
  'custom-nodes': {
    args: ['custom-nodes'],
    files: {
      'custom-nodes/nodes/n1/n1.json': {
        _id: 'n1',
        displayName: 'n1',
        script: { file: 'n1.js' },
      },
      'custom-nodes/nodes/n1/n1.js': 'outcome = "true";',
    },
    writes: ['POST /am/json/node-designer/node-type'],
    links: [
      ['custom-nodes/nodes', []],
      ['custom-nodes/nodes/n1/n1.js', []],
    ],
  },
  'email-provider': {
    args: ['email-provider'],
    files: {
      'email-provider/external.email.json': {
        _id: 'external.email',
        host: 'smtp.example.com',
        port: 25,
      },
    },
    writes: ['PUT /openidm/config/external.email'],
    links: [['email-provider', []]],
  },
  'email-templates': {
    args: ['email-templates'],
    files: {
      'email-templates/t1/t1.json': {
        _id: 'emailTemplate/t1',
        enabled: true,
        defaultLocale: 'en',
        displayName: 't1',
        message: { en: { file: 't1.en.md' } },
      },
      'email-templates/t1/t1.en.md': 'hello',
    },
    writes: ['PUT /openidm/config/emailTemplate/t1'],
    links: [
      ['email-templates', []],
      ['email-templates/t1', []],
    ],
  },
  endpoints: {
    args: ['endpoints'],
    files: {
      'endpoints/e1/e1.json': {
        _id: 'endpoint/e1',
        context: 'endpoint/e1',
        type: 'text/javascript',
        file: 'e1.js',
      },
      'endpoints/e1/e1.js': 'var x = 1;',
    },
    writes: ['PUT /openidm/config/endpoint/e1'],
    links: [['endpoints', []]],
  },
  'idm-authentication': {
    args: ['idm-authentication'],
    files: {
      'idm-authentication-config/authentication.json': {
        _id: 'authentication',
        rsFilter: {},
      },
    },
    writes: ['PUT /openidm/config/authentication'],
    links: [['idm-authentication-config', []]],
  },
  'iga-workflows': {
    args: ['iga-workflows'],
    fake: { igaWorkflows: [] },
    files: {
      'iga/workflows/f1/f1.json': {
        id: 'f1',
        name: 'f1',
        status: 'published',
        mutable: true,
      },
      'iga/workflows/f1/steps/Check - s1/Check - s1.json': {
        name: 's1',
        displayName: 'Check',
        type: 'scriptTask',
        scriptTask: { script: { file: 'Check - s1.js' } },
      },
      'iga/workflows/f1/steps/Check - s1/Check - s1.js': 'logger.info("zion");',
    },
    writes: ['POST /iga/governance/workflow'],
    links: [
      ['iga/workflows', []],
      ['iga/workflows/f1', []],
    ],
  },
  'internal-roles': {
    args: ['internal-roles'],
    files: {
      'internal-roles/r1.json': {
        _id: '35ddf95a-42f8-4ba1-8dd4-370d9a4c2c61',
        name: 'r1',
        description: 'd',
        condition: null,
        temporalConstraints: [],
        privileges: [],
      },
    },
    writes: ['PUT /openidm/internal/role/<id>'],
    links: [['internal-roles', []]],
  },
  journeys: {
    args: ['journeys'],
    files: {
      'realms/alpha/journeys/j1/j1.json': {
        _id: 'j1',
        entryNodeId: 'n1',
        nodes: {
          n1: {
            displayName: 'n1',
            nodeType: 'UsernameCollectorNode',
            x: 0,
            y: 0,
            connections: {},
          },
        },
        staticNodes: {},
      },
      'realms/alpha/journeys/j1/nodes/n1.json': {
        _id: 'n1',
        _type: { _id: 'UsernameCollectorNode' },
      },
      'realms/bravo/journeys/j1/j1.json': {
        _id: 'j1',
        entryNodeId: 'n1',
        nodes: {
          n1: {
            displayName: 'n1',
            nodeType: 'UsernameCollectorNode',
            x: 0,
            y: 0,
            connections: {},
          },
        },
        staticNodes: {},
      },
      'realms/bravo/journeys/j1/nodes/n1.json': {
        _id: 'n1',
        _type: { _id: 'UsernameCollectorNode' },
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
      'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees/j1',
      'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
      'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/trees/j1',
    ],
    links: [
      [
        'realms/alpha/journeys/j1',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/trees/j1',
        ],
      ],
      [
        'realms/alpha/journeys',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/trees/j1',
        ],
      ],
      [
        'realms/alpha',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/trees/j1',
        ],
      ],
    ],
  },
  kba: {
    args: ['kba'],
    files: {
      'kba/selfservice.kba.json': {
        _id: 'selfservice.kba',
        minimumAnswersToDefine: 1,
        questions: { 1: { en: 'q' } },
      },
    },
    writes: ['PUT /openidm/config/selfservice.kba'],
    links: [['kba', []]],
  },
  locales: {
    args: ['locales'],
    files: { 'locales/fr.json': { _id: 'uilocale/fr', admin: {} } },
    writes: ['PUT /openidm/config/uilocale/fr'],
    links: [['locales', []]],
  },
  'managed-objects': {
    args: ['managed-objects'],
    files: {
      'managed-objects/alpha_user/alpha_user.json': {
        name: 'alpha_user',
        schema: { type: 'object', properties: {} },
      },
    },
    writes: ['PUT /openidm/config/managed'],
    links: [['managed-objects', []]],
  },
  'oauth-cimd-profiles': {
    args: ['oauth-cimd-profiles'],
    fake: {
      agents: {
        alpha: { AIAgent: [], CIMDProfile: [], SoftwarePublisher: [] },
        bravo: { AIAgent: [], CIMDProfile: [], SoftwarePublisher: [] },
      },
      aiAgents: [],
    },
    files: {
      'realms/alpha/realm-config/agents/CIMDProfile/cimd-alpha.json': {
        _id: 'cimd-alpha',
        _type: { _id: 'CIMDProfile', name: 'CIMDProfile', collection: true },
        cimdConfig: { cimdClientIdUrlPatterns: ['https://a.example.com/*'] },
      },
      'realms/bravo/realm-config/agents/CIMDProfile/cimd-bravo.json': {
        _id: 'cimd-bravo',
        _type: { _id: 'CIMDProfile', name: 'CIMDProfile', collection: true },
        cimdConfig: { cimdClientIdUrlPatterns: ['https://a.example.com/*'] },
      },
    },
    writes: [
      'POST /am/json/realms/root/realms/alpha/realm-config/agents',
      'POST /am/json/realms/root/realms/bravo/realm-config/agents',
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/CIMDProfile/cimd-alpha',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/CIMDProfile/cimd-bravo',
    ],
    links: [
      [
        'realms/alpha',
        [
          'POST /am/json/realms/root/realms/bravo/realm-config/agents',
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/CIMDProfile/cimd-bravo',
        ],
      ],
      [
        'realms/alpha/realm-config/agents',
        [
          'POST /am/json/realms/root/realms/bravo/realm-config/agents',
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/CIMDProfile/cimd-bravo',
        ],
      ],
    ],
  },
  'oauth-clients': {
    args: ['oauth-clients'],
    files: {
      'realms/alpha/realm-config/agents/OAuth2Client/client-alpha.json': {
        _id: 'client-alpha',
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
      'realms/bravo/realm-config/agents/OAuth2Client/client-bravo.json': {
        _id: 'client-bravo',
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/client-alpha',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/client-bravo',
    ],
    links: [
      [
        'realms/alpha',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/client-bravo',
        ],
      ],
      [
        'realms/alpha/realm-config/agents',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/client-bravo',
        ],
      ],
      [
        'realms/alpha/realm-config/agents/OAuth2Client',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/client-bravo',
        ],
      ],
    ],
  },
  'oauth-issuers': {
    args: ['oauth-issuers'],
    files: {
      'realms/alpha/realm-config/agents/TrustedJwtIssuer/issuer-alpha.json': {
        _id: 'issuer-alpha',
        _type: {
          _id: 'TrustedJwtIssuer',
          name: 'TrustedJwtIssuer',
          collection: true,
        },
        issuer: 'https://i.example.com',
      },
      'realms/bravo/realm-config/agents/TrustedJwtIssuer/issuer-bravo.json': {
        _id: 'issuer-bravo',
        _type: {
          _id: 'TrustedJwtIssuer',
          name: 'TrustedJwtIssuer',
          collection: true,
        },
        issuer: 'https://i.example.com',
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/TrustedJwtIssuer/issuer-alpha',
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/TrustedJwtIssuer/issuer-alpha',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/TrustedJwtIssuer/issuer-bravo',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/TrustedJwtIssuer/issuer-bravo',
    ],
    links: [
      [
        'realms/alpha',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/TrustedJwtIssuer/issuer-bravo',
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/TrustedJwtIssuer/issuer-bravo',
        ],
      ],
    ],
  },
  'oauth-software-publishers': {
    args: ['oauth-software-publishers'],
    fake: {
      agents: {
        alpha: { AIAgent: [], CIMDProfile: [], SoftwarePublisher: [] },
        bravo: { AIAgent: [], CIMDProfile: [], SoftwarePublisher: [] },
      },
      aiAgents: [],
    },
    files: {
      'realms/alpha/realm-config/agents/SoftwarePublisher/publisher-alpha.json':
        {
          _id: 'publisher-alpha',
          _type: {
            _id: 'SoftwarePublisher',
            name: 'SoftwarePublisher',
            collection: true,
          },
          issuer: 'https://p.example.com',
        },
      'realms/bravo/realm-config/agents/SoftwarePublisher/publisher-bravo.json':
        {
          _id: 'publisher-bravo',
          _type: {
            _id: 'SoftwarePublisher',
            name: 'SoftwarePublisher',
            collection: true,
          },
          issuer: 'https://p.example.com',
        },
    },
    writes: [
      'POST /am/json/realms/root/realms/alpha/realm-config/agents',
      'POST /am/json/realms/root/realms/bravo/realm-config/agents',
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/SoftwarePublisher/publisher-alpha',
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/SoftwarePublisher/publisher-alpha',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/SoftwarePublisher/publisher-bravo',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/SoftwarePublisher/publisher-bravo',
    ],
    links: [
      [
        'realms/alpha',
        [
          'POST /am/json/realms/root/realms/bravo/realm-config/agents',
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/SoftwarePublisher/publisher-bravo',
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/SoftwarePublisher/publisher-bravo',
        ],
      ],
    ],
  },
  aiagents: {
    args: ['aiagents'],
    fake: {
      agents: {
        alpha: { AIAgent: [], CIMDProfile: [], SoftwarePublisher: [] },
        bravo: { AIAgent: [], CIMDProfile: [], SoftwarePublisher: [] },
      },
      aiAgents: [],
    },
    files: {
      'realms/alpha/realm-config/agents/AIAgent/ai-alpha.json': {
        _id: 'ai-alpha',
        _type: { _id: 'AIAgent', name: 'AIAgent', collection: true },
      },
      'realms/bravo/realm-config/agents/AIAgent/ai-bravo.json': {
        _id: 'ai-bravo',
        _type: { _id: 'AIAgent', name: 'AIAgent', collection: true },
      },
    },
    writes: [
      'POST /am/json/realms/root/realms/alpha/realm-config/agents',
      'POST /am/json/realms/root/realms/bravo/realm-config/agents',
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/AIAgent/ai-alpha',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/AIAgent/ai-bravo',
    ],
    links: [
      [
        'realms/alpha',
        [
          'POST /am/json/realms/root/realms/bravo/realm-config/agents',
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/AIAgent/ai-bravo',
        ],
      ],
    ],
  },
  agents: {
    args: ['agents'],
    files: {
      'realms/alpha/realm-config/agents/WebAgent/web-alpha.json': {
        _id: 'web-alpha',
        _type: { _id: 'WebAgent', name: 'WebAgent', collection: true },
      },
      'realms/bravo/realm-config/agents/WebAgent/web-bravo.json': {
        _id: 'web-bravo',
        _type: { _id: 'WebAgent', name: 'WebAgent', collection: true },
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/WebAgent/web-alpha',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/WebAgent/web-bravo',
    ],
    links: [
      [
        'realms/alpha',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/WebAgent/web-bravo',
        ],
      ],
      [
        'realms/alpha/realm-config/agents',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/WebAgent/web-bravo',
        ],
      ],
    ],
  },
  'oauth2-agents': {
    args: ['oauth2-agents'],
    files: {
      'realms/alpha/realm-config/agents/WebAgent/web-alpha.json': {
        _id: 'web-alpha',
        _type: { _id: 'WebAgent', name: 'WebAgent', collection: true },
      },
      'realms/bravo/realm-config/agents/WebAgent/web-bravo.json': {
        _id: 'web-bravo',
        _type: { _id: 'WebAgent', name: 'WebAgent', collection: true },
      },
      'realms/alpha/realm-config/agents/OAuth2Client/client-alpha.json': {
        _id: 'client-alpha',
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
      'realms/bravo/realm-config/agents/OAuth2Client/client-bravo.json': {
        _id: 'client-bravo',
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/client-alpha',
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/WebAgent/web-alpha',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/client-bravo',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/WebAgent/web-bravo',
    ],
    links: [
      [
        'realms/alpha',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/client-bravo',
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/WebAgent/web-bravo',
        ],
      ],
    ],
  },
  'org-privileges': {
    args: ['org-privileges'],
    files: {
      'org-privileges/privilegeAssignments.json': {
        _id: 'privilegeAssignments',
        assignments: [],
      },
    },
    writes: ['PUT /openidm/config/privilegeAssignments'],
    links: [['org-privileges', []]],
  },
  'password-policy': {
    args: ['password-policy'],
    files: {
      'realms/alpha/password-policy/alpha_user-password-policy.json': {
        _id: 'fieldPolicy/alpha_user',
        type: 'password-policy',
        validator: [],
      },
      'realms/bravo/password-policy/bravo_user-password-policy.json': {
        _id: 'fieldPolicy/bravo_user',
        type: 'password-policy',
        validator: [],
      },
    },
    writes: [
      'PUT /openidm/config/fieldPolicy/alpha_user',
      'PUT /openidm/config/fieldPolicy/bravo_user',
    ],
    links: [
      [
        'realms/alpha/password-policy',
        ['PUT /openidm/config/fieldPolicy/bravo_user'],
      ],
    ],
  },
  raw: {
    args: ['raw'],
    files: {
      'raw/openidm/config/cluster.json': { _id: 'cluster', enabled: true },
    },
    writes: ['PUT /openidm/config/cluster'],
    links: [
      ['raw', []],
      ['raw/openidm', []],
      ['raw/openidm/config/cluster.json', []],
    ],
  },
  'remote-proxies': {
    args: ['remote-proxies'],
    files: {
      'remote-proxies/p1.json': {
        _id: 'external.idm/p1',
        authType: 'bearer',
        enabled: false,
        instanceUrl: 'https://&{esv.example.proxy.host}/openidm/',
        clientId: 'proxy',
        clientSecret: '&{esv.example.proxy}',
        tokenEndpoint:
          'https://&{esv.example.proxy.host}/am/oauth2/access_token',
      },
    },
    writes: ['PUT /openidm/config/external.idm/p1'],
    links: [['remote-proxies', []]],
  },
  'remote-servers': {
    args: ['remote-servers'],
    files: {
      'sync/rcs/provisioner.openicf.connectorinfoprovider.json': {
        _id: 'provisioner.openicf.connectorinfoprovider',
        connectorsLocation: 'connectors',
      },
    },
    writes: ['PUT /openidm/config/provisioner.openicf.connectorinfoprovider'],
    links: [['sync/rcs', []]],
  },
  saml: {
    args: ['saml'],
    files: {
      'realms/alpha/realm-config/saml/hosted/test-IDP.json': {
        config: {
          _id: 'dGVzdC1JRFA',
          entityId: 'test-IDP',
          identityProvider: {},
        },
        metadata: '<EntityDescriptor entityID="test-IDP"/>',
      },
      'realms/alpha/realm-config/saml/remote/test-SP.json': {
        config: { _id: 'dGVzdC1TUA', entityId: 'test-SP', serviceProvider: {} },
        metadata: '<EntityDescriptor entityID="test-SP"/>',
      },
      'realms/alpha/realm-config/saml/COT/FR_COT.json': {
        _id: 'FR_COT',
        _type: {
          _id: 'circlesoftrust',
          collection: true,
          name: 'Circle of Trust',
        },
        status: 'active',
        trustedProviders: ['test-IDP|saml2'],
      },
      'realms/bravo/realm-config/saml/hosted/test-IDP.json': {
        config: {
          _id: 'dGVzdC1JRFA',
          entityId: 'test-IDP',
          identityProvider: {},
        },
        metadata: '<EntityDescriptor entityID="test-IDP"/>',
      },
      'realms/bravo/realm-config/saml/remote/test-SP.json': {
        config: { _id: 'dGVzdC1TUA', entityId: 'test-SP', serviceProvider: {} },
        metadata: '<EntityDescriptor entityID="test-SP"/>',
      },
      'realms/bravo/realm-config/saml/COT/FR_COT.json': {
        _id: 'FR_COT',
        _type: {
          _id: 'circlesoftrust',
          collection: true,
          name: 'Circle of Trust',
        },
        status: 'active',
        trustedProviders: ['test-IDP|saml2'],
      },
    },
    writes: [
      'POST /am/json/realms/root/realms/alpha/realm-config/federation/circlesoftrust/',
      'POST /am/json/realms/root/realms/alpha/realm-config/saml2/hosted/',
      'POST /am/json/realms/root/realms/alpha/realm-config/saml2/remote/',
      'POST /am/json/realms/root/realms/bravo/realm-config/federation/circlesoftrust/',
      'POST /am/json/realms/root/realms/bravo/realm-config/saml2/hosted/',
      'POST /am/json/realms/root/realms/bravo/realm-config/saml2/remote/',
      'PUT /am/json/realms/root/realms/alpha/realm-config/saml2/remote/dGVzdC1TUA',
      'PUT /am/json/realms/root/realms/bravo/realm-config/saml2/remote/dGVzdC1TUA',
    ],
    links: [
      [
        'realms/alpha',
        [
          'POST /am/json/realms/root/realms/bravo/realm-config/federation/circlesoftrust/',
          'POST /am/json/realms/root/realms/bravo/realm-config/saml2/hosted/',
          'POST /am/json/realms/root/realms/bravo/realm-config/saml2/remote/',
          'PUT /am/json/realms/root/realms/bravo/realm-config/saml2/remote/dGVzdC1TUA',
        ],
      ],
      [
        'realms/alpha/realm-config/saml',
        [
          'POST /am/json/realms/root/realms/bravo/realm-config/federation/circlesoftrust/',
          'POST /am/json/realms/root/realms/bravo/realm-config/saml2/hosted/',
          'POST /am/json/realms/root/realms/bravo/realm-config/saml2/remote/',
          'PUT /am/json/realms/root/realms/bravo/realm-config/saml2/remote/dGVzdC1TUA',
        ],
      ],
      [
        'realms/alpha/realm-config/saml/COT',
        [
          'POST /am/json/realms/root/realms/alpha/realm-config/saml2/hosted/',
          'POST /am/json/realms/root/realms/alpha/realm-config/saml2/remote/',
          'POST /am/json/realms/root/realms/bravo/realm-config/federation/circlesoftrust/',
          'POST /am/json/realms/root/realms/bravo/realm-config/saml2/hosted/',
          'POST /am/json/realms/root/realms/bravo/realm-config/saml2/remote/',
          'PUT /am/json/realms/root/realms/alpha/realm-config/saml2/remote/dGVzdC1TUA',
          'PUT /am/json/realms/root/realms/bravo/realm-config/saml2/remote/dGVzdC1TUA',
        ],
      ],
    ],
  },
  schedules: {
    args: ['schedules'],
    files: {
      'schedules/sch1/sch1.json': {
        _id: 'schedule/sch1',
        enabled: false,
        persisted: true,
        type: 'cron',
        schedule: '0 0 * * * ?',
        invokeService: 'script',
        invokeContext: { script: { type: 'text/javascript', file: 'sch1.js' } },
      },
      'schedules/sch1/sch1.js': 'var y = 2;',
    },
    writes: ['PUT /openidm/config/schedule/sch1'],
    links: [['schedules', []]],
  },
  scripts: {
    args: ['scripts'],
    files: {
      'realms/alpha/scripts/scripts-config/s1.json': {
        _id: 's1-alpha',
        name: 's1-alpha',
        context: 'AUTHENTICATION_TREE_DECISION_NODE',
        language: 'JAVASCRIPT',
        script: {
          file: 'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js',
        },
      },
      'realms/alpha/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js':
        'outcome = "true";',
      'realms/bravo/scripts/scripts-config/s1.json': {
        _id: 's1-bravo',
        name: 's1-bravo',
        context: 'AUTHENTICATION_TREE_DECISION_NODE',
        language: 'JAVASCRIPT',
        script: {
          file: 'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js',
        },
      },
      'realms/bravo/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js':
        'outcome = "true";',
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/scripts/s1-alpha',
      'PUT /am/json/realms/root/realms/bravo/scripts/s1-bravo',
    ],
    links: [
      [
        'realms/alpha/scripts',
        ['PUT /am/json/realms/root/realms/bravo/scripts/s1-bravo'],
      ],
    ],
  },
  'secret-mappings': {
    args: ['secret-mappings'],
    files: {
      'realms/alpha/secret-mappings/am.services.example.json': {
        _id: 'am.services.example',
        secretId: 'am.services.example',
        aliases: ['esv-example'],
      },
      'realms/bravo/secret-mappings/am.services.example.json': {
        _id: 'am.services.example',
        secretId: 'am.services.example',
        aliases: ['esv-example'],
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
      'PUT /am/json/realms/root/realms/bravo/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
    ],
    links: [
      [
        'realms/alpha/secret-mappings',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
        ],
      ],
    ],
  },
  secrets: {
    args: ['secrets'],
    files: {
      'esvs/secrets/esv-s.json': {
        _id: 'esv-s',
        description: 'd',
        encoding: 'generic',
        useInPlaceholders: true,
        versions: [{ valueBase64: 'YQ==', status: 'ENABLED', version: '1' }],
      },
    },
    writes: ['PUT /environment/secrets/esv-s'],
    links: [
      ['esvs', []],
      ['esvs/secrets', []],
    ],
  },
  'service-objects': {
    args: ['service-objects'],
    files: {
      'service-objects/user/test.json': {
        _id: '8ce6f2da-c02c-43e3-9689-7d9b10254f49',
        mail: 'test@example.com',
        sn: 'user',
        userName: 'test',
      },
    },
    writes: ['PUT /openidm/managed/user/<id>'],
    links: [['service-objects', []]],
  },
  services: {
    args: ['services'],
    files: {
      'realms/alpha/services/baseurl.json': {
        _id: 'baseurl',
        _type: { _id: 'baseurl', name: 'Base URL Source', collection: false },
        source: 'REQUEST_VALUES',
      },
      'realms/bravo/services/baseurl.json': {
        _id: 'baseurl',
        _type: { _id: 'baseurl', name: 'Base URL Source', collection: false },
        source: 'REQUEST_VALUES',
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/services/baseurl',
      'PUT /am/json/realms/root/realms/bravo/realm-config/services/baseurl',
    ],
    links: [
      [
        'realms/alpha',
        ['PUT /am/json/realms/root/realms/bravo/realm-config/services/baseurl'],
      ],
      [
        'realms/alpha/services',
        ['PUT /am/json/realms/root/realms/bravo/realm-config/services/baseurl'],
      ],
    ],
  },
  telemetry: {
    args: ['telemetry'],
    files: {
      'telemetry/otlp/test-otlp.json': {
        id: 'test-otlp',
        endpoint: 'https://example.com:4317',
        encoding: 'JSON',
        type: 'HTTP',
        sources: ['am-activity'],
      },
      'telemetry/splunk/test-splunk.json': {
        id: 'test-splunk',
        endpoint: 'https://example.com:8088',
        token: '',
        index: 'main',
      },
    },
    writes: [
      'PUT /environment/telemetry/otlp/test-otlp',
      'PUT /environment/telemetry/splunk/test-splunk',
    ],
    links: [
      ['telemetry', []],
      ['telemetry/otlp', ['PUT /environment/telemetry/splunk/test-splunk']],
    ],
  },
  'terms-and-conditions': {
    args: ['terms-and-conditions'],
    files: {
      'terms-conditions/terms-conditions.json': {
        _id: 'selfservice.terms',
        active: '0.1',
        versions: [
          {
            version: '0.1',
            termsTranslations: { en: { file: '0.1/en.html' } },
          },
        ],
      },
      'terms-conditions/0.1/en.html': '<p>terms</p>',
    },
    writes: ['PUT /openidm/config/selfservice.terms'],
    links: [['terms-conditions', []]],
  },
  themes: {
    args: ['themes'],
    files: {
      'realms/alpha/themes/Default/Default.json': {
        _id: 'default',
        name: 'Default',
        isDefault: true,
      },
      'realms/bravo/themes/Default/Default.json': {
        _id: 'default',
        name: 'Default',
        isDefault: true,
      },
    },
    writes: [
      'PUT /openidm/config/ui/themerealm',
      'PUT /openidm/config/ui/themerealm',
    ],
    links: [
      ['realms/alpha', ['PUT /openidm/config/ui/themerealm']],
      ['realms/alpha/themes', ['PUT /openidm/config/ui/themerealm']],
    ],
  },
  'ui-config': {
    args: ['ui-config'],
    files: {
      'ui/ui-configuration.json': {
        _id: 'ui/configuration',
        configuration: { lang: 'en' },
      },
    },
    writes: ['PUT /openidm/config/ui/configuration'],
    links: [['ui', []]],
  },
  variables: {
    args: ['variables'],
    fake: { variableStore: [] },
    files: {
      'esvs/variables/esv-a.json': {
        _id: 'esv-a',
        expressionType: 'string',
        valueBase64: 'YQ==',
        description: '',
      },
    },
    writes: ['PUT /environment/variables/esv-a'],
    links: [['esvs/variables', []]],
  },
  applications: {
    args: ['applications'],
    fake: {
      managedObjects: { alpha_application: [], bravo_application: [] },
      managedObjectsStore: true,
    },
    files: {
      'realms/alpha/applications/Zion Portal/application.json': {
        name: 'Zion Portal',
        description: 'Sign in at the portal',
        url: '',
        icon: '',
        templateName: 'web',
        templateVersion: '1.0',
        uiConfig: {},
        mappingNames: [],
        ssoEntities: { oidcId: 'zion-portal' },
      },
      'realms/alpha/applications/Zion Portal/oauth2-client.json': {
        _id: 'zion-portal',
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
      'realms/bravo/applications/Zion Portal/application.json': {
        name: 'Zion Portal',
        description: 'Sign in at the portal',
        url: '',
        icon: '',
        templateName: 'web',
        templateVersion: '1.0',
        uiConfig: {},
        mappingNames: [],
        ssoEntities: { oidcId: 'zion-portal' },
      },
      'realms/bravo/applications/Zion Portal/oauth2-client.json': {
        _id: 'zion-portal',
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/zion-portal',
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/zion-portal',
      'PUT /openidm/managed/alpha_application/<id>',
      'PUT /openidm/managed/bravo_application/<id>',
    ],
    links: [
      [
        'realms/alpha',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/zion-portal',
          'PUT /openidm/managed/bravo_application/<id>',
        ],
      ],
      [
        'realms/alpha/applications',
        [
          'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/zion-portal',
          'PUT /openidm/managed/bravo_application/<id>',
        ],
      ],
    ],
  },
  'all-static': {
    args: ['all-static', '-y'],
    files: {
      'access-config/access.json': {
        _id: 'access',
        configs: [
          { pattern: 'info/*', roles: '*', methods: 'read', actions: '*' },
        ],
      },
      'audit/audit.json': { _id: 'audit', auditServiceConfig: {} },
      'sync/connectors/c1.json': {
        _id: 'provisioner.openicf/c1',
        name: 'c1',
        connectorRef: {
          connectorName: 'x',
          bundleName: 'y',
          bundleVersion: '1',
        },
        configurationProperties: {},
      },
      'sync/mappings/m1/m1.json': {
        name: 'm1',
        source: 'managed/alpha_user',
        target: 'system/c1/account',
        properties: [],
      },
      'cookie-domains/cookie-domains.json': { domains: ['example.com'] },
      'cors/cors-config.json': {
        idmCorsConfig: {
          _id: 'servletfilter/cors',
          classPathURLs: [],
          filterClass: 'x',
          initParams: {},
          urlPatterns: ['/*'],
        },
        corsServiceGlobal: {
          _id: '',
          _type: {
            _id: 'CorsService',
            collection: false,
            name: 'CORS Service',
          },
          enabled: true,
        },
        corsServices: [
          {
            _id: 'c1',
            _type: {
              _id: 'configuration',
              collection: true,
              name: 'Cors Configuration',
            },
            acceptedOrigins: [],
            enabled: false,
          },
        ],
      },
      'csp/csp.json': {
        enforced: { active: false, directives: {} },
        'report-only': {
          active: true,
          directives: { 'frame-ancestors': ["'self'"] },
        },
      },
      'custom-nodes/nodes/n1/n1.json': {
        _id: 'n1',
        displayName: 'n1',
        script: { file: 'n1.js' },
      },
      'custom-nodes/nodes/n1/n1.js': 'outcome = "true";',
      'email-provider/external.email.json': {
        _id: 'external.email',
        host: 'smtp.example.com',
        port: 25,
      },
      'email-templates/t1/t1.json': {
        _id: 'emailTemplate/t1',
        enabled: true,
        defaultLocale: 'en',
        displayName: 't1',
        message: { en: { file: 't1.en.md' } },
      },
      'email-templates/t1/t1.en.md': 'hello',
      'endpoints/e1/e1.json': {
        _id: 'endpoint/e1',
        context: 'endpoint/e1',
        type: 'text/javascript',
        file: 'e1.js',
      },
      'endpoints/e1/e1.js': 'var x = 1;',
      'kba/selfservice.kba.json': {
        _id: 'selfservice.kba',
        minimumAnswersToDefine: 1,
        questions: { 1: { en: 'q' } },
      },
      'locales/fr.json': { _id: 'uilocale/fr', admin: {} },
      'managed-objects/alpha_user/alpha_user.json': {
        name: 'alpha_user',
        schema: { type: 'object', properties: {} },
      },
      'org-privileges/privilegeAssignments.json': {
        _id: 'privilegeAssignments',
        assignments: [],
      },
      'remote-proxies/p1.json': {
        _id: 'external.idm/p1',
        authType: 'bearer',
        enabled: false,
        instanceUrl: 'https://&{esv.example.proxy.host}/openidm/',
        clientId: 'proxy',
        clientSecret: '&{esv.example.proxy}',
        tokenEndpoint:
          'https://&{esv.example.proxy.host}/am/oauth2/access_token',
      },
      'sync/rcs/provisioner.openicf.connectorinfoprovider.json': {
        _id: 'provisioner.openicf.connectorinfoprovider',
        connectorsLocation: 'connectors',
      },
      'schedules/sch1/sch1.json': {
        _id: 'schedule/sch1',
        enabled: false,
        persisted: true,
        type: 'cron',
        schedule: '0 0 * * * ?',
        invokeService: 'script',
        invokeContext: { script: { type: 'text/javascript', file: 'sch1.js' } },
      },
      'schedules/sch1/sch1.js': 'var y = 2;',
      'terms-conditions/terms-conditions.json': {
        _id: 'selfservice.terms',
        active: '0.1',
        versions: [
          {
            version: '0.1',
            termsTranslations: { en: { file: '0.1/en.html' } },
          },
        ],
      },
      'terms-conditions/0.1/en.html': '<p>terms</p>',
      'ui/ui-configuration.json': {
        _id: 'ui/configuration',
        configuration: { lang: 'en' },
      },
      'realms/alpha/password-policy/alpha_user-password-policy.json': {
        _id: 'fieldPolicy/alpha_user',
        type: 'password-policy',
        validator: [],
      },
      'realms/alpha/themes/Default/Default.json': {
        _id: 'default',
        name: 'Default',
        isDefault: true,
      },
      'realms/alpha/secret-mappings/am.services.example.json': {
        _id: 'am.services.example',
        secretId: 'am.services.example',
        aliases: ['esv-example'],
      },
      'realms/alpha/scripts/scripts-config/s1.json': {
        _id: 's1-alpha',
        name: 's1-alpha',
        context: 'AUTHENTICATION_TREE_DECISION_NODE',
        language: 'JAVASCRIPT',
        script: {
          file: 'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js',
        },
      },
      'realms/alpha/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js':
        'outcome = "true";',
      'realms/alpha/realm-config/authentication.json': {
        _id: '',
        _type: { _id: 'EMPTY', collection: false, name: 'Core' },
        core: { adminAuthModule: 'Login' },
      },
      'realms/alpha/services/baseurl.json': {
        _id: 'baseurl',
        _type: { _id: 'baseurl', name: 'Base URL Source', collection: false },
        source: 'REQUEST_VALUES',
      },
      'realms/alpha/journeys/j1/j1.json': {
        _id: 'j1',
        entryNodeId: 'n1',
        nodes: {
          n1: {
            displayName: 'n1',
            nodeType: 'UsernameCollectorNode',
            x: 0,
            y: 0,
            connections: {},
          },
        },
        staticNodes: {},
      },
      'realms/alpha/journeys/j1/nodes/n1.json': {
        _id: 'n1',
        _type: { _id: 'UsernameCollectorNode' },
      },
      'realms/bravo/password-policy/bravo_user-password-policy.json': {
        _id: 'fieldPolicy/bravo_user',
        type: 'password-policy',
        validator: [],
      },
      'realms/bravo/themes/Default/Default.json': {
        _id: 'default',
        name: 'Default',
        isDefault: true,
      },
      'realms/bravo/secret-mappings/am.services.example.json': {
        _id: 'am.services.example',
        secretId: 'am.services.example',
        aliases: ['esv-example'],
      },
      'realms/bravo/scripts/scripts-config/s1.json': {
        _id: 's1-bravo',
        name: 's1-bravo',
        context: 'AUTHENTICATION_TREE_DECISION_NODE',
        language: 'JAVASCRIPT',
        script: {
          file: 'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js',
        },
      },
      'realms/bravo/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/s1.js':
        'outcome = "true";',
      'realms/bravo/realm-config/authentication.json': {
        _id: '',
        _type: { _id: 'EMPTY', collection: false, name: 'Core' },
        core: { adminAuthModule: 'Login' },
      },
      'realms/bravo/services/baseurl.json': {
        _id: 'baseurl',
        _type: { _id: 'baseurl', name: 'Base URL Source', collection: false },
        source: 'REQUEST_VALUES',
      },
      'realms/bravo/journeys/j1/j1.json': {
        _id: 'j1',
        entryNodeId: 'n1',
        nodes: {
          n1: {
            displayName: 'n1',
            nodeType: 'UsernameCollectorNode',
            x: 0,
            y: 0,
            connections: {},
          },
        },
        staticNodes: {},
      },
      'realms/bravo/journeys/j1/nodes/n1.json': {
        _id: 'n1',
        _type: { _id: 'UsernameCollectorNode' },
      },
    },
    writes: [
      'POST /am/json/node-designer/node-type',
      'PUT /am/json/global-config/services/CorsService',
      'PUT /am/json/global-config/services/CorsService/configuration/c1',
      'PUT /am/json/realms/root/realms/alpha/realm-config/authentication',
      'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
      'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees/j1',
      'PUT /am/json/realms/root/realms/alpha/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
      'PUT /am/json/realms/root/realms/alpha/realm-config/services/baseurl',
      'PUT /am/json/realms/root/realms/alpha/scripts/s1-alpha',
      'PUT /am/json/realms/root/realms/bravo/realm-config/authentication',
      'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
      'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/trees/j1',
      'PUT /am/json/realms/root/realms/bravo/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
      'PUT /am/json/realms/root/realms/bravo/realm-config/services/baseurl',
      'PUT /am/json/realms/root/realms/bravo/scripts/s1-bravo',
      'PUT /environment/content-security-policy/enforced',
      'PUT /environment/content-security-policy/report-only',
      'PUT /environment/cookie-domains',
      'PUT /openidm/config/access',
      'PUT /openidm/config/audit',
      'PUT /openidm/config/emailTemplate/t1',
      'PUT /openidm/config/endpoint/e1',
      'PUT /openidm/config/external.email',
      'PUT /openidm/config/external.idm/p1',
      'PUT /openidm/config/fieldPolicy/alpha_user',
      'PUT /openidm/config/fieldPolicy/bravo_user',
      'PUT /openidm/config/managed',
      'PUT /openidm/config/privilegeAssignments',
      'PUT /openidm/config/provisioner.openicf.connectorinfoprovider',
      'PUT /openidm/config/provisioner.openicf/c1',
      'PUT /openidm/config/schedule/sch1',
      'PUT /openidm/config/selfservice.kba',
      'PUT /openidm/config/selfservice.terms',
      'PUT /openidm/config/servletfilter/cors',
      'PUT /openidm/config/sync',
      'PUT /openidm/config/ui/configuration',
      'PUT /openidm/config/ui/themerealm',
      'PUT /openidm/config/ui/themerealm',
      'PUT /openidm/config/uilocale/fr',
    ],
    links: [
      [
        'kba',
        [
          'POST /am/json/node-designer/node-type',
          'PUT /am/json/global-config/services/CorsService',
          'PUT /am/json/global-config/services/CorsService/configuration/c1',
          'PUT /am/json/realms/root/realms/alpha/realm-config/authentication',
          'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
          'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees/j1',
          'PUT /am/json/realms/root/realms/alpha/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
          'PUT /am/json/realms/root/realms/alpha/realm-config/services/baseurl',
          'PUT /am/json/realms/root/realms/alpha/scripts/s1-alpha',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/trees/j1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
          'PUT /am/json/realms/root/realms/bravo/realm-config/services/baseurl',
          'PUT /am/json/realms/root/realms/bravo/scripts/s1-bravo',
          'PUT /environment/content-security-policy/enforced',
          'PUT /environment/content-security-policy/report-only',
          'PUT /environment/cookie-domains',
          'PUT /openidm/config/access',
          'PUT /openidm/config/audit',
          'PUT /openidm/config/emailTemplate/t1',
          'PUT /openidm/config/endpoint/e1',
          'PUT /openidm/config/external.email',
          'PUT /openidm/config/external.idm/p1',
          'PUT /openidm/config/fieldPolicy/alpha_user',
          'PUT /openidm/config/fieldPolicy/bravo_user',
          'PUT /openidm/config/managed',
          'PUT /openidm/config/privilegeAssignments',
          'PUT /openidm/config/provisioner.openicf.connectorinfoprovider',
          'PUT /openidm/config/provisioner.openicf/c1',
          'PUT /openidm/config/schedule/sch1',
          'PUT /openidm/config/selfservice.terms',
          'PUT /openidm/config/servletfilter/cors',
          'PUT /openidm/config/sync',
          'PUT /openidm/config/ui/configuration',
          'PUT /openidm/config/ui/themerealm',
          'PUT /openidm/config/ui/themerealm',
          'PUT /openidm/config/uilocale/fr',
        ],
      ],
      [
        'sync',
        [
          'POST /am/json/node-designer/node-type',
          'PUT /am/json/global-config/services/CorsService',
          'PUT /am/json/global-config/services/CorsService/configuration/c1',
          'PUT /am/json/realms/root/realms/alpha/realm-config/authentication',
          'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
          'PUT /am/json/realms/root/realms/alpha/realm-config/authentication/authenticationtrees/trees/j1',
          'PUT /am/json/realms/root/realms/alpha/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
          'PUT /am/json/realms/root/realms/alpha/realm-config/services/baseurl',
          'PUT /am/json/realms/root/realms/alpha/scripts/s1-alpha',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/trees/j1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
          'PUT /am/json/realms/root/realms/bravo/realm-config/services/baseurl',
          'PUT /am/json/realms/root/realms/bravo/scripts/s1-bravo',
          'PUT /environment/content-security-policy/enforced',
          'PUT /environment/content-security-policy/report-only',
          'PUT /environment/cookie-domains',
          'PUT /openidm/config/access',
          'PUT /openidm/config/audit',
          'PUT /openidm/config/emailTemplate/t1',
          'PUT /openidm/config/endpoint/e1',
          'PUT /openidm/config/external.email',
          'PUT /openidm/config/external.idm/p1',
          'PUT /openidm/config/fieldPolicy/alpha_user',
          'PUT /openidm/config/fieldPolicy/bravo_user',
          'PUT /openidm/config/managed',
          'PUT /openidm/config/privilegeAssignments',
          'PUT /openidm/config/schedule/sch1',
          'PUT /openidm/config/selfservice.kba',
          'PUT /openidm/config/selfservice.terms',
          'PUT /openidm/config/servletfilter/cors',
          'PUT /openidm/config/ui/configuration',
          'PUT /openidm/config/ui/themerealm',
          'PUT /openidm/config/ui/themerealm',
          'PUT /openidm/config/uilocale/fr',
        ],
      ],
      [
        'realms/alpha/journeys/j1',
        [
          'POST /am/json/node-designer/node-type',
          'PUT /am/json/global-config/services/CorsService',
          'PUT /am/json/global-config/services/CorsService/configuration/c1',
          'PUT /am/json/realms/root/realms/alpha/realm-config/authentication',
          'PUT /am/json/realms/root/realms/alpha/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
          'PUT /am/json/realms/root/realms/alpha/realm-config/services/baseurl',
          'PUT /am/json/realms/root/realms/alpha/scripts/s1-alpha',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/nodes/UsernameCollectorNode/n1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/authentication/authenticationtrees/trees/j1',
          'PUT /am/json/realms/root/realms/bravo/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/am.services.example',
          'PUT /am/json/realms/root/realms/bravo/realm-config/services/baseurl',
          'PUT /am/json/realms/root/realms/bravo/scripts/s1-bravo',
          'PUT /environment/content-security-policy/enforced',
          'PUT /environment/content-security-policy/report-only',
          'PUT /environment/cookie-domains',
          'PUT /openidm/config/access',
          'PUT /openidm/config/audit',
          'PUT /openidm/config/emailTemplate/t1',
          'PUT /openidm/config/endpoint/e1',
          'PUT /openidm/config/external.email',
          'PUT /openidm/config/external.idm/p1',
          'PUT /openidm/config/fieldPolicy/alpha_user',
          'PUT /openidm/config/fieldPolicy/bravo_user',
          'PUT /openidm/config/managed',
          'PUT /openidm/config/privilegeAssignments',
          'PUT /openidm/config/provisioner.openicf.connectorinfoprovider',
          'PUT /openidm/config/provisioner.openicf/c1',
          'PUT /openidm/config/schedule/sch1',
          'PUT /openidm/config/selfservice.kba',
          'PUT /openidm/config/selfservice.terms',
          'PUT /openidm/config/servletfilter/cors',
          'PUT /openidm/config/sync',
          'PUT /openidm/config/ui/configuration',
          'PUT /openidm/config/ui/themerealm',
          'PUT /openidm/config/ui/themerealm',
          'PUT /openidm/config/uilocale/fr',
        ],
      ],
    ],
  },
  'config-import': {
    command: ['config', 'import', '-A'],
    args: [],
    files: {
      'global/emailTemplate/welcome.template.email.json': {
        emailTemplate: {
          welcome: {
            _id: 'emailTemplate/welcome',
            enabled: true,
            defaultLocale: 'en',
          },
        },
      },
      'realm/root-alpha/script/s1.script.json': {
        script: {
          s1: {
            _id: 's1',
            name: 's1',
            language: 'JAVASCRIPT',
            context: 'AUTHENTICATION_TREE_DECISION_NODE',
            script: ['outcome = "true";'],
          },
        },
      },
      'realm/root-bravo/script/s2.script.json': {
        script: {
          s2: {
            _id: 's2',
            name: 's2',
            language: 'JAVASCRIPT',
            context: 'AUTHENTICATION_TREE_DECISION_NODE',
            script: ['outcome = "true";'],
          },
        },
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/alpha/scripts/s1',
      'PUT /am/json/realms/root/realms/bravo/scripts/s2',
      'PUT /openidm/config/emailTemplate/welcome',
    ],
    links: [
      ['global', []],
      ['realm', []],
      ['realm/root-alpha', []],
    ],
  },
  'owned-client': {
    args: ['oauth-clients'],
    files: {
      'frodo-config-manager.json': {
        applications: 'folders',
        formatVersion: 1,
      },
      'realms/alpha/realm-config/agents/OAuth2Client/client-alpha.json': {
        _id: 'client-alpha',
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
      'realms/bravo/realm-config/agents/OAuth2Client/client-bravo.json': {
        _id: 'client-bravo',
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
      'realms/alpha/applications/Zion Portal/application.json': {
        name: 'Zion Portal',
        ssoEntities: { oidcId: 'client-alpha' },
        connectorId: 'c1',
        mappingNames: ['m1'],
      },
    },
    writes: [
      'PUT /am/json/realms/root/realms/bravo/realm-config/agents/OAuth2Client/client-bravo',
    ],
  },
  'named-telemetry': {
    args: ['telemetry', '-i', 'test-otlp', '-c', 'otlp'],
    files: {
      'telemetry/otlp/test-otlp.json': {
        id: 'test-otlp',
        endpoint: 'https://example.com:4317',
        encoding: 'JSON',
        type: 'HTTP',
        sources: ['am-activity'],
      },
    },
    writes: ['PUT /environment/telemetry/otlp/test-otlp'],
  },
};
