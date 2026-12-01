/** See test/e2e/README.md for how to write and record e2e tests. */

/*
These recordings were made with the command that this command replaced (frodo config-manager delete telemetry) and were
copied unchanged to the folder of this command. The lines below are the recording commands as they were run. Each test pins
the name its recording was made under (FRODO_TEST_NAME), unless a comment says it was copied under another name.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_dry-run_c frodo config-manager delete telemetry --dry-run -c splunk
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_c_y frodo config-manager delete telemetry -c splunk -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=0_c_n frodo config-manager delete telemetry -c splunk -n frodo-test-splunk-1
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the name it was recorded under); test/unit/E2eRecordingIdentity.test.js checks every pin.
const cloudEnv = getEnv(c);

describe('frodo log exporter delete', () => {
    test(`"frodo log exporter delete -a --dry-run -c splunk": should dry-run delete the exporters of a category`, async () => {
        const CMD = `frodo log exporter delete -a --dry-run -c splunk`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_dry-run_c' } });
    });
    test(`"frodo log exporter delete -c splunk -a -y": should delete the exporters of a category`, async () => {
        const CMD = `frodo log exporter delete -c splunk -a -y`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_c_y' } });
    });
    test(`"frodo log exporter delete -c splunk -i frodo-test-splunk-1": should delete a specific exporter by id`, async () => {
        const CMD = `frodo log exporter delete -c splunk -i frodo-test-splunk-1`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_c_n' } });
    });
});
