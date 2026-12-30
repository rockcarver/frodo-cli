import { beforeAll, describe, expect, it } from '@jest/globals';
import { Command } from 'commander';
import { loadCommandTree } from '../utils/CommandExamples.js';
import { LEGACY_LIST_COMMANDS_WITHOUT_LONG } from './ListCommandsLegacyExceptions.js';

/**
 * A command group is named in the singular, and a plural name belongs to one
 * list command. The rule is written in the Decision of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0070-a-command-group-is-named-in-the-singular-and-a-plural-name-is-one-list-command.md
 * (a group is singular and a plural name is one list command). The test guards
 * that rule on the real command tree.
 *
 * The test cannot know what a command does, so it checks what can be seen:
 *  - a command with sub-commands (a group) has a singular name, unless it is a
 *    plural group that predates the rule (PREDATE_THE_RULE.groups);
 *  - a command with a plural name and no sub-commands takes no required
 *    argument, and is a leaf under a verb of `frodo config` (it names a type),
 *    or is named in one of two tables: LIST_COMMANDS, where adding a name is
 *    the reviewed decision that the command lists, and PREDATE_THE_RULE, the
 *    names that predate the rule and are not list commands, which only shrinks.
 *
 * A name is plural when its last word ends in `s`, so an irregular or mass
 * plural passes unnoticed (none exists in the tree); there is no list of them.
 * Aliases are not checked: a transition alias keeps the old name of a renamed
 * command.
 *
 * An entry for a command that does not exist is not an error, so that a pull
 * request that renames a command and one that touches this file can merge in
 * either order. Delete the entry of a command in the pull request that renames
 * it, and add the entry of a new list command in the pull request that adds it.
 *
 * It also checks the shape of a list command, a leaf named `list` or one of
 * LIST_COMMANDS: it has `-l, --long` for its table, as it prints ids without it
 * (.github/instructions/cli-commands.instructions.md). The commands from before
 * that rule are in ListCommandsLegacyExceptions.js, which can only shrink.
 */

const RECORD =
  'https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0070-a-command-group-is-named-in-the-singular-and-a-plural-name-is-one-list-command.md#decision';

/** Plural leaves that only list. Adding one is a reviewed decision, with its reason. */
const LIST_COMMANDS = {
  'mcp server policies': 'lists the policy presets',
  'mcp server profiles': 'lists the profiles of the MCP server',
  'mcp server capabilities':
    'lists the capabilities that the MCP tools can find and run',
  'mcp server tools': 'lists the tools of the current policy and profile',
};

const VERB_PHRASE =
  'a verb phrase with a plural object, from before the rule: the verb carries the name; a new command does not copy it';

/** Plural names that predate the rule and are not list commands. This table only shrinks: delete a line when the command is renamed. */
const PREDATE_THE_RULE = {
  groups: {
    settings:
      'the group of the CLI settings, a plural group from before the rule',
    'idm terms-and-conditions':
      'a fixed phrase that names one document type, a plural group from before the rule',
  },
  leaves: {
    'settings defaults':
      'shows the saved defaults and clears them with an option; it is not a list command and stays with its group',
    'admin create-oauth2-client-with-admin-privileges': VERB_PHRASE,
    'admin generate-rfc7523-authz-grant-artefacts': VERB_PHRASE,
    'admin grant-oauth2-client-admin-privileges': VERB_PHRASE,
    'admin hide-generic-extension-attributes': VERB_PHRASE,
    'admin list-oauth2-clients-with-admin-privileges': VERB_PHRASE,
    'admin list-oauth2-clients-with-custom-privileges': VERB_PHRASE,
    'admin list-static-user-mappings': VERB_PHRASE,
    'admin revoke-oauth2-client-admin-privileges': VERB_PHRASE,
    'admin show-generic-extension-attributes': VERB_PHRASE,
  },
};

/** The leaves below these commands name a configuration type and are plural when the type is. */
const TYPE_OF_THE_CONFIG_VERBS = {
  'config pull':
    'names the configuration type that is pulled, plural when the type is, not a command name of its own',
  'config push':
    'names the configuration type that is pushed, plural when the type is, not a command name of its own',
  'config migrate':
    'names the configuration type that is migrated, plural when the type is, not a command name of its own',
};

const RULES = {
  lists: LIST_COMMANDS,
  predate: PREDATE_THE_RULE,
  verbs: TYPE_OF_THE_CONFIG_VERBS,
};

/** What a failure says: the command, the rule and where the rule is written. */
const MESSAGE = {
  group: (path) =>
    `${path}: a command with sub-commands is named in the singular (${RECORD})`,
  required: (path) =>
    `${path}: a plural name belongs to a command that lists and takes no required argument (${RECORD})`,
  leaf: (path) =>
    `${path}: a plural name belongs to one list command, which is added to LIST_COMMANDS in test/unit/CommandNames.test.js with its reason; otherwise name it in the singular (${RECORD})`,
};

/** Singular words that end in `s` and are not caught by the endings below. */
const SINGULAR_WORDS_ENDING_IN_S = new Set(['alias', 'cors']);

/** True when the last word of a (hyphenated) name ends in `s` and is not a singular word that does. */
function isPluralName(name) {
  const word = name.split('-').pop();
  return (
    word.endsWith('s') &&
    !/(ss|us|is)$/.test(word) &&
    !SINGULAR_WORDS_ENDING_IN_S.has(word)
  );
}

/** The sub-commands of a command, without the generated `help`. */
const childrenOf = (command) =>
  command.commands.filter((child) => child.name() !== 'help');

/** The command and all commands below it. */
function allCommands(command) {
  return [command, ...childrenOf(command).flatMap(allCommands)];
}

/** `mcp server policies` for the command of that name: the names from the group down. */
function pathOf(command) {
  const names = [];
  for (let c = command; c; c = c.parent) names.unshift(c.name());
  return names.join(' ');
}

/** What the rule finds wrong with the names of these commands, one line each. */
function namingProblems(commands, rules) {
  const has = (table, key) => Object.hasOwn(table, key);
  const problems = [];
  for (const command of commands) {
    if (!isPluralName(command.name())) continue;
    const path = pathOf(command);
    if (childrenOf(command).length > 0) {
      if (!has(rules.predate.groups, path)) problems.push(MESSAGE.group(path));
    } else if (command.registeredArguments.some((arg) => arg.required)) {
      problems.push(MESSAGE.required(path));
    } else if (
      !has(rules.verbs, command.parent ? pathOf(command.parent) : '') &&
      !has(rules.lists, path) &&
      !has(rules.predate.leaves, path)
    ) {
      problems.push(MESSAGE.leaf(path));
    }
  }
  return problems;
}

describe('the names of the commands in the real tree', () => {
  let commands;

  beforeAll(async () => {
    const { groups } = await loadCommandTree();
    commands = groups.flatMap(allCommands);
  });

  it('are found where the walk of the tree can see them', () => {
    // so the checks below cannot silently run over nothing
    const paths = commands.map(pathOf);
    expect(commands.length).toBeGreaterThan(300);
    expect(paths).toEqual(
      expect.arrayContaining([
        'journey list',
        'mcp server policies',
        'config pull scripts',
      ])
    );
  });

  it('give every group a singular name and every plural leaf a list command or a reason', () => {
    expect(namingProblems(commands, RULES)).toEqual([]);
  });

  it('are read as plural where the tree has plural names', () => {
    // a change of isPluralName that found none would pass the test above
    const plural = commands.filter((c) => isPluralName(c.name())).map(pathOf);
    expect(plural).toEqual(
      expect.arrayContaining([
        'mcp server policies',
        'settings',
        'config pull scripts',
      ])
    );
    expect(plural).not.toContain('journey');
    expect(plural).not.toContain('conn alias');
    expect(plural).not.toContain('service cors');
  });

  it('carry a reason in every entry of the tables', () => {
    const entries = [
      ...Object.entries(LIST_COMMANDS),
      ...Object.entries(PREDATE_THE_RULE.groups),
      ...Object.entries(PREDATE_THE_RULE.leaves),
      ...Object.entries(TYPE_OF_THE_CONFIG_VERBS),
    ];
    for (const [path, reason] of entries)
      expect([path, reason.length > 20]).toEqual([path, true]);
  });

  it('keep a name in one table only', () => {
    const names = [
      ...Object.keys(LIST_COMMANDS),
      ...Object.keys(PREDATE_THE_RULE.groups),
      ...Object.keys(PREDATE_THE_RULE.leaves),
    ];
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });
});

/** A list command: a leaf named `list`, or a plural one of LIST_COMMANDS. */
const isListCommand = (command) =>
  childrenOf(command).length === 0 &&
  (command.name() === 'list' || Object.hasOwn(LIST_COMMANDS, pathOf(command)));

const hasLong = (command) =>
  command.options.some((o) => o.short === '-l' && o.long === '--long');

describe('the list commands of the real tree', () => {
  const LEGACY_FILE = 'test/unit/ListCommandsLegacyExceptions.js';
  const legacy = LEGACY_LIST_COMMANDS_WITHOUT_LONG;
  /** Whether each list command has the option, by its path. */
  let lists;

  beforeAll(async () => {
    const { groups } = await loadCommandTree();
    lists = new Map(
      groups
        .flatMap(allCommands)
        .filter(isListCommand)
        .map((command) => [pathOf(command), hasLong(command)])
    );
  });

  it('are found where the walk of the tree can see them', () => {
    // anchors: list commands with the option, and a plural one
    expect(lists.get('journey list')).toBe(true);
    expect(lists.get('security check list')).toBe(true);
    expect(lists.get('security profile list')).toBe(true);
    expect(lists.has('mcp server policies')).toBe(true);
    expect(lists.size).toBeGreaterThan(50);
  });

  it('give every list command that is not a legacy exception -l, --long', () => {
    const missing = [...lists]
      .filter(([path, has]) => !has && !legacy.includes(path))
      .map(([path]) => path);
    if (missing.length > 0) {
      throw new Error(
        `These list commands have no "-l, --long":\n` +
          missing.map((path) => `  ${path}`).join('\n') +
          `\n\nA list command prints ids, and its table with -l, --long (see ` +
          `src/cli/_template/something-list.ts).\n` +
          `Do not add a command to ${LEGACY_FILE}: that list only shrinks.`
      );
    }
  });

  it('keep the legacy list honest', () => {
    // a line stays only while its command exists and still lacks the option
    const stale = legacy.filter((path) => lists.get(path) !== false);
    if (stale.length > 0) {
      throw new Error(
        `These commands have "-l, --long" now or no longer exist. Remove them ` +
          `from ${LEGACY_FILE}:\n` +
          stale.map((path) => `  ${path}`).join('\n')
      );
    }
    expect(legacy).toEqual([...new Set(legacy)].sort());
  });
});

describe('the check on trees built here', () => {
  /** A tree of names: an array is a group `[name, ...children]`, a string a leaf. */
  const build = (spec) => {
    const [name, ...children] = Array.isArray(spec) ? spec : [spec];
    const command = new Command(name);
    for (const child of children) command.addCommand(build(child));
    return command;
  };
  const NONE = {
    lists: {},
    predate: { groups: {}, leaves: {} },
    verbs: {},
  };
  const problemsOf = (spec, rules = NONE) =>
    namingProblems(allCommands(build(spec)), rules);

  it('accepts a singular group of singular leaves', () => {
    expect(problemsOf(['widget', 'list', 'describe'])).toEqual([]);
  });

  it('rejects a singular group renamed plural', () => {
    expect(problemsOf(['widgets', 'list', 'describe'])).toEqual([
      MESSAGE.group('widgets'),
    ]);
  });

  it('rejects a plural group at any depth, and names it with its path', () => {
    expect(problemsOf(['widget', ['gadgets', 'list']])).toEqual([
      MESSAGE.group('widget gadgets'),
    ]);
  });

  it('accepts a plural group that predates the rule', () => {
    const predate = {
      groups: { widgets: 'a plural group from before the rule' },
      leaves: {},
    };
    expect(problemsOf(['widgets', 'list'], { ...NONE, predate })).toEqual([]);
  });

  it('rejects a plural leaf that is in no table', () => {
    expect(problemsOf(['widget', 'gadgets'])).toEqual([
      MESSAGE.leaf('widget gadgets'),
    ]);
  });

  it('accepts a list command, a leaf that predates the rule and a leaf under a verb of the config group', () => {
    const rules = {
      lists: { 'widget gadgets': 'lists the gadgets' },
      predate: {
        groups: {},
        leaves: { 'widget doodads': 'a plural leaf from before the rule' },
      },
      verbs: { 'widget pull': 'names the type that is pulled' },
    };
    expect(
      problemsOf(
        ['widget', 'gadgets', 'doodads', ['pull', 'scripts', 'cors']],
        rules
      )
    ).toEqual([]);
  });

  it('rejects a list command that gets a sub-command, such as a list leaf', () => {
    const lists = { 'widget gadgets': 'lists the gadgets' };
    expect(
      problemsOf(['widget', ['gadgets', 'list']], { ...NONE, lists })
    ).toEqual([MESSAGE.group('widget gadgets')]);
  });

  it('rejects a leaf that predates the rule and gets a sub-command', () => {
    const predate = {
      groups: {},
      leaves: { 'widget doodads': 'a plural leaf from before the rule' },
    };
    expect(
      problemsOf(['widget', ['doodads', 'list']], { ...NONE, predate })
    ).toEqual([MESSAGE.group('widget doodads')]);
  });

  it('rejects a plural leaf with a required argument, listed or not', () => {
    const rules = {
      ...NONE,
      lists: { 'widget gadgets': 'lists the gadgets' },
    };
    const required = build(['widget', 'gadgets']);
    required.commands[0].argument('<id>');
    expect(namingProblems(allCommands(required), rules)).toEqual([
      MESSAGE.required('widget gadgets'),
    ]);
    // an optional argument narrows the list and is fine
    const optional = build(['widget', 'gadgets']);
    optional.commands[0].argument('[filter]');
    expect(namingProblems(allCommands(optional), rules)).toEqual([]);
  });

  it('rejects a plural group below a verb of the config group', () => {
    const verbs = { 'widget pull': 'names the type that is pulled' };
    expect(
      problemsOf(['widget', ['pull', ['scripts', 'list']]], { ...NONE, verbs })
    ).toEqual([MESSAGE.group('widget pull scripts')]);
  });

  it('sends the contributor to the record and to the list of list commands', () => {
    const [group] = problemsOf(['widgets', 'list']);
    const [leaf] = problemsOf(['widget', 'gadgets']);
    expect(group).toContain(RECORD);
    expect(leaf).toContain(RECORD);
    expect(leaf).toContain('LIST_COMMANDS');
  });
});

describe('isPluralName', () => {
  it.each([
    ['policies', true],
    ['scripts', true],
    ['checks', true],
    ['capabilities', true],
    ['terms-and-conditions', true],
    ['list-static-user-mappings', true],
    ['oauth2-agents', true],
    ['check', false],
    ['journey', false],
    ['remote-proxy', false],
    ['status', false],
    ['lock-status', false],
    ['access', false],
    ['alias', false],
    ['cors', false],
    ['analysis', false],
    ['config-manager-layout', false],
  ])('%s is plural: %s', (name, plural) => {
    expect(isPluralName(name)).toBe(plural);
  });
});
