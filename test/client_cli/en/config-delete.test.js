import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo config delete --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'config delete' should be expected english", async () => {
    expect(stdout).toMatchSnapshot();
});

test("the help of 'config delete' lists the options of the whole-configuration delete and the experimental label", () => {
    expect(stdout).toContain('[Experimental]');
    for (const option of [
        '--all',
        '--static',
        '--dynamic',
        '--realm-only',
        '--global-only',
        '-d, --dry-run',
        '-y, --yes',
        '--force',
        '--reset',
        '--allow-failures',
    ]) {
        expect(stdout).toContain(option);
    }
    // the destructive options have no letter
    expect(stdout).not.toMatch(/-a, --all|-r, --realm-only|-f, --force/);
});

test("the help of 'config' does not list the hidden 'delete'", async () => {
    const { stdout: group } = await exec('frodo config --help');
    expect(group).not.toMatch(/^\s+delete\s/m);
});
