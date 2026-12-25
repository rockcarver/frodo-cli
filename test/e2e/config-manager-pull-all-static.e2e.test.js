/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_REALM=alpha FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_D frodo config-manager pull all-static -D allStaticDir1

// Cloud, all realms (no realm given, so nothing is filtered)
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_TEST_NAME=allRealms FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo config-manager pull all-static -D allStaticDir3

// ForgeOps
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_D_m frodo config-manager pull all-static -D allStaticDir2 -m forgeops
*/

import { getEnv, testExport } from './utils/TestUtils';
import { connection as c, forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
process.env['FRODO_CONNECTION_PROFILES_PATH'] =
  './test/e2e/env/Connections.json';
const env = getEnv(c);
const forgeopsEnv = getEnv(fc);

// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
describe('frodo config-manager pull all-static', () => {
  // The agent kinds with a command of their own, oauth-cimd-profiles, oauth-issuers and oauth-software-publishers, are
  // dynamic configuration: they are steps of pull all and NOT steps of pull all-static (frodo-cli#1250, #1257,
  // #1343), so none of these replays runs them and no file of an agent kind is written or compared here. A live check
  // against a development tenant (frodo-cli#1260) confirmed it: a pull all-static wrote no agents folder at all.
  // The two Cloud recordings are of a development tenant (frodo-cli#1102): both replays exit with code 0, every step
  // succeeds, and they ask for nothing that the recordings do not hold.
  test('"frodo config-manager pull all-static -D allStaticDir1": should export the all-static in fr-config-manager style"', async () => {
    const dirName = 'allStaticDir1';
    const CMD = `frodo config-manager pull all-static -D ${dirName}`;
    await testExport(CMD, { env: {...env.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: '0_D' } }, undefined, undefined, dirName, false);
  });
  test('"frodo config-manager pull all-static -D allStaticDir3": should export the all-static of all realms in fr-config-manager style"', async () => {
    const dirName = 'allStaticDir3';
    const CMD = `frodo config-manager pull all-static -D ${dirName}`;
    await testExport(CMD, { env: {...env.env, FRODO_TEST_NAME: 'allRealms' } }, undefined, undefined, dirName, false);
  });
  // The ForgeOps recording has not been made again. This replay exits with code 1 and prints a summary of the steps that
  // failed: org-privileges and password-policy.
  // The recording predates those steps, so their requests are missing ("Network error").
  // Until it is re-recorded (frodo-cli#1102), the exit code snapshot says so. Before a failed step failed
  // the command (decision record 0040) the exit code was 0, which hid it.
  // Opted in to missing recordings until the recording is made again (frodo-cli#1102): the org-privileges step now
  // tries every realm after the root realm failed (decision record 0040), and the recording holds the requests up to
  // that failure only, so the replay asks for requests that are not in it (alphaOrgPrivileges, bravoOrgPrivileges).
  // Recordings are made against the real environment, not edited. allowMissingRecordings lets the replay report them
  // instead of failing on them; the exit code and the exported files are still compared with the snapshots.
  test('"frodo config-manager pull all-static -D allStaticDir2 -m forgeops": should export the all-static in fr-config-manager style"', async () => {
    const dirName = 'allStaticDir2';
    const CMD = `frodo config-manager pull all-static -D ${dirName} -m forgeops`;
    await testExport(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_D_m' } }, undefined, undefined, dirName, false, false, true);
  });
});