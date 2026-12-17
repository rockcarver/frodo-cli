import { beforeAll, describe, expect, it } from '@jest/globals';
import { Command } from 'commander';
import { loadCommandTree } from '../utils/CommandExamples.js';

/**
 * A command group is named in the singular, and a plural name belongs to one
 * list command
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0070-a-command-group-is-named-in-the-singular-and-a-plural-name-is-one-list-command.md,
 * a group is singular and a plural name is one list command).
 *
 * The test cannot know what a command does, so it checks what can be seen:
 *  - a command with sub-commands (a group) has a singular name, unless it is
 *    one of the plural groups that predate the rule (PLURAL_GROUPS);
 *  - a command with a plural name and no sub-commands takes no required
 *    argument, and is either under one of the verbs of `frodo config` or named
 *    in PLURAL_LEAVES. An entry there is the decision that the command lists
 *    (or, for the few that predate the rule, why it stays): a reviewer reads it.
 *
 * A name is plural when its last word is an English plural that ends in `s`;
 * an irregular plural passes unnoticed. Aliases are not checked: a transition
 * alias keeps the old name of a renamed command.
 *
 * An entry for a command that does not exist is not an error, so that a pull
 * request that renames a command and one that touches this file can merge in
 * either order. Delete the entry of a command in the pull request that
 * renames it.
 */

/** Plural groups that predate the rule. Delete a line in the pull request that renames the group. */
const PLURAL_GROUPS = {
  settings:
    'the group of the CLI settings; whether and how it is renamed is for the maintainers to decide',
  'idm terms-and-conditions':
    'a fixed phrase that names one document type; whether and how it is renamed is for the maintainers to decide',
};

/** The leaves below these commands are named after the objects of one configuration type that the verb moves. */
const VERBS_OF_THE_CONFIG_GROUP = {
  'config pull':
    'the name of the objects of one configuration type that is pulled, not a command name of its own',
  'config push':
    'the name of the objects of one configuration type that is pushed, not a command name of its own',
  'config migrate':
    'the name of the objects of one configuration type that is migrated, not a command name of its own',
};

const VERB_PHRASE =
  'a verb phrase with a plural object, from before the rule: the verb carries the name; a new command does not copy it';

/** Plural leaves that stay, with the reason. A new plural leaf needs a new entry. */
const PLURAL_LEAVES = {
  'mcp server policies':
    'lists the policy presets; the noun has no other command',
  'mcp server profiles': 'lists the profiles; the noun has no other command',
  'mcp server skills':
    'lists the capabilities and filters the list; the noun has no other command',
  'mcp server capabilities':
    'the name that the list of capabilities is to get in place of `skills`; the noun has no other command',
  'mcp server tools':
    'lists the tools of the current policy and profile; the noun has no other command',
  'settings defaults':
    'shows the saved defaults and clears them with an option; the noun has no other command',
  'admin create-oauth2-client-with-admin-privileges': VERB_PHRASE,
  'admin generate-rfc7523-authz-grant-artefacts': VERB_PHRASE,
  'admin grant-oauth2-client-admin-privileges': VERB_PHRASE,
  'admin hide-generic-extension-attributes': VERB_PHRASE,
  'admin list-oauth2-clients-with-admin-privileges': VERB_PHRASE,
  'admin list-oauth2-clients-with-custom-privileges': VERB_PHRASE,
  'admin list-static-user-mappings': VERB_PHRASE,
  'admin revoke-oauth2-client-admin-privileges': VERB_PHRASE,
  'admin show-generic-extension-attributes': VERB_PHRASE,
};

const RULES = {
  groups: PLURAL_GROUPS,
  verbs: VERBS_OF_THE_CONFIG_GROUP,
  leaves: PLURAL_LEAVES,
};

/** Singular words that end in `s` and are not caught by the endings below. */
const SINGULAR_WORDS_ENDING_IN_S = new Set(['alias', 'cors']);

/** True when the last word of a (hyphenated) name is an English plural that ends in `s`. */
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
      if (!has(rules.groups, path))
        problems.push(
          `${path}: a command with sub-commands is named in the singular`
        );
    } else if (command.registeredArguments.some((arg) => arg.required)) {
      problems.push(
        `${path}: a plural name takes no required argument (it lists)`
      );
    } else if (
      !has(rules.verbs, command.parent ? pathOf(command.parent) : '') &&
      !has(rules.leaves, path)
    ) {
      problems.push(
        `${path}: a plural name is for a list command that is named in PLURAL_LEAVES with its reason; otherwise name it in the singular`
      );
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

  it('carry a reason in every exception of the rules', () => {
    for (const table of Object.values(RULES))
      for (const [path, reason] of Object.entries(table))
        expect([path, reason.length > 20]).toEqual([path, true]);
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
  const NONE = { groups: {}, verbs: {}, leaves: {} };
  const problemsOf = (spec, rules = NONE) =>
    namingProblems(allCommands(build(spec)), rules);

  it('accepts a singular group of singular leaves', () => {
    expect(problemsOf(['widget', 'list', 'describe'])).toEqual([]);
  });

  it('rejects a singular group renamed plural', () => {
    expect(problemsOf(['widgets', 'list', 'describe'])).toEqual([
      'widgets: a command with sub-commands is named in the singular',
    ]);
  });

  it('rejects a plural group at any depth, and names it with its path', () => {
    expect(problemsOf(['widget', ['gadgets', 'list']])).toEqual([
      'widget gadgets: a command with sub-commands is named in the singular',
    ]);
  });

  it('accepts a plural group that is named as an exception', () => {
    const groups = { widgets: 'predates the rule, not renamed yet' };
    expect(problemsOf(['widgets', 'list'], { ...NONE, groups })).toEqual([]);
  });

  it('rejects a plural leaf that is not named', () => {
    expect(problemsOf(['widget', 'gadgets'])).toEqual([
      'widget gadgets: a plural name is for a list command that is named in PLURAL_LEAVES with its reason; otherwise name it in the singular',
    ]);
  });

  it('accepts a plural leaf that is named, and one under a verb of the config group', () => {
    const rules = {
      ...NONE,
      verbs: { 'widget pull': 'the objects the verb moves' },
      leaves: { 'widget gadgets': 'lists the gadgets' },
    };
    expect(
      problemsOf(['widget', 'gadgets', ['pull', 'scripts']], rules)
    ).toEqual([]);
  });

  it('rejects a named plural leaf that gets a sub-command, such as a list leaf', () => {
    const leaves = { 'widget gadgets': 'lists the gadgets' };
    expect(
      problemsOf(['widget', ['gadgets', 'list']], { ...NONE, leaves })
    ).toEqual([
      'widget gadgets: a command with sub-commands is named in the singular',
    ]);
  });

  it('rejects a plural leaf with a required argument, named or not', () => {
    const rules = {
      ...NONE,
      leaves: { 'widget gadgets': 'lists the gadgets' },
    };
    const required = build(['widget', 'gadgets']);
    required.commands[0].argument('<id>');
    expect(namingProblems(allCommands(required), rules)).toEqual([
      'widget gadgets: a plural name takes no required argument (it lists)',
    ]);
    // an optional argument narrows the list and is fine
    const optional = build(['widget', 'gadgets']);
    optional.commands[0].argument('[filter]');
    expect(namingProblems(allCommands(optional), rules)).toEqual([]);
  });

  it('rejects a plural group below a verb of the config group', () => {
    const verbs = { 'widget pull': 'the objects the verb moves' };
    expect(
      problemsOf(['widget', ['pull', ['scripts', 'list']]], { ...NONE, verbs })
    ).toEqual([
      'widget pull scripts: a command with sub-commands is named in the singular',
    ]);
  });
});

describe('isPluralName', () => {
  it.each([
    ['policies', true],
    ['scripts', true],
    ['checks', true],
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
