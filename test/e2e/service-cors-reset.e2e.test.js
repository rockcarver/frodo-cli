/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=dryRun frodo service cors reset -d
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=reset frodo service cors reset
// with one value of the object changed on the tenant first, so that the reset writes
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=<host> FRODO_TEST_NAME=resetChanged frodo service cors reset

A reset overwrites settings of the tenant: keep a copy before recording and put it back after.
*/
import { getEnv, testSuccess } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);
// the name that each recording was made under
const named = (name) => ({ ...env, env: { ...env.env, FRODO_TEST_NAME: name } });

describe('frodo service cors reset', () => {
    test(`"frodo service cors reset -d": should say what a reset of the IDM CORS filter would change`, async () => {
        const CMD = `frodo service cors reset -d`;
        await testSuccess(CMD, named('dryRun'));
    });

    test(`"frodo service cors reset": should return the IDM CORS filter to the default`, async () => {
        const CMD = `frodo service cors reset`;
        await testSuccess(CMD, named('reset'));
    });

    test(`"frodo service cors reset": should write the default over a changed value`, async () => {
        const CMD = `frodo service cors reset`;
        await testSuccess(CMD, named('resetChanged'));
    });
});
