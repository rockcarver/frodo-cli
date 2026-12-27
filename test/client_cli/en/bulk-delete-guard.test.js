/**
 * The guard of the delete commands that can remove more than the one object
 * they name (cli record 0037), through the real CLI and without a tenant. Without
 * a terminal the bulk form is refused before the login, so these runs never reach
 * the host (it cannot be reached) and the refusal is the only thing that
 * happens. A single named target and `-y` are not refused, so they go on to the
 * login and fail on the host instead.
 */
import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec);
const HOST = 'http://127.0.0.1:9/am';

// [command, the bulk form, a single named target (or undefined when the command has none)]
const COMMANDS = [
  ['agent ai delete', '-a', '-i x'],
  ['agent delete', '-a', '-i x'],
  ['agent gateway delete', '-a', '-i x'],
  ['agent java delete', '-a', '-i x'],
  ['agent web delete', '-a', '-i x'],
  ['aiagent delete', '-a', '-i x'],
  ['app delete', '-a', '-i x'],
  ['authz policy delete', '-a', '-i x'],
  ['authz set delete', '-a', '-i x'],
  ['authz type delete', '-a', '-i x'],
  ['config delete', '--all', undefined],
  ['connector delete', '-a', '-i x'],
  ['connector server delete', '-a', '-i x'],
  ['email template delete', '-a', '-i x'],
  ['esv secret delete', '-a', '-i x'],
  ['esv variable delete', '-a', '-i x'],
  ['idm endpoint delete', '-a', '-i x'],
  ['idm locale delete', '-a', '-i x'],
  ['idm remote-proxy delete', '-a', '-i x'],
  ['idm schedule delete', '-a', '-i x'],
  ['idm terms-and-conditions delete', '-a', '-i x'],
  ['iga event delete', '-a', '-i x'],
  ['iga scope delete', '-a', '-i x'],
  ['iga workflow delete', '-a --draft-only', '-i x --draft-only'],
  ['journey delete', '-a', '-i x'],
  ['journey prune', '', undefined],
  ['log exporter delete', '-a', '-i x'],
  ['log key delete', '-a', '-i x'],
  ['mapping delete', '-a', '-i x'],
  ['node delete', '-a', '-i x'],
  ['oauth publisher delete', '-a', '-i x'],
  ['role delete', '-a', '-i x'],
  ['saml cot delete', '-a', '-i x'],
  ['saml delete', '-a', '-i x'],
  ['script delete', '-a', '-i x'],
  ['secretstore delete', '--all', '-i x'],
  [
    'secretstore mapping delete',
    '--all --secretstore-id x --secretstore-type KeyStoreSecretStore',
    '--secretstore-id x --secretstore-type KeyStoreSecretStore -s y',
  ],
  [
    'secretstore mapping alias delete',
    '--all -i x -s y',
    '-i x -s y -a z',
  ],
  ['service cors delete', '-a', '-i x'],
  ['service delete', '-a', '-i x'],
  ['theme delete', '-a', '-i x'],
];

// the regular delete commands (a delete that can
// remove more than one object asks first and says --dry-run in its refusal:
// https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md):
// their refusal names --dry-run, and a dry run is not refused
const WITH_DRY_RUN = [
  'config delete',
  'service delete',
  'secretstore mapping delete',
  'script delete',
  'theme delete',
  'node delete',
  'email template delete',
  'esv secret delete',
  'esv variable delete',
  'connector delete',
  'connector server delete',
  'mapping delete',
  'journey delete',
  'app delete',
  'idm endpoint delete',
  'idm locale delete',
  'idm schedule delete',
  'idm terms-and-conditions delete',
  'iga event delete',
  'iga scope delete',
  'service cors delete',
  'log exporter delete',
  'oauth publisher delete',
  'role delete',
  'saml cot delete',
  'agent ai delete',
  'agent delete',
  'agent gateway delete',
  'agent java delete',
  'agent web delete',
  'aiagent delete',
  'authz policy delete',
  'authz set delete',
  'authz type delete',
  'idm remote-proxy delete',
  'iga workflow delete',
  'journey prune',
  'log key delete',
  'oauth client delete',
  'saml delete',
  'secretstore delete',
  'secretstore mapping alias delete',
];

// a named delete that goes ahead although other objects name the object
// (--force) asks like a bulk delete does: [command, the forced form]
const FORCED = [
  ['connector delete', '-i x --force'],
  ['connector server delete', '-i x --force'],
  ['mapping delete', '-i sync/x --force'],
  ['journey delete', '-i x --force'],
  ['saml cot delete', '-i x --force'],
];

async function run(command, args, extra = '') {
  try {
    const { stdout, stderr } = await exec(
      `frodo ${command} ${args} ${extra} ${HOST}`,
      { env: { ...process.env, FRODO_TEST: '0' } }
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

describe('a bulk delete without a terminal and without --yes', () => {
  test.each(COMMANDS)('"frodo %s" is refused before the login', async (command, bulk) => {
    const { code, stderr } = await run(command, bulk);

    expect(code).toBe(1);
    expect(stderr).toContain('Refusing to delete');
    expect(stderr).toContain('-y/--yes');
    // a command with a dry run names it, one without has none to name
    if (WITH_DRY_RUN.includes(command)) {
      expect(stderr).toContain('--dry-run');
    } else {
      expect(stderr).not.toContain('--dry-run');
    }
    expect(stderr).not.toMatch(/ECONNREFUSED|\bconnect\b/i);
  });
});

describe('a forced delete without a terminal, without --yes and without --dry-run', () => {
  test.each(FORCED)('"frodo %s %s" is refused before the login', async (command, forced) => {
    const { code, stderr } = await run(command, forced);

    expect(code).toBe(1);
    expect(stderr).toContain('Refusing to delete');
    // the refusal says what the forced delete does besides deleting the object
    expect(stderr).toMatch(
      /although other objects may name it|and change the server clusters that list it|and change the objects that name it|although it may list providers that exist/
    );
    expect(stderr).toContain('-y/--yes');
    expect(stderr).toContain('--dry-run');
    expect(stderr).not.toMatch(/ECONNREFUSED|\bconnect\b/i);
  });

  test.each(FORCED)('"frodo %s %s" with --yes or --dry-run goes on to the login', async (command, forced) => {
    for (const extra of ['-y', '-d']) {
      const { stderr } = await run(command, forced, extra);

      expect(stderr).not.toContain('Refusing to delete');
    }
  });
});

describe('what is not refused', () => {
  test.each(COMMANDS.filter((entry) => WITH_DRY_RUN.includes(entry[0])))(
    '"frodo %s" with --dry-run goes on to the login',
    async (command, bulk) => {
      const { stderr } = await run(command, bulk, '-d');

      expect(stderr).not.toContain('Refusing to delete');
    }
  );

  test.each(COMMANDS)('"frodo %s" with --yes goes on to the login', async (command, bulk) => {
    const { stderr } = await run(command, bulk, '-y');

    expect(stderr).not.toContain('Refusing to delete');
  });

  test.each(COMMANDS.filter((entry) => entry[2]))(
    '"frodo %s" with a single named target goes on to the login',
    async (command, _bulk, single) => {
      const { stderr } = await run(command, single);

      expect(stderr).not.toContain('Refusing to delete');
    }
  );
});

// --clean of an import deletes each service that the import holds and writes it
// again, so it asks first like a delete of many: [command, the forms that delete
// more than one service]. One named service never asks (cli record 0037).
const CLEAN = [
  ['config import', '-a -f x.json --clean'],
  ['config import', '-A -D . --clean'],
  ['config import', '-f x.json --clean'],
  ['service import', '-a -f x.json --clean'],
  ['service import', '-A -D . --clean'],
];

describe('an import with --clean without a terminal and without --yes', () => {
  test.each(CLEAN)('"frodo %s %s" is refused before the login', async (command, args) => {
    const { code, stderr } = await run(command, args);

    expect(code).toBe(1);
    expect(stderr).toContain('Refusing to delete the services of the import');
    expect(stderr).toContain('-y/--yes');
    expect(stderr).not.toMatch(/ECONNREFUSED|\bconnect\b/i);
  });

  test.each(CLEAN)('"frodo %s %s -y" goes on to the login', async (command, args) => {
    const { stderr } = await run(command, args, '-y');

    expect(stderr).not.toContain('Refusing to delete');
  });

  test.each([
    ['-i x -f x.json --clean'],
    ['-f x.json --clean'],
  ])('"frodo service import %s" names one service and never asks', async (args) => {
    const { stderr } = await run('service import', args);

    expect(stderr).not.toContain('Refusing to delete');
  });
});
