/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// ForgeOps
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_D_m frodo config-manager push connector-mappings -D test/e2e/exports/fr-config-manager/forgeops -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_n_D_m frodo config-manager push connector-mappings -i UserToUserJavascriptSync -D test/e2e/exports/fr-config-manager/forgeops -m forgeops
// The recording holds the one PUT of the sync configuration and no read of it. A push of all the mappings replaces that
// configuration, so the command reads it first (one GET) to see whether the folder lacks a mapping that the tenant holds, and asks
// when it does. The test replays the recording with -y, which asks nothing and reads nothing; a recording of the push with the
// read replaces the option.
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
process.env['FRODO_NO_CACHE'] = '1';

const forgeopsEnv = getEnv(fc);

const allDirectory = "test/e2e/exports/fr-config-manager/forgeops";

// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
describe('frodo config-manager push connector mappings', () => {
    // skipped until recorded again: frodo-lib 5.0.0-96 writes the sync configuration without the derived `_id` and
    // `syncAfter` (rockcarver/frodo-lib#1485), so the recorded write does not answer; the command is in the header
    test.skip(`"frodo config-manager push connector-mappings -D ${allDirectory} -m forgeops ": should import the connector mappings into forgeops"`, async () => {
        const CMD = `frodo config-manager push connector-mappings -D ${allDirectory} -m forgeops -y`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_D_m' } });
    });
    // skipped until recorded again: frodo-lib 5.0.0-96 writes the sync configuration without the derived `_id` and
    // `syncAfter` (rockcarver/frodo-lib#1485), so the recorded write does not answer; the command is in the header
    test.skip(`"frodo config-manager push connector-mappings -n UserToUserJavascriptSync -D ${allDirectory} -m forgeops ": should import a specific connector mapping by name into forgeops"`, async () => {
        const CMD = `frodo config-manager push connector-mappings -i UserToUserJavascriptSync -D ${allDirectory} -m forgeops `;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_n_D_m' } });
    });
});