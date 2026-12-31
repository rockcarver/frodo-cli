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
        '--include <type>',
        '--allow-failures',
    ]) {
        expect(stdout).toContain(option);
    }
    // the destructive options have no letter
    expect(stdout).not.toMatch(/-a, --all|-r, --realm-only|-f, --force/);
});

test("the help of 'config delete' does not claim that a plan gives the exit code of a real run, which it cannot know", () => {
    const flat = stdout.replace(/\s+/g, ' ');
    expect(flat).not.toContain('The exit code is what a real run would give');
    expect(flat).toContain(
        'The exit code is 1 for what the plan already shows as kept or refused (an id that is not a plain name is refused in a plan as in a run); it cannot know that a delete will fail (a delete that fails, an id that the library refuses, a name that IDM cannot address), so a real run can exit 1 where the plan exits 0.'
    );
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
        'a circle of trust that still lists a provider that was not deleted, or one that is not SAML 2.0 and so cannot be looked up (the provider stays). It acts on journeys and circles of trust only, and never on the identity that the run logs in as: a journey that it names is kept also with --force.'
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

test("the help of 'config delete' says that circles of trust are deleted by 'frodo saml cot delete' and after the SAML providers by this command, names the record that is proposed for it, and says that a journey of a holder that is still there is kept", async () => {
    // -h: the type is named in the line of --dynamic, in the order in which it is deleted
    expect(stdout.replace(/\s+/g, ' ')).toContain(
        'SAML providers and, after them, circles of trust'
    );
    const { stdout: full } = await exec('frodo config delete -hhh');
    const flat = full.replace(/\s+/g, ' ');
    expect(flat).toContain(
        'The circles of trust of a realm are deleted by frodo saml cot delete and by this command, which deletes them after the SAML providers and keeps the guard of frodo saml cot delete'
    );
    expect(flat).toContain(
        '(the command can only look up SAML 2.0 providers, so a listed provider that is not SAML 2.0 counts as one that exists, and a SAML 2.0 provider that this run deletes does not), unless --force deletes it anyway (the provider stays; the lines of a circle name the providers that it lists)'
    );
    expect(flat).not.toContain('no other command deletes them');
    expect(flat).toContain('and no circle is touched when the providers cannot be read, also with --force.');
    expect(flat).toContain(
        'So is a journey that the identity the run logs in as names (an OAuth2 client or an AI agent that the run spares): it is never cleared, so the journey stays, and the exit code is 1.'
    );
    expect(flat).toContain(
        'https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0077-one-object-or-type-is-deleted-by-its-own-group-the-configuration-group-deletes-the-whole-configuration-and-what-a-reset-tenant-needs-stays-unless-it-is-named.md'
    );
    expect(flat).not.toContain('pull/1617');
    expect(flat).toContain(
        'That includes a journey named by an object whose delete failed: the object is still there, so the journey is kept.'
    );
});

test("the help of 'config' lists 'delete' as experimental", async () => {
    const { stdout: group } = await exec('frodo config --help');
    expect(group).toMatch(/^\s+delete\s+\[Experimental\]/m);
});

test("the help of 'config delete' says that the values of the ESV secrets are left in place unless --include secrets is given, and says it the same way everywhere", async () => {
    const flat = stdout.replace(/\s+/g, ' ');
    // the option: long only, one name, never saved, and what it does when the scope does not reach the secrets
    expect(stdout).toContain('--include <type>');
    expect(stdout).not.toMatch(/-[a-zA-Z], --include/);
    expect(flat).toContain('The names are secrets (the values of the ESV secrets), telemetry (the log exporters) and the guarded settings types that --reset returns to their default only when they are named');
    expect(flat).toContain('a run without --include secrets leaves them in place');
    expect(flat).toContain('A run without --include telemetry keeps the log exporters');
    expect(flat).toContain('the plan and the run say that none is deleted, and the exit code stays 0');
    expect(flat).toContain('Any other value is refused before the login, and nothing is deleted. Never saved as a default.');
    // the description of the command and the line of --dynamic say the same
    expect(flat).toContain('The values of the ESV secrets are left in place unless --include secrets is given, and the log exporters unless --include telemetry is given.');
    expect(flat).toContain('log exporters (only with --include telemetry)');
    expect(flat).toContain('environment variables and, with --include secrets, environment secrets');
    expect(flat).not.toContain('environment secrets and variables');

    const { stdout: full } = await exec('frodo config delete -hhh');
    const fullFlat = full.replace(/\s+/g, ' ');
    expect(fullFlat).toContain('and the environment variables last, followed by the environment secrets when --include secrets is given.');
    expect(fullFlat).not.toContain('the environment secrets and variables last');
    expect(fullFlat).toContain('$ frodo config delete --all --include secrets -d');
    // the example of the default run says what it leaves, not "everything"
    expect(fullFlat).toContain('Delete the whole configuration except the values of the ESV secrets and the log exporters, without asking, which is required without a terminal');
    expect(fullFlat).toContain('$ frodo config delete --all --include telemetry -d');
    expect(fullFlat).not.toContain('Delete everything');
});

test("the help of 'config delete' says what --reset does and what it does not do, and names the types as the table of the reset has them", async () => {
    const { deploymentMapReset } = await import('../../../src/ops/ConfigDeleteReset.ts');
    const flat = stdout.replace(/\s+/g, ' ');
    const table = deploymentMapReset.cloud;
    const safe = table.filter((entry) => !entry.guarded && entry.source !== 'none').map((entry) => entry.type);
    const guarded = table.filter((entry) => entry.guarded && entry.source !== 'none').map((entry) => entry.type);
    expect(safe).toHaveLength(3);
    expect(flat).toContain(`--reset alone returns the safe types (${safe.join(', ')})`);
    expect(flat).toContain(`the guarded types (${guarded.join(', ')}) are returned only when they are named as well with --include <type>`);
    expect(flat).toContain('nothing that was deleted is recreated');
    expect(flat).toContain('Identity Cloud only: on another deployment it is refused after the login, also with -d, and nothing is deleted');
    expect(flat).toContain('It never touches custom domains, admin federation, certificates, service accounts, log keys or the identity of the run');
    expect(flat).toContain('It can be combined with --force');
    // the two old sentences are gone: --reset is no longer unavailable, and --force no longer conflicts with it
    expect(flat).not.toContain('Not available yet');
    expect(flat).not.toMatch(/Cannot be used with (--force|--reset)/);
    const { stdout: full } = await exec('frodo config delete -hhh');
    expect(full.replace(/\s+/g, ' ')).toContain('$ frodo config delete --all --reset -d');
    expect(full.replace(/\s+/g, ' ')).toContain('$ frodo config delete --all --reset --include audit -d');
});
