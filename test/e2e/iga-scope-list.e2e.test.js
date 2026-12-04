/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope list
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope list -l
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope list --long
 */
import { getEnv, testSuccess } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const igaEnv = getEnv(ic);

describe('frodo iga scope list', () => {
  test('"frodo iga scope list": should list the names of the scopes', async () => {
    const CMD = `frodo iga scope list`;
    await testSuccess(CMD, igaEnv);
  });

  test('"frodo iga scope list -l": should list the ids, names, descriptions, statuses, etc. of the scopes.', async () => {
    const CMD = `frodo iga scope list -l`;
    await testSuccess(CMD, igaEnv);
  });

  test('"frodo iga scope list --long": should list the ids, names, descriptions, statuses, etc. of the scopes.', async () => {
    const CMD = `frodo iga scope list --long`;
    await testSuccess(CMD, igaEnv);
  });
});
