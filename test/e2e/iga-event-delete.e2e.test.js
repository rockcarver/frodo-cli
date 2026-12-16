/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event delete -i 779c1d07-e52f-4c2d-9721-306c3772bc84
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event delete -n test_event_2
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event delete --event-name test_workflow_event_1
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event delete -ya
 */

import { getEnv, testSuccess, testFail } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const igaEnv = getEnv(ic);

describe(`frodo iga event delete`, () => {
  test(`"frodo iga event delete -i 779c1d07-e52f-4c2d-9721-306c3772bc84": should delete event by id`, async () => {
    const CMD = `frodo iga event delete -i 779c1d07-e52f-4c2d-9721-306c3772bc84`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event delete -n test_event_2": should delete event by name`, async () => {
    const CMD = `frodo iga event delete -n test_event_2`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event delete --event-name test_workflow_event_1": should not delete event by name if duplicate names exist`, async () => {
    const CMD = `frodo iga event delete --event-name test_workflow_event_1`;
    await testFail(CMD, igaEnv);
  });

  test(`"frodo iga event delete -ya": should delete all events`, async () => {
    const CMD = `frodo iga event delete -ya`;
    await testSuccess(CMD, igaEnv);
  });
});