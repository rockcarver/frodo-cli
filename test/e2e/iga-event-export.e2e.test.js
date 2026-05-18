/** See test/e2e/README.md for how to write and record e2e tests. */
/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export --event-id 6a4a2c98-3e21-417e-8df4-6cdb228c6a83
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export --no-deps -MNi 6a4a2c98-3e21-417e-8df4-6cdb228c6a83 -f testEventExportFile1.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export --event-name test_workflow_event_3
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export --no-deps -MNn test_workflow_event_3 -f testEventExportFile2.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export -n test_workflow_event_1
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export -a
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export --no-deps --modified-properties --no-metadata --all --file testEventExportFile3.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export --all-separate --directory testEventExportDir1
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga event export --no-deps -MNAD testEventExportDir2
 */
import { getEnv, testExport, testFail } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] = '1';
const igaEnv = getEnv(ic);

const type = 'event';

describe(`frodo iga event export`, () => {
  test(`"frodo iga event export --event-id 6a4a2c98-3e21-417e-8df4-6cdb228c6a83": should export an event by ID`, async () => {
    const exportFile = `6a4a2c98-3e21-417e-8df4-6cdb228c6a83.event.json`;
    const CMD = `frodo iga event export --event-id 6a4a2c98-3e21-417e-8df4-6cdb228c6a83`;
    await testExport(CMD, igaEnv, type, exportFile);
  });

  test(`"frodo iga event export --no-deps -MNi 6a4a2c98-3e21-417e-8df4-6cdb228c6a83 -f testEventExportFile1.json": should export an event by ID to specified file without metadata`, async () => {
    const exportFile = `testEventExportFile1.json`;
    const CMD = `frodo iga event export --no-deps -MNi 6a4a2c98-3e21-417e-8df4-6cdb228c6a83 -f ${exportFile}`;
    await testExport(CMD, igaEnv, type, exportFile, undefined, false);
  });

  test(`"frodo iga event export --event-name test_workflow_event_3": should export an event by name`, async () => {
    const exportFile = `test_workflow_event_3.event.json`;
    const CMD = `frodo iga event export --event-name test_workflow_event_3`;
    await testExport(CMD, igaEnv, type, exportFile);
  });

  test(`"frodo iga event export --no-deps -MNn test_workflow_event_3 -f testEventExportFile2.json": should export an event by name to specified file without metadata`, async () => {
    const exportFile = `testEventExportFile2.json`;
    const CMD = `frodo iga event export --no-deps -MNn test_workflow_event_3 -f ${exportFile}`;
    await testExport(CMD, igaEnv, type, exportFile, undefined, false);
  });

  test(`"frodo iga event export -n test_workflow_event_1": should not export an event by name if duplicate names exist`, async () => {
    const CMD = `frodo iga event export -n test_workflow_event_1`;
    await testFail(CMD, igaEnv);
  });

  test(`"frodo iga event export -a": should export all events to single file`, async () => {
    const exportFile = `allEvents.event.json`;
    const CMD = `frodo iga event export -a`;
    await testExport(CMD, igaEnv, type, exportFile);
  });

  test(`"frodo iga event export --no-deps --modified-properties --no-metadata --all --file testEventExportFile3.json": should export all events to specified file without metadata`, async () => {
    const exportFile = `testEventExportFile3.event.json`;
    const CMD = `frodo iga event export --no-deps --modified-properties --no-metadata --all --file ${exportFile}`;
    await testExport(CMD, igaEnv, type, exportFile, undefined, false);
  });

  test(`"frodo iga event export --all-separate --directory testEventExportDir1": should export all events to separate files`, async () => {
    const exportDirectory = `testEventExportDir1`;
    const CMD = `frodo iga event export --all-separate --directory ${exportDirectory}`;
    await testExport(CMD, igaEnv, type, undefined, exportDirectory);
  });

  test(`"frodo iga event export --no-deps -MNAD testEventExportDir2": should export all events to separate files without metadata`, async () => {
    const exportDirectory = `testEventExportDir2`;
    const CMD = `frodo iga event export --no-deps -MNAD ${exportDirectory}`;
    await testExport(CMD, igaEnv, type, undefined, exportDirectory, false);
  });
});