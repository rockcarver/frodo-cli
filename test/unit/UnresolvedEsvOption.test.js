import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';
import { FrodoCommand } from '../../src/cli/FrodoCommand.ts';
import { ESV_PLACEHOLDER_RECOVERY_DOC } from '../../src/utils/EsvPlaceholderHint.ts';
import { isNeverSavedOption } from '../../src/utils/interactive/DefaultsStore.ts';
import { ALLOW_FAILURES_HELP } from '../../src/utils/OperationRun.ts';
import {
  ALLOW_FAILURES_ESV_SENTENCE,
  ALLOW_UNRESOLVED_ESV_HELP,
  ALLOW_UNRESOLVED_ESV_SERVER_HELP,
  ESV_PLACEHOLDER_HELP_PARAGRAPH,
} from '../../src/utils/UnresolvedEsvOption.ts';
import {
  fullName,
  loadCommandTree,
  loadLeafCommands,
} from '../utils/CommandExamples.js';

/**
 * `--allow-unresolved-esv` (core 0030, frodo-cli#1625): frodo-lib refuses to write a script text that names an
 * ESV placeholder for an ESV the tenant does not hold, and this one shared option lets a person write it anyway.
 *
 * This test checks what shows in the command tree and how the option reaches the library:
 * - exactly which commands have it (every command that can reach a library function that writes script text),
 *   and that no other command has it;
 * - that it is one flag with one help text, never saved as a default, and never `--allow-failures`;
 * - that `handleDefaultArgsAndOpts` is the one place that sets the library's switch, from the option and from
 *   nothing else;
 * - that no source file calls a library function that writes script text unless this test knows it.
 * What the commands do with it is in UnresolvedEsvFakeTenant.test.js (the real CLI against a fake tenant) and
 * what the MCP server does with it in UnresolvedEsvMcp.test.js.
 */

/** The commands that can write script text through the library, by their full names. */
const COMMANDS_WITH_THE_OPTION = [
  'frodo app import',
  'frodo authz policy import',
  'frodo authz set import',
  'frodo config import',
  'frodo config push all-static',
  'frodo config push apps',
  'frodo config push journeys',
  'frodo config push nodes',
  'frodo config push scripts',
  'frodo idp import',
  'frodo journey import',
  'frodo node import',
  'frodo oauth client import',
  'frodo saml import',
  'frodo script import',
];

/** The command that has the option for the person who starts it. */
const SERVER = 'frodo mcp server start';

const OPTION = '--allow-unresolved-esv';

let leaves = [];
let byName = new Map();

beforeAll(async () => {
  leaves = await loadLeafCommands();
  byName = new Map(leaves.map((leaf) => [fullName(leaf), leaf]));
});

const optionOf = (leaf) => leaf.options.find((o) => o.long === OPTION);

describe('which commands have --allow-unresolved-esv', () => {
  it('the commands that can write script text have it, and the MCP server has it for the person who starts it', () => {
    const have = leaves.filter(optionOf).map(fullName).sort();
    expect(have).toEqual([...COMMANDS_WITH_THE_OPTION, SERVER].sort());
  });

  it('no other command has it', () => {
    const extra = leaves
      .filter((leaf) => optionOf(leaf))
      .map(fullName)
      .filter((name) => ![...COMMANDS_WITH_THE_OPTION, SERVER].includes(name));
    expect(extra).toEqual([]);
  });

  it('is not on config push saml and config push authz-policies: they call the library with the dependencies off and no scripts, so the guard cannot fire there', () => {
    for (const name of [
      'frodo config push saml',
      'frodo config push authz-policies',
    ]) {
      const leaf = byName.get(name);
      expect({ name, option: optionOf(leaf) }).toEqual({
        name,
        option: undefined,
      });
      expect({
        name,
        text: leaf.description().includes('ESV placeholder'),
      }).toEqual({ name, text: false });
      expect(
        leaf.options.find((o) => o.long === '--allow-failures').description
      ).toBe(ALLOW_FAILURES_HELP);
    }
  });

  it('is on a command with --allow-failures: a refused script is a failed item of a run', () => {
    for (const name of COMMANDS_WITH_THE_OPTION) {
      const leaf = byName.get(name);
      expect({
        name,
        allowFailures: leaf.options.some((o) => o.long === '--allow-failures'),
      }).toEqual({ name, allowFailures: true });
    }
  });
});

describe('how --allow-unresolved-esv is declared', () => {
  it('is a plain switch: one flag, no value, no default, no environment variable', () => {
    for (const leaf of leaves.filter(optionOf)) {
      const option = optionOf(leaf);
      expect({ name: fullName(leaf), flags: option.flags }).toEqual({
        name: fullName(leaf),
        flags: OPTION,
      });
      expect(option.required).toBe(false);
      expect(option.optional).toBe(false);
      expect(option.defaultValue).toBeUndefined();
      expect(option.envVar).toBeUndefined();
      expect(option.attributeName()).toBe('allowUnresolvedEsv');
    }
  });

  it('is never saved as a default: it is a decision for one run', () => {
    for (const leaf of leaves.filter(optionOf)) {
      expect({
        name: fullName(leaf),
        neverSaved: isNeverSavedOption(optionOf(leaf)),
      }).toEqual({ name: fullName(leaf), neverSaved: true });
    }
  });

  it('has one help text on the commands that write script text, and another on the MCP server', () => {
    for (const name of COMMANDS_WITH_THE_OPTION) {
      expect(optionOf(byName.get(name)).description).toBe(
        ALLOW_UNRESOLVED_ESV_HELP
      );
    }
    expect(optionOf(byName.get(SERVER)).description).toBe(
      ALLOW_UNRESOLVED_ESV_SERVER_HELP
    );
  });

  it('the help says what the option writes, what happens without it, and that it is not --allow-failures', () => {
    expect(ALLOW_UNRESOLVED_ESV_HELP).toContain(
      'an ESV that the tenant does not hold'
    );
    expect(ALLOW_UNRESOLVED_ESV_HELP).toContain('failed item');
    expect(ALLOW_UNRESOLVED_ESV_HELP).toContain('exits with code 1');
    expect(ALLOW_UNRESOLVED_ESV_HELP).toContain('can stop AM from starting');
    expect(ALLOW_UNRESOLVED_ESV_HELP).toContain(
      'It is not --allow-failures, which only changes the exit code'
    );
    expect(ALLOW_UNRESOLVED_ESV_HELP).toContain('Never saved as a default');
  });

  it('the help of the MCP server option says that only the person who starts the server can set it', () => {
    expect(ALLOW_UNRESOLVED_ESV_SERVER_HELP).toContain(
      'Only the person who starts the server can set it: no tool call can'
    );
  });

  it('the help of --allow-failures says in one sentence that it is not the other, on the commands that have both', () => {
    for (const name of COMMANDS_WITH_THE_OPTION) {
      const allowFailures = byName
        .get(name)
        .options.find((o) => o.long === '--allow-failures');
      expect(allowFailures.description).toBe(
        `${ALLOW_FAILURES_HELP} ${ALLOW_FAILURES_ESV_SENTENCE}`
      );
    }
    expect(ALLOW_FAILURES_ESV_SENTENCE).toContain('--allow-unresolved-esv');
    expect(ALLOW_FAILURES_ESV_SENTENCE).not.toContain('\n');
  });

  it('the help of --allow-failures is untouched on the commands that cannot write script text', () => {
    const others = leaves.filter(
      (leaf) =>
        leaf.options.some((o) => o.long === '--allow-failures') &&
        !optionOf(leaf)
    );
    expect(others.length).toBeGreaterThan(100);
    for (const leaf of others) {
      expect(
        leaf.options.find((o) => o.long === '--allow-failures').description
      ).toBe(ALLOW_FAILURES_HELP);
    }
  });

  it('neither help text holds a placeholder that frodo could import, or the word "because"', () => {
    for (const text of [
      ALLOW_UNRESOLVED_ESV_HELP,
      ALLOW_UNRESOLVED_ESV_SERVER_HELP,
      ALLOW_FAILURES_ESV_SENTENCE,
    ]) {
      expect(text).not.toMatch(/&\{esv\.[A-Za-z0-9_.-]/);
      expect(text).not.toMatch(/\bbecause\b/i);
    }
  });
});

describe('writesScriptText on a command built here', () => {
  const build = (order) => {
    const command = new FrodoCommand('frodo group leaf', [], undefined, {
      local: true,
    });
    for (const step of order) command[step]();
    return command;
  };
  const optionsOf = (command) => command.options.map((o) => o.long);
  const allowFailures = (command) =>
    command.options.find((o) => o.long === '--allow-failures');

  it('adds the override and tells the two options apart, in either order', () => {
    for (const order of [
      ['multiOp', 'writesScriptText'],
      ['writesScriptText', 'multiOp'],
    ]) {
      const command = build(order);
      expect({ order, options: optionsOf(command) }).toEqual({
        order,
        options: expect.arrayContaining(['--allow-failures', OPTION]),
      });
      expect({ order, help: allowFailures(command).description }).toEqual({
        order,
        help: `${ALLOW_FAILURES_HELP} ${ALLOW_FAILURES_ESV_SENTENCE}`,
      });
    }
  });

  it('is idempotent: a second call adds nothing', () => {
    const command = build(['multiOp', 'writesScriptText', 'writesScriptText']);
    expect(optionsOf(command).filter((o) => o === OPTION)).toHaveLength(1);
  });

  it('a command that only has multiOp keeps the plain help and has no override', () => {
    const command = build(['multiOp']);
    expect(allowFailures(command).description).toBe(ALLOW_FAILURES_HELP);
    expect(optionsOf(command)).not.toContain(OPTION);
  });
});

/**
 * What each command listed itself as before it got the paragraph about ESV placeholders: its one-line text in the
 * list of its group. The paragraph goes into the description (the page of the command); the list keeps the old text.
 */
const LISTED_AS = {
  'frodo app import': 'Import applications.',
  'frodo authz policy import': 'Import authorization policies.',
  'frodo authz set import': 'Import authorization policy sets.',
  'frodo config import': 'Import the full configuration from JSON.',
  'frodo config push all-static': 'Import all static configuration.',
  'frodo config push apps':
    'Import applications, one folder per application with the objects it owns.',
  'frodo config push journeys': 'Import journeys.',
  'frodo config push nodes': 'Import custom nodes.',
  'frodo config push scripts': 'Import scripts.',
  'frodo idp import': 'Import (social) identity providers.',
  'frodo journey import': 'Import journey/tree.',
  'frodo node import': 'Import custom nodes.',
  'frodo oauth client import': 'Import OAuth2 clients.',
  'frodo saml import': 'Import SAML entity providers.',
  'frodo script import': 'Import scripts.',
};

describe('the paragraph about ESV placeholders in the help of a command that writes script text', () => {
  it('every command that has the option says it in a second paragraph of its description', () => {
    for (const name of COMMANDS_WITH_THE_OPTION) {
      const description = byName.get(name).description();
      const paragraphs = description.split('\n\n');
      expect({ name, last: paragraphs[paragraphs.length - 1] }).toEqual({
        name,
        last: ESV_PLACEHOLDER_HELP_PARAGRAPH,
      });
      expect(paragraphs.length).toBeGreaterThan(1);
    }
  });

  it('the list of the group keeps the old one-line text of each command', () => {
    expect(Object.keys(LISTED_AS).sort()).toEqual(
      [...COMMANDS_WITH_THE_OPTION].sort()
    );
    for (const [name, listed] of Object.entries(LISTED_AS)) {
      const leaf = byName.get(name);
      expect({ name, summary: leaf.summary() }).toEqual({
        name,
        summary: listed,
      });
      // what the list of its group prints, as commander renders it
      const group = leaf.parent ?? { createHelp: () => leaf.createHelp() };
      // the experimental commands of `config push` carry a label in front of the text, and a renamed one a note
      // of its old name behind it
      const listing = group
        .createHelp()
        .subcommandDescription(leaf)
        .replace(/^\[Experimental\] /, '');
      expect({ name, listing: listing.slice(0, listed.length) }).toEqual({
        name,
        listing: listed,
      });
      expect({ name, rest: listing.slice(listed.length) }).toEqual({
        name,
        rest: expect.stringMatching(/^( \((alias(es)?|formerly): [^)]+\))?$/),
      });
    }
  });

  it('the first line of the description is the old text, so that the menu of a group does not change', () => {
    for (const [name, listed] of Object.entries(LISTED_AS)) {
      const first = byName.get(name).description().split('\n')[0];
      // the long description of `config push apps` starts with its own text; the others are the listed text
      if (name !== 'frodo config push apps') {
        expect({ name, first }).toEqual({ name, first: listed });
      }
    }
  });

  it('says what is refused, that the item fails, the option that writes it anyway, and links the guide', () => {
    const text = ESV_PLACEHOLDER_HELP_PARAGRAPH;
    expect(text).toContain(
      'Script text must not name an ESV placeholder (`&{esv.<name>}`)'
    );
    expect(text).toContain('of an ESV that does not exist');
    expect(text).toContain('comments included');
    expect(text).toContain('it can stop AM from starting');
    expect(text).toContain('as a failed item');
    expect(text).toContain('--allow-unresolved-esv writes it anyway');
    expect(text).toContain(ESV_PLACEHOLDER_RECOVERY_DOC);
    expect(text).not.toMatch(/\bbecause\b/i);
    // a placeholder only as the form that names none
    expect(text.match(/&\{esv\.[^}\s]*\}?/g)).toEqual(['&{esv.<name>}']);
  });

  it('the guide that it links exists in this repository', () => {
    const file = ESV_PLACEHOLDER_RECOVERY_DOC.replace(
      'https://github.com/rockcarver/frodo-cli/blob/main/',
      ''
    );
    expect(
      fs.existsSync(path.resolve(import.meta.dirname, '../..', file))
    ).toBe(true);
  });

  it('is added once, whatever the order of the calls and however often it is asked for', () => {
    for (const order of [
      ['multiOp', 'writesScriptText'],
      ['writesScriptText', 'multiOp'],
      ['multiOp', 'writesScriptText', 'writesScriptText'],
    ]) {
      const command = new FrodoCommand('frodo group leaf', [], undefined, {
        local: true,
      }).description('Import things.');
      for (const step of order) command[step]();
      expect({ order, description: command.description() }).toEqual({
        order,
        description: `Import things.\n\n${ESV_PLACEHOLDER_HELP_PARAGRAPH}`,
      });
      expect({ order, summary: command.summary() }).toEqual({
        order,
        summary: 'Import things.',
      });
    }
  });

  it('keeps a summary that the command has, and a command without a description is not given an empty first paragraph', () => {
    const summarised = new FrodoCommand('frodo group leaf', [], undefined, {
      local: true,
    })
      .summary('Short.')
      .description('Long text.')
      .writesScriptText();
    expect(summarised.summary()).toBe('Short.');
    expect(summarised.description()).toBe(
      `Long text.\n\n${ESV_PLACEHOLDER_HELP_PARAGRAPH}`
    );

    const bare = new FrodoCommand('frodo group leaf', [], undefined, {
      local: true,
    }).writesScriptText();
    expect(bare.description().startsWith('\n')).toBe(false);
    expect(bare.description()).toContain(ESV_PLACEHOLDER_HELP_PARAGRAPH);
  });

  it('frodo esv links the guide, and the root list keeps its one-line text', async () => {
    const { groups } = await loadCommandTree();
    const esv = groups.find((group) => group.name() === 'esv');
    expect(esv.summary()).toBe(
      'Manage environment secrets and variables (ESVs).'
    );
    expect(esv.description()).toContain(
      'Manage environment secrets and variables (ESVs).\n\n'
    );
    expect(esv.description()).toContain(ESV_PLACEHOLDER_RECOVERY_DOC);
    expect(esv.description()).toContain('can stop AM from starting');
    expect(esv.description()).not.toMatch(/\bbecause\b/i);
  });
});

describe('how the option reaches the library', () => {
  afterEach(() => {
    state.setAllowUnresolvedEsvPlaceholders(false);
  });

  /** Runs the shared handling of the default options of a command, as its action does. */
  const handle = (name, options) => {
    const command = byName.get(name);
    command.handleDefaultArgsAndOpts(
      undefined,
      undefined,
      undefined,
      undefined,
      options,
      command
    );
  };

  it('the library refuses by default', () => {
    expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  it('the option switches the library on, on every command that has it', () => {
    for (const name of [...COMMANDS_WITH_THE_OPTION, SERVER]) {
      state.setAllowUnresolvedEsvPlaceholders(false);
      handle(name, { allowUnresolvedEsv: true });
      expect({ name, on: state.getAllowUnresolvedEsvPlaceholders() }).toEqual({
        name,
        on: true,
      });
    }
  });

  it('without the option the library stays off', () => {
    for (const name of [...COMMANDS_WITH_THE_OPTION, SERVER]) {
      state.setAllowUnresolvedEsvPlaceholders(false);
      handle(name, {});
      expect({ name, on: state.getAllowUnresolvedEsvPlaceholders() }).toEqual({
        name,
        on: false,
      });
    }
  });

  it('--allow-failures alone never switches it on', () => {
    handle('frodo script import', { allowFailures: true });
    expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  it('only a switch that is given counts: not a string, not a number, not another option', () => {
    for (const value of ['true', 'yes', 1, {}, [], null, undefined, false]) {
      handle('frodo script import', { allowUnresolvedEsv: value });
      expect({
        value,
        on: state.getAllowUnresolvedEsvPlaceholders(),
      }).toEqual({ value, on: false });
    }
    handle('frodo script import', { allowUnresolvedEsvPlaceholders: true });
    expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  it.each(['1', 'true', 'yes'])(
    'the process environment never switches it on (value %s)',
    (value) => {
      const saved = { ...process.env };
      try {
        for (const name of [
          'FRODO_ALLOW_UNRESOLVED_ESV',
          'FRODO_MCP_ALLOW_UNRESOLVED_ESV',
          'FRODO_ALLOW_UNRESOLVED_ESV_PLACEHOLDERS',
        ]) {
          process.env[name] = value;
        }
        handle('frodo script import', {});
        handle(SERVER, {});
        expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
      } finally {
        process.env = saved;
      }
    }
  );

  it('a command never inherits the switch of the one that ran before it in the same process', () => {
    handle('frodo script import', { allowUnresolvedEsv: true });
    expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(true);
    handle('frodo node import', {});
    expect(state.getAllowUnresolvedEsvPlaceholders()).toBe(false);
  });

  it('the instance of the library that the CLI builds sees the same state', () => {
    handle('frodo script import', { allowUnresolvedEsv: true });
    expect(frodo.state.getAllowUnresolvedEsvPlaceholders()).toBe(true);
  });
});

describe('the MIGRATION.md entry for the option', () => {
  const migration = fs.readFileSync(
    new URL('../../MIGRATION.md', import.meta.url),
    'utf8'
  );
  const start = migration.indexOf(
    '**Added: script text that names an ESV that does not exist is refused'
  );
  const entry = () => {
    expect(start).toBeGreaterThan(-1);
    const rest = migration.slice(start);
    // the entry ends at the next entry of the list or the next heading
    const end = rest.search(/\n\*\*(?!Added: script text)|\n## /);
    return end === -1 ? rest : rest.slice(0, end);
  };
  const bullet = (begin) => {
    const line = entry()
      .split('\n')
      .find((candidate) => candidate.startsWith(begin));
    expect({ begin, found: line !== undefined }).toEqual({
      begin,
      found: true,
    });
    return line;
  };

  it('lists the commands that have the option, all of them and no other, and says how many they are', () => {
    const line = bullet(
      '- **`--allow-unresolved-esv`** writes the text anyway.'
    );
    const list = line.slice(line.indexOf('It is on '), line.indexOf(': the '));
    const names = [...list.matchAll(/`([^`]+)`/g)].map(([, name]) => name);
    // `frodo script import`, `node import`, ...: a name without `frodo` belongs to the group of the last one that has it
    const listed = [];
    let prefix = 'frodo ';
    for (const name of names) {
      if (name.startsWith('frodo ')) {
        listed.push(name);
        prefix = name.startsWith('frodo config push ')
          ? 'frodo config push '
          : 'frodo ';
      } else {
        listed.push(`${prefix}${name}`);
      }
    }
    expect(listed.sort()).toEqual([...COMMANDS_WITH_THE_OPTION].sort());
    expect(line).toContain(
      `the ${COMMANDS_WITH_THE_OPTION.length} commands that can write script text`
    );
  });

  it('says that config push saml and config push authz-policies do not have it, as they never write script text', () => {
    const line = bullet(
      '- **`--allow-unresolved-esv`** writes the text anyway.'
    );
    expect(line).toContain(
      'It is not on `config push saml` and `config push authz-policies`, which never write script text.'
    );
    expect(byName.get('frodo config push saml')).toBeDefined();
    expect(optionOf(byName.get('frodo config push saml'))).toBeUndefined();
    expect(
      optionOf(byName.get('frodo config push authz-policies'))
    ).toBeUndefined();
  });

  it('says that it is never saved as a default and never read from the environment', () => {
    expect(
      bullet('- **`--allow-unresolved-esv`** writes the text anyway.')
    ).toContain(
      'It is never saved as a default and never read from the environment.'
    );
  });

  it('says that it is not --allow-failures, which only keeps the exit code at 0 and never writes a refused script', () => {
    expect(bullet('- **It is not `--allow-failures`**')).toContain(
      '`--allow-failures` only keeps the exit code at 0 and never writes a refused script'
    );
  });

  it('names the decision by a link of its words and the full address, not by a number or a path of this repository', () => {
    const text = entry();
    expect(text).toContain(
      '[a script that names an ESV placeholder is written only when the tenant holds that ESV](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md)'
    );
    expect(text).not.toMatch(/\bcore 00\d\d\b|\brecord 00\d\d\b/);
    expect(text).not.toContain('(docs/decisions/core/');
  });

  it('links the recovery guide, which exists', () => {
    expect(entry()).toContain(
      '[the recovery guide](docs/ESV_PLACEHOLDER_RECOVERY.md)'
    );
    expect(
      fs.existsSync(
        new URL('../../docs/ESV_PLACEHOLDER_RECOVERY.md', import.meta.url)
      )
    ).toBe(true);
  });
});

/**
 * Every source file that names a function of the library that writes script text, directly or by importing
 * a document that holds it (a journey, an application, a policy, a SAML provider, a social identity provider,
 * an OAuth2 client, the full configuration). The commands that reach them have the option (the list above);
 * a new file in this list means a new route to the tenant: give the commands above it the option and add the file.
 */
const WRITERS = [
  'createScript',
  'updateScript',
  'updateScriptSource',
  'importScripts',
  'updateCustomNode',
  'importCustomNodes',
  'pushCustomNodesConfig',
  'importFullConfiguration',
  'importJourney',
  'importJourneys',
  'importSocialIdentityProvider',
  'importSocialIdentityProviders',
  'importFirstSocialIdentityProvider',
  'importOAuth2Client',
  'importOAuth2Clients',
  'importFirstOAuth2Client',
  'importPolicy',
  'importPolicies',
  'importFirstPolicy',
  'importPolicySet',
  'importPolicySets',
  'importFirstPolicySet',
  'importSaml2Provider',
  'importSaml2Providers',
  'importApplication',
  'importApplications',
  'importFirstApplication',
  'importApplicationByName',
];

/** The files that call a writer, each with the commands that reach it (a command that reaches it through another file is not listed). */
const WRITER_FILES = {
  'src/configManagerOps/FrConfigCustomNodesOps.ts': ['frodo config push nodes'],
  'src/configManagerOps/FrConfigJourneysOps.ts': ['frodo config push journeys'],
  'src/configManagerOps/FrConfigScriptOps.ts': [
    'frodo config push scripts',
    'frodo config push apps',
  ],
  'src/ops/ApplicationConfigOps.ts': ['frodo config push apps'],
  'src/ops/ApplicationOps.ts': ['frodo app import'],
  'src/ops/ConfigOps.ts': ['frodo config import'],
  'src/ops/IdpOps.ts': ['frodo idp import'],
  'src/ops/JourneyOps.ts': ['frodo journey import'],
  'src/ops/NodeOps.ts': ['frodo node import'],
  'src/ops/OAuth2ClientOps.ts': ['frodo oauth client import'],
  'src/ops/PolicyOps.ts': ['frodo authz policy import'],
  'src/ops/PolicySetOps.ts': ['frodo authz set import'],
  'src/ops/Saml2Ops.ts': ['frodo saml import'],
  'src/ops/ScriptOps.ts': ['frodo script import'],
};

/**
 * Files that name a writer and are not routes for the text of a user: the script that `frodo login setup`
 * creates is generated by frodo from a template, a comment of the shell completion names a facade path, and the
 * two `config push` commands for SAML providers and authorization policies call the library with the dependencies off
 * and no scripts, so the guard cannot fire in them (the option is only where it can).
 */
const NOT_A_ROUTE = {
  'src/configManagerOps/FrConfigAuthzPoliciesOps.ts':
    'imports policies and policy sets with deps and prereqs off and no scripts, so no script text is written',
  'src/configManagerOps/FrConfigSamlOps.ts':
    'imports SAML providers with deps off and no scripts, so no script text is written',
  'src/ops/LoginSetupOps.ts':
    'writes the session-capture script that frodo generates from a template',
  'src/ops/ShellAutoCompleteOps.ts': 'names a facade path in a comment',
};

describe('the routes to the library functions that write script text', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const sources = () => {
    const found = [];
    const walk = (directory) => {
      for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const full = path.join(directory, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts')) found.push(full);
      }
    };
    walk(path.join(root, 'src'));
    return found;
  };
  const named = new RegExp(`\\b(${WRITERS.join('|')})\\b`);
  const HOW_TO_FIX =
    'A source file that calls a function of the library that writes script text is a route to a tenant: ' +
    'the commands that reach it need `.writesScriptText()` (it adds --allow-unresolved-esv; core 0030). ' +
    'Give them the option, add them to COMMANDS_WITH_THE_OPTION and the file to WRITER_FILES in test/unit/UnresolvedEsvOption.test.js. ' +
    'A file that is not a route of a user text goes to NOT_A_ROUTE with the reason.';

  it('finds the files, so that the check has something to check', () => {
    expect(sources().length).toBeGreaterThan(300);
  });

  it(`every file that names a writer is known; ${HOW_TO_FIX}`, () => {
    const found = sources()
      .filter((file) => named.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(root, file))
      .sort();
    expect(found).toEqual(
      [...Object.keys(WRITER_FILES), ...Object.keys(NOT_A_ROUTE)].sort()
    );
  });

  it('every command that a route is listed for has the option', () => {
    for (const name of Object.values(WRITER_FILES).flat()) {
      expect({ name, has: COMMANDS_WITH_THE_OPTION.includes(name) }).toEqual({
        name,
        has: true,
      });
    }
  });

  it('every function in the list is still a function of the library facade', () => {
    const names = new Set();
    const collect = (value, depth) => {
      if (!value || typeof value !== 'object' || depth > 3) return;
      for (const [key, inner] of Object.entries(value)) {
        names.add(key);
        collect(inner, depth + 1);
      }
    };
    collect(frodo, 0);
    const facade = [...names];
    // a name that the library no longer has would let the scan above look for nothing
    const missing = WRITERS.filter((name) => !facade.includes(name));
    expect(missing).toEqual([]);
  });

  it('the files that are not a route each have a reason', () => {
    for (const reason of Object.values(NOT_A_ROUTE)) {
      expect(reason.length).toBeGreaterThan(10);
    }
  });
});
