import os from 'os';
import { defineTypeTable } from '../utils/ConfigTypeTable.js';
import { ignoresCase } from './FsFileSetFixtures.js';

/**
 * `config pull apps`, `config push apps` and `config migrate apps`, driven as the real CLI of this checkout against a fake tenant (the
 * table runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). A scenario
 * is one run of one command: its snapshot holds the exit code, the requests that reached the tenant in the order in which they arrived
 * (login left out), the bodies of the writes, the files that the run wrote, and what the command printed.
 *
 * The scenarios were recorded on the code that existed before `apps` used the library's file-set functions of the applications. The
 * pull request that moved it re-recorded the rows that changed; the difference between the snapshot of that commit and the one
 * before it is the differential of the move. A comment `changed by the move` above a scenario names what changed for it.
 *
 * The tenant holds in `world` the application records of each realm (with their members, owners and roles, which no file may hold),
 * their OAuth2 clients, the SAML configuration (see `test/utils/FakeAmSaml.mjs`), the IDM configuration with the connectors and the
 * mappings, and the scripts. All names and values are sample data; a value in angle brackets stands for a secret.
 */

// a pull onto a folder of another spelling meets it only on a disk that ignores case (the default disk of macOS and Windows)
const FOLDS = ignoresCase(os.tmpdir());

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const b64 = (text) => Buffer.from(text).toString('base64');

const IDP = 'urn:matrix:idp';
const SP = 'https://sp.matrix.example.com/saml';
const PARTNER = 'urn:partner:idp';

// ---------------------------------------------------------------------------------------------------------------------------
// the tenant
// ---------------------------------------------------------------------------------------------------------------------------

/** An application record as IDM holds it, with data of who has access that a pull and a push leave alone. */
const app = (_id, name, more = {}) => ({
  _id,
  name,
  description: '',
  authoritative: false,
  icon: '',
  templateName: 'web',
  templateVersion: '1.0',
  url: '',
  uiConfig: {},
  mappingNames: [],
  ssoEntities: {},
  members: [{ _ref: 'managed/alpha_user/someone' }],
  owners: [{ _ref: 'managed/alpha_user/somebody' }],
  roles: [{ _ref: 'managed/alpha_role/staff' }],
  ...more,
});

const PORTAL = () =>
  app('portal-id', 'Zion Portal', {
    description: 'Sign in ${at} the portal',
    ssoEntities: { oidcId: 'zion-portal' },
  });
const MOBILE = () =>
  app('mobile-id', 'Zion Mobile', {
    templateName: 'native',
    ssoEntities: { oidcId: 'zion-mobile' },
  });
const FEDERATION = () =>
  app('federation-id', 'Matrix Federation', {
    templateName: 'saml',
    ssoEntities: {
      idpPrivateId: b64(IDP),
      spPrivateId: b64(SP),
      idpLocation: 'hosted',
      spLocation: 'remote',
    },
  });
const PARTNERAPP = () =>
  app('partner-id', 'Matrix Partner', {
    templateName: 'saml',
    ssoEntities: { idpPrivateId: b64(PARTNER) },
  });
const HR = () =>
  app('hr-id', 'Zion HR', {
    templateName: 'scripted.rest',
    connectorId: 'ZionHR',
    mappingNames: [
      'systemZionHR_user_managedAlpha_user',
      'managedAlpha_user_systemZionHR',
    ],
  });
const PAYROLL = () =>
  app('payroll-id', 'Zion Payroll', {
    templateName: 'scripted.rest',
    connectorId: 'ZionHR',
  });
const WIKI = () =>
  app('wiki-id', 'Zion Wiki', {
    templateName: 'bookmark',
    url: 'https://wiki.zion.example.com',
  });

const PRIVATE_JWKS = {
  keys: [{ kty: 'RSA', n: 'modulus', e: 'AQAB', d: '<private exponent>' }],
};

const client = (_id, clientType, more = {}) => ({
  _id,
  coreOAuth2ClientConfig: {
    clientType,
    userpassword: null,
    redirectionUris: [`https://${_id}.example.com/callback`],
    scopes: ['openid'],
  },
  advancedOAuth2ClientConfig: {
    descriptions: ['Zion ${not-a-placeholder}'],
    grantTypes: ['authorization_code'],
  },
  ...more,
});
const clients = () => [
  client('zion-portal', 'Confidential', {
    overrideOAuth2ClientConfig: {
      accessTokenModificationScript: 'claims-script',
      oidcClaimsScript: '[Empty]',
    },
  }),
  client('zion-mobile', 'Public', {
    overrideOAuth2ClientConfig: {
      accessTokenModificationScript: 'claims-script',
      oidcClaimsScript: 'default-script',
    },
  }),
];

const script = (_id, name, context, text, more = {}) => ({
  _id,
  name,
  context,
  text,
  ...more,
});
const scripts = () => [
  script(
    'claims-script',
    'Zion Claims',
    'OAUTH2_ACCESS_TOKEN_MODIFICATION',
    'var lib = require("zion-lib");\nlib.claims("${scope}");'
  ),
  script('lib-script', 'zion-lib', 'LIBRARY', 'exports.claims = () => {};'),
  script(
    'attributes-script',
    'Matrix Attributes',
    'SAML2_IDP_ATTRIBUTE_MAPPER',
    '// attributes'
  ),
  script('groovy-script', 'Partner Adapter', 'SAML2_IDP_ADAPTER', '// groovy', {
    language: 'GROOVY',
  }),
  script('default-script', 'Default Claims', 'OIDC_CLAIMS', '// default', {
    default: true,
  }),
];

const provider = (location, entityId, config) => ({
  location,
  entityId,
  config,
});
const saml = () => ({
  alpha: {
    providers: [
      provider('hosted', IDP, {
        identityProvider: {
          assertionProcessing: {
            attributeMapper: { attributeMapperScript: 'attributes-script' },
          },
          advanced: {
            saeConfiguration: {
              applicationSecurityConfiguration: [
                { url: 'https://sae.example.com', secret: '<sae secret>' },
              ],
            },
          },
        },
      }),
      provider('remote', SP, { serviceProvider: {}, note: '${kept}' }),
      provider('hosted', PARTNER, {
        identityProvider: {
          advanced: { idpAdapter: { idpAdapterScript: 'groovy-script' } },
        },
      }),
    ],
    circles: [
      {
        _id: 'matrix-cot',
        status: 'active',
        description: 'Matrix ${circle}',
        trustedProviders: [IDP, SP, PARTNER].map((id) => `${id}|saml2`),
      },
    ],
  },
});

const idm = () => ({
  'provisioner.openicf/ZionHR': {
    _id: 'provisioner.openicf/ZionHR',
    _rev: '3',
    connectorRef: { bundleName: 'scriptedrest', connectorHostRef: '#LOCAL' },
    enabled: true,
    configurationProperties: {
      serviceAddress: 'https://hr.zion.example.com/${tenant}',
      username: 'frodo',
      password: { $crypto: { type: 'x-simple-encryption', value: {} } },
      clientSecret: '<hr client secret>',
    },
  },
  sync: {
    _id: 'sync',
    mappings: [
      {
        name: 'systemZionHR_user_managedAlpha_user',
        source: 'system/ZionHR/user',
        target: 'managed/alpha_user',
        onCreate: { type: 'text/javascript', source: 'target.note = "${hr}";' },
      },
      {
        name: 'managedAlpha_user_systemOther',
        source: 'managed/alpha_user',
        target: 'system/Other/user',
      },
    ],
  },
  'mapping/managedAlpha_user_systemZionHR': {
    _id: 'mapping/managedAlpha_user_systemZionHR',
    _rev: '1',
    name: 'managedAlpha_user_systemZionHR',
    source: 'managed/alpha_user',
    target: 'system/ZionHR/user',
    onUpdate: { type: 'text/javascript', source: 'logger.info("up");' },
  },
});

/** The tenant: every application of realm alpha, and what they own and share. */
const world = () => ({
  apps: {
    alpha: [
      PORTAL(),
      MOBILE(),
      FEDERATION(),
      PARTNERAPP(),
      HR(),
      PAYROLL(),
      WIKI(),
    ],
  },
  clients: { alpha: clients() },
  saml: saml(),
  idm: idm(),
  scripts: { alpha: scripts() },
});
/** The tenant with some of the applications of alpha only, and everything else. */
const only = (...records) => ({ ...world(), apps: { alpha: records } });
/** A tenant that holds none of it. */
const empty = () => ({
  apps: { alpha: [] },
  clients: { alpha: [] },
  saml: {},
  idm: { sync: { _id: 'sync', mappings: [] } },
  scripts: { alpha: [] },
});

// ---------------------------------------------------------------------------------------------------------------------------
// the rows
// ---------------------------------------------------------------------------------------------------------------------------

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

/** Only the requests of the application records and of what the row is about. */
const RECORDS = '/openidm/managed/';
const WRITES = '^(PUT|POST|PATCH|DELETE) ';
const AGENT_OR_RECORD_WRITES = `${WRITES}.*(/agents/|/openidm/managed/)`;
const CIRCLE_OR_RECORD_WRITES = `${WRITES}.*(circlesoftrust|/openidm/managed/)`;

// pull: realms/<realm>/applications/<name>/..., shared scripts and circles of trust at the paths of their own types
add(
  {
    // changed by the move: the sample secrets of connectors and SAML providers are ESV references, the variables of a client
    // carry the realm, a Groovy script is pulled, `${` is escaped in circle files, the applications are read in the order of
    // their names
    id: 'apps pull: every application of a realm with what it owns, the shared script and circle once',
    args: ['pull', 'apps', 'alpha'],
  },
  {
    // changed by the move: the list of the applications is read and then the named one (no query by the name)
    id: 'apps pull: -n pulls one application',
    args: ['pull', 'apps', 'alpha', '-n', 'Zion Mobile'],
    focus: { requests: `${RECORDS}|/agents/` },
  },
  {
    id: 'apps pull: -i pulls the application of that id',
    args: ['pull', 'apps', 'alpha', '-i', 'wiki-id'],
  },
  {
    // changed by the move: the list of the applications is read (no query by the name), and the message is one line
    id: 'apps pull: -n of an application that the realm does not hold fails',
    args: ['pull', 'apps', 'alpha', '-n', 'Zion Nobody'],
  },
  {
    id: 'apps pull: -i of an id that the realm does not hold fails whatever --allow-failures says',
    args: ['pull', 'apps', 'alpha', '-i', 'nobody-id', '--allow-failures'],
  },
  {
    id: 'apps pull: -n without a realm fails before any application request when the tenant has two realms',
    args: ['pull', 'apps', '-n', 'Zion Wiki'],
    realms: ['alpha', 'bravo'],
  },
  {
    id: 'apps pull: every realm, the root realm of a Cloud tenant is left out',
    args: ['pull', 'apps'],
    realms: ['/', 'alpha', 'bravo'],
    world: () => ({
      ...only(WIKI()),
      apps: { alpha: [WIKI()], bravo: [app('b-id', 'Bravo Wiki')] },
    }),
  },
  {
    // changed by the move: the library's words for the realm
    id: 'apps pull: a realm whose applications cannot be listed is one failure, the others are pulled',
    args: ['pull', 'apps'],
    realms: ['alpha', 'bravo'],
    world: () => ({
      ...only(WIKI()),
      apps: { alpha: [WIKI()], bravo: [] },
    }),
    fake: {
      failRequests: [
        { method: 'GET', path: '/openidm/managed/bravo_application' },
      ],
    },
  },
  {
    id: 'apps pull: -n when the applications of the realm cannot be listed fails whatever --allow-failures says',
    args: ['pull', 'apps', 'alpha', '-n', 'Zion Wiki', '--allow-failures'],
    world: () => only(WIKI()),
    fake: {
      failRequests: [
        { method: 'GET', path: '/openidm/managed/alpha_application' },
      ],
    },
  },
  {
    id: 'apps pull: a realm without applications says so',
    args: ['pull', 'apps', 'alpha'],
    world: empty,
  },
  {
    // changed by the move: the script is looked for in the list of the scripts of the realm (no read of that one), the variable
    // of the client carries the realm, and the message is the library's
    id: 'apps pull: a reference to a script that does not exist is named, the rest of the application is written, exit 1',
    args: ['pull', 'apps', 'alpha'],
    world: () => ({ ...only(PORTAL()), scripts: { alpha: [] } }),
    focus: { files: 'applications' },
  },
  {
    // changed by the move: the connector definitions are read as one list, so a connector.json is written for the application
    // also when the read of its connector alone fails; it stays a failed one, in the library's words
    id: 'apps pull: a connector that cannot be read fails its application, --allow-failures keeps the exit code',
    args: ['pull', 'apps', 'alpha', '--allow-failures'],
    world: () => only(PAYROLL(), WIKI()),
    fake: {
      failRequests: [{ method: 'GET', path: '/openidm/config/provisioner' }],
    },
  },
  {
    // changed by the move: the variables of a client carry the realm; the warnings are the library's, one of them for the
    // secret
    id: 'apps pull: a confidential client with a private key set: placeholders, and a warning for the key set',
    args: ['pull', 'apps', 'alpha'],
    world: () => ({
      ...only(PORTAL()),
      clients: {
        alpha: [
          client('zion-portal', 'Confidential', {
            signEncOAuth2ClientConfig: {
              jwkSet: JSON.stringify(PRIVATE_JWKS),
              publicKeyLocation: 'jwks',
            },
          }),
        ],
      },
    }),
    focus: { files: 'oauth2-client' },
  },
  {
    // changed by the move: the realm and, for a name with other characters, a checksum are in the name of the variable
    id: 'apps pull: two names that had one variable have two',
    args: ['pull', 'apps', 'alpha'],
    world: () => ({
      ...only(
        app('one-id', 'Zion Portal', { ssoEntities: { oidcId: 'one' } }),
        app('two-id', 'Zion-Portal', { ssoEntities: { oidcId: 'two' } })
      ),
      clients: {
        alpha: [client('one', 'Confidential'), client('two', 'Confidential')],
      },
    }),
    focus: { files: 'oauth2-client' },
  },
  {
    // changed by the move: the names are taken in the order of their characters, so 'Zion Wiki' keeps the folder and 'zion
    // wiki' fails (before, the order of the locale)
    id: 'apps pull: of two names that differ only in case the first is pulled, the second is a collision',
    args: ['pull', 'apps', 'alpha'],
    world: () =>
      only(app('w1', 'Zion Wiki'), app('w2', 'zion wiki'), app('w3', 'Zion')),
  },
  {
    // changed by the move: `..` was written as `_`; a long name ends with a checksum of the whole name
    id: 'apps pull: a name of dots, a name with a slash and a long name get the names that a file can have',
    args: ['pull', 'apps', 'alpha'],
    world: () =>
      only(
        app('d-id', '..'),
        app('s-id', 'Zion/Portal'),
        app('l-id', `Zion ${'long '.repeat(60)}`)
      ),
  },
  {
    id: 'apps pull: a tree that keeps the objects at the paths of their own types is refused',
    args: ['pull', 'apps', 'alpha'],
    files: { 'realms/alpha/realm-config/saml/hosted/x.json': '{}' },
  },
  {
    // changed by the move: the list of the applications is read (no query by the name)
    id: 'apps pull: a pull into a marked tree keeps its marker and leaves the files that it does not write',
    args: ['pull', 'apps', 'alpha', '-n', 'Zion Wiki'],
    files: {
      'frodo-config-manager.json': json({
        applications: 'folders',
        formatVersion: 1,
      }),
      'realms/alpha/applications/Gone/application.json': '{}',
    },
  },
  {
    // changed by the move: the pull wrote through the link, into the file that it leads to
    id: 'apps pull: a file that is a link to a file inside the tree is replaced, not written through',
    args: ['pull', 'apps', 'alpha', '-n', 'Zion Wiki'],
    world: () => only(WIKI()),
    files: {
      'frodo-config-manager.json': json({
        applications: 'folders',
        formatVersion: 1,
      }),
      'store/wiki.json': 'as it was',
    },
    innerLinks: {
      'realms/alpha/applications/Zion Wiki/application.json': 'store/wiki.json',
    },
  },
  {
    // changed by the move: the files were written through the link
    id: 'apps pull: a link of an application folder that leads out of the tree fails its application, nothing is written outside',
    args: ['pull', 'apps', 'alpha'],
    world: () => only(WIKI()),
    files: {
      'frodo-config-manager.json': json({
        applications: 'folders',
        formatVersion: 1,
      }),
    },
    outside: { 'elsewhere/application.json': 'as it was' },
    links: { 'realms/alpha/applications/Zion Wiki': 'elsewhere' },
  }
);

// migrate: the same tree as a pull, and the files of the owned objects at the paths of their own types go
add({
  // changed by the move: the list of the applications is read twice (by the command to see what can move, and by the pull of
  // the library), the connector definitions are read as one list, secrets of connectors and SAML providers are ESV references,
  // the variables of a client carry the realm, and a Groovy script is written
  id: 'apps migrate: a tree of the paths of the types becomes one folder per application',
  args: ['migrate', 'apps'],
  files: {
    'realms/alpha/realm-config/saml/hosted/urn_matrix_idp.json': json({
      config: { entityId: IDP },
    }),
    'sync/mappings/systemZionHR_user_managedAlpha_user/systemZionHR_user_managedAlpha_user.json':
      json({ name: 'systemZionHR_user_managedAlpha_user' }),
    'sync/connectors/ZionHR.json': json({
      _id: 'provisioner.openicf/ZionHR',
    }),
    'realms/alpha/realm-config/agents/OAuth2Client/zion-portal.json': json({
      _id: 'zion-portal',
    }),
  },
  focus: {
    requests: '/openidm/',
    files: 'frodo|Zion HR|^sync/|/agents/|/saml/hosted/',
  },
});

// ---------------------------------------------------------------------------------------------------------------------------
// push: a tree written by hand in the layout of a pull, every `${` of a value escaped
// ---------------------------------------------------------------------------------------------------------------------------

/** The record of an application as a pull writes it: every `${` of a value escaped. */
const record = (from) => {
  const { _id, members, owners, roles, ...fields } = from;
  return json(fields).replace(/\$\{/g, '\\\\${');
};
const folder = (name, realm = 'alpha') =>
  `realms/${realm}/applications/${name}`;
const PORTAL_CLIENT = {
  _id: 'zion-portal',
  _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
  coreOAuth2ClientConfig: {
    clientType: 'Confidential',
    redirectionUris: ['https://zion-portal.example.com/callback'],
  },
  advancedOAuth2ClientConfig: { descriptions: ['Zion \\${not-a-placeholder}'] },
  overrideOAuth2ClientConfig: {
    accessTokenModificationScript: 'claims-script',
  },
  userpassword: '${APP_ZION_PORTAL_CLIENT_SECRET}',
};
const portalFiles = (client = PORTAL_CLIENT, name = 'Zion Portal') => ({
  [`${folder(name)}/application.json`]: record(PORTAL()),
  [`${folder(name)}/oauth2-client.json`]: json(client),
});
const providerFile = (entityId, config) =>
  json({
    config: {
      _id: Buffer.from(entityId).toString('base64url'),
      _rev: '1',
      entityId,
      ...config,
    },
    metadata: `<EntityDescriptor entityID="${entityId}"/>`,
  });
const federationFiles = () => ({
  [`${folder('Matrix Federation')}/application.json`]: record(FEDERATION()),
  [`${folder('Matrix Federation')}/saml/idp.json`]: providerFile(IDP, {
    identityProvider: {
      assertionProcessing: {
        attributeMapper: { attributeMapperScript: 'attributes-script' },
      },
    },
  }),
  [`${folder('Matrix Federation')}/saml/sp.json`]: providerFile(SP, {
    serviceProvider: {},
    note: '\\${kept}',
  }),
  'realms/alpha/realm-config/saml/COT/matrix-cot.json': json({
    _id: 'matrix-cot',
    status: 'active',
    description: 'Matrix \\${circle}',
    trustedProviders: [`${IDP}|saml2`, `${SP}|saml2`],
  }),
});
const mappingFiles = (name, mapping, scriptName, source) => ({
  [`${folder('Zion HR')}/mappings/${name}/${name}.json`]: json({
    ...mapping,
    [scriptName]: { file: `${name}.${scriptName}.js`, type: 'text/javascript' },
  }),
  [`${folder('Zion HR')}/mappings/${name}/${name}.${scriptName}.js`]: source,
});
const hrFiles = () => ({
  [`${folder('Zion HR')}/application.json`]: record(HR()),
  [`${folder('Zion HR')}/connector.json`]: json({
    _id: 'provisioner.openicf/ZionHR',
    _rev: '3',
    connectorRef: { bundleName: 'scriptedrest' },
    configurationProperties: {
      serviceAddress: 'https://hr.zion.example.com/\\${tenant}',
      clientSecret: '<hr client secret>',
    },
  }),
  ...mappingFiles(
    'systemZionHR_user_managedAlpha_user',
    {
      name: 'systemZionHR_user_managedAlpha_user',
      source: 'system/ZionHR/user',
      target: 'managed/alpha_user',
    },
    'onCreate',
    'target.note = "${hr}";\n'
  ),
  ...mappingFiles(
    'managedAlpha_user_systemZionHR',
    {
      _id: 'mapping/managedAlpha_user_systemZionHR',
      name: 'managedAlpha_user_systemZionHR',
      source: 'managed/alpha_user',
      target: 'system/ZionHR/user',
    },
    'onUpdate',
    'logger.info("up");\n'
  ),
});
const wikiFiles = (name = 'Zion Wiki', more = {}) => ({
  [`${folder(name)}/application.json`]: record({ ...WIKI(), ...more }),
});
const scriptFiles = (realm, _id, name, context, text) => ({
  [`realms/${realm}/scripts/scripts-config/${_id}.json`]: json({
    _id,
    name,
    context,
    language: 'JAVASCRIPT',
    script: { file: `scripts-content/${context}/${name}.js` },
  }),
  [`realms/${realm}/scripts/scripts-content/${context}/${name}.js`]: text,
});
const sharedFiles = () => ({
  ...scriptFiles(
    'alpha',
    'claims-script',
    'Zion Claims',
    'OAUTH2_ACCESS_TOKEN_MODIFICATION',
    'var lib = require("zion-lib");\n'
  ),
  ...scriptFiles('alpha', 'lib-script', 'zion-lib', 'LIBRARY', '// lib\n'),
  ...scriptFiles(
    'alpha',
    'attributes-script',
    'Matrix Attributes',
    'SAML2_IDP_ATTRIBUTE_MAPPER',
    '// attributes\n'
  ),
});
const tree = () => ({
  ...portalFiles(),
  ...federationFiles(),
  ...hrFiles(),
  ...wikiFiles(),
  ...sharedFiles(),
});

/**
 * Every application of the tenant: a public client that uses the script of the portal, a second application on the connector,
 * and a partner whose provider, which the record places as remote, is a member of the circle of trust.
 */
const everything = () => ({
  ...tree(),
  // a record file that holds what a push never sends, for an application that the push creates
  [`${folder('Zion Wiki')}/application.json`]: json({
    ...WIKI(),
    _provider: 'somewhere',
    glossary: { owner: 'someone' },
  }),
  [`${folder('Zion Mobile')}/application.json`]: record(MOBILE()),
  [`${folder('Zion Mobile')}/oauth2-client.json`]: json({
    _id: 'zion-mobile',
    _type: PORTAL_CLIENT._type,
    coreOAuth2ClientConfig: { clientType: 'Public' },
    overrideOAuth2ClientConfig: {
      accessTokenModificationScript: 'claims-script',
    },
  }),
  [`${folder('Zion Payroll')}/application.json`]: record(PAYROLL()),
  [`${folder('Zion Payroll')}/connector.json`]:
    hrFiles()[`${folder('Zion HR')}/connector.json`],
  [`${folder('Matrix Partner')}/application.json`]: record({
    ...PARTNERAPP(),
    ssoEntities: { idpPrivateId: b64(PARTNER), idpLocation: 'remote' },
  }),
  [`${folder('Matrix Partner')}/saml/idp.json`]: providerFile(PARTNER, {
    identityProvider: {},
  }),
  'realms/alpha/realm-config/saml/COT/matrix-cot.json': json({
    _id: 'matrix-cot',
    status: 'active',
    trustedProviders: [IDP, SP, PARTNER].map((id) => `${id}|saml2`),
  }),
});

const SECRET = { APP_ZION_PORTAL_CLIENT_SECRET: '<portal secret>' };
const PUSH = { env: SECRET, uuids: true };

add(
  {
    // changed by the move: the secret of a client is sent in coreOAuth2ClientConfig, a mapping of its own is written
    // before the sync configuration, whose entry is sent without an id
    ...PUSH,
    id: 'apps push: into a tenant that holds none of it, every object is written, the record of each application last',
    args: ['push', 'apps', 'alpha'],
    world: empty,
    files: everything(),
  },
  {
    ...PUSH,
    id: 'apps push: into the tenant it was pulled from, each application is updated under its id',
    args: ['push', 'apps', 'alpha'],
    files: tree(),
    focus: { requests: `${RECORDS}|/saml2|circlesoftrust` },
  },
  {
    ...PUSH,
    id: 'apps push: -n pushes that application and the scripts and circles that it uses',
    args: ['push', 'apps', 'alpha', '-n', 'Matrix Federation'],
    files: tree(),
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: -i pushes the application that has that id on the tenant, without who has access that its file holds',
    args: ['push', 'apps', 'alpha', '-i', 'wiki-id'],
    files: {
      ...tree(),
      [`${folder('Zion Wiki')}/application.json`]: json({
        ...WIKI(),
        _rev: '1',
        _provider: 'somewhere',
        glossary: { owner: 'someone' },
      }),
    },
  },
  {
    ...PUSH,
    id: 'apps push: -i of an id that the tenant does not have fails',
    args: ['push', 'apps', 'alpha', '-i', 'nobody-id', '--allow-failures'],
    files: wikiFiles(),
  },
  {
    ...PUSH,
    id: 'apps push: -n of an application that no folder holds fails',
    args: ['push', 'apps', 'alpha', '-n', 'Zion Nobody'],
    files: wikiFiles(),
  },
  {
    ...PUSH,
    id: 'apps push: -n without a realm fails when two realm folders hold applications',
    args: ['push', 'apps', '-n', 'Zion Wiki'],
    realms: ['alpha', 'bravo'],
    files: {
      ...wikiFiles(),
      [`${folder('Zion Wiki', 'bravo')}/application.json`]: record(WIKI()),
    },
  },
  {
    // changed by the move: the library's words around the same reason
    uuids: true,
    id: 'apps push: a variable without a value fails that application, nothing of it is written, the others are pushed',
    args: ['push', 'apps', 'alpha'],
    files: { ...portalFiles(), ...wikiFiles(), ...sharedFiles() },
  },
  {
    // changed by the move: everything of an application is checked before anything is read for it or sent, so no list of the
    // applications is read when a missing variable fails the only one
    uuids: true,
    id: 'apps push: --allow-failures keeps the exit code at 0',
    args: ['push', 'apps', 'alpha', '--allow-failures'],
    files: { ...portalFiles(), ...sharedFiles() },
  },
  {
    // changed by the move: the value is the content of its string (it broke the JSON of the file)
    ...PUSH,
    id: 'apps push: a value with a quote and a backslash for a variable arrives as it is',
    args: ['push', 'apps', 'alpha'],
    env: { APP_ZION_PORTAL_CLIENT_SECRET: '<a"b\\c>' },
    files: { ...portalFiles(), ...sharedFiles() },
    focus: { requests: AGENT_OR_RECORD_WRITES },
  },
  {
    // changed by the move: the files are filled by the rules of the other file-set pushes (a value that added a member, and a
    // placeholder as the name of a member, went into the text of the file as they stood)
    ...PUSH,
    id: 'apps push: a value without quotes is one JSON value; one that adds a member and a placeholder as a member name fail their applications',
    args: ['push', 'apps', 'alpha'],
    env: {
      ...SECRET,
      ZION_LIFETIME: '60',
      ZION_EXTRA: '1, "other": 2',
      ZION_MEMBER: 'note',
    },
    files: {
      ...portalFiles(),
      [`${folder('Zion Portal')}/oauth2-client.json`]: json({
        ...PORTAL_CLIENT,
        refreshTokenLifetime: '@',
      }).replace('"@"', '${ZION_LIFETIME}'),
      ...sharedFiles(),
      [`${folder('Zion Payroll')}/application.json`]: record(PAYROLL()),
      [`${folder('Zion Payroll')}/connector.json`]:
        '{ "_id": "provisioner.openicf/ZionHR", "limit": ${ZION_EXTRA} }\n',
      [`${folder('Zion HR')}/application.json`]: record(HR()),
      [`${folder('Zion HR')}/connector.json`]:
        '{ "_id": "provisioner.openicf/ZionHR", "${ZION_MEMBER}": true }\n',
    },
    focus: { requests: WRITES },
  },
  {
    // changed by the move: the client was written without a secret
    ...PUSH,
    id: 'apps push: a confidential client file without a secret is refused, nothing of its application is written',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...portalFiles({ ...PORTAL_CLIENT, userpassword: undefined }),
      ...sharedFiles(),
    },
    focus: { requests: AGENT_OR_RECORD_WRITES },
  },
  {
    // changed by the move: the client of the other id was written
    ...PUSH,
    id: 'apps push: a client file that names another client than the record is refused',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...portalFiles({ ...PORTAL_CLIENT, _id: 'other-client' }),
      ...sharedFiles(),
    },
    focus: { requests: AGENT_OR_RECORD_WRITES },
  },
  {
    // changed by the move: both were written, which made two applications of one name
    ...PUSH,
    id: 'apps push: the later of two folders that hold one name is refused',
    args: ['push', 'apps', 'alpha'],
    world: empty,
    files: { ...wikiFiles('A'), ...wikiFiles('B') },
  },
  {
    // changed by the move: the library's words, which do not name the ids
    ...PUSH,
    id: 'apps push: a name that two applications of the realm have is refused',
    args: ['push', 'apps', 'alpha'],
    world: () => only(WIKI(), { ...WIKI(), _id: 'other-wiki-id' }),
    files: wikiFiles(),
  },
  {
    // changed by the move: the library's words
    ...PUSH,
    id: 'apps push: a connector that cannot be written leaves its record unwritten',
    args: ['push', 'apps', 'alpha'],
    files: hrFiles(),
    fake: {
      failRequests: [{ method: 'PUT', path: '/openidm/config/provisioner' }],
    },
    focus: { requests: WRITES },
  },
  {
    // changed by the move: no list of the applications is read for a folder that cannot be used, a folder whose record cannot
    // be read is named by its path, and the messages are the library's
    ...PUSH,
    id: 'apps push: a folder without a record, a record without a name, a client without an id, a provider without an entity id',
    args: ['push', 'apps', 'alpha'],
    files: {
      [`${folder('A')}/notes.txt`]: 'no record',
      [`${folder('B')}/application.json`]: json({ description: 'no name' }),
      ...portalFiles({ ...PORTAL_CLIENT, _id: undefined }, 'C'),
      [`${folder('D')}/application.json`]: record(PARTNERAPP()),
      [`${folder('D')}/saml/idp.json`]: json({ config: {} }),
    },
  },
  {
    // changed by the move: no list of the applications is read for a folder that cannot be used; the message is the library's
    ...PUSH,
    id: 'apps push: a folder that lacks files that its record names is refused and names them',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...wikiFiles('Zion HR', HR()),
      [`${folder('Matrix Federation')}/application.json`]: record(FEDERATION()),
    },
  },
  {
    // changed by the move: saml/sp.json was demanded although a pull writes only saml/idp.json
    ...PUSH,
    id: 'apps push: one provider for both SAML ids needs saml/idp.json only',
    args: ['push', 'apps', 'alpha'],
    files: {
      [`${folder('Matrix Partner')}/application.json`]: record({
        ...PARTNERAPP(),
        ssoEntities: { idpPrivateId: b64(PARTNER), spPrivateId: b64(PARTNER) },
      }),
      [`${folder('Matrix Partner')}/saml/idp.json`]: providerFile(PARTNER, {
        identityProvider: {},
      }),
    },
  },
  {
    // changed by the move: the library's words
    ...PUSH,
    id: 'apps push: a script of the tree that names an ESV that the tenant lacks fails at its write, the record is not written',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...portalFiles(),
      ...sharedFiles(),
      ...scriptFiles(
        'alpha',
        'lib-script',
        'zion-lib',
        'LIBRARY',
        'var x = "&{esv.zion.host}";\n'
      ),
    },
    fake: { variables: [], secrets: [] },
    focus: { requests: WRITES },
  },
  {
    // changed by the move: every object is checked for the ESVs that it names before anything is written
    ...PUSH,
    id: 'apps push: an ESV that the tenant lacks in the record and the connector refuses the application',
    args: ['push', 'apps', 'alpha'],
    files: {
      [`${folder('Zion Payroll')}/application.json`]: record({
        ...PAYROLL(),
        url: 'https://&{esv.zion.host}/',
      }),
      [`${folder('Zion Payroll')}/connector.json`]: json({
        _id: 'provisioner.openicf/ZionHR',
        configurationProperties: { serviceAddress: '&{esv.zion.host}' },
      }),
    },
    fake: { variables: [], secrets: [] },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: the root realm of a Cloud tenant is skipped with a warning',
    args: ['push', 'apps'],
    realms: ['/', 'alpha'],
    files: {
      [`${folder('Root Wiki', 'root')}/application.json`]: record(WIKI()),
      ...wikiFiles(),
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: -n in the root realm of a Cloud tenant fails whatever --allow-failures says',
    args: ['push', 'apps', '-n', 'Zion Wiki', '--allow-failures'],
    realms: ['/', 'alpha'],
    files: {
      [`${folder('Zion Wiki', 'root')}/application.json`]: record(WIKI()),
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: -n without a realm takes the only realm folder that holds applications',
    args: ['push', 'apps', '-n', 'Zion Wiki'],
    files: {
      ...wikiFiles(),
      'realms/bravo/scripts/scripts-config/keep.txt': '',
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    env: {},
    id: 'apps push: an application named applications is one failure like any other, and it is not forgiven because it is named',
    exit: 1,
    args: ['push', 'apps', 'alpha', '-n', 'applications', '--allow-failures'],
    files: {
      [`${folder('applications')}/application.json`]: record({
        ...PORTAL(),
        name: 'applications',
      }),
      [`${folder('applications')}/oauth2-client.json`]: json(PORTAL_CLIENT),
      ...sharedFiles(),
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: a folder Realms is refused by its spelling',
    args: ['push', 'apps', 'alpha'],
    files: {
      'Realms/alpha/applications/Zion Wiki/application.json': record(WIKI()),
    },
    focus: { requests: WRITES },
  },
  {
    // a name that only the folding of Unicode takes for the folder (a long s), which a change of case alone does not
    ...PUSH,
    id: 'apps push: a folder that the folding of Unicode takes for applications is refused by its spelling',
    args: ['push', 'apps', 'alpha'],
    files: {
      'realms/alpha/application\u017f/Zion Wiki/application.json':
        record(WIKI()),
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: a tree without a realms folder fails',
    args: ['push', 'apps', 'alpha'],
    files: { 'applications/x.json': '{}' },
  },
  {
    ...PUSH,
    id: 'apps push: a realm without applications is no failure',
    args: ['push', 'apps', 'alpha'],
    files: { 'realms/alpha/applications/keep.txt': '' },
  },
  {
    // changed by the move: the folder was left out without a word
    ...PUSH,
    id: 'apps push: an application folder that is a link inside the tree is pushed',
    args: ['push', 'apps', 'alpha'],
    files: {
      'store/Zion Wiki/application.json': record(WIKI()),
      'realms/alpha/applications/keep.txt': '',
    },
    innerLinks: { [folder('Zion Wiki')]: 'store/Zion Wiki' },
  },
  {
    // changed by the move: the folder was left out without a word
    ...PUSH,
    id: 'apps push: an application folder that is a link out of the tree fails',
    args: ['push', 'apps', 'alpha'],
    files: { 'realms/alpha/applications/keep.txt': '' },
    outside: { 'elsewhere/application.json': record(WIKI()) },
    links: { [folder('Zion Wiki')]: 'elsewhere' },
  },
  {
    // changed by the move: the file outside the tree was read and written to the tenant
    ...PUSH,
    id: 'apps push: a file of an application that is a link out of the tree fails its application',
    args: ['push', 'apps', 'alpha'],
    files: {
      [`${folder('Zion Portal')}/application.json`]: record(PORTAL()),
      ...sharedFiles(),
    },
    outside: { 'elsewhere/client.json': json(PORTAL_CLIENT) },
    links: {
      [`${folder('Zion Portal')}/oauth2-client.json`]: 'elsewhere/client.json',
    },
    focus: { requests: AGENT_OR_RECORD_WRITES },
  },
  {
    // changed by the move: an application without a provider (the bookmark) is pushed, where every application of the realm
    // failed
    ...PUSH,
    id: 'apps push: a circle of trust with an unescaped ${ in a text, as an earlier pull wrote it, fails the applications with a provider',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...federationFiles(),
      ...wikiFiles(),
      ...sharedFiles(),
      'realms/alpha/realm-config/saml/COT/matrix-cot.json': json({
        _id: 'matrix-cot',
        status: 'active',
        description: 'Matrix ${circle}',
        trustedProviders: [`${IDP}|saml2`, `${SP}|saml2`],
      }),
    },
    focus: { requests: WRITES },
  },
  {
    // changed by the move: on a disk that ignores case the folder was read
    ...PUSH,
    id: 'apps push: a folder Applications is refused by its spelling',
    args: ['push', 'apps', 'alpha'],
    files: {
      'realms/alpha/Applications/Zion Wiki/application.json': record(WIKI()),
    },
  },
  {
    // changed by the move: on a disk that ignores case the folder was read
    ...PUSH,
    id: 'apps push: a folder cot of the circles of trust is refused by its spelling',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...Object.fromEntries(
        Object.entries(federationFiles()).map(([file, text]) => [
          file.replace('/COT/', '/cot/'),
          text,
        ])
      ),
      ...sharedFiles(),
    },
    focus: { requests: CIRCLE_OR_RECORD_WRITES },
  },
  {
    // changed by the move: on a disk that ignores case the file was read
    ...PUSH,
    id: 'apps push: a file Application.json is refused by its spelling',
    args: ['push', 'apps', 'alpha'],
    files: { [`${folder('Zion Wiki')}/Application.json`]: record(WIKI()) },
  }
);

// what the move added
add(
  {
    ...PUSH,
    id: 'apps push: -n of an application that no folder holds fails whatever --allow-failures says',
    args: ['push', 'apps', 'alpha', '-n', 'Zion Nobody', '--allow-failures'],
    files: wikiFiles(),
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: -n of a name that two applications of the realm have fails whatever --allow-failures says',
    args: ['push', 'apps', 'alpha', '-n', 'Zion Wiki', '--allow-failures'],
    world: () => only(WIKI(), { ...WIKI(), _id: 'other-wiki-id' }),
    files: wikiFiles(),
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: -n of an application that no folder holds fails when another folder cannot be used',
    args: ['push', 'apps', 'alpha', '-n', 'Zion Nobody', '--allow-failures'],
    files: { [`${folder('A')}/application.json`]: '{ not json' },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: a folder Scripts-Config is refused by its spelling',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...portalFiles(),
      ...Object.fromEntries(
        Object.entries(sharedFiles()).map(([file, text]) => [
          file.replace('/scripts-config/', '/Scripts-Config/'),
          text,
        ])
      ),
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: a realm folder that is a link out of the tree fails',
    args: ['push', 'apps'],
    files: { 'realms/bravo/keep.txt': '' },
    outside: {
      'elsewhere/applications/Zion Wiki/application.json': record(WIKI()),
    },
    links: { 'realms/alpha': 'elsewhere' },
    focus: { requests: WRITES },
  },
  {
    // changed by the move: the secret of the client is sent as coreOAuth2ClientConfig.userpassword
    ...PUSH,
    id: 'apps push: a key set is filled from its variable as JSON text',
    args: ['push', 'apps', 'alpha'],
    env: {
      ...SECRET,
      APP_ZION_PORTAL_JWKSET: JSON.stringify(PRIVATE_JWKS),
    },
    files: {
      ...portalFiles({
        ...PORTAL_CLIENT,
        signEncOAuth2ClientConfig: { jwkSet: '${APP_ZION_PORTAL_JWKSET}' },
      }),
      ...sharedFiles(),
    },
    focus: { requests: AGENT_OR_RECORD_WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: -n matches the name of the record, not the name of the folder',
    args: ['push', 'apps', 'alpha', '-n', 'Zion Wiki'],
    files: wikiFiles('Renamed'),
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: the applications of a realm that cannot be listed are not pushed and each is named',
    args: ['push', 'apps', 'alpha'],
    files: { ...wikiFiles(), ...portalFiles(), ...sharedFiles() },
    fake: {
      failRequests: [
        { method: 'GET', path: '/openidm/managed/alpha_application' },
      ],
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: -i when the applications of the realm cannot be listed fails whatever --allow-failures says',
    args: ['push', 'apps', 'alpha', '-i', 'wiki-id', '--allow-failures'],
    files: wikiFiles(),
    fake: {
      failRequests: [
        { method: 'GET', path: '/openidm/managed/alpha_application' },
      ],
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: -n when the applications of the realm cannot be listed fails whatever --allow-failures says',
    args: ['push', 'apps', 'alpha', '-n', 'Zion Wiki', '--allow-failures'],
    files: wikiFiles(),
    fake: {
      failRequests: [
        { method: 'GET', path: '/openidm/managed/alpha_application' },
      ],
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    deploy: 'forgeops',
    id: 'apps push: on ForgeOps the root realm is pushed from realms/root',
    args: ['push', 'apps'],
    realms: ['/'],
    world: () => ({ ...empty(), apps: { '/': [] } }),
    files: {
      [`${folder('Zion Wiki', 'root')}/application.json`]: record(WIKI()),
    },
    focus: { requests: WRITES },
  },
  // a file reference and a name of a file stay in their folder: what they would reach is in the tree and is never sent
  {
    ...PUSH,
    id: 'apps push: a script of an application whose file reference goes up is refused',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...portalFiles(),
      ...sharedFiles(),
      'realms/alpha/scripts/scripts-config/claims-script.json': json({
        _id: 'claims-script',
        name: 'Zion Claims',
        context: 'OAUTH2_ACCESS_TOKEN_MODIFICATION',
        language: 'JAVASCRIPT',
        script: { file: '../decoy.js' },
      }),
      'realms/alpha/decoy.js': 'require("zion-lib"); // decoy',
    },
    focus: { requests: WRITES },
    never: ['decoy'],
  },
  {
    ...PUSH,
    id: 'apps push: a mapping of an application whose script reference goes up is refused',
    args: ['push', 'apps', 'alpha'],
    files: {
      ...hrFiles(),
      [`${folder('Zion HR')}/mappings/systemZionHR_user_managedAlpha_user/systemZionHR_user_managedAlpha_user.json`]:
        json({
          name: 'systemZionHR_user_managedAlpha_user',
          onCreate: { type: 'text/javascript', file: '../../../decoy.js' },
        }),
      'realms/alpha/applications/decoy.js': 'decoy();',
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: a mapping whose script reference goes up once its variable is filled is refused',
    args: ['push', 'apps', 'alpha'],
    env: { ZION_REF: '../../../decoy.js' },
    files: {
      ...hrFiles(),
      [`${folder('Zion HR')}/mappings/systemZionHR_user_managedAlpha_user/systemZionHR_user_managedAlpha_user.json`]:
        json({
          name: 'systemZionHR_user_managedAlpha_user',
          onCreate: { type: 'text/javascript', file: '${ZION_REF}' },
        }),
      'realms/alpha/applications/decoy.js': 'decoy();',
    },
    focus: { requests: WRITES },
  },
  {
    ...PUSH,
    id: 'apps push: a record that names a mapping by a path is refused',
    args: ['push', 'apps', 'alpha'],
    files: {
      [`${folder('Zion Wiki')}/application.json`]: record({
        ...WIKI(),
        mappingNames: ['../decoy'],
      }),
      'realms/alpha/applications/decoy/decoy.json': json({ name: 'decoy' }),
    },
    focus: { requests: WRITES },
  },
  {
    // changed by the move: the other entries of the sync configuration are not written anew
    ...PUSH,
    id: 'apps push: a mapping of sync goes into a tenant that holds others',
    args: ['push', 'apps', 'alpha'],
    files: hrFiles(),
    focus: { requests: WRITES },
  },
  {
    // changed by the move: the objects of the other names were written
    ...PUSH,
    id: 'apps push: a connector file and a provider file that name other objects than the record are refused',
    args: ['push', 'apps', 'alpha'],
    files: {
      [`${folder('Zion Payroll')}/application.json`]: record(PAYROLL()),
      [`${folder('Zion Payroll')}/connector.json`]: json({
        _id: 'provisioner.openicf/Other',
      }),
      [`${folder('Matrix Partner')}/application.json`]: record(PARTNERAPP()),
      [`${folder('Matrix Partner')}/saml/idp.json`]: providerFile(
        'urn:other:idp',
        { identityProvider: {} }
      ),
    },
    focus: { requests: WRITES },
  },
  {
    // changed by the move: the refusal is the library's, for the folder of that name
    ...PUSH,
    id: 'apps push: -i of an application whose name another one of the realm has is refused',
    args: ['push', 'apps', 'alpha', '-i', 'wiki-id', '--allow-failures'],
    world: () => only(WIKI(), { ...WIKI(), _id: 'other-wiki-id' }),
    files: wikiFiles(),
  },
  {
    // changed by the move: the connector definitions are read as one list, so a connector.json is written for the application
    // also when the read of its connector alone fails (it stays a failed one and keeps its files); secrets are ESV references;
    // the library's words
    id: 'apps migrate: an application that cannot be pulled completely keeps its files, the others are moved',
    args: ['migrate', 'apps'],
    world: () => only(PAYROLL(), WIKI()),
    files: {
      'sync/connectors/ZionHR.json': json({
        _id: 'provisioner.openicf/ZionHR',
      }),
    },
    fake: {
      failRequests: [
        { method: 'GET', path: '/openidm/config/provisioner.openicf/ZionHR' },
      ],
    },
    focus: { requests: '/openidm/config', files: 'frodo|^sync/' },
  },
  {
    id: 'apps migrate: a shared script that cannot be written fails the run, and no marker is written',
    args: ['migrate', 'apps'],
    world: () => only(PORTAL()),
    // a folder stands where the file of the script goes
    files: {
      'realms/alpha/scripts/scripts-config/claims-script.json/keep': '',
    },
    focus: { requests: '^(PUT|POST|PATCH|DELETE) ', files: 'frodo|scripts' },
  },
  {
    id: 'apps migrate: an application whose name leaves no name for a folder cannot be moved',
    args: ['migrate', 'apps'],
    world: () => only(app('dots-id', '..'), WIKI()),
    focus: {
      requests: '^(PUT|POST|PATCH|DELETE) ',
      files: 'frodo|applications',
    },
  },
  {
    id: 'apps migrate: -d says what would be done and changes nothing',
    args: ['migrate', 'apps', '-d'],
    world: () => only(HR(), WIKI()),
    files: {
      'sync/connectors/ZionHR.json': json({
        _id: 'provisioner.openicf/ZionHR',
      }),
    },
    focus: { requests: '/openidm/config' },
  },
  {
    id: 'apps pull: a folder that the tree spells otherwise than the pull writes it fails its application',
    args: ['pull', 'apps', 'alpha'],
    world: () => only(WIKI()),
    files: {
      'frodo-config-manager.json': json({
        applications: 'folders',
        formatVersion: 1,
      }),
      'realms/alpha/Applications/keep.txt': '',
    },
    skip: !FOLDS,
  }
);

defineTypeTable(
  'config pull, push and migrate of the applications against a fake tenant',
  SCENARIOS,
  (scenario) => {
    const held = (scenario.world ?? world)();
    // the SAML configuration of the tenant goes to the fake in its environment (see test/utils/FakeAmSaml.mjs)
    process.env.FAKE_AM_SAML_TENANT = JSON.stringify(held.saml);
    return {
      realms: scenario.realms ?? ['alpha'],
      managedObjects: Object.fromEntries(
        Object.entries(held.apps).map(([realm, records]) => [
          realm === '/' ? 'application' : `${realm}_application`,
          records,
        ])
      ),
      managedObjectsStore: true,
      agents: Object.fromEntries(
        Object.entries(held.clients).map(([realm, list]) => [
          realm,
          { OAuth2Client: list },
        ])
      ),
      // a read of an OAuth2 client answers every setting of a section wrapped, as AM does
      enforceJourneyReferences: true,
      idmEntities: held.idm,
      scriptStore: held.scripts,
    };
  },
  { controls: true }
);
