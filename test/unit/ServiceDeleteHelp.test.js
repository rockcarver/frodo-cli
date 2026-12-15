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
 *   (`a named service that is not listed`) and ConfigManagerDeleteServicesFakeTenant.test.js;
 * - an id that is not a plain name is never deleted and counts once however many descendents are not plain, forgiven
 *   with `-a -y` and never with `-i`: FrConfigServicesDelete.test.js (`--allow-failures keeps the exit at 0 for it in a
 *   delete of all services, and never for a named one`) and ConfigManagerDeleteServicesFakeTenant.test.js
 *   (`a named delete of a service with the next descendent ... sends no delete`);
 * - the plan on a terminal and the plan that stops before the question: ConfigManagerDeleteServicesFakeTenant.test.js
 *   (`a plan with an id that is not a plain name stops before the question`);
 * - a dry run, and so the plan, that ignores `--allow-failures`: `previewServiceDelete` hands the delete `false`
 *   (src/ops/ServiceOps.ts). A plan on a terminal that stops at a service that cannot be read or at a realm that cannot
 *   be listed was run by hand against a fake tenant (a terminal, `-a` and `-a --allow-failures`: exit 1, no question, no
 *   delete; `-a -y --allow-failures`: exit 0).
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

const WHAT_IS_AN_OPERATION =
  'every service is one operation, named realm/service (root/service in the root realm), and a realm whose services cannot be listed is one operation too, named realm and its name (realm alpha).';
const WHAT_IS_NEVER_DELETED =
  'no delete request is sent for it, and it counts as one failed service, however many of its next descendents are not plain.';

/** The sentences that help and entry say in the same words (the entry's backticks and angle brackets removed). */
const SAID_ALIKE = [
  [
    'a failed operation does not stop the others, and there is one summary and exit 1',
    'One that fails does not stop the others: the command prints one summary of what failed and exits with code 1 if any failed.',
  ],
  [
    '--allow-failures keeps exit 0 for a failed read or delete and a realm that cannot be listed, in a delete that runs: -a with -y, or -i',
    '--allow-failures keeps the exit code at 0 in a delete that runs, that is -a with -y or -i, for a service that could not be read or deleted and for a realm that could not be listed.',
  ],
  [
    '--allow-failures forgives an id that is not a plain name in -a with -y, never with -i',
    'In a delete of all services (-a with -y) it forgives a service with such an id too; in a delete that names the service with -i it never does.',
  ],
  [
    'a service that is not in the realm exits 1, also with -d and --allow-failures',
    'It never forgives a service that is not in the realm: -i names one service, so one that the realm does not list exits with code 1, also with -d and with --allow-failures.',
  ],
  [
    'a dry run does not depend on --allow-failures',
    'A dry run (-d) does not depend on --allow-failures: it exits with code 1 for a service that is not in the realm, that cannot be read or that has such an id, and for a realm that cannot be listed, also with it.',
  ],
  [
    'on a terminal -a without -y shows a plan before it asks',
    'On a terminal, -a without -y shows a plan before it asks.',
  ],
  [
    'the plan ignores --allow-failures and stops at any failed service, with exit 1 and no question',
    'The plan is a dry run, so it ignores --allow-failures: it stops at any service that failed in it, one that cannot be read or one with such an id, and at a realm that cannot be listed, also with --allow-failures, with exit code 1, before the question and with nothing deleted.',
  ],
  [
    'a plan that shows an id that is not a plain name says that nothing was asked',
    'A plan that shows such an id says that nothing was asked and nothing was deleted.',
  ],
  [
    'with -y there is no plan: the other services are deleted, the failed ones count',
    'With -y there is no plan: the other services are deleted and the failed ones count as failed, and -i deletes one of the others.',
  ],
  [
    'with -i only the named service counts',
    'With -i only the named service counts: another service of the realm that cannot be read is a warning.',
  ],
];

const HELP_SENTENCES = [
  [
    'a service, and a realm that cannot be listed, is one operation, said for the services of a realm and not for -g',
    `${HELP_START}, for the services of a realm (the global services of -g are not covered here): ${WHAT_IS_AN_OPERATION}`,
  ],
  [
    'an id that is not a plain name is never deleted and counts once, with the rule of the messages',
    `A service whose id, or the type or id of one of its next descendents, is not a plain name (${PLAIN_NAME_RULE}) is never deleted: ${WHAT_IS_NEVER_DELETED}`,
  ],
  ...SAID_ALIKE,
];

const MIGRATION_SENTENCES = [
  [
    'a service, and a realm that cannot be listed, is one operation, said for the services of a realm and not for -g',
    `${MIGRATION_START}, for the services of a realm (-g keeps its own delete): ${WHAT_IS_AN_OPERATION}`,
  ],
  [
    'an id that is not a plain name is never deleted and counts once, with the characters that make it so',
    `A service whose id, or the type or id of one of its next descendents, is not a plain name (a slash, a backslash, a .., a ?, a #, a %, a ;, a control character, a text direction control or an invisible separator in it, among others) is never deleted: ${WHAT_IS_NEVER_DELETED}`,
  ],
  ...SAID_ALIKE,
];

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
    expect(paragraphs.length).toBeGreaterThanOrEqual(6);
    for (const line of paragraphs) {
      expect(line.length).toBeLessThanOrEqual(500);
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
