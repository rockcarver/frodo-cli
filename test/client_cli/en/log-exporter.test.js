import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo log exporter --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'log exporter' should be expected english", async () => {
  expect(stdout).toMatchSnapshot();
});
