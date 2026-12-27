/**
 * Follow this process to write e2e tests for the CLI project:
 *
 * 1. Test if all the necessary mocks for your tests already exist.
 *    In mock mode, run the command you want to test with the same arguments
 *    and parameters exactly as you want to test it, for example:
 *
 *    $ FRODO_MOCK=1 frodo conn save https://openam-frodo-dev.forgeblocks.com/am volker.scheuber@forgerock.com Sup3rS3cr3t!
 *
 *    If your command completes without errors and with the expected results,
 *    all the required mocks already exist and you are good to write your
 *    test and skip to step #4.
 *
 *    If, however, your command fails and you see errors like the one below,
 *    you know you need to record the mock responses first:
 *
 *    [Polly] [adapter:node-http] Recording for the following request is not found and `recordIfMissing` is `false`.
 *
 * 2. Record mock responses for your exact command.
 *    In mock record mode, run the command you want to test with the same arguments
 *    and parameters exactly as you want to test it, for example:
 *
 *    $ FRODO_MOCK=record frodo conn save https://openam-frodo-dev.forgeblocks.com/am volker.scheuber@forgerock.com Sup3rS3cr3t!
 *
 *    Wait until you see all the Polly instances (mock recording adapters) have
 *    shutdown before you try to run step #1 again.
 *    Messages like these indicate mock recording adapters shutting down:
 *
 *    Polly instance 'conn/4' stopping in 3s...
 *    Polly instance 'conn/4' stopping in 2s...
 *    Polly instance 'conn/save/3' stopping in 3s...
 *    Polly instance 'conn/4' stopping in 1s...
 *    Polly instance 'conn/save/3' stopping in 2s...
 *    Polly instance 'conn/4' stopped.
 *    Polly instance 'conn/save/3' stopping in 1s...
 *    Polly instance 'conn/save/3' stopped.
 *
 * 3. Validate your freshly recorded mock responses are complete and working.
 *    Re-run the exact command you want to test in mock mode (see step #1).
 *
 * 4. Write your test.
 *    Make sure to use the exact command including number of arguments and params.
 *
 * 5. Commit both your test and your new recordings to the repository.
 *    Your tests are likely going to reside outside the frodo-lib project but
 *    the recordings must be committed to the frodo-lib project.
 */

/*
// ForgeOps
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_env-file_D_m frodo config-manager push oauth2-agents --env-file test/e2e/env/configManager1.env -D test/e2e/exports/fr-config-manager/forgeops -m forgeops
*/

import { getEnv, testFail } from './utils/TestUtils';
import { forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] = '1';
const forgeopsEnv = getEnv(fc);

const allDirectory = "test/e2e/exports/fr-config-manager/forgeops";

// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
describe('frodo config-manager push oauth2-agents', () => {
    // The tree holds a TrustedJwtIssuer folder (testJWT) and a SoftwarePublisher folder (test software publisher) in /,
    // alpha and bravo. Since frodo-cli#1259 and frodo-cli#1343 the command leaves them to `config-manager push
    // oauth-issuers` and `config-manager push oauth-software-publishers`: it neither reads nor imports the files and says
    // so in one warning per realm and type, in the order of the type names, which is what the six added lines of the
    // snapshot are. The recording still holds the PUT of each issuer and publisher; the replay does not send them, and
    // recordings are made against the real environment, not edited.
    // The OAuth2 client testapp of each realm is confidential and its file holds no secret: since frodo-lib 5.0.0-100 the
    // push refuses such a file and sends nothing for it, so the command exits with 1; the other agents are pushed as the
    // recording holds them. To test the clients again, give the three testapp.json files a "userpassword" variable
    // (${APP_<REALM>_TESTAPP_CLIENT_SECRET}) with values in configManager1.env and record the command again.
    test(`"frodo config-manager push oauth2-agents --env-file test/e2e/env/configManager1.env -D ${allDirectory} -m forgeops": should import all oauth2-agents into forgeops but the confidential clients without a secret`, async () => {
        const CMD = `frodo config-manager push oauth2-agents --env-file test/e2e/env/configManager1.env -D ${allDirectory} -m forgeops`;
        await testFail(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_env-file_D_m' } });
    });
});