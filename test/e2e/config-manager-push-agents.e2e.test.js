/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_REALM=alpha FRODO_TEST_NAME=0_D frodo config push agents -D test/e2e/exports/fr-config-manager/agents-push
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] = '1';
const env = getEnv(c);

const agentDirectory = 'test/e2e/exports/fr-config-manager/agents-push';

// Each FRODO_TEST_NAME below pins the recording identity of its command; test/unit/E2eRecordingIdentity.test.js checks every pin.
// The agent of the tree is a throw-away identity gateway agent, whose password comes from the environment, and which the
// recording pass deletes again.
describe('frodo config push agents', () => {
  // Skipped until it is recorded against the tenant (see test/unit/E2eRecordingIdentityExceptions.js).
  test.skip(`"frodo config push agents -D ${agentDirectory}": should import the agent of the tree into the realm alpha`, async () => {
    const CMD = `frodo config push agents -D ${agentDirectory}`;
    await testSuccess(CMD, {
      ...env,
      env: {
        ...env.env,
        FRODO_REALM: 'alpha',
        FRODO_E2E_AGENT_PASSWORD: 'Zion-e2e-throwaway-1',
        FRODO_TEST_NAME: '0_D',
      },
    });
  });
});
