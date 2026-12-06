import fs from 'node:fs';
import path from 'node:path';
import { fullName, loadCommandTree } from '../utils/CommandExamples.js';

/**
 * The recovery guide for ESV placeholders in script text (docs/ESV_PLACEHOLDER_RECOVERY.md, core 0030, frodo-cli#1625):
 * what to do when AM answers 503 after an import. The help of the commands that write script text, the help of `frodo
 * esv`, the hints of the two refusals and the 503 hint link it, so a guide that is gone or that quotes a command that
 * is not there is worse than none. This test checks the guide against the command tree and its own labels.
 *
 * It never writes a placeholder that frodo could import: the guide names one only as the example in prose.
 */

const root = path.resolve(import.meta.dirname, '../..');
export const GUIDE_PATH = 'docs/ESV_PLACEHOLDER_RECOVERY.md';
const guide = () => fs.readFileSync(path.join(root, GUIDE_PATH), 'utf8');

/** Every command of the tree, groups included, by its full name. */
function commandsByName(groups) {
  const byName = new Map();
  const visit = (command) => {
    byName.set(fullName(command), command);
    command.commands.forEach(visit);
  };
  groups.forEach(visit);
  return byName;
}

/** The text of every inline code span of the guide that starts with `frodo `. */
function quotedCommands(text) {
  return [...text.matchAll(/`(frodo [^`]+)`/g)].map(([, quoted]) => quoted);
}

describe('the recovery guide for ESV placeholders in script text', () => {
  test('1: exists, and says in its first lines what it is about', () => {
    expect(fs.existsSync(path.join(root, GUIDE_PATH))).toBe(true);
    expect(guide().split('\n')[0]).toBe(
      '# ESV placeholders in script text: what can go wrong, and how to recover'
    );
  });

  test('2: every `frodo ...` command it quotes exists, with every option that it quotes', async () => {
    const { groups } = await loadCommandTree();
    const commands = commandsByName(groups);
    const quoted = quotedCommands(guide());
    expect(quoted).toEqual(
      expect.arrayContaining([
        'frodo esv apply',
        'frodo node import',
        expect.stringMatching(/^frodo script import /),
        expect.stringMatching(/^frodo esv variable create /),
      ])
    );

    const missing = [];
    for (const text of quoted) {
      const words = text.split(/\s+/);
      // the words before the first option are the command; the rest of them are its arguments
      const options = words.filter((word) => word.startsWith('-'));
      // every command starts with the program name, which is not a command of the tree itself
      let name = words[0];
      for (const word of words.slice(1)) {
        if (word.startsWith('-')) break;
        const next = `${name} ${word}`;
        if (!commands.has(next)) break;
        name = next;
      }
      const command = commands.get(name);
      if (!command || command.commands.length > 0) {
        missing.push({ text, why: 'not a command of this command line' });
        continue;
      }
      const known = new Set(command.options.map((option) => option.long));
      for (const option of options.filter((o) => o.startsWith('--'))) {
        if (!known.has(option)) missing.push({ text, why: `no ${option}` });
      }
    }
    expect(missing).toEqual([]);
  });

  test('3: names the option of the override and says that it is not --allow-failures', () => {
    const text = guide();
    expect(text).toContain('--allow-unresolved-esv');
    expect(text).toMatch(/It is not `--allow-failures`/);
  });

  test('4: gives the three routes of the report', () => {
    const text = guide();
    expect(text).toMatch(
      /\*\*Edit the stored script so the text is gone\.\*\*/
    );
    expect(text).toMatch(
      /\*\*Create the ESV, with any value, so that the placeholder resolves at the next start\.\*\*/
    );
    expect(text).toMatch(
      /\*\*Restore the previous configuration revision through Ping Identity support\.\*\*/
    );
  });

  test('5: says plainly what frodo cannot do while AM is down', () => {
    expect(guide()).toContain(
      'Every login needs AM, so every command that logs in fails while AM answers 503.'
    );
  });

  test('6: labels what is documented, what was seen once and what was not tried', () => {
    const text = guide();
    expect(text).toContain('**DOCS**');
    expect(text).toContain('**INCIDENT**');
    expect(text).toContain('**UNVERIFIED**');
    // the claim that nothing proves is not stated as a fact
    expect(text).toContain('The exact trigger is **UNVERIFIED**');
  });

  test('7: says "can" and "if" about the cause of a 503, never "because"', () => {
    const text = guide();
    expect(text).toContain('that can be the reason');
    expect(text).not.toMatch(/\bbecause\b/i);
  });

  test('8: names a placeholder only as the example in prose, never as one that frodo could import', () => {
    const named = [...guide().matchAll(/&\{esv\.([^}\s]*)\}?/g)].map(
      ([, name]) => name
    );
    expect(named.length).toBeGreaterThan(0);
    for (const name of named) {
      expect(['example.name', '<name>', '']).toContain(name);
    }
  });

  test('9: the documents that it links exist', () => {
    const urls =
      guide().match(
        /https:\/\/github\.com\/rockcarver\/frodo-cli\/blob\/main\/[^\s)]+/g
      ) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const file = url.replace(
        'https://github.com/rockcarver/frodo-cli/blob/main/',
        ''
      );
      expect({ file, exists: fs.existsSync(path.join(root, file)) }).toEqual({
        file,
        exists: true,
      });
    }
  });
});
