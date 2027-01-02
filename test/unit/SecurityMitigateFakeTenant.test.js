import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo security mitigate` and `frodo security revert`, the REAL CLI of this checkout against a fake tenant
 * (test/utils/FakeAm.mjs) through the real library. The request log of the tenant says what the commands write: nothing
 * without an approval, nothing in a dry run, one property of one object when a change is made, and nothing for a journal
 * that does not say what the tenant holds. The commands run `dist/`: build with `npx tsdown` first.
 *
 * No tenant and no secrets: a temporary HOME and working directory keep the runs away from real profiles. Skipped on
 * Windows: the CLI binary shim is a shell script.
 */
const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');
const suite = process.platform === 'win32' ? describe.skip : describe;
const TIMEOUT = 180000;

const COOKIE_CHECK = 'authn.tree-cookie-not-httponly';
const FLAG = 'authenticationTreeCookieHttpOnly';
const CANNOT = 'frodo cannot make this change';

/** The authentication settings of a realm: the cookie flag off, and members that a write must send back as they are. */
const settings = ({ lockout = true } = {}) => ({
  _id: '',
  core: { adminAuthModule: 'ldapService' },
  security: { moduleBasedAuthEnabled: false, keyAlias: 'matrix' },
  trees: { [FLAG]: false },
  ...(lockout ? {} : { accountlockout: { loginFailureLockoutMode: false } }),
});

const serviceAccountJwk = JSON.stringify(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'jwk',
  })
);

const SUCCESS = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';
const COLLECTOR = '00000001-0000-4000-8000-000000000000';

/** The session service of a realm with an idle time that is too long: a change that frodo cannot make. */
const LONG_IDLE = {
  method: 'GET',
  path: '/realm-config/services/session',
  body: { dynamic: { maxIdleTime: 60, maxSessionTime: 120 } },
};

/** A journey that takes a username and ends in success: a session for whoever typed the name. */
const USERNAME_ONLY = {
  trees: [
    {
      _id: 'Sample',
      enabled: true,
      entryNodeId: COLLECTOR,
      nodes: {
        [COLLECTOR]: {
          nodeType: 'ValidatedUsernameNode',
          displayName: 'Platform Username',
          connections: { outcome: SUCCESS },
        },
      },
      staticNodes: {},
    },
  ],
  nodes: [
    {
      _id: COLLECTOR,
      _type: { _id: 'ValidatedUsernameNode' },
    },
  ],
};

const CALLER = '00000002-0000-4000-8000-000000000000';
const FAILURE = 'e301438c-0bd0-429c-ab0c-66126501069a';

/** The same journey, which another one evaluates as its inner journey: it can be made inner tree only (level 1). */
const EVALUATED = {
  trees: [
    USERNAME_ONLY.trees[0],
    {
      _id: 'Caller',
      enabled: true,
      entryNodeId: CALLER,
      nodes: {
        [CALLER]: {
          nodeType: 'InnerTreeEvaluatorNode',
          displayName: 'Inner Tree Evaluator',
          connections: { true: SUCCESS, false: FAILURE },
        },
      },
      staticNodes: {},
    },
  ],
  nodes: [
    ...USERNAME_ONLY.nodes,
    {
      _id: CALLER,
      _type: { _id: 'InnerTreeEvaluatorNode' },
      tree: 'Sample',
    },
  ],
};

const SUCCESS_URL_NODE = '00000003-0000-4000-8000-000000000000';

/**
 * A journey that reaches Success through a node the analysis knows is neither a gate nor an identity source, and
 * that nothing calls: `journey.session-not-gated-no-subject`, whose own applicability already requires zero callers,
 * so every finding of this check is a zero-caller one (unlike `journey.session-not-gated`, which `EVALUATED` also
 * triggers, but with an identity-naming node, so it is never a finding of this check).
 */
const NO_SUBJECT = {
  trees: [
    {
      _id: 'Sample',
      enabled: true,
      entryNodeId: SUCCESS_URL_NODE,
      nodes: {
        [SUCCESS_URL_NODE]: {
          nodeType: 'SetSuccessUrlNode',
          displayName: 'Set success URL',
          connections: { outcome: SUCCESS },
        },
      },
      staticNodes: {},
    },
  ],
  nodes: [
    {
      _id: SUCCESS_URL_NODE,
      _type: { _id: 'SetSuccessUrlNode' },
    },
  ],
};

suite('security mitigate and security revert against a fake tenant', () => {
  let home;
  let work;
  let fakes;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mitigate-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mitigate-work-'));
    fakes = [];
  });

  afterEach(() => {
    for (const fake of fakes) fake.stop();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** A fake tenant that holds the authentication settings of its realms, a Cloud tenant unless `forgeops` says not. */
  async function tenant({
    realms = ['alpha'],
    lockout = true,
    forgeops = false,
    // a Classic deployment, which a user name and a password log in to as a ForgeOps one
    classic = false,
    environment = { immutable: false, locked: false },
    answerRequests = [],
    failRequests,
    options = {},
  } = {}) {
    const record = path.join(home, `requests-${fakes.length}.jsonl`);
    const fake = await startFakeAm({
      recordPath: record,
      journey: forgeops || classic ? 'password' : 'service-account',
      ...(forgeops ? { logApiKeys: [] } : {}),
      realms,
      authnSettings: Object.fromEntries(
        realms.map((realm) => [realm, settings({ lockout })])
      ),
      ...(forgeops || classic
        ? {}
        : {
            answerRequests: [
              {
                method: 'GET',
                path: '/environment/info',
                body: environment,
              },
              ...answerRequests,
            ],
          }),
      ...(failRequests ? { failRequests } : {}),
      // `-a` reads the journeys as well, as the library writes them too: a realm without journeys lists none
      emptyCollections: true,
      ...options,
    });
    fakes.push(fake);
    const host = `http://127.0.0.1:${fake.port}/am`;
    const requests = () => (fs.existsSync(record) ? readRequests(record) : []);
    return {
      host,
      forgeops,
      classic,
      port: fake.port,
      requests,
      /** Every request that changes something, apart from those of the login. */
      writes: () =>
        requests().filter(
          (request) =>
            ['PUT', 'PATCH', 'DELETE'].includes(request.method) &&
            !/\/sessions/.test(request.url)
        ),
    };
  }

  /**
   * `frodo security <verb> <connection> [realm] ...`, without a terminal. A command that takes no connection is given
   * `local`. `environment` adds variables of the process.
   */
  function frodo(
    verb,
    { host, forgeops, classic },
    args = [],
    { realm, local = false, environment = {} } = {}
  ) {
    const login =
      forgeops || classic
        ? [
            host,
            realm ?? 'alpha',
            'admin',
            'a-password',
            '--type',
            classic ? 'classic' : 'forgeops',
          ]
        : [host, ...(realm ? [realm] : []), '--type', 'cloud'];
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        ['security', ...verb.split(' '), ...(local ? [] : login), ...args],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_HOST: '',
            FRODO_REALM: '',
            FRODO_USERNAME: '',
            FRODO_PASSWORD: '',
            FRODO_SA_ID: forgeops || classic ? '' : 'test-account',
            FRODO_SA_JWK: forgeops || classic ? '' : serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
            ...environment,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
  }

  const journalDirectory = () => path.join(work, '.frodo/security-scan');
  const journalPath = () => {
    const name = fs.existsSync(journalDirectory())
      ? fs
          .readdirSync(journalDirectory())
          .find((file) => file.endsWith('.journal.json'))
      : undefined;
    return name ? path.join(journalDirectory(), name) : undefined;
  };
  const journal = () => JSON.parse(fs.readFileSync(journalPath(), 'utf8'));

  /** The ids of the findings of a scan of a realm, by their check. */
  async function findingIds(fake, realm = 'alpha') {
    const scan = await frodo('scan', fake, ['--json'], { realm });
    const report = JSON.parse(scan.stdout);
    return Object.fromEntries(
      report.findings.map((finding) => [finding.check, finding.id])
    );
  }

  const bodyOf = (write) => JSON.parse(write.body);

  /** The commands that a run says to type: to undo it, and to see what was changed. */
  const undoLine = (text) => text.match(/^To undo: (.*)$/m)?.[1];
  const listLine = (text) => text.match(/^To see all changes: (.*)$/m)?.[1];

  /** The words of a printed command after its own, as a shell hands them on when nothing in them is quoted. */
  const argumentsOf = (line, command) => line.split(' ').slice(command);

  /** The journal file of a fake tenant that no connection profile names, as the printed commands name it. */
  const journalOfHost = (fake) =>
    `.frodo/security-scan/127.0.0.1-${fake.port}-am.journal.json`;

  describe('mitigate', () => {
    test(
      'a dry run shows the change, reads, writes nothing and no journal',
      async () => {
        const fake = await tenant();
        const result = await frodo('mitigate', fake, ['-a', '-d']);
        expect(result.code).toBe(0);
        expect(result.stdout).toContain(`trees.${FLAG}: false -> true`);
        expect(result.stdout).toContain(
          'Dry run: frodo would make this change'
        );
        expect(result.stdout).toContain('confirm:');
        expect(fake.writes()).toEqual([]);
        expect(journalPath()).toBeUndefined();
      },
      TIMEOUT
    );

    test(
      'without a terminal and without -y it is refused before the login, for mitigate and for revert',
      async () => {
        const fake = await tenant();
        for (const [verb, args] of [
          ['mitigate', ['-a']],
          ['revert', ['--run-id', 'a-run']],
        ]) {
          const result = await frodo(verb, fake, args);
          expect(result.code).toBe(1);
          expect(result.stderr).toContain('Pass -y/--yes');
        }
        expect(fake.requests()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '-a -y changes one property of one object and records it in the journal, and the next run finds nothing',
      async () => {
        const fake = await tenant();
        const result = await frodo('mitigate', fake, ['-a', '-y']);
        expect(result.code).toBe(0);
        const writes = fake.writes();
        expect(writes.map((write) => write.method)).toEqual(['PUT']);
        const expected = settings();
        expected.trees[FLAG] = true;
        expect(bodyOf(writes[0])).toEqual(expected);
        const saved = journal();
        expect(saved).toEqual({
          schema: 1,
          host: fake.host,
          deployment: 'cloud',
          journal: { schema: 1, entries: [expect.any(Object)] },
        });
        const [entry] = saved.journal.entries;
        expect(entry).toMatchObject({
          check: COOKIE_CHECK,
          status: 'applied',
          changes: [{ path: `trees.${FLAG}`, from: false, to: true }],
        });
        expect(undoLine(result.stderr)).toBe(
          `frodo security revert -i ${entry.findingId} ${fake.host}`
        );
        expect(listLine(result.stderr)).toBe(
          `frodo security journal list -l -f ${journalOfHost(fake)}`
        );
        expect(result.stderr).not.toContain('<connection>');

        const again = await frodo('mitigate', fake, ['-a', '-y']);
        expect(again.code).toBe(0);
        expect(again.stderr).toContain('There is no finding to change.');
        expect(fake.writes()).toHaveLength(1);
      },
      TIMEOUT
    );

    test(
      '-i mitigates the finding it names; an id that names nothing is a failure and writes nothing for it',
      async () => {
        const fake = await tenant();
        const ids = await findingIds(fake);
        const unknown = await frodo('mitigate', fake, [
          '-i',
          'SEC-ATH-00000000',
          '-y',
        ]);
        expect(unknown.code).toBe(1);
        expect(unknown.stderr).toContain('Finding not found');
        expect(fake.writes()).toEqual([]);

        const both = await frodo('mitigate', fake, [
          '-i',
          'SEC-ATH-00000000',
          '-i',
          ids[COOKIE_CHECK],
          '-y',
        ]);
        expect(both.code).toBe(1);
        expect(fake.writes()).toHaveLength(1);
      },
      TIMEOUT
    );

    test(
      'a change that frodo cannot make is said at once, with no plan and no question, and fails, in a dry run too',
      async () => {
        const fake = await tenant({ answerRequests: [LONG_IDLE] });
        const ids = await findingIds(fake);
        const idle = ids['session.idle-timeout-long'];
        for (const args of [['-d'], ['-y']]) {
          const result = await frodo('mitigate', fake, ['-i', idle, ...args]);
          expect(result.code).toBe(1);
          expect(result.stderr).toContain(CANNOT);
          expect(result.stderr).toContain(
            `security describe -i ${idle} shows how to make it by hand.`
          );
          expect(result.stdout + result.stderr).not.toContain(
            'Before you approve'
          );
          expect(result.stdout).not.toContain('maxIdleTime');
          const forgiven = await frodo('mitigate', fake, [
            '-i',
            idle,
            ...args,
            '--allow-failures',
          ]);
          expect(forgiven.code).toBe(0);
        }
        expect(fake.writes()).toEqual([]);
        expect(journalPath()).toBeUndefined();
      },
      TIMEOUT
    );

    test(
      'the printed commands run as they are: one undo for every finding, and the journal of the run without a request',
      async () => {
        const fake = await tenant({ lockout: false });
        const done = await frodo('mitigate', fake, ['-a', '-y']);
        expect(done.code).toBe(0);
        const ids = journal().journal.entries.map((entry) => entry.findingId);
        expect(ids).toHaveLength(2);
        const undo = undoLine(done.stderr);
        expect(undo).toBe(
          `frodo security revert -i ${ids[0]} -i ${ids[1]} ${fake.host}`
        );

        const list = listLine(done.stderr);
        expect(list).toBe(
          `frodo security journal list -l -f ${journalOfHost(fake)}`
        );
        const requests = fake.requests().length;
        const listed = await frodo('journal list', fake, argumentsOf(list, 4), {
          local: true,
        });
        expect(listed.code).toBe(0);
        for (const id of ids) expect(listed.stdout).toContain(id);
        expect(listed.stdout).toContain(COOKIE_CHECK);
        expect(listed.stdout).toContain('applied');
        const plain = await frodo('journal list', fake, [fake.host], {
          local: true,
        });
        expect(plain.stdout.trim().split('\n')).toEqual(ids);
        // FRODO_HOST stands for a connection that is not typed
        const fromEnvironment = await frodo('journal list', fake, [], {
          local: true,
          environment: { FRODO_HOST: fake.host },
        });
        expect(fromEnvironment.stdout).toBe(plain.stdout);
        expect(fake.requests()).toHaveLength(requests);

        // the command as printed, with -y for the question that no terminal here can answer
        const reverted = await frodo(
          'revert',
          fake,
          [...argumentsOf(undo, 3), '--type', 'cloud', '-y'],
          { local: true }
        );
        expect(reverted.code).toBe(0);
        expect(journal().journal.entries.map((entry) => entry.status)).toEqual([
          'reverted',
          'reverted',
        ]);
      },
      TIMEOUT
    );

    test(
      'the printed commands name the journal of -f and -D, and no connection when FRODO_HOST gave it',
      async () => {
        const fake = await tenant();
        const done = await frodo(
          'mitigate',
          fake,
          ['--type', 'cloud', '-a', '-y', '-f', 'my journal.json', '-D', 'out'],
          { local: true, environment: { FRODO_HOST: fake.host } }
        );
        expect(done.code).toBe(0);
        const saved = JSON.parse(
          fs.readFileSync(path.join(work, 'out', 'my journal.json'), 'utf8')
        );
        const [entry] = saved.journal.entries;
        expect(undoLine(done.stderr)).toBe(
          `frodo security revert -i ${entry.findingId} -f 'my journal.json' -D out`
        );
        expect(listLine(done.stderr)).toBe(
          `frodo security journal list -l -f 'my journal.json' -D out`
        );
      },
      TIMEOUT
    );

    test(
      'journal list takes the ids and the run that the command line names',
      async () => {
        const fake = await tenant({ lockout: false });
        await frodo('mitigate', fake, ['-a', '-y']);
        const { entries } = journal().journal;
        const ids = entries.map((entry) => entry.findingId);
        const list = async (...args) => {
          const result = await frodo(
            'journal list',
            fake,
            [...args, fake.host],
            { local: true }
          );
          expect([args, result.code]).toEqual([args, 0]);
          return result.stdout.split('\n').filter(Boolean);
        };
        expect(await list('-i', ids[1])).toEqual([ids[1]]);
        expect(await list(`--finding-id=${ids[0]}`)).toEqual([ids[0]]);
        expect(await list('-i', ids[0], '-i', ids[1])).toEqual(ids);
        expect(await list('--run-id', entries[0].run, '-i', ids[0])).toEqual([
          ids[0],
        ]);
        // each value is checked as an id is, the second one too
        const refused = await frodo(
          'journal list',
          fake,
          ['-i', ids[0], '-i', 'a/b', fake.host],
          { local: true }
        );
        expect(refused.code).toBe(1);
        expect(refused.stderr).toContain('argument is invalid');
      },
      TIMEOUT
    );

    test(
      'the printed commands name the realm of the run, and run where FRODO_REALM names another one',
      async () => {
        const fake = await tenant({ realms: ['alpha', 'bravo'] });
        const environment = { FRODO_REALM: 'alpha' };
        const done = await frodo('mitigate', fake, ['-a', '-y'], {
          realm: 'bravo',
          environment,
        });
        expect(done.code).toBe(0);
        const [entry] = journal().journal.entries;
        expect(entry.realm).toBe('/bravo');
        const undo = undoLine(done.stderr);
        const list = listLine(done.stderr);
        expect(undo).toBe(
          `frodo security revert -i ${entry.findingId} ${fake.host} /bravo`
        );
        expect(list).toBe(
          `frodo security journal list -l -f ${journalOfHost(fake)} ${fake.host} /bravo`
        );
        const listed = await frodo('journal list', fake, argumentsOf(list, 4), {
          local: true,
          environment,
        });
        expect(listed.stdout).toContain(entry.findingId);
        const reverted = await frodo(
          'revert',
          fake,
          [...argumentsOf(undo, 3), '--type', 'cloud', '-y'],
          { local: true, environment }
        );
        expect(reverted.code).toBe(0);
        expect(journal().journal.entries[0].status).toBe('reverted');
      },
      TIMEOUT
    );

    test(
      'a realm follows the connection, so one that was not typed is named as FRODO_HOST',
      async () => {
        const fake = await tenant();
        const done = await frodo(
          'mitigate',
          fake,
          ['--type', 'cloud', '-a', '-y'],
          {
            local: true,
            environment: { FRODO_HOST: fake.host, FRODO_REALM: 'alpha' },
          }
        );
        const [entry] = journal().journal.entries;
        expect(undoLine(done.stderr)).toBe(
          `frodo security revert -i ${entry.findingId} "$FRODO_HOST" /alpha`
        );
        expect(listLine(done.stderr)).toBe(
          `frodo security journal list -l -f ${journalOfHost(fake)} "$FRODO_HOST" /alpha`
        );
      },
      TIMEOUT
    );

    test.each([
      ['a trailing slash', (host) => `${host}/`, 'matrix'],
      ['an upper-case scheme', (host) => host.replace('http', 'HTTP'), 'matrix'],
      // no saved profile has this host, so the run names the journal after the URL itself
      ['no path', (host) => host.replace(/\/am$/, ''), undefined],
    ])(
      'the journal of a host that is typed with %s is found, by the printed command and by the same words',
      async (_what, typed, alias) => {
        const fake = await tenant();
        fs.writeFileSync(
          path.join(home, 'Connections.json'),
          JSON.stringify({
            [fake.host]: {
              tenant: fake.host,
              alias: 'matrix',
              deploymentType: 'cloud',
            },
          })
        );
        const done = await frodo(
          'mitigate',
          { ...fake, host: typed(fake.host) },
          ['-a', '-y']
        );
        expect(done.code).toBe(0);
        const [entry] = journal().journal.entries;
        const file = alias
          ? `.frodo/security-scan/${alias}.journal.json`
          : `.frodo/security-scan/127.0.0.1-${fake.port}.journal.json`;
        expect(listLine(done.stderr)).toBe(
          `frodo security journal list -l -f ${file}`
        );
        for (const args of [
          argumentsOf(listLine(done.stderr), 4),
          [typed(fake.host)],
        ]) {
          const listed = await frodo('journal list', fake, args, {
            local: true,
          });
          expect(listed.stdout).toContain(entry.findingId);
        }
      },
      TIMEOUT
    );

    /** An OAuth2 provider whose access token signing is to change, in a realm without an HMAC secret of its own. */
    const RS256_PROVIDER = {
      method: 'GET',
      path: '/realm-config/services/oauth-oidc',
      body: {
        _id: '',
        advancedOAuth2Config: {
          tokenSigningAlgorithm: 'RS256',
          codeVerifierEnforced: 'true',
        },
        coreOAuth2Config: { statelessTokensEnabled: true },
      },
    };
    const SIGNING = 'oauth2.access-token-signing-quantum-vulnerable';
    /** The commands that give a realm its own secret, for the connection of the run. */
    const create = (connection) =>
      `frodo esv secret create -i esv-oauth2-token-signing --encoding base64hmac --no-use-in-placeholders -f <key-file>${connection}\n`;
    const map = (connection) =>
      `frodo secretstore mapping create -i ESV -s am.services.oauth2.stateless.signing.HMAC -a esv-oauth2-token-signing ${connection} /alpha\n`;

    test.each([[['-d']], [['-y']]])(
      'the change to HS256 without a secret of the realm shows only why and the commands, with %p',
      async (args) => {
        const fake = await tenant({ answerRequests: [RS256_PROVIDER] });
        const id = (await findingIds(fake))[SIGNING];
        const result = await frodo('mitigate', fake, ['-i', id, ...args]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('publicly known demo key');
        expect(result.stderr).toContain(create(` ${fake.host}`));
        expect(result.stderr).toContain(map(fake.host));
        expect(result.stderr).not.toContain('<connection>');
        expect(result.stdout + result.stderr).not.toContain(
          'Before you approve'
        );
        expect(result.stdout).not.toContain('tokenSigningAlgorithm');
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the commands for a secret name no connection when FRODO_HOST gave it, and hand its value on where a realm follows',
      async () => {
        const fake = await tenant({ answerRequests: [RS256_PROVIDER] });
        const id = (await findingIds(fake))[SIGNING];
        const result = await frodo(
          'mitigate',
          fake,
          ['--type', 'cloud', '-i', id, '-d'],
          { local: true, environment: { FRODO_HOST: fake.host } }
        );
        expect(result.stderr).toContain(create(''));
        expect(result.stderr).toContain(map('"$FRODO_HOST"'));
        expect(result.stderr).not.toContain(fake.host);
      },
      TIMEOUT
    );

    test.each([[['-d']], [['-y']]])(
      '-a leaves the change to HS256 without a secret of the realm as it is, which is no failure, with %p',
      async (args) => {
        const fake = await tenant({ answerRequests: [RS256_PROVIDER] });
        const id = (await findingIds(fake))[SIGNING];
        const result = await frodo('mitigate', fake, ['-a', ...args]);
        expect(result.stderr).toContain(`Left as it is: ${id} (${SIGNING})`);
        expect(result.stderr).toContain(map(fake.host));
        expect(result.code).toBe(0);
        expect(result.stderr).not.toContain('failed');
        expect(result.stdout).not.toContain('tokenSigningAlgorithm');
      },
      TIMEOUT
    );

    test(
      '-a leaves out what frodo cannot change: the run succeeds and makes the one change',
      async () => {
        const fake = await tenant({ answerRequests: [LONG_IDLE] });
        const result = await frodo('mitigate', fake, ['-a', '-y']);
        expect(result.code).toBe(0);
        expect(result.stderr).toContain(COOKIE_CHECK);
        expect(result.stdout).not.toContain('maxIdleTime');
        expect(fake.writes()).toHaveLength(1);
      },
      TIMEOUT
    );

    test(
      'a tenant that does not accept direct changes is left alone, and a dry run ends as the run would',
      async () => {
        for (const environment of [
          { immutable: true, locked: false },
          { immutable: false, locked: true },
          {},
        ]) {
          const fake = await tenant({ environment });
          for (const args of [['-d'], ['-y']]) {
            const result = await frodo('mitigate', fake, ['-a', ...args]);
            expect(result.code).toBe(1);
          }
          expect(fake.writes()).toEqual([]);
        }
        expect(journalPath()).toBeUndefined();
      },
      TIMEOUT
    );

    test(
      'on a ForgeOps deployment nothing can be changed, and a named finding says so',
      async () => {
        const fake = await tenant({ forgeops: true });
        const all = await frodo('mitigate', fake, ['-a', '-y']);
        expect(all.code).toBe(0);
        expect(all.stderr).toContain('Frodo can make no change');
        const ids = await findingIds(fake);
        const named = await frodo('mitigate', fake, [
          '-i',
          ids[COOKIE_CHECK],
          '-y',
        ]);
        expect(named.code).toBe(1);
        expect(named.stderr).toContain(CANNOT);
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a level that no change of frodo has is said, and writes nothing',
      async () => {
        const fake = await tenant();
        const all = await frodo('mitigate', fake, ['-a', '-y', '--level', '2']);
        expect(all.code).toBe(0);
        expect(all.stderr).toContain('Frodo can make no change of level 2');
        const ids = await findingIds(fake);
        const named = await frodo('mitigate', fake, [
          '-i',
          ids[COOKIE_CHECK],
          '-y',
          '--level',
          'hard-stop',
        ]);
        expect(named.code).toBe(1);
        expect(named.stderr).toContain('This check has no mitigation');
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '-a without --level changes no journey: it names each journey finding and how to include it, in a dry run too, and the exit code follows the rest',
      async () => {
        const fake = await tenant({
          options: { journeyStore: { alpha: EVALUATED } },
        });
        const id = (await findingIds(fake))['journey.session-not-gated'];
        const left = `Left as it is: ${id} (journey.session-not-gated), realm /alpha: it has several levels (1, 2, hard-stop), and -a changes the journey 'Sample' only with --level: give --level, or -i ${id}.`;

        const dry = await frodo('mitigate', fake, ['-a', '-d']);
        expect(dry.stderr).toContain(left);
        expect(dry.stdout).not.toContain('innerTreeOnly');
        expect(dry.code).toBe(0);
        expect(fake.writes()).toEqual([]);

        const run = await frodo('mitigate', fake, ['-a', '-y']);
        expect(run.stderr).toContain(left);
        expect(run.code).toBe(0);
        // the one write is that of the cookie flag
        expect(fake.writes().map((write) => write.url)).toEqual([
          expect.stringContaining('/realm-config/authentication'),
        ]);
        expect(fake.writes()[0].url).not.toContain('authenticationtrees');
      },
      TIMEOUT
    );

    test(
      'without --level a finding with several levels is refused without a terminal, with a command for each level that runs as written',
      async () => {
        const fake = await tenant({
          options: { journeyStore: { alpha: EVALUATED } },
        });
        const id = (await findingIds(fake))['journey.session-not-gated'];
        const command = (level) =>
          `frodo security mitigate -i ${id} --level ${level} ${fake.host}`;

        for (const args of [['-y'], ['-d'], []]) {
          const result = await frodo('mitigate', fake, ['-i', id, ...args]);
          expect(result.code).toBe(1);
          expect(result.stderr).toContain(
            'The finding has the levels 1, 2, hard-stop: give --level'
          );
          expect(result.stderr).toContain(`  ${command(1)}\n`);
          expect(result.stderr).toContain(`  ${command('hard-stop')}\n`);
          expect(result.stderr).not.toContain(command(2));
        }
        const described = await frodo('describe', fake, ['-i', id]);
        expect(described.stdout).toContain(`  Run: ${command(1)}\n`);
        expect(described.stdout).toContain(`  Run: ${command('hard-stop')}\n`);
        expect(described.stdout).not.toContain(command(2));
        expect(described.stdout).toContain('Mitigation (level hard-stop)');
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '--level 1 takes the journey finding, with -a and with -i',
      async () => {
        const fake = await tenant({
          options: { journeyStore: { alpha: EVALUATED } },
        });
        const id = (await findingIds(fake))['journey.session-not-gated'];

        for (const selection of [
          ['-a', '--level', '1'],
          ['-i', id, '--level', '1'],
        ]) {
          const result = await frodo('mitigate', fake, [...selection, '-d']);
          // this fake does not answer what names a journey, so the change is refused: why is said, and no plan
          expect(result.stderr).toContain(
            `${id}: What names the journey could not be read, so nothing is changed`
          );
          expect(result.stdout).not.toContain('innerTreeOnly');
          expect(result.stderr).not.toContain('only with --level');
        }
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '-a --level 1 leaves a journey with no callers to -i, since level 1 would leave it unstartable by name until it is reverted',
      async () => {
        const fake = await tenant({
          options: { journeyStore: { alpha: NO_SUBJECT } },
        });
        const id = (await findingIds(fake))[
          'journey.session-not-gated-no-subject'
        ];
        const left = `Left as it is: ${id} (journey.session-not-gated-no-subject), realm /alpha: the journey 'Sample' has no callers: level 1 would leave it unstartable by name until it is reverted, so -a leaves it to -i ${id}.`;

        const dry = await frodo('mitigate', fake, ['-a', '--level', '1', '-d']);
        expect(dry.stderr).toContain(left);
        expect(dry.stdout).not.toContain('innerTreeOnly');
        expect(dry.code).toBe(0);
        expect(fake.writes()).toEqual([]);

        const run = await frodo('mitigate', fake, ['-a', '--level', '1', '-y']);
        expect(run.stderr).toContain(left);
        expect(run.code).toBe(0);
        // the one write is that of the cookie flag, never the journey
        expect(fake.writes().map((write) => write.url)).toEqual([
          expect.stringContaining('/realm-config/authentication'),
        ]);
        expect(fake.writes()[0].url).not.toContain('authenticationtrees');
      },
      TIMEOUT
    );

    test(
      '-a --level 1 does not leave a journey that has a caller to -i: it is planned, like -i gives it',
      async () => {
        const fake = await tenant({
          options: { journeyStore: { alpha: EVALUATED } },
        });
        const id = (await findingIds(fake))['journey.session-not-gated'];
        const result = await frodo('mitigate', fake, [
          '-a',
          '--level',
          '1',
          '-d',
        ]);
        // 'Caller' itself has no callers and is left to -i under the new guard, but 'Sample' has one (Caller): it is
        // not left as it is, and reaches a plan, refused here for the unrelated reason that this fake does not
        // answer what names a journey
        expect(result.stderr).not.toContain(`Left as it is: ${id}`);
        expect(result.stderr).toContain(
          `${id}: What names the journey could not be read, so nothing is changed`
        );
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test.each([[['-d']], [['-y']]])(
      'a journey that is refused for what names it shows why and the holders, and no plan or approval, with %p',
      async (args) => {
        const fake = await tenant({
          answerRequests: [
            {
              method: 'GET',
              path: '/openidm/config/ui/themerealm',
              body: { _id: 'ui/themerealm', realm: { alpha: [] } },
            },
          ],
          options: {
            journeyStore: { alpha: EVALUATED },
            authnSettings: { alpha: { core: { orgConfig: 'Sample' } } },
          },
        });
        const id = (await findingIds(fake))['journey.session-not-gated'];
        const result = await frodo('mitigate', fake, [
          '-i',
          id,
          '--level',
          '1',
          ...args,
        ]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain(
          `${id}: Something that is not a journey needs this journey`
        );
        expect(result.stderr).toContain(
          'What names the journey:\n  Default journey settings of the realm that name it (1): '
        );
        const shown = result.stdout + result.stderr;
        expect(shown).not.toContain('Before you approve');
        expect(shown).not.toContain('before you approve');
        expect(shown).not.toContain('confirm:');
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'journeys that cannot be read do not fail a run of -a that changes none; with a level they do',
      async () => {
        const fake = await tenant({
          failRequests: [
            { method: 'GET', path: '/authenticationtrees/trees?' },
          ],
        });

        const without = await frodo('mitigate', fake, ['-a', '-d']);
        expect(without.stderr).toContain(
          'Could not read journeys of realm /alpha, so its findings are not listed'
        );
        expect(without.stdout).toContain(`trees.${FLAG}: false -> true`);
        expect(without.code).toBe(0);

        const withLevel = await frodo('mitigate', fake, [
          '-a',
          '--level',
          '1',
          '-d',
        ]);
        expect(withLevel.code).toBe(1);
      },
      TIMEOUT
    );

    test(
      'each level of a journey finding is one that frodo cannot make on a deployment that is not Cloud: the library writes a journey on a Cloud tenant only',
      async () => {
        // the library reads what names a journey before it plans a change of it; the fake answers that for Classic
        const fake = await tenant({
          classic: true,
          options: { journeyStore: { alpha: USERNAME_ONLY } },
        });
        const ids = await findingIds(fake);
        const id = ids['journey.session-not-gated'];
        for (const [level, which] of [
          ['2', 'the change of level 2'],
          ['hard-stop', 'the change of level hard-stop (a hard stop)'],
        ]) {
          const result = await frodo('mitigate', fake, [
            '-i',
            id,
            '-y',
            '--level',
            level,
          ]);
          expect(result.code).toBe(1);
          expect(result.stderr).toContain(`frodo cannot make ${which}`);
          expect(result.stdout).not.toContain('Before you approve');
        }
        // no journey calls this one, and this library lists no level 1 for it: several levels, so none is taken
        const first = await frodo('mitigate', fake, ['-i', id, '-y']);
        expect(first.code).toBe(1);
        expect(first.stderr).toContain(
          'The finding has the levels 2, hard-stop: give --level'
        );
        expect(first.stderr).toContain('Done by hand (level 2, hard-stop)');
        expect(fake.writes()).toEqual([]);
        expect(journalPath()).toBeUndefined();
      },
      TIMEOUT
    );

    test(
      'a --param that names no parameter is refused',
      async () => {
        const fake = await tenant();
        const result = await frodo('mitigate', fake, [
          '-a',
          '-y',
          '--param',
          `${COOKIE_CHECK}.nothing=1`,
        ]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('names no parameter');
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a journal that cannot be saved means that nothing is written',
      async () => {
        const fake = await tenant();
        fs.writeFileSync(path.join(work, 'a-file'), 'not a folder');
        const result = await frodo('mitigate', fake, [
          '-a',
          '-y',
          '-f',
          'a-file/journal.json',
        ]);
        expect(result.code).toBe(1);
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a file that is not a journal, or that the library refuses, is left as it is and nothing is written',
      async () => {
        const fake = await tenant();
        for (const content of [
          'not json',
          '[]',
          JSON.stringify({ schema: 1, entries: [] }),
          JSON.stringify({
            schema: 1,
            host: fake.host,
            deployment: 'cloud',
            journal: { schema: 1, entries: [{}] },
          }),
          JSON.stringify({
            schema: 1,
            host: fake.host,
            deployment: 'cloud',
            journal: { schema: 1, entries: [] },
            more: true,
          }),
          JSON.stringify({
            schema: 1,
            host: 'https://openam-matrix.example.com/am',
            deployment: 'cloud',
            journal: { schema: 1, entries: [] },
          }),
          JSON.stringify({
            schema: 1,
            host: fake.host,
            deployment: 'classic',
            journal: { schema: 1, entries: [] },
          }),
        ]) {
          const file = path.join(work, 'matrix.journal.json');
          fs.writeFileSync(file, content);
          for (const args of [['-y'], ['-d']]) {
            const result = await frodo('mitigate', fake, [
              '-a',
              ...args,
              '-f',
              file,
            ]);
            expect(result.code).toBe(1);
            expect(result.stderr).toMatch(/journal/i);
          }
          expect(fs.readFileSync(file, 'utf8')).toBe(content);
        }
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a write that is not read back as expected stops the run: the next realm is not written',
      async () => {
        const changed = settings();
        changed.trees[FLAG] = true;
        changed.security.keyAlias = 'zion';
        // the reads of alpha before its write: the scan (twice, for the cookie check and for the default journey), the plan,
        // the rehearsal and the apply, then the read-back
        const fake = await tenant({
          realms: ['alpha', 'bravo'],
          answerRequests: [
            {
              method: 'GET',
              path: '/realms/alpha/realm-config/authentication',
              nth: 6,
              body: changed,
            },
          ],
        });
        const result = await frodo('mitigate', fake, ['-a', '-y']);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('unexpected');
        expect(result.stderr).toContain('security.keyAlias');
        expect(result.stderr).toContain('not tried');
        expect(fake.writes().map((write) => write.url)).toEqual([
          expect.stringContaining('/realms/alpha/'),
        ]);
        expect(journal().journal.entries).toEqual([
          expect.objectContaining({ status: 'unexpected' }),
        ]);
      },
      TIMEOUT
    );

    test(
      'a part that cannot be read: a dry run fails for it unless the failures are allowed, and -y changes what was read',
      async () => {
        const failRequests = [
          {
            method: 'GET',
            path: '/realms/bravo/realm-config/authentication',
          },
        ];
        const fake = await tenant({ realms: ['alpha', 'bravo'], failRequests });
        const dry = await frodo('mitigate', fake, ['-a', '-d']);
        expect(dry.code).toBe(1);
        expect(dry.stderr).toContain('Could not read authn-settings');
        const forgiven = await frodo('mitigate', fake, [
          '-a',
          '-d',
          '--allow-failures',
        ]);
        expect(forgiven.code).toBe(0);
        expect(fake.writes()).toEqual([]);
        const run = await frodo('mitigate', fake, ['-a', '-y']);
        expect(run.code).toBe(1);
        expect(fake.writes()).toHaveLength(1);
      },
      TIMEOUT
    );

    test(
      '-a leaves a finding that the baseline holds as accepted, and -i mitigates it all the same',
      async () => {
        const fake = await tenant();
        const scan = await frodo('scan', fake, ['--json'], { realm: 'alpha' });
        const finding = JSON.parse(scan.stdout).findings.find(
          (item) => item.check === COOKIE_CHECK
        );
        const { component, realm, check, subject, risk, fingerprint } = finding;
        const day = '2026-01-01';
        fs.writeFileSync(
          path.join(work, 'matrix.baseline.json'),
          JSON.stringify({
            schema: 1,
            findings: {
              [finding.id]: {
                component,
                realm,
                check,
                subject,
                risk,
                fingerprint,
                status: 'acknowledged',
                firstSeen: day,
                lastSeen: day,
                acknowledgement: {
                  reason: 'a client reads the cookie',
                  owner: 'security-owner',
                  created: day,
                  expires: '2999-12-31',
                  fingerprint,
                },
              },
            },
          })
        );
        const result = await frodo('mitigate', fake, [
          '-a',
          '-y',
          '-b',
          'matrix.baseline.json',
        ]);
        expect(result.code).toBe(0);
        expect(result.stderr).toContain('accepted in the baseline');
        expect(fake.writes()).toEqual([]);
        // a finding that is named is mitigated all the same: the person asks for it
        const named = await frodo('mitigate', fake, [
          '-i',
          finding.id,
          '-y',
          '-b',
          'matrix.baseline.json',
        ]);
        expect(named.code).toBe(0);
        expect(named.stderr).toContain(
          `Note: the baseline holds ${finding.id} as accepted`
        );
        expect(fake.writes()).toHaveLength(1);
      },
      TIMEOUT
    );

    test(
      'a finding that is named and not accepted gets no note about the baseline',
      async () => {
        const fake = await tenant();
        const ids = await findingIds(fake);
        const named = await frodo('mitigate', fake, [
          '-i',
          ids[COOKIE_CHECK],
          '-d',
        ]);
        expect(named.code).toBe(0);
        expect(named.stderr).not.toContain('as accepted');
      },
      TIMEOUT
    );

    test(
      'the hard stop is refused with -a before the login, whatever else is given',
      async () => {
        const fake = await tenant();
        for (const extra of [['-y'], ['-d']]) {
          const result = await frodo('mitigate', fake, [
            '-a',
            '--level',
            'hard-stop',
            ...extra,
          ]);
          expect(result.code).toBe(1);
          expect(result.stderr).toContain(
            'Level hard-stop is not applied with -a'
          );
        }
        expect(fake.requests()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the removed option of custom automatic mitigations is unknown',
      async () => {
        const fake = await tenant();
        const result = await frodo('mitigate', fake, [
          '-a',
          '-y',
          '--allow-custom-automatic',
        ]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('unknown option');
        expect(fake.requests()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'no usage example of mitigate or revert opens the question: each carries -y or -d',
      async () => {
        for (const verb of ['mitigate', 'revert']) {
          const help = await frodo(verb, { host: '' }, ['-hhh'], {
            local: true,
          });
          const examples = help.stdout
            .split('\n')
            .filter((line) => line.includes(`$ frodo security ${verb} `));
          expect(examples.length).toBeGreaterThan(2);
          expect(examples.filter((line) => !/ -(y|d)( |$)/.test(line))).toEqual(
            []
          );
        }
      },
      TIMEOUT
    );

    test(
      'one realm whose write is not read back as expected fails the run, and no undo is offered for it',
      async () => {
        const changed = settings();
        changed.trees[FLAG] = true;
        changed.security.keyAlias = 'zion';
        const fake = await tenant({
          answerRequests: [
            {
              method: 'GET',
              path: '/realms/alpha/realm-config/authentication',
              nth: 6,
              body: changed,
            },
          ],
        });
        const result = await frodo('mitigate', fake, ['-a', '-y']);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('security revert does not put back');
        expect(result.stderr).not.toContain('To undo:');
        expect(fake.writes()).toHaveLength(1);
      },
      TIMEOUT
    );

    test(
      'a write that cannot be read back leaves its entry pending and stops the run: the next realm is not written',
      async () => {
        const fake = await tenant({
          realms: ['alpha', 'bravo'],
          failRequests: [
            {
              method: 'GET',
              path: '/realms/alpha/realm-config/authentication',
              nth: 6,
            },
          ],
        });
        const result = await frodo('mitigate', fake, ['-a', '-y']);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('unreadable');
        expect(result.stderr).toContain('not tried');
        expect(result.stderr).not.toContain('To undo:');
        expect(fake.writes()).toHaveLength(1);
        expect(journal().journal.entries).toEqual([
          expect.objectContaining({ status: 'pending' }),
        ]);
      },
      TIMEOUT
    );

    test(
      'a finding that is gone when its change is applied is nothing to do, not an error',
      async () => {
        const gone = settings();
        gone.trees[FLAG] = true;
        // the reads before the write: the scan, the plan, the rehearsal, and then the apply, which finds it fixed
        const fake = await tenant({
          answerRequests: [
            {
              method: 'GET',
              path: '/realms/alpha/realm-config/authentication',
              nth: 5,
              body: gone,
            },
          ],
        });
        const result = await frodo('mitigate', fake, ['-a', '-y']);
        expect(result.code).toBe(0);
        expect(result.stderr).toContain('Nothing to do');
        expect(result.stderr).not.toContain(': gone');
        expect(fake.writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a file that is not a journal is not quoted in the message about it',
      async () => {
        const fake = await tenant();
        fs.writeFileSync(
          path.join(work, 'notes.txt'),
          'MATRIXNOTES0123456789 and the rest of a file'
        );
        for (const [verb, args] of [
          ['mitigate', ['-a', '-d']],
          ['revert', ['--run-id', 'a-run', '-d']],
        ]) {
          const result = await frodo(verb, fake, [...args, '-f', 'notes.txt']);
          expect(result.code).toBe(1);
          expect(result.stderr).toContain('it is not JSON');
          expect(result.stdout + result.stderr).not.toContain('MATRIX');
        }
      },
      TIMEOUT
    );
  });

  describe('revert', () => {
    /** A tenant whose cookie flag was mitigated, and the journal entry of it. */
    async function mitigated(options) {
      const fake = await tenant(options);
      expect((await frodo('mitigate', fake, ['-a', '-y'])).code).toBe(0);
      const [entry] = journal().journal.entries;
      return { fake, entry };
    }

    /** Puts back a journal that was changed by hand. */
    function forge(change) {
      const document = journal();
      change(document.journal.entries[0]);
      fs.writeFileSync(journalPath(), JSON.stringify(document));
    }

    test(
      'the values of a text property are shown only when they are words of that property',
      async () => {
        const { fake, entry } = await mitigated();
        const ALG = 'advancedOAuth2Config.tokenSigningAlgorithm';
        const PKCE = 'advancedOAuth2Config.codeVerifierEnforced';
        // entries that the library does not put back: what is tested is how they are shown
        forge((changed) => {
          changed.changes = [
            { path: ALG, from: 'RS256', to: 'HS256' },
            { path: PKCE, from: 'false', to: 'true' },
            { path: `${ALG}x`, from: 'RS256', to: 'HS256' },
            {
              path: PKCE,
              from: 'placeholder-from',
              to: 'placeholder-to',
            },
          ];
        });
        const dry = await frodo('revert', fake, ['--run-id', entry.run, '-d']);
        const rows = dry.stdout
          .split('\n')
          .filter((line) => line.trim().startsWith('advancedOAuth2Config.'))
          .map((line) => line.trim().split(/\s*│/));
        expect(rows).toEqual([
          [ALG, 'HS256 -> RS256'],
          [PKCE, 'true -> false'],
          [`${ALG}x`, '[not shown] -> [not shown]'],
          [PKCE, '[not shown] -> [not shown]'],
        ]);
        expect(dry.stdout + dry.stderr).not.toContain('placeholder-');
      },
      TIMEOUT
    );

    test(
      'a dry run writes nothing; -y puts back exactly the property and marks the entry; a second revert is refused',
      async () => {
        const { fake, entry } = await mitigated();
        const before = fs.readFileSync(journalPath(), 'utf8');
        const dry = await frodo('revert', fake, ['--run-id', entry.run, '-d']);
        expect(dry.code).toBe(0);
        expect(dry.stdout).toContain('true -> false');
        expect(dry.stdout).toContain('Dry run: frodo would put this back');
        expect(fake.writes()).toHaveLength(1);
        expect(fs.readFileSync(journalPath(), 'utf8')).toBe(before);

        const reverted = await frodo('revert', fake, [
          '-i',
          entry.findingId,
          '-y',
        ]);
        expect(reverted.code).toBe(0);
        expect(fake.writes()).toHaveLength(2);
        expect(bodyOf(fake.writes()[1])).toEqual(settings());
        expect(journal().journal.entries).toEqual([
          expect.objectContaining({ status: 'reverted' }),
        ]);

        for (const args of [
          ['-i', entry.findingId, '-y'],
          ['--run-id', entry.run, '-d'],
        ]) {
          const again = await frodo('revert', fake, args);
          expect(again.code).toBe(1);
          expect(again.stderr).toContain('reverted already');
        }
        expect(fake.writes()).toHaveLength(2);
      },
      TIMEOUT
    );

    test(
      'after a revert and another mitigation, -i puts back the last change of the finding',
      async () => {
        const { fake, entry } = await mitigated();
        const id = entry.findingId;
        expect((await frodo('revert', fake, ['-i', id, '-y'])).code).toBe(0);
        expect((await frodo('mitigate', fake, ['-a', '-y'])).code).toBe(0);
        const last = await frodo('revert', fake, ['-i', id, '-y']);
        expect(last.code).toBe(0);
        expect(fake.writes()).toHaveLength(4);
      },
      TIMEOUT
    );

    test.each([
      ['a made-up finding id', 'SEC-ATH-00000000'],
      ['the finding id of the realm that it was copied from', undefined],
    ])(
      'an entry that was copied to another realm, with %s, is refused, and nothing is written there',
      async (_what, findingId) => {
        const fake = await tenant({ realms: ['alpha', 'bravo'] });
        const mitigate = await frodo('mitigate', fake, ['-a', '-y'], {
          realm: 'alpha',
        });
        expect(mitigate.code).toBe(0);
        // the other realm has the flag on by itself
        const current = settings();
        current.trees[FLAG] = true;
        const answer = await fetch(
          `${fake.host}/json/realms/root/realms/bravo/realm-config/authentication`,
          { method: 'PUT', body: JSON.stringify(current) }
        );
        expect(answer.ok).toBe(true);
        const writes = fake.writes().length;
        const document = journal();
        const [entry] = document.journal.entries;
        const copied = findingId ?? entry.findingId;
        document.journal.entries.push({
          ...entry,
          id: 'another-entry',
          run: 'another-run',
          findingId: copied,
          realm: '/bravo',
          subject: { ...entry.subject, id: '/bravo' },
        });
        fs.writeFileSync(journalPath(), JSON.stringify(document));

        const result = await frodo('revert', fake, [
          '-i',
          entry.findingId,
          '-i',
          copied,
          '-y',
        ]);

        expect(result.code).toBe(1);
        expect(result.stderr).toContain(
          'is not the id of a finding of the object that it names'
        );
        const written = fake.writes().slice(writes);
        expect(written.map((write) => write.url)).toEqual([
          expect.stringContaining('/realms/alpha/'),
        ]);
      },
      TIMEOUT
    );

    test(
      'a setting that was changed since is left alone',
      async () => {
        const { fake, entry } = await mitigated();
        const current = settings();
        const answer = await fetch(
          `${fake.host}/json/realms/root/realms/alpha/realm-config/authentication`,
          { method: 'PUT', body: JSON.stringify(current) }
        );
        expect(answer.ok).toBe(true);
        const writes = fake.writes().length;
        for (const args of [['-d'], ['-y']]) {
          const result = await frodo('revert', fake, [
            '--run-id',
            entry.run,
            ...args,
          ]);
          expect(result.code).toBe(1);
        }
        expect(fake.writes()).toHaveLength(writes);
      },
      TIMEOUT
    );

    test.each([
      [
        'a change the other way round',
        (entry) => {
          entry.changes[0].from = true;
          entry.changes[0].to = false;
        },
      ],
      [
        'another property',
        (entry) => {
          entry.changes[0].path = 'security.moduleBasedAuthEnabled';
        },
      ],
      [
        'another value to put back',
        (entry) => {
          entry.changes[0].from = 'a text';
        },
      ],
      [
        'another check',
        (entry) => {
          entry.check = 'authn.lockout-disabled';
        },
      ],
      [
        'a write whose result is not known',
        (entry) => {
          entry.status = 'pending';
        },
      ],
      [
        'a write that changed nothing',
        (entry) => {
          entry.status = 'failed';
        },
      ],
      [
        'a change that is not reversible',
        (entry) => {
          entry.reversible = false;
        },
      ],
      [
        'a member that no entry has',
        (entry) => {
          entry.host = 'x';
        },
      ],
    ])(
      'a journal that holds %s is refused, and nothing is written',
      async (_what, change) => {
        const { fake, entry } = await mitigated({
          realms: ['alpha', 'bravo'],
        });
        forge(change);
        const writes = fake.writes().length;
        for (const args of [['-d'], ['-y']]) {
          const result = await frodo('revert', fake, [
            '--run-id',
            entry.run,
            ...args,
          ]);
          expect(result.code).toBe(1);
        }
        expect(fake.writes()).toHaveLength(writes);
      },
      TIMEOUT
    );

    test.each([
      ['the object of the second entry', ['-y'], 'settings', 7],
      ['the object of the second entry, in a dry run', ['-d'], 'settings', 7],
      [
        'the object of the second entry, with failures allowed',
        ['-y', '--allow-failures'],
        'settings',
        7,
      ],
      ['the environment for the second entry', ['-y'], 'environment', 6],
    ])(
      'when %s cannot be read, nothing is put back and the run fails',
      async (_what, args, what, nth) => {
        // a mitigation with -a of two realms reads the settings of each six times and the environment four times;
        // then each entry reads each once, that of alpha before that of bravo
        const { fake, both } = await mitigatedRealms({
          failRequests: [
            {
              method: 'GET',
              path:
                what === 'settings'
                  ? '/realms/bravo/realm-config/authentication'
                  : '/environment/info',
              nth,
            },
          ],
        });
        const writes = fake.writes().length;
        const before = fs.readFileSync(journalPath(), 'utf8');
        const result = await frodo('revert', fake, [...both, ...args]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain(
          'Nothing was asked and nothing was changed'
        );
        expect(result.stdout).not.toContain('would put this back');
        expect(fake.writes()).toHaveLength(writes);
        expect(fs.readFileSync(journalPath(), 'utf8')).toBe(before);
      },
      TIMEOUT
    );

    test(
      'a finding that the journal does not hold fails the run, and the others are put back',
      async () => {
        const { fake, entry } = await mitigated();
        const result = await frodo('revert', fake, [
          '-i',
          entry.findingId,
          '-i',
          'SEC-ATH-00000000',
          '-y',
        ]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('no entry of the journal matches it');
        expect(fake.writes()).toHaveLength(2);
      },
      TIMEOUT
    );

    test(
      'a control character of a journal is shown as text, never sent to the terminal',
      async () => {
        const { fake, entry } = await mitigated();
        forge((forged) => {
          forged.findingId = 'SEC-\u001b[31mRED';
        });
        for (const args of [['-d'], ['-y']]) {
          const result = await frodo('revert', fake, [
            '--run-id',
            entry.run,
            ...args,
          ]);
          expect(result.stdout + result.stderr).not.toContain('\u001b[31m');
        }
      },
      TIMEOUT
    );

    test(
      'two entries of one run for one finding are refused',
      async () => {
        const { fake, entry } = await mitigated();
        const document = journal();
        document.journal.entries.push({ ...entry, id: 'another' });
        fs.writeFileSync(journalPath(), JSON.stringify(document));
        const writes = fake.writes().length;
        const result = await frodo('revert', fake, [
          '--run-id',
          entry.run,
          '-y',
        ]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('two entries of one run');
        expect(fake.writes()).toHaveLength(writes);
      },
      TIMEOUT
    );

    /** A tenant whose two realms were mitigated, and the journal entry of each. */
    async function mitigatedRealms(options = {}) {
      const fake = await tenant({ realms: ['alpha', 'bravo'], ...options });
      expect((await frodo('mitigate', fake, ['-a', '-y'])).code).toBe(0);
      const [alpha, bravo] = ['/alpha', '/bravo'].map((realm) =>
        journal().journal.entries.find((entry) => entry.realm === realm)
      );
      const both = ['-i', alpha.findingId, '-i', bravo.findingId];
      return { fake, alpha, bravo, both };
    }

    /** The realm of each write, in order, with what it set the flag to. */
    const written = (fake) =>
      fake
        .writes()
        .map((write) => [
          write.url.includes('/realms/alpha/') ? 'alpha' : 'bravo',
          bodyOf(write).trees[FLAG],
        ]);

    test(
      'without a realm the entries of every realm are put back, each in its own realm',
      async () => {
        const { fake, both } = await mitigatedRealms();
        const dry = await frodo('revert', fake, [...both, '-d']);
        expect(dry.code).toBe(0);
        expect(dry.stdout.match(/frodo would put this back/g)).toHaveLength(2);
        expect(written(fake)).toEqual([
          ['alpha', true],
          ['bravo', true],
        ]);
        const result = await frodo('revert', fake, [...both, '-y']);
        expect(result.code).toBe(0);
        expect(written(fake).slice(2)).toEqual([
          ['alpha', false],
          ['bravo', false],
        ]);
        expect(journal().journal.entries.map((entry) => entry.status)).toEqual([
          'reverted',
          'reverted',
        ]);
      },
      TIMEOUT
    );

    test(
      'the run of another realm than the default one is put back without naming it',
      async () => {
        const { fake, bravo } = await mitigatedRealms();
        const result = await frodo('revert', fake, [
          '--run-id',
          bravo.run,
          '-y',
        ]);
        expect(result.code).toBe(0);
        expect(written(fake).slice(2)).toEqual([['bravo', false]]);
      },
      TIMEOUT
    );

    test(
      'with a realm named only the entries of that realm are put back',
      async () => {
        const { fake, both } = await mitigatedRealms();
        const result = await frodo('revert', fake, [...both, '-y'], {
          realm: 'alpha',
        });
        expect(result.code).toBe(1);
        expect(result.stderr).toContain('The entry is of realm /bravo');
        expect(written(fake).slice(2)).toEqual([['alpha', false]]);
      },
      TIMEOUT
    );

    test(
      'an entry that was edited to another realm than the one that is named is refused',
      async () => {
        const { fake, entry } = await mitigated({
          realms: ['alpha', 'bravo'],
        });
        forge((forged) => {
          forged.realm = '/bravo';
        });
        const writes = fake.writes().length;
        for (const args of [['-d'], ['-y']]) {
          const result = await frodo(
            'revert',
            fake,
            ['--run-id', entry.run, ...args],
            { realm: 'alpha' }
          );
          expect(result.code).toBe(1);
        }
        expect(fake.writes()).toHaveLength(writes);
      },
      TIMEOUT
    );

    test.each([['-y'], ['-d']])(
      'when an entry of one realm cannot be read, nothing of any realm is put back (%s)',
      async (answer) => {
        // bravo is read by the scan (twice), the plan, the rehearsal, the apply and the read-back, then by the revert
        const { fake, both } = await mitigatedRealms({
          failRequests: [
            {
              method: 'GET',
              path: '/realms/bravo/realm-config/authentication',
              nth: 7,
            },
          ],
        });
        const writes = fake.writes().length;
        const before = fs.readFileSync(journalPath(), 'utf8');
        const result = await frodo('revert', fake, [...both, answer]);
        expect(result.code).toBe(1);
        expect(result.stderr).toContain(
          'Nothing was asked and nothing was changed'
        );
        expect(fake.writes()).toHaveLength(writes);
        expect(fs.readFileSync(journalPath(), 'utf8')).toBe(before);
      },
      TIMEOUT
    );

    test(
      'the journal of another host is refused, and so is a revert with no journal or no entry',
      async () => {
        const { fake, entry } = await mitigated();
        const writes = fake.writes().length;
        const document = journal();
        fs.writeFileSync(
          path.join(work, 'matrix.journal.json'),
          JSON.stringify({
            ...document,
            host: 'https://openam-matrix.example.com/am',
          })
        );
        const other = await frodo('revert', fake, [
          '--run-id',
          entry.run,
          '-y',
          '-f',
          'matrix.journal.json',
        ]);
        expect(other.code).toBe(1);
        expect(other.stderr).toContain('Refusing to use journal');
        const none = await frodo('revert', fake, [
          '--run-id',
          'no-such-run',
          '-y',
        ]);
        expect(none.code).toBe(1);
        expect(none.stderr).toContain('No entry of the journal matches');
        const missing = await frodo('revert', fake, [
          '--run-id',
          entry.run,
          '-y',
          '-f',
          'zion.journal.json',
        ]);
        expect(missing.code).toBe(1);
        expect(missing.stderr).toContain('No journal at zion.journal.json');
        fs.symlinkSync('not-there', path.join(work, 'linked.journal.json'));
        for (const [verb, args] of [
          ['revert', ['--run-id', entry.run]],
          ['mitigate', ['-a']],
        ]) {
          const linked = await frodo(verb, fake, [
            ...args,
            '-y',
            '-f',
            'linked.journal.json',
          ]);
          expect(linked.code).toBe(1);
          expect(linked.stderr).toContain('leads nowhere');
        }
        expect(fake.writes()).toHaveLength(writes);
      },
      TIMEOUT
    );
  });
});
