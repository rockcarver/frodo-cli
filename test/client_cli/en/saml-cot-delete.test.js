import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo saml cot delete --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'saml cot delete' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
