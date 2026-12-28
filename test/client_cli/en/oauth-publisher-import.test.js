import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo oauth publisher import --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'oauth publisher import' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
