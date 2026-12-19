import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { FrodoError } from '@rockcarver/frodo-lib';
import {
  ERROR_CODE_HINTS,
  errorHintFor,
  isServiceUnavailable,
  SERVICE_UNAVAILABLE_HINT,
} from '../../src/utils/terminal/ErrorCodeHints.ts';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The hint for a 503 (core 0030, frodo-cli#1625): when AM answers 503 soon after an import, a script that names an ESV
 * that does not exist can be the reason (INCIDENT, one report), and then nothing can log in to repair it. The CLI does
 * not know that this is the reason, so the hint says "if" and links the recovery guide. It is advice about this
 * command line, so it is ours (the library words the facts and never names a guide); any 503 gets it, and a hint for a
 * code of the library wins over it.
 */

/** What axios raises for an answer with a status, without the dependency: a name and a response. */
const axiosError = (status) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    name: 'AxiosError',
    isAxiosError: true,
    response: { status },
  });

/** What FrodoError keeps of an AxiosError that it wraps directly. */
const frodoErrorWithStatus = (message, httpStatus) =>
  Object.assign(new FrodoError(message), { httpStatus });

describe('SERVICE_UNAVAILABLE_HINT', () => {
  test('1: says "if" and "can", never "because", and links the guide', () => {
    expect(SERVICE_UNAVAILABLE_HINT).toBe(
      'If you changed configuration just before, an unresolved ESV placeholder in a script can stop AM from starting: see https://github.com/rockcarver/frodo-cli/blob/main/docs/ESV_PLACEHOLDER_RECOVERY.md'
    );
    expect(SERVICE_UNAVAILABLE_HINT).not.toMatch(/\bbecause\b/i);
  });

  test('2: is one line, and the document it links exists', () => {
    expect(SERVICE_UNAVAILABLE_HINT).toMatch(/^[^\n]+$/);
    const url = SERVICE_UNAVAILABLE_HINT.match(/https:\/\/\S+/)[0];
    const file = url.replace(
      'https://github.com/rockcarver/frodo-cli/blob/main/',
      ''
    );
    expect(fs.existsSync(new URL(`../../${file}`, import.meta.url))).toBe(true);
  });

  test('3: is not one of the hints that a code of the library has', () => {
    expect(Object.values(ERROR_CODE_HINTS)).not.toContain(
      SERVICE_UNAVAILABLE_HINT
    );
  });

  test('4: does not write a placeholder that frodo could import', () => {
    expect(SERVICE_UNAVAILABLE_HINT).not.toContain('&{');
  });
});

describe('isServiceUnavailable', () => {
  test('5: is true for an error with status 503: an AxiosError, a FrodoError with the status of what it wraps', () => {
    expect(isServiceUnavailable(axiosError(503))).toBe(true);
    expect(isServiceUnavailable(frodoErrorWithStatus('x', 503))).toBe(true);
  });

  test('6: finds it however deep the library wraps it', () => {
    expect(isServiceUnavailable(new FrodoError('outer', axiosError(503)))).toBe(
      true
    );
    expect(
      isServiceUnavailable(
        new FrodoError(
          'outer',
          new FrodoError('middle', new FrodoError('inner', axiosError(503)))
        )
      )
    ).toBe(true);
    expect(
      isServiceUnavailable(
        new FrodoError('outer', [new Error('no status'), axiosError(503)])
      )
    ).toBe(true);
  });

  test('7: is false for any other status, and for an error without one', () => {
    for (const status of [200, 400, 401, 403, 404, 500, 502, 504]) {
      expect({
        status,
        hint: isServiceUnavailable(axiosError(status)),
      }).toEqual({ status, hint: false });
      expect(
        isServiceUnavailable(new FrodoError('outer', axiosError(status)))
      ).toBe(false);
    }
    expect(isServiceUnavailable(new Error('plain'))).toBe(false);
    expect(isServiceUnavailable(new FrodoError('no cause'))).toBe(false);
  });

  test('8: is false for something that only looks like a 503: a message, a string, a number', () => {
    expect(isServiceUnavailable(new Error('503 Service Unavailable'))).toBe(
      false
    );
    expect(
      isServiceUnavailable(
        Object.assign(new Error('x'), { response: { status: '503' } })
      )
    ).toBe(false);
    expect(
      isServiceUnavailable(Object.assign(new Error('x'), { httpStatus: '503' }))
    ).toBe(false);
    for (const value of [undefined, null, 'text', 503, {}, []]) {
      expect(isServiceUnavailable(value)).toBe(false);
    }
  });

  test('9: a loop of errors ends', () => {
    const loop = new FrodoError('loop');
    loop.originalErrors = [loop];
    expect(isServiceUnavailable(loop)).toBe(false);
  });
});

describe('errorHintFor with a 503', () => {
  test('10: gives the hint for a 503, and none for any other status or a plain error', () => {
    expect(
      errorHintFor(new FrodoError('Error getting tokens', axiosError(503)))
    ).toBe(SERVICE_UNAVAILABLE_HINT);
    expect(
      errorHintFor(new FrodoError('Error getting tokens', axiosError(500)))
    ).toBeUndefined();
    expect(
      errorHintFor(new FrodoError('Error getting tokens', axiosError(401)))
    ).toBeUndefined();
    expect(errorHintFor(new Error('plain'))).toBeUndefined();
  });

  test('11: a hint for a code of the library wins over it', () => {
    const error = new FrodoError('Error getting tokens', [
      axiosError(503),
      new FrodoError('x', null, 'BROWSER_LOGIN_NO_SESSION'),
    ]);
    expect(errorHintFor(error)).toBe(ERROR_CODE_HINTS.BROWSER_LOGIN_NO_SESSION);
  });
});

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('a login that AM answers with a status, against a fake tenant', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const serviceAccountJwk = JSON.stringify(
    privateKey.export({ format: 'jwk' })
  );
  let home;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-503-home-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** Runs `frodo script list` against a fake that answers the login requests with `status`. */
  async function run(status) {
    fakeAm = await startFakeAm({
      journey: 'service-account',
      emptyCollections: true,
      answerRequests: [
        { method: 'GET', path: '/serverinfo', status, body: {} },
        { method: 'POST', path: '/oauth2/access_token', status, body: {} },
        { method: 'POST', path: '/authenticate', status, body: {} },
      ],
    });
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'script',
          'list',
          `http://127.0.0.1:${fakeAm.port}/am`,
          'alpha',
          '--type',
          'cloud',
        ],
        {
          cwd: home,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_TEST: '',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
  }

  test('12: a 503 prints the hint, and the command fails', async () => {
    const { code, output } = await run(503);

    expect(code).not.toBe(0);
    expect(output).toContain(SERVICE_UNAVAILABLE_HINT);
  }, 120000);

  test.each([500, 401])(
    '13: a %s prints no such hint',
    async (status) => {
      const { code, output } = await run(status);

      expect(code).not.toBe(0);
      expect(output).not.toContain('ESV_PLACEHOLDER_RECOVERY');
      expect(output).not.toContain('can stop AM from starting');
    },
    120000
  );
});
