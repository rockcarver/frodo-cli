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
  isNeverSavedOption,
  readDefaultsStore,
  saveCommandDefaults,
  setDefaultsBaseDirForTests,
  writeDefaultsStore,
} from '../../src/utils/interactive/DefaultsStore.ts';
import { isSecretOption } from '../../src/utils/interactive/SecretOptions.ts';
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
 *
 * More attributes are held to the same rule although they answer no question:
 * the options that change what a run does to a tenant or to its connection, or
 * what it shows of a secret (https://github.com/rockcarver/frodo-cli/issues/1673
 * and https://github.com/rockcarver/frodo-cli/issues/1769). They are the rows
 * of TENANT_EFFECT below, one row for each, so that a reviewer reads what a
 * saved one would do and which spellings and commands there are today. Those
 * attributes themselves are never suspects: the table is where a
 * new spelling of one of them is noticed (a spelling that is not in its row
 * fails the test). The word list finds other options that read like them.
 *
 * KNOWN LIMIT of NOT_A_BYPASS: it is by SPELLING, not by spelling and
 * description. `-a, --all` is declared by 118 commands with 109 different
 * descriptions today, so a description that reads like a bypass on an
 * allow-listed spelling is not seen. A reviewer reads the description of a new
 * command that declares an old spelling; this test cannot.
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

/**
 * The options that change what a run does to a tenant or to its connection,
 * one row each: the attribute name (what the store keys by), the spellings
 * that carry it, what a saved one would do, and the commands that declare it
 * (`many` = a shared option of the command tree, counted at least `atLeast`
 * times; a list = exactly these commands). A new command that declares one of
 * the attributes with a spelling that is not in its row, or outside the list
 * of its row, fails the test, which is where a reviewer is asked whether the
 * new command belongs in the rule. They are never saved either way.
 */
const TENANT_EFFECT = [
  {
    attribute: 'insecure',
    spellings: ['-k, --insecure'],
    why: 'turns off the check of the TLS certificate of the tenant for every run of the command',
    many: { atLeast: 390 },
  },
  {
    attribute: 'allowInsecure',
    spellings: ['--allow-insecure'],
    why: 'writes the same switch to a connection profile, so that every later login of the profile skips the check',
    commands: ['frodo conn set'],
  },
  {
    attribute: 'allowLocalMasterKey',
    spellings: ['--allow-local-master-key'],
    why: 'saves the credentials of an upper environment next to the master key that encrypts them, and records that in the connection',
    commands: [
      'frodo conn save',
      'frodo conn set',
      'frodo conn service-account add',
      'frodo debug all',
      'frodo debug journey',
      'frodo debug oauth',
      'frodo debug saml',
      'frodo debug sync',
      'frodo log fetch',
      'frodo log key create',
      'frodo log list',
      'frodo log tail',
      'frodo login',
    ],
  },
  {
    attribute: 'requirePqc',
    spellings: ['--require-pqc'],
    why: 'refuses every server and proxy that cannot do the post-quantum key exchange, on every later run of the command',
    many: { atLeast: 390 },
  },
  {
    attribute: 'dcc',
    spellings: ['--dcc'],
    why: 'sends every later write to static configuration to whatever Direct Configuration Control session the tenant has open',
    many: { atLeast: 390 },
  },
  {
    attribute: 'allowFailures',
    spellings: ['--allow-failures'],
    why: 'makes the exit code 0 for operations that failed, so that a script does not see the failure',
    many: { atLeast: 150 },
  },
  {
    attribute: 'allowUnauthenticated',
    spellings: ['--allow-unauthenticated'],
    why: 'binds a non-loopback host without a token, so that anything that reaches the port drives the tenant',
    commands: ['frodo mcp server start'],
  },
  {
    attribute: 'llt',
    spellings: ['--llt'],
    why: 'creates a long-lived token and stores it in a secret',
    commands: ['frodo admin create-oauth2-client-with-admin-privileges'],
  },
  {
    attribute: 'clean',
    spellings: ['--clean'],
    why: 'removes what the command does not write; the imports ask before it, `config pull journeys` asks nothing',
    commands: [
      'frodo config import',
      'frodo config pull journeys',
      'frodo service import',
    ],
  },
  {
    attribute: 'deep',
    spellings: ['--deep', '--no-deep'],
    why: 'changes how much a delete removes: --deep deletes the mappings of a connector or the node artifacts of a journey, and --no-deep (the same attribute) leaves what an application owns behind',
    commands: [
      'frodo app delete',
      'frodo connector delete',
      'frodo journey delete',
      'frodo service cors delete',
    ],
  },
  {
    attribute: 'prune',
    spellings: ['--prune'],
    why: 'deletes secret versions for good, or drops the records of a baseline',
    commands: ['frodo config push secrets', 'frodo security baseline update'],
  },
  {
    attribute: 'rotateSecret',
    spellings: ['--rotate-secret'],
    why: 'writes a new client secret on every run, and the proxy fails until it is applied',
    commands: ['frodo idm remote-proxy setup'],
  },
  {
    attribute: 'reUuid',
    spellings: ['--re-uuid'],
    why: 'creates duplicate objects on every import',
    commands: [
      'frodo journey import',
      'frodo node import',
      'frodo script import',
    ],
  },
  {
    attribute: 'reUuidScripts',
    spellings: ['--re-uuid-scripts'],
    why: 'creates duplicate scripts on every import',
    commands: ['frodo config import'],
  },
  {
    attribute: 'reUuidJourneys',
    spellings: ['--re-uuid-journeys'],
    why: 'creates new journey nodes on every import',
    commands: ['frodo config import'],
  },
  {
    attribute: 'reUuidCustomNodes',
    spellings: ['--re-uuid-custom-nodes'],
    why: 'creates duplicate custom nodes on every import',
    commands: ['frodo config import'],
  },
  {
    attribute: 'repair',
    spellings: ['--repair'],
    why: 'writes to the tenant when the command was run to look at it',
    commands: ['frodo feature validate'],
  },
  {
    attribute: 'validate',
    spellings: ['--no-validate'],
    why: 'skips the check before every write of the command',
    commands: [
      'frodo config import',
      'frodo config push journeys',
      'frodo conn save',
      'frodo conn set',
      'frodo conn service-account add',
      'frodo journey import',
    ],
  },
  {
    attribute: 'notValidate',
    spellings: ['--not-validate'],
    why: 'writes a relationship without the check of its target',
    commands: [
      'frodo idm schema relationship create',
      'frodo idm schema relationship update',
    ],
  },
  {
    attribute: 'includeActiveValues',
    spellings: ['--include-active-values'],
    why: 'puts secret values into an export file, or writes the ones of a file to the tenant',
    commands: [
      'frodo config export',
      'frodo config import',
      'frodo esv secret export',
      'frodo esv secret import',
    ],
  },
  {
    attribute: 'env',
    spellings: ['-E, --env <key=value>'],
    why: 'fills placeholders of what is written with a value of an earlier run, which may be a secret',
    many: { atLeast: 390 },
  },
  {
    attribute: 'envFile',
    spellings: ['--env-file <file>'],
    why: 'fills placeholders of what is written from a file that an earlier run named',
    many: { atLeast: 390 },
  },
  {
    attribute: 'forceUpdate',
    spellings: ['-F, --force-update'],
    why: 'writes every object again although nothing changed',
    many: { atLeast: 390 },
  },
  {
    attribute: 'showSecrets',
    spellings: ['--show-secrets'],
    why: 'prints passwords, secrets, tokens and private keys, or hands them to an AI client',
    commands: [
      'frodo conn describe',
      'frodo conn service-account describe',
      'frodo info',
      'frodo mcp server start',
    ],
  },
  {
    attribute: 'allowedHosts',
    spellings: ['--allowed-hosts <host...>'],
    why: 'widens the hosts that the HTTP server answers to',
    commands: ['frodo mcp server start'],
  },
  {
    attribute: 'externalIdpIssuer',
    spellings: ['--external-idp-issuer <url>'],
    why: 'lets the tokens of a third party open the server',
    commands: ['frodo mcp server start'],
  },
];
const TENANT_EFFECT_ATTRIBUTES = TENANT_EFFECT.map((row) => row.attribute);
/** Every attribute of the rule, the three confirmations and the ones of the table. */
const NEVER_SAVED = [...BYPASS, ...TENANT_EFFECT_ATTRIBUTES];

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
  /confirm|prompt|skip|ignor|assum|unattended|non-?interactive|yes|force|approve|accept|auto|batch|insecure|failures|unauthenticated|llt|clean|deep/i;

/** The options of `commands` that read like they answer a question, apart from the ones of the rule. */
function suspects(commands) {
  return commands.flatMap((command) =>
    command.options
      .filter(
        (option) =>
          !NEVER_SAVED.includes(option.attributeName()) &&
          (DESCRIPTION_WORDS.test(option.description ?? '') ||
            FLAG_WORDS.test(option.flags) ||
            (option.long ?? '').startsWith('--no-'))
      )
      .map((option) => ({ command, option }))
  );
}

/**
 * The suspects of `commands` that NOT_A_BYPASS does not explain, as `command flags`. The one place that
 * looks the spelling up, for the real tree and for the commands that do not exist: the lookup is by
 * the WHOLE spelling, so a spelling that only contains an allow-listed one explains nothing.
 */
function unexplained(commands) {
  return suspects(commands)
    .filter(({ option }) => !Object.hasOwn(NOT_A_BYPASS, option.flags))
    .map(({ command, option }) => `${fullName(command)} ${option.flags}`);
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
  '--force-login-as-user':
    'which credential the login uses: it answers no question',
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
  '--llt-scope <scope>':
    'a value of --llt: it applies only with --llt, which is never saved',
  '--llt-esv <esv>':
    'a value of --llt: it applies only with --llt, which is never saved',
  '--llt-ttl <ttl>':
    'a value of --llt: it applies only with --llt, which is never saved',
  '--no-llt-esv': 'where a token goes',
  '--no-log-api': 'what a created client gets',
  '--no-sa': 'what a created client gets',
  '--no-save': 'what a command writes',
  '--no-use-in-placeholders': 'a secret property',
  '--full':
    'locks, runs and unlocks in one command; the question about encrypted secrets is still asked',
  '--level <level>':
    'names the mitigation level, which is input and no consent: the change is still asked about, and it is never saved',
  '--realm-only': 'narrows what a delete visits',
  '--skipped': 'a display switch',
  '-a, --all':
    'selects every object; the guard of a delete still asks (the description of one of its commands says "skipped")',
  '-i, --app-id <id>':
    'names the object: a delete of a named object is not asked about by design',
  '-n, --app-name <name>':
    'names the object: a delete of a named object is not asked about by design',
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
    // 67 declare it today (66 as `-y, --yes`, `login setup` as `--yes`)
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

  describe('the options that change what a run does to a tenant or its connection (the rows of TENANT_EFFECT)', () => {
    const declaring = (attribute) =>
      rows.filter((r) => r.attribute === attribute);

    it('has one row for each attribute, with what a saved one would do', () => {
      expect(TENANT_EFFECT_ATTRIBUTES).toEqual([
        'insecure',
        'allowInsecure',
        'allowLocalMasterKey',
        'requirePqc',
        'dcc',
        'allowFailures',
        'allowUnauthenticated',
        'llt',
        'clean',
        'deep',
        'prune',
        'rotateSecret',
        'reUuid',
        'reUuidScripts',
        'reUuidJourneys',
        'reUuidCustomNodes',
        'repair',
        'validate',
        'notValidate',
        'includeActiveValues',
        'env',
        'envFile',
        'forceUpdate',
        'showSecrets',
        'allowedHosts',
        'externalIdpIssuer',
      ]);
      expect(new Set(TENANT_EFFECT_ATTRIBUTES).size).toBe(
        TENANT_EFFECT_ATTRIBUTES.length
      );
      for (const row of TENANT_EFFECT) {
        expect(row.why.length).toBeGreaterThan(20);
        expect(row.spellings.length).toBeGreaterThan(0);
        expect(BYPASS).not.toContain(row.attribute);
        // a row names its commands, or says that the option is shared by many
        expect(Boolean(row.commands) !== Boolean(row.many)).toBe(true);
      }
    });

    it.each(TENANT_EFFECT.map((row) => [row.attribute, row]))(
      '%s is declared only with the spellings of its row, by the commands of its row',
      (_attribute, row) => {
        const found = declaring(row.attribute);
        // the walk found it, so that the checks of the rule cannot run over nothing
        expect(found.length).toBeGreaterThan(0);
        expect(
          found
            .filter((r) => !row.spellings.includes(r.option.flags))
            .map((r) => r.id)
        ).toEqual([]);
        // every spelling of the row is declared by somebody
        for (const spelling of row.spellings) {
          expect(found.some((r) => r.option.flags === spelling)).toBe(true);
        }
        const commands = found.map((r) => fullName(r.command)).filter(unique);
        if (row.commands) {
          expect(commands.sort()).toEqual([...row.commands].sort());
        } else {
          expect(commands.length).toBeGreaterThanOrEqual(row.many.atLeast);
        }
      }
    );

    it('every option with a long spelling of a row has the attribute of that row, so that no twin escapes by another name', () => {
      const attributeOf = new Map(
        TENANT_EFFECT.flatMap((row) =>
          row.spellings.map((spelling) => [
            spelling.split(', ').pop(),
            row.attribute,
          ])
        )
      );
      const failures = [];
      for (const { option, attribute, id } of rows) {
        const expected = attributeOf.get(option.long);
        if (expected && expected !== attribute) {
          failures.push(`${id}: ${attribute}, not ${expected}`);
        }
      }
      expect(failures).toEqual([]);
    });

    it('--insecure is -k on every command that declares it, and is declared by every command that logs in', () => {
      const insecure = declaring('insecure');
      expect(insecure.every((r) => r.option.short === '-k')).toBe(true);
      expect(
        insecure.some((r) => r.id === 'frodo journey list -k, --insecure')
      ).toBe(true);
    });

    it('a saved one never leaves the store as an active default: the editor writes the others of the save', () => {
      for (const row of TENANT_EFFECT) {
        const { command, attribute } = declaring(row.attribute)[0];
        // an ordinary option of the same command: not one of the rule, no secret, not marked as never saved
        const other = command.options
          .filter(
            (option) => !isSecretOption(option) && !isNeverSavedOption(option)
          )
          .map((option) => option.attributeName())
          .find((name) => !NEVER_SAVED.includes(name));
        fs.rmSync(getDefaultsPath(), { force: true });
        const written = saveCommandDefaults(command, {
          [attribute]: true,
          [other]: true,
        });
        expect(written).toEqual([other]);
        writeDefaultsStore({
          [commandStoreKey(command)]: { [attribute]: true, [other]: true },
        });
        expect(applicableCommandDefaults(command)).toEqual({ [other]: true });
      }
    });
  });

  describe('the options that read like one, with another name', () => {
    it('are each listed in NOT_A_BYPASS with why they answer nothing, or carry a name of the rule', () => {
      expect(unexplained(rows.map((r) => r.command).filter(unique))).toEqual(
        []
      );
    });

    it('a spelling that the list holds explains an option, and the new flag words find what they were added for', () => {
      const found = suspects(rows.map((r) => r.command).filter(unique)).map(
        ({ option }) => option.flags
      );
      // the real tree holds options that match the words force, auto and accept, and the list explains them
      const flags = '--force-login-as-user';
      expect(found).toContain(flags);
      expect(Object.hasOwn(NOT_A_BYPASS, flags)).toBe(true);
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

    it('the flag words force, approve, accept, auto and batch catch a new option, and none of the commands that do not exist is explained', () => {
      const fake = new Command('wipe');
      const flags = [
        '--assume-yes',
        '--no-confirm',
        '--auto-approve',
        '--approve',
        '--accept-all',
        '--batch',
        '--force-all',
        '--automatic',
        '-q, --quick',
        // each holds a spelling of NOT_A_BYPASS as a part, and is another spelling: a lookup that is by
        // substring, or by prefix, would explain it
        '-p, --prompt',
        '--prompt-everything',
        '--no-cache-and-skip',
        '-x, --no-open-and-ask',
        '--save-defaults-yes',
        '--force-update-all',
        '--all-force',
      ];
      for (const one of flags) {
        fake.addOption(
          new Option(one, one === '-q, --quick' ? 'Skip the question' : 'x')
        );
      }
      expect(suspects([fake]).map(({ option }) => option.flags)).toEqual(flags);
      expect(unexplained([fake])).toEqual(
        flags.map((one) => `${fullName(fake)} ${one}`)
      );
      // the whole spelling of an allow-listed option is explained, so the lookup is not "nothing is"
      const listed = new Command('open');
      listed.addOption(new Option('--prompt', 'Opens the editor'));
      expect(suspects([listed])).toHaveLength(1);
      expect(unexplained([listed])).toEqual([]);
    });

    it('the list holds only spellings, and says why for each', () => {
      for (const [flags, why] of Object.entries(NOT_A_BYPASS)) {
        expect(flags).toMatch(/^(-\w, )?--[a-z][a-z-]*( [<[].+[>\]])?$/);
        expect(why.length).toBeGreaterThan(10);
      }
    });

    it('an allow-listed spelling covers commands with different descriptions: the limit of a list by spelling', () => {
      const all = rows.filter((r) => r.option.flags === '-a, --all');
      expect(all.length).toBeGreaterThan(100);
      expect(
        new Set(all.map((r) => r.option.description)).size
      ).toBeGreaterThan(100);
    });
  });

  describe('are never saved', () => {
    it('saveCommandDefaults writes none of them, for any command of the tree', () => {
      const failures = [];
      for (const { command, attribute, id } of rows.filter((r) =>
        NEVER_SAVED.includes(r.attribute)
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
        NEVER_SAVED.includes(r.attribute)
      )) {
        writeDefaultsStore({
          [commandStoreKey(command)]: { [attribute]: true },
        });
        if (Object.hasOwn(applicableCommandDefaults(command), attribute)) {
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
        NEVER_SAVED.includes(r.attribute)
      )) {
        for (const stale of [
          'true',
          'false',
          1,
          0,
          'yes',
          null,
          {},
          [true],
          [],
        ]) {
          writeDefaultsStore({
            [commandStoreKey(command)]: { [attribute]: stale },
          });
          if (Object.hasOwn(applicableCommandDefaults(command), attribute)) {
            failures.push(`${id} ${JSON.stringify(stale)}`);
          }
        }
      }
      expect(failures).toEqual([]);
    });
  });
});

describe('the options that change what an import writes and only what an export reads', () => {
  // by the long name: only the exports have a letter for --default
  const marked = (long) =>
    rows.filter((r) => r.option.long === long && isNeverSavedOption(r.option));
  const unmarked = (long) =>
    rows.filter((r) => r.option.long === long && !isNeverSavedOption(r.option));
  const writes = (command) =>
    command.name() === 'import' || fullName(command).includes(' push ');

  it.each(['--no-deps', '--default'])(
    '%s is never saved on an import or a push, and kept on the others',
    (long) => {
      expect(marked(long).length).toBeGreaterThan(2);
      expect(
        unmarked(long)
          .filter((r) => writes(r.command))
          .map((r) => r.id)
      ).toEqual([]);
      expect(
        marked(long)
          .filter((r) => !writes(r.command))
          .map((r) => r.id)
      ).toEqual([]);
      for (const { command, option } of marked(long)) {
        const attribute = option.attributeName();
        expect(saveCommandDefaults(command, { [attribute]: true })).toEqual([]);
        writeDefaultsStore({
          [commandStoreKey(command)]: { [attribute]: false },
        });
        expect(applicableCommandDefaults(command)).toEqual({});
        writeDefaultsStore({});
      }
    }
  );
});

describe('the options that say what the MCP server offers and who reaches it', () => {
  it.each([
    ['--policy <preset>', 'policy', 'admin'],
    ['--transport <transport>', 'transport', 'http'],
    ['--bind-host <host>', 'bindHost', '0.0.0.0'],
  ])(
    '%s of mcp server start is never saved and never applied',
    (flags, attribute, value) => {
      const found = rows.filter(
        (r) =>
          r.option.flags === flags &&
          fullName(r.command) === 'frodo mcp server start'
      );
      expect(found).toHaveLength(1);
      const { command, option } = found[0];
      expect(isNeverSavedOption(option)).toBe(true);
      expect(saveCommandDefaults(command, { [attribute]: value })).toEqual([]);
      writeDefaultsStore({
        [commandStoreKey(command)]: { [attribute]: value },
      });
      expect(applicableCommandDefaults(command)).toEqual({});
      writeDefaultsStore({});
    }
  );
});
