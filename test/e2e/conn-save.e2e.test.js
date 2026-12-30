/** See test/e2e/README.md for how to write and record e2e tests. */
import path from 'path';
import { getEnv, testif, normalizeSnapshotText, exec } from './utils/TestUtils';
import { checkMasterKeyUsable } from './utils/MasterKeyGate';
import { connection as c, amster_connection as cc } from './utils/TestConfig';
import { readFileSync, writeFileSync, rmSync } from 'fs';


const connectionsSaveFile = './test/e2e/env/ConnectionsSave.json';

process.env['FRODO_MOCK'] ||= '1';
process.env['FRODO_CONNECTION_PROFILES_PATH'] =
  path.resolve('./test/e2e/env/ConnectionsSave.json');
process.env['FRODO_MASTER_KEY_PATH'] =
  path.resolve('./test/e2e/env/masterkey.key');
// Key-dependent tests run only when the available key actually decrypts the
// committed fixture -- without a usable key the suites skip instead of
// racing frodo-lib's auto-generated key (Oct 2026 CI failures).
const hasUsableMasterKey = checkMasterKeyUsable();
const env = getEnv(c, { preserveProfilePaths: true });
const classicEnv = getEnv(cc, { preserveProfilePaths: true });
// The key is given by its value and no file of it is named, so it is held
// elsewhere: a save without a sign-in is not refused (the rule on upper
// environments). With a key file on the disk, a `--no-validate` save of an
// unknown environment is.
if (hasUsableMasterKey) {
  for (const { env: variables } of [env, classicEnv]) {
    variables.FRODO_MASTER_KEY ||= readFileSync(
      variables.FRODO_MASTER_KEY_PATH,
      'utf8'
    );
    delete variables.FRODO_MASTER_KEY_PATH;
  }
}

const jwkFile = 'test/fs_tmp/conn-save-jwk.json';
const pkFile = 'test/fs_tmp/conn-save-pk';

beforeAll(() => {
  // Verify environment variables are properly set to prevent accidentally writing to user's ~/.frodo/Connections.json
  expect(env.env.FRODO_CONNECTION_PROFILES_PATH).toContain(
    'ConnectionsSave.json'
  );
  writeFileSync(jwkFile, c.saJwk);
  writeFileSync(pkFile, cc.pk);
  writeFileSync(connectionsSaveFile, '{}');
});

afterAll(() => {
  rmSync(jwkFile);
  rmSync(pkFile);
  rmSync(connectionsSaveFile);
});

describe('frodo conn save', () => {
  testif(hasUsableMasterKey)(
    `"frodo conn save --no-validate ${c.host} ${c.user} ${c.pass}": save new connection profile using an admin account.`,
    async () => {
      const CMD = `frodo conn save --no-validate ${c.host} ${c.user} ${c.pass}`;
      const { stderr } = await exec(CMD, { ...env, cwd: process.cwd() });
      expect(normalizeSnapshotText(stderr)).toMatchSnapshot();
    }
  );

  testif(hasUsableMasterKey)(
    `"frodo conn save --no-validate --sa-id ${c.saId} --sa-jwk-file ${jwkFile} ${c.host}": save new connection profile with existing service account and without admin account.`,
    async () => {
      const CMD = `frodo conn save --no-validate --sa-id ${c.saId} --sa-jwk-file ${jwkFile} ${c.host}`;
      const { stderr } = await exec(CMD, { ...env, cwd: process.cwd() });
      expect(normalizeSnapshotText(stderr)).toMatchSnapshot();
    }
  );

  testif(hasUsableMasterKey)(
    `"frodo conn save --no-validate ${cc.host} ${cc.user} ${cc.pass}": save new classic connection profile using an admin account.`,
    async () => {
      const CMD = `frodo conn save --no-validate ${cc.host} ${cc.user} ${cc.pass}`;
      const { stderr } = await exec(CMD, { ...classicEnv, cwd: process.cwd() });
      expect(normalizeSnapshotText(stderr)).toMatchSnapshot();
    }
  );

  testif(hasUsableMasterKey)(
    `"frodo conn save --no-validate --private-key ${pkFile} --authentication-service ${cc.authService} ${cc.host}": save new classic connection profile with private key and custom authentication service.`,
    async () => {
      const CMD = `frodo conn save --no-validate --private-key ${pkFile} --authentication-service ${cc.authService} ${cc.host}`;
      const { stderr } = await exec(CMD, { ...classicEnv, cwd: process.cwd() });
      expect(normalizeSnapshotText(stderr)).toMatchSnapshot();
    }
  );
});
