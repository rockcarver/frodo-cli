/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete variables, frodo config-manager delete tenant-config) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run_n frodo config-manager delete variables --dry-run -n esv-josh-delete-test
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_n frodo config-manager delete variables -n esv-josh-delete-test
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_d frodo config-manager delete variables -d
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_y frodo config-manager delete variables -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run frodo config-manager delete tenant-config --dry-run
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_y frodo config-manager delete tenant-config -y
*/

import { getEnv, testFail, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const cloudEnv = getEnv(c);

describe('frodo esv variable delete', () => {
    test(`"frodo esv variable delete --dry-run -i esv-josh-delete-test": should dry-run delete a specific variable by id`, async () => {
        const CMD = `frodo esv variable delete --dry-run -i esv-josh-delete-test`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_dry-run_n' } });
    });
    test(`"frodo esv variable delete -i esv-josh-delete-test": should delete a specific variable by id`, async () => {
        const CMD = `frodo esv variable delete -i esv-josh-delete-test`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_n' } });
    });
    test(`"frodo esv variable delete -a -d": should dry-run delete all variables`, async () => {
        const CMD = `frodo esv variable delete -a -d`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_d' } });
    });
    // The recorded run ends with exit code 1: the tenant refuses to delete one variable that a configuration placeholder still uses (HTTP 403).
    test(`"frodo esv variable delete -a -y": should fail to delete all variables that a configuration placeholder still uses`, async () => {
        const CMD = `frodo esv variable delete -a -y`;
        await testFail(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_y' } });
    });
    test(`"frodo esv variable delete -a --dry-run": should dry-run delete all variables, from a recording of a run over secrets and variables`, async () => {
        const CMD = `frodo esv variable delete -a --dry-run`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_dry-run' } });
    });
    // Recorded with FRODO_TEST_NAME=0_y and copied under the name tenantConfigYes: the test of the same command line above has the recording 0_y
    // The recording is the one of the secrets test just above (one run of the command that this command replaced, see the header, that deleted all secrets and all variables); this test replays its variables. The run ends with exit code 1: the tenant refuses to delete one variable that a configuration placeholder still uses (HTTP 403).
    test(`"frodo esv variable delete -a -y": should fail to delete all variables that a configuration placeholder still uses, from a recording of a run over secrets and variables`, async () => {
        const CMD = `frodo esv variable delete -a -y`;
        await testFail(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: 'tenantConfigYes' } });
    });
});
