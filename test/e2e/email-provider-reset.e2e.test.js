/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=dryRun frodo email provider reset -d
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=reset frodo email provider reset
// with one value of the object changed on the tenant first, so that the reset writes
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=resetChanged frodo email provider reset

A reset overwrites settings of the tenant: keep a copy before recording and put it back after.
*/
import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);
// the name that each recording was made under
const named = (name) => ({ ...env, env: { ...env.env, FRODO_TEST_NAME: name } });

describe('frodo email provider reset', () => {
    test(`"frodo email provider reset -d": should say what a reset of the email provider configuration would change`, async () => {
        const CMD = `frodo email provider reset -d`;
        await testSuccess(CMD, named('dryRun'));
    });

    test(`"frodo email provider reset": should return the email provider configuration to the default`, async () => {
        const CMD = `frodo email provider reset`;
        await testSuccess(CMD, named('reset'));
    });

    test(`"frodo email provider reset": should write the default over a changed value`, async () => {
        const CMD = `frodo email provider reset`;
        await testSuccess(CMD, named('resetChanged'));
    });
});
