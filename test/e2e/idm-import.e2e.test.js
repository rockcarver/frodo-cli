/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm import -i script -D test/e2e/exports/all-separate/cloud/global/idm
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm import -f test/e2e/exports/all-separate/cloud/global/idm/script.idm.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm import --entity-id script --file test/e2e/exports/all-separate/cloud/global/idm/script.idm.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm import -i script --env-file test/e2e/env/testEnvFile.env -f script.idm.json -D test/e2e/exports/all-separate/cloud/global/idm
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_af_env-file_e frodo idm import -af test/e2e/exports/all/all.idm.json --env-file test/e2e/env/testEnvFile.env -e test/e2e/env/testEntitiesFile.json -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_all_file_D frodo idm import --all --file all.idm.json -D test/e2e/exports/all -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_AD frodo idm import -AD test/e2e/exports/all-separate/cloud/global/idm -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo idm import --all-separate --directory test/e2e/exports/all-separate/cloud/global/idm --env-file test/e2e/env/testEnvFile.env --entities-file test/e2e/env/testEntitiesFile.json

// ForgeOps
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_AD_m frodo idm import -AD test/e2e/exports/all-separate/forgeops/global/idm -m forgeops -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm import -f test/e2e/exports/all-separate/forgeops/global/idm/endpoint/Groovy/Groovy.idm.json -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_file_m frodo idm import --file test/e2e/exports/all-separate/forgeops/global/sync/sync.idm.json -m forgeops -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_f_type frodo idm import -f test/e2e/exports/all-separate/forgeops/global/idm/managed/managed.idm.json --type forgeops -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo idm import -i endpoint/Groovy -f test/e2e/exports/all-separate/forgeops/global/idm/endpoint/Groovy/Groovy.idm.json -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_entity-id_f_m frodo idm import --entity-id sync -f test/e2e/exports/all-separate/forgeops/global/sync/sync.idm.json -m forgeops -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_i_f_type frodo idm import -i managed -f test/e2e/exports/all-separate/forgeops/global/idm/managed/managed.idm.json --type forgeops -y
*/
import { getEnv, testFail, testSuccess, exec } from './utils/TestUtils';
import { connection as c , forgeops_connection as fc} from './utils/TestConfig';


process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);
const forgeopsEnv = getEnv(fc);

const idmExportDirectory = "test/e2e/exports/all-separate/cloud/global/idm";
const forgeopsExportDirectory = "test/e2e/exports/all-separate/forgeops";
const forgeopsIdmExportDirectory = `${forgeopsExportDirectory}/global/idm`;
const idmScriptConfigFileName = "script.idm.json";
const idmScriptConfigExport = `${idmExportDirectory}/${idmScriptConfigFileName}`;
const allIdmExportDirectory = 'test/e2e/exports/all';
const allIdmExportFileName = 'all.idm.json';
const allIdmExport = `${allIdmExportDirectory}/${allIdmExportFileName}`;
const testEntitiesFile = 'test/e2e/env/testEntitiesFile.json';
const testEnvFile = 'test/e2e/env/testEnvFile.env';

// The commands that write `managed` or `sync` pass -y: without it they read the configuration that they would replace,
// and their recordings hold no such read. -y reads nothing, so the recordings replay; FRODO_TEST_NAME pins the name that they
// were recorded under.
describe('frodo idm import', () => {

    // Cloud Tests

    test(`"frodo idm import -i script -D ${idmExportDirectory}": should import the idm config with name 'script' from the directory ${idmExportDirectory}"`, async () => {
        const CMD = `frodo idm import -i script -D ${idmExportDirectory}`;
        await testSuccess(CMD, env);
    });

    test(`"frodo idm import -f ${idmScriptConfigExport}": should import the idm config from the file named '${idmScriptConfigExport}'"`, async () => {
        const CMD = `frodo idm import -f ${idmScriptConfigExport}`;
        await testSuccess(CMD, env);
    });

    test(`"frodo idm import --entity-id script --file ${idmScriptConfigExport}": should import the idm config with name 'script' from the file named '${idmScriptConfigExport}'"`, async () => {
        const CMD = `frodo idm import --entity-id script --file ${idmScriptConfigExport}`;
        await testSuccess(CMD, env);
    });

    test(`"frodo idm import -i script --env-file ${testEnvFile} -f ${idmScriptConfigFileName} -D ${idmExportDirectory}": should import the idm config with name 'script' from the file named '${idmScriptConfigExport}'"`, async () => {
        const CMD = `frodo idm import -i script --env-file ${testEnvFile} -f ${idmScriptConfigFileName} -D ${idmExportDirectory}`;
        await testSuccess(CMD, env);
    });

    test(`"frodo idm import -af ${allIdmExport} --env-file ${testEnvFile} -e ${testEntitiesFile} -y": Should import all configs from the file '${allIdmExport}' according to the env and entity files"`, async () => {
        const CMD = `frodo idm import -af ${allIdmExport} --env-file ${testEnvFile} -e ${testEntitiesFile} -y`;
        await testSuccess(CMD, { ...env, env: { ...env.env, FRODO_TEST_NAME: '0_af_env-file_e' } });
    });

    // The recording replays config entities that the tenant refuses. The command printed their errors and still said
    // "Imported config entities"; it now ends the progress line with the failure and prints the one summary (cli record
    // 0040, imports). The stderr snapshot of this test was edited by hand (not re-recorded).
    test(`"frodo idm import --all --file ${allIdmExportFileName} -D ${allIdmExportDirectory} -y": Should import all configs from the file '${allIdmExportFileName}' in directory '${allIdmExportDirectory}'"`, async () => {
        const CMD = `frodo idm import --all --file ${allIdmExportFileName} -D ${allIdmExportDirectory} -y`;
        await testFail(CMD, { ...env, env: { ...env.env, FRODO_TEST_NAME: '0_all_file_D' } });
    });

    // The recording replays config entities that the tenant refuses. The command printed their errors and still said
    // "Imported config entities"; it now ends the progress line with the failure and prints the one summary (cli record
    // 0040, imports). The stderr snapshot of this test was edited by hand (not re-recorded).
    test(`"frodo idm import -AD ${idmExportDirectory} -y": Should import all configs from the directory '${idmExportDirectory}'"`, async () => {
        const CMD = `frodo idm import -AD ${idmExportDirectory} -y`;
        await testFail(CMD, { ...env, env: { ...env.env, FRODO_TEST_NAME: '0_AD' } });
    });

    test(`"frodo idm import --all-separate --directory ${idmExportDirectory} --env-file ${testEnvFile} --entities-file ${testEntitiesFile}": Should import all configs from the directory '${idmExportDirectory}' according to the env and entity files"`, async () => {
        const CMD = `frodo idm import --all-separate --directory ${idmExportDirectory} --env-file ${testEnvFile} --entities-file ${testEntitiesFile}`;
        await testSuccess(CMD, env);
    });

    // Forgeops Tests

    test(`"frodo idm import -AD ${forgeopsIdmExportDirectory} -m forgeops -y": Should import all config from the directory '${forgeopsIdmExportDirectory}'.`, async () => {
        const CMD = `frodo idm import -AD ${forgeopsIdmExportDirectory} -m forgeops -y`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_AD_m' } });
    });

    test(`"frodo idm import -f ${forgeopsIdmExportDirectory}/endpoint/Groovy/Groovy.idm.json -m forgeops": Should import idm configuration 'endpoint/Groovy'.`, async () => {
        const CMD = `frodo idm import -f ${forgeopsIdmExportDirectory}/endpoint/Groovy/Groovy.idm.json -m forgeops`;
        await testSuccess(CMD, forgeopsEnv);
    });

    test(`"frodo idm import --file ${forgeopsExportDirectory}/global/sync/sync.idm.json -m forgeops -y": Should import idm configuration 'sync'.`, async () => {
        const CMD = `frodo idm import --file ${forgeopsExportDirectory}/global/sync/sync.idm.json -m forgeops -y`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_file_m' } });
    });

    test(`"frodo idm import -f ${forgeopsIdmExportDirectory}/managed/managed.idm.json --type forgeops -y": Should import idm configuration 'managed'.`, async () => {
        const CMD = `frodo idm import -f ${forgeopsIdmExportDirectory}/managed/managed.idm.json --type forgeops -y`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_f_type' } });
    });

    test(`"frodo idm import -i endpoint/Groovy -f ${forgeopsIdmExportDirectory}/endpoint/Groovy/Groovy.idm.json -m forgeops": Should import idm configuration 'endpoint/Groovy'.`, async () => {
        const CMD = `frodo idm import -i endpoint/Groovy -f ${forgeopsIdmExportDirectory}/endpoint/Groovy/Groovy.idm.json -m forgeops`;
        await testSuccess(CMD, forgeopsEnv);
    });

    test(`"frodo idm import --entity-id sync -f ${forgeopsExportDirectory}/global/sync/sync.idm.json -m forgeops -y": Should import idm configuration 'sync'.`, async () => {
        const CMD = `frodo idm import --entity-id sync -f ${forgeopsExportDirectory}/global/sync/sync.idm.json -m forgeops -y`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_entity-id_f_m' } });
    });

    test(`"frodo idm import -i managed -f ${forgeopsIdmExportDirectory}/managed/managed.idm.json --type forgeops -y": Should import idm configuration 'managed'.`, async () => {
        const CMD = `frodo idm import -i managed -f ${forgeopsIdmExportDirectory}/managed/managed.idm.json --type forgeops -y`;
        await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_i_f_type' } });
    });
});
