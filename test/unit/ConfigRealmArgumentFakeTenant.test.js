import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { fullName, loadLeafCommands } from '../utils/CommandExamples.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * No `config push`, `config pull` or `config delete` command that is given a realm writes
 * another one: the REAL CLI of this checkout against a fake tenant (test/utils/FakeAm.mjs,
 * in separate processes, which accepts every write it is sent) with the realms alpha and
 * bravo, over a tree that holds files of both.
 *
 * Every leaf command of these three groups that declares a `[realm]` argument has to be in
 * one of the lists below (the first test fails for a new one), and every one is run with the
 * realm alpha: it must not write anything of bravo, on the tenant or in the folder of the
 * tree. A command whose tree has a folder or an object per realm is also run without a realm,
 * which must reach bravo, so that a run that is stopped before its first write cannot pass
 * for one that was narrowed.
 *
 * No tenant, no secrets, no master key, no terminal; a temporary HOME and working directory
 * keep it away from real profiles and files. Skipped on Windows: the CLI binary shim is a
 * shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 900000;
/** How many runs of the CLI are made at the same time. */
const LANES = 4;

/** The realm the runs are given, and the other one, whose objects they must not write. */
const GIVEN = 'alpha';
const OTHER = 'bravo';

/** The commands whose content is per realm: a realm limits them, and without one they cover all. */
const PUSH_PER_REALM = [
  'agents',
  'aiagents',
  'all-static',
  'apps',
  'authn',
  'authz-policies',
  'journeys',
  'oauth-cimd-profiles',
  'oauth-clients',
  'oauth-issuers',
  'oauth-software-publishers',
  'oauth2-agents',
  'org-privileges',
  'password-policy',
  'raw',
  'saml',
  'scripts',
  'secretstore-mappings',
  'services',
  'themes',
];

const PULL_PER_REALM = [
  'agents',
  'aiagents',
  'all',
  'all-static',
  'apps',
  'authn',
  'authz-policies',
  'journeys',
  'oauth-cimd-profiles',
  'oauth-clients',
  'oauth-issuers',
  'oauth-software-publishers',
  'oauth2-agents',
  'org-privileges',
  'password-policy',
  'raw',
  'saml',
  'scripts',
  'secretstore-mappings',
  'services',
  'themes',
];

/**
 * The pushes that send nothing for the root realm of an Identity Cloud tenant, so they refuse it: the library visits no
 * such realm (`realmsToVisit` of its file sets, and the applications), and the root realm has no organization privileges.
 * The other commands with per-realm content do send something for it, or fail without help: `authz-policies` pushes its
 * policy sets, `raw` its paths, `all-static` the configuration of the tenant, `org-privileges` the global privilege
 * assignments, and `journeys` already exits with 1.
 */
const NOTHING_AT_CLOUD_ROOT = [
  'agents',
  'aiagents',
  'apps',
  'authn',
  'oauth-cimd-profiles',
  'oauth-clients',
  'oauth-issuers',
  'oauth-software-publishers',
  'oauth2-agents',
  'password-policy',
  'saml',
  'scripts',
  'secretstore-mappings',
  'services',
  'themes',
];

/** The agent types that the fake tenants offer. */
const AGENT_TYPES = [
  'OAuth2Client',
  'WebAgent',
  'CIMDProfile',
  'TrustedJwtIssuer',
  'SoftwarePublisher',
  'AIAgent',
];

/** The ways to give the root realm. */
const ROOT_SPELLINGS = [
  { name: '/', realm: '/', env: {} },
  { name: 'root', realm: 'root', env: {} },
  { name: 'FRODO_REALM=/', env: { FRODO_REALM: '/' } },
];

/**
 * The commands whose content belongs to the tenant: their files are not in a folder per realm
 * and their objects are not named after one, so there is nothing of another realm to write.
 */
const PUSH_OF_THE_TENANT = [
  'access-config',
  'audit',
  'config-metadata',
  'connector-mappings',
  'connector-servers',
  'connectors',
  'cookie-domains',
  'cors',
  'csp',
  'email-provider',
  'email-templates',
  'endpoints',
  'idm-authentication',
  'iga-workflows',
  'internal-roles',
  'kba',
  'locales',
  'managed-objects',
  'nodes',
  'remote-proxies',
  'restart',
  'schedules',
  'secrets',
  'service-objects',
  'telemetry',
  'terms-and-conditions',
  'ui-config',
  'variables',
];

const PULL_OF_THE_TENANT = [
  'access-config',
  'audit',
  'config-metadata',
  'connector-mappings',
  'connector-servers',
  'connectors',
  'cookie-domains',
  'cors',
  'csp',
  'email-provider',
  'email-templates',
  'endpoints',
  'idm-authentication',
  'iga-workflows',
  'internal-roles',
  'kba',
  'locales',
  'managed-objects',
  'nodes',
  'remote-proxies',
  'schedules',
  'secrets',
  'service-objects',
  'telemetry',
  'terms-and-conditions',
  'ui-config',
  'variables',
];

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const b64url = (text) => Buffer.from(text).toString('base64url');

/** The files of one realm, as a pull writes them. Every name of an object holds the name of its realm. */
const realmFiles = (realm) => {
  const at = `realms/${realm}`;
  const agent = (type, id, more = {}) => [
    `${at}/realm-config/agents/${type}/${id}.json`,
    { _id: id, _type: { _id: type }, ...more },
  ];
  const provider = (entityId) => ({
    config: { _id: b64url(entityId), entityId, identityProvider: {} },
    metadata: `<EntityDescriptor entityID="${entityId}"/>`,
  });
  return Object.fromEntries([
    agent('OAuth2Client', `${realm}-client`, {
      coreOAuth2ClientConfig: { clientType: 'Public' },
    }),
    agent('WebAgent', `${realm}-web`),
    agent('CIMDProfile', `${realm}-cimd`),
    agent('TrustedJwtIssuer', `${realm}-issuer`, {
      issuer: `https://${realm}.example.com`,
      allowedSubjects: [],
    }),
    agent('SoftwarePublisher', `${realm}-publisher`, {
      issuer: `https://${realm}.example.com`,
    }),
    agent('AIAgent', `${realm}-aiagent`, {
      coreOAuth2ClientConfig: { clientType: 'Public' },
    }),
    [
      `${at}/authorization/resource-types/${realm}-type.json`,
      {
        uuid: `${realm}-type`,
        name: `${realm}-type`,
        patterns: [],
        actions: {},
      },
    ],
    [
      `${at}/authorization/policy-sets/${realm}-set/${realm}-set.json`,
      { name: `${realm}-set`, resourceTypeUuids: [`${realm}-type`] },
    ],
    [
      `${at}/authorization/policy-sets/${realm}-set/policies/${realm}-policy.json`,
      {
        name: `${realm}-policy`,
        applicationName: `${realm}-set`,
        resourceTypeUuid: `${realm}-type`,
      },
    ],
    [
      `${at}/password-policy/${realm}_user-password-policy.json`,
      {
        _id: `fieldPolicy/${realm}_user`,
        type: 'password-policy',
        validator: [],
      },
    ],
    [
      `${at}/themes/${realm}-theme/${realm}-theme.json`,
      { _id: `${realm}-tree-theme`, name: `${realm}-theme`, isDefault: false },
    ],
    [
      `${at}/secret-mappings/am.services.${realm}.json`,
      {
        _id: `am.services.${realm}`,
        secretId: `am.services.${realm}`,
        aliases: ['esv-example'],
      },
    ],
    [
      `${at}/scripts/scripts-config/${realm}-script.json`,
      {
        _id: `${realm}-script`,
        name: `${realm}-script`,
        context: 'AUTHENTICATION_TREE_DECISION_NODE',
        language: 'JAVASCRIPT',
        script: {
          file: `scripts-content/AUTHENTICATION_TREE_DECISION_NODE/${realm}-script.js`,
        },
      },
    ],
    [
      `${at}/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/${realm}-script.js`,
      'outcome = "true";',
    ],
    [
      `${at}/realm-config/authentication.json`,
      {
        _id: '',
        _type: { _id: 'EMPTY', collection: false, name: 'Core' },
        core: { adminAuthModule: 'Login' },
      },
    ],
    [
      `${at}/services/baseurl.json`,
      {
        _id: 'baseurl',
        _type: { _id: 'baseurl', name: 'Base URL Source', collection: false },
        source: 'REQUEST_VALUES',
      },
    ],
    [
      `${at}/journeys/${realm}-journey/${realm}-journey.json`,
      {
        _id: `${realm}-journey`,
        entryNodeId: `${realm}-node`,
        nodes: {
          [`${realm}-node`]: {
            displayName: 'n',
            nodeType: 'UsernameCollectorNode',
            x: 0,
            y: 0,
            connections: {},
          },
        },
        staticNodes: {},
      },
    ],
    [
      `${at}/journeys/${realm}-journey/nodes/n.json`,
      {
        _id: `${realm}-node`,
        _type: { _id: 'UsernameCollectorNode' },
      },
    ],
    [
      `${at}/realm-config/saml/hosted/${realm}-idp.json`,
      provider(`urn:${realm}:idp`),
    ],
    [
      `${at}/realm-config/saml/COT/${realm}-cot.json`,
      {
        _id: `${realm}-cot`,
        status: 'active',
        trustedProviders: [`urn:${realm}:idp|saml2`],
      },
    ],
    [
      `${at}/applications/${realm}-app/application.json`,
      {
        name: `${realm}-app`,
        templateName: 'web',
        templateVersion: '1.0',
        ssoEntities: { oidcId: `${realm}-app-client` },
      },
    ],
    [
      `${at}/applications/${realm}-app/oauth2-client.json`,
      {
        _id: `${realm}-app-client`,
        _type: { _id: 'OAuth2Client', name: 'OAuth2Client', collection: true },
        coreOAuth2ClientConfig: { clientType: 'Public' },
      },
    ],
    [
      `org-privileges/${realm}OrgPrivileges.json`,
      {
        _id: `${realm}OrgPrivileges`,
        privileges: [],
      },
    ],
    [
      `raw/am/json/realms/root/realms/${realm}/realm-config/webhooks/${realm}-hook.json`,
      { _id: `${realm}-hook`, url: 'https://hooks.example.com' },
    ],
    // the older form of a path names the realm after the service
    [
      `raw/am/json/${realm}/realm-config/webhooks/${realm}-older.json`,
      { _id: `${realm}-older`, url: 'https://hooks.example.com' },
    ],
  ]);
};

/** The files of the root realm, whose folder is root: every name of an object holds rootz. */
const rootFiles = () =>
  Object.fromEntries(
    Object.entries(realmFiles('rootz'))
      .filter(([file]) => file.startsWith('realms/rootz/'))
      .map(([file, content]) => [
        file.replace('realms/rootz/', 'realms/root/'),
        content,
      ])
  );

/** The files of the tenant: one small object for each command whose content is not per realm. */
const TENANT_FILES = {
  'access-config/access.json': { _id: 'access', configs: [] },
  'audit/audit.json': { _id: 'audit', auditServiceConfig: {} },
  'sync/connectors/c1.json': {
    _id: 'provisioner.openicf/c1',
    name: 'c1',
    connectorRef: { connectorName: 'x', bundleName: 'y', bundleVersion: '1' },
    configurationProperties: {},
  },
  'sync/mappings/m1/m1.json': {
    name: 'm1',
    source: 'managed/alpha_user',
    target: 'system/c1/account',
    properties: [],
  },
  'sync/rcs/provisioner.openicf.connectorinfoprovider.json': {
    _id: 'provisioner.openicf.connectorinfoprovider',
    connectorsLocation: 'connectors',
  },
  'cookie-domains/cookie-domains.json': { domains: ['example.com'] },
  'email-provider/external.email.json': { _id: 'external.email', port: 25 },
  'endpoints/e1/e1.json': {
    _id: 'endpoint/e1',
    type: 'text/javascript',
    file: 'e1.js',
  },
  'endpoints/e1/e1.js': 'var x = 1;',
  'kba/selfservice.kba.json': { _id: 'selfservice.kba', questions: {} },
  'locales/fr.json': { _id: 'uilocale/fr', admin: {} },
  'org-privileges/privilegeAssignments.json': {
    _id: 'privilegeAssignments',
    assignments: [],
  },
  'ui/ui-configuration.json': { _id: 'ui/configuration', configuration: {} },
  'raw/openidm/config/cluster.json': { _id: 'cluster', enabled: true },
};

/** The IDM configuration the fake tenant holds, which a pull of the types that live there reads. */
const idmEntities = () => ({
  'ui/themerealm': {
    _id: 'ui/themerealm',
    realm: {
      alpha: [{ _id: 'alpha-tenant-theme', name: 'alpha-tenant-theme' }],
      bravo: [{ _id: 'bravo-tenant-theme', name: 'bravo-tenant-theme' }],
    },
  },
  'fieldPolicy/alpha_user': { _id: 'fieldPolicy/alpha_user', validator: [] },
  'fieldPolicy/bravo_user': { _id: 'fieldPolicy/bravo_user', validator: [] },
  alphaOrgPrivileges: { _id: 'alphaOrgPrivileges', privileges: [] },
  bravoOrgPrivileges: { _id: 'bravoOrgPrivileges', privileges: [] },
  privilegeAssignments: { _id: 'privilegeAssignments', assignments: [] },
});

/** The config file of `pull raw`, which lists an object of each realm and one of the tenant. */
const RAW_CONFIG = [
  {
    path: '/am/json/realms/root/realms/alpha/realm-config/webhooks/alpha-hook',
  },
  {
    path: '/am/json/realms/root/realms/bravo/realm-config/webhooks/bravo-hook',
  },
  { path: '/am/json/alpha/realm-config/webhooks/alpha-older' },
  { path: '/am/json/bravo/realm-config/webhooks/bravo-older' },
  { path: '/openidm/config/cluster' },
];

/** A config file that lists objects of both realms, for each command whose file says what to pull. */
const listedForBoth = (entries) =>
  Object.fromEntries([GIVEN, OTHER].map((realm) => [realm, entries(realm)]));

const CONFIG_FILES = {
  'agents.json': listedForBoth((realm) => ({
    WebAgent: [{ id: `${realm}-web` }],
  })),
  'clients.json': listedForBoth((realm) => ({
    OAuth2Client: [{ id: `${realm}-client` }],
  })),
  'oauth2-agents.json': listedForBoth((realm) => ({
    OAuth2Client: [{ id: `${realm}-client` }],
    WebAgent: [{ id: `${realm}-web` }],
  })),
  'authz-policies.json': listedForBoth((realm) => [`${realm}-set`]),
  'saml.json': listedForBoth((realm) => ({
    samlProviders: [{ entityId: `urn:${realm}:idp` }],
    circlesOfTrust: [`${realm}-cot`],
  })),
  'raw.json': RAW_CONFIG,
  'oauth-cimd-profiles.json': listedForBoth((realm) => [
    { id: `${realm}-cimd`, overrides: {} },
  ]),
  'oauth-issuers.json': listedForBoth((realm) => [
    { id: `${realm}-issuer`, overrides: {} },
  ]),
  'oauth-software-publishers.json': listedForBoth((realm) => [
    { id: `${realm}-publisher`, overrides: {} },
  ]),
};

/** The pulls whose config file (or config folder) lists what to pull, each with the arguments that name it. */
const PULLS_WITH_A_FILE = [
  ['agents', 'agents.json'],
  ['oauth-clients', 'clients.json'],
  ['oauth2-agents', 'oauth2-agents.json'],
  ['authz-policies', 'authz-policies.json'],
  ['saml', 'saml.json'],
  ['oauth-cimd-profiles', 'oauth-cimd-profiles.json'],
  ['oauth-issuers', 'oauth-issuers.json'],
  ['oauth-software-publishers', 'oauth-software-publishers.json'],
];

/** The options a command needs, besides its realm, to run to its writes. */
const extraArguments = (verb, word, command, configDir) => {
  const has = (name) => command.options.some((o) => o.attributeName() === name);
  return [
    ...(word === 'config-metadata' ? ['-M.zion', 'matrix'] : []),
    ...(verb === 'pull' && word === 'raw'
      ? ['--config-file', path.join(configDir, 'raw.json')]
      : []),
    ...(verb === 'pull' && word === 'service-objects'
      ? ['--config-file', path.join(configDir, 'service-objects.json')]
      : []),
    ...(has('yes') ? ['-y'] : []),
  ];
};

function writeTree(folder, files) {
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(folder, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      typeof content === 'string' ? content : json(content)
    );
  }
}

/** The relative paths of the files below a folder. */
function filesOf(folder) {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(folder, path.join(entry.parentPath, entry.name))
    );
}

const isLogin = ({ url }) =>
  /authenticate|oauth2\/access_token|serverinfo|sessions|environment\/scopes|_action=logout/.test(
    url
  );

/** The requests that change a tenant (a POST that only reads is not one). */
const writesOf = (requests) =>
  requests.filter(
    ({ method, url }) =>
      ['PUT', 'PATCH', 'DELETE', 'POST'].includes(method) &&
      !isLogin({ url }) &&
      !/_action=(nextdescendents|getAllTypes|getCreatableTypes|template|schema)\b/.test(
        url
      )
  );

/** Whether a push wrote something of the given realm: a URL that names it, or the theme document, whose body does. */
const wroteOfGiven = (requests) =>
  writesOf(requests).some(
    ({ url, body }) =>
      url.includes(GIVEN) || body.includes(`${GIVEN}-tree-theme`)
  );

/** What in the requests of a push writes the other realm: a URL that names it, or a body that holds a file of it. */
const pushedOfOther = (requests) =>
  writesOf(requests)
    .filter(
      ({ url, body }) =>
        url.includes(OTHER) || body.includes(`${OTHER}-tree-theme`)
    )
    .map(({ method, url }) => `${method} ${url.split('?')[0]}`);

suite('no config command with a realm writes another realm', () => {
  let root;
  let tree;
  let configDir;
  let leaves = [];
  /** The leaf commands of config push, pull and delete, by `<verb> <word>`. */
  const commands = new Map();
  const lanes = [];
  /** The fake of a ForgeOps deployment, which a user and a password log in to and whose root realm is one of its realms. */
  let forgeopsLane;

  beforeAll(async () => {
    ensureFrodoArtifact();
    leaves = await loadLeafCommands();
    for (const leaf of leaves) {
      const match = fullName(leaf).match(
        /^frodo config (push|pull|delete)(?: (.+))?$/
      );
      if (!match) continue;
      commands.set(`${match[1]} ${match[2] ?? ''}`.trim(), leaf);
    }
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-realm-'));
    tree = path.join(root, 'tree');
    configDir = path.join(root, 'configs');
    writeTree(tree, {
      ...TENANT_FILES,
      ...realmFiles(GIVEN),
      ...realmFiles(OTHER),
      ...rootFiles(),
      // the password policy of the root realm, which only a ForgeOps or Classic deployment has, is named differently
      'realms/root/password-policy/user-password-policy.json': {
        _id: 'fieldPolicy/user',
        type: 'password-policy',
        validator: [],
      },
    });
    writeTree(configDir, {
      ...CONFIG_FILES,
      'service-objects.json': {},
    });
    for (let i = 0; i < LANES; i++) {
      const home = path.join(root, `lane-${i}`);
      fs.mkdirSync(home);
      const record = path.join(home, 'requests.jsonl');
      const fakeAm = await startFakeAm({
        journey: 'service-account',
        recordPath: record,
        acceptWrites: true,
        emptyCollections: true,
        realms: [GIVEN, OTHER],
        idmEntities: idmEntities(),
        agentTypes: AGENT_TYPES,
        variables: ['esv-example-proxy-host'],
        secrets: ['esv-example-proxy'],
      });
      lanes.push({ home, record, fakeAm });
    }
    const home = path.join(root, 'lane-forgeops');
    fs.mkdirSync(home);
    const record = path.join(home, 'requests.jsonl');
    const fakeAm = await startFakeAm({
      journey: 'password',
      logApiKeys: [],
      recordPath: record,
      acceptWrites: true,
      emptyCollections: true,
      realms: ['/', GIVEN, OTHER],
      idmEntities: idmEntities(),
      agentTypes: AGENT_TYPES,
    });
    forgeopsLane = { home, record, fakeAm };
  }, TIMEOUT);

  afterAll(() => {
    for (const lane of lanes) lane.fakeAm?.stop();
    forgeopsLane?.fakeAm?.stop();
    if (root) fs.rmSync(root, { recursive: true, force: true });
  });

  /** Runs the CLI once against the fake of a lane: the requests it made and the files it wrote. */
  async function run(lane, args, { out, env = {} } = {}) {
    const before = fs.existsSync(lane.record)
      ? readRequests(lane.record).length
      : 0;
    const host = `http://127.0.0.1:${lane.fakeAm.port}/am`;
    const argv = args.map((arg) => (arg === '{host}' ? host : arg));
    let code;
    const output = await new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, argv, {
        cwd: lane.home,
        env: {
          ...process.env,
          HOME: lane.home,
          USERPROFILE: lane.home,
          FRODO_REALM: '',
          FRODO_TEST: '',
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: serviceAccountJwk,
          NODE_OPTIONS: '',
          NO_COLOR: '1',
          ...env,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let text = '';
      child.stdout.on('data', (chunk) => (text += chunk));
      child.stderr.on('data', (chunk) => (text += chunk));
      child.once('error', reject);
      child.once('close', (status) => {
        code = status;
        resolve(text);
      });
    });
    return {
      code,
      output,
      requests: fs.existsSync(lane.record)
        ? readRequests(lane.record).slice(before)
        : [],
      files: out ? filesOf(out) : [],
    };
  }

  /** Runs every task, LANES at a time. */
  async function inLanes(tasks) {
    const queue = [...tasks];
    await Promise.all(
      lanes.map(async (lane) => {
        for (let task = queue.shift(); task; task = queue.shift()) {
          await task(lane);
        }
      })
    );
  }

  const pushArgs = (word, realm) => [
    'config',
    'push',
    ...word.split(' '),
    '{host}',
    ...(realm ? [realm] : []),
    '--type',
    'cloud',
    '-D',
    tree,
    ...extraArguments('push', word, commands.get(`push ${word}`), configDir),
  ];

  const pullArgs = (word, realm, out) => [
    'config',
    'pull',
    ...word.split(' '),
    '{host}',
    ...(realm ? [realm] : []),
    '--type',
    'cloud',
    '-D',
    out,
    ...extraArguments('pull', word, commands.get(`pull ${word}`), configDir),
  ];

  it('knows the content of every push, pull and delete command that takes a realm', () => {
    const takingRealm = [...commands]
      .filter(([, leaf]) =>
        leaf.registeredArguments.some((a) => a.name() === 'realm')
      )
      .map(([name]) => name)
      .sort();
    const known = [
      ...[...PUSH_PER_REALM, ...PUSH_OF_THE_TENANT].map((w) => `push ${w}`),
      ...[...PULL_PER_REALM, ...PULL_OF_THE_TENANT].map((w) => `pull ${w}`),
      'delete',
    ].sort();
    // a new command that takes a realm has to say what its content is per
    expect(takingRealm).toEqual(known);
  });

  it(
    'push: with a realm nothing of another realm is written, and without one every realm is',
    async () => {
      const problems = [];
      await inLanes([
        ...[...PUSH_PER_REALM, ...PUSH_OF_THE_TENANT].map(
          (word) => async (lane) => {
            const { requests, output } = await run(lane, pushArgs(word, GIVEN));
            const wrong = pushedOfOther(requests);
            if (wrong.length > 0) {
              problems.push(`push ${word} ${GIVEN} wrote ${wrong.join(', ')}`);
            }
            if (PUSH_PER_REALM.includes(word) && !wroteOfGiven(requests)) {
              problems.push(
                `push ${word} ${GIVEN} wrote nothing of ${GIVEN}:\n${output}`
              );
            }
          }
        ),
        ...PUSH_PER_REALM.map((word) => async (lane) => {
          const { requests, output } = await run(lane, pushArgs(word));
          if (pushedOfOther(requests).length === 0) {
            problems.push(
              `push ${word} without a realm wrote nothing of ${OTHER}:\n${output}`
            );
          }
        }),
      ]);
      expect(problems.sort()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'pull: with a realm no request and no file is of another realm, and without one every realm is',
    async () => {
      const problems = [];
      // the list of the applications of a realm is what tells which connectors and mappings an application owns: the
      // connectors and mappings belong to the tenant, so the applications of every realm are read, and no file is written
      const namingOther = (requests) =>
        requests
          .filter(
            ({ method, url }) =>
              url.includes(OTHER) &&
              !(
                method === 'GET' &&
                url.startsWith(`/openidm/managed/${OTHER}_application?`)
              )
          )
          .map(({ method, url }) => `${method} ${url.split('?')[0]}`);
      await inLanes([
        ...[...PULL_PER_REALM, ...PULL_OF_THE_TENANT].map(
          (word) => async (lane) => {
            const out = fs.mkdtempSync(path.join(root, 'out-'));
            const { requests, files, output } = await run(
              lane,
              pullArgs(word, GIVEN, out),
              { out }
            );
            const written = files.filter((file) => file.includes(OTHER));
            if (written.length > 0) {
              problems.push(
                `pull ${word} ${GIVEN} wrote the files ${written.join(', ')}`
              );
            }
            const asked = namingOther(requests);
            if (PULL_PER_REALM.includes(word) && asked.length > 0) {
              problems.push(
                `pull ${word} ${GIVEN} asked for ${[...new Set(asked)].join(', ')}\n${output}`
              );
            }
          }
        ),
        ...PULL_PER_REALM.map((word) => async (lane) => {
          const out = fs.mkdtempSync(path.join(root, 'out-'));
          const { requests, files, output } = await run(
            lane,
            pullArgs(word, undefined, out),
            { out }
          );
          // the list of the applications of a realm is left out above, and it is what a pull of the applications asks for
          const reached =
            word === 'apps'
              ? requests.filter(({ url }) => url.includes(OTHER))
              : namingOther(requests);
          if (
            reached.length === 0 &&
            !files.some((file) => file.includes(OTHER))
          ) {
            problems.push(
              `pull ${word} without a realm did not reach ${OTHER}:\n${output}`
            );
          }
        }),
      ]);
      expect(problems.sort()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'pull with a config file that lists both realms: a realm that is given limits it, without one both are pulled',
    async () => {
      const problems = [];
      const namingOther = (requests) =>
        requests.filter(({ url }) => url.includes(OTHER));
      const cases = [
        ...PULLS_WITH_A_FILE.map(([word, file]) => [
          word,
          ['--config-file', path.join(configDir, file)],
        ]),
        // the steps of pull all that read a file of the config folder
        ['all', ['-C', configDir]],
      ];
      await inLanes(
        cases.flatMap(([word, more]) => [
          async (lane) => {
            const out = fs.mkdtempSync(path.join(root, 'out-'));
            const { requests, files, output } = await run(
              lane,
              [...pullArgs(word, GIVEN, out), ...more],
              { out }
            );
            const asked = namingOther(requests).filter(
              ({ method, url }) =>
                !(
                  method === 'GET' &&
                  url.startsWith(`/openidm/managed/${OTHER}_application?`)
                )
            );
            const written = files.filter((file) => file.includes(OTHER));
            if (asked.length > 0 || written.length > 0) {
              problems.push(
                `pull ${word} ${GIVEN} ${more[0]} reached ${OTHER}: ${[...new Set(asked.map((r) => r.url))].join(', ')} ${written.join(', ')}\n${output}`
              );
            }
          },
          async (lane) => {
            const out = fs.mkdtempSync(path.join(root, 'out-'));
            const { requests, output } = await run(
              lane,
              [...pullArgs(word, undefined, out), ...more],
              { out }
            );
            if (namingOther(requests).length === 0) {
              problems.push(
                `pull ${word} ${more[0]} without a realm did not reach ${OTHER}:\n${output}`
              );
            }
          },
        ])
      );
      expect(problems.sort()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'a selector of another realm, FRODO_REALM and the config-manager spelling',
    async () => {
      const problems = [];
      const refused = async (lane, args, words) => {
        const { requests, output } = await run(lane, args);
        if (pushedOfOther(requests).length > 0 || !output.includes(words)) {
          problems.push(
            `${args.slice(1, 4).join(' ')} was not refused:\n${output}`
          );
        }
      };
      await inLanes([
        (lane) =>
          refused(
            lane,
            [
              ...pushArgs('org-privileges', GIVEN),
              '-i',
              `${OTHER}OrgPrivileges`,
            ],
            'is not of realm'
          ),
        (lane) =>
          refused(
            lane,
            [
              ...pushArgs('raw', GIVEN),
              '--path',
              `/am/json/realms/root/realms/${OTHER}/realm-config/webhooks/${OTHER}-hook`,
            ],
            'is not of realm'
          ),
        async (lane) => {
          const out = fs.mkdtempSync(path.join(root, 'out-'));
          await refused(
            lane,
            [
              ...pullArgs('raw', GIVEN, out),
              '--path',
              `/am/json/realms/root/realms/${OTHER}/realm-config/webhooks/${OTHER}-hook`,
            ],
            'is not of realm'
          );
        },
        // FRODO_REALM is the realm of a run that names none
        ...['agents', 'oauth-clients', 'authz-policies', 'org-privileges'].map(
          (word) => async (lane) => {
            const { requests, output } = await run(lane, pushArgs(word), {
              env: { FRODO_REALM: GIVEN },
            });
            if (pushedOfOther(requests).length > 0 || !wroteOfGiven(requests)) {
              problems.push(
                `FRODO_REALM did not limit push ${word}:\n${output}`
              );
            }
          }
        ),
        // the old spelling of the group is the same command
        async (lane) => {
          const args = pushArgs('oauth-clients', GIVEN);
          args.splice(0, 1, 'config-manager');
          const { requests } = await run(lane, args);
          if (pushedOfOther(requests).length > 0) {
            problems.push(
              'config-manager push oauth-clients wrote another realm'
            );
          }
        },
      ]);
      expect(problems.sort()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'the root realm: a Cloud tenant refuses it where it has nothing of the type, and a ForgeOps deployment covers it alone',
    async () => {
      const problems = [];
      const failed = async (lane, name, args, words, env = {}) => {
        const { requests, output, code } = await run(lane, args, { env });
        if (
          code !== 1 ||
          writesOf(requests).length > 0 ||
          !output.includes(words)
        ) {
          problems.push(`${name} was not refused (exit ${code}):\n${output}`);
        }
      };
      const noSuch = 'The root realm of an Identity Cloud tenant has no';
      const nothingListed = 'The config file lists nothing for realm';
      const newFolder = () => fs.mkdtempSync(path.join(root, 'out-'));
      const pullWithFile = (word, file, realm) => [
        ...pullArgs(word, realm, newFolder()),
        '--config-file',
        path.join(configDir, file),
      ];
      await inLanes([
        ...NOTHING_AT_CLOUD_ROOT.flatMap((word) =>
          ROOT_SPELLINGS.map(
            ({ name, realm, env }) =>
              (lane) =>
                failed(
                  lane,
                  `push ${word} ${name}`,
                  pushArgs(word, realm),
                  noSuch,
                  env
                )
          )
        ),
        // the configuration of a realm cannot be named for the root realm
        (lane) =>
          failed(
            lane,
            'push org-privileges / -i of a realm',
            [...pushArgs('org-privileges', '/'), '-i', `${GIVEN}OrgPrivileges`],
            noSuch
          ),
        // (the config file of the dedicated agent types holds overrides only: it does not select what is pulled)
        ...PULLS_WITH_A_FILE.filter(
          ([word]) => !/^oauth-(cimd|issuers|software)/.test(word)
        ).flatMap(([word, file]) => [
          (lane) =>
            failed(
              lane,
              `pull ${word} with a file and a mistyped realm`,
              pullWithFile(word, file, 'alhpa'),
              nothingListed
            ),
          (lane) =>
            failed(
              lane,
              `pull ${word} with a file and root`,
              pullWithFile(word, file, 'root'),
              ['agents', 'oauth-clients', 'oauth2-agents', 'saml'].includes(
                word
              )
                ? noSuch
                : nothingListed
            ),
        ]),
        // the older form of an API path names the realm after the service
        (lane) =>
          failed(
            lane,
            'push raw with a path of the older form',
            [
              ...pushArgs('raw', GIVEN),
              '--path',
              `/am/json/${OTHER}/realm-config/webhooks/${OTHER}-older`,
            ],
            'is not of realm'
          ),
        (lane) =>
          failed(
            lane,
            'push raw with a mistyped realm',
            pushArgs('raw', 'alhpa'),
            'is not a realm of the tenant'
          ),
        (lane) =>
          failed(
            lane,
            'pull raw with a mistyped realm',
            pullArgs('raw', 'alhpa', newFolder()),
            'is not a realm of the tenant'
          ),
      ]);
      // no push succeeds without doing anything with the root realm of this Cloud tenant
      await inLanes(
        PUSH_PER_REALM.flatMap((word) =>
          ROOT_SPELLINGS.map(({ name, realm, env }) => async (lane) => {
            const { requests, output, code } = await run(
              lane,
              pushArgs(word, realm),
              { env }
            );
            if (code === 0 && writesOf(requests).length === 0) {
              problems.push(`push ${word} ${name} did nothing:\n${output}`);
            }
          })
        )
      );
      // nor with a realm that does not exist
      await inLanes(
        [
          'agents',
          'oauth-clients',
          'oauth2-agents',
          'authz-policies',
          'org-privileges',
          'raw',
        ].map((word) => async (lane) => {
          const { requests, output, code } = await run(
            lane,
            pushArgs(word, 'alhpa')
          );
          if (code === 0 || pushedOfOther(requests).length > 0) {
            problems.push(`push ${word} alhpa succeeded:\n${output}`);
          }
        })
      );
      // on ForgeOps the root realm is a realm like the others, with a folder of its own, root
      // (the secret mappings are Cloud only; the organization privileges of the tree hold no file of the root realm)
      const onForgeOps = [
        ...['agents', 'oauth-clients', 'authz-policies'].map((word) => [
          word,
          GIVEN,
        ]),
        ...[...NOTHING_AT_CLOUD_ROOT, 'authz-policies']
          .filter((word) => word !== 'secretstore-mappings')
          .map((word) => [word, '/']),
      ];
      for (const [word, realm] of onForgeOps) {
        const args = pushArgs(word, realm);
        args.splice(args.indexOf('--type'), 2, '-m', 'forgeops');
        const { requests, output, code } = await run(forgeopsLane, args, {
          env: {
            FRODO_SA_ID: '',
            FRODO_SA_JWK: '',
            FRODO_USERNAME: 'admin',
            FRODO_PASSWORD: 'secret',
            FRODO_TEST: '1',
          },
        });
        const writes = writesOf(requests);
        // a file of the root realm by its name, a URL of the root realm itself, or its password policy
        const ofRoot = writes.filter(
          ({ url, body }) =>
            url.includes('rootz') ||
            body.includes('rootz') ||
            /\/am\/json\/realms\/root\/(?!realms\/)|\/openidm\/config\/fieldPolicy\/user\b/.test(
              url
            )
        );
        // (the themes of every realm are one document of IDM, which holds what the tenant has of the other realms)
        const ofGiven = writes.filter(({ url, body }) =>
          url.includes('ui/themerealm')
            ? body.includes(`${GIVEN}-tree-theme`)
            : url.includes(GIVEN) || body.includes(GIVEN)
        );
        const wanted = realm === '/' ? ofRoot : ofGiven;
        const unwanted = realm === '/' ? ofGiven : ofRoot;
        if (
          code !== 0 ||
          wanted.length === 0 ||
          unwanted.length > 0 ||
          pushedOfOther(requests).length > 0
        ) {
          problems.push(
            `ForgeOps push ${word} ${realm} (exit ${code}, ${wanted.length} wanted and ${unwanted.length} unwanted writes):\n${output}`
          );
        }
      }
      expect(problems.sort()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'the root realm of a Cloud tenant stays open to what belongs to it or to the whole tenant',
    async () => {
      const problems = [];
      const legitimate = path.join(root, 'legitimate');
      const onlyRealms = path.join(root, 'only-realms');
      const hook = `raw/am/json/realms/root/realms/${GIVEN}/realm-config/webhooks/${GIVEN}-hook.json`;
      writeTree(legitimate, {
        ...rootFiles(),
        'cors/cors-config.json': fs.readFileSync(
          'test/e2e/exports/fr-config-manager/forgeops/cors/cors-config.json',
          'utf8'
        ),
        'org-privileges/privilegeAssignments.json':
          TENANT_FILES['org-privileges/privilegeAssignments.json'],
        [`org-privileges/${GIVEN}OrgPrivileges.json`]:
          realmFiles(GIVEN)[`org-privileges/${GIVEN}OrgPrivileges.json`],
        'raw/am/json/realms/root/realm-config/services/rootService.json': {
          _id: 'rootService',
        },
        'raw/am/json/global-config/services/globalService.json': {
          _id: 'globalService',
        },
        'raw/openidm/config/cluster.json': { _id: 'cluster' },
        [hook]: { _id: `${GIVEN}-hook` },
      });
      writeTree(onlyRealms, {
        [hook]: { _id: `${GIVEN}-hook` },
        [`org-privileges/${GIVEN}OrgPrivileges.json`]:
          realmFiles(GIVEN)[`org-privileges/${GIVEN}OrgPrivileges.json`],
      });
      const argsIn = (folder, word, realm) =>
        pushArgs(word, realm).map((arg) => (arg === tree ? folder : arg));
      const writtenBy = (requests) =>
        [
          ...new Set(
            writesOf(requests).map(
              ({ url }) => url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
            )
          ),
        ].sort();
      /** The paths that each of these pushes writes for the root realm. */
      const WRITES = {
        // the CORS service is global configuration of AM, and the filter one of IDM
        cors: [
          '/am/json/global-config/services/CorsService',
          '/am/json/global-config/services/CorsService/configuration/cors',
          '/openidm/config/servletfilter/cors',
        ],
        'authz-policies': [
          '/am/json/realms/root/applications/rootz-set',
          '/am/json/realms/root/policies/rootz-policy',
          '/am/json/realms/root/resourcetypes/rootz-type',
        ],
        raw: [
          '/am/json/global-config/services/globalService',
          '/am/json/realms/root/realm-config/services/rootService',
          '/openidm/config/cluster',
        ],
        // the global privilege assignments belong to no realm
        'org-privileges': ['/openidm/config/privilegeAssignments'],
      };
      await inLanes(
        Object.entries(WRITES).flatMap(([word, expected]) =>
          ROOT_SPELLINGS.map(({ name, realm, env }) => async (lane) => {
            const { requests, output, code } = await run(
              lane,
              argsIn(legitimate, word, realm),
              { env }
            );
            const written = writtenBy(requests);
            if (code !== 0 || json(written) !== json(expected)) {
              problems.push(
                `push ${word} ${name} (exit ${code}) wrote ${written.join(', ')}:\n${output}`
              );
            }
          })
        )
      );
      await inLanes([
        // the push of the whole static configuration writes the tenant's, and nothing of another realm
        async (lane) => {
          const { requests, output } = await run(
            lane,
            pushArgs('all-static', '/')
          );
          const written = writtenBy(requests);
          if (
            !written.includes('/openidm/config/ui/configuration') ||
            pushedOfOther(requests).length > 0
          ) {
            problems.push(
              `push all-static / wrote ${written.join(', ')}:\n${output}`
            );
          }
        },
        // with nothing of the root realm and nothing of the tenant in the folder, there is nothing to push
        ...['raw', 'org-privileges'].map((word) => async (lane) => {
          const { requests, output, code } = await run(
            lane,
            argsIn(onlyRealms, word, '/')
          );
          if (code !== 1 || writesOf(requests).length > 0) {
            problems.push(
              `push ${word} / of a folder of realms (exit ${code}):\n${output}`
            );
          }
        }),
      ]);
      expect(problems.sort()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'a push for one realm says which realms of the tree it leaves alone',
    async () => {
      const problems = [];
      const folders = path.join(root, 'left-alone');
      writeTree(folders, {
        ...realmFiles(GIVEN),
        ...realmFiles(OTHER),
        ...rootFiles(),
        'org-privileges/privileges.json': { _id: 'privileges', privileges: [] },
        [`realms/${GIVEN}/sub/realm-config/agents/WebAgent/sub-web.json`]: {
          _id: 'sub-web',
          _type: { _id: 'WebAgent' },
        },
      });
      const argsIn = (word, realm) =>
        pushArgs(word, realm).map((arg) => (arg === tree ? folders : arg));
      const forgeopsArgs = (word, realm) => {
        const args = argsIn(word, realm);
        args.splice(args.indexOf('--type'), 2, '-m', 'forgeops');
        return args;
      };
      const line = (realm, what, realms) =>
        `Only realm '${realm}' was asked for: the ${what} of the realm ${realms
          .map((name) => `'${name}'`)
          .join(', ')} are not pushed.`;
      const check = (name, output, wanted) => {
        const said = output
          .split('\n')
          .filter((l) => l.includes('are not pushed.'));
        const unwanted = said.filter((l) => !wanted || !l.includes(wanted));
        if ((wanted && said.length === 0) || unwanted.length > 0) {
          problems.push(`${name} said ${JSON.stringify(said)}:\n${output}`);
        }
      };
      // the root realm of a Cloud tenant gets nothing but policies from any push, and it has no sub-realms
      await inLanes(
        [
          ['agents', 'agents', [OTHER]],
          ['oauth-clients', 'OAuth2 clients', [OTHER]],
          ['oauth2-agents', 'agents and OAuth2 clients', [OTHER]],
          ['authz-policies', 'authorization policies', ['/', OTHER]],
          ['org-privileges', 'organization privileges', [OTHER]],
          ['all-static', 'organization privileges', [OTHER]],
        ].flatMap(([word, what, realms]) => [
          async (lane) => {
            const { output } = await run(lane, argsIn(word, GIVEN));
            // the static configuration holds no agents, and its policies are not among its steps
            check(`push ${word} ${GIVEN}`, output, line(GIVEN, what, realms));
          },
          async (lane) => {
            const { output } = await run(lane, argsIn(word));
            check(`push ${word}`, output);
          },
        ])
      );
      const env = {
        FRODO_SA_ID: '',
        FRODO_SA_JWK: '',
        FRODO_USERNAME: 'admin',
        FRODO_PASSWORD: 'secret',
        FRODO_TEST: '1',
      };
      // one run at a time: the ForgeOps fake has one record file
      for (const [word, realm, what, realms] of [
        ['agents', GIVEN, 'agents', ['/', `${GIVEN}/sub`, OTHER]],
        ['agents', '/', 'agents', [GIVEN, `${GIVEN}/sub`, OTHER]],
        ['oauth-clients', GIVEN, 'OAuth2 clients', ['/', OTHER]],
        ['authz-policies', GIVEN, 'authorization policies', ['/', OTHER]],
        ['org-privileges', GIVEN, 'organization privileges', ['/', OTHER]],
      ]) {
        const { output } = await run(forgeopsLane, forgeopsArgs(word, realm), {
          env,
        });
        check(
          `ForgeOps push ${word} ${realm}`,
          output,
          line(realm, what, realms)
        );
      }
      expect(problems.sort()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'delete: with --realm-only nothing of another realm is deleted, and without it every realm is planned',
    async () => {
      const problems = [];
      const args = (...more) => [
        'config',
        'delete',
        '--all',
        ...more,
        '-y',
        '{host}',
        GIVEN,
        '--type',
        'cloud',
      ];
      await inLanes([
        async (lane) => {
          const { requests, output } = await run(lane, args('--realm-only'));
          const touched = requests.filter(({ url }) => url.includes(OTHER));
          if (touched.length > 0) {
            problems.push(
              `delete --realm-only ${GIVEN} touched ${touched.map((r) => r.url).join(', ')}\n${output}`
            );
          }
          if (!requests.some(({ url }) => url.includes(GIVEN))) {
            problems.push(
              `delete --realm-only ${GIVEN} never asked for it:\n${output}`
            );
          }
        },
        async (lane) => {
          // the realm that is named without --realm-only is refused: the whole tenant would be deleted
          const { requests } = await run(lane, args());
          if (writesOf(requests).length > 0) {
            problems.push('delete without --realm-only wrote to the tenant');
          }
        },
      ]);
      expect(problems.sort()).toEqual([]);
    },
    TIMEOUT
  );
});
