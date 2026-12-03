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

test("the help of 'config delete' does not contradict itself about -y, and says at -h what a kept journey does to the exit code", () => {
    // -y: what it does, and what happens without it, in the right order
    expect(stdout.replace(/\s+/g, ' ')).toContain(
        'Do not ask for confirmation. Without -y, a terminal is asked to type the host name of the tenant, and a run without a terminal is refused unless -d is given.'
    );
    expect(stdout.replace(/\s+/g, ' ')).not.toContain(
        'With a terminal the host name of the tenant is asked to be typed'
    );
    // --allow-failures has the one shared line (record 0040); the exception is said with --force
    const flat = stdout.replace(/\s+/g, ' ');
    expect(flat).toContain(
        'Without it such an object is kept and the command exits with code 1, and --allow-failures does not change that.'
    );
    // --force acts on the two things that something can still name
    expect(flat).toContain(
        'a circle of trust that still lists a SAML provider that was not deleted (the provider stays). It acts on journeys and circles of trust only.'
    );
    expect(flat).toContain(
        'and so is every circle of trust of a realm whose SAML providers could not be read'
    );
    expect(flat).toContain(
        'A journey whose holders could not be read is kept also with --force'
    );
});

test("the full help of 'config delete' says what the examples do, and that a journey that could not be checked is kept", async () => {
    const { stdout: full } = await exec('frodo config delete -hhh');
    const flat = full.replace(/\s+/g, ' ');

    expect(flat).toContain(
        'which is required without a terminal (without -y a terminal is asked to type the host name first):'
    );
    expect(flat).not.toContain('(a terminal is asked to type the host name first)');
    expect(flat).toContain(
        'A journey whose holders could not be read is kept in the same way, also with --force'
    );
    expect(flat).toContain(
        'so the rest is deleted together with yours, and the plan says that its list of what is spared is incomplete'
    );
    expect(flat).not.toContain('may be deleted');
});

test("the help of 'config delete' says that circles of trust are deleted after the SAML providers, names the record that is proposed for it, and says that a journey of a holder that is still there is kept", async () => {
    // -h: the type is named in the line of --dynamic, in the order in which it is deleted
    expect(stdout.replace(/\s+/g, ' ')).toContain(
        'SAML providers and, after them, circles of trust'
    );
    const { stdout: full } = await exec('frodo config delete -hhh');
    const flat = full.replace(/\s+/g, ' ');
    expect(flat).toContain(
        'The circles of trust of a realm are deleted after its SAML providers, and no other command deletes them yet'
    );
    expect(flat).toContain(
        'unless --force deletes it anyway (the provider stays; the lines name the providers that the circle lists, as frodo saml cot delete does)'
    );
    expect(flat).toContain('and no circle is touched when the providers cannot be read, also with --force.');
    expect(flat).toContain('https://github.com/rockcarver/frodo-cli/pull/1617');
    expect(flat).toContain(
        'That includes a journey named by an object whose delete failed: the object is still there, so the journey is kept.'
    );
});

test("the help of 'config' does not list the hidden 'delete'", async () => {
    const { stdout: group } = await exec('frodo config --help');
    expect(group).not.toMatch(/^\s+delete\s/m);
});
