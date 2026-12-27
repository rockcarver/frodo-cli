import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ESV_OVERRIDE_EXAMPLE } from '../../src/utils/advice/EsvPlaceholderHint.ts';
import {
  extractExamples,
  fullName,
  loadLeafCommands,
  renderFullHelp,
} from '../utils/CommandExamples.js';

/**
 * What the `-hhh` text of the push commands of the connector side says about what they do: `config push connectors`,
 * `config push connector-mappings` and `config push remote-proxies` run on the library's file-set functions, which print no
 * warning about a secret that another tenant encrypted or an address with a fixed host (the CLI that ran before them did),
 * which refuse a configuration that names an ESV the tenant does not hold unless `--allow-unresolved-esv` is given, and, for
 * the mappings, which replace the whole `sync` configuration of the tenant when no mapping is named, so the command asks first
 * when that would delete a mapping. The usage examples are the text a person reads to learn that, and they are only checked
 * as runnable by UsageExamples.test.js, never as true, so the claims are pinned here.
 */

const PUSH_LEAVES = [
  'frodo config push connectors',
  'frodo config push connector-mappings',
  'frodo config push remote-proxies',
];

/** What the commands that ran before the library's functions said, and that is no longer true. */
const REMOVED_WARNINGS = [
  /a warning says/i,
  /warning says when/i,
  /encrypted by another tenant/i,
  /encrypted for another tenant/i,
  /fixed host/i,
  /fixed-host/i,
];

const originalArgv = process.argv;
let helpOf = new Map();

beforeAll(async () => {
  // the usage examples are only rendered for -hhh (see FrodoCommand.addHelpText)
  process.argv = [...originalArgv, '--help-all'];
  const leaves = await loadLeafCommands();
  helpOf = new Map(
    leaves
      .filter((leaf) => PUSH_LEAVES.includes(fullName(leaf)))
      .map((leaf) => [fullName(leaf), renderFullHelp(leaf)])
  );
});

afterAll(() => {
  process.argv = originalArgv;
});

describe('the -hhh text of the push commands of the connector side', () => {
  it('is found for the three commands', () => {
    expect([...helpOf.keys()].sort()).toEqual([...PUSH_LEAVES].sort());
  });

  it.each(PUSH_LEAVES)(
    '%s does not claim a warning that the library does not print',
    (name) => {
      const text = helpOf.get(name);
      for (const removed of REMOVED_WARNINGS) {
        expect({ name, removed: String(removed), found: removed.test(text) }).toEqual(
          { name, removed: String(removed), found: false }
        );
      }
    }
  );

  it.each(PUSH_LEAVES)(
    '%s has the usage example of --allow-unresolved-esv, with the sentence of the other commands',
    (name) => {
      const text = helpOf.get(name);
      expect(text).toContain(ESV_OVERRIDE_EXAMPLE);
      const examples = extractExamples(text).filter((example) =>
        example.includes('--allow-unresolved-esv')
      );
      expect(examples).toHaveLength(1);
      expect(examples[0]).toContain(name.replace('frodo ', 'frodo '));
    }
  );

  it('frodo config push connector-mappings says that a push of all of them replaces the sync configuration, and shows the dry run and -y', () => {
    const text = helpOf.get('frodo config push connector-mappings');
    expect(text).toContain('replaces the sync configuration');
    expect(text).toContain('deletes the mappings that the folder lacks');
    const examples = extractExamples(text);
    expect(examples.some((example) => /--dry-run\b/.test(example))).toBe(true);
    expect(examples.some((example) => /\s-y\b/.test(example))).toBe(true);
    // the example of one mapping names it, so that it deletes nothing
    expect(
      examples.some((example) => /\s-i\s/.test(example) && !/-y\b/.test(example))
    ).toBe(true);
  });
});
