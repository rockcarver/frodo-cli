/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete locales) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_y_m frodo config-manager delete locales -y -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_n_m frodo config-manager delete locales -n fr -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run_m frodo config-manager delete locales --dry-run -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_d_n_m frodo config-manager delete locales -d -n fr -m forgeops
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const forgeopsEnv = getEnv(fc);

describe('frodo idm locale delete', () => {
    test(`"frodo idm locale delete -a -y -m forgeops": should delete all locales in forgeops`, async () => {
        const CMD = `frodo idm locale delete -a -y -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_y_m' } });
    });
    test(`"frodo idm locale delete -i fr -m forgeops": should delete a specific locale in forgeops`, async () => {
        const CMD = `frodo idm locale delete -i fr -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_n_m' } });
    });
    test(`"frodo idm locale delete -a --dry-run -m forgeops": should dry-run delete all locales in forgeops`, async () => {
        const CMD = `frodo idm locale delete -a --dry-run -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_dry-run_m' } });
    });
    test(`"frodo idm locale delete -d -i fr -m forgeops": should dry-run delete a specific locale in forgeops`, async () => {
        const CMD = `frodo idm locale delete -d -i fr -m forgeops`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_d_n_m' } });
    });
});
