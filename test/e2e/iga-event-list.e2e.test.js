/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event list
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event list -l
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event list --long
 */
import { getEnv, testSuccess } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const igaEnv = getEnv(ic);

describe('frodo iga event list', () => {
  test('"frodo iga event list": should list the names of the events', async () => {
    const CMD = `frodo iga event list`;
    await testSuccess(CMD, igaEnv);
  });

  test('"frodo iga event list -l": should list the ids, names, descriptions, statuses, etc. of the events.', async () => {
    const CMD = `frodo iga event list -l`;
    await testSuccess(CMD, igaEnv);
  });

  test('"frodo iga event list --long": should list the ids, names, descriptions, statuses, etc. of the events.', async () => {
    const CMD = `frodo iga event list --long`;
    await testSuccess(CMD, igaEnv);
  });
});