/**
 * A host may be typed with user information
 * (`https://user:password@host/am`), and every message that names the host
 * would then print the password. The command line refuses such a host wherever
 * it is given, and prints a host that an earlier version saved without it. The
 * real CLI runs against a fake AM with no terminal; nothing here touches a
 * real tenant, a saved connection profile or the real home.
 */
import cp from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { frodo, state } from '@rockcarver/frodo-lib';
import {
  hasUserInfo,
  removeUserInfo,
} from '../../src/utils/connection/HostUserInfo.ts';
import { sameHost } from '../../src/utils/connection/SavedProfiles.ts';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');

// made up: neither is a credential
const USER = 'hostuser';
const SECRET = 'made-up-host-password';

describe('a host with user information', () => {
  test.each([
    ['https://u:pw@host.example.com/am', 'https://host.example.com/am'],
    ['HTTPS://u:pw@host.example.com', 'HTTPS://host.example.com'],
    ['https://u:p@ss@host.example.com/am', 'https://host.example.com/am'],
    ['https://token@host.example.com/am', 'https://host.example.com/am'],
    ['https:/u:pw@host.example.com', 'https:/host.example.com'],
    ['https:\\\\u:pw@host.example.com', 'https:\\\\host.example.com'],
    ['//u:pw@host.example.com', '//host.example.com'],
    ['u:pw@host.example.com/am', 'host.example.com/am'],
    ['ht\ttps://u:pw@host.example.com', 'ht\ttps://host.example.com'],
    ['token@host.example.com', 'host.example.com'],
  ])('%j holds it', (host, without) => {
    expect(hasUserInfo(host)).toBe(true);
    expect(removeUserInfo(host)).toBe(without);
  });

  test.each([
    'https://host.example.com/am',
    'https://host.example.com/am?login=a@b',
    'https://host.example.com/a@b',
    'https://[::1]:8443/am',
    'zion',
    '',
  ])('%j holds none and is kept', (host) => {
    expect(hasUserInfo(host)).toBe(false);
    expect(removeUserInfo(host)).toBe(host);
  });

  // the library writes the host of an export without its user information, with the function that this one copies
  test.each([
    'https://u:pw@host.example.com/am',
    'HTTPS://u:p@ss@host.example.com',
    'https:/token@host.example.com',
    'https:\\\\u:pw@host.example.com',
    '//token@host.example.com',
    'u:pw@host.example.com',
    'token@host.example.com',
    'admin@prod',
    'ht\ttps://u:pw@host.example.com',
    ' https://u:pw@host.example.com',
    'https://host.example.com/am?a=b@c',
    'https://@host.example.com',
    'zion',
  ])('%j is read as the library reads it', (host) => {
    state.setHost(host);
    expect(removeUserInfo(host)).toBe(frodo.utils.getMetadata().origin);
  });

  test('two hosts are the same whatever the user information, the case and a slash at the end', () => {
    expect(
      sameHost('HTTP://u:pw@LocalHost:8080/am/', 'http://localhost:8080/am')
    ).toBe(true);
    expect(sameHost('http://localhost/am', 'http://localhost/other')).toBe(
      false
    );
  });
});

describe('the command line and a host with user information', () => {
  let home;
  let fakeAm;
  let recordPath;
  let typed;
  let plain;

  beforeAll(async () => {
    ensureFrodoArtifact();
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({ journey: 'password', recordPath });
    plain = `http://127.0.0.1:${fakeAm.port}/am`;
    typed = `http://${USER}:${SECRET}@127.0.0.1:${fakeAm.port}/am`;
  });

  afterAll(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
  });

  /** Runs the built CLI from the test home, with no terminal. */
  function run(args, env = {}) {
    const result = cp.spawnSync(process.execPath, [launch, ...args], {
      cwd: home,
      input: '',
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: home,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_NO_CACHE: 'true',
        FRODO_NO_PROMPT: '1',
        NO_COLOR: '1',
        FRODO_HOST: '',
        FRODO_IDM_HOST: '',
        FRODO_REALM: '',
        FRODO_USERNAME: '',
        FRODO_PASSWORD: '',
        FRODO_SA_ID: '',
        FRODO_SA_JWK: '',
        FRODO_CREDENTIAL: '',
        ...env,
      },
    });
    return { ...result, output: result.stdout + result.stderr };
  }

  /** The refusal: exit code 1, no request, and no part of the secret anywhere. */
  function expectRefused(result, where) {
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      `error: the host in ${where} holds user information`
    );
    expect(result.output).not.toContain(SECRET);
    expect(result.output).not.toContain(USER);
    expect(readRequests(recordPath)).toEqual([]);
  }

  test.each([
    ['login', ['login']],
    ['a command that reads', ['journey', 'list']],
    ['conn save', ['conn', 'save']],
    ['session describe', ['session', 'describe']],
    ['session delete', ['session', 'delete']],
    ['mcp server start', ['mcp', 'server', 'start']],
  ])('%s refuses it as the host argument', (_what, command) => {
    expectRefused(
      run([...command, '--verbose', '--debug', typed]),
      "argument 'host'"
    );
  });

  test('conn, which has no options of its own, refuses it too', () => {
    expectRefused(run(['conn', typed]), "argument 'host'");
  });

  test('FRODO_HOST with it is refused', () => {
    expectRefused(
      run(['journey', 'list', '--debug'], { FRODO_HOST: typed }),
      'FRODO_HOST'
    );
  });

  test('--idm-host and FRODO_IDM_HOST with it are refused', () => {
    expectRefused(
      run(['journey', 'list', '--idm-host', typed, plain]),
      "option '--idm-host <idm-host>'"
    );
    expectRefused(
      run(['journey', 'list', plain], { FRODO_IDM_HOST: typed }),
      'FRODO_IDM_HOST'
    );
  });

  test('a host option of the configuration export is refused', () => {
    expectRefused(
      run(['config', 'export', '-a', '--target', typed, plain]),
      "option '--target <host url>'"
    );
  });

  test('a token without a scheme in front of the host is refused too', () => {
    expectRefused(
      run(['journey', 'list', `${SECRET}@openam-zion.example.com`]),
      "argument 'host'"
    );
  });

  test('the alias of a saved profile with an at sign in it is a name and is not refused', () => {
    fs.writeFileSync(
      path.join(home, 'Connections.json'),
      JSON.stringify({ [plain]: { alias: 'admin@zion' } })
    );
    const described = run(['conn', 'describe', 'admin@zion']);
    const unknown = run(['journey', 'list', 'admin@matrix']);

    expect(described.status).toBe(0);
    expect(described.output).toContain(plain);
    // a text with an at sign that is no alias reads as user information
    expect(unknown.status).toBe(1);
    expect(unknown.output).toContain("the host in argument 'host' holds");
  });

  test('a host with no user information logs in and is printed as before', () => {
    const result = run([
      'login',
      '--type',
      'classic',
      plain,
      'someone',
      'made-up-login-password',
    ]);
    expect(result.status).toBe(0);
    expect(result.output).toContain(`Logged in to ${plain} [`);
  });

  test('a profile that an earlier version saved with it is printed without it', () => {
    fs.writeFileSync(
      path.join(home, 'Connections.json'),
      JSON.stringify({ [typed]: { alias: 'earlier' } })
    );
    const list = run(['conn', 'list']);
    const long = run(['conn', 'list', '--long']);
    const described = run(['conn', 'describe', 'earlier']);
    const removed = run(['conn', 'delete', 'earlier']);
    for (const result of [list, long, described, removed]) {
      expect(result.status).toBe(0);
      expect(result.output).toContain(plain);
      expect(result.output).not.toContain(SECRET);
    }
  });

  test('a session is found and a login is said without it, for such a profile', () => {
    // a session that was cached under the host without it
    const cached = run(
      ['login', '--type', 'classic', plain, 'someone', 'made-up-password'],
      { FRODO_NO_CACHE: '' }
    );
    fs.writeFileSync(
      path.join(home, 'Connections.json'),
      JSON.stringify({ [typed]: { alias: 'earlier' } })
    );
    const described = run(['session', 'describe', 'earlier'], {
      FRODO_NO_CACHE: '',
    });
    const loggedIn = run([
      'login',
      '--type',
      'classic',
      'earlier',
      'someone',
      'made-up-password',
    ]);

    expect(cached.status).toBe(0);
    expect(described.status).toBe(0);
    expect(described.output).toContain(`Cached session(s) for ${plain}`);
    expect(loggedIn.output).toContain(`Logged in to ${plain} [`);
    for (const result of [described, loggedIn]) {
      expect(result.output).not.toContain(SECRET);
      expect(result.output).not.toContain(USER);
    }
  });
});
