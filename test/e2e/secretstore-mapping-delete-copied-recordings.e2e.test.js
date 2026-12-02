/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete secret-mappings) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_REALM=alpha FRODO_TEST_NAME=0_dry-run_n frodo config-manager delete secret-mappings --dry-run -n am.applications.agents.remote.consent.request.signing.ES256
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_REALM=alpha FRODO_TEST_NAME=0_n frodo config-manager delete secret-mappings -n am.applications.agents.remote.consent.request.signing.ES256
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run frodo config-manager delete secret-mappings --dry-run
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_y frodo config-manager delete secret-mappings -y
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const cloudEnv = getEnv(c);

describe('frodo secretstore mapping delete', () => {
    test(`"frodo secretstore mapping delete --dry-run -i ESV -t GoogleSecretManagerSecretStoreProvider -s am.applications.agents.remote.consent.request.signing.ES256": should dry-run delete a specific secret store mapping`, async () => {
        const CMD = `frodo secretstore mapping delete --dry-run -i ESV -t GoogleSecretManagerSecretStoreProvider -s am.applications.agents.remote.consent.request.signing.ES256`;
        await testSuccess(CMD, { env: { ...cloudEnv.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: '0_dry-run_n' } });
    });
    test(`"frodo secretstore mapping delete -i ESV -t GoogleSecretManagerSecretStoreProvider -s am.applications.agents.remote.consent.request.signing.ES256": should delete a specific secret store mapping`, async () => {
        const CMD = `frodo secretstore mapping delete -i ESV -t GoogleSecretManagerSecretStoreProvider -s am.applications.agents.remote.consent.request.signing.ES256`;
        await testSuccess(CMD, { env: { ...cloudEnv.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: '0_n' } });
    });
    test(`"frodo secretstore mapping delete -a --dry-run -i ESV -t GoogleSecretManagerSecretStoreProvider": should dry-run delete all mappings of a secret store`, async () => {
        const CMD = `frodo secretstore mapping delete -a --dry-run -i ESV -t GoogleSecretManagerSecretStoreProvider`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_dry-run' } });
    });
    test(`"frodo secretstore mapping delete -a -y -i ESV -t GoogleSecretManagerSecretStoreProvider": should delete all mappings of a secret store`, async () => {
        const CMD = `frodo secretstore mapping delete -a -y -i ESV -t GoogleSecretManagerSecretStoreProvider`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_y' } });
    });
});
