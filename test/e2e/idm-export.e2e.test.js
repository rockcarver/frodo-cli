/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export --entity-id script
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export -xi script --env-file test/e2e/env/testEnvFile.env -f my-script.idm.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export -i script -D idmExportDir4
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export -xNi sync
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export -a
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export --all --file allIdmTestFile.json -e test/e2e/env/testEntitiesFile.json --env-file test/e2e/env/testEnvFile.env --no-metadata
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export -AD idmExportDir1

// ForgeOps
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export --no-extract --all-separate --no-metadata --directory idmTestDir3 --entities-file test/e2e/env/testEntitiesFile.json --env-file test/e2e/env/testEnvFile.env --type forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export -AD idmTestDir5 -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export -xAD idmTestDir6 -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export -i endpoint/validateQueryFilter -D idmTestDir7 -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export -xi endpoint/validateQueryFilter -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export --entity-id sync -D idmTestDir8 -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export -x --entity-id sync -f syncForgeops.idm.json -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export -i managed -D idmTestDir9 --type forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm export -xi managed --type forgeops
FRODO_TEST_NAME=idm_locale_default FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export -xi uilocale/fr -f locale-default.idm.json
FRODO_TEST_NAME=idm_locale_modified FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm export -xMi uilocale/fr -f locale-modified.idm.json
*/
import { getEnv, testExport } from './utils/TestUtils';
import { connection as c, forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);
const forgeopsEnv = getEnv(fc);

const type = 'idm';
const entitiesFile = 'test/e2e/env/testEntitiesFile.json';
const envFile = 'test/e2e/env/testEnvFile.env';

describe('frodo idm export', () => {

  // Cloud Tests

  test('"frodo idm export --entity-id script": should export the idm config entity with idm id "script"', async () => {
    const exportFile = 'script.idm.json';
    const CMD = `frodo idm export --entity-id script`;
    await testExport(CMD, env, type, exportFile, undefined, false);
  });

  test(`"frodo idm export -xi script --env-file ${envFile} -f my-script.idm.json": should export the idm config entity with idm id "script" into file named my-script.idm.json`, async () => {
    const exportFile = 'my-script.idm.json';
    const CMD = `frodo idm export -xi script --env-file ${envFile} -f ${exportFile}`;
    await testExport(CMD, env, type, exportFile, undefined, false);
  });

  test('"frodo idm export -i script -D idmExportDir4": should export the idm config entity with idm id "script" into the directory idmExportDir4', async () => {
    const dirName = 'idmExportDir4';
    const CMD = `frodo idm export -i script -D ${dirName}`;
    await testExport(CMD, env, type, undefined, dirName, false);
  });

  test('"frodo idm export -xNi sync": should export the idm config entity with idm id "sync" separately', async () => {
    const CMD = `frodo idm export -xNi sync`;
    await testExport(CMD, env, 'sync', 'sync.idm.json', undefined, false);
  });

  test('"frodo idm export -a": should export all idm config entities to a single file', async () => {
    const exportFile = 'all.idm.json';
    const CMD = `frodo idm export -a`;
    await testExport(CMD, env, type, exportFile);
  });

  test(`"frodo idm export --all --file allIdmTestFile.json -e ${entitiesFile} --env-file ${envFile} --no-metadata": should export all idm config entities to a single file named allIdmTestFile.json`, async () => {
    const exportFile = 'allIdmTestFile.json';
    const CMD = `frodo idm export --all --file ${exportFile} -e ${entitiesFile} --env-file ${envFile} --no-metadata`;
    await testExport(CMD, env, type, exportFile, undefined, false);
  });

  test('"frodo idm export -AD idmExportDir1": should export all idm config entities to separate files in the "testDir" directory', async () => {
    const dirName = 'idmExportDir1';
    const CMD = `frodo idm export -AD ${dirName}`;
    await testExport(CMD, env, undefined, undefined, dirName, false);
  });

  // ForgeOps Tests

  test(`"frodo idm export --no-extract --all-separate --no-metadata --directory idmTestDir3 --entities-file ${entitiesFile} --env-file ${envFile} --type forgeops": should export all idm config entities to separate files in the "idmTestDir3" directory according to the entity and env files`, async () => {
    const dirName = 'idmTestDir3';
    const CMD = `frodo idm export --no-extract --all-separate --no-metadata --directory ${dirName} --entities-file ${entitiesFile} --env-file ${envFile} --type forgeops`;
    await testExport(CMD, forgeopsEnv, undefined, undefined, dirName, false);
  });

  test(`"frodo idm export -AD idmTestDir5 -m forgeops": should export all idm config entities to separate files and extracted scripts`, async () => {
    const dirName = 'idmTestDir5';
    const CMD = `frodo idm export -xAD ${dirName} -m forgeops`;
    await testExport(CMD, forgeopsEnv, undefined, undefined, dirName, false);
  });

  test(`"frodo idm export -xAD idmTestDir6 -m forgeops": should export all idm config entities to separate files without extracted scripts`, async () => {
    const dirName = 'idmTestDir6';
    const CMD = `frodo idm export -xAD ${dirName} -m forgeops`;
    await testExport(CMD, forgeopsEnv, undefined, undefined, dirName, false);
  });

  test('"frodo idm export -i endpoint/validateQueryFilter -D idmTestDir7 -m forgeops": should export the idm config entity with idm id "endpoint/validateQueryFilter" with extracted idm scripts', async () => {
    const dirName = 'idmTestDir7';
    const CMD = `frodo idm export -i endpoint/validateQueryFilter -D ${dirName} -m forgeops`;
    await testExport(CMD, forgeopsEnv, type, undefined, dirName, false);
  });

  test('"frodo idm export -xi endpoint/validateQueryFilter -m forgeops": should export the idm config entity with idm id "endpoint/validateQueryFilter" without extracted idm scripts', async () => {
    const fileName = "endpointvalidateQueryFilter.idm.json"
    const CMD = `frodo idm export -xi endpoint/validateQueryFilter -m forgeops`;
    await testExport(CMD, forgeopsEnv, type, fileName);
  });

  test('"frodo idm export --entity-id sync -D idmTestDir8 -m forgeops": should export the idm config entity with idm id "sync" with extracted idm scripts', async () => {
    const dirName = 'idmTestDir8';
    const CMD = `frodo idm export --entity-id sync -D ${dirName} -m forgeops`;
    await testExport(CMD, forgeopsEnv, type, undefined, dirName, false);
  });

  test('"frodo idm export -x --entity-id sync -f syncForgeops.idm.json -m forgeops": should export the idm config entity with idm id "sync" without extracted idm scripts', async () => {
    const fileName = "syncForgeops.idm.json"
    const CMD = `frodo idm export -x --entity-id sync -f ${fileName} -m forgeops`;
    await testExport(CMD, forgeopsEnv, type, fileName);
  });

  test('"frodo idm export -i managed -D idmTestDir9 --type forgeops": should export the idm config entity with idm id "managed" with extracted idm scripts', async () => {
    const dirName = 'idmTestDir9';
    const CMD = `frodo idm export -i managed -D ${dirName} --type forgeops`;
    await testExport(CMD, forgeopsEnv, type, undefined, dirName, false);
  });

  test('"frodo idm export -xi managed --type forgeops -D idmTestDir10": should export the idm config entity with idm id "managed" without extracted idm scripts into the directory idmTestDir10', async () => {
    const fileName = "managed.idm.json"
    const dirName = 'idmTestDir10';
    const CMD = `frodo idm export -xi managed --type forgeops -D ${dirName}`;
    // recorded without -D (the recording is found under the pin, not under the id of this command)
    await testExport(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_xi_type' } }, type, fileName, dirName);
  });
  test('"frodo idm export -xi uilocale/fr": should export an IDM locale without modified properties', async () => {
    const exportFile = 'locale-default.idm.json';
    const CMD = `frodo idm export -xi uilocale/fr -f ${exportFile}`;
    await testExport(
      CMD,
      { ...env, env: { ...env.env, FRODO_TEST_NAME: 'idm_locale_default' } },
      type,
      exportFile
    );
  });
  test('"frodo idm export -xMi uilocale/fr": should export an IDM locale with modified properties', async () => {
    const exportFile = 'locale-modified.idm.json';
    const CMD = `frodo idm export -xMi uilocale/fr -f ${exportFile}`;
    await testExport(
      CMD,
      { ...env, env: { ...env.env, FRODO_TEST_NAME: 'idm_locale_modified' } },
      type,
      exportFile
    );
  });
});
