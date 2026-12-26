import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { READY_QUESTION } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * A saved option that changes what a run does to a tenant or to its connection is not applied on a terminal
 * (https://github.com/rockcarver/frodo-cli/issues/1673), and an ordinary option next to it still is. A store
 * file that already holds one (an older version saved it, or a person typed it) is read by the resolution pass of
 * a real terminal, which gives every option it applies the source `cli`, so the command preview at the foot of
 * the editor and of the Ready step is the command as it will run. The scenario opens the editor with `--prompt`,
 * commits nothing, waits for the Ready step and cancels there: nothing runs. The preview of the Ready step is
 * the proof: it holds the ordinary option that the store applied and none of the ones that it must not. The
 * store and the rule for every command of the tree are DefaultsStore.test.ts and
 * ConfirmationBypassDefaults.test.js. The commands run `dist/`: build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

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
  NO_COLOR: '__FRODO_PTY_DELETE__',
};
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
/** Opens the editor, commits nothing, and cancels at the Ready step. */
const openEditorAndCancelAtReady = [
  waitFor('Optional options for'),
  { type: 'sleep', ms: 500 },
  { type: 'key', name: 'enter' },
  waitFor(READY_QUESTION),
  { type: 'sleep', ms: 500 },
  { type: 'key', name: 'escape' },
  { type: 'wait_exit', timeoutMs: 30000 },
  { type: 'sleep', ms: 300 },
];

/**
 * One row for each attribute of the rule: a real command that declares it, what to give it, the store entry (the
 * attribute and an ordinary option next to it) and what the preview holds of the ordinary one.
 */
const ROWS = [
  {
    attributes: ['insecure', 'allowFailures', 'deep'],
    words: ['journey', 'delete'],
    args: ['-i', 'Login'],
    ordinary: { dryRun: true },
    preview: ' -d',
  },
  {
    attributes: ['clean', 'allowFailures'],
    words: ['config', 'pull', 'journeys'],
    args: [],
    ordinary: { deps: false },
    preview: ' --no-deps',
  },
  {
    attributes: ['allowUnauthenticated'],
    words: ['mcp', 'server', 'start'],
    args: [],
    ordinary: { dryRun: true },
    preview: ' --dry-run',
  },
  {
    attributes: ['allowInsecure'],
    words: ['conn', 'set'],
    args: [],
    // a saved `--no-validate` skips a check before a write: it is not applied either
    stale: { validate: false },
    ordinary: { authenticationService: 'Login' },
    preview: ' --authentication-service Login',
  },
  {
    attributes: ['llt'],
    words: ['admin', 'create-oauth2-client-with-admin-privileges'],
    args: [],
    ordinary: { lltScope: 'read' },
    preview: ' --llt-scope read',
  },
];
/** The words of every option of the rule as they are written on a command line. */
const SPELLINGS = [
  '-k',
  '--insecure',
  '--allow-insecure',
  '--allow-failures',
  '--allow-unauthenticated',
  '--llt',
  '--clean',
  '--deep',
  '--no-validate',
];

suite('a saved option with a tenant effect on a terminal', () => {
  let home;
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
  });

  afterEach(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
  });

  const defaultsFile = () => path.join(home, '.frodo', 'Defaults.json');
  /** What an older version saved, or a person typed into the file. */
  const poison = (entries) => {
    fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
    fs.writeFileSync(defaultsFile(), JSON.stringify(entries));
  };

  /** Every preview of the command that a frame drew (the footer of the editor and of the Ready step). */
  const previews = (plain, words) =>
    [...plain.matchAll(new RegExp(`frodo ${words.join(' ')} [^\\n┌✔]*`, 'g'))]
      .map((match) => match[0])
      // a footer that wrapped ends at the line break: the words that follow it on the next line are not options
      .filter((line) => line.includes('--type'));

  const run = async (row, entries) => {
    fakeAm = await startFakeAm({ journey: 'service-account' });
    poison({ [`frodo ${row.words.join(' ')}`]: entries });
    return runShellScenario({
      homeDir: home,
      allowPrompting: true,
      cwd: home,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
      },
      args: [
        ...row.words,
        ...row.args,
        '--prompt',
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        '--type',
        'cloud',
      ],
      // wide, so that no footer is cut at the edge of the frame
      size: { cols: 220, rows: 40 },
      actions: openEditorAndCancelAtReady,
    });
  };

  test.each(ROWS.map((row) => [row.words.join(' '), row]))(
    '%s: the preview holds the ordinary default of the file, and none of the options with a tenant effect',
    async (_name, row) => {
      const entries = {
        ...Object.fromEntries(row.attributes.map((name) => [name, true])),
        ...row.stale,
        ...row.ordinary,
      };
      const result = await run(row, entries);
      const lines = previews(result.plainOutput, row.words);
      // the store was read and applied: the ordinary option is in the preview of every frame that drew one
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) {
        expect(line).toContain(row.preview);
        for (const spelling of SPELLINGS) {
          expect(` ${line} `).not.toContain(` ${spelling} `);
        }
      }
      // and the file is as it was: nothing the run did changed it
      expect(JSON.parse(fs.readFileSync(defaultsFile(), 'utf8'))).toEqual({
        [`frodo ${row.words.join(' ')}`]: entries,
      });
    },
    TIMEOUT
  );
});
