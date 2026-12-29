/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_REALM=alpha FRODO_TEST_NAME=0_i_D frodo config push oauth-clients -i frodo-e2e-client -D test/e2e/exports/fr-config-manager/oauth-clients-push
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] = '1';
const env = getEnv(c);

const clientDirectory = 'test/e2e/exports/fr-config-manager/oauth-clients-push';

// Each FRODO_TEST_NAME below pins the recording identity of its command; test/unit/E2eRecordingIdentity.test.js checks every pin.
// The client of the tree is a throw-away public client, which the recording pass deletes again.
describe('frodo config push oauth-clients', () => {
  // Skipped until it is recorded against the tenant (see test/unit/E2eRecordingIdentityExceptions.js).
  test.skip(`"frodo config push oauth-clients -i frodo-e2e-client -D ${clientDirectory}": should import the one OAuth2 client into the realm alpha`, async () => {
    const CMD = `frodo config push oauth-clients -i frodo-e2e-client -D ${clientDirectory}`;
    await testSuccess(CMD, {
      ...env,
      env: { ...env.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: '0_i_D' },
    });
  });
});
