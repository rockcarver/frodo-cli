/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete scripts) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_REALM=/alpha FRODO_TEST_NAME=0_n_m frodo config-manager delete scripts -n FrodoDeleteByName -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_REALM=/alpha FRODO_TEST_NAME=0_p_y_m frodo config-manager delete scripts -p FrodoDeletePrefix -y -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_REALM=/alpha FRODO_TEST_NAME=0_d_n_m frodo config-manager delete scripts -d -n FrodoDeleteByName -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run_m frodo config-manager delete scripts --dry-run -m forgeops
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const forgeopsEnv = getEnv(fc);

describe('frodo script delete', () => {
    test(`"frodo script delete -n FrodoDeleteByName -m forgeops": should delete a specific script by name in forgeops`, async () => {
        const CMD = `frodo script delete -n FrodoDeleteByName -m forgeops`;
        await testSuccess(CMD, { env: { ...forgeopsEnv.env, FRODO_REALM: '/alpha', FRODO_TEST_NAME: '0_n_m' } });
    });
    test(`"frodo script delete -a -p FrodoDeletePrefix -y -m forgeops": should delete the scripts that match a prefix in forgeops`, async () => {
        const CMD = `frodo script delete -a -p FrodoDeletePrefix -y -m forgeops`;
        await testSuccess(CMD, { env: { ...forgeopsEnv.env, FRODO_REALM: '/alpha', FRODO_TEST_NAME: '0_p_y_m' } });
    });
    test(`"frodo script delete -d -n FrodoDeleteByName -m forgeops": should dry-run delete a specific script by name in forgeops`, async () => {
        const CMD = `frodo script delete -d -n FrodoDeleteByName -m forgeops`;
        await testSuccess(CMD, { env: { ...forgeopsEnv.env, FRODO_REALM: '/alpha', FRODO_TEST_NAME: '0_d_n_m' } });
    });
    test(`"frodo script delete -a --dry-run -m forgeops": should dry-run delete all scripts in forgeops`, async () => {
        const CMD = `frodo script delete -a --dry-run -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_dry-run_m' } });
    });
});
