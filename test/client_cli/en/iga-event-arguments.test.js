/**
 * The checks of the `frodo iga event` commands that run before the login, through
 * the real CLI and without a tenant: a command line that cannot work is refused
 * with exit code 1 and a message, before anything is sent to the host (it cannot
 * be reached: nothing here may connect). The refusal of `delete -a` without a
 * terminal is in bulk-delete-guard.test.js.
 */
import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const HOST = 'http://127.0.0.1:9/am';

async function run(command) {
  try {
    const { stdout, stderr } = await exec(`frodo ${command} ${HOST}`, {
      env: { ...process.env, FRODO_TEST: '0' },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

describe('frodo iga event import without a file', () => {
  test.each([
    ['-i 5b0f2c1e-8d4a-4e63-9a17-c3f4d2e6b8a0'],
    ['-n "Zion Onboarding"'],
    ['-a'],
  ])('"import %s" is refused: -f, --file is required', async (args) => {
    const { code, stdout, stderr } = await run(`iga event import ${args}`);

    expect(code).toBe(1);
    expect(`${stdout}${stderr}`).toContain('-f, --file required with');
    expect(`${stdout}${stderr}`).not.toMatch(/ECONNREFUSED|\bconnect\b/i);
  });

  test('"import -f file" is not refused: it goes on to the login', async () => {
    const { stdout, stderr } = await run('iga event import -f events.json');

    expect(`${stdout}${stderr}`).not.toContain('-f, --file required with');
  });
});

describe('options that cannot be combined', () => {
  test.each([
    ['delete', '-i x -n y'],
    ['delete', '-i x -a'],
    ['describe', '-i x -n y'],
    ['export', '-i x -a'],
    ['export', '-a -A'],
    ['import', '-i x -n y -f events.json'],
    ['import', '-a -A'],
  ])('"%s %s" is refused with exit code 1', async (verb, args) => {
    const { code, stderr } = await run(`iga event ${verb} ${args}`);

    expect(code).toBe(1);
    expect(stderr).toContain('cannot be used with');
    expect(stderr).not.toMatch(/ECONNREFUSED|\bconnect\b/i);
  });
});

describe('a command that needs to know what to act on', () => {
  test.each([['delete'], ['describe'], ['export'], ['import']])(
    '"%s" without -i, -n, -a, -A or -f is refused with exit code 1',
    async (verb) => {
      const { code, stdout, stderr } = await run(`iga event ${verb}`);

      expect(code).toBe(1);
      expect(`${stdout}${stderr}`).toMatch(/required|one of/i);
      expect(stderr).not.toMatch(/ECONNREFUSED|\bconnect\b/i);
    }
  );
});

// The check of the selectors of FrodoCommand refuses an empty or a blank value with one message, and names -a
// where the command has it (`describe` has none):
// https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md
// (an id selector is a plain name in every command)
const messageOf = (verb) =>
  verb === 'describe'
    ? 'The value must not be empty or blank.'
    : 'The value must not be empty or blank: an empty value never selects all objects, so use -a to select all.';

describe('an empty id or name never selects an event', () => {
  test.each([
    ['delete', '-i ""'],
    ['delete', '-n ""'],
    ['describe', '-i ""'],
    ['export', '-n ""'],
    ['import', '-i "" -f events.json'],
  ])('"%s %s" is refused with exit code 1', async (verb, args) => {
    const { code, stderr } = await run(`iga event ${verb} ${args}`);

    expect(code).toBe(1);
    expect(stderr).toContain('argument is invalid');
    expect(stderr).toContain(messageOf(verb));
    expect(stderr).not.toMatch(/ECONNREFUSED|\bconnect\b/i);
  });
});

describe('a blank id or name is refused before the login', () => {
  test.each([
    ['delete', '-i " "'],
    ['delete', '-n "  "'],
    ['describe', '-i " "'],
    ['export', '-n "  "'],
    ['import', '-i " " -f events.json'],
  ])('"%s %s" is refused with exit code 1', async (verb, args) => {
    const { code, stdout, stderr } = await run(`iga event ${verb} ${args}`);

    expect(code).toBe(1);
    expect(stderr).toContain('argument is invalid');
    expect(`${stdout}${stderr}`).toContain(messageOf(verb));
    expect(stderr).not.toMatch(/ECONNREFUSED|\bconnect\b/i);
  });
});
