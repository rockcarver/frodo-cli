/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_REALM=alpha FRODO_TEST_NAME=0_D frodo config pull oauth-clients -D oauthClientsTestDir1
*/

import { getEnv, testExport } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] = '1';
const env = getEnv(c);

// Each FRODO_TEST_NAME below pins the recording identity of its command; test/unit/E2eRecordingIdentity.test.js checks every pin.
describe('frodo config pull oauth-clients', () => {
  // Skipped until it is recorded against the tenant (see test/unit/E2eRecordingIdentityExceptions.js).
  test.skip(`"frodo config pull oauth-clients -D oauthClientsTestDir1": should export the OAuth2 clients of the realm alpha`, async () => {
    const dirName = 'oauthClientsTestDir1';
    const CMD = `frodo config pull oauth-clients -D ${dirName}`;
    await testExport(
      CMD,
      { ...env, env: { ...env.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: '0_D' } },
      undefined,
      undefined,
      dirName,
      false
    );
  });
});
