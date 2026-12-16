/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import -i d239636d-68b0-4fa8-936d-143ca4f82d39 -f test/e2e/exports/all/allEvents.event.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import --no-deps --event-id d239636d-68b0-4fa8-936d-143ca4f82d39 -f test/e2e/exports/all/allEvents.event.json
(the next two commands, with -n and --event-name, are refusals now (testFail below): the file holds several events of that name, so none is imported and nothing is sent after the login; the recordings of their first runs, which imported them all, are no longer used)
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import -n test_workflow_event_1 -f test/e2e/exports/all/allEvents.event.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import --no-deps --event-name test_workflow_event_1 -f test/e2e/exports/all/allEvents.event.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import -f test/e2e/exports/all/allEvents.event.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import --no-deps --file test/e2e/exports/all/allEvents.event.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import -af test/e2e/exports/all/allEvents.event.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import --no-deps --all -f test/e2e/exports/all/allEvents.event.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import -AD test/e2e/exports/all-separate/iga/global/event
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event import --no-deps --all-separate --directory test/e2e/exports/all-separate/iga/global/event
 */
import { getEnv, testFail, testSuccess } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const igaEnv = getEnv(ic);

const allEventsExport = `test/e2e/exports/all/allEvents.event.json`;
const allSeparateEventsDirectory = `test/e2e/exports/all-separate/iga/global/event`;

describe(`frodo iga event import`, () => {
  test(`"frodo iga event import -i d239636d-68b0-4fa8-936d-143ca4f82d39 -f ${allEventsExport}": should import event by id`, async () => {
    const CMD = `frodo iga event import -i d239636d-68b0-4fa8-936d-143ca4f82d39 -f ${allEventsExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event import --no-deps --event-id d239636d-68b0-4fa8-936d-143ca4f82d39 -f ${allEventsExport}": should import event by id with no dependencies`, async () => {
    const CMD = `frodo iga event import --no-deps --event-id d239636d-68b0-4fa8-936d-143ca4f82d39 -f ${allEventsExport}`;
    await testSuccess(CMD, igaEnv);
  });

  // The file holds several events of this name: -n imports none of them and names their ids.
  test(`"frodo iga event import -n test_workflow_event_1 -f ${allEventsExport}": should refuse to import event(s) by name when the file holds several of that name`, async () => {
    const CMD = `frodo iga event import -n test_workflow_event_1 -f ${allEventsExport}`;
    await testFail(CMD, igaEnv);
  });

  test(`"frodo iga event import --no-deps --event-name test_workflow_event_1 -f ${allEventsExport}": should refuse to import event by name with no dependencies when the file holds several of that name`, async () => {
    const CMD = `frodo iga event import --no-deps --event-name test_workflow_event_1 -f ${allEventsExport}`;
    await testFail(CMD, igaEnv);
  });

  test(`"frodo iga event import -f ${allEventsExport}": should import first event in file`, async () => {
    const CMD = `frodo iga event import -f ${allEventsExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event import --no-deps --file ${allEventsExport}": should import first event in file with no dependencies`, async () => {
    const CMD = `frodo iga event import --no-deps --file ${allEventsExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event import -af ${allEventsExport}": should import all events in file`, async () => {
    const CMD = `frodo iga event import -af ${allEventsExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event import --no-deps --all -f ${allEventsExport}": should import all events in file with no dependencies`, async () => {
    const CMD = `frodo iga event import --no-deps --all -f ${allEventsExport}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event import -AD ${allSeparateEventsDirectory}": should import all events in directory`, async () => {
    const CMD = `frodo iga event import -AD ${allSeparateEventsDirectory}`;
    await testSuccess(CMD, igaEnv);
  });

  test(`"frodo iga event import --no-deps --all-separate --directory ${allSeparateEventsDirectory}": should import all events in directory with no dependencies`, async () => {
    const CMD = `frodo iga event import --no-deps --all-separate --directory ${allSeparateEventsDirectory}`;
    await testSuccess(CMD, igaEnv);
  });
});