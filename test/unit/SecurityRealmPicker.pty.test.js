import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { atConnectedPage } from '../utils/ConnectionPage.js';
import { answerReady } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The realm picker of `frodo security scan` and `frodo security describe`, on a real terminal.
 *
 * Without a realm these commands cover every realm, so their picker has an `All realms` row first, that row
 * is the default, and a realm that is picked really narrows the run: the picker runs inside getTokens(),
 * after the action has bound its `realm` parameter, so the command reads the pick back with realmOfRun. A
 * command that does not read the pick back runs in the realm of the deployment whatever the user chose, and
 * one that reads the shared "no realm" marker as a realm name finds no realm.
 *
 * Logins and the realm list go to a fake AM with the realms alpha and bravo; it serves no configuration, so a
 * scan ends with unreadable sources, which does not matter here. What a run asked for is read from the request
 * log of the fake AM: the realm of each request for the configuration of a realm.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: '',
  FRODO_PASSWORD: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  FRODO_SA_ID: 'test-account',
  FRODO_SA_JWK: serviceAccountJwk,
  NO_COLOR: '__FRODO_PTY_DELETE__',
};

/** What a scan reads of a realm. */
const REALM_CONFIG = /\/realms\/root\/realms\/[^/]+\/realm-config\//;
const ALPHA_CONFIG = /\/realms\/root\/realms\/alpha\/realm-config\//;
const BRAVO_CONFIG = /\/realms\/root\/realms\/bravo\/realm-config\//;

/** The realm in the path of a realm-scoped request. */
const realmOf = (url) => url.match(/\/realms\/root\/realms\/([^/]+)\//)?.[1];

/** The picker as last drawn: a capture holds every frame since the last clear. */
const lastFrame = (plain) => plain.split('┌ Navigate').pop();
const footer = (frame) => frame.split('└').pop();

suite('the realm picker of the security commands, on a real terminal', () => {
  let home;
  let recordPath;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: 'service-account',
      realms: ['alpha', 'bravo'],
      recordPath,
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  const host = () => `http://127.0.0.1:${fakeAm.port}/am`;

  const requests = () =>
    fs.existsSync(recordPath)
      ? fs
          .readFileSync(recordPath, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];

  /** The realms (sorted, once each) that the run read the configuration of. */
  const realmsRead = () =>
    [
      ...new Set(
        requests()
          .filter((request) => REALM_CONFIG.test(request.url))
          .map((request) => realmOf(request.url))
      ),
    ].sort();

  /**
   * `frodo security <command> --type cloud` with no host: the host is asked for, the pass logs in, and the
   * connection page opens with the realm row (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0046-the-realm-is-a-row-of-the-connection-page.md), which is answered, and then the Ready step with Run.
   * `choose` are the keys in the box of the realms that Enter opens on the row; `waitFor` is the request that
   * proves the run got as far as it should; `settleMs` lets any request that must NOT happen show up before
   * the log is read.
   */
  function pick({ command, choose, waitFor, settleMs = 2500, highlight }) {
    return runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
      },
      args: [...command, '--type', 'cloud'],
      actions: [
        { type: 'wait_plain', regex: 'AM base URL:', timeoutMs: 60000 },
        { type: 'send_line', text: host() },
        ...atConnectedPage('page'),
        // the cursor is on Done: up to the realm row, Enter opens the realms
        { type: 'key', name: 'up' },
        { type: 'key', name: 'enter' },
        { type: 'wait_plain', regex: 'Choose a realm', timeoutMs: 60000 },
        { type: 'sleep', ms: 500 },
        ...(highlight ?? []),
        { type: 'sleep', ms: 400 },
        { type: 'capture', label: 'picker' },
        { type: 'clear_output' },
        ...choose,
        // (the first Escape waits for a second one before it closes the box)
        { type: 'sleep', ms: 900 },
        { type: 'key', name: 'down' },
        { type: 'sleep', ms: 300 },
        { type: 'key', name: 'enter' },
        ...answerReady(),
        {
          type: 'wait_request',
          path: recordPath,
          regex: waitFor.source,
          timeoutMs: 100000,
        },
        { type: 'sleep', ms: settleMs },
        { type: 'capture', label: 'after' },
      ],
    });
  }

  const ENTER = { type: 'key', name: 'enter' };
  const DOWN = { type: 'key', name: 'down' };

  /** The command as the run printed it last, from `frodo <name>` to the end of the line. */
  const commandAsRun = (plain, name) => {
    const line = plain
      .split('\n')
      .filter((l) => l.includes(`frodo ${name}`))
      .at(-1);
    return line?.slice(line.indexOf(`frodo ${name}`));
  };

  describe('security scan', () => {
    const command = ['security', 'scan'];

    test('the picker offers All realms first, as the default, and the footer has no realm token', () => {
      const run = pick({ command, choose: [ENTER], waitFor: BRAVO_CONFIG });
      const frame = lastFrame(run.captures.picker.plain);
      expect(run.captures.picker.plain).toContain(
        'Choose a realm (All realms is the default):'
      );
      const rows = [
        ...frame.matchAll(
          /^│ ([› ]) (All realms|alpha|bravo)(?: \([^)]*\))?\s*│$/gm
        ),
      ];
      expect(rows.map((row) => row[2])).toEqual([
        'All realms',
        'alpha',
        'bravo',
      ]);
      expect(rows[0][1]).toBe('›');
      expect(footer(frame)).toContain('frodo security scan');
      expect(footer(frame)).not.toMatch(/\s(alpha|bravo)(\s|$)/);
    });

    test('Enter on the default row scans every realm, and the command line shows no realm', () => {
      const run = pick({ command, choose: [ENTER], waitFor: BRAVO_CONFIG });
      expect(realmsRead()).toEqual(['alpha', 'bravo']);
      const line = commandAsRun(run.captures.after.plain, 'security scan');
      expect(line).toBeDefined();
      expect(line).not.toMatch(/\s(alpha|bravo)(\s|$)/);
      expect(run.plainOutput).not.toContain('Realm "__default__realm__"');
    });

    test('alpha narrows the run to alpha, and the command line says so', () => {
      const run = pick({
        command,
        choose: [DOWN, ENTER],
        waitFor: ALPHA_CONFIG,
      });
      expect(realmsRead()).toEqual(['alpha']);
      expect(commandAsRun(run.captures.after.plain, 'security scan')).toMatch(
        /\salpha(\s|$)/
      );
    });

    test('bravo narrows the run to bravo', () => {
      pick({ command, choose: [DOWN, DOWN, ENTER], waitFor: BRAVO_CONFIG });
      expect(realmsRead()).toEqual(['bravo']);
    });

    test('a realm typed on the command line is used and no picker opens', () => {
      const run = runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: {
          ...noCredentials,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        },
        args: [...command, host(), 'alpha', '--type', 'cloud'],
        actions: [
          {
            type: 'wait_request',
            path: recordPath,
            regex: ALPHA_CONFIG.source,
            timeoutMs: 60000,
          },
          { type: 'sleep', ms: 2500 },
        ],
      });
      expect(run.plainOutput).not.toContain('Choose a realm');
      expect(realmsRead()).toEqual(['alpha']);
    });
  });

  describe('security describe', () => {
    // a journey id: the search lists the journeys of each realm it looks in, which shows which realms those are
    const command = ['security', 'describe', '-i', 'SEC-JRN-00000000'];

    test('Enter on the default row looks for the finding in every realm', () => {
      pick({ command, choose: [ENTER], waitFor: BRAVO_CONFIG });
      expect(realmsRead()).toEqual(['alpha', 'bravo']);
    });

    test('bravo looks in bravo only', () => {
      pick({ command, choose: [DOWN, DOWN, ENTER], waitFor: BRAVO_CONFIG });
      expect(realmsRead()).toEqual(['bravo']);
    });
  });
});
