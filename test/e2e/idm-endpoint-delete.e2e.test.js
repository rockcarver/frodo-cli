/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete endpoints) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_n_m frodo config-manager delete endpoints -n Javascript -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_y_m frodo config-manager delete endpoints -y -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run_n_m frodo config-manager delete endpoints --dry-run -n Javascript -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_d_m frodo config-manager delete endpoints -d -m forgeops
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const forgeopsEnv = getEnv(fc);

describe('frodo idm endpoint delete', () => {
    test(`"frodo idm endpoint delete -i Javascript -m forgeops": should delete a specific endpoint by name in forgeops`, async () => {
        const CMD = `frodo idm endpoint delete -i Javascript -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_n_m' } });
    });
    test(`"frodo idm endpoint delete -a -y -m forgeops": should delete all endpoints in forgeops`, async () => {
        const CMD = `frodo idm endpoint delete -a -y -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_y_m' } });
    });
    test(`"frodo idm endpoint delete --dry-run -i Javascript -m forgeops": should dry-run delete a specific endpoint by name in forgeops`, async () => {
        const CMD = `frodo idm endpoint delete --dry-run -i Javascript -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_dry-run_n_m' } });
    });
    test(`"frodo idm endpoint delete -a -d -m forgeops": should dry-run delete all endpoints in forgeops`, async () => {
        const CMD = `frodo idm endpoint delete -a -d -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_d_m' } });
    });
});
