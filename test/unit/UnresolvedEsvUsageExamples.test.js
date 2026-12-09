import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  extractExamples,
  fullName,
  loadCommandTree,
  renderFullHelp,
} from '../utils/CommandExamples.js';

/**
 * Every command that has `--allow-unresolved-esv` shows it in a line of its `Usage Examples:` (frodo-cli#1625,
 * Part B). The option lets a person write script text that names an ESV that does not exist, so a person who reads
 * `-hhh` has to meet it in an example that says when to use it. That the example runs as written, opens no prompt
 * and names a target is checked for every example by UsageExampleOperands.test.js; which commands have the option
 * is pinned by UnresolvedEsvOption.test.js; what the option does is in UnresolvedEsvFakeTenant.test.js. This test
 * only keeps an example from being dropped later.
 */

const OPTION = '--allow-unresolved-esv';

/**
 * Commands that have the option and are not commands that write script text themselves. `frodo mcp server start`
 * has it for the person who starts the server: its tools write the text, and its help is about the server.
 */
const NOT_COMMANDS_THAT_WRITE = ['frodo mcp server start'];

const originalArgv = process.argv;
let withOption = [];

beforeAll(async () => {
  // The examples are only rendered for -hhh (see FrodoCommand.addHelpText).
  process.argv = [...originalArgv, '--help-all'];
  const { leaves } = await loadCommandTree();
  withOption = leaves
    .filter((leaf) => leaf.options.some((option) => option.long === OPTION))
    .filter((leaf) => !NOT_COMMANDS_THAT_WRITE.includes(fullName(leaf)))
    .map((leaf) => ({
      name: fullName(leaf),
      examples: extractExamples(renderFullHelp(leaf)),
    }));
});

afterAll(() => {
  process.argv = originalArgv;
});

describe('the usage examples of the commands that have --allow-unresolved-esv', () => {
  it('finds the commands (it does not run on nothing)', () => {
    expect(withOption.length).toBeGreaterThanOrEqual(15);
  });

  it('shows the option in a line of the `Usage Examples:` of every one of them', () => {
    const without = withOption
      .filter(
        ({ name, examples }) =>
          !examples.some(
            (example) =>
              example.startsWith(`${name} `) &&
              example.split(/\s+/).includes(OPTION)
          )
      )
      .map(({ name }) => name);
    if (without.length > 0) {
      throw new Error(
        `These commands have ${OPTION} but no usage example that passes it:\n` +
          without.map((name) => `  ${name}`).join('\n') +
          `\n\nAdd a sentence and a line to the Usage Examples of the command (src/cli/...), in the words of the ` +
          `examples of frodo script import: a script that names an ESV that does not exist yet, and only if the ESV will exist when AM next starts.`
      );
    }
  });
});
