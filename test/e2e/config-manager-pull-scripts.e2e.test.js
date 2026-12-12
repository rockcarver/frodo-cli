/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_D_m frodo config-manager pull scripts -D configManagerExportScriptsDir0 -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_D_p_p_m frodo config-manager pull scripts -D configManagerExportScriptsDir1 -p Scripted -p Library -m forgeops
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_REALM=alpha FRODO_HOST=https://nightly.gcp.forgeops.com/am FRODO_TEST_NAME=0_D_prefix_prefix_m frodo config-manager pull scripts -D configManagerExportScriptsDir2 --prefix OAUTH2 --prefix SAML -m forgeops
The pull of one script by name reads the list of the scripts of the realm and keeps the one that was named, so it replays the recording of the pull of all of them (FRODO_TEST_NAME=0_D_m); the recording 0_D_n_m of the old read of one script stays unused.
*/

import { getEnv, testExport } from './utils/TestUtils';
import { forgeops_connection as fc } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
process.env['FRODO_CONNECTION_PROFILES_PATH'] =
    './test/e2e/env/Connections.json';
const forgeopsEnv = getEnv(fc);

// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
describe('frodo config-manager pull scripts', () => {
    test(`"frodo config-manager pull scripts -D configManagerExportScriptsDir0 -m forgeops": should export all scripts from all realms in fr-config-manager style.`, async () => {
        const dirName = 'configManagerExportScriptsDir0';
        const CMD = `frodo config-manager pull scripts -D ${dirName} -m forgeops`;
        await testExport(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_D_m' } }, undefined, undefined, dirName, false);
    });
    test(`"frodo config-manager pull scripts -D configManagerExportScriptsDir1 -p Scripted -p Library -m forgeops": should export scripts prefixed: Scripted & Library from all realms in fr-config-manager style.`, async () => {
        const dirName = 'configManagerExportScriptsDir1';
        const CMD = `frodo config-manager pull scripts -D ${dirName} -p Scripted -p Library -m forgeops`;
        await testExport(CMD, { ...forgeopsEnv, env: { ...forgeopsEnv.env, FRODO_TEST_NAME: '0_D_p_p_m' } }, undefined, undefined, dirName, false);
    });
    test(`"frodo config-manager pull scripts -D configManagerExportScriptsDir2 --prefix OAUTH2 --prefix SAML -m forgeops": should export scripts prefixed: OAUTH2 & SAML from alpha realm in fr-config-manager style.`, async () => {
        const dirName = 'configManagerExportScriptsDir2';
        const CMD = `frodo config-manager pull scripts -D ${dirName} --prefix OAUTH2 --prefix SAML -m forgeops`;
        await testExport(CMD, { env: {...forgeopsEnv.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: '0_D_prefix_prefix_m' } }, undefined, undefined, dirName, false);
    });
    test(`"frodo config-manager pull scripts -D configManagerExportScriptsDir3 -n 'Library Script' -m forgeops": should export the script named 'Library Script' from bravo realm in fr-config-manager style.`, async () => {
        const dirName = 'configManagerExportScriptsDir3';
        const CMD = `frodo config-manager pull scripts -D ${dirName} -n 'Library Script' -m forgeops`;
        await testExport(CMD, { env: {...forgeopsEnv.env, FRODO_REALM: 'bravo', FRODO_TEST_NAME: '0_D_m' } }, undefined, undefined, dirName, false);
    });
});