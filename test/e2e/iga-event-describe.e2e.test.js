/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event describe -i 6a4a2c98-3e21-417e-8df4-6cdb228c6a83
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event describe -n test_workflow_event_3
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event describe --event-name test_workflow_event_1
 */
import { getEnv, testSuccess, testFail } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const igaEnv = getEnv(ic);

describe(`frodo iga event describe`, () => {
  test(`"frodo iga event describe -i 6a4a2c98-3e21-417e-8df4-6cdb228c6a83": should describe event with id '6a4a2c98-3e21-417e-8df4-6cdb228c6a83'`, async () => {
    const CMD = `frodo iga event describe -i 6a4a2c98-3e21-417e-8df4-6cdb228c6a83`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event describe -n test_workflow_event_3: should describe event with name 'test_workflow_event_3'`, async () => {
    const CMD = `frodo iga event describe -n test_workflow_event_3`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event describe --event-name test_workflow_event_1: should not describe event with duplicate names`, async () => {
    const CMD = `frodo iga event describe --event-name test_workflow_event_1`;
    await testFail(CMD, igaEnv);
  });
});