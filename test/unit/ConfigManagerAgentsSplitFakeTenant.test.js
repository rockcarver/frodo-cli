import cp from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The commands `frodo config pull|push oauth-clients` and `pull|push agents`, which split
 * the deprecated `pull|push oauth2-agents`, driven as the real CLI of this checkout against a fake
 * AM (test/utils/FakeAm.mjs, journey `password`, in a separate process), through the real library:
 * what the unit tests of the ops stub (ConfigManagerAgentsSplitOps.test.js), this checks end to
 * end, down to the requests that reach the tenant. The fake holds OAuth2 clients and agents of
 * several types in two realms. No tenant, no secrets, no master key, no terminal; a temporary HOME
 * and working directory keep it away from real profiles and files. The tenant is a classic one
 * (`-m classic`), because the fake serves AM only.
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

/** An agent or OAuth2 client as the fake serves it: only what the files below need. */
const agent = (id, extra = {}) => ({
  _id: id,
  description: `the object ${id}`,
  ...extra,
});

/** A public OAuth2 client, which needs no secret to be written again. */
const client = (id) =>
  agent(id, { coreOAuth2ClientConfig: { clientType: 'Public' } });

/** The tenant: for each realm the objects of each agent type. */
const WORLD = () => ({
  alpha: {
    OAuth2Client: [client('zion-client'), client('matrix-client')],
    WebAgent: [agent('web-a')],
    IdentityGatewayAgent: [agent('gateway-a')],
    RemoteConsentAgent: [agent('consent-a')],
    J2EEAgent: [agent('java-a')],
    SoapSTSAgent: [agent('sts-a')],
    // a type that has a command of its own: neither family pulls it
    SoftwarePublisher: [agent('zion-publisher')],
  },
  bravo: {
    OAuth2Client: [client('bravo-client')],
    SharedAgent: [agent('shared-b')],
    '2.2_Agent': [agent('policy-b')],
    OAuth2Thing: [agent('thing-b')],
  },
});

const CLIENT_FILES = [
  'realms/alpha/realm-config/agents/OAuth2Client/matrix-client.json',
  'realms/alpha/realm-config/agents/OAuth2Client/zion-client.json',
  'realms/bravo/realm-config/agents/OAuth2Client/bravo-client.json',
];
const AGENT_FILES = [
  'realms/alpha/realm-config/agents/IdentityGatewayAgent/gateway-a.json',
  'realms/alpha/realm-config/agents/J2EEAgent/java-a.json',
  'realms/alpha/realm-config/agents/RemoteConsentAgent/consent-a.json',
  'realms/alpha/realm-config/agents/SoapSTSAgent/sts-a.json',
  'realms/alpha/realm-config/agents/WebAgent/web-a.json',
  'realms/bravo/realm-config/agents/2.2_Agent/policy-b.json',
  'realms/bravo/realm-config/agents/OAuth2Thing/thing-b.json',
  'realms/bravo/realm-config/agents/SharedAgent/shared-b.json',
];

/** Every file under a folder, relative to it, with its content. */
function treeOf(dir) {
  const result = {};
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else result[path.relative(dir, full)] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(dir);
  return result;
}

suite('config-manager oauth-clients and agents against a fake tenant', () => {
  let home;
  let work;
  let record;
  let fakeAm;
  /** How many requests of the log the test has taken already. */
  let seen = 0;
  const dirs = [];

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-agents-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-agents-work-'));
    record = path.join(home, 'requests.jsonl');
    seen = 0;
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    for (const dir of [home, work, ...dirs.splice(0)]) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  /** Starts the fake with the given options and returns a function that runs the CLI once against it. */
  async function tenant(options = {}) {
    fakeAm = await startFakeAm({
      journey: 'password',
      recordPath: record,
      realms: ['alpha', 'bravo'],
      agents: WORLD(),
      ...options,
    });
    return (args, { cwd = work, env = {} } = {}) =>
      new Promise((resolve, reject) => {
        const child = cp.spawn(binaryPath, [...args, '-m', 'classic'], {
          cwd,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_HOST: `http://127.0.0.1:${fakeAm.port}/am`,
            FRODO_USERNAME: 'someone',
            FRODO_PASSWORD: 'secret',
            FRODO_TEST: '',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            NODE_OPTIONS: '',
            NO_COLOR: '1',
            ...env,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => (stdout += chunk));
        child.stderr.on('data', (chunk) => (stderr += chunk));
        child.once('error', reject);
        child.once('close', (code) =>
          resolve({ code, stdout, stderr, output: stdout + stderr })
        );
      });
  }

  /** The requests that the last runs made, and forget them. */
  const taken = () => {
    const all = readRequests(record);
    const fresh = all.slice(seen);
    seen = all.length;
    return fresh;
  };
  /** `METHOD /path-from-realm-config` of the requests for agents, in the order they came. */
  const agentRequests = (requests) =>
    requests
      .filter((r) => r.url.includes('/realm-config/agents'))
      .map(
        (r) =>
          `${r.method} ${r.url
            .replace(/^.*\/realms\/root\/(realms\/)?/, '')
            .replace('/realm-config/agents', '')}`
      );
  const target = () => [`http://127.0.0.1:${fakeAm.port}/am`, 'alpha'];
  const files = (dir = work) =>
    Object.keys(treeOf(dir))
      .filter((file) => file.startsWith('realms/'))
      .sort();
  const pull = (run, word, ...more) => run(['config', 'pull', word, ...more]);
  const push = (run, word, ...more) => run(['config', 'push', word, ...more]);

  describe('pull', () => {
    it(
      'oauth-clients writes the OAuth2 clients of every realm only, and asks the tenant for them only',
      async () => {
        const run = await tenant();

        const { code, output } = await pull(run, 'oauth-clients');

        expect(output).not.toMatch(/Error|failed/);
        expect(code).toBe(0);
        expect(files()).toEqual(CLIENT_FILES);
        const asked = agentRequests(taken());
        // no agent type list, no list and no read of any other type
        expect(asked.length).toBeGreaterThan(0);
        expect(asked.filter((r) => !r.includes('/OAuth2Client'))).toEqual([]);
        // one list per realm, one read per client
        expect(asked.filter((r) => r.includes('?_queryFilter'))).toHaveLength(
          2
        );
        expect(asked.filter((r) => !r.includes('?_queryFilter'))).toHaveLength(
          3
        );
      },
      TIMEOUT
    );

    it(
      'agents writes the eight other types of every realm only, never a client or a type that has a command of its own, and never asks for a client',
      async () => {
        const run = await tenant();

        const { code, output } = await pull(run, 'agents');

        expect(output).not.toMatch(/Error|failed/);
        expect(code).toBe(0);
        expect(files()).toEqual(AGENT_FILES);
        const asked = agentRequests(taken());
        expect(asked.some((r) => r.includes('/OAuth2Client'))).toBe(false);
        // the type list of each realm is asked for; the publishers are listed (the library lists every
        // type it is offered) but never read
        expect(asked.filter((r) => r.startsWith('POST '))).toHaveLength(2);
        expect(asked.some((r) => r.includes('/SoftwarePublisher/'))).toBe(
          false
        );
      },
      TIMEOUT
    );

    it(
      'the two together leave the tree of the deprecated oauth2-agents, byte for byte, and the same objects are asked for',
      async () => {
        const run = await tenant();
        const old = await pull(run, 'oauth2-agents');
        expect(old.code).toBe(0);
        const oldTree = treeOf(work);
        const oldAsked = agentRequests(taken());
        fs.rmSync(path.join(work, 'realms'), { recursive: true });

        await pull(run, 'oauth-clients');
        await pull(run, 'agents');

        expect(Object.keys(oldTree).sort()).toEqual(
          [...CLIENT_FILES, ...AGENT_FILES].sort()
        );
        expect(treeOf(work)).toEqual(oldTree);
        // the same requests, as a set (the types of a realm are listed at once, in no fixed order)
        expect([...new Set(agentRequests(taken()))].sort()).toEqual(
          [...new Set(oldAsked)].sort()
        );
      },
      TIMEOUT
    );

    it(
      'the deprecated oauth2-agents asks the tenant, for each realm, for the agents (one type at a time: its list, then its reads) and then for the OAuth2 clients, a page of the list and the reads of it',
      async () => {
        const run = await tenant();

        const { code } = await pull(run, 'oauth2-agents');

        expect(code).toBe(0);
        const asked = agentRequests(taken());
        // On the main branch before the library took the agents over, every list of every realm was sent first and every
        // read after (the order of the old discovery). The library lists and reads one type at a time, and it does not
        // list a type that has a command of its own (no list of SoftwarePublisher any more): the set of reads is the
        // same, the lists are the same minus that one, only their order changed.
        const typesOf = (realm) =>
          [
            'WebAgent',
            'IdentityGatewayAgent',
            'RemoteConsentAgent',
            'J2EEAgent',
            'SoapSTSAgent',
            'SharedAgent',
            '2.2_Agent',
            'OAuth2Thing',
          ].filter((type) => WORLD()[realm][type]);
        const ofType = (realm, type) => [
          `GET ${realm}/${type}?_queryFilter=true`,
          ...WORLD()[realm][type].map((a) => `GET ${realm}/${type}/${a._id}`),
        ];
        const clients = (realm) =>
          WORLD()
            [realm].OAuth2Client.map((a) => a._id)
            .sort()
            .map((id) => `GET ${realm}/OAuth2Client/${id}`);
        expect(asked).toEqual([
          ...['alpha', 'bravo'].flatMap((realm) => [
            `POST ${realm}?_action=getAllTypes`,
            ...typesOf(realm).flatMap((type) => ofType(realm, type)),
            // the library reads the list of the clients a page at a time
            `GET ${realm}/OAuth2Client?_queryFilter=true&_pageSize=100`,
            ...clients(realm),
          ]),
        ]);
        expect(asked).not.toContain(
          'GET alpha/SoftwarePublisher?_queryFilter=true'
        );
      },
      TIMEOUT
    );

    it(
      'the deprecated oauth2-agents says it is deprecated once on stderr, names the two commands, and still writes both families',
      async () => {
        const run = await tenant();

        const { code, stderr } = await pull(run, 'oauth2-agents');

        expect(code).toBe(0);
        expect(
          stderr.match(
            /Deprecated feature in use: 'frodo config pull oauth2-agents'/g
          )
        ).toHaveLength(1);
        expect(stderr).toContain(
          'It does what "frodo config pull oauth-clients" and "frodo config pull agents" do together; use them instead.'
        );
        expect(files()).toEqual([...CLIENT_FILES, ...AGENT_FILES].sort());
      },
      TIMEOUT
    );

    it(
      'narrows to the realm that is given',
      async () => {
        const run = await tenant();

        await pull(run, 'oauth-clients', ...target());
        await pull(run, 'agents', ...target());

        expect(files()).toEqual(
          [...CLIENT_FILES, ...AGENT_FILES]
            .filter((f) => f.includes('/alpha/'))
            .sort()
        );
      },
      TIMEOUT
    );

    it(
      '-i pulls one object of one realm and asks for that family only; an id of the other family is not found',
      async () => {
        const run = await tenant();

        const client = await pull(
          run,
          'oauth-clients',
          '-i',
          'zion-client',
          ...target()
        );
        expect(client.code).toBe(0);
        expect(files()).toEqual([CLIENT_FILES[1]]);
        expect(
          agentRequests(taken()).every((r) => r.includes('/OAuth2Client'))
        ).toBe(true);

        const one = await pull(run, 'agents', '-i', 'web-a', ...target());
        expect(one.code).toBe(0);
        expect(files()).toEqual([
          CLIENT_FILES[1],
          'realms/alpha/realm-config/agents/WebAgent/web-a.json',
        ]);
        expect(
          agentRequests(taken()).some((r) => r.includes('/OAuth2Client'))
        ).toBe(false);

        const wrongClient = await pull(
          run,
          'oauth-clients',
          '-i',
          'web-a',
          ...target()
        );
        expect(wrongClient.code).toBe(1);
        expect(wrongClient.output).toContain(
          "OAuth2 client 'web-a' not found in realm 'alpha'."
        );
        const wrongAgent = await pull(
          run,
          'agents',
          '-i',
          'zion-client',
          ...target()
        );
        expect(wrongAgent.code).toBe(1);
        expect(wrongAgent.output).toContain(
          "Agent 'zion-client' not found in realm 'alpha'."
        );
      },
      TIMEOUT
    );

    it(
      'a config file that lists entries of both families is split between the two commands, each skipping the entries of the other with one warning that names the right command, and neither changes the file',
      async () => {
        const run = await tenant();
        const configFile = path.join(work, 'oauth2-agents.json');
        fs.writeFileSync(
          configFile,
          JSON.stringify({
            alpha: {
              OAuth2Client: [{ id: 'zion-client' }],
              WebAgent: [{ id: 'web-a' }],
              SoftwarePublisher: [{ id: 'zion-publisher' }],
            },
          })
        );
        const before = fs.readFileSync(configFile);

        const clients = await pull(
          run,
          'oauth-clients',
          '--config-file',
          'oauth2-agents.json'
        );
        expect(clients.code).toBe(0);
        expect(files()).toEqual([CLIENT_FILES[1]]);
        expect(clients.output).toContain(
          `Skipping 1 WebAgent entry of realm 'alpha' (web-a): agents are pulled by "frodo config pull agents".`
        );
        expect(clients.output).toContain(
          'pulled by "frodo config pull oauth-software-publishers"'
        );

        const agents = await pull(
          run,
          'agents',
          '--config-file',
          'oauth2-agents.json'
        );
        expect(agents.code).toBe(0);
        expect(files()).toEqual([
          CLIENT_FILES[1],
          'realms/alpha/realm-config/agents/WebAgent/web-a.json',
        ]);
        expect(agents.output).toContain(
          `Skipping 1 OAuth2Client entry of realm 'alpha' (zion-client): OAuth2 clients are pulled by "frodo config pull oauth-clients".`
        );
        expect(fs.readFileSync(configFile).equals(before)).toBe(true);

        // the deprecated command skips no entry of the two families
        fs.rmSync(path.join(work, 'realms'), { recursive: true });
        const both = await pull(
          run,
          'oauth2-agents',
          '--config-file',
          'oauth2-agents.json'
        );
        expect(both.code).toBe(0);
        expect(files()).toEqual([
          CLIENT_FILES[1],
          'realms/alpha/realm-config/agents/WebAgent/web-a.json',
        ]);
        expect(both.output).not.toContain('Skipping 1 WebAgent');
        expect(both.output).not.toContain('Skipping 1 OAuth2Client');
      },
      TIMEOUT
    );

    it(
      'an agent that cannot be read fails the command and is named in one summary, the other agents are still pulled, and --allow-failures lets the command succeed',
      async () => {
        const run = await tenant({
          failRequests: [{ method: 'GET', path: '/agents/WebAgent/web-a' }],
        });

        const failing = await pull(run, 'agents', ...target());
        expect(failing.code).toBe(1);
        expect(failing.output).toMatch(/1 of 5 agents failed/);
        // the library names an agent by its realm and its id
        expect(failing.output).toContain('alpha/web-a');
        expect(files()).toEqual(
          AGENT_FILES.filter(
            (f) => f.includes('/alpha/') && !f.includes('web-a')
          )
        );

        const allowed = await pull(
          run,
          'agents',
          '--allow-failures',
          ...target()
        );
        expect(allowed.code).toBe(0);
        expect(allowed.output).toMatch(/1 of 5 agents failed/);

        // the clients are not asked for the agent, so the same tenant is fine for them
        const clients = await pull(run, 'oauth-clients', ...target());
        expect(clients.code).toBe(0);
      },
      TIMEOUT
    );

    it(
      'pull oauth-clients ends with exit code 1 when a client cannot be read, names it in one summary of OAuth2 clients, still pulls the other clients, and ends with 0 with --allow-failures',
      async () => {
        const run = await tenant({
          failRequests: [
            { method: 'GET', path: '/agents/OAuth2Client/zion-client' },
          ],
        });

        const refused = await pull(run, 'oauth-clients', ...target());
        expect(refused.code).toBe(1);
        expect(refused.output).toMatch(/1 of 2 OAuth2 clients failed/);
        // the library names a client by its realm and its id
        expect(refused.output).toContain('alpha/zion-client');
        expect(files()).toEqual([CLIENT_FILES[0]]);

        const allowed = await pull(
          run,
          'oauth-clients',
          '--allow-failures',
          ...target()
        );
        expect(allowed.code).toBe(0);
        expect(allowed.output).toMatch(/1 of 2 OAuth2 clients failed/);
      },
      TIMEOUT
    );
  });

  describe('pull all reads a config file for the agents and one for the OAuth2 clients', () => {
    /** The entries of the realm alpha: one client, one agent. */
    const CLIENT_ENTRY = { OAuth2Client: [{ id: 'zion-client' }] };
    const AGENT_ENTRY = { WebAgent: [{ id: 'web-a' }] };
    const ZION = CLIENT_FILES[1];
    const WEB_A = 'realms/alpha/realm-config/agents/WebAgent/web-a.json';

    /** The files that the steps of the agents and of the clients wrote. */
    async function pulledBy(configFiles, extra = []) {
      const run = await tenant();
      const config = path.join(work, 'configs');
      fs.mkdirSync(config);
      for (const [name, alpha] of Object.entries(configFiles)) {
        fs.writeFileSync(path.join(config, name), JSON.stringify({ alpha }));
      }
      // the steps of the other types fail against this fake, which serves the agents only
      const { output } = await run([
        'config',
        'pull',
        'all',
        ...extra,
        '-C',
        config,
        '--allow-failures',
      ]);
      return {
        output,
        // the software publisher is pulled by its own step, whatever the files say
        files: files().filter(
          (file) =>
            file.includes('/realm-config/agents/') &&
            !file.includes('/SoftwarePublisher/')
        ),
      };
    }

    it.each([
      [
        'agents.json and oauth-clients.json: each step reads its own',
        { 'agents.json': AGENT_ENTRY, 'oauth-clients.json': CLIENT_ENTRY },
        [ZION, WEB_A],
      ],
      [
        'oauth2-agents.json with entries of both: both steps read it',
        { 'oauth2-agents.json': { ...CLIENT_ENTRY, ...AGENT_ENTRY } },
        [ZION, WEB_A],
      ],
      [
        'oauth2-agents.json without client entries: no client is pulled',
        { 'oauth2-agents.json': AGENT_ENTRY },
        [WEB_A],
      ],
      [
        'oauth2-agents.json without agent entries: no agent is pulled',
        { 'oauth2-agents.json': CLIENT_ENTRY },
        [ZION],
      ],
    ])(
      '%s, and no warning about an entry of the other family',
      async (_name, configFiles, expected) => {
        const pulled = await pulledBy(configFiles);

        expect(pulled.files).toEqual([...expected].sort());
        expect(pulled.output).not.toContain('Skipping 1 ');
        expect(pulled.output).not.toContain('are not read');
      },
      TIMEOUT
    );

    it(
      'no file of the three: every agent and every client of every realm',
      async () => {
        const pulled = await pulledBy({});

        expect(pulled.files).toEqual([...CLIENT_FILES, ...AGENT_FILES].sort());
      },
      TIMEOUT
    );

    it(
      'both a new file and oauth2-agents.json: the new one is read for its family, and a warning says that the old one is not',
      async () => {
        const pulled = await pulledBy({
          'oauth-clients.json': CLIENT_ENTRY,
          'oauth2-agents.json': {
            OAuth2Client: [{ id: 'matrix-client' }],
            ...AGENT_ENTRY,
          },
        });

        expect(pulled.files).toEqual([ZION, WEB_A].sort());
        expect(pulled.output).toContain(
          'the OAuth2 clients of oauth2-agents.json are not read.'
        );
        expect(pulled.output).not.toContain(
          'the agents of oauth2-agents.json are not read.'
        );
      },
      TIMEOUT
    );

    it(
      'the realm that is given limits the entries of the files',
      async () => {
        const run = await tenant();
        const config = path.join(work, 'configs');
        fs.mkdirSync(config);
        fs.writeFileSync(
          path.join(config, 'oauth-clients.json'),
          JSON.stringify({
            alpha: CLIENT_ENTRY,
            bravo: { OAuth2Client: [{ id: 'bravo-client' }] },
          })
        );

        await run([
          'config',
          'pull',
          'all',
          `http://127.0.0.1:${fakeAm.port}/am`,
          'alpha',
          '-C',
          config,
          '--allow-failures',
        ]);

        expect(
          files().filter((file) => file.includes('/agents/OAuth2Client/'))
        ).toEqual([ZION]);
      },
      TIMEOUT
    );
  });

  describe('the secrets of an OAuth2 client', () => {
    const PRIVATE = JSON.stringify({
      keys: [{ kty: 'RSA', n: 'modulus', e: 'AQAB', d: 'CANARY-private' }],
    });
    const SECRET = 'APP_ALPHA_SECRET_CLIENT_CLIENT_SECRET';
    const KEY_SET = 'APP_ALPHA_SECRET_CLIENT_JWKSET';
    const FILE =
      'realms/alpha/realm-config/agents/OAuth2Client/secret-client.json';
    const confidential = () => ({
      alpha: {
        OAuth2Client: [
          agent('secret-client', {
            coreOAuth2ClientConfig: { clientType: 'Confidential' },
            signEncOAuth2ClientConfig: { jwkSet: PRIVATE },
          }),
        ],
      },
    });
    /** The bodies of the PUT requests. */
    const bodies = () =>
      taken()
        .filter((r) => r.method === 'PUT')
        .map((r) => JSON.parse(r.body));

    it(
      'a pull writes a variable for the client secret and for a private key set, named after the realm and the client id, and a push fills them from -E and --env-file',
      async () => {
        const run = await tenant({ agents: confidential() });

        const pulled = await pull(run, 'oauth-clients', ...target());

        expect(pulled.code).toBe(0);
        const text = fs.readFileSync(path.join(work, FILE), 'utf8');
        const file = JSON.parse(text);
        expect(file.userpassword).toBe(`\${${SECRET}}`);
        expect(file.signEncOAuth2ClientConfig.jwkSet).toBe(`\${${KEY_SET}}`);
        expect(text).not.toContain('CANARY');
        expect(pulled.output).toContain(SECRET);
        expect(pulled.output).toContain(KEY_SET);
        expect(pulled.output).not.toContain('CANARY');

        // without the values nothing is sent
        taken();
        const refused = await push(run, 'oauth-clients');
        expect(refused.code).toBe(1);
        expect(refused.output).toMatch(
          /No value found for placeholder \\*"APP_ALPHA_SECRET_CLIENT_/
        );
        expect(bodies()).toEqual([]);

        fs.writeFileSync(
          path.join(work, 'values.env'),
          `${KEY_SET}=${PRIVATE}\n`
        );
        const pushed = await push(
          run,
          'oauth-clients',
          '-E',
          `${SECRET}=CANARY-secret`,
          '--env-file',
          'values.env'
        );

        expect(pushed.code).toBe(0);
        expect(pushed.output).not.toContain('CANARY');
        const [sent] = bodies();
        expect(sent.coreOAuth2ClientConfig.userpassword).toBe('CANARY-secret');
        expect(sent.signEncOAuth2ClientConfig.jwkSet).toBe(PRIVATE);
      },
      TIMEOUT
    );

    it(
      'a client that signs in with a key gets no variable for a secret, and is pushed with a userpassword of null',
      async () => {
        const run = await tenant({
          agents: {
            alpha: {
              OAuth2Client: [
                agent('key-client', {
                  coreOAuth2ClientConfig: { clientType: 'Confidential' },
                  advancedOAuth2ClientConfig: {
                    tokenEndpointAuthMethod: 'private_key_jwt',
                  },
                }),
              ],
            },
          },
        });

        const pulled = await pull(run, 'oauth-clients', ...target());

        expect(pulled.code).toBe(0);
        const file = JSON.parse(
          fs.readFileSync(
            path.join(
              work,
              'realms/alpha/realm-config/agents/OAuth2Client/key-client.json'
            ),
            'utf8'
          )
        );
        expect(file).not.toHaveProperty('userpassword');
        expect(pulled.output).not.toContain('CLIENT_SECRET');

        taken();
        const pushed = await push(run, 'oauth-clients');

        expect(pushed.code).toBe(0);
        const [sent] = bodies();
        expect(sent.coreOAuth2ClientConfig.userpassword).toBeNull();
      },
      TIMEOUT
    );

    it(
      'a client whose secret a secret label supplies gets no variable, and a push of it warns when no secret store of the realm maps the label',
      async () => {
        const run = await tenant({
          agents: {
            alpha: {
              OAuth2Client: [
                agent('label-client', {
                  coreOAuth2ClientConfig: {
                    clientType: 'Confidential',
                    secretLabelIdentifier: 'zion',
                  },
                  advancedOAuth2ClientConfig: {
                    tokenEndpointAuthMethod: 'client_secret_basic',
                  },
                }),
              ],
            },
          },
          secretStores: {
            stores: [{ _id: 'matrix-store', type: 'FileSystemSecretStore' }],
            mappings: {},
          },
        });
        const pulled = await pull(run, 'oauth-clients', ...target());
        expect(pulled.code).toBe(0);
        expect(pulled.output).not.toContain('CLIENT_SECRET');

        taken();
        const pushed = await push(run, 'oauth-clients');

        expect(pushed.code).toBe(0);
        const [sent] = bodies();
        expect(sent.coreOAuth2ClientConfig.userpassword).toBeNull();
        expect(pushed.output).toContain(
          "OAuth2 clients 'alpha/label-client': no secret store of the realm maps the secret label am.applications.oauth2.client.zion.secret"
        );
      },
      TIMEOUT
    );

    it(
      'a push fills the variables from the environment of the process too, and the deprecated oauth2-agents does the same',
      async () => {
        const run = await tenant({ agents: confidential() });
        expect((await pull(run, 'oauth2-agents', ...target())).code).toBe(0);

        for (const word of ['oauth-clients', 'oauth2-agents']) {
          taken();
          const pushed = await run(['config', 'push', word], {
            env: { [SECRET]: 'CANARY-secret', [KEY_SET]: PRIVATE },
          });

          expect(pushed.code).toBe(0);
          expect(bodies()[0].coreOAuth2ClientConfig.userpassword).toBe(
            'CANARY-secret'
          );
        }
      },
      TIMEOUT
    );

    it(
      'a page of the list that cannot be read fails the command, also with --allow-failures: the pages before it are written and the realm is named',
      async () => {
        const ids = Array.from(
          { length: 150 },
          (_, i) => `client-${String(i).padStart(3, '0')}`
        );
        const run = await tenant({
          agents: {
            alpha: { OAuth2Client: ids.map(client) },
            bravo: { OAuth2Client: [client('bravo-client')] },
          },
          failRequests: [
            {
              method: 'GET',
              path: '/realms/alpha/realm-config/agents/OAuth2Client?_queryFilter=true&_pageSize=100&_pagedResultsCookie',
            },
          ],
        });

        const result = await pull(run, 'oauth-clients', '--allow-failures');

        expect(result.code).toBe(1);
        expect(result.output).toContain(
          "Error exporting the OAuth2 clients of realm 'alpha'"
        );
        expect(result.output).toContain(
          'realm alpha: not all of its OAuth2 clients were pulled'
        );
        // the first page of alpha, and the other realm
        expect(files().filter((f) => f.includes('/alpha/'))).toHaveLength(100);
        expect(files().filter((f) => f.includes('/bravo/'))).toHaveLength(1);
      },
      TIMEOUT
    );
  });

  describe('push', () => {
    /** Pulls the whole world into the working directory, then starts a tenant that holds the types but no object. */
    async function pulledTree(extra = {}) {
      const first = await tenant();
      expect((await pull(first, 'oauth2-agents')).code).toBe(0);
      fakeAm.stop();
      const empty = Object.fromEntries(
        Object.entries(WORLD()).map(([realm, types]) => [
          realm,
          Object.fromEntries(Object.keys(types).map((type) => [type, []])),
        ])
      );
      const second = await tenant({ agents: empty, ...extra });
      seen = readRequests(record).length;
      return second;
    }
    /** The objects the PUT requests wrote: `<realm>/<Type>/<id>`. */
    const puts = (requests) =>
      requests
        .filter((r) => r.method === 'PUT')
        .map((r) =>
          decodeURIComponent(
            r.url
              .replace(/^.*\/json\/realms\/root\/(realms\/)?/, '')
              .replace('/realm-config/agents', '')
          )
        )
        .sort();
    /** The same objects, from the files of the tree: `realms/<realm>/realm-config/agents/<Type>/<id>.json`. */
    const objectsOf = (list) =>
      list
        .map((file) => {
          const [, realm, type, id] = file.match(
            /^realms\/([^/]+)\/realm-config\/agents\/([^/]+)\/(.+)\.json$/
          );
          return `${realm}/${type}/${id}`;
        })
        .sort();

    it(
      'oauth-clients sends the OAuth2 client files only, and agents the files of the other types only, none of them the folder of a type that has a command of its own',
      async () => {
        const run = await pulledTree();
        fs.mkdirSync(
          path.join(work, 'realms/alpha/realm-config/agents/SoftwarePublisher'),
          { recursive: true }
        );
        fs.writeFileSync(
          path.join(
            work,
            'realms/alpha/realm-config/agents/SoftwarePublisher/zion-publisher.json'
          ),
          JSON.stringify(agent('zion-publisher'))
        );

        const clients = await push(run, 'oauth-clients');
        expect(clients.code).toBe(0);
        expect(puts(taken())).toEqual(objectsOf(CLIENT_FILES));
        expect(clients.output).toContain('OAuth2 clients import completed.');

        const agents = await push(run, 'agents');
        expect(agents.code).toBe(0);
        const agentPuts = puts(taken());
        expect(agentPuts).toEqual(objectsOf(AGENT_FILES));
        expect(agents.output).toContain('Agents import completed.');
        expect(agents.output).toContain(
          `Skipping the 1 SoftwarePublisher file(s) of realm 'alpha': they are pushed by "frodo config push oauth-software-publishers".`
        );
      },
      TIMEOUT
    );

    it(
      'oauth-clients -i sends the one client that is named, of a single realm, and fails for one that no file holds',
      async () => {
        const run = await pulledTree();

        const one = await push(
          run,
          'oauth-clients',
          '-i',
          'zion-client',
          ...target()
        );
        expect(one.code).toBe(0);
        expect(puts(taken())).toEqual(['alpha/OAuth2Client/zion-client']);

        // two realm folders and no realm: which one is meant cannot be told
        const two = await push(run, 'oauth-clients', '-i', 'zion-client');
        expect(two.code).toBe(1);
        expect(two.output).toContain(
          'Error: for a named OAuth2 client, specify a single realm'
        );
        expect(puts(taken())).toEqual([]);

        const missing = await push(
          run,
          'oauth-clients',
          '--client-id',
          'bravo-client',
          '--allow-failures',
          ...target()
        );
        expect(missing.code).toBe(1);
        expect(missing.output).toContain(
          "OAuth2 client 'bravo-client' not found in the OAuth2 client files of realm 'alpha'."
        );
        expect(puts(taken())).toEqual([]);
      },
      TIMEOUT
    );

    it(
      'oauth-clients says nothing about the folders of the types that have a command of their own',
      async () => {
        const run = await pulledTree();
        const folder = path.join(
          work,
          'realms/alpha/realm-config/agents/SoftwarePublisher'
        );
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(
          path.join(folder, 'zion-publisher.json'),
          JSON.stringify(agent('zion-publisher'))
        );

        const clients = await push(run, 'oauth-clients');

        expect(clients.code).toBe(0);
        expect(clients.output).not.toContain('SoftwarePublisher');
      },
      TIMEOUT
    );

    it(
      'the deprecated oauth2-agents sends what the two send together, and says it is deprecated',
      async () => {
        const run = await pulledTree();

        const { code, stderr } = await push(run, 'oauth2-agents');

        expect(code).toBe(0);
        expect(puts(taken())).toEqual(
          objectsOf([...CLIENT_FILES, ...AGENT_FILES])
        );
        expect(stderr).toContain(
          "Deprecated feature in use: 'frodo config push oauth2-agents'."
        );
      },
      TIMEOUT
    );

    it(
      'a file that the tenant refuses fails the command and is named in one summary, and --allow-failures lets it succeed',
      async () => {
        const run = await pulledTree({
          failRequests: [{ method: 'PUT', path: '/agents/WebAgent/web-a' }],
        });

        const refused = await push(run, 'agents');
        expect(refused.code).toBe(1);
        expect(refused.output).toMatch(/1 of 8 agents failed/);
        // the library names an agent by its realm and its id
        expect(refused.output).toContain('alpha/web-a');

        const allowed = await push(run, 'agents', '--allow-failures');
        expect(allowed.code).toBe(0);
      },
      TIMEOUT
    );

    // both pushes are the library's: it names the file by its path and says in its own words that the file holds no id
    it.each([
      ['oauth-clients', 'OAuth2Client', 'OAuth2 clients', 'matrix-client'],
      ['agents', 'WebAgent', 'agents', 'web-a'],
    ])(
      'push %s: a file without an _id is one failed file that is named, nothing is sent for it, the others are, and the exit is 1 (0 with --allow-failures)',
      async (word, type, unit, sibling) => {
        const run = await pulledTree();
        const folder = path.join(
          work,
          `realms/alpha/realm-config/agents/${type}`
        );
        fs.writeFileSync(
          path.join(folder, 'no-id.json'),
          JSON.stringify({ description: 'this file holds no id' })
        );
        // a file that is another object of the type: what the pull wrote for a sibling, with the id of its own
        fs.writeFileSync(
          path.join(folder, 'ok-2.json'),
          JSON.stringify({
            ...JSON.parse(
              fs.readFileSync(path.join(folder, `${sibling}.json`), 'utf8')
            ),
            _id: 'ok-2',
          })
        );
        const files = word === 'agents' ? AGENT_FILES : CLIENT_FILES;

        const refused = await push(run, word);

        expect(refused.code).toBe(1);
        // the canary: no request carries the id that a missing _id would have become
        const sent = puts(taken());
        expect(sent).toEqual(
          [...objectsOf(files), `alpha/${type}/ok-2`].sort()
        );
        expect(sent.join('\n')).not.toContain('undefined');
        expect(refused.output).toContain(
          `1 of ${files.length + 2} ${unit} failed`
        );
        expect(refused.output).toContain(
          `realms/alpha/realm-config/agents/${type}/no-id.json`
        );
        expect(refused.output).toContain('holds no _id');

        const allowed = await push(run, word, '--allow-failures');
        expect(allowed.code).toBe(0);
        expect(puts(taken()).join('\n')).not.toContain('undefined');
      },
      TIMEOUT
    );

    it(
      'push oauth-clients ends with exit code 1 when the tenant refuses a client, names it in one summary of OAuth2 clients, still sends the other clients, and ends with 0 with --allow-failures',
      async () => {
        const run = await pulledTree({
          failRequests: [
            { method: 'PUT', path: '/agents/OAuth2Client/zion-client' },
          ],
        });

        const refused = await push(run, 'oauth-clients');
        expect(refused.code).toBe(1);
        expect(refused.output).toMatch(/1 of 3 OAuth2 clients failed/);
        expect(refused.output).toContain('alpha/zion-client');
        // every client was sent, the refused one included
        expect(puts(taken())).toEqual(objectsOf(CLIENT_FILES));

        const allowed = await push(run, 'oauth-clients', '--allow-failures');
        expect(allowed.code).toBe(0);
        expect(allowed.output).toMatch(/1 of 3 OAuth2 clients failed/);
      },
      TIMEOUT
    );
  });
});
