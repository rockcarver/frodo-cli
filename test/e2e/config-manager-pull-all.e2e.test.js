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
  // hold. It exits with code 1 all the same, because of what the tenant held, and the summary names the one step that
  // failed ("1 of 41 steps failed"; a failed step fails the command, decision record 0040):
  // - apps: each of the five mappings of the application Azure (alpha realm) is both in the sync configuration and a
  //   mapping configuration. All five are written into the application's folder from the sync configuration; only the
  //   five mapping configurations are left out (1 of 7 applications failed).
  // The run is given the realm alpha (FRODO_REALM), so the entries of the bravo and root realms in the config files are
  // not used; five of the agents of the bravo realm cannot be read, which made the step of the agents fail before.
  // The exit code and the files that are written are compared with the snapshots.
  test('"frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D allDir1": should export all config in alpha realm in fr-config-manager style"', async () => {
    const dirName = 'allDir1';
    const CMD = `frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D ${dirName}`;
    await testExport(CMD, { env: {...env.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: '0_C_D' } }, undefined, undefined, dirName, false);
  });
  // The ForgeOps replay asks for nothing that its recording does not hold. It exits with code 1 because of what the
  // ForgeOps environment held, and the summary names the ten steps that failed ("10 of 36 steps failed"; decision
  // record 0040):
  // - authz-policies: the policy set test-policy-set of the root realm cannot be read (HTTP 404).
  // - email-provider and connector-servers: the environment has no such configuration (HTTP 404).
  // - internal-roles: two internal roles would get the same file name, so one of the two is not written.
  // - password-policy: none of the three realms has a password policy configuration (HTTP 404).
  // - raw: two of the three paths of raw.json answer HTTP 404 (a webhook of the alpha realm and /environment/release).
  // - service-objects: the searches for the three objects of service-objects.json answer HTTP 404.
  // - agents: 5 of 18 agents cannot be read (HTTP 404), all of the root realm.
  // - oauth-clients: the OAuth2 client testapp of each of the three realms cannot be read (HTTP 404).
  // - saml: the alpha realm has none of the four providers of saml.json. The two circles of trust are written.
  // The steps oauth-cimd-profiles, oauth-issuers, oauth-software-publishers and aiagents succeed and write no file,
  // because the environment lists no object of these kinds. It has no connector and no mapping either.
  // The exit code and the files that are written are compared with the snapshots.
  test('"frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D allDir2 -m forgeops": should export all config in fr-config-manager style"', async () => {
    const dirName = 'allDir2';
    const CMD = `frodo config-manager pull all -C test/e2e/fr-config-manager-pull-config -D ${dirName} -m forgeops`;
    await testExport(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_C_D_m' } }, undefined, undefined, dirName, false);
  });
});
