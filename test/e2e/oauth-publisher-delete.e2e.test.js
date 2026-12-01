/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete oauth-software-publishers) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_REALM=alpha FRODO_TEST_NAME=deleteOne frodo config-manager delete oauth-software-publishers -i zz-e2e-publisher
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const cloudEnv = getEnv(c);

describe('frodo oauth publisher delete', () => {
    test(`"frodo oauth publisher delete -i zz-e2e-publisher": should delete the software publisher zz-e2e-publisher from the alpha realm`, async () => {
        const CMD = `frodo oauth publisher delete -i zz-e2e-publisher`;
        await testSuccess(CMD, { env: { ...cloudEnv.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: 'deleteOne' } });
    });
});
