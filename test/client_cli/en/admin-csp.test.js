import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo admin csp --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'admin csp' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
