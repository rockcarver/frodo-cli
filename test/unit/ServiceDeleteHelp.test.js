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
 * The behaviour behind each sentence is pinned where it runs, and this file pins that the sentence is said:
 * - one operation per service, one summary, exit 1 if any failed, `--allow-failures` for a failed read or delete:
 *   ConfigManagerDeleteServicesFakeTenant.test.js (`one service that fails does not stop the others`,
 *   `a delete that the tenant refuses exits 1`) and FrConfigServicesDelete.test.js (`the summary counts services`);
 * - a service that is not in the realm exits 1, also with `-d` and `--allow-failures`: FrConfigServicesDelete.test.js
 *   (`a named service that is not listed`) and ConfigManagerDeleteServicesFakeTenant.test.js;
 * - an id that is not a plain name is never deleted and counts once however many descendents are not plain, forgiven
 *   with `-a` and never with `-i`: FrConfigServicesDelete.test.js (`--allow-failures keeps the exit at 0 for it in a
 *   delete of all services, and never for a named one`) and ConfigManagerDeleteServicesFakeTenant.test.js
 *   (`a named delete of a service with the next descendent ... sends no delete`);
 * - the plan that stops before the question: ConfigManagerDeleteServicesFakeTenant.test.js
 *   (`a plan with an id that is not a plain name stops before the question`);
 * - a dry run that ignores `--allow-failures`: `previewServiceDelete` hands the delete `false` (src/ops/ServiceOps.ts).
 * The usage examples are only checked as runnable by UsageExamples.test.js, never as true, so the claims are pinned here.
 */

const MIGRATION = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../MIGRATION.md'
);
const ENTRY_START = '**`service delete` shows what it would delete';

/** One piece of text on one line, without colour codes. */
const flat = (text) =>
  // eslint-disable-next-line no-control-regex -- strips colour codes from rendered help
  text.replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ');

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

/** The sentences that help and entry both say, in the same words (the entry's backticks and angle brackets removed). */
const SAID_ALIKE = [
  [
    'a service is one operation, and one that fails does not stop the others',
    'every service is one operation, named realm/service (root/service in the root realm), and one that cannot be read or deleted does not stop the others',
  ],
  [
    'one summary, and exit 1 if any failed',
    'The command prints one summary of what failed and exits with code 1 if any failed',
  ],
  [
    'an id that is not a plain name is never deleted and counts once',
    'is never deleted: no delete request is sent for it, and it counts as one failed service, however many of its next descendents are not plain',
  ],
  [
    'a dry run does not depend on --allow-failures',
    'A dry run (-d) does not depend on --allow-failures: it exits with code 1 for a service that is not in the realm, that cannot be read or that has such an id, also with it',
  ],
  [
    'a plan with such an id stops before the question',
    'a plan that shows such an id stops before the question, says that nothing was asked and nothing was deleted, and exits with code 1',
  ],
  [
    'with -i only the named service counts',
    'With -i only the named service counts: another service of the realm that cannot be read is a warning',
  ],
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
  });

  it.each(SAID_ALIKE)('says it: %s', (_name, sentence) => {
    expect(help()).toContain(sentence);
  });

  it('says what a plain name is in the words of the messages, with the rule that decides it', () => {
    expect(help()).toContain(
      `is not a plain name (${PLAIN_NAME_RULE}) is never deleted`
    );
  });

  it('says that a service that is not in the realm exits with code 1, also with -d and --allow-failures', () => {
    expect(help()).toContain(
      'but never for a service that is not in the realm: -i names one service, so a service that the realm does not list exits with code 1, also with -d and with --allow-failures'
    );
  });

  it('says that --allow-failures forgives an id that is not a plain name in a delete of all services, and never with -i', () => {
    expect(help()).toContain(
      '--allow-failures forgives that in a delete of all services (-a), and never in a delete that names the service with -i'
    );
  });

  it('says that -y deletes the other services and counts these as failed, and that -i deletes one of the others', () => {
    expect(help()).toContain(
      '(with -y the other services are deleted and these count as failed, and -i deletes one of the others)'
    );
  });

  it('says that the sentences are about the services of a realm and not about -g', () => {
    expect(help()).toContain(
      'for the services of a realm (the global services of -g are not covered here)'
    );
  });

  it('puts the text between what -a depends on and the usage examples, and only at -hhh', () => {
    const text = help();
    const failures = text.indexOf('What a delete does when something fails');
    expect(failures).toBeGreaterThan(
      text.indexOf('A delete of all services (-a)')
    );
    expect(failures).toBeLessThan(text.indexOf('Usage Examples:'));

    process.argv = originalArgv;
    try {
      expect(flat(renderFullHelp(leaf))).not.toContain(
        'What a delete does when something fails'
      );
    } finally {
      process.argv = [...originalArgv, '--help-all'];
    }
  });

  it('names no command that no longer exists', () => {
    const text = help();
    expect(text).not.toMatch(/config-manager|config delete/);
  });
});

describe('the MIGRATION.md entry of service delete says what its failures do', () => {
  it.each(SAID_ALIKE)('says it: %s', (_name, sentence) => {
    expect(migrationEntry()).toContain(sentence);
  });

  it('says that a service that is not in the realm never turns into a success', () => {
    expect(migrationEntry()).toContain(
      'it never does for a service that is not in the realm'
    );
  });

  it('says that --allow-failures forgives an id that is not a plain name in a delete of all services, and never with -i', () => {
    expect(migrationEntry()).toContain(
      'and for such an id in a delete of all services (-a); it never does for a service that is not in the realm, and never for such an id in a delete that names the service with -i'
    );
  });

  it('says that -y deletes the other services and counts these as failed, and that -i deletes one of the others', () => {
    expect(migrationEntry()).toContain(
      '-y deletes the other services and counts these as failed, and -i deletes one of the others'
    );
  });

  it('says that the sentences are about the services of a realm and not about -g', () => {
    expect(migrationEntry()).toContain(
      'for the services of a realm (-g keeps its own delete)'
    );
  });

  it('names no command that no longer exists as a way to do it', () => {
    const text = migrationEntry();
    expect(text).not.toMatch(/config-manager (delete )?services/);
  });
});
