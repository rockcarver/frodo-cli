import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo idm terms-and-conditions delete --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'idm terms-and-conditions delete' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
