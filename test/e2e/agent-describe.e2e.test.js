/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo agent describe
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo agent describe --json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo agent describe -i banking-assistant --json
*/

import { getEnv, normalizeSnapshotText, exec, testFail } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';


process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);

describe('frodo agent describe', () => {
  test('"frodo agent describe": should describe all agents in table format', async () => {
    const CMD = 'frodo agent describe';
    const { stdout } = await exec(CMD, env);
    expect(normalizeSnapshotText(stdout)).toMatchSnapshot();
  });

  test('"frodo agent describe --json": should describe all agents in JSON format', async () => {
    const CMD = 'frodo agent describe --json';
    const { stdout } = await exec(CMD, env);
    expect(normalizeSnapshotText(stdout)).toMatchSnapshot();
  });

  // banking-assistant is an AI agent. frodo-lib 5.0.0-69 moved the AI agents out of its agent functions, so the agent
  // commands no longer find one: the command fails with "Agent not found" (frodo aiagent describe finds it). The recording
  // of the earlier run of this command serves the requests of the failing run.
  test('"frodo agent describe -i banking-assistant --json": should fail, because the agent commands do not find an AI agent any more', async () => {
    const CMD = 'frodo agent describe -i banking-assistant --json';
    await testFail(CMD, env);
  });
});
