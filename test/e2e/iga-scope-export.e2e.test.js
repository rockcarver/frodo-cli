/** See test/e2e/README.md for how to write and record e2e tests. */
/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope export --scope-id e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope export -MNi e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c -f testScopeExportFile1.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope export --scope-name Test
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope export -MNn Test -f testScopeExportFile2.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope export -a
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope export --modified-properties --no-metadata --all --file testScopeExportFile3.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope export --all-separate --directory testScopeExportDir1
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo iga scope export -MNAD testScopeExportDir2
 */
import { getEnv, testExport } from './utils/TestUtils';
import { iga_connection as ic } from './utils/TestConfig';

process.env['FRODO_MOCK'] = '1';
const igaEnv = getEnv(ic);

const type = 'scope';

describe(`frodo iga scope export`, () => {
  test(`"frodo iga scope export --scope-id e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c": should export a scope by ID`, async () => {
    const exportFile = `e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c.scope.json`;
    const CMD = `frodo iga scope export --scope-id e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c`;
    await testExport(CMD, igaEnv, type, exportFile);
  });

  test(`"frodo iga scope export -MNi e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c -f testScopeExportFile1.json": should export a scope by ID to specified file without metadata and with modified properties`, async () => {
    const exportFile = `testScopeExportFile1.json`;
    const CMD = `frodo iga scope export -MNi e1ebfb09-d0e3-459f-bcc2-6555ef8adf2c -f ${exportFile}`;
    await testExport(CMD, igaEnv, type, exportFile, undefined, false);
  });

  test(`"frodo iga scope export --scope-name Test": should export a scope by name`, async () => {
    const exportFile = `Test.scope.json`;
    const CMD = `frodo iga scope export --scope-name Test`;
    await testExport(CMD, igaEnv, type, exportFile);
  });

  test(`"frodo iga scope export -MNn Test -f testScopeExportFile2.json": should export a scope by name to specified file without metadata and with modified properties`, async () => {
    const exportFile = `testScopeExportFile2.json`;
    const CMD = `frodo iga scope export -MNn Test -f ${exportFile}`;
    await testExport(CMD, igaEnv, type, exportFile, undefined, false);
  });

  test(`"frodo iga scope export -a": should export all scopes to single file`, async () => {
    const exportFile = `allScopes.scope.json`;
    const CMD = `frodo iga scope export -a`;
    await testExport(CMD, igaEnv, type, exportFile);
  });

  test(`"frodo iga scope export --modified-properties --no-metadata --all --file testScopeExportFile3.json": should export all scopes to specified file without metadata and with modified properties`, async () => {
    const exportFile = `testScopeExportFile3.scope.json`;
    const CMD = `frodo iga scope export --modified-properties --no-metadata --all --file ${exportFile}`;
    await testExport(CMD, igaEnv, type, exportFile, undefined, false);
  });

  test(`"frodo iga scope export --all-separate --directory testScopeExportDir1": should export all scopes to separate files`, async () => {
    const exportDirectory = `testScopeExportDir1`;
    const CMD = `frodo iga scope export --all-separate --directory ${exportDirectory}`;
    await testExport(CMD, igaEnv, type, undefined, exportDirectory);
  });

  test(`"frodo iga scope export -MNAD testScopeExportDir2": should export all scopes to separate files without metadata and with modified properties`, async () => {
    const exportDirectory = `testScopeExportDir2`;
    const CMD = `frodo iga scope export -MNAD ${exportDirectory}`;
    await testExport(CMD, igaEnv, type, undefined, exportDirectory, false);
  });
});
