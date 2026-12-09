import fs from 'node:fs';
import path from 'node:path';
import { ALL_STATIC_STEPS_WITHOUT_ESV_CHECK } from '../../src/cli/config-manager/config-manager-push/config-manager-push-all-static.ts';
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

  test('6: labels what is documented, what was reported once and what was not tried', () => {
    const text = guide();
    expect(text).toContain('**DOCUMENTED**');
    expect(text).toContain('**REPORTED**');
    expect(text).toContain('**UNVERIFIED**');
    // the three words are the whole scheme: the labels of an earlier draft are gone
    expect(text).not.toMatch(/\*\*(DOCS|INCIDENT)\*\*/);
    // the claim that nothing proves is not stated as a fact
    expect(text).toContain('The exact trigger is **UNVERIFIED**');
  });

  test('6b: a claim of the platform carries the label that fits it: the placeholder form is REPORTED, the cached token and the login are UNVERIFIED, and the unsourced sentence of route 3 is gone', () => {
    const text = guide();
    const sentences = text.split(/(?<=\.)\s+/);
    const labelOf = (start) => {
      const found = sentences.find((sentence) => sentence.startsWith(start));
      expect({ start, found: found !== undefined }).toEqual({
        start,
        found: true,
      });
      return found;
    };
    // that AM resolves the placeholder, and stops answering without the ESV, was seen in one report
    expect(
      labelOf('That AM resolves such a placeholder when it starts')
    ).toContain('**REPORTED**');
    // the token that was cached before the failure: not tried
    expect(
      labelOf('Whether a token that was cached before the failure')
    ).toContain('**UNVERIFIED**');
    // the login: expected from how frodo logs in, not tried against a tenant
    expect(labelOf('This is **UNVERIFIED** against a tenant')).toContain(
      'was not tried'
    );
    // route 3 has no source for "it does not depend on frodo or on AM answering": it is labelled, and says that frodo cannot do it
    expect(text).not.toContain('does not depend on frodo');
    expect(text).toMatch(
      /names this route\. \*\*UNVERIFIED\*\*: frodo cannot do it, and whether and how Ping Identity support offers it was not checked/
    );
  });

  test('6c: every DOCUMENTED claim cites the page that documents it, or says that it is the same page', () => {
    const lines = guide()
      .split('\n')
      .filter((line) => /\*\*DOCUMENTED:?\*\*/.test(line))
      // the line that explains the labels names all three words and documents nothing
      .filter((line) => !line.includes('carries a label'));
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const line of lines) {
      expect({
        line,
        cites:
          /\]\(https:\/\/(docs\.pingidentity\.com|www\.rfc-editor\.org)\//.test(
            line
          ) || /\bsame page\b/.test(line),
      }).toEqual({ line, cites: true });
    }
  });

  test('6d: says that the documented form for reading an ESV needs its ESV to exist too, and that frodo does not check it', () => {
    const text = guide();
    expect(text).toContain(
      '**frodo does not check the form that Ping documents** for reading an ESV in an AM script, `systemEnv.getProperty("esv.my.variable")`, either. That ESV must exist as well'
    );
    expect(text).toContain(
      'that ESV must exist as well, and frodo does not check this form.'
    );
  });

  test('6e: says that a configuration object is refused in the same way, that the option is on the commands that push a file set, and that a missing ESV in configuration was not measured', () => {
    const text = guide();
    expect(text).toContain(
      '**It refuses a configuration object in the same way**'
    );
    expect(text).toContain(
      '`config push` command pushes the files of a file set'
    );
    // what the guard does for configuration rests on what a wrong guess costs, and the guide says that it was not measured
    expect(text).toMatch(
      /That a missing ESV in a configuration value stops AM was not measured \(\*\*UNVERIFIED\*\*\)/
    );
    expect(text).toContain(
      'on the commands that write script text and on the `config push` commands that push the files of a file set'
    );
    // the commands whose library calls check script text only are named, so the page does not promise more than they do
    expect(text).toContain(
      'check script text only: a configuration file that they write is not checked'
    );
    // the two commands that push a file set and check some of their paths only say which, in the words of their help
    const steps = ALL_STATIC_STEPS_WITHOUT_ESV_CHECK.map(
      (step) => `\`${step}\``
    );
    expect(text).toContain(
      `\`config push all-static\` writes the files of the steps ${steps.slice(0, -1).join(', ')} and ${steps[steps.length - 1]} without a refusal (and its \`journeys\` step checks only the script text in a journey)`
    );
    expect(text).toContain(
      '`config push oauth2-agents` refuses an agent but writes an OAuth2 client without a refusal'
    );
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
