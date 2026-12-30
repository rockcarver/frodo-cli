import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo email provider reset --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'email provider reset' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
