import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';

/**
 * A newcomer copies what the command template and the guidance tell them. The
 * template once said to print the object of a `--json` option with
 * `printMessage(thing, 'data')`, which does not print JSON: an object given to
 * `printMessage` is dumped as a JavaScript value (`console.dir`, with
 * colours), and only an output file makes it JSON. The commands of the
 * repository print `printMessage(JSON.stringify(thing, null, 2), 'data')`.
 * This fails when the template or the guidance tells anyone to print a bare
 * value as data, and when they stop saying how to print the JSON.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const TEMPLATE_FOLDER = 'src/cli/_template';
const GUIDANCE = [
  '.github/instructions/cli-commands.instructions.md',
  'docs/CONTRIBUTE.md',
  '.claude/skills/add-a-cli-command/SKILL.md',
];
const JSON_PRINT = "printMessage(JSON.stringify(thing, null, 2), 'data')";

/**
 * The first argument of every `printMessage(first, 'data')` in a text, as written. The arguments are told apart at the
 * commas that are outside brackets and quotes.
 */
function dataPrints(text) {
  const prints = [];
  for (
    let at = text.indexOf('printMessage(');
    at >= 0;
    at = text.indexOf('printMessage(', at + 1)
  ) {
    const args = [];
    let from = at + 'printMessage('.length;
    let depth = 0;
    let quote = null;
    for (let i = from; i < text.length; i += 1) {
      const char = text[i];
      if (quote) {
        if (char === '\\') i += 1;
        else if (char === quote) quote = null;
      } else if (char === "'" || char === '"' || char === '`') {
        quote = char;
      } else if ('([{'.includes(char)) {
        depth += 1;
      } else if (')]}'.includes(char)) {
        if (depth === 0) {
          args.push(text.slice(from, i).trim());
          break;
        }
        depth -= 1;
      } else if (char === ',' && depth === 0) {
        args.push(text.slice(from, i).trim());
        from = i + 1;
      }
    }
    if (args[1] === "'data'") prints.push(args[0]);
  }
  return prints;
}

/** The first arguments that are a bare value (`thing`, `result.thing`): an object that `printMessage` would dump. */
const bareValues = (text) =>
  dataPrints(text).filter((first) => /^[A-Za-z_$][\w$.]*$/.test(first));

describe('what the command template and the guidance say about printing --json', () => {
  const files = [
    ...fs
      .readdirSync(path.join(ROOT, TEMPLATE_FOLDER))
      .filter((name) => name.endsWith('.ts'))
      .map((name) => `${TEMPLATE_FOLDER}/${name}`),
    ...GUIDANCE,
  ];
  const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

  it('looks at the template files and the three guidance files', () => {
    expect(files).toContain(`${TEMPLATE_FOLDER}/something-describe.ts`);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files)
      expect(fs.existsSync(path.join(ROOT, file))).toBe(true);
  });

  it('never tells anyone to print a bare value as data: that is a dump, not JSON', () => {
    for (const file of files) {
      expect([file, bareValues(read(file))]).toEqual([file, []]);
    }
  });

  it('tells the template and each guidance file to print the object of --json as JSON text', () => {
    for (const file of [
      `${TEMPLATE_FOLDER}/something-describe.ts`,
      ...GUIDANCE,
    ]) {
      expect([file, read(file).includes(JSON_PRINT)]).toEqual([file, true]);
    }
  });

  it('tells the bare value from the JSON text, by the text of a call', () => {
    expect(dataPrints("printMessage(thing, 'data')")).toEqual(['thing']);
    expect(bareValues("printMessage(thing, 'data')")).toEqual(['thing']);
    expect(
      bareValues("// print it with printMessage(result.thing, 'data').")
    ).toEqual(['result.thing']);
    expect(bareValues(`${JSON_PRINT};`)).toEqual([]);
    expect(
      bareValues("printMessage(JSON.stringify(a, ['x', 'y'], 2), 'data')")
    ).toEqual([]);
    // text, a call or another message type is no dump of an object
    expect(bareValues("printMessage(table.toString(), 'data')")).toEqual([]);
    expect(bareValues("printMessage(`a, b`, 'data')")).toEqual([]);
    expect(bareValues("printMessage(thing, 'error')")).toEqual([]);
    expect(bareValues("`printMessage` itself dumps an object, 'data'")).toEqual(
      []
    );
  });
});
