/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope describe -i e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope describe -n "Test Empty"
 */
import { getEnv, testSuccess } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const igaEnv = getEnv(ic);

describe(`frodo iga scope describe`, () => {
  test(`"frodo iga scope describe -i e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c": should describe scope with id 'e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c'`, async () => {
    const CMD = `frodo iga scope describe -i e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c`;
    await testSuccess(CMD, igaEnv);
  });
  test(`"frodo iga scope describe -n "Test Empty"": should describe scope with name 'Test Empty'`, async () => {
    const CMD = `frodo iga scope describe -n "Test Empty"`;
    await testSuccess(CMD, igaEnv);
  });
});
