import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { PLAIN_NAME_RULE } from '../../src/utils/PlainName.ts';
import {
  fullName,
  loadLeafCommands,
  renderFullHelp,
} from '../utils/CommandExamples.js';

/**
 * What `frodo service delete` tells a person about its failures: the `-hhh` text and the entry of MIGRATION.md.
 *
 * Every sentence of both texts is pinned below, and nothing else may stand in them: the text that is left when the pinned
 * sentences are taken out must be empty, so a changed word, a dropped clause and a new sentence each fail a test.
 *
 * The behaviour behind each sentence is pinned where it runs, and this file pins that the sentence is said:
 * - one operation per service and per realm listing, one summary, exit 1 if any failed, `--allow-failures` for a failed
 *   read or delete, a realm that cannot be listed: ConfigManagerDeleteServicesFakeTenant.test.js (`one service that
 *   fails does not stop the others`, `a realm whose services cannot be listed is one failed operation`,
 *   `a delete that the tenant refuses exits 1`) and FrConfigServicesDelete.test.js (`the summary counts services`);
 * - a service that is not in the realm exits 1, also with `-d` and `--allow-failures`: FrConfigServicesDelete.test.js
 *   (`is not an id of the realm: nothing is deleted, the command fails`) and ConfigManagerDeleteServicesFakeTenant.test.js
 *   (`a service that is not there exits 1 in %s`);
 * - an id that is not a plain name is never deleted and counts once however many descendents are not plain, forgiven
 *   with `-a -y` and never with `-i`: FrConfigServicesDelete.test.js (`--allow-failures keeps the exit at 0 for it in a
 *   delete of all services, and never for a named one`) and ConfigManagerDeleteServicesFakeTenant.test.js
 *   (`a named delete of a service with the next descendent ... sends no delete`);
 * - the plan on a terminal and the plan that stops before the question: ConfigManagerDeleteServicesFakeTenant.test.js
 *   (`a plan with an id that the library refuses is not followed by the question`), and the words of a plan with a
 *   next descendent that is not a plain name: FrConfigServicesDelete.test.js (`says that the delete stops here`);
 * - a dry run that follows `--allow-failures`, and a named delete that does not: ExitCodeRuleFakeTenant.test.js
 *   (`a dry run of a delete of all services exits as the delete would` and `a named delete that the tenant refuses is
 *   not done`). The plan before a question never follows it: `previewServiceDelete` hands the delete `false` there
 *   (src/cli/service/service-delete.ts). A plan on a terminal that stops at a service that cannot be read or at a realm
 *   that cannot be listed, and a delete that runs after a clean plan was answered yes, were run by hand against a fake
 *   tenant (a terminal, `-a` and `-a --allow-failures`: exit 1, no question, no delete; a plan with no failure, answered
 *   yes, with a refused delete: `-a` exit 1, `-a --allow-failures` exit 0).
 * The usage examples are only checked as runnable by UsageExamples.test.js, never as true, so the claims are pinned here.
 */

const MIGRATION = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../MIGRATION.md'
);
const ENTRY_START = '**`service delete` shows what it would delete';
const HELP_START = 'What a delete does when something fails';
const MIGRATION_START = 'What service delete does when something fails';

/** One piece of text on one line, without colour codes. */
const flat = (text) =>
  text
    // eslint-disable-next-line no-control-regex -- strips colour codes from rendered help
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/\s+/g, ' ');

/** The entry of MIGRATION.md about `service delete`, as the help writes names: no backticks, no angle brackets, one line. */
function migrationEntry() {
  const text = fs.readFileSync(MIGRATION, 'utf8');
  const start = text.indexOf(ENTRY_START);
  if (start < 0)
    throw new Error('the entry of service delete is not in MIGRATION.md');
  const end = text.indexOf('\n\n**', start + ENTRY_START.length);
  return flat(
    text.slice(start, end < 0 ? undefined : end).replace(/[`<>]/g, '')
  );
}

/** What the entry says about failures: from its own first words to the end of the entry. */
function migrationFailureText() {
  const entry = migrationEntry();
  const start = entry.indexOf(MIGRATION_START);
  if (start < 0)
    throw new Error(
      'the failure paragraphs are not in the entry of MIGRATION.md'
    );
  return entry.slice(start);
}

/** The failure text of the `-hhh` help: from its first words to the usage examples. */
function helpFailureText(help) {
  const start = help.indexOf(HELP_START);
  if (start < 0) throw new Error('the failure paragraphs are not in -hhh');
  const end = help.indexOf('Usage Examples:', start);
  return help.slice(start, end < 0 ? undefined : end);
}

/** The text that is left when the pinned sentences are taken out. */
function leftover(text, sentences) {
  let rest = text;
  for (const [, sentence] of sentences) rest = rest.replace(sentence, '');
  return rest.trim();
}

const REALM = 'For the services of a realm, ';
const capital = (text) => text[0].toUpperCase() + text.slice(1);
/** How a sentence stands in a text: as it is, after the words that scope it to the services of a realm, or as a sentence of its own. */
const AS = {
  plain: (body) => body,
  realm: (body) => `${REALM}${body}`,
  capital: (body) => capital(body),
};

const WHAT_IS_AN_OPERATION =
  'every service is one operation, named realm/service (root/service in the root realm), and a realm whose services cannot be listed is one operation too, named realm and its name (realm alpha).';
const WHAT_IS_NEVER_DELETED =
  'no delete request is sent for it, and in a delete of all services it counts as one failed service, however many of its next descendents are not plain; a delete that names it with -i is refused with an error and exit code 1, and prints no summary.';

/**
 * The sentences that help and entry say in the same words (the entry's backticks and angle brackets removed): the name, the
 * words of the sentence, how it stands in the help (the help has a line for each of them, so it names the scope in each line
 * that is about the services of a realm) and how it stands in the entry (which names the scope at the start of a paragraph).
 */
const SAID_ALIKE = [
  [
    'a failed operation does not stop the others; a delete that runs prints one summary and exits 1 if any failed',
    'One that fails does not stop the others: a delete that runs prints one summary of what failed and exits with code 1 if any failed.',
    'plain',
    'plain',
  ],
  [
    '--allow-failures keeps exit 0 in a delete of all that runs: -a with -y, or -a after the question was answered yes, for a failed read or delete and a realm that cannot be listed',
    '--allow-failures keeps the exit code at 0 in a delete of all services that runs (-a with -y, or -a after the question was answered yes), for a service that could not be read or deleted and for a realm that could not be listed.',
    'realm',
    'realm',
  ],
  [
    '--allow-failures forgives an id that is not a plain name in -a with -y',
    'With -y it forgives a service with such an id too.',
    'plain',
    'plain',
  ],
  [
    'a named delete is never forgiven: a service that is not there, cannot be read or is refused exits 1, also with -d and --allow-failures',
    '--allow-failures never forgives a delete that names one service with -i: a service that the realm does not list, or that cannot be read or deleted, exits with code 1, also with -d and with --allow-failures.',
    'realm',
    'plain',
  ],
  [
    'a dry run follows --allow-failures like the run it previews',
    'a dry run (-d) follows --allow-failures like the run it previews: without the option it exits with code 1 for a service that cannot be read or that has such an id, and for a realm that cannot be listed.',
    'realm',
    'capital',
  ],
  [
    'on a terminal -a without -y shows a plan before it asks',
    'on a terminal, -a without -y shows a plan before it asks.',
    'realm',
    'realm',
  ],
  [
    'a plan with a failure asks nothing, also with --allow-failures, and exits 1',
    'A plan with a failure asks nothing: it stops at any service that failed in it, one that cannot be read or one with such an id, and at a realm that cannot be listed, also with --allow-failures, with exit code 1, before the question and with nothing deleted.',
    'plain',
    'plain',
  ],
  [
    'a plan that shows a next descendent that is not a plain name says that nothing was asked',
    'a plan that shows a next descendent whose type or id is not a plain name says that nothing was asked and nothing was deleted.',
    'realm',
    'capital',
  ],
  [
    'a service that the library does not read for its id is a service that could not be read',
    'A service that is not read because of its own id (a / or a ; in it, for example) is reported as one that could not be read.',
    'plain',
    'plain',
  ],
  [
    'with -y and without -d there is no plan, and a failed service counts',
    'With -y and without -d there is no plan: the services that can be deleted are deleted, and each one that failed counts as a failed service.',
    'plain',
    'plain',
  ],
  [
    'a delete that names one service with -i deletes only that one',
    'A delete that names one service with -i deletes only that one.',
    'plain',
    'plain',
  ],
  [
    'with -i only the named service counts',
    'with -i only the named service counts: another service of the realm that cannot be read is a warning.',
    'realm',
    'capital',
  ],
];

/** The pinned sentences of a text: the sentences said alike, and the two that differ, in the order that the text has them. */
function sentencesOf(text, first, second) {
  const alike = SAID_ALIKE.map(([name, body, inHelp, inEntry]) => [
    name,
    AS[text === 'help' ? inHelp : inEntry](body),
  ]);
  return [first, second, ...alike];
}

const HELP_SENTENCES = sentencesOf(
  'help',
  [
    'a service, and a realm that cannot be listed, is one operation, said for the services of a realm and not for -g',
    `${HELP_START}, for the services of a realm (the global services of -g are not covered here): ${WHAT_IS_AN_OPERATION}`,
  ],
  [
    'an id that is not a plain name is never deleted, with the rule of the messages, and counts once in a delete of all services',
    `${REALM}a service whose id, or the type or id of one of its next descendents, is not a plain name (${PLAIN_NAME_RULE}) is never deleted: ${WHAT_IS_NEVER_DELETED}`,
  ]
);

const MIGRATION_SENTENCES = sentencesOf(
  'entry',
  [
    'a service, and a realm that cannot be listed, is one operation, said for the services of a realm and not for -g',
    `${MIGRATION_START}, for the services of a realm (-g keeps its own delete): ${WHAT_IS_AN_OPERATION}`,
  ],
  [
    'an id that is not a plain name is never deleted, with the characters that make it so, and counts once in a delete of all services',
    `${REALM}a service whose id, or the type or id of one of its next descendents, is not a plain name (a slash, a backslash, a .., a ?, a #, a %, a ;, a control character, a text direction control or an invisible separator in it, among others) is never deleted: ${WHAT_IS_NEVER_DELETED}`,
  ]
);

const originalArgv = process.argv;
let leaf;

beforeAll(async () => {
  // the usage examples and the text after them are only rendered for -hhh (see FrodoCommand.addHelpText)
  process.argv = [...originalArgv, '--help-all'];
  const leaves = await loadLeafCommands();
  leaf = leaves.find((command) => fullName(command) === 'frodo service delete');
});

afterAll(() => {
  process.argv = originalArgv;
});

describe('the -hhh text of frodo service delete says what its failures do', () => {
  const help = () => flat(renderFullHelp(leaf));

  it('is found', () => {
    expect(leaf).toBeDefined();
    expect(help()).toContain(HELP_START);
  });

  it.each(HELP_SENTENCES)('says it: %s', (_name, sentence) => {
    expect(helpFailureText(help())).toContain(sentence);
  });

  it('says nothing else in the failure text: every sentence is pinned', () => {
    expect(leftover(helpFailureText(help()), HELP_SENTENCES)).toBe('');
  });

  it('puts the text between what -a depends on and the usage examples, and only at -hhh', () => {
    const text = help();
    const failures = text.indexOf(HELP_START);
    expect(failures).toBeGreaterThan(
      text.indexOf('A delete of all services (-a)')
    );
    expect(failures).toBeLessThan(text.indexOf('Usage Examples:'));

    process.argv = originalArgv;
    try {
      expect(flat(renderFullHelp(leaf))).not.toContain(HELP_START);
    } finally {
      process.argv = [...originalArgv, '--help-all'];
    }
  });

  it('is short paragraphs, none of them a wall of text', () => {
    const lines = renderFullHelp(leaf)
      // eslint-disable-next-line no-control-regex -- strips colour codes from rendered help
      .replace(/\x1b\[[0-9;]*m/g, '')
      .split('\n');
    const first = lines.findIndex((line) => line.startsWith(HELP_START));
    const last = lines.findIndex((line) => line.startsWith('Usage Examples:'));
    const paragraphs = lines.slice(first, last);
    expect(paragraphs).toHaveLength(9);
    for (const line of paragraphs) {
      expect(line.length).toBeLessThanOrEqual(600);
    }
  });

  it('names no command that no longer exists', () => {
    expect(help()).not.toMatch(/config-manager|config delete/);
  });
});

describe('the MIGRATION.md entry of service delete says what its failures do', () => {
  it('is found', () => {
    expect(migrationFailureText()).toContain(MIGRATION_START);
  });

  it.each(MIGRATION_SENTENCES)('says it: %s', (_name, sentence) => {
    expect(migrationFailureText()).toContain(sentence);
  });

  it('says nothing else in the failure paragraphs: every sentence is pinned', () => {
    expect(leftover(migrationFailureText(), MIGRATION_SENTENCES)).toBe('');
  });

  it('names no command that no longer exists as a way to do it', () => {
    expect(migrationEntry()).not.toMatch(/config-manager (delete )?services/);
  });
});
