/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=dryRun frodo admin csp reset -d
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=reset frodo admin csp reset

A reset overwrites settings of the tenant: keep a copy before recording and put it back after.
*/
import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);
// the name that each recording was made under
const named = (name) => ({ ...env, env: { ...env.env, FRODO_TEST_NAME: name } });

describe('frodo admin csp reset', () => {
    test(`"frodo admin csp reset -d": should say what a reset of the content security policies would change`, async () => {
        const CMD = `frodo admin csp reset -d`;
        await testSuccess(CMD, named('dryRun'));
    });

    test(`"frodo admin csp reset": should return the content security policies to the default`, async () => {
        const CMD = `frodo admin csp reset`;
        await testSuccess(CMD, named('reset'));
    });
});
