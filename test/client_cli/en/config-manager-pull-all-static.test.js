import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo config pull all-static --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'config pull all-static' should be expected english", async () => {
    expect(stdout).toMatchSnapshot();
});

test("the full help of 'config pull all-static' names every type that is dynamic configuration and the command that pulls it", async () => {
    const { stdout: full } = await exec('frodo config pull all-static -hhh');
    expect(full.replace(/\s+/g, ' ')).toContain(
        'CIMD profiles, trusted JWT issuers, software publishers and AI agents are not part of this export (they are dynamic configuration); ' +
            'use pull all, pull oauth-cimd-profiles, pull oauth-issuers, pull oauth-software-publishers or pull aiagents.'
    );
});
