import cp from 'child_process';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * A command line that is refused while it is parsed names no value that was typed: a line with a mistyped option, a
 * missing command word or a realm in the wrong place is often one that holds a password, and what a message says goes
 * to terminals, CI logs and whatever else keeps stderr. An unknown option is named without what follows its name, an
 * unknown command by the group that does not know it, and a realm that is none by the argument or the variable that
 * holds it. The REAL CLI of this checkout; nothing is sent anywhere (the refusal comes before the login).
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 60000;
/** Stands for a password: it must appear in no message. */
const PASSWORD = 'S3cr3t-Pa55!';
const HOST = 'http://127.0.0.1:9/am';

suite('the refusals of the command line name no typed value', () => {
  let home;

  beforeAll(() => {
    ensureFrodoArtifact();
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-parse-home-'));
  });

  afterAll(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  function run(args, env = {}) {
    const done = cp.spawnSync(binaryPath, args, {
      cwd: home,
      encoding: 'utf8',
      timeout: TIMEOUT,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        FRODO_REALM: '',
        FRODO_HOST: '',
        FRODO_TEST: '',
        FRODO_NO_PROMPT: '1',
        FRODO_NO_UPDATE_CHECK: '1',
        NODE_OPTIONS: '',
        NO_COLOR: '1',
        ...env,
      },
    });
    return { status: done.status, stderr: done.stderr, stdout: done.stdout };
  }

  /** The first line of the refusal; the help of the command follows it. */
  const refusal = (args, env) => {
    const done = run(args, env);
    expect(done.status).toBe(1);
    expect(`${done.stdout}${done.stderr}`).not.toContain('S3cr3t');
    return done.stderr;
  };

  test.each([
    [
      'a value after =',
      `--pasword=${PASSWORD}`,
      "error: unknown option '--pasword'",
    ],
    [
      'a value on a short letter',
      `-Q${PASSWORD}`,
      "error: unknown option '-Q'\n",
    ],
    [
      'a password that starts with two dashes',
      `--${PASSWORD}`,
      'error: unknown option\n',
    ],
    [
      'a password that starts with a dash and a digit',
      `-9${PASSWORD}`,
      'error: unknown option\n',
    ],
  ])(
    'an unknown option: %s',
    (_what, typed, said) => {
      expect(refusal(['journey', 'list', typed, HOST])).toContain(said);
    },
    TIMEOUT
  );

  test(
    'an unknown option still gets the suggestion for its name',
    () => {
      const stderr = refusal(['journey', 'list', `--lonq=${PASSWORD}`, HOST]);

      expect(stderr).toContain("error: unknown option '--lonq'");
      expect(stderr).toContain('(Did you mean --long?)');
    },
    TIMEOUT
  );

  test.each([
    [
      'a group',
      ['esv', 'secret', `https://admin:${PASSWORD}@host/am`, 'alpha'],
      'frodo esv secret',
    ],
    ['a group, one word', ['journey', PASSWORD], 'frodo journey'],
    ['the program', [PASSWORD], 'frodo'],
  ])(
    'an unknown command of %s is named by the group',
    (_what, args, group) => {
      expect(refusal(args)).toContain(`error: unknown command for '${group}'.`);
    },
    TIMEOUT
  );

  test(
    'an unknown command still gets the suggestion',
    () => {
      const stderr = refusal(['journey', 'lsit']);

      expect(stderr).toContain("error: unknown command for 'frodo journey'.");
      expect(stderr).toContain('(Did you mean list?)');
      expect(stderr).not.toContain('lsit');
    },
    TIMEOUT
  );

  test(
    'a realm that is none is named as the argument, not by its value',
    () => {
      // a command whose realm becomes a folder refuses it before anything else
      const stderr = refusal([
        'config',
        'push',
        'saml',
        HOST,
        `../${PASSWORD}`,
        'admin',
        'secret',
      ]);

      expect(stderr).toContain(
        "error: command-argument value is invalid for argument 'realm'. A realm is '/', a name or a path of names"
      );
    },
    TIMEOUT
  );

  // the parser of an option or an argument says what is wanted, not what was given
  test.each([
    [
      'a number of seconds',
      ['app', 'enable', `--timeout=${PASSWORD}`, HOST],
      "error: option '--timeout <seconds>' argument is invalid. It must be a number of seconds, 0 or more.",
    ],
    [
      'a choice of an option',
      ['journey', 'list', '-m', PASSWORD, HOST],
      "error: option '-m, --type <type>' argument is invalid. Allowed choices are classic, cloud, forgeops.",
    ],
  ])(
    'a value that is refused is not printed: %s',
    (_what, args, said) => {
      expect(refusal(args)).toContain(said);
    },
    TIMEOUT
  );

  test(
    'an empty value is shown as empty, it holds nothing',
    () => {
      expect(refusal(['journey', 'list', '-m', '', HOST])).toContain(
        "error: option '-m, --type <type>' argument '' is invalid."
      );
    },
    TIMEOUT
  );

  test(
    'a realm from FRODO_REALM that is none is named by the variable',
    () => {
      const stderr = refusal(['config', 'push', 'saml', HOST], {
        FRODO_REALM: `../${PASSWORD}`,
      });

      expect(stderr).toContain(
        "error: the value of FRODO_REALM is invalid for argument 'realm'. A realm is"
      );
    },
    TIMEOUT
  );
});
