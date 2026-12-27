import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const CMD = 'frodo config reset --help';
const { stdout } = await exec(CMD);

test("CLI help interface for 'config reset' should be expected english", async () => {
    expect(stdout).toMatchSnapshot();
});

test("the help of 'config reset' lists its options, has no option of a delete and says that it deletes nothing", () => {
    expect(stdout).toContain('[Experimental]');
    for (const option of [
        '-a, --all',
        '--realm-only',
        '--global-only',
        '-d, --dry-run',
        '-y, --yes',
        '--include <type>',
        '--allow-failures',
    ]) {
        expect(stdout).toContain(option);
    }
    // no option of a delete is listed
    expect(stdout).not.toMatch(/^\s+(--force|--static|--dynamic|--reset)\b/m);
    expect(stdout.replace(/\s+/g, ' ')).toContain('and delete nothing (--all is required)');
});

test("the help of 'config reset' says which types --all alone resets, which --include takes, and how a missing stock object ends", async () => {
    const { deploymentMapReset } = await import('../../../src/ops/ConfigDeleteReset.ts');
    const { RESET_INCLUDE_NAMES } = await import('../../../src/ops/ConfigDeleteInclude.ts');
    const { stdout: full } = await exec('frodo config reset -hhh');
    const flat = full.replace(/\s+/g, ' ');
    const table = deploymentMapReset.cloud;
    const safe = table.filter((entry) => !entry.guarded && entry.source !== 'none').map((entry) => entry.type);
    expect(flat).toContain(`--all alone resets the safe types (${safe.join(', ')})`);
    expect(flat).toContain(`The names are ${RESET_INCLUDE_NAMES.join(', ')}.`);
    expect(flat).toContain('is written only if that object is verified to exist');
    expect(flat).toContain('which --allow-failures does not forgive');
    expect(flat).toContain('A dry run (-d) changes nothing and follows --allow-failures like the run it previews.');
    expect(flat).toContain('A plan with a failure asks nothing.');
});

test("the help of 'config' lists 'reset'", async () => {
    const { stdout: group } = await exec('frodo config --help');
    expect(group).toMatch(/^\s+reset\s/m);
});
