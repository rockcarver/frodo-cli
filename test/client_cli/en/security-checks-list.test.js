import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo security checks list --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'security checks list' should be expected english", () => {
  expect(stdout).toMatchSnapshot();
});
