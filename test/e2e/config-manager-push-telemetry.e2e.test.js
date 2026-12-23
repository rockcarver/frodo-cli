/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_c_env_env_D frodo config-manager push telemetry -c otlp --env TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=test-value --env TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=test-value -D test/e2e/exports/fr-config-manager/cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_c_n_E_E_D frodo config-manager push telemetry -c otlp -i test-otlp -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=test-value -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=test-value -D test/e2e/exports/fr-config-manager/cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_c_name_D frodo config-manager push telemetry -c splunk --exporter-id frodo-test-splunk-1 -D test/e2e/exports/fr-config-manager/cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_c_D frodo config-manager push telemetry -c splunk -D test/e2e/exports/fr-config-manager/cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_TEST_NAME=0_E_E_D frodo config-manager push telemetry -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=all-test -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=all-secret -D test/e2e/exports/fr-config-manager/cloud
*/

import { getEnv, isRecordingMode, logRecordingProgress, testFail, testSuccess, exec } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
process.env['FRODO_CONNECTION_PROFILES_PATH'] =
  './test/e2e/env/Connections.json';
const env = getEnv(c);
const isRecording = isRecordingMode();

const telemetryDir = 'test/e2e/exports/fr-config-manager/cloud';

// PingOne AIC allows only ONE log-streaming exporter configuration per
// tenant at a time (see test/e2e/README.md's telemetry note), so every
// exporter-creating test below must start from a clean slate in recording
// mode, or it collides with whatever the previous test just created.
async function resetTelemetry() {
  if (!isRecording) return;
  logRecordingProgress('Resetting telemetry exporters before next recording');
  await exec(`node test/e2e/utils/deleteAllTelemetry.cjs ${c.host}`);
}

// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
describe('frodo config-manager push telemetry', () => {
  beforeEach(resetTelemetry);

  test(`"frodo config-manager push telemetry -c otlp --env TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=test-value --env TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=test-value -D ${telemetryDir}": should import otlp telemetry by category and update placeholder values`, async () => {
    const CMD = `frodo config-manager push telemetry -c otlp --env TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=test-value --env TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=test-value  -D ${telemetryDir}`;
    await testSuccess(CMD, { ...env, env: { ...env.env, FRODO_TEST_NAME: '0_c_env_env_D' } });
  });

  test(`"frodo config-manager push telemetry -c otlp -n test-otlp -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=test-value -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=test-value -D ${telemetryDir}": should import otlp telemetry by name and update placeholder values`, async () => {
    const CMD = `frodo config-manager push telemetry -c otlp -i test-otlp -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=test-value -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=test-value -D ${telemetryDir}`;
    await testSuccess(CMD, { ...env, env: { ...env.env, FRODO_TEST_NAME: '0_c_n_E_E_D' } });
  });

  // -i is the id that the file holds (splunk/test.json holds frodo-test-splunk-1), never the name of the file. The recording of
  // this test was made with the old command (-i test) and is kept on purpose: the command sends the same one PUT, body
  // included, and the replay matches the method, the path, the query and the body of each request of /environment.
  test(`"frodo config-manager push telemetry -c splunk --exporter-id frodo-test-splunk-1 -D ${telemetryDir}": should import splunk telemetry by id`, async () => {
    const CMD = `frodo config-manager push telemetry -c splunk --exporter-id frodo-test-splunk-1 -D ${telemetryDir}`;
    await testSuccess(CMD, { ...env, env: { ...env.env, FRODO_TEST_NAME: '0_c_name_D' } });
  });

  test(`"frodo config-manager push telemetry -c splunk -D ${telemetryDir}": should import splunk telemetry by category`, async () => {
    const CMD = `frodo config-manager push telemetry -c splunk -D ${telemetryDir}`;
    await testSuccess(CMD, { ...env, env: { ...env.env, FRODO_TEST_NAME: '0_c_D' } });
  });
  // The stderr snapshot of this test was edited by hand (not re-recorded): the exporter that cannot be imported is
  // named in the error as before, and the command now imports each exporter on its own and ends with the failure
  // summary (cli records 0040 and 0041).
  test(`"frodo config-manager push telemetry -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=all-test -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=all-secret -D ${telemetryDir}": should fail to import all telemetry config`, async () => {
    const CMD = `frodo config-manager push telemetry -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=all-test -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_SECRET=all-secret -D ${telemetryDir}`;
    await testFail(CMD, { ...env, env: { ...env.env, FRODO_TEST_NAME: '0_E_E_D' } });
  });
});
