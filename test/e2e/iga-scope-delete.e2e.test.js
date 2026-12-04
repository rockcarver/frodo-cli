/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope delete -i 94a84b27-3de7-4f15-93b3-713a15bce479
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope delete -n Test
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope delete -ya
 */

import { getEnv, testSuccess } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const igaEnv = getEnv(ic);

describe(`frodo iga scope delete`, () => {
  test(`"frodo iga scope delete -i 94a84b27-3de7-4f15-93b3-713a15bce479": should delete scope by id`, async () => {
    const CMD = `frodo iga scope delete -i 94a84b27-3de7-4f15-93b3-713a15bce479`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga scope delete -n Test": should delete scope by name`, async () => {
    const CMD = `frodo iga scope delete -n Test`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga scope delete -ya": should delete all scopes`, async () => {
    const CMD = `frodo iga scope delete -ya`;
    await testSuccess(CMD, igaEnv);
  });
});