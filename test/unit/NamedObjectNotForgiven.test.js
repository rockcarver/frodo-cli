import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from '@jest/globals';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * A command that names one object, to pull, import or push it, has failed when that object, or something that it
 * needs, is not delivered: `--allow-failures` is for the other items of a run, and here there are none. The same
 * failure in the run that names no object is still forgiven by the option.
 *
 * Every row is the real CLI of this checkout against a fake tenant (`test/utils/FakeAm.mjs`) through the real
 * library. The failure of a pull is a folder where the file of the object has to be written: the pull is run once
 * to learn the files that it writes, and then again with the folder in the way. A push sends what a pull wrote to a
 * tenant that refuses the writes.
 *
 * No tenant, no secret, no master key, no terminal; a temporary HOME and working directory. Skipped on Windows:
 * the CLI binary shim is a shell script.
 */

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

const TIMEOUT = 120000;
const FORGIVEN = 'The exit code stays 0 because --allow-failures was given.';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const NODE = '11111111-1111-4111-8111-111111111111';
const INNER_NODE = '22222222-2222-4222-8222-222222222222';
const CUSTOM_NODE = '7a696f6e000000000000000000000000-1';

const tree = (_id, nodeId, nodeType) => ({
  _id,
  entryNodeId: nodeId,
  nodes: { [nodeId]: { nodeType, displayName: nodeType, connections: {} } },
  staticNodes: {},
  uiConfig: {},
  enabled: true,
});

/** A tenant that holds one object named `zion` of every type that a command can name. */
const world = () => ({
  realms: ['alpha'],
  agents: {
    alpha: {
      WebAgent: [{ _id: 'zion' }],
      OAuth2Client: [{ _id: 'zion' }],
      SoftwarePublisher: [{ _id: 'zion' }],
    },
  },
  authz: {
    alpha: {
      policies: [
        {
          _id: 'zion',
          name: 'zion',
          applicationName: 'zion',
          resourceTypeUuid: 'zion-rt',
        },
      ],
      policySets: [{ name: 'zion', resourceTypeUuids: ['zion-rt'] }],
      resourceTypes: [{ uuid: 'zion-rt', name: 'zion' }],
    },
  },
  managedObjectsStore: true,
  managedObjects: {
    alpha_application: [
      {
        _id: 'zion',
        name: 'zion',
        templateName: 'web',
        ssoEntities: { oidcId: 'zion' },
        mappingNames: [],
      },
    ],
  },
  idmEntities: {
    'external.idm/zion': {
      _id: 'external.idm/zion',
      instanceUrl: 'https://matrix.example.com',
    },
    'provisioner.openicf/zion': {
      _id: 'provisioner.openicf/zion',
      connectorRef: { connectorName: 'x' },
    },
    sync: {
      _id: 'sync',
      mappings: [{ name: 'zion', source: 'a', target: 'b' }],
    },
    'emailTemplate/zion': { _id: 'emailTemplate/zion' },
    'endpoint/zion': {
      _id: 'endpoint/zion',
      type: 'text/javascript',
      source: 'x',
    },
    'uilocale/zion': { _id: 'uilocale/zion' },
    'schedule/zion': { _id: 'schedule/zion' },
    'ui/themerealm': {
      _id: 'ui/themerealm',
      realm: { alpha: [{ _id: 'zion', name: 'zion' }] },
    },
    managed: { _id: 'managed', objects: [{ name: 'zion' }] },
    alphaOrgPrivileges: { _id: 'alphaOrgPrivileges', privileges: [] },
  },
  internalRoles: [
    {
      _id: 'zion',
      name: 'zion',
      privileges: [{ path: 'managed/alpha_user', permissions: ['VIEW'] }],
    },
  ],
  journeyStore: {
    alpha: {
      trees: [{ ...tree('zion', NODE, 'UsernameCollectorNode'), nodes: {} }],
      nodes: [],
    },
  },
  scriptStore: { alpha: [{ name: 'zion', _id: 'zion' }] },
  realmServices: {
    realms: {
      alpha: [
        {
          _id: 'zion',
          body: { _id: 'zion', _type: { _id: 'zion' } },
          nextDescendents: [],
        },
      ],
    },
  },
  oauthIssuers: ['zion'],
  oauthCimdProfiles: ['zion'],
  igaWorkflows: [
    { id: 'zion', name: 'zion', status: 'published', mutable: true, steps: [] },
  ],
  esvSecrets: [
    { _id: 'zion', versions: [{ version: '1', status: 'ENABLED' }] },
  ],
  variableStore: [{ _id: 'zion', valueBase64: 'eA==' }],
  secretStores: {
    stores: [{ _id: 'ESV', type: 'GoogleSecretManagerSecretStoreProvider' }],
    mappings: { ESV: [{ secretId: 'zion', aliases: ['a'] }] },
  },
  telemetry: { otlp: [{ id: 'zion', enabled: true }], splunk: [] },
});

const nodeList = {
  result: [
    {
      _id: CUSTOM_NODE,
      displayName: 'zion',
      serviceName: CUSTOM_NODE.replace(/-1$/, ''),
      outcomes: ['yes'],
      script: '// zion\n',
    },
  ],
  resultCount: 1,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'EXACT',
  totalPagedResults: 1,
  remainingPagedResults: -1,
};

/** The SAML configuration of alpha, which the fake takes from its environment (test/utils/FakeAmSaml.mjs). */
const SAML = {
  alpha: {
    providers: [
      {
        location: 'hosted',
        entityId: 'zion',
        config: { entityId: 'zion', identityProvider: {} },
      },
    ],
    circles: [{ _id: 'zion', trustedProviders: ['zion|saml2'] }],
  },
};

/**
 * `type`, the arguments that name the one object (`named`), the arguments of the same pull without a name (`all`),
 * and, where it is not the default, how the tenant is set up.
 */
const PULLS = [
  { type: 'agents', named: ['-i', 'zion'] },
  {
    type: 'aiagents',
    named: ['-i', 'zion'],
    classic: true,
    fake: {
      agents: { alpha: {} },
      aiAgents: [{ _id: 'zion', _type: { _id: 'AIAgent' } }],
    },
  },
  { type: 'applications', named: ['-i', 'zion'] },
  { type: 'applications', named: ['-n', 'zion'] },
  { type: 'authz-policies', named: ['-i', 'zion'] },
  { type: 'authz-policies', named: ['--set-id', 'zion'] },
  { type: 'connector-definitions', named: ['-i', 'zion'] },
  { type: 'connector-mappings', named: ['-i', 'zion'] },
  { type: 'custom-nodes', named: ['-i', CUSTOM_NODE] },
  { type: 'custom-nodes', named: ['-n', 'zion'] },
  { type: 'email-templates', named: ['-i', 'zion'] },
  { type: 'endpoints', named: ['-i', 'zion'] },
  { type: 'iga-workflows', named: ['-i', 'zion'] },
  { type: 'internal-roles', named: ['-i', 'zion'] },
  { type: 'internal-roles', named: ['-n', 'zion'] },
  { type: 'journeys', named: ['-i', 'zion'] },
  { type: 'locales', named: ['-i', 'zion'] },
  { type: 'managed-objects', named: ['-i', 'zion'] },
  {
    type: 'oauth-cimd-profiles',
    named: ['-i', 'zion'],
    fake: { agents: undefined },
  },
  { type: 'oauth-clients', named: ['-i', 'zion'] },
  { type: 'oauth-issuers', named: ['-i', 'zion'] },
  { type: 'oauth-software-publishers', named: ['-i', 'zion'] },
  {
    type: 'oauth2-agents',
    named: ['-i', 'zion'],
    // one object of the id: an id that two of them have is refused
    fake: { agents: { alpha: { OAuth2Client: [{ _id: 'zion' }] } } },
  },
  { type: 'org-privileges', named: ['-i', 'alphaOrgPrivileges'] },
  { type: 'remote-proxies', named: ['-i', 'zion'] },
  { type: 'saml', named: ['-i', 'zion'] },
  { type: 'saml', named: ['--cot-id', 'zion'] },
  { type: 'schedules', named: ['-i', 'zion'] },
  { type: 'scripts', named: ['-i', 'zion'] },
  { type: 'scripts', named: ['-n', 'zion'] },
  { type: 'secret-mappings', named: ['-i', 'zion'] },
  { type: 'secrets', named: ['-i', 'zion'] },
  { type: 'services', named: ['-i', 'zion'] },
  { type: 'telemetry', named: ['-i', 'zion'] },
  { type: 'themes', named: ['-i', 'zion'] },
  { type: 'themes', named: ['-n', 'zion'] },
  { type: 'variables', named: ['-i', 'zion'] },
];

/** Pulls in which the object is delivered and something that it needs is not: the tenant refuses that read. */
const NEEDS = [
  {
    title: 'journeys -i, a script that the journey needs cannot be read',
    type: 'journeys',
    named: ['-i', 'zion'],
    refused: '/scripts/zion',
    fake: {
      journeyStore: {
        alpha: {
          trees: [tree('zion', NODE, 'ScriptedDecisionNode')],
          nodes: [
            {
              _id: NODE,
              _type: { _id: 'ScriptedDecisionNode' },
              script: 'zion',
              outcomes: ['yes'],
            },
          ],
        },
      },
    },
  },
  {
    title: 'journeys -i, an inner journey of the journey cannot be read',
    type: 'journeys',
    named: ['-i', 'zion'],
    refused: '/authenticationtrees/trees/matrix',
    fake: {
      journeyStore: {
        alpha: {
          trees: [
            tree('zion', INNER_NODE, 'InnerTreeEvaluatorNode'),
            { ...tree('matrix', NODE, 'UsernameCollectorNode'), nodes: {} },
          ],
          nodes: [
            {
              _id: INNER_NODE,
              _type: { _id: 'InnerTreeEvaluatorNode' },
              tree: 'matrix',
            },
          ],
        },
      },
    },
  },
];

/** What a type needs besides, so that its push gets as far as the writes. */
const PUSH_SETUP = {
  applications: {
    fake: {
      agents: {
        alpha: {
          OAuth2Client: [
            {
              _id: 'zion',
              coreOAuth2ClientConfig: { clientType: 'Public' },
            },
          ],
        },
      },
    },
  },
  journeys: {
    fake: {
      journeyStore: {
        alpha: {
          trees: [tree('zion', NODE, 'UsernameCollectorNode')],
          nodes: [{ _id: NODE, _type: { _id: 'UsernameCollectorNode' } }],
        },
      },
    },
  },
  // a refused write of the type itself ends the run whatever is named: the write that can be forgiven is that of a
  // custom relationship schema
  'managed-objects': {
    files: {
      'managed-objects/zion/zion.json': JSON.stringify({ name: 'zion' }),
      'managed-objects/zion/schema/zion.schema.manager.json': JSON.stringify({
        _id: 'manager',
        type: 'relationship',
      }),
    },
    fake: { idmSchemaProperties: {} },
    refused: [{ method: 'PUT', path: '/openidm/schema/' }],
  },
  csp: {
    fake: {
      contentSecurityPolicy: {
        enforced: { active: true, directives: { 'default-src': ["'self'"] } },
        'report-only': { active: false, directives: {} },
      },
    },
  },
  // a push of a secret writes a new version of it with a POST
  secrets: {
    env: { ZION_1: 'matrix' },
    refused: [{ method: 'POST', path: '/environment/secrets/' }],
  },
  telemetry: { named: ['-c', 'otlp', '-i', 'zion'], pull: ['-i', 'zion'] },
  variables: { env: { ZION: 'matrix' } },
};

/**
 * The named pushes: the tree is what a pull of the tenant writes (or the `files` of the setup), and the tenant
 * refuses the writes. `pull` is the pull that makes the tree where it is not the pull of the same name.
 */
const PUSHES = [
  ...PULLS.filter(({ type }) =>
    [
      'aiagents',
      'applications',
      'connector-definitions',
      'custom-nodes',
      'email-templates',
      'endpoints',
      'iga-workflows',
      'internal-roles',
      'journeys',
      'locales',
      'managed-objects',
      'oauth-cimd-profiles',
      'oauth-issuers',
      'oauth-software-publishers',
      'org-privileges',
      'remote-proxies',
      'saml',
      'schedules',
      'scripts',
      'secret-mappings',
      'secrets',
      'services',
      'telemetry',
      'themes',
      'variables',
    ].includes(type)
  ).filter(({ named }) => named[0] !== '--cot-id'),
  // `-n` is a name of a push only: the pull takes both policies
  { type: 'csp', named: ['-n', 'enforced'], pull: [] },
].map((row) => {
  const setup = PUSH_SETUP[row.type] ?? {};
  return { ...row, ...setup, fake: { ...row.fake, ...setup.fake } };
});

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('--allow-failures and a command that names one object', () => {
  let home;
  let work;
  const fakes = [];

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-named-home-'));
    work = [];
  });

  afterEach(() => {
    for (const fake of fakes.splice(0)) fake.stop();
    fs.rmSync(home, { recursive: true, force: true });
    for (const folder of work)
      fs.rmSync(folder, { recursive: true, force: true });
  });

  /** Every file below a folder, relative to it. */
  const filesOf = (root, folder = root) =>
    fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(folder, entry.name);
      return entry.isDirectory()
        ? filesOf(root, full)
        : [path.relative(root, full)];
    });

  /** Runs one command in a new working directory that holds `files` and the empty folders `dirs`. */
  async function run(
    words,
    args,
    { fake = {}, classic = false, files = {}, dirs = [], env: more = {} } = {}
  ) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-named-work-'));
    work.push(folder);
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      fs.writeFileSync(path.join(folder, file), text);
    }
    for (const dir of dirs) {
      fs.mkdirSync(path.join(folder, dir), { recursive: true });
    }
    process.env.FAKE_AM_SAML_TENANT = JSON.stringify(SAML);
    const server = await startFakeAm({
      journey: classic ? 'password' : 'service-account',
      ...world(),
      ...fake,
    });
    delete process.env.FAKE_AM_SAML_TENANT;
    fakes.push(server);
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      FRODO_REALM: '',
      FRODO_TEST: '1',
      FRODO_NO_CACHE: 'true',
      FRODO_NO_PROMPT: '1',
      FRODO_NO_UPDATE_CHECK: '1',
      ...(classic ? { FRODO_USERNAME: 'admin', FRODO_PASSWORD: 'secret' } : {}),
      FRODO_SA_ID: 'test-account',
      FRODO_SA_JWK: serviceAccountJwk,
      NODE_OPTIONS: '',
      NO_COLOR: '1',
      ...more,
    };
    delete env.FORCE_COLOR;
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          ...words,
          `http://127.0.0.1:${server.port}/am`,
          ...(classic ? ['-m', 'classic'] : ['--type', 'cloud']),
          ...args,
        ],
        { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
    const written = filesOf(folder).sort();
    return {
      ...result,
      files: written,
      // the text of every file, to push what a pull wrote
      tree: Object.fromEntries(
        written.map((file) => [
          file,
          fs.readFileSync(path.join(folder, file), 'utf8'),
        ])
      ),
    };
  }

  const pullOptions = (row) => ({
    classic: row.classic,
    fake: {
      ...(row.type === 'custom-nodes'
        ? {
            answerRequests: [
              {
                method: 'GET',
                path: '/json/node-designer/node-type',
                body: nodeList,
              },
            ],
          }
        : {}),
      ...row.fake,
    },
  });

  test.each(PULLS.map((row) => [`${row.type} ${row.named[0]}`, row]))(
    'config pull %s: a file that cannot be written fails the named pull, not the pull of all',
    async (_title, row) => {
      const words = ['config', 'pull', row.type];
      const options = pullOptions(row);
      const delivered = await run(words, ['alpha', ...row.named], options);
      expect([delivered.code, delivered.output]).toEqual([
        0,
        expect.not.stringContaining('failed:'),
      ]);
      const blocked =
        delivered.files.find((file) => /zion|alphaOrg|7a696f6e/i.test(file)) ??
        delivered.files[0];
      expect(blocked).toBeDefined();

      const named = await run(
        words,
        ['alpha', ...row.named, '--allow-failures'],
        { ...options, dirs: [blocked] }
      );
      expect(named.output).toContain('failed:');
      expect(named.output).not.toContain(FORGIVEN);
      expect(named.code).toBe(1);

      const all = await run(words, ['alpha', '--allow-failures'], {
        ...options,
        dirs: [blocked],
      });
      expect(all.output).toContain(FORGIVEN);
      expect(all.code).toBe(0);
    },
    TIMEOUT
  );

  test.each(NEEDS.map((row) => [row.title, row]))(
    'config pull %s',
    async (_title, row) => {
      const options = {
        fake: {
          ...row.fake,
          failRequests: [{ method: 'GET', path: row.refused }],
        },
      };
      const words = ['config', 'pull', row.type];
      const named = await run(
        words,
        ['alpha', ...row.named, '--allow-failures'],
        options
      );
      expect(named.output).toContain('failed:');
      expect(named.output).not.toContain(FORGIVEN);
      expect(named.code).toBe(1);
    },
    TIMEOUT
  );

  test(
    'config pull raw --path: a file that cannot be written fails it, not the pull of a config file',
    async () => {
      const words = ['config', 'pull', 'raw'];
      const object = '/openidm/config/sync';
      const blocked = 'raw/openidm/config/sync.json';
      const named = await run(words, ['--path', object, '--allow-failures'], {
        dirs: [blocked],
      });
      expect(named.output).toContain('failed:');
      expect(named.output).not.toContain(FORGIVEN);
      expect(named.code).toBe(1);

      const all = await run(
        words,
        ['--config-file', 'raw.json', '--allow-failures'],
        {
          files: { 'raw.json': JSON.stringify([{ path: object }]) },
          dirs: [blocked],
        }
      );
      expect(all.output).toContain(FORGIVEN);
      expect(all.code).toBe(0);
    },
    TIMEOUT
  );

  const issuers = {
    'zion.oauth2.issuer.json': JSON.stringify({
      meta: {},
      trustedJwtIssuer: {
        zion: {
          _id: 'zion',
          _type: { _id: 'TrustedJwtIssuer' },
          issuer: 'https://zion.example.com',
          allowedSubjects: ['neo'],
          // the fake tenant refuses an attribute that it does not know, as AM does
          bogusAttribute: 'x',
        },
      },
    }),
  };
  const FILE = ['-f', 'zion.oauth2.issuer.json'];

  test.each([
    ['-i', ['-i', 'zion', ...FILE], 1],
    ['-i --allow-failures', ['-i', 'zion', ...FILE, '--allow-failures'], 1],
    ['of the first issuer', [...FILE, '--allow-failures'], 1],
    ['-a', ['-a', ...FILE], 1],
    ['-a --allow-failures', ['-a', ...FILE, '--allow-failures'], 0],
  ])(
    'oauth issuer import %s of an issuer with an attribute that the tenant refuses',
    async (_form, args, code) => {
      const done = await run(
        ['oauth', 'issuer', 'import'],
        ['alpha', ...args],
        {
          files: issuers,
          fake: { oauthIssuers: [] },
        }
      );
      expect([done.code, done.output]).toEqual([
        code,
        expect.stringContaining(
          'The server refused the attributes bogusAttribute: the issuer is stored without them'
        ),
      ]);
    },
    TIMEOUT
  );

  const script = (_id, name, text) => ({
    _id,
    name,
    description: '',
    default: false,
    script: [text],
    language: 'JAVASCRIPT',
    context:
      name === 'matrix' ? 'LIBRARY' : 'AUTHENTICATION_TREE_DECISION_NODE',
  });
  const scripts = {
    'scripts.script.json': JSON.stringify({
      script: {
        zion: script('zion', 'zion', "var m = require('matrix');"),
        matrix: script('matrix', 'matrix', 'exports.one = 1;'),
      },
    }),
  };

  test.each([
    ['-i', 'zion', 'the script', '/scripts/zion'],
    ['-n', 'zion', 'the script', '/scripts/zion'],
    ['-i', 'zion', 'a library script that it needs', '/scripts/matrix'],
  ])(
    'script import %s %s: %s that the tenant refuses fails it, not the import of the file',
    async (option, value, _what, refused) => {
      const options = {
        files: scripts,
        fake: {
          scriptStore: { alpha: [] },
          failRequests: [{ method: 'PUT', path: refused }],
        },
      };
      const words = ['script', 'import'];
      const named = await run(
        words,
        [
          'alpha',
          option,
          value,
          '-f',
          'scripts.script.json',
          '--allow-failures',
        ],
        options
      );
      expect(named.output).not.toContain(FORGIVEN);
      expect(named.code).toBe(1);

      const all = await run(
        words,
        ['alpha', '-f', 'scripts.script.json', '--allow-failures'],
        options
      );
      expect(all.output).toContain(FORGIVEN);
      expect(all.code).toBe(0);
    },
    TIMEOUT
  );

  test.each(PUSHES.map((row) => [`${row.type} ${row.named[0]}`, row]))(
    'config push %s: a write that the tenant refuses fails the named push, not the push of all',
    async (_title, row) => {
      const options = { ...pullOptions(row), env: row.env };
      let tree = row.files;
      if (!tree) {
        const pulled = await run(
          ['config', 'pull', row.type],
          ['alpha', ...(row.pull ?? row.named)],
          options
        );
        expect([pulled.code, pulled.output]).toEqual([0, expect.any(String)]);
        tree = pulled.tree;
      }

      const push = {
        ...options,
        files: tree,
        fake: {
          ...options.fake,
          failRequests: row.refused ?? [{ method: 'PUT', path: '/' }],
        },
      };
      const words = ['config', 'push', row.type];
      const all = await run(words, ['alpha', '--allow-failures'], push);
      expect([all.code, all.output]).toEqual([
        0,
        expect.stringContaining(FORGIVEN),
      ]);

      const named = await run(
        words,
        ['alpha', ...row.named, '--allow-failures'],
        push
      );
      expect([named.code, named.output]).toEqual([
        1,
        expect.not.stringContaining(FORGIVEN),
      ]);
    },
    TIMEOUT
  );

  test(
    'config push raw --path: a write that the tenant refuses fails it, not the push of every file',
    async () => {
      const options = {
        files: {
          'raw/openidm/config/sync.json': JSON.stringify({
            _id: 'sync',
            mappings: [],
          }),
        },
        fake: { failRequests: [{ method: 'PUT', path: '/' }] },
      };
      // -y: the file holds no mapping, so writing it deletes the mappings of the tenant, which is asked about first
      const words = ['config', 'push', 'raw', '-y'];
      const all = await run(words, ['--allow-failures'], options);
      expect([all.code, all.output]).toEqual([
        0,
        expect.stringContaining(FORGIVEN),
      ]);

      // a part of a path selects files, as a filter does
      const part = await run(
        words,
        ['--path', '/openidm/config', '--allow-failures'],
        options
      );
      expect([part.code, part.output]).toEqual([
        0,
        expect.stringContaining(FORGIVEN),
      ]);

      const named = await run(
        words,
        ['--path', '/openidm/config/sync', '--allow-failures'],
        options
      );
      expect([named.code, named.output]).toEqual([
        1,
        expect.not.stringContaining(FORGIVEN),
      ]);
    },
    TIMEOUT
  );

  // the other side of the rule: what narrows a push without naming one object leaves the option as it was
  test.each([
    ['telemetry', ['-c', 'otlp']],
    ['endpoints', ['--filename-filter', '~zion']],
    ['schedules', ['--filename-filter', '~zion']],
    ['scripts', ['--filenameFilter', '~zion']],
  ])(
    'config push %s %j: a write that the tenant refuses is still forgiven',
    async (type, filter) => {
      const row = PUSHES.find((push) => push.type === type);
      const options = pullOptions(row);
      const pulled = await run(
        ['config', 'pull', type],
        ['alpha', '-i', 'zion'],
        options
      );
      const done = await run(
        ['config', 'push', type],
        ['alpha', ...filter, '--allow-failures'],
        {
          ...options,
          files: pulled.tree,
          fake: {
            ...options.fake,
            failRequests: [{ method: 'PUT', path: '/' }],
          },
        }
      );
      expect([done.code, done.output]).toEqual([
        0,
        expect.stringContaining(FORGIVEN),
      ]);
    },
    TIMEOUT
  );

  test(
    'config push secrets --prune --dry-run: a check that fails fails the preview of the named secret, as it fails the run',
    async () => {
      const options = { env: { ZION_1: 'matrix' } };
      const pulled = await run(
        ['config', 'pull', 'secrets'],
        ['alpha', '-i', 'zion'],
        options
      );
      const push = {
        ...options,
        files: pulled.tree,
        fake: {
          failRequests: [
            { method: 'GET', path: '/environment/secrets/zion/versions' },
          ],
        },
      };
      const words = ['config', 'push', 'secrets'];
      const preview = ['--prune', '--dry-run', '--allow-failures'];
      const all = await run(words, ['alpha', ...preview], push);
      expect([all.code, all.output]).toEqual([
        0,
        expect.stringContaining(FORGIVEN),
      ]);

      const named = await run(words, ['alpha', '-i', 'zion', ...preview], push);
      expect([named.code, named.output]).toEqual([
        1,
        expect.not.stringContaining(FORGIVEN),
      ]);
    },
    TIMEOUT
  );

  // one of the templates that an Identity Cloud tenant protects: it refuses the update with 403
  const PROTECTED = 'frResetPassword';

  test.each([
    ['that is named', ['-i', PROTECTED], 1],
    [
      'that is named, with --allow-failures',
      ['-i', PROTECTED, '--allow-failures'],
      1,
    ],
    ['in a push of all of them', [], 0],
  ])(
    'config push email-templates: a protected template %s',
    async (_form, args, code) => {
      const done = await run(
        ['config', 'push', 'email-templates'],
        ['alpha', ...args],
        {
          files: {
            [`email-templates/${PROTECTED}/${PROTECTED}.json`]: JSON.stringify({
              _id: `emailTemplate/${PROTECTED}`,
              subject: { en: 'zion' },
            }),
          },
          fake: {
            idmEntities: {},
            answerRequests: [
              {
                method: 'PUT',
                path: `/openidm/config/emailTemplate/${PROTECTED}`,
                status: 403,
                body: {
                  code: 403,
                  reason: 'Forbidden',
                  message:
                    'This operation is not available in PingOne Advanced Identity Cloud.',
                },
              },
            ],
          },
        }
      );
      expect([done.code, done.output]).toEqual([
        code,
        expect.stringContaining(
          'the tenant protects this email template and did not update it'
        ),
      ]);
    },
    TIMEOUT
  );
});
