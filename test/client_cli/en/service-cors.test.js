import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo service cors --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'service cors' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
