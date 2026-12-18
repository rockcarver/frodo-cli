import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';
import { ALL_STATIC_ESV_UNCHECKED_SENTENCE } from '../../src/cli/config-manager/config-manager-push/config-manager-push-all-static.ts';
import { OAUTH2_CLIENTS_ESV_UNCHECKED_SENTENCE } from '../../src/cli/config-manager/config-manager-push/config-manager-push-oauth2-agents.ts';
import { FrodoCommand } from '../../src/cli/FrodoCommand.ts';
import { deploymentMapAllStatic } from '../../src/configManagerOps/FrConfigAllOps.ts';
import {
  ESV_OVERRIDE_EXAMPLE,
  ESV_PLACEHOLDER_RECOVERY_DOC,
} from '../../src/utils/advice/EsvPlaceholderHint.ts';
import { isNeverSavedOption } from '../../src/utils/interactive/DefaultsStore.ts';
import { ALLOW_FAILURES_HELP } from '../../src/utils/OperationRun.ts';
import {
  ALLOW_UNRESOLVED_ESV_SERVER_HELP,
  esvPlaceholderTexts,
} from '../../src/utils/operation/UnresolvedEsvOption.ts';
import {
  fullName,
  loadCommandTree,
  loadLeafCommands,
} from '../utils/CommandExamples.js';

/**
 * `--allow-unresolved-esv` (core 0030, frodo-cli#1625): frodo-lib refuses to write a script text, or a configuration
 * object that a push of a file set writes, that names an ESV placeholder for an ESV the tenant does not hold, and
 * this one shared option lets a person write it anyway. One method of FrodoCommand, `writesEsvPlaceholders()`, adds
 * it to every command that can reach the guard; the commands that push a file set say so with its one argument
 * (`{ files: true }`), and the help of every command says what the library does on that command and no more.
 *
 * This test checks what shows in the command tree and how the option reaches the library:
 * - exactly which commands have it (every command that can reach a library function that writes script text, and
 *   every `config push` command that pushes the files of a file set), and that no other command has it;
 * - that it is one flag, never saved as a default, and never `--allow-failures`, and that the texts of a command are
 *   the texts of its class (script text only, or script text and configuration files; several items, or one object);
 * - that `handleDefaultArgsAndOpts` is the one place that sets the library's switch, from the option and from
 *   nothing else;
 * - that no source file calls a library function that writes script text unless this test knows it.
 * What the commands do with it is in UnresolvedEsvFakeTenant.test.js (the real CLI against a fake tenant) and
 * what the MCP server does with it in UnresolvedEsvMcp.test.js.
 */

/** The commands that can write script text through the library, by their full names. */
const SCRIPT_TEXT_COMMANDS = [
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

/**
 * The `config push` commands that push the files of a file set through the library (`push<Type>Config`, the
 * functions that the guard of an object runs in), by their full names: the 22 of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md
 * (a script that names an ESV placeholder is written only when the tenant holds that ESV), and the commands that moved onto
 * the library's file-set functions after it (connectors, connector-mappings, remote-proxies), whose objects the library
 * refuses for an ESV the tenant does not hold. `nodes` and `all-static` write script text as well, so they are in
 * the list above too.
 */
const FILE_SET_COMMANDS = [
  'frodo config push access-config',
  'frodo config push agents',
  'frodo config push aiagents',
  'frodo config push all-static',
  'frodo config push audit',
  'frodo config push authn',
  'frodo config push connector-mappings',
  'frodo config push connector-servers',
  'frodo config push connectors',
  'frodo config push cookie-domains',
  'frodo config push cors',
  'frodo config push csp',
  'frodo config push email-provider',
  'frodo config push email-templates',
  'frodo config push endpoints',
  'frodo config push idm-authentication',
  'frodo config push internal-roles',
  'frodo config push kba',
  'frodo config push locales',
  'frodo config push managed-objects',
  'frodo config push nodes',
  'frodo config push oauth-cimd-profiles',
  'frodo config push oauth-issuers',
  'frodo config push oauth-software-publishers',
  'frodo config push oauth2-agents',
  'frodo config push org-privileges',
  'frodo config push password-policy',
  'frodo config push remote-proxies',
  'frodo config push schedules',
  'frodo config push secretstore-mappings',
  'frodo config push services',
  'frodo config push terms-and-conditions',
  'frodo config push themes',
  'frodo config push ui-config',
];

/** Every command that has the option for a person who writes, by their full names. */
const COMMANDS_WITH_THE_OPTION = [
  ...new Set([...SCRIPT_TEXT_COMMANDS, ...FILE_SET_COMMANDS]),
].sort();

/**
 * The commands with the option that push one object and have no `--allow-failures`: there is no run of several items
 * for the other option to keep at exit code 0, so the help of the option has nothing to tell apart from it there.
 */
const WITHOUT_ALLOW_FAILURES = [
  'frodo config push access-config',
  'frodo config push audit',
  'frodo config push connector-mappings',
  'frodo config push connector-servers',
  'frodo config push cookie-domains',
  'frodo config push cors',
  'frodo config push email-provider',
  'frodo config push idm-authentication',
  'frodo config push kba',
  'frodo config push terms-and-conditions',
  'frodo config push ui-config',
];

/** The 13 commands whose library calls refuse script text only: a configuration file that they write is not checked. */
const SCRIPT_TEXT_ONLY_COMMANDS = SCRIPT_TEXT_COMMANDS.filter(
  (name) => !FILE_SET_COMMANDS.includes(name)
);

/**
 * The class of a command, which decides its texts: whether the library also refuses the configuration files that it
 * pushes (the 34 that push a file set), and whether it runs several items (it has `--allow-failures`).
 */
const classOf = (name) => ({
  files: FILE_SET_COMMANDS.includes(name),
  items: !WITHOUT_ALLOW_FAILURES.includes(name),
});
const textsOf = (name) => esvPlaceholderTexts(classOf(name));

/**
 * The texts that the 13 commands of script text only have had since the option was added (copied from main, so that
 * a change of their words shows here and in their `-h` snapshots): they are the class of script text with several
 * items, and no snapshot of these 13 commands differs from main.
 */
const ORIGINAL_SCRIPT_TEXT_TEXTS = {
  optionHelp:
    'Write script text that names an ESV placeholder (`&{esv.<name>}`) for an ESV that the tenant does not hold, or that could not be checked when the ESVs of the tenant could not be read. Without it such a script is refused: it counts as a failed item, the other items still run, and the command exits with code 1. A placeholder like that can stop AM from starting, so use this option only if you know the ESV will exist. It is not --allow-failures, which only changes the exit code and never writes a refused script. Never saved as a default.',
  paragraph: `Script text must not name an ESV placeholder (\`&{esv.<name>}\`) of an ESV that does not exist, comments included: it can stop AM from starting. The command refuses such text as a failed item; --allow-unresolved-esv writes it anyway. See ${ESV_PLACEHOLDER_RECOVERY_DOC}`,
  allowFailuresSentence:
    'It does not write script text that names an ESV that does not exist: that is what --allow-unresolved-esv is for.',
};

/** The last paragraph of the description of a command. */
const lastParagraph = (leaf) => {
  const paragraphs = leaf.description().split('\n\n');
  return paragraphs[paragraphs.length - 1];
};
const allowFailuresOf = (leaf) =>
  leaf.options.find((o) => o.long === '--allow-failures');

/**
 * The commands that pushed a file set with no usage example before they got the option: the examples of these are
 * new, and so is the mention of them in MIGRATION.md. (The 32 less these have had examples of their own, to which
 * the example of the option was added.)
 */
const LEGACY_WITHOUT_EXAMPLES = [
  'frodo config push access-config',
  'frodo config push audit',
  'frodo config push authn',
  'frodo config push connector-mappings',
  'frodo config push connector-servers',
  'frodo config push connectors',
  'frodo config push cookie-domains',
  'frodo config push cors',
  'frodo config push csp',
  'frodo config push email-provider',
  'frodo config push email-templates',
  'frodo config push endpoints',
  'frodo config push idm-authentication',
  'frodo config push internal-roles',
  'frodo config push kba',
  'frodo config push locales',
  'frodo config push org-privileges',
  'frodo config push password-policy',
  'frodo config push schedules',
  'frodo config push secretstore-mappings',
  'frodo config push services',
  'frodo config push terms-and-conditions',
  'frodo config push themes',
  'frodo config push ui-config',
];

/**
 * The commands of `config push` that have no `--allow-unresolved-esv`, each with the reason that the guard cannot
 * refuse what it writes. A new `config push` command is either marked (`writesEsvPlaceholders()`,
 * and listed above) or named here: the test below fails until it is, so that no command is added that the guard
 * refuses with no way out.
 */
const NOT_COVERED =
  'writes through a function of the library that is neither a push of a file set nor the write of a script text, a path that core 0030 does not cover (each a later step)';
const PUSH_COMMANDS_WITHOUT_THE_OPTION = {
  'frodo config push authz-policies':
    'imports policies and policy sets with deps and prereqs off and no scripts, so no script text is written',
  'frodo config push config-metadata': NOT_COVERED,
  'frodo config push iga-workflows': NOT_COVERED,
  'frodo config push oauth-clients':
    'imports the OAuth2 clients through the older import path, and skips the push of a file set that push agents runs (core 0030 does not cover that path)',
  'frodo config push raw':
    'sends raw requests, which core 0030 names as not covered',
  'frodo config push restart':
    'restarts the environment and writes no configuration object',
  'frodo config push saml':
    'imports SAML providers with deps off and no scripts, so no script text is written',
  'frodo config push secrets':
    'writes the values of secrets, which are not a configuration object that names a placeholder',
  'frodo config push service-objects': NOT_COVERED,
  'frodo config push telemetry': NOT_COVERED,
  'frodo config push variables':
    'writes the values of ESVs, which are what a placeholder names',
};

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
  it('the commands that can write script text or push the files of a file set have it, and the MCP server has it for the person who starts it', () => {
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

  it('every config push command has it or is named with the reason that the guard cannot refuse what it writes, and no command is in both places', () => {
    const pushes = leaves
      .map(fullName)
      .filter((name) => name.startsWith('frodo config push '))
      .sort();
    const without = Object.keys(PUSH_COMMANDS_WITHOUT_THE_OPTION);
    const have = pushes.filter((name) => optionOf(byName.get(name)));
    // 37 with the option: the 34 that push a file set, and apps, journeys and scripts, which write script text only
    expect(have).toHaveLength(37);
    expect(without).toHaveLength(11);
    expect(pushes).toHaveLength(48);
    // each command is in exactly one place: a command that is new is in neither and the test says its name
    expect({
      neither: pushes.filter(
        (name) => !have.includes(name) && !without.includes(name)
      ),
      both: without.filter((name) => have.includes(name)),
      unknown: without.filter((name) => !pushes.includes(name)),
    }).toEqual({ neither: [], both: [], unknown: [] });
    for (const reason of Object.values(PUSH_COMMANDS_WITHOUT_THE_OPTION)) {
      expect(reason.length).toBeGreaterThan(20);
    }
    // the 34 are config push commands, and all of them have the option
    for (const name of FILE_SET_COMMANDS) {
      expect({ name, has: have.includes(name) }).toEqual({ name, has: true });
    }
    expect(FILE_SET_COMMANDS).toHaveLength(34);
  });

  it('is on a command with --allow-failures, except the eleven that push one object: a refused script or file is a failed item of a run', () => {
    const without = COMMANDS_WITH_THE_OPTION.filter(
      (name) =>
        !byName.get(name).options.some((o) => o.long === '--allow-failures')
    );
    expect(without).toEqual([...WITHOUT_ALLOW_FAILURES].sort());
    // every one of the commands that write script text has it
    for (const name of SCRIPT_TEXT_COMMANDS) {
      expect({
        name,
        allowFailures: byName
          .get(name)
          .options.some((o) => o.long === '--allow-failures'),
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

  it('has the help of its class on every command that has it, and another on the MCP server', () => {
    for (const name of COMMANDS_WITH_THE_OPTION) {
      expect({ name, help: optionOf(byName.get(name)).description }).toEqual({
        name,
        help: textsOf(name).optionHelp,
      });
    }
    expect(optionOf(byName.get(SERVER)).description).toBe(
      ALLOW_UNRESOLVED_ESV_SERVER_HELP
    );
  });

  it('the help says what the option writes, what happens without it, and that it never saves, in the words of each class', () => {
    for (const files of [false, true]) {
      for (const items of [false, true]) {
        const help = esvPlaceholderTexts({ files, items }).optionHelp;
        const where = { files, items };
        expect({
          where,
          start: help.startsWith(
            files
              ? 'Write a script text or a configuration file that names an ESV placeholder'
              : 'Write script text that names an ESV placeholder'
          ),
        }).toEqual({ where, start: true });
        for (const part of [
          'an ESV that the tenant does not hold',
          'exits with code 1',
          'can stop AM from starting',
          'Never saved as a default',
        ]) {
          expect({ where, part, has: help.includes(part) }).toEqual({
            where,
            part,
            has: true,
          });
        }
        // several items: a failed item, the others still run, and the sentence that it is not --allow-failures;
        // one object: none of that, because there is no other item and no such option
        for (const part of [
          'failed item',
          'the other items still run',
          'It is not --allow-failures',
        ]) {
          expect({ where, part, has: help.includes(part) }).toEqual({
            where,
            part,
            has: items,
          });
        }
        // the class of both says one thing for either: no word that only script text or only a file can use
        if (files) expect(help).not.toMatch(/\b(script|file)\b is\b/);
        expect(help).not.toMatch(/\bbecause\b/i);
      }
    }
  });

  it('keeps the words of the 13 commands of script text only exactly as they were before this change', () => {
    expect(esvPlaceholderTexts({ files: false, items: true })).toEqual(
      ORIGINAL_SCRIPT_TEXT_TEXTS
    );
    for (const name of SCRIPT_TEXT_ONLY_COMMANDS) {
      const leaf = byName.get(name);
      expect({ name, help: optionOf(leaf).description }).toEqual({
        name,
        help: ORIGINAL_SCRIPT_TEXT_TEXTS.optionHelp,
      });
      expect({ name, last: lastParagraph(leaf) }).toEqual({
        name,
        last: ORIGINAL_SCRIPT_TEXT_TEXTS.paragraph,
      });
      expect({ name, help: allowFailuresOf(leaf).description }).toEqual({
        name,
        help: `${ALLOW_FAILURES_HELP} ${ORIGINAL_SCRIPT_TEXT_TEXTS.allowFailuresSentence}`,
      });
    }
  });

  it('the help of a command whose library calls refuse script text only never claims a configuration file: not in the option, not in the paragraph, not in --allow-failures', () => {
    expect(SCRIPT_TEXT_ONLY_COMMANDS).toHaveLength(13);
    for (const name of SCRIPT_TEXT_ONLY_COMMANDS) {
      const leaf = byName.get(name);
      const said = {
        option: optionOf(leaf).description,
        paragraph: lastParagraph(leaf),
        allowFailures: allowFailuresOf(leaf).description,
      };
      for (const [where, text] of Object.entries(said)) {
        expect({
          name,
          where,
          claims: /configuration|\bfiles?\b/i.test(text),
        }).toEqual({ name, where, claims: false });
      }
    }
  });

  it('the help of a command that pushes a file set says script text or configuration file, in the option, the paragraph and --allow-failures', () => {
    expect(FILE_SET_COMMANDS).toHaveLength(34);
    for (const name of FILE_SET_COMMANDS) {
      const leaf = byName.get(name);
      const said = {
        option: optionOf(leaf).description,
        paragraph: lastParagraph(leaf),
        ...(WITHOUT_ALLOW_FAILURES.includes(name)
          ? {}
          : { allowFailures: allowFailuresOf(leaf).description }),
      };
      for (const [where, text] of Object.entries(said)) {
        expect({
          name,
          where,
          says: text
            .toLowerCase()
            .includes('a script text or a configuration file'),
        }).toEqual({ name, where, says: true });
      }
    }
  });

  it('the help of a command that pushes one object does not speak of other items or of --allow-failures: it has no such option', () => {
    expect(WITHOUT_ALLOW_FAILURES).toHaveLength(11);
    for (const name of WITHOUT_ALLOW_FAILURES) {
      const leaf = byName.get(name);
      for (const [where, text] of Object.entries({
        option: optionOf(leaf).description,
        paragraph: lastParagraph(leaf),
      })) {
        expect({
          name,
          where,
          speaks: /other items|failed item|--allow-failures/.test(text),
        }).toEqual({ name, where, speaks: false });
        expect({
          name,
          where,
          exit: text.includes('exits with code 1'),
        }).toEqual({ name, where, exit: true });
      }
    }
  });

  it('the help of the MCP server option says that only the person who starts the server can set it', () => {
    expect(ALLOW_UNRESOLVED_ESV_SERVER_HELP).toContain(
      'Only the person who starts the server can set it: no tool call can'
    );
  });

  it('the help of --allow-failures says in one sentence that it is not the other, on the commands that have both', () => {
    for (const name of COMMANDS_WITH_THE_OPTION) {
      if (WITHOUT_ALLOW_FAILURES.includes(name)) continue;
      expect({
        name,
        help: allowFailuresOf(byName.get(name)).description,
      }).toEqual({
        name,
        help: `${ALLOW_FAILURES_HELP} ${textsOf(name).allowFailuresSentence}`,
      });
    }
    for (const files of [false, true]) {
      const { allowFailuresSentence } = esvPlaceholderTexts({
        files,
        items: true,
      });
      expect(allowFailuresSentence).toContain('--allow-unresolved-esv');
      expect(allowFailuresSentence).not.toContain('\n');
      // the same thing as the help of the option says it writes
      expect(allowFailuresSentence).toContain(
        files
          ? 'It does not write a script text or a configuration file that names an ESV'
          : 'It does not write script text that names an ESV'
      );
    }
  });

  it('the help of --allow-failures is untouched on the commands that can write neither script text nor a file set', () => {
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

  it('no help text holds a placeholder that frodo could import, or the word "because"', () => {
    const texts = [ALLOW_UNRESOLVED_ESV_SERVER_HELP];
    for (const files of [false, true]) {
      for (const items of [false, true]) {
        const t = esvPlaceholderTexts({ files, items });
        texts.push(t.optionHelp, t.paragraph, t.allowFailuresSentence);
      }
    }
    for (const text of texts) {
      // the form that names none, `&{esv.<name>}`, is the only one that appears
      expect(text.replace(/&\{esv\.<name>\}/g, '')).not.toMatch(
        /&\{esv\.[A-Za-z0-9_.-]/
      );
      expect(text).not.toMatch(/\bbecause\b/i);
    }
  });
});

describe('writesEsvPlaceholders on a command built here', () => {
  /**
   * `steps` are the calls in order; `writesEsvPlaceholders` gets `coverage` (its one optional argument).
   */
  const build = (steps, { description = 'Import things.', coverage } = {}) => {
    const command = new FrodoCommand('frodo group leaf', [], undefined, {
      local: true,
    });
    if (description) command.description(description);
    for (const step of steps) {
      if (step === 'writesEsvPlaceholders') command[step](coverage);
      else command[step]();
    }
    return command;
  };
  const optionsOf = (command) => command.options.map((o) => o.long);
  const esvOption = (command) => command.options.find((o) => o.long === OPTION);

  it('adds the override, tells the two options apart, and adds the paragraph, in either order of the calls, in the words of each class', () => {
    for (const files of [false, true]) {
      const texts = esvPlaceholderTexts({ files, items: true });
      for (const order of [
        ['multiOp', 'writesEsvPlaceholders'],
        ['writesEsvPlaceholders', 'multiOp'],
      ]) {
        const command = build(order, { coverage: files ? { files } : {} });
        const where = { files, order };
        expect({ where, options: optionsOf(command) }).toEqual({
          where,
          options: expect.arrayContaining(['--allow-failures', OPTION]),
        });
        expect({
          where,
          help: allowFailuresOf(command).description,
        }).toEqual({
          where,
          help: `${ALLOW_FAILURES_HELP} ${texts.allowFailuresSentence}`,
        });
        expect({ where, help: esvOption(command).description }).toEqual({
          where,
          help: texts.optionHelp,
        });
        expect({ where, description: command.description() }).toEqual({
          where,
          description: `Import things.\n\n${texts.paragraph}`,
        });
        expect({ where, summary: command.summary() }).toEqual({
          where,
          summary: 'Import things.',
        });
      }
    }
  });

  it('with no argument the command says script text only, and with `files: true` it says script text or configuration file', () => {
    const plain = build(['multiOp', 'writesEsvPlaceholders']);
    const withFiles = build(['multiOp', 'writesEsvPlaceholders'], {
      coverage: { files: true },
    });
    expect(esvOption(plain).description).toBe(
      ORIGINAL_SCRIPT_TEXT_TEXTS.optionHelp
    );
    expect(plain.description()).toBe(
      `Import things.\n\n${ORIGINAL_SCRIPT_TEXT_TEXTS.paragraph}`
    );
    expect(esvOption(withFiles).description).toContain(
      'a script text or a configuration file'
    );
    expect(withFiles.description()).toContain(
      'A script text or a configuration file that names an ESV placeholder'
    );
    // `files: false` is the same as no argument
    expect(
      esvOption(
        build(['multiOp', 'writesEsvPlaceholders'], {
          coverage: { files: false },
        })
      ).description
    ).toBe(ORIGINAL_SCRIPT_TEXT_TEXTS.optionHelp);
  });

  it('an argument that is not `{ files: true }` is ignored and gives the words of script text only, which says less than the library does and is never untrue', () => {
    const odd = [
      null,
      undefined,
      {},
      { files: false },
      { files: 'yes' },
      { files: 1 },
      { files: 'true' },
      { file: true },
      { foo: 1 },
      true,
      'files',
      0,
    ];
    for (const coverage of odd) {
      const command = build(['multiOp', 'writesEsvPlaceholders'], {
        coverage,
      });
      const where = { coverage };
      expect({ where, option: esvOption(command).description }).toEqual({
        where,
        option: ORIGINAL_SCRIPT_TEXT_TEXTS.optionHelp,
      });
      expect({ where, description: command.description() }).toEqual({
        where,
        description: `Import things.\n\n${ORIGINAL_SCRIPT_TEXT_TEXTS.paragraph}`,
      });
    }
  });

  it('is idempotent: a second call adds no second option and no second paragraph', () => {
    const texts = esvPlaceholderTexts({ files: true, items: true });
    const command = build(
      ['multiOp', 'writesEsvPlaceholders', 'writesEsvPlaceholders'],
      { coverage: { files: true } }
    );
    expect(optionsOf(command).filter((o) => o === OPTION)).toHaveLength(1);
    expect(command.description()).toBe(`Import things.\n\n${texts.paragraph}`);
  });

  it('a command that only has multiOp keeps the plain help and has no override', () => {
    const command = build(['multiOp']);
    expect(allowFailuresOf(command).description).toBe(ALLOW_FAILURES_HELP);
    expect(optionsOf(command)).not.toContain(OPTION);
    expect(command.description()).toBe('Import things.');
  });

  it('a command without --allow-failures has the override, no --allow-failures, and texts that speak of one object; multiOp afterwards turns them into the texts of several items', () => {
    for (const files of [false, true]) {
      const coverage = files ? { files } : {};
      const one = esvPlaceholderTexts({ files, items: false });
      const several = esvPlaceholderTexts({ files, items: true });
      const command = build(['writesEsvPlaceholders'], { coverage });
      expect(optionsOf(command)).toContain(OPTION);
      expect(allowFailuresOf(command)).toBeUndefined();
      expect(esvOption(command).description).toBe(one.optionHelp);
      expect(command.description()).toBe(`Import things.\n\n${one.paragraph}`);
      // the one-object texts do not speak of other items
      expect(one.optionHelp).not.toMatch(/other items|failed item/);
      expect(one.paragraph).not.toMatch(/failed item/);
      command.multiOp();
      expect(esvOption(command).description).toBe(several.optionHelp);
      expect(command.description()).toBe(
        `Import things.\n\n${several.paragraph}`
      );
      expect(allowFailuresOf(command).description).toBe(
        `${ALLOW_FAILURES_HELP} ${several.allowFailuresSentence}`
      );
    }
  });

  it('a command without a description is not given an empty first paragraph, and a summary that the command has is kept', () => {
    const bare = build(['writesEsvPlaceholders'], { description: '' });
    expect(bare.description().startsWith('\n')).toBe(false);
    expect(bare.description()).toBe(
      esvPlaceholderTexts({ files: false, items: false }).paragraph
    );
    // a command without a description whose items come later gets the paragraph of several items, still alone
    bare.multiOp();
    expect(bare.description()).toBe(
      esvPlaceholderTexts({ files: false, items: true }).paragraph
    );

    const summarised = new FrodoCommand('frodo group leaf', [], undefined, {
      local: true,
    })
      .summary('Short.')
      .description('Long text.')
      .multiOp()
      .writesEsvPlaceholders();
    expect(summarised.summary()).toBe('Short.');
    expect(summarised.description()).toBe(
      `Long text.\n\n${ORIGINAL_SCRIPT_TEXT_TEXTS.paragraph}`
    );
  });

  it('the old methods are gone: there is one method, and no alias of the two that came before', () => {
    const command = new FrodoCommand('frodo group leaf', [], undefined, {
      local: true,
    });
    expect(typeof command.writesEsvPlaceholders).toBe('function');
    // the names of the two methods that came before, written in two parts so that a search for them finds no caller
    for (const old of ['writesScript' + 'Text', 'writesFile' + 'Set']) {
      expect({ old, there: command[old] }).toEqual({ old, there: undefined });
    }
  });

  it('the shared example sentence says that the command refuses without the option, and holds no placeholder that frodo could import', () => {
    expect(ESV_OVERRIDE_EXAMPLE).toContain(
      'without the option the command refuses it'
    );
    expect(ESV_OVERRIDE_EXAMPLE).not.toMatch(/&\{esv\.[A-Za-z]/);
  });
});

/**
 * What each command listed itself as before it got the paragraph about ESV placeholders: its one-line text in the
 * list of its group. The paragraph goes into the description (the page of the command); the list keeps the old text.
 */
const LISTED_AS = {
  'frodo config push email-templates': 'Import email template objects.',
  'frodo config push secretstore-mappings': 'Import secret mappings.',
  'frodo config push org-privileges': 'Import organization privileges config.',
  'frodo config push password-policy': 'Import password-policy objects.',
  'frodo config push authn': 'Import authentication objects.',
  'frodo app import': 'Import applications.',
  'frodo authz policy import': 'Import authorization policies.',
  'frodo authz set import': 'Import authorization policy sets.',
  'frodo config import': 'Import the full configuration from JSON.',
  'frodo config push access-config': 'Import access configuration.',
  'frodo config push agents': 'Import agents from the files written by pull.',
  'frodo config push aiagents':
    'Import AI agents from the files written by pull.',
  'frodo config push all-static': 'Import all static configuration.',
  'frodo config push apps':
    'Import applications, one folder per application with the objects it owns.',
  'frodo config push audit': 'Import audit configuration.',
  'frodo config push connector-mappings': 'Import connector mappings.',
  'frodo config push connector-servers': 'Import RCS config.',
  'frodo config push connectors': 'Import connector definitions.',
  'frodo config push cookie-domains': 'Import cookie domains.',
  'frodo config push cors': 'Import CORS configuration.',
  'frodo config push csp': 'Import content security policy.',
  'frodo config push email-provider': 'Import email provider configuration.',
  'frodo config push endpoints': 'Import custom endpoints objects.',
  'frodo config push idm-authentication': 'Import idm authentication.',
  'frodo config push internal-roles': 'Import internal roles.',
  'frodo config push journeys': 'Import journeys.',
  'frodo config push kba': 'Import kba configuration.',
  'frodo config push locales': 'Import custom locales objects.',
  'frodo config push managed-objects':
    'Import managed objects and their custom relationship schemas.',
  'frodo config push nodes': 'Import custom nodes.',
  'frodo config push oauth-cimd-profiles':
    'Import CIMD profiles from the files written by pull.',
  'frodo config push oauth-issuers':
    'Import trusted JWT issuers from the files written by pull.',
  'frodo config push oauth-software-publishers':
    'Import software publishers from the files written by pull.',
  'frodo config push oauth2-agents':
    'Deprecated: pushes what "push oauth-clients" and "push agents" push together.',
  'frodo config push remote-proxies':
    'Import IDM remote proxies from the files remote-proxies/<name>.json.',
  'frodo config push schedules': 'Import schedules.',
  'frodo config push scripts': 'Import scripts.',
  'frodo config push services': 'Import AM authentication services.',
  'frodo config push terms-and-conditions': 'Import terms and conditions.',
  'frodo config push themes': 'Import themes.',
  'frodo config push ui-config': 'Import UI configuration.',
  'frodo idp import': 'Import (social) identity providers.',
  'frodo journey import': 'Import journey/tree.',
  'frodo node import': 'Import custom nodes.',
  'frodo oauth client import': 'Import OAuth2 clients.',
  'frodo saml import': 'Import SAML entity providers.',
  'frodo script import': 'Import scripts.',
};

describe('the paragraph about ESV placeholders in the help of a command that writes script text or pushes a file set', () => {
  it('every command that has the option says the paragraph of its class as the last paragraph of its description, once', () => {
    for (const name of COMMANDS_WITH_THE_OPTION) {
      const description = byName.get(name).description();
      const paragraphs = description.split('\n\n');
      expect({ name, last: paragraphs[paragraphs.length - 1] }).toEqual({
        name,
        last: textsOf(name).paragraph,
      });
      expect(paragraphs.length).toBeGreaterThan(1);
      // once: not one paragraph for each call
      expect(description.split('&{esv.<name>}').length - 1).toBe(1);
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
      // the experimental commands of `config push` carry a label (a Cloud-only one a second, a deprecated one its own) in front of the text, and a renamed one a note
      // of its old name behind it
      const listing = group
        .createHelp()
        .subcommandDescription(leaf)
        .replace(/^\[(Experimental|Deprecated)\] (\[Cloud-only\] )?/, '');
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
    // these commands have a longer description of their own: the text of the list is their summary
    const OWN_DESCRIPTION = [
      'frodo config push agents',
      'frodo config push aiagents',
      'frodo config push apps',
      'frodo config push oauth-cimd-profiles',
      'frodo config push oauth-issuers',
      'frodo config push oauth-software-publishers',
    ];
    for (const [name, listed] of Object.entries(LISTED_AS)) {
      const first = byName.get(name).description().split('\n')[0];
      if (OWN_DESCRIPTION.includes(name)) {
        expect({ name, own: first !== listed && first.length > 0 }).toEqual({
          name,
          own: true,
        });
      } else {
        expect({ name, first }).toEqual({ name, first: listed });
      }
    }
  });

  it('says what is refused, what the command does with it, the option that writes it anyway, and links the guide, in each class', () => {
    for (const files of [false, true]) {
      for (const items of [false, true]) {
        const text = esvPlaceholderTexts({ files, items }).paragraph;
        const where = { files, items };
        expect({
          where,
          start: text.startsWith(
            files
              ? 'A script text or a configuration file that names an ESV placeholder (`&{esv.<name>}`) of an ESV that does not exist'
              : 'Script text must not name an ESV placeholder (`&{esv.<name>}`) of an ESV that does not exist'
          ),
        }).toEqual({ where, start: true });
        expect(text).toContain('comments included');
        expect(text).toContain('can stop AM from starting');
        expect(text).toContain('--allow-unresolved-esv writes it anyway');
        expect(text).toContain(ESV_PLACEHOLDER_RECOVERY_DOC);
        expect(text).not.toMatch(/\bbecause\b/i);
        // several items: the refusal is a failed item of the run; one object: the command exits with code 1
        expect({ where, failed: text.includes('as a failed item') }).toEqual({
          where,
          failed: items,
        });
        expect({
          where,
          exit: text.includes('and exits with code 1'),
        }).toEqual({ where, exit: !items });
        // a placeholder only as the form that names none
        expect(text.match(/&\{esv\.[^}\s]*\}?/g)).toEqual(['&{esv.<name>}']);
      }
    }
  });

  it('the texts of the class that refuses script text only never name a configuration file, and the texts of the class that pushes a file set always name both, in the same words', () => {
    for (const items of [false, true]) {
      const only = esvPlaceholderTexts({ files: false, items });
      const both = esvPlaceholderTexts({ files: true, items });
      for (const text of Object.values(only)) {
        expect(text).not.toMatch(/configuration|\bfiles?\b/i);
      }
      const SAME = 'a script text or a configuration file';
      expect(both.optionHelp.toLowerCase()).toContain(SAME);
      expect(both.paragraph.toLowerCase()).toContain(SAME);
      expect(both.allowFailuresSentence.toLowerCase()).toContain(SAME);
    }
    // nothing in any of them that is about how the command gets its input
    for (const files of [false, true]) {
      for (const text of Object.values(
        esvPlaceholderTexts({ files, items: true })
      )) {
        expect(text).not.toMatch(/\bpush(ed|es)?\b/i);
      }
    }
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

/**
 * Every step that `config push all-static` runs, by what the library does with the file of the step. The sentence in
 * the description of the command says that the journeys step checks script text only; this list is typed here and not
 * read from the command, so that a step cannot move from one class to another, or be added, without a person looking at
 * the library call that it makes. `unchecked` would be the steps whose library call the guard of frodo-lib does not
 * reach (`importSubConfigEntity` and `importConfigEntities`, which the steps `cors` and `managed-objects` made until
 * both ran through the file-set functions of the library): none is left, and a step that is put there must be named
 * in the sentence and in `UnresolvedEsvFakeTenant.test.js`, which drives such a step and shows that it writes a file
 * that names an ESV the tenant does not hold, with no read of the ESV lists.
 */
const ALL_STATIC_STEP_CLASSES = {
  // the push of the file set (`push<Type>Config`) or `pushCustomNodesConfig`: refused
  checked: [
    'access-config',
    'audit',
    'authn',
    'connector-mappings',
    'connector-servers',
    'connectors',
    'cookie-domains',
    'cors',
    'csp',
    'email-provider',
    'email-templates',
    'endpoints',
    'idm-authentication',
    'kba',
    'locales',
    'managed-objects',
    'nodes',
    'org-privileges',
    'password-policy',
    'remote-proxies',
    'schedules',
    'secretstore-mappings',
    'services',
    'terms-and-conditions',
    'themes',
    'ui-config',
  ],
  // the guard of script text: scripts are script text, and a journey is checked for the scripts in it
  scriptTextOnly: ['scripts', 'journeys'],
  // what -M gives is written to the metadata of the tenant: a value of the command line, not a file of the tree
  notAFile: ['config-metadata'],
  unchecked: [],
};

describe('the two commands that push a file set and check some of its paths only say which', () => {
  const PARTLY_CHECKED = [
    'frodo config push all-static',
    'frodo config push oauth2-agents',
  ];
  const mentions = (text, word) =>
    new RegExp(`(?<![\\w-])${word}(?![\\w-])`).test(text);

  it('every step of push all-static is classified once, and no class names a step that the table does not have', () => {
    const inTable = [
      ...new Set(
        Object.values(deploymentMapAllStatic).flatMap((steps) =>
          steps.filter((step) => step.import).map((step) => step.name)
        )
      ),
    ].sort();
    const classified = Object.values(ALL_STATIC_STEP_CLASSES).flat();
    expect(new Set(classified).size).toBe(classified.length);
    expect([...classified].sort()).toEqual(inTable);
  });

  it('the sentence of push all-static names no step but journeys: every file that a step writes is checked, and the journeys step checks script text only', () => {
    expect(ALL_STATIC_STEP_CLASSES.unchecked).toEqual([]);
    for (const name of Object.values(ALL_STATIC_STEP_CLASSES).flat()) {
      expect({
        name,
        named: mentions(ALL_STATIC_ESV_UNCHECKED_SENTENCE, name),
      }).toEqual({ name, named: name === 'journeys' });
    }
    expect(ALL_STATIC_ESV_UNCHECKED_SENTENCE).not.toContain(
      'without this check'
    );
    expect(ALL_STATIC_ESV_UNCHECKED_SENTENCE).toContain(
      'the journeys step checks only the script text in a journey'
    );
    // one sentence
    expect(ALL_STATIC_ESV_UNCHECKED_SENTENCE.match(/\. /g)).toBeNull();
  });

  it('the help of push all-static holds the sentence before the paragraph of its class, and its summary is the old text of the list', () => {
    const leaf = byName.get('frodo config push all-static');
    expect(leaf.description()).toBe(
      `Import all static configuration.\n\n${ALL_STATIC_ESV_UNCHECKED_SENTENCE}\n\n${textsOf('frodo config push all-static').paragraph}`
    );
    expect(leaf.summary()).toBe('Import all static configuration.');
  });

  it('the help of push oauth2-agents says that OAuth2 clients are written without this check, before the paragraph of its class, and keeps its summary', () => {
    expect(OAUTH2_CLIENTS_ESV_UNCHECKED_SENTENCE).toContain(
      'OAuth2 clients are written without this check'
    );
    const leaf = byName.get('frodo config push oauth2-agents');
    const own =
      'Deprecated: pushes what "push oauth-clients" and "push agents" push together.';
    expect(leaf.description()).toBe(
      `${own}\n\n${OAUTH2_CLIENTS_ESV_UNCHECKED_SENTENCE}\n\n${textsOf('frodo config push oauth2-agents').paragraph}`
    );
    expect(leaf.summary()).toBe(own);
  });

  it('no command but push oauth2-agents says that it writes something without this check: the other 33 that push a file set reach the guard on every path they take, and push all-static says which step checks less', () => {
    for (const name of COMMANDS_WITH_THE_OPTION) {
      const text = byName.get(name).description();
      expect({
        name,
        without: text.includes('without this check'),
        partly: text.includes('is not made in full on every step'),
      }).toEqual({
        name,
        without: name === 'frodo config push oauth2-agents',
        partly: name === 'frodo config push all-static',
      });
    }
    expect(PARTLY_CHECKED).toHaveLength(2);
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

  it('lists the commands that write script text, all of them and no other, and says how many they are', () => {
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
    expect(listed.sort()).toEqual([...SCRIPT_TEXT_COMMANDS].sort());
    expect(line).toContain(
      `the ${SCRIPT_TEXT_COMMANDS.length} commands that can write script text`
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

describe('the MIGRATION.md entry for the option on the commands that push a file set', () => {
  const migration = fs.readFileSync(
    new URL('../../MIGRATION.md', import.meta.url),
    'utf8'
  );
  const start = migration.indexOf(
    '**Added: configuration that names an ESV that does not exist is refused'
  );
  const entry = () => {
    expect(start).toBeGreaterThan(-1);
    const rest = migration.slice(start + 3);
    const end = rest.search(/\n\*\*|\n## /);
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

  it('comes after the entry for script text and names the commands that got the option now: the 34 that push a file set, less the two that had it', () => {
    expect(start).toBeGreaterThan(
      migration.indexOf(
        '**Added: script text that names an ESV that does not exist is refused'
      )
    );
    const line = bullet('- **`--allow-unresolved-esv`** writes it anyway.');
    const list = line.slice(
      line.indexOf('It is new on '),
      line.indexOf(': the ')
    );
    const listed = [...list.matchAll(/`([^`]+)`/g)].map(([, name]) =>
      name.startsWith('frodo ') ? name : `frodo config push ${name}`
    );
    const NEW = FILE_SET_COMMANDS.filter(
      (name) => !SCRIPT_TEXT_COMMANDS.includes(name)
    );
    expect(NEW).toHaveLength(32);
    expect(listed.sort()).toEqual([...NEW].sort());
    expect(line).toContain('the 32 commands that push a file set');
    // the two that had it for script text are named as such, and the number of the others is the real one
    for (const name of FILE_SET_COMMANDS.filter((n) =>
      SCRIPT_TEXT_COMMANDS.includes(n)
    )) {
      expect(line).toContain(`\`${name.replace('frodo config push ', '')}\``);
    }
    expect(line).toContain(
      `The ${Object.keys(PUSH_COMMANDS_WITHOUT_THE_OPTION).length} other \`config push\` commands`
    );
  });

  it('says that it is the same option as for script text, never saved and never read from the environment, and that --allow-failures does not write a refused object', () => {
    expect(
      bullet('- **`--allow-unresolved-esv`** writes it anyway.')
    ).toContain('never saved as a default and never read from the environment');
    expect(bullet('- **Refused by default')).toContain(
      '`--allow-failures` only keeps the exit code at 0 and never writes a refused object'
    );
  });

  it('says that the help of each command says what the library does on it: the 13 of script text only keep their help, the 34 that push a file set say both, and counts the ones that have --allow-failures, the ones that push one object, and the ones that had no usage examples', () => {
    const line = bullet(
      '- **The help says what the library does on each command, and no more**'
    );
    expect(COMMANDS_WITH_THE_OPTION).toHaveLength(47);
    expect(SCRIPT_TEXT_ONLY_COMMANDS).toHaveLength(13);
    // the 13 are named, so that a reader finds the command that they run
    for (const name of SCRIPT_TEXT_ONLY_COMMANDS) {
      const short = name.replace(/^frodo /, '');
      expect({ name, named: line.includes(`\`${short}\``) }).toEqual({
        name,
        named: true,
      });
    }
    expect(line).toContain(
      `the ${SCRIPT_TEXT_ONLY_COMMANDS.length} commands that write script text only`
    );
    expect(line).toContain('keep exactly the help they had');
    const withFailures = FILE_SET_COMMANDS.filter(
      (name) => !WITHOUT_ALLOW_FAILURES.includes(name)
    );
    expect(line).toContain(
      `on the ${withFailures.length} of the ${FILE_SET_COMMANDS.length} that have \`--allow-failures\``
    );
    expect(line).toContain(
      `The ${WITHOUT_ALLOW_FAILURES.length} that push one object have no \`--allow-failures\``
    );
    expect(line).toContain(
      `The ${LEGACY_WITHOUT_EXAMPLES.length} of the 32 that had no usage examples`
    );
    // the two that check some of their paths only say which: all-static names its journeys step, oauth2-agents its clients
    expect(line).toContain(
      'Two of the 34 check only some of what they push, and the description of each says which: `config push all-static` checks the files of every step, and its `journeys` step checks only the script text in a journey; `config push oauth2-agents` checks its agents and writes OAuth2 clients without this check'
    );
    expect(line).toContain(
      'The other 32 reach the check on every path they take'
    );
  });

  it('says that the advice names the option and has new words, and that the MCP advice names the person who can set it', () => {
    const line = bullet('- **The advice after a refusal changes its words**');
    expect(line).toContain(
      'says "The script text or configuration object was not written" where it said "The script text was not written"'
    );
    expect(line).toContain(
      '`--allow-unresolved-esv` on `frodo mcp server start`'
    );
  });

  it('names the decision by a link of its words and the full address, not by a number or a path of this repository, and links the recovery guide', () => {
    const text = entry();
    expect(text).toContain(
      '[a script that names an ESV placeholder is written only when the tenant holds that ESV](https://github.com/rockcarver/frodo-lib/blob/main/decisions/core/0030-a-script-that-names-an-esv-placeholder-is-written-only-when-the-tenant-holds-that-esv.md)'
    );
    expect(text).not.toMatch(/\bcore 00\d\d\b|\brecord 00\d\d\b/);
    expect(text).not.toContain('(docs/decisions/core/');
    expect(text).toContain(
      '[the recovery guide](docs/ESV_PLACEHOLDER_RECOVERY.md)'
    );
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
    'the commands that reach it need `.writesEsvPlaceholders()` (it adds --allow-unresolved-esv; core 0030). ' +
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

/**
 * The files that push a file set through the library: they name a push function of a type (`frodo.idm.config.pushKbaConfig`)
 * or the runners of the CLI that take one (`pushFromFolder`, `pushIntoFolder`). The commands that reach each of them
 * are the ones that the guard of an object can refuse, so each has `.writesEsvPlaceholders()`. A file that is a runner or only
 * mentions the name in a comment is listed with no command.
 */
const FILE_SET_FILES = {
  'src/configManagerOps/FrConfigCorsOps.ts': ['frodo config push cors'],
  'src/configManagerOps/FrConfigManagedObjectsOps.ts': [
    'frodo config push managed-objects',
  ],
  'src/configManagerOps/FrConfigThemeOps.ts': ['frodo config push themes'],
  'src/configManagerOps/FrConfigServiceOps.ts': ['frodo config push services'],
  'src/configManagerOps/FrConfigEmailTemplatesOps.ts': ['frodo config push email-templates'],
  'src/configManagerOps/FrConfigSecretMappingsOps.ts': ['frodo config push secretstore-mappings'],
  'src/configManagerOps/FrConfigOrgPrivilegesOps.ts': ['frodo config push org-privileges'],
  'src/configManagerOps/FrConfigPasswordPolicyOps.ts': ['frodo config push password-policy'],
  'src/configManagerOps/FrConfigAuthenticationOps.ts': ['frodo config push authn'],
  'src/ops/RemoteProxyOps.ts': ['frodo config push remote-proxies'],
  'src/configManagerOps/FrConfigConnectorMappingOps.ts': ['frodo config push connector-mappings'],
  'src/configManagerOps/FrConfigConnectorDefinitionsOps.ts': ['frodo config push connectors'],
  'src/cli/config-manager/config-manager-push/config-manager-push-access-config.ts':
    ['frodo config push access-config'],
  'src/cli/config-manager/config-manager-push/config-manager-push-audit.ts': [
    'frodo config push audit',
  ],
  'src/cli/config-manager/config-manager-push/config-manager-push-cookie-domains.ts':
    ['frodo config push cookie-domains'],
  'src/cli/config-manager/config-manager-push/config-manager-push-email-provider.ts':
    ['frodo config push email-provider'],
  'src/cli/config-manager/config-manager-push/config-manager-push-idm-authentication.ts':
    ['frodo config push idm-authentication'],
  'src/cli/config-manager/config-manager-push/config-manager-push-kba.ts': [
    'frodo config push kba',
  ],
  'src/cli/config-manager/config-manager-push/config-manager-push-remote-servers.ts':
    ['frodo config push connector-servers'],
  'src/cli/config-manager/config-manager-push/config-manager-push-ui-config.ts':
    ['frodo config push ui-config'],
  'src/configManagerOps/FrConfigAllOps.ts': ['frodo config push all-static'],
  'src/configManagerOps/FrConfigCspOps.ts': ['frodo config push csp'],
  'src/configManagerOps/FrConfigCustomNodesOps.ts': ['frodo config push nodes'],
  'src/configManagerOps/FrConfigEndpointsOps.ts': [
    'frodo config push endpoints',
  ],
  'src/configManagerOps/FrConfigInternalRolesOps.ts': [
    'frodo config push internal-roles',
  ],
  'src/configManagerOps/FrConfigLocalesOps.ts': ['frodo config push locales'],
  'src/configManagerOps/FrConfigOauth2AgentOps.ts': [
    'frodo config push agents',
    'frodo config push oauth2-agents',
  ],
  'src/configManagerOps/FrConfigRemoteServersOps.ts': [],
  'src/configManagerOps/FrConfigSchedulesOps.ts': [
    'frodo config push schedules',
  ],
  'src/configManagerOps/FrConfigTermsAndConditionsOps.ts': [
    'frodo config push terms-and-conditions',
  ],
  'src/ops/AiAgentConfigOps.ts': ['frodo config push aiagents'],
  'src/ops/CIMDProfileConfigOps.ts': ['frodo config push oauth-cimd-profiles'],
  'src/ops/ConfigManagerAgentKind.ts': [],
  'src/ops/FileSetRuns.ts': [],
  'src/configManagerOps/FrConfigScriptOps.ts': [],
  'src/ops/OAuth2TrustedJwtIssuerConfigOps.ts': [
    'frodo config push oauth-issuers',
  ],
  'src/ops/SoftwarePublisherConfigOps.ts': [
    'frodo config push oauth-software-publishers',
  ],
};

describe('the routes to the library functions that push a file set', () => {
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
  // the name of a push function anywhere in a file, not only as `x.pushKbaConfig(...)`: a file that destructures it
  // (`const { pushKbaConfig } = frodo.idm.config`) reaches the guard just the same
  const named =
    /\bpush[A-Z][A-Za-z]*Config\b|\b(?:pushFromFolder|pushIntoFolder)\b/;
  const HOW_TO_FIX =
    'A source file that pushes a file set through the library is a route to a tenant: ' +
    'the commands that reach it need `.writesEsvPlaceholders()` (it adds --allow-unresolved-esv; core 0030). ' +
    'Give them the call, add them to FILE_SET_COMMANDS and the file to FILE_SET_FILES in test/unit/UnresolvedEsvOption.test.js.';

  it(`every file that names a push of a file set is known; ${HOW_TO_FIX}`, () => {
    const found = sources()
      .filter((file) => named.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(root, file))
      .sort();
    expect(found).toEqual(Object.keys(FILE_SET_FILES).sort());
  });

  it('the commands of these files are the 34 that push a file set, each of them reached by at least one file', () => {
    const reached = [...new Set(Object.values(FILE_SET_FILES).flat())].sort();
    expect(reached).toEqual([...FILE_SET_COMMANDS].sort());
  });

  it('every command that a file is listed for has the option, and no command that is on the list of the others is reached by one of these files', () => {
    for (const name of Object.values(FILE_SET_FILES).flat()) {
      expect({ name, has: COMMANDS_WITH_THE_OPTION.includes(name) }).toEqual({
        name,
        has: true,
      });
      expect({
        name,
        excepted: name in PUSH_COMMANDS_WITHOUT_THE_OPTION,
      }).toEqual({ name, excepted: false });
    }
  });

  it('every function in the push files is still a function of the library facade', () => {
    const names = new Set();
    const collect = (value, depth) => {
      if (!value || typeof value !== 'object' || depth > 3) return;
      for (const [key, inner] of Object.entries(value)) {
        names.add(key);
        collect(inner, depth + 1);
      }
    };
    collect(frodo, 0);
    const used = new Set();
    for (const file of Object.keys(FILE_SET_FILES)) {
      const text = fs.readFileSync(path.join(root, file), 'utf8');
      for (const [, name] of text.matchAll(/\b(push[A-Z][A-Za-z]*Config)\b/g)) {
        used.add(name);
      }
    }
    expect(used.size).toBeGreaterThan(15);
    // a function that the library no longer has would let the scan above look for nothing
    expect([...used].filter((name) => !names.has(name))).toEqual([]);
  });
});
