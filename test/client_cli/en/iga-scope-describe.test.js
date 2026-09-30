import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo iga scope describe --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'iga scope describe' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
