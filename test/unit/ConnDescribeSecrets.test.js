/**
 * `frodo conn describe` prints no member of a connection profile that holds a secret: the values that the library holds
 * encrypted, the values of the header overrides, and the user information of a host. With `--show-secrets` it prints
 * them. The profile is made up and is given to the command in the place of the library's read, so no profile and no
 * key of a machine is read.
 *
 * `pingOneClientSecret` is not a member this repository's own types declare (frodo-lib#1569, which adds it, had not
 * merged when this test was written): the profile below holds it anyway, the way a later frodo-lib version's decrypted
 * profile would, to prove that `describeConnectionProfile` hides a secret it has never been told the name of, by the
 * same rule frodo-lib's own `maskSecrets` already applies to every other secret here. `pingOneEnvironmentId` proves the
 * opposite: a new, non-secret member is left alone and still printed.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';

const CANARY = 'CANARY-made-up-value';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-describe-'));
const printed = [];

const profile = () => ({
  tenant: `https://someone:${CANARY}-host@tenant.example.com/am`,
  idmHost: `https://someone:${CANARY}-idm@idm.example.com/openidm`,
  alias: 'dev',
  username: 'someone@example.com',
  password: `${CANARY}-password`,
  logApiKey: 'made-up-key-id',
  logApiSecret: `${CANARY}-log`,
  authenticationHeaderOverrides: { 'x-one': `${CANARY}-one` },
  configurationHeaderOverrides: { 'x-two': `${CANARY}-two` },
  svcacctId: 'made-up-id',
  svcacctName: 'made-up-name',
  svcacctScope: 'b a',
  svcacctJwk: { kty: 'RSA', d: `${CANARY}-jwk` },
  amsterPrivateKey: `${CANARY}-amster`,
  // a member frodo-lib has not shipped yet (frodo-lib#1569): no type here declares it, a
  // future decrypted profile would still carry it, and only its name says it is a secret
  pingOneClientSecret: `${CANARY}-pingone`,
  // a plain, non-secret member of the same unshipped addition: must stay visible
  pingOneEnvironmentId: 'made-up-environment-id',
});

jest.spyOn(os, 'homedir').mockReturnValue(home);
const read = jest.spyOn(frodo.conn, 'getConnectionProfileByHost');

const { describeConnectionProfile } =
  await import('../../src/ops/ConnectionProfileOps.ts');

describe('describeConnectionProfile', () => {
  beforeAll(() => {
    // data goes to console.log, the messages about the run to console.error
    for (const method of ['log', 'error']) {
      jest
        .spyOn(console, method)
        .mockImplementation((line) => printed.push(`${String(line)}\n`));
    }
    for (const stream of ['stdout', 'stderr']) {
      jest.spyOn(process[stream], 'write').mockImplementation((chunk) => {
        printed.push(String(chunk));
        return true;
      });
    }
  });

  beforeEach(() => {
    printed.length = 0;
    read.mockReset().mockImplementation(async () => profile());
  });

  afterAll(() => {
    jest.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('prints no member that holds a secret', async () => {
    await expect(describeConnectionProfile('dev', false)).resolves.toBe(true);

    const output = printed.join('');
    expect(output).toContain('tenant.example.com');
    expect(output).toContain('idm.example.com');
    expect(output).toContain('x-two');
    expect(output).toContain('[present]');
    expect(output).not.toContain('CANARY');
    // a member frodo-lib has not shipped yet, with a name that says nothing, stays visible:
    // the generic check does not hide everything it has never heard of, only what is named like a secret
    expect(output).toContain('made-up-environment-id');
  });

  test('prints them when they are asked for', async () => {
    await expect(describeConnectionProfile('dev', true)).resolves.toBe(true);

    const output = printed.join('');
    for (const member of [
      'password',
      'log',
      'one',
      'two',
      'jwk',
      'amster',
      'pingone',
    ]) {
      expect(output).toContain(`${CANARY}-${member}`);
    }
  });
});
