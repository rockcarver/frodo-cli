import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import { Command, Option } from 'commander';
import {
  applicableCommandDefaults,
  commandStoreKey,
  getDefaultsPath,
  readDefaultsStore,
  saveCommandDefaults,
  setDefaultsBaseDirForTests,
  writeDefaultsStore,
} from '../../src/utils/interactive/DefaultsStore.ts';
import { fullName, loadCommandTree } from '../utils/CommandExamples.js';

/**
 * No command of the tree can save or apply a default that answers a
 * confirmation in advance (frodo-cli#1668). `-y, --yes` answers the question of
 * a delete or a replace
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md),
 * and a confirmation "asks for consent, not for missing input", so a stored
 * default cannot give it
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0047-the-interactive-prompting-framework-never-changes-a-complete-command-line-and-is-invisible-when-it-is-off.md).
 * `--force` and `-I, --ignore-encrypted-secrets` (the question that a promotion
 * asks when the platform stops for encrypted secrets, which `-y` does not
 * answer) are held to the same rule. The rule is one place, by attribute name
 * (DefaultsStore.ts), so this test walks EVERY command of the tree, the groups
 * and the stubs between them as well as the leaves, and goes through the
 * store's own functions for each option that carries one of the three names: a
 * command that is added later, with one of them, is covered without a line
 * here. An option with ANOTHER name that answers a question in advance would
 * not be: so every option whose flags or description read like that (the
 * patterns below) must either carry one of the three names or be listed in
 * NOT_A_BYPASS with a line saying why it answers nothing. What the editor does
 * with them is in SavedConfirmationBypass.pty.test.js.
 */

const unique = (value, index, all) => all.indexOf(value) === index;

/** Every command of the tree: the groups, the stubs between them and the leaves. */
function allCommands(group) {
  return [group, ...group.commands.flatMap(allCommands)];
}

/**
 * The commands that declare `--force`, with what it does there. A new one needs
 * a line in this list, which is where a reviewer asks what the option
 * overrides; it is never saved either way. `refusal` = the command refuses
 * something without it, `question` = it also makes the command ask (a forced
 * delete is asked about unless -y is given), `other` = neither.
 */
const FORCE_MEANS = {
  'frodo config delete':
    'refusal: keeps a journey that an OAuth2 client, a SAML provider or an AI agent outside the run still names; with it the journey is deleted after clearing it there, and the forced delete is asked about',
  'frodo connector delete':
    'refusal: -i of a connector that other objects still name; with it the connector is deleted and the forced delete is asked about',
  'frodo connector server delete':
    'refusal: -i of a connector server that server clusters or connectors still name; with it it is deleted and the forced delete is asked about',
  'frodo esv apply':
    'other: applies (restarts the services) when there are no updates; the question of the apply is asked unless -y is given',
  'frodo idm schema object delete':
    'refusal: a type that has records, or whose record count cannot be confirmed; with it the type is deleted and the question is asked unless -y is given',
  'frodo iga workflow delete':
    'refusal: a workflow that is associated with request types is refused by the tenant; with it it is deleted, with no question of its own for -i',
  'frodo journey delete':
    'refusal: -i of a journey that other objects still name; with it the journey is cleared there and deleted, and the forced delete is asked about',
  'frodo mapping delete':
    'refusal: -i of a mapping that other objects still name; with it the mapping is deleted and the forced delete is asked about',
  'frodo mcp server stop':
    'other: sends SIGKILL when the server has not exited after SIGTERM; no refusal and no question',
  'frodo saml cot delete':
    'refusal: -i of a circle of trust that lists providers that exist; with it the circle is deleted and the forced delete is asked about',
};

/** The attributes of the rule, spelled out here so that dropping one from DefaultsStore.ts fails. */
const BYPASS = ['yes', 'force', 'ignoreEncryptedSecrets'];

/** The two commands that declare `-I, --ignore-encrypted-secrets`. */
const IGNORE_ENCRYPTED_SECRETS_COMMANDS = [
  'frodo config promote dry-run',
  'frodo config promote run',
];

/**
 * What makes an option suspect of answering a question in advance: a word in
 * its description or its flags (confirm, prompt, ask, skip, ignore, assume,
 * unattended, non-interactive, yes), or a negated switch (`--no-*`). `-I`
 * ("Ignore encrypted secrets during promotion.") was found only by a review, so
 * the words are wide on purpose.
 */
const DESCRIPTION_WORDS =
  /confirm|prompt|\bask|\bskip|\bignor|\bassum|unattended|non-?interactive/i;
const FLAG_WORDS =
  /confirm|prompt|skip|ignor|assum|unattended|non-?interactive|yes/i;

/** The options of `commands` that read like they answer a question, apart from the ones of the rule. */
function suspects(commands) {
  return commands.flatMap((command) =>
    command.options
      .filter(
        (option) =>
          !BYPASS.includes(option.attributeName()) &&
          (DESCRIPTION_WORDS.test(option.description ?? '') ||
            FLAG_WORDS.test(option.flags) ||
            (option.long ?? '').startsWith('--no-'))
      )
      .map((option) => ({ command, option }))
  );
}

/**
 * The suspects that were read and answer no question, by their flags, each with
 * why. A new option that matches the words needs a line here, which is where a
 * reviewer asks whether it answers a question (a question that a command asks
 * is skipped by `-y`, or by the three options of the rule, nowhere else: read
 * the call sites of confirmProceed, confirmBulkDelete, checkProceed and
 * `@inquirer/confirm`). The list is by spelling: the same spelling with a new
 * description is covered by the line of its spelling.
 */
const NOT_A_BYPASS = {
  '--prompt': 'opens the editor: asks more, never less',
  '--no-prompt': 'can only close prompts: a guard then refuses',
  '--save-defaults': 'saves what the editor commits; the rule filters it',
  '--on': 'guided mode setting (frodo settings guided)',
  '--off': 'guided mode setting (frodo settings guided)',
  '--no-cache': 'token cache',
  '--no-open': 'browser launch of the login',
  '--use-realm-prefix-on-managed-objects':
    'names of managed objects; "ignored" is about the deployment type',
  '-N, --no-metadata': 'content of an export file',
  '-x, --no-extract': 'layout of an export file',
  '--no-coords': 'content of an export file',
  '--no-decode': 'content of an export file',
  '--no-deps': 'dependencies of an export or an import: no question exists',
  '--no-validate': 'validation of a journey import: a check, not a question',
  '--not-validate':
    'skips a check on a write: no question exists (a risk, listed in the pull request of #1668)',
  '--no-custom-layer-warning': 'a warning of a run, not a question',
  '--no-preferred-device-flow': 'which login a profile prefers',
  '--preferred-credential <type>': 'which credential later commands use',
  '--alias <name>': 'a name of a saved profile',
  '--login-scope <scope>': 'a value of the login',
  '--oauth-scope <scope...>': 'a value of the MCP server',
  '--registered-client-id <client-id>': 'a value of the MCP server',
  '-d, --dry-run':
    'sends nothing for any step, and so asks nothing: a dry run answers no question',
  '--no-wait': 'does not wait for the end of an apply',
  '--no-apply': 'does not apply the ESV changes: the safe direction',
  '--no-llt-esv': 'where a token goes',
  '--no-log-api': 'what a created client gets',
  '--no-sa': 'what a created client gets',
  '--no-save': 'what a command writes',
  '--no-use-in-placeholders': 'a secret property',
  '--no-deep': 'narrows a delete: no question exists for it',
  '--full':
    'locks, runs and unlocks in one command; the question about encrypted secrets is still asked',
  '--prune': 'asks first on a terminal; -y is never saved',
  '--realm-only': 'narrows what a delete visits',
  '--skipped': 'a display switch',
  '-a, --all':
    'selects every object; the guard of a delete still asks (the description of one of its commands says "skipped")',
  '-i, --app-id <id>':
    'names the object: a delete of a named object is not asked about by design',
  '-n, --app-name <name>':
    'names the object: a delete of a named object is not asked about by design',
  '-i, --journey-id <journey>': 'names the object',
  '-i, --software-publisher-id <software-publisher-id>': 'names the object',
  '--backup-dir <dir>':
    'a directory, asked for as an input: the question of the repair stays',
  '--password [password]': 'a secret option: asked for hidden, never saved',
  '--client-secret [secret]': 'a secret option: asked for hidden, never saved',
  '-s, --client-secret [secret]':
    'a secret option: asked for hidden, never saved',
  '--basic-password [secret]': 'a secret option: asked for hidden, never saved',
  '--log-api-secret [secret]': 'a secret option: asked for hidden, never saved',
};

let rows;
let home;

beforeAll(async () => {
  const { groups } = await loadCommandTree();
  rows = groups.flatMap(allCommands).flatMap((command) =>
    command.options.map((option) => ({
      command,
      option,
      attribute: option.attributeName(),
      id: `${fullName(command)} ${option.flags}`,
    }))
  );
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-bypass-defaults-'));
  setDefaultsBaseDirForTests(home);
});

afterEach(() => {
  setDefaultsBaseDirForTests(undefined);
  fs.rmSync(home, { recursive: true, force: true });
});

describe('the options that answer a confirmation in advance, in the command tree', () => {
  it('are found by the walk, so the checks below cannot run over nothing', () => {
    const yes = rows.filter((r) => r.attribute === 'yes');
    // 65 declare it today (64 as `-y, --yes`, `login setup` as `--yes`)
    expect(yes.length).toBeGreaterThanOrEqual(60);
    expect(
      yes.some((r) => r.id === 'frodo config push connector-mappings -y, --yes')
    ).toBe(true);
    expect(yes.some((r) => r.id === 'frodo saml cot delete -y, --yes')).toBe(
      true
    );
    expect(rows.filter((r) => r.attribute === 'force').length).toBe(
      Object.keys(FORCE_MEANS).length
    );
  });

  it('-I, --ignore-encrypted-secrets is declared by exactly the two promotion commands that ask about encrypted secrets', () => {
    expect(
      rows
        .filter((r) => r.attribute === 'ignoreEncryptedSecrets')
        .map((r) => `${fullName(r.command)} ${r.option.flags}`)
        .sort()
    ).toEqual(
      IGNORE_ENCRYPTED_SECRETS_COMMANDS.map(
        (command) => `${command} -I, --ignore-encrypted-secrets`
      )
    );
  });

  it('every option spelled -y or --yes has the attribute yes, and --force the attribute force', () => {
    for (const { option, attribute, id } of rows) {
      if (option.short === '-y' || option.long === '--yes') {
        expect(`${id}: ${attribute}`).toBe(`${id}: yes`);
      }
      if (option.long === '--force') {
        expect(`${id}: ${attribute}`).toBe(`${id}: force`);
      }
    }
  });

  it('--force is declared by exactly the commands that are listed here, each with what it does', () => {
    expect(
      rows
        .filter((r) => r.attribute === 'force')
        .map((r) => fullName(r.command))
        .sort()
    ).toEqual(Object.keys(FORCE_MEANS).sort());
    for (const [command, means] of Object.entries(FORCE_MEANS)) {
      expect(`${command}: ${means}`).toMatch(/: (refusal|other):/);
    }
  });

  describe('the options that read like one, with another name', () => {
    it('are each listed in NOT_A_BYPASS with why they answer nothing, or carry a name of the rule', () => {
      const unexplained = suspects(rows.map((r) => r.command).filter(unique))
        .filter(({ option }) => !(option.flags in NOT_A_BYPASS))
        .map(({ command, option }) => `${fullName(command)} ${option.flags}`);
      expect(unexplained).toEqual([]);
    });

    it('are found by the walk, and the list holds nothing that no command declares any more', () => {
      const found = new Set(
        suspects(rows.map((r) => r.command).filter(unique)).map(
          ({ option }) => option.flags
        )
      );
      expect(found.size).toBeGreaterThan(40);
      expect(
        Object.keys(NOT_A_BYPASS).filter((flags) => !found.has(flags))
      ).toEqual([]);
    });

    it('the patterns catch a new option that reads like one (the proof with commands that do not exist)', () => {
      const fake = new Command('wipe');
      for (const option of [
        new Option('--assume-yes', 'Answer yes to every question'),
        new Option('--no-confirm', 'Do not confirm'),
        new Option('--skip-confirm', 'Skip it'),
        new Option('--non-interactive', 'Run unattended'),
        new Option('-q, --quick', 'Skip the question and go on'),
        new Option('--ignore-warnings', 'Ignore warnings'),
        new Option('--yes-to-all', 'All of them'),
        new Option('--no-ask', 'Do not ask'),
        new Option('--no-checks', 'Do not run the checks'),
      ]) {
        fake.addOption(option);
      }
      // options of the rule, and ordinary ones, are not suspects
      for (const option of [
        new Option('-y, --yes', 'Do not ask'),
        new Option('--force', 'Delete although named'),
        new Option('-I, --ignore-encrypted-secrets', 'Ignore them'),
        new Option('--long', 'Long listing'),
        new Option('-n, --name <name>', 'Name of the object'),
      ]) {
        fake.addOption(option);
      }
      expect(suspects([fake]).map(({ option }) => option.flags)).toEqual([
        '--assume-yes',
        '--no-confirm',
        '--skip-confirm',
        '--non-interactive',
        '-q, --quick',
        '--ignore-warnings',
        '--yes-to-all',
        '--no-ask',
        '--no-checks',
      ]);
    });
  });

  describe('are never saved', () => {
    it('saveCommandDefaults writes none of them, for any command of the tree', () => {
      const failures = [];
      for (const { command, attribute, id } of rows.filter((r) =>
        BYPASS.includes(r.attribute)
      )) {
        fs.rmSync(getDefaultsPath(), { force: true });
        const written = saveCommandDefaults(command, {
          [attribute]: true,
        });
        const store = readDefaultsStore();
        const key = commandStoreKey(command);
        if (written.length > 0 || store[key]?.[attribute] !== undefined) {
          failures.push(id);
        }
      }
      expect(failures).toEqual([]);
    });

    it('saveCommandDefaults writes the other options of the same save', () => {
      const { command } = rows.find(
        (r) => r.id === 'frodo saml cot delete -a, --all'
      );
      expect(saveCommandDefaults(command, { yes: true, all: true })).toEqual([
        'all',
      ]);
      expect(readDefaultsStore()[commandStoreKey(command)]).toEqual({
        all: true,
      });
    });
  });

  describe('are never applied', () => {
    it('applicableCommandDefaults returns none of them, for any command of the tree, when the file holds them', () => {
      const failures = [];
      for (const { command, attribute, id } of rows.filter((r) =>
        BYPASS.includes(r.attribute)
      )) {
        writeDefaultsStore({
          [commandStoreKey(command)]: { [attribute]: true },
        });
        if (attribute in applicableCommandDefaults(command)) {
          failures.push(id);
        }
      }
      expect(failures).toEqual([]);
    });

    it('applicableCommandDefaults still returns the other options of the same entry', () => {
      const { command } = rows.find(
        (r) => r.id === 'frodo saml cot delete -a, --all'
      );
      writeDefaultsStore({
        [commandStoreKey(command)]: {
          yes: true,
          force: true,
          ignoreEncryptedSecrets: true,
          all: true,
        },
      });
      expect(applicableCommandDefaults(command)).toEqual({ all: true });
    });

    it('applicableCommandDefaults skips them whatever the stale value is, not only the boolean true', () => {
      const failures = [];
      for (const { command, attribute, id } of rows.filter((r) =>
        BYPASS.includes(r.attribute)
      )) {
        for (const stale of ['true', 1, 'yes', {}, [true]]) {
          writeDefaultsStore({
            [commandStoreKey(command)]: { [attribute]: stale },
          });
          if (attribute in applicableCommandDefaults(command)) {
            failures.push(`${id} ${JSON.stringify(stale)}`);
          }
        }
      }
      expect(failures).toEqual([]);
    });
  });
});
