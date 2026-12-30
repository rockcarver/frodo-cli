import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo feature uninstall --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'feature uninstall' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
