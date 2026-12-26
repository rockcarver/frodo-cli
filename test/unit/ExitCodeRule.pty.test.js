import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The exit code rule of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0074-every-command-follows-one-set-of-command-line-conventions.md
 * for what a person does at a terminal, against the fake tenant: a no, a cancel
 * or an Escape that leaves the command not run is 1, Ctrl+C at a prompt is 130,
 * and quitting a live view or stopping a tail is its normal end, 0. The cancel
 * at the Ready step is in ReadyStep.pty.test.js, the Escapes of the pickers in
 * exit-all.pty.test.js, the keys of a yes/no question in
 * ConfirmPrompt.pty.test.js. The commands run `dist/`: build with `npx tsdown`
 * first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const LAUNCHER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../dist/launch.cjs'
);
const TIMEOUT = 120000;
const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: '',
  FRODO_PASSWORD: '',
  FRODO_SA_ID: '',
  FRODO_SA_JWK: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  NO_COLOR: '1',
};
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const settle = { type: 'sleep', ms: 500 };
const key = (name) => ({ type: 'key', name });
const type = (text) => ({ type: 'send', text });
const finish = [{ type: 'wait_exit', timeoutMs: 30000 }];
/** Two Escapes inside the 400 ms window: leave everything. */
const twoEscapes = [key('escape'), { type: 'sleep', ms: 100 }, key('escape')];

const event = (source, transactionId) => ({
  source,
  timestamp: '2026-12-01T00:00:00Z',
  payload: { level: 'ERROR', transactionId, message: 'zzz-event' },
});

suite('the exit code rule at a terminal, against a fake tenant', () => {
  let home;
  let fakeAm;
  let jwk;
  let profiles;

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
    profiles = path.join(home, 'Connections.json');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  async function startTenant(options = {}) {
    fakeAm = await startFakeAm({
      recordPath: path.join(home, 'requests.jsonl'),
      journey: 'service-account',
      ...options,
    });
    // the log commands look for the connection profile of the host first
    fs.writeFileSync(profiles, JSON.stringify({ [host()]: {} }), {
      mode: 0o600,
    });
  }
  const host = () => `http://127.0.0.1:${fakeAm.port}/am`;
  const login = () => ({ FRODO_SA_ID: 'test-account', FRODO_SA_JWK: jwk });
  /** The operands of a log command: the host, the log API key and its secret. */
  const logOperands = () => [
    host(),
    'dummy-log-api-key',
    'dummy-log-api-secret',
  ];
  const cloud = ['--type', 'cloud'];

  /** Runs `frodo <args>` on a terminal with these actions; the launcher itself, so that a signal reaches the program. */
  const run = (args, actions, env = {}) =>
    runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: profiles,
        FRODO_NO_UPDATE_CHECK: '1',
        ...env,
      },
      binary: process.execPath,
      args: [LAUNCHER, ...args],
      actions,
    });

  const expectExit = (result, code) => {
    expect({ code: result.exitCode, signal: result.exitSignal }).toEqual({
      code,
      signal: null,
    });
  };

  describe('the picker of a command group', () => {
    test.each([
      ['two Escapes leave the session: not done, 1', twoEscapes, 1],
      ['Ctrl+C is an interrupt, 130', [key('ctrl_c')], 130],
    ])(
      '%s',
      (_name, keys, code) => {
        fs.writeFileSync(profiles, '{}');
        const result = run(
          ['journey'],
          [waitFor('Choose a sub-command'), settle, ...keys, ...finish]
        );
        expectExit(result, code);
      },
      TIMEOUT
    );
  });

  test(
    'Escape at the root picker is not done, 1',
    () => {
      fs.writeFileSync(profiles, '{}');
      const result = run(
        [],
        [waitFor('Choose a sub-command'), settle, key('escape'), ...finish]
      );
      expectExit(result, 1);
    },
    TIMEOUT
  );

  describe('a required value that is typed (the host)', () => {
    test(
      'Ctrl+C is an interrupt, 130, and no usage error follows',
      () => {
        fs.writeFileSync(profiles, '{}');
        const result = run(
          ['journey', 'list'],
          [waitFor('AM base URL'), settle, key('ctrl_c'), ...finish]
        );
        expect(result.plainOutput).toContain('force closed');
        expectExit(result, 130);
      },
      TIMEOUT
    );
  });

  test(
    'Ctrl+C on the connection page is an interrupt, 130',
    () => {
      fs.writeFileSync(profiles, '{}');
      const result = run(
        [
          'journey',
          'list',
          'https://tenant.example.com/am',
          'alpha',
          'someone',
        ],
        [waitFor('Connection:'), settle, key('ctrl_c'), ...finish]
      );
      expectExit(result, 130);
    },
    TIMEOUT
  );

  describe('a required pick', () => {
    test.each([
      ['two Escapes are not done, 1', twoEscapes, 1],
      ['Ctrl+C is an interrupt, 130', [key('ctrl_c')], 130],
    ])(
      '%s, and nothing is deleted',
      async (_name, keys, code) => {
        await startTenant({
          scriptStore: [
            { name: 'zion-a', _id: 'aaaaaaaa-0000-0000-0000-000000000001' },
            { name: 'zion-b', _id: 'bbbbbbbb-0000-0000-0000-000000000002' },
          ],
        });
        const result = run(
          ['script', 'describe', host(), 'alpha', ...cloud],
          [waitFor('zion-a|script'), settle, settle, ...keys, ...finish],
          login()
        );
        expectExit(result, code);
      },
      TIMEOUT
    );
  });

  test(
    'an object that was picked counts as named: a refused delete is not done, 1, also with --allow-failures',
    async () => {
      await startTenant({
        idmEntities: { 'emailTemplate/zion': { _id: 'emailTemplate/zion' } },
        failRequests: [{ method: 'DELETE', path: 'emailTemplate/zion' }],
      });
      const result = run(
        [
          'email',
          'template',
          'delete',
          host(),
          'alpha',
          '--allow-failures',
          ...cloud,
        ],
        [
          // the one-of choice: -i, the second row; the only template is then picked
          waitFor('Choose what to delete'),
          settle,
          key('down'),
          settle,
          key('enter'),
          waitFor('Ready to run\\?'),
          settle,
          key('enter'),
          ...finish,
        ],
        login()
      );
      expect(result.plainOutput).toContain('fake tenant operation failed');
      expectExit(result, 1);
    },
    TIMEOUT
  );

  describe('frodo settings theme', () => {
    test(
      'Escape at the picker leaves nothing changed: not done, 1',
      () => {
        const result = run(
          ['settings', 'theme'],
          [waitFor('Choose a background'), settle, key('escape'), ...finish]
        );
        expectExit(result, 1);
      },
      TIMEOUT
    );
  });

  describe('a no at a question', () => {
    test(
      'esv apply: not done, 1, and nothing is restarted',
      async () => {
        await startTenant({
          secrets: [],
          variableStore: [
            {
              _id: 'esv-zzz',
              valueBase64: 'enp6',
              expressionType: 'string',
              loaded: false,
              lastChangeDate: '2026-12-01T00:00:00Z',
              lastChangedBy: 'someone',
            },
          ],
          acceptWrites: true,
        });
        const result = run(
          ['esv', 'apply', host(), ...cloud],
          [waitFor('Apply updates\\?'), settle, key('enter'), ...finish],
          login()
        );
        expectExit(result, 1);
        expect(
          fs.readFileSync(path.join(home, 'requests.jsonl'), 'utf8')
        ).not.toContain('_action=restart');
      },
      TIMEOUT
    );

    test(
      'esv secret version prune: not done, 1, and nothing is deleted',
      async () => {
        await startTenant({
          esvSecrets: [
            {
              _id: 'esv-zzz',
              activeVersion: '2',
              loadedVersion: '2',
              loaded: true,
              versions: [
                { version: '2', status: 'ENABLED', loaded: true },
                { version: '1', status: 'ENABLED' },
              ],
            },
          ],
        });
        const result = run(
          ['esv', 'secret', 'version', 'prune', '-a', host(), ...cloud],
          [waitFor('Continue\\?'), settle, key('enter'), ...finish],
          login()
        );
        expect(result.plainOutput).toContain(
          'Delete 1 version of 1 secret? This cannot be undone. Continue?'
        );
        expectExit(result, 1);
        expect(
          fs.readFileSync(path.join(home, 'requests.jsonl'), 'utf8')
        ).not.toContain('DELETE');
      },
      TIMEOUT
    );
  });

  describe('a live view', () => {
    test.each([
      ['oauth', 'Debugging oauth', 'Escape', [key('escape')]],
      ['oauth', 'Debugging oauth', 'two Escapes', twoEscapes],
      ['oauth', 'Debugging oauth', 'Ctrl+C', [key('ctrl_c')]],
      ['journey', 'Debugging journeys', 'two Escapes', twoEscapes],
      ['journey', 'Debugging journeys', 'Ctrl+C', [key('ctrl_c')]],
    ])(
      'frodo debug %s (%s): quitting with %s is its normal end, 0',
      async (view, title, _name, keys) => {
        // `debug journey` logs in to AM with the operands as well
        await startTenant({
          journey: view === 'journey' ? 'password' : 'service-account',
          // makes the fake answer the calls of a cloud login as a user
          logApiKeys: [{ api_key_id: 'dummy-log-api-key', name: 'zion tail' }],
          logEvents: [event('am-everything', 'zzz-tx')],
        });
        const result = run(
          ['debug', view, ...logOperands(), ...cloud],
          [waitFor(title), settle, ...keys, ...finish]
        );
        expectExit(result, 0);
      },
      TIMEOUT
    );

    test(
      'frodo log tail: Ctrl+C stops it, which is its normal end, 0',
      async () => {
        await startTenant({ logEvents: [event('am-core', 'zzz-tail-event')] });
        const result = run(
          ['log', 'tail', '-c', 'am-core', ...logOperands(), ...cloud],
          [waitFor('zzz-tail-event'), settle, key('ctrl_c'), ...finish]
        );
        expectExit(result, 0);
      },
      TIMEOUT
    );
  });
});
