/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete secrets, frodo config-manager delete tenant-config) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run_n frodo config-manager delete secrets --dry-run -n esv-josh-secret
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_n frodo config-manager delete secrets -n esv-josh-secret
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_d frodo config-manager delete secrets -d
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_y frodo config-manager delete secrets -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run frodo config-manager delete tenant-config --dry-run
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_y frodo config-manager delete tenant-config -y
*/

import { getEnv, testFail, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const cloudEnv = getEnv(c);

describe('frodo esv secret delete', () => {
    test(`"frodo esv secret delete --dry-run -i esv-josh-secret": should dry-run delete a specific secret by id`, async () => {
        const CMD = `frodo esv secret delete --dry-run -i esv-josh-secret`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_dry-run_n' } });
    });
    test(`"frodo esv secret delete -i esv-josh-secret": should delete a specific secret by id`, async () => {
        const CMD = `frodo esv secret delete -i esv-josh-secret`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_n' } });
    });
    test(`"frodo esv secret delete -a -d": should dry-run delete all secrets`, async () => {
        const CMD = `frodo esv secret delete -a -d`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_d' } });
    });
    // The recorded run ends with exit code 1: the tenant refuses to delete two secrets that a configuration placeholder still uses (HTTP 403).
    test(`"frodo esv secret delete -a -y": should fail to delete all secrets that a configuration placeholder still uses`, async () => {
        const CMD = `frodo esv secret delete -a -y`;
        await testFail(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_y' } });
    });
    test(`"frodo esv secret delete -a --dry-run": should dry-run delete all secrets, from a recording of a run over secrets and variables`, async () => {
        const CMD = `frodo esv secret delete -a --dry-run`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_dry-run' } });
    });
    // Recorded with FRODO_TEST_NAME=0_y and copied under the name tenantConfigYes: the test of the same command line above has the recording 0_y
    // The recording is of one run that deleted all secrets and all variables of the tenant (the command that this command replaced, see the header); this test replays its secrets, the next test its variables. The run ends with exit code 1: the tenant refuses to delete two secrets that a configuration placeholder still uses (HTTP 403).
    test(`"frodo esv secret delete -a -y": should fail to delete all secrets that a configuration placeholder still uses, from a recording of a run over secrets and variables`, async () => {
        const CMD = `frodo esv secret delete -a -y`;
        await testFail(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: 'tenantConfigYes' } });
    });
});
