/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete custom-nodes) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_y frodo config-manager delete custom-nodes -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_d frodo config-manager delete custom-nodes -d
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_n frodo config-manager delete custom-nodes -n ALU
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_n_dry-run frodo config-manager delete custom-nodes -n ALU --dry-run
*/

import { getEnv, testFail, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const cloudEnv = getEnv(c);

describe('frodo node delete', () => {
    // The recording holds 12 custom nodes, 4 of which the tenant refuses to delete (3 are in use, 1 answers with an error): the command deletes the others, prints one summary and exits with code 1.
    test(`"frodo node delete -a -y": should continue deleting custom nodes after individual failures and exit unsuccessfully`, async () => {
        const CMD = `frodo node delete -a -y`;
        await testFail(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_y' } });
    });
    test(`"frodo node delete -a -d": should dry-run delete all custom nodes`, async () => {
        const CMD = `frodo node delete -a -d`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_d' } });
    });
    // Recorded with FRODO_TEST_NAME=0_n and copied under the name nodeByName: the test of `frodo node delete -n 'Generate JWT'` in node-delete.e2e.test.js has the recording 0_n
    test(`"frodo node delete -n ALU": should delete a specific custom node by name`, async () => {
        const CMD = `frodo node delete -n ALU`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: 'nodeByName' } });
    });
    test(`"frodo node delete -n ALU --dry-run": should dry-run delete a specific custom node by name`, async () => {
        const CMD = `frodo node delete -n ALU --dry-run`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_n_dry-run' } });
    });
});
