import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo security journal list --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'security journal list' should be expected english", () => {
  expect(stdout).toMatchSnapshot();
});
