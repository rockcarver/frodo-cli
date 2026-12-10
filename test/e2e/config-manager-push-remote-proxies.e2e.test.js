/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud. The fixture is a disabled proxy with an ESV placeholder as its secret and an address that cannot
// be reached. Record on a development tenant and delete the proxy again afterwards:
// frodo idm remote-proxy delete -i zz-e2e-proxy
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_n_D frodo config-manager push remote-proxies -i zz-e2e-proxy -D test/e2e/exports/fr-config-manager/cloud
// The recording holds the one PUT of the old push and no read of the ESVs of the tenant, which the library's push makes before it
// writes a proxy that names an ESV (the secret of this fixture does). The test replays it with --allow-unresolved-esv, which the
// library takes as the answer to that check; a recording of the push with the two reads of the ESV lists replaces the option.
*/

import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const cloudEnv = getEnv(c);

const allDirectory = "test/e2e/exports/fr-config-manager/cloud";

// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
describe('frodo config-manager push remote-proxies', () => {
    test(`"frodo config-manager push remote-proxies -n zz-e2e-proxy -D ${allDirectory}": should import one remote proxy into cloud"`, async () => {
        const CMD = `frodo config-manager push remote-proxies -i zz-e2e-proxy -D ${allDirectory} --allow-unresolved-esv`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_n_D' } });
    });
});
