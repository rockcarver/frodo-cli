import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { answerReady } from '../utils/ReadyStep.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The questions of `frodo security mitigate` and `frodo security revert` on a real terminal against a fake tenant: one
 * for each finding, the default is no, and only a yes writes. The commands run `dist/`: build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 180000;
const FLAG = 'authenticationTreeCookieHttpOnly';
const APPLY = 'Apply this change for finding';
const PUT_BACK = 'Put back the change for finding';

const SUCCESS = '70e691a5-1e33-4ac3-a356-e7b6d60d92e0';
const COLLECTOR = '00000001-0000-4000-8000-000000000000';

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

const PICK = 'Which level for finding';

const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 60000 });
const settle = { type: 'sleep', ms: 500 };
/** Waits for the n-th question of a run, by a text that only it has, and answers it. */
const answer = (question, text) => [
  waitFor(question),
  settle,
  ...(text === 'ctrl_c'
    ? [{ type: 'key', name: 'ctrl_c' }]
    : [
        { type: 'send', text },
        { type: 'key', name: 'enter' },
      ]),
];
const finish = [
  { type: 'wait_exit', timeoutMs: 120000 },
  { type: 'sleep', ms: 300 },
];

suite('security mitigate and security revert ask before each change', () => {
  let home;
  let recordPath;
  let fakeAm;
  let jwk;

  beforeAll(() => {
    ensureFrodoArtifact();
    jwk = JSON.stringify(
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        format: 'jwk',
      })
    );
  });

  beforeEach(() => {
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  async function tenant({ realms = ['alpha', 'bravo'], ...options } = {}) {
    const settings = () => ({
      _id: '',
      trees: { [FLAG]: false },
      accountlockout: { loginFailureLockoutMode: true },
    });
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      realms,
      authnSettings: Object.fromEntries(
        realms.map((realm) => [realm, settings()])
      ),
      answerRequests: [
        {
          method: 'GET',
          path: '/environment/info',
          body: { immutable: false, locked: false },
        },
      ],
      // `-a` reads the journeys as well, as the library writes them too: a realm without journeys lists none
      emptyCollections: true,
      ...options,
    });
  }

  function run(verb, args, actions) {
    return runShellScenario({
      homeDir: home,
      cwd: home,
      allowPrompting: true,
      env: {
        FRODO_HOST: '',
        FRODO_REALM: '',
        FRODO_USERNAME: '',
        FRODO_PASSWORD: '',
        FRODO_CREDENTIAL: '',
        FRODO_NO_PROMPT: '',
        FRODO_NO_UPDATE_CHECK: '1',
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
        NO_COLOR: '__FRODO_PTY_MITIGATE__',
      },
      args: [
        'security',
        verb,
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        '--type',
        'cloud',
      ],
      actions: [...actions, ...finish],
    });
  }

  const writes = () =>
    readRequests(recordPath)
      .filter((request) => request.method === 'PUT')
      .map((request) =>
        request.url.includes('/realms/alpha/') ? 'alpha' : 'bravo'
      );

  const journals = () => {
    const folder = path.join(home, '.frodo/security-scan');
    return fs.existsSync(folder)
      ? fs.readdirSync(folder).filter((file) => file.endsWith('.journal.json'))
      : [];
  };

  test.each([
    ['n', 'n', 1],
    ['nothing, which takes the default no', '', 1],
    ['Ctrl+C', 'ctrl_c', 130],
  ])(
    'answering %s writes nothing',
    async (_what, text, exitCode) => {
      await tenant({ realms: ['alpha'] });
      const result = await run('mitigate', ['-a'], answer(APPLY, text));
      expect(result.exitCode).toBe(exitCode);
      expect(writes()).toEqual([]);
      expect(journals()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a change that would be refused shows only why and the commands: no plan and no question',
    async () => {
      await tenant({
        realms: ['alpha'],
        answerRequests: [
          {
            method: 'GET',
            path: '/environment/info',
            body: { immutable: false, locked: false },
          },
          {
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
          },
        ],
      });
      // `-a` names the finding that it leaves as it is
      const listed = await run('mitigate', ['-a', '-d'], []);
      const [, id] = listed.plainOutput.match(
        /Left as it is: (SEC-\S+) \(oauth2\.access-token-signing/
      );
      const result = await run('mitigate', ['-i', id], []);
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain('publicly known demo key');
      expect(result.plainOutput).toContain('frodo esv secret create');
      expect(result.plainOutput).not.toContain('Before you approve');
      expect(result.plainOutput).not.toContain(APPLY);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'each finding is asked about on its own: a no for the first and a yes for the second writes only the second',
    async () => {
      await tenant();
      const result = await run(
        'mitigate',
        ['-a'],
        [
          ...answer(`${APPLY}[^?]*realm /alpha`, 'n'),
          ...answer(`${APPLY}[^?]*realm /bravo`, 'y'),
        ]
      );
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain('Not approved');
      expect(result.plainOutput.indexOf('confirm:')).toBeLessThan(
        result.plainOutput.indexOf(APPLY)
      );
      expect(writes()).toEqual(['bravo']);
    },
    TIMEOUT
  );

  test(
    'a yes writes, and a revert asks too: a no leaves it, a yes puts it back',
    async () => {
      await tenant();
      const applied = await run(
        'mitigate',
        ['-a'],
        [
          ...answer(`${APPLY}[^?]*realm /alpha`, 'y'),
          ...answer(`${APPLY}[^?]*realm /bravo`, 'n'),
        ]
      );
      expect(applied.plainOutput).toContain('Applied:');
      expect(writes()).toEqual(['alpha']);
      const [journal] = journals();
      const [entry] = JSON.parse(
        fs.readFileSync(
          path.join(home, '.frodo/security-scan', journal),
          'utf8'
        )
      ).journal.entries;

      const declined = await run(
        'revert',
        ['-i', entry.findingId],
        answer(PUT_BACK, 'n')
      );
      expect(declined.exitCode).toBe(1);
      expect(writes()).toEqual(['alpha']);

      const reverted = await run(
        'revert',
        ['-i', entry.findingId],
        answer(PUT_BACK, 'y')
      );
      expect(reverted.exitCode).toBe(0);
      expect(reverted.plainOutput).toContain('Reverted:');
      expect(writes()).toEqual(['alpha', 'alpha']);
    },
    TIMEOUT
  );

  test(
    'nothing is written before the last question: a yes and then Ctrl+C writes nothing',
    async () => {
      await tenant();
      const result = await run(
        'mitigate',
        ['-a'],
        [
          ...answer(`${APPLY}[^?]*realm /alpha`, 'y'),
          ...answer(`${APPLY}[^?]*realm /bravo`, 'ctrl_c'),
        ]
      );
      expect(result.exitCode).toBe(130);
      expect(writes()).toEqual([]);
      expect(journals()).toEqual([]);
    },
    TIMEOUT
  );

  /** Mitigates both realms without a terminal: the journal holds an entry of each, that of alpha first. */
  async function twoEntries(options = {}) {
    await tenant(options);
    const applied = await run('mitigate', ['-a', '-y'], []);
    expect(applied.exitCode).toBe(0);
    const file = path.join(home, '.frodo/security-scan', journals()[0]);
    const [first, second] = ['/alpha', '/bravo'].map(
      (realm) =>
        JSON.parse(fs.readFileSync(file, 'utf8')).journal.entries.find(
          (entry) => entry.realm === realm
        ).findingId
    );
    return {
      file,
      ids: ['-i', first, '-i', second],
      first,
      second,
    };
  }

  test(
    'a revert writes nothing before the last question either',
    async () => {
      const { file, ids, first, second } = await twoEntries();
      const before = fs.readFileSync(file, 'utf8');
      const result = await run('revert', ids, [
        ...answer(`${PUT_BACK} ${first}`, 'y'),
        ...answer(`${PUT_BACK} ${second}`, 'ctrl_c'),
      ]);
      expect(result.exitCode).toBe(130);
      // the two writes of the mitigation and no other
      expect(writes()).toEqual(['alpha', 'bravo']);
      expect(fs.readFileSync(file, 'utf8')).toBe(before);
    },
    TIMEOUT
  );

  test(
    'a revert without a realm asks about the entries of every realm, and writes nothing before the last question',
    async () => {
      await tenant();
      expect((await run('mitigate', ['-a', '-y'], [])).exitCode).toBe(0);
      const file = path.join(home, '.frodo/security-scan', journals()[0]);
      const before = fs.readFileSync(file, 'utf8');
      const { entries } = JSON.parse(before).journal;
      const ids = entries.flatMap((entry) => ['-i', entry.findingId]);

      const stopped = await run('revert', ids, [
        ...answer(`${PUT_BACK}[^?]*realm /alpha`, 'y'),
        ...answer(`${PUT_BACK}[^?]*realm /bravo`, 'ctrl_c'),
      ]);
      expect(stopped.exitCode).toBe(130);
      expect(writes()).toEqual(['alpha', 'bravo']);
      expect(fs.readFileSync(file, 'utf8')).toBe(before);

      const second = await run('revert', ids, [
        ...answer(`${PUT_BACK}[^?]*realm /alpha`, 'n'),
        ...answer(`${PUT_BACK}[^?]*realm /bravo`, 'y'),
      ]);
      expect(second.exitCode).toBe(1);
      expect(writes()).toEqual(['alpha', 'bravo', 'bravo']);
    },
    TIMEOUT
  );

  test(
    'a revert asks nothing when the plan of a later entry cannot be read',
    async () => {
      // the mitigation with -a reads the settings of a realm six times (the scan twice: for the cookie check and for
      // the default journey), then each entry once
      const { ids } = await twoEntries({
        failRequests: [
          {
            method: 'GET',
            path: '/realms/bravo/realm-config/authentication',
            nth: 7,
          },
        ],
      });
      const result = await run('revert', ids, []);
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain(
        'Nothing was asked and nothing was changed'
      );
      expect(result.plainOutput).not.toContain(PUT_BACK);
      expect(writes()).toEqual(['alpha', 'bravo']);
    },
    TIMEOUT
  );

  // the reads of alpha: the scan (twice, for the cookie check and for the default journey), then the plan, then the plan
  // that the library makes to say whether it would write
  test.each([
    ['the plan', 3],
    ['the question to the library whether it would write', 4],
  ])(
    'a finding for which the read of %s fails is not asked about, and neither is any other',
    async (_what, nth) => {
      await tenant({
        failRequests: [
          {
            method: 'GET',
            path: '/realms/alpha/realm-config/authentication',
            nth,
          },
        ],
      });
      const result = await run('mitigate', ['-a'], []);
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain(
        'Nothing was asked and nothing was changed'
      );
      expect(result.plainOutput).not.toContain(APPLY);
      expect(writes()).toEqual([]);
      expect(journals()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a list that could not be completed is not asked about, and nothing is written',
    async () => {
      await tenant({
        failRequests: [
          {
            method: 'GET',
            path: '/realms/bravo/realm-config/authentication',
          },
        ],
      });
      const result = await run('mitigate', ['-a', '--allow-failures'], []);
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain(
        'Nothing was asked and nothing was changed'
      );
      expect(result.plainOutput).not.toContain(APPLY);
      expect(writes()).toEqual([]);
      expect(journals()).toEqual([]);
    },
    TIMEOUT
  );

  /** A tenant with the journey of a finding that has three levels, and the id of that finding. */
  async function journeyFinding() {
    await tenant({
      realms: ['alpha'],
      journeyStore: { alpha: EVALUATED },
    });
    const listed = await run('mitigate', ['-a', '-d'], []);
    const [, id] = listed.plainOutput.match(
      /Left as it is: (SEC-\S+) \(journey\.session-not-gated\)/
    );
    return id;
  }

  const press = (name) => [{ type: 'key', name }, settle];

  test(
    'a finding with several levels is asked about with no level preselected: Enter chooses nothing, Escape takes none',
    async () => {
      const id = await journeyFinding();
      const result = await run(
        'mitigate',
        ['-i', id],
        [waitFor(PICK), settle, ...press('enter'), ...press('escape')]
      );
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain(`Not approved: ${id}`);
      expect(result.plainOutput).not.toContain(APPLY);
      expect(result.plainOutput).not.toContain('What names the journey');
      expect(writes()).toEqual([]);
      expect(journals()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a manual level that is picked shows its steps, and nothing is written',
    async () => {
      const id = await journeyFinding();
      const result = await run(
        'mitigate',
        ['-i', id],
        [
          waitFor(PICK),
          settle,
          ...press('down'),
          ...press('down'),
          ...press('enter'),
        ]
      );
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain('By hand: level 2');
      expect(result.plainOutput).toContain('noSession: false -> true');
      expect(result.plainOutput).toContain(
        'frodo cannot make the change of level 2'
      );
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'the level that is picked is the one that is planned',
    async () => {
      const id = await journeyFinding();
      const result = await run(
        'mitigate',
        ['-i', id],
        [waitFor(PICK), settle, ...press('down'), ...press('enter')]
      );
      // this fake does not answer what names a journey, so the plan of level 1 is refused with that
      expect(result.plainOutput).toContain(
        `${id}: What names the journey could not be read`
      );
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a finding with one level is asked about without a picker',
    async () => {
      await tenant({ realms: ['alpha'] });
      const listed = await run('mitigate', ['-a', '-y'], []);
      expect(listed.exitCode).toBe(0);
      const file = path.join(home, '.frodo/security-scan', journals()[0]);
      const [entry] = JSON.parse(fs.readFileSync(file, 'utf8')).journal.entries;
      await run('revert', ['-i', entry.findingId, '-y'], []);
      const result = await run(
        'mitigate',
        ['-i', entry.findingId],
        answer(APPLY, 'n')
      );
      expect(result.plainOutput).not.toContain(PICK);
      expect(result.plainOutput).toContain(APPLY);
    },
    TIMEOUT
  );

  test(
    'a connection that is picked from the list is printed by its alias, and a typed one as it was typed',
    async () => {
      await tenant({ realms: ['alpha'] });
      const host = `http://127.0.0.1:${fakeAm.port}/am`;
      fs.writeFileSync(
        path.join(home, 'Connections.json'),
        JSON.stringify({
          [host]: { tenant: host, alias: 'matrix', deploymentType: 'cloud' },
          'https://openam-zion.example.com/am': {
            tenant: 'https://openam-zion.example.com/am',
            alias: 'zion',
            deploymentType: 'cloud',
          },
        })
      );
      const result = runShellScenario({
        homeDir: home,
        cwd: home,
        allowPrompting: true,
        env: {
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_CREDENTIAL: '',
          FRODO_NO_PROMPT: '',
          FRODO_NO_UPDATE_CHECK: '1',
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          NO_COLOR: '__FRODO_PTY_MITIGATE__',
        },
        args: ['security', 'mitigate', '-a'],
        actions: [
          waitFor('Choose a connection profile'),
          settle,
          { type: 'send', text: 'matrix' },
          settle,
          { type: 'key', name: 'enter' },
          ...answerReady(),
          ...answer(APPLY, 'y'),
          ...finish,
        ],
      });
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual(['alpha']);
      expect(result.plainOutput).toMatch(
        /To undo: frodo security revert -i SEC-ATH-[0-9A-F]{8} matrix\r?\n/
      );
      expect(result.plainOutput).toMatch(
        /To see all changes: frodo security journal list -l -f \.frodo\/security-scan\/matrix\.journal\.json\r?\n/
      );
    },
    TIMEOUT
  );

  test(
    'security journal list asks nothing and sends nothing on a terminal, with a connection or without one',
    async () => {
      await tenant();
      const list = (...args) =>
        runShellScenario({
          homeDir: home,
          cwd: home,
          allowPrompting: true,
          env: {
            FRODO_HOST: '',
            FRODO_REALM: '',
            FRODO_NO_PROMPT: '',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
            NO_COLOR: '__FRODO_PTY_MITIGATE__',
          },
          args: ['security', 'journal', 'list', ...args],
          actions: finish,
        });
      const named = list(`http://127.0.0.1:${fakeAm.port}/am`);
      expect(named.exitCode).toBe(0);
      expect(named.plainOutput).toContain('no change is recorded there');
      const unnamed = list();
      expect(unnamed.exitCode).toBe(1);
      expect(unnamed.plainOutput).toContain('or the journal file with -f');
      expect(unnamed.plainOutput).not.toContain('Choose a connection profile');
      expect(
        fs.existsSync(recordPath) ? readRequests(recordPath) : []
      ).toEqual([]);
    },
    TIMEOUT
  );
});
