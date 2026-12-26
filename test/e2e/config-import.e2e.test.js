/** See test/e2e/README.md for how to write and record e2e tests. */

/*
To update cloud exports, run these:
rm test/e2e/exports/all/all.cloud.json
rm -rf test/e2e/exports/all-separate/cloud
FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo config export -NRdaD test/e2e/exports/all -f all.cloud.json
FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo config export -NRdAD test/e2e/exports/all-separate/cloud
// Note: --include-active-values is intentionally omitted -- it would write real, live
// secret/credential values from the tenant into these committed fixture files.

To update the dedicated full-tenant re-import fixtures used by the "Cloud" describe
block's "-adf"/"-AD" tests below, run these instead. These are deliberately SEPARATE
files from all.cloud.json/all-separate/cloud above -- those two are shared fixture
input for ~30 other *-import.e2e.test.js files, and regenerating them from a live
tenant snapshot changes their content in ways that break those other tests' recorded
snapshots. The full-tenant re-import tests need a full, current snapshot of the tenant
(so that re-importing it is close to a no-op), so they get their own copy instead:
rm test/e2e/exports/all/all.cloud-full-import.json
rm -rf test/e2e/exports/all-separate/cloud-full-import
FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo config export -NRdaD test/e2e/exports/all -f all.cloud-full-import.json
FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo config export -NRdAD test/e2e/exports/all-separate/cloud-full-import

To update classic exports, ensure you have a local on-prem instance of AM with the host http://openam-frodo-dev.classic.com:8080/am, then run these:
rm test/e2e/exports/all/all.classic.json
rm -rf test/e2e/exports/all-separate/classic
FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am frodo config export -NRdaD test/e2e/exports/all -f all.classic.json
FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am frodo config export -NRdAD test/e2e/exports/all-separate/classic

To update idm exports, ensure you have a local on-prem instance of idm with the host https://nightly.gcp.forgeops.com/am, then run these:
rm test/e2e/exports/all/forgeops/all.forgeops.json
rm -rf test/e2e/exports/all-separate/forgeops
FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo config export -NRdaD test/e2e/exports/all/forgeops -f all.forgeops.json
FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am frodo config export -NRdAD test/e2e/exports/all-separate/forgeops

To record, run these:

// Cloud
FRODO_TEST_NAME=0_adf FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo config import -af test/e2e/exports/all/all.cloud-full-import.json --default --no-validate
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_all_clean_re-uuid-scripts_re-uuid-journeys_file_no-validate frodo config import --all --clean --re-uuid-scripts --re-uuid-journeys --file test/e2e/exports/all/all.cloud.json --no-validate
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_all-separate_clean_re-uuid-scripts_re-uuid-journeys_directory_no-validate frodo config import --all-separate --clean --re-uuid-scripts --re-uuid-journeys --directory test/e2e/exports/all-separate/cloud --no-validate
FRODO_TEST_NAME=0_AD FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo config import -AD test/e2e/exports/all-separate/cloud-full-import --no-validate
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_gf frodo config import -gf test/e2e/exports/all-separate/cloud/global/sync/sync.idm.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_file frodo config import --file test/e2e/exports/all-separate/cloud/realm/root-alpha/script/mode.script.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_all_f frodo config import --all -f test/e2e/exports/all/all.empty.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_all-separate_D frodo config import --all-separate -D nonexistant
// Cloud IGA
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_caf frodo config import -caf test/e2e/exports/all/all.iga.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_AD frodo config import -AD test/e2e/exports/all-separate/iga
// Classic
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am FRODO_TEST_NAME=0_af_default_m_no-validate frodo config import -af test/e2e/exports/all/all.classic.json --default -m classic --no-validate
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am FRODO_TEST_NAME=0_all_clean_re-uuid-scripts_re-uuid-journeys_file_type_no-validate frodo config import --all --clean --re-uuid-scripts --re-uuid-journeys --file test/e2e/exports/all/all.classic.json --type classic --no-validate
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am FRODO_TEST_NAME=0_AD_default_m_no-validate frodo config import -AD test/e2e/exports/all-separate/classic --default -m classic --no-validate
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am FRODO_TEST_NAME=0_all-separate_clean_re-uuid-scripts_re-uuid-journeys_directory_type_no-validate frodo config import --all-separate --clean --re-uuid-scripts --re-uuid-journeys --directory test/e2e/exports/all-separate/classic --type classic --no-validate
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am FRODO_TEST_NAME=0_gf_m frodo config import -gf test/e2e/exports/all-separate/classic/global/server/01.server.json -m classic
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am FRODO_TEST_NAME=0_global_file_type frodo config import --global --file test/e2e/exports/all-separate/classic/global/authenticationModules/authPushReg.authenticationModules.json --type classic
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=http://openam-frodo-dev.classic.com:8080/am FRODO_TEST_NAME=0_f_m frodo config import -f test/e2e/exports/all-separate/classic/realm/root/webhookService/Cool-Webhook.webhookService.json -m classic
// Forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_all_static_file_type frodo config import --all --static --file test/e2e/exports/all/forgeops/all.forgeops.json --type forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_all_dynamic_file_type frodo config import --all --dynamic --file test/e2e/exports/all/forgeops/all.forgeops.json --type forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_all_static_dynamic_file_type frodo config import --all --static --dynamic --file test/e2e/exports/all/forgeops/all.forgeops.json --type forgeops
*/
import {
  getEnv,
  testFail,
  testSuccess
} from './utils/TestUtils';
import { connection as c, iga_connection as ic, classic_connection as cc, forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
const cloudEnv = getEnv(c);
const igaEnv = getEnv(ic);
const classicEnv = getEnv(cc);
const forgeopsEnv = getEnv(fc);

const allDirectory = 'test/e2e/exports/all';
const allCloudFileName = 'all.cloud.json';
const allClassicFileName = 'all.classic.json';
const allForgeopsExport = 'test/e2e/exports/all/forgeops/all.forgeops.json';
const allCloudExport = `${allDirectory}/${allCloudFileName}`;
const allClassicExport = `${allDirectory}/${allClassicFileName}`;
const allSeparateCloudDirectory = `test/e2e/exports/all-separate/cloud`;
const allSeparateClassicDirectory = `test/e2e/exports/all-separate/classic`;

// Dedicated fixtures for the full-tenant re-import tests below -- kept separate
// from all.cloud.json/all-separate/cloud above, which ~30 other *-import.e2e.test.js
// files use as shared fixture input.
const allCloudFullImportFileName = 'all.cloud-full-import.json';
const allCloudFullImportExport = `${allDirectory}/${allCloudFullImportFileName}`;
const allSeparateCloudFullImportDirectory = `test/e2e/exports/all-separate/cloud-full-import`;

// Preserve the pre-validation cassette ids: --no-validate does not change HTTP traffic.
describe('frodo config import', () => {

  describe('Cloud', () => {

    // Full-tenant re-import: exports the tenant's own current config and
    // imports it right back into the same tenant. Even reimporting a
    // tenant's own data onto itself isn't fully clean -- a bounded set of
    // "already exists" conflicts (resource types, OAuth2 applications,
    // circles of trust, SAML entities) and stale frodo-lib built-in
    // default templates (SocialIdentityProviders sub-configs, the email
    // service, pushed by -a regardless of what's in the export) fail
    // validation against current Identity Cloud, so the command exits
    // non-zero overall.
    // The command now ends with the one summary of what could not be imported (cli record 0040, imports): the stderr
    // snapshot of this test was edited by hand, the summary lines added at its end (not re-recorded).
    // With frodo-lib 5.0.0-67 (lib pull 1247) the read of the SAML2 providers of the root realm, which the tenant answers with
    // 403 "This operation is not available in PingOne Advanced Identity Cloud." (recording entry GET root/realm-config/saml2),
    // throws the code OPERATION_NOT_AVAILABLE and the import skips it: the empty list that frodo-lib 5.0.0-65 returned was
    // counted as one item, so the summary says 61 items where it said 62. The count in the snapshot was edited by hand.
    // skipped until recorded again: frodo-lib 5.0.0-96 writes the sync configuration without the derived `_id` and
    // `syncAfter` (rockcarver/frodo-lib#1485), so the recorded write does not answer; the command is in the header
    test.skip(`"frodo config import -adf ${allCloudFullImportExport} --no-validate" Import everything from "${allCloudFullImportFileName}", including default scripts.`, async () => {
      // -d is gone from --default; the recording and the title keep its spelling
      const CMD = `frodo config import -af ${allCloudFullImportExport} --default --no-validate`;
      const testEnv = {
        ...cloudEnv,
        env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_adf' },
      };
      await testFail(CMD, testEnv);
    });

    // TODO: Fix test. Unable get test passing consistently, even after recording mocks (probably due to the re-uuid stuff). Skip for the meantime
    test.skip(`"frodo config import --all --clean --re-uuid-scripts --re-uuid-journeys --file ${allCloudExport} --no-validate" Import everything from "${allCloudFileName}". Clean old services, and re-uuid journeys and scripts.`, async () => {
      const CMD = `frodo config import --all --clean --re-uuid-scripts --re-uuid-journeys --file ${allCloudExport} --no-validate`;
      await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_all_clean_re-uuid-scripts_re-uuid-journeys_file_no-validate' } });
    });

    // TODO: Fix test. Unable get test passing consistently, even after recording mocks (probably due to the re-uuid stuff). Skip for the meantime
    test.skip(`"frodo config import --all-separate --clean --re-uuid-scripts --re-uuid-journeys --directory ${allSeparateCloudDirectory} --no-validate" Import everything from directory "${allSeparateCloudDirectory}". Clean old services, and re-uuid journeys and scripts.`, async () => {
      const CMD = `frodo config import --all-separate --clean --re-uuid-scripts --re-uuid-journeys --directory ${allSeparateCloudDirectory} --no-validate`;
      await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_all-separate_clean_re-uuid-scripts_re-uuid-journeys_directory_no-validate' } });
    });

    // Same full-tenant re-import as above, via the --all-separate directory
    // form instead of a single file. --include-active-values is
    // intentionally not used here -- it would write real secret values
    // into the recorded cassette.
    //
    // The expected output changed with frodo-lib 5.0.0-26: a journey that
    // fails in a bulk import used to be reported as "...the bravo realm
    // journey undefined" and now carries its name ("...journey
    // IntervieweeFullVerification"; lib commit 4bfd3d15f, "Fix failed journey
    // name in bulk import errors"). The three lines in the snapshot were
    // edited by hand for that; nothing else in the output changed.
    // The command now ends with the one summary of what could not be imported (cli record 0040, imports): the stderr
    // snapshot of this test was edited by hand, the summary lines added at its end (not re-recorded).
    // skipped until recorded again: frodo-lib 5.0.0-96 writes the sync configuration without the derived `_id` and
    // `syncAfter` (rockcarver/frodo-lib#1485), so the recorded write does not answer; the command is in the header
    test.skip(`"frodo config import -AD ${allSeparateCloudFullImportDirectory} --no-validate" Import everything from directory "${allSeparateCloudFullImportDirectory}"`, async () => {
      const CMD = `frodo config import -AD ${allSeparateCloudFullImportDirectory} --no-validate`;
      const testEnv = {
        ...cloudEnv,
        env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_AD' },
      };
      await testFail(CMD, testEnv);
    });

    // TODO: Re-record test
    test.skip(`"frodo config import -gf ${allSeparateCloudDirectory}/global/sync/sync.idm.json" Import sync.idm.json along with extracted mappings and no errors`, async () => {
      const CMD = `frodo config import -gf ${allSeparateCloudDirectory}/global/sync/sync.idm.json`;
      await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_gf' } });
    });

    test(`"frodo config import --all -f ${allDirectory}/all.empty.json" Import nothing with empty JSON file`, async () => {
      const CMD = `frodo config import --all -f ${allDirectory}/all.empty.json`;
      await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_all_f' } });
    });

    test(`"frodo config import --all-separate -D nonexistant" Import nothing with no existing directories`, async () => {
      const CMD = `frodo config import --all-separate -D nonexistant`;
      await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_all-separate_D' } });
    });

  });

  // Cloud IGA Tests
  describe('IGA', () => {
    // TODO: Record tests (unable to get these passing after recording due to missing recordings, seems like polly is failing to save certain requests)
    test.skip(`"frodo config import -caf test/e2e/exports/all/all.iga.json": Should import all IGA configuration from single file, with only custom request types imported`, async () => {
      const CMD = `frodo config import -caf test/e2e/exports/all/all.iga.json`;
      await testSuccess(CMD, { ...igaEnv, env: { ...igaEnv.env, FRODO_TEST_NAME: '0_caf' } });
    });
    // TODO: Record tests (unable to get these passing after recording due to missing recordings, seems like polly is failing to save certain requests)
    test.skip(`"frodo config import -AD test/e2e/exports/all-separate/iga": Should import all IGA configuration from separate files`, async () => {
      const CMD = `frodo config import -AD test/e2e/exports/all-separate/iga`;
      await testSuccess(CMD, { ...igaEnv, env: { ...igaEnv.env, FRODO_TEST_NAME: '0_AD' } });
    });
  });

  // Classic Env Tests
  describe('Classic', () => {
    // TODO: Re-record test
    test.skip(`"frodo config import -adf ${allClassicExport} -m classic --no-validate" Import everything from "${allClassicFileName}", including default scripts.`, async () => {
      const CMD = `frodo config import -af ${allClassicExport} --default -m classic --no-validate`;
      await testFail(CMD, { ...classicEnv, env: { ...classicEnv.env, FRODO_TEST_NAME: '0_af_default_m_no-validate' } });
    }, 300000);

    // TODO: Fix test. Unable get test passing consistently, even after recording mocks (probably due to the re-uuid stuff). Skip for the meantime
    test.skip(`"frodo config import --all --clean --re-uuid-scripts --re-uuid-journeys --file ${allClassicExport} --type classic --no-validate" Import everything from "${allClassicFileName}". Clean old services, and re-uuid journeys and scripts.`, async () => {
      const CMD = `frodo config import --all --clean --re-uuid-scripts --re-uuid-journeys --file ${allClassicExport}--type classic --no-validate`;
      await testSuccess(CMD, { ...classicEnv, env: { ...classicEnv.env, FRODO_TEST_NAME: '1_all_clean_re-uuid-scripts_re-uuid-journeys_file_no-validate' } });
    });

    // TODO: Re-record test
    test.skip(`"frodo config import -AdD ${allSeparateClassicDirectory} -m classic --no-validate" Import everything from directory "${allSeparateClassicDirectory}"`, async () => {
      const CMD = `frodo config import -AD ${allSeparateClassicDirectory} --default -m classic --no-validate`;
      await testFail(CMD, { ...classicEnv, env: { ...classicEnv.env, FRODO_TEST_NAME: '0_AD_default_m_no-validate' } });
    }, 300000);

    // TODO: Fix test. Unable get test passing consistently, even after recording mocks (probably due to the re-uuid stuff). Skip for the meantime
    test.skip(`"frodo config import --all-separate --clean --re-uuid-scripts --re-uuid-journeys --directory ${allSeparateClassicDirectory} --type classic --no-validate" Import everything from directory "${allSeparateClassicDirectory}". Clean old services, and re-uuid journeys and scripts.`, async () => {
      const CMD = `frodo config import --all-separate --clean --re-uuid-scripts --re-uuid-journeys --directory ${allSeparateClassicDirectory} --type classic --no-validate`;
      await testSuccess(CMD, { ...classicEnv, env: { ...classicEnv.env, FRODO_TEST_NAME: '0_all-separate_clean_re-uuid-scripts_re-uuid-journeys_directory_type_no-validate' } });
    });

    test(`"frodo config import -gf ${allSeparateClassicDirectory}/global/server/01.server.json -m classic" Import server 01 along with extracted properties and no errors`, async () => {
      const CMD = `frodo config import -gf ${allSeparateClassicDirectory}/global/server/01.server.json -m classic`;
      await testSuccess(CMD, { ...classicEnv, env: { ...classicEnv.env, FRODO_TEST_NAME: '0_gf_m' } });
    });

    test(`"frodo config import --global --file ${allSeparateClassicDirectory}/global/authenticationModules/authPushReg.authenticationModules.json --type classic" Fail to import authentication module due to it being read only.`, async () => {
      const CMD = `frodo config import --global --file ${allSeparateClassicDirectory}/global/authenticationModules/authPushReg.authenticationModules.json --type classic`;
      await testFail(CMD, { ...classicEnv, env: { ...classicEnv.env, FRODO_TEST_NAME: '0_global_file_type' } });
    });

    test(`"frodo config import -f ${allSeparateClassicDirectory}/realm/root/webhookService/Cool-Webhook.webhookService.json -m classic" Import the webhook service with no errors`, async () => {
      const CMD = `frodo config import -f ${allSeparateClassicDirectory}/realm/root/webhookService/Cool-Webhook.webhookService.json -m classic`;
      await testSuccess(CMD, { ...classicEnv, env: { ...classicEnv.env, FRODO_TEST_NAME: '0_f_m' } });
    });
  });
  // ForgeOps env tests
  describe('Forgeops', () => {
    // The exported services hold no secrets (they are never exported in the
    // clear), so the DataStoreService import is refused for lack of its
    // bindPassword and the command exits with 1; everything else is imported.
    // The recording replays the DataStoreService that is refused without a bindPassword. The command now ends with the one
    // summary of what could not be imported (cli record 0040, imports): the stderr snapshot of this test was edited by
    // hand, the two summary lines added at its end (not re-recorded).
    // skipped until recorded again: frodo-lib 5.0.0-96 writes the sync configuration without the derived `_id` and
    // `syncAfter` (rockcarver/frodo-lib#1485), so the recorded write does not answer; the command is in the header
    test.skip(`"frodo config import --all --static --file ${allForgeopsExport}": should import only static configurations and report that the DataStoreService needs a bindPassword.`, async () => {
      const CMD = `frodo config import --all --static --file ${allForgeopsExport} --type forgeops`;
      await testFail(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_all_static_file_type' } });
    });
    test(`"frodo config import --all --dynamic --file ${allForgeopsExport}": should import only dynamic configurations.`, async () => {
      const CMD = `frodo config import --all --dynamic --file ${allForgeopsExport} --type forgeops`;
      await testSuccess(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_all_dynamic_file_type' } });
    });
    // The recording replays the DataStoreService that is refused without a bindPassword. The command now ends with the one
    // summary of what could not be imported (cli record 0040, imports): the stderr snapshot of this test was edited by
    // hand, the two summary lines added at its end (not re-recorded).
    // skipped until recorded again: frodo-lib 5.0.0-96 writes the sync configuration without the derived `_id` and
    // `syncAfter` (rockcarver/frodo-lib#1485), so the recorded write does not answer; the command is in the header
    test.skip(`"frodo config import --all --static --dynamic --file ${allForgeopsExport}": should import both static and dynamic configurations and report that the DataStoreService needs a bindPassword.`, async () => {
      const CMD = `frodo config import --all --static --dynamic --file ${allForgeopsExport} --type forgeops`;
      await testFail(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_all_static_dynamic_file_type' } });
    });
  });
});
