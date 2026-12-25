/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_REALM=alpha FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_C_D frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D allDir1

// ForgeOps
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_C_D_m frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D allDir2 -m forgeops
*/


import { getEnv, testExport } from './utils/TestUtils';
import { connection as c, forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
process.env['FRODO_CONNECTION_PROFILES_PATH'] =
  './test/e2e/env/Connections.json';
const env = getEnv(c);
const forgeopsEnv = getEnv(fc);

// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
describe('frodo config-manager pull all', () => {
  // The Cloud recording is of a development tenant (frodo-cli#1102), and the replay asks for nothing that it does not
  // hold. It exits with code 1 all the same, because of what the tenant held, and the summary names the two steps that
  // failed ("2 of 40 steps failed"; a failed step fails the command, decision record 0040):
  // - oauth2-agents: 5 of the 14 agents that oauth2-agents.json lists, all of the bravo realm, cannot be read (HTTP 404).
  // - apps: each of the five mappings of the application Azure (alpha realm) is both in the sync configuration and a
  //   mapping configuration. All five are written into the application's folder from the sync configuration; only the
  //   five mapping configurations are left out (1 of 7 applications failed).
  // The exit code and the files that are written are compared with the snapshots.
  test('"frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D allDir1": should export all config in alpha realm in fr-config-manager style"', async () => {
    const dirName = 'allDir1';
    const CMD = `frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D ${dirName}`;
    await testExport(CMD, { env: {...env.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: '0_C_D' } }, undefined, undefined, dirName, false);
  });
  // The ForgeOps recording has not been made again. This replay exits with code 1 and prints a summary of the steps that
  // failed ("13 of 35 steps failed"). Until it is re-recorded (frodo-cli#1102), the exit code snapshot says so. Before a
  // failed step failed the command (decision record 0040) the exit code was 0, which hid it.
  // - org-privileges, password-policy, raw and service-objects: the recording predates those steps, so requests they
  //   make are missing ("Network error").
  // - oauth-cimd-profiles, oauth-issuers, oauth-software-publishers and aiagents: these steps are newer than the
  //   recording, so they write no file here.
  // - oauth2-agents, saml, connectors and connector-mappings: a new tree uses the application layout (decision record
  //   0042), so these steps first ask which of their objects an application owns, and the recording predates that
  //   request. A step that cannot tell leaves what depends on the answer out, which is why 23 snapshots of their files
  //   (the OAuth2 client of the root, alpha and bravo realms, the SAML providers of alpha, the connectors and the
  //   mappings) were removed from the snapshot file until it is recorded again. The other agents of the realms are still
  //   written and compared.
  // - apps: a request it makes is not in the recording either.
  // The step idm-authentication runs in this list too, after endpoints, the library's order of a pull. The recording holds one
  // GET of /openidm/config/authentication, which this step gets, so its file is compared. The raw step runs later and asks for
  // the same path (raw.json lists it): the replay has no second answer for it, so it writes no
  // raw/openidm/config/authentication.json and the snapshot of that file was removed. A tenant answers both requests. It comes
  // back when the test is recorded again (frodo-cli#1102).
  // Opted in to missing recordings until the recording is made again (frodo-cli#1102): the org-privileges step now
  // tries every realm after the root realm failed (decision record 0040), and the recording holds the requests up to
  // that failure only, so the replay asks for requests that are not in it (alphaOrgPrivileges, bravoOrgPrivileges).
  // Recordings are made against the real environment, not edited. allowMissingRecordings lets the replay report them
  // instead of failing on them; the exit code and the exported files are still compared with the snapshots.
  // The service-objects step now exports every object of service-objects.json (it used to stop at the first one
  // that was not found), so the replay also reports the queries of the 2nd and 3rd object, which the recording
  // predates, as missing recordings.
  test('"frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D allDir2 -m forgeops": should export all config in fr-config-manager style"', async () => {
    const dirName = 'allDir2';
    const CMD = `frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D ${dirName} -m forgeops`;
    await testExport(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_C_D_m' } }, undefined, undefined, dirName, false, false, true);
  });
});
