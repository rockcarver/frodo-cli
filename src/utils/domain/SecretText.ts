/**
 * What a person typed or a process wrote, without its secrets, for what the command line keeps or shows of it: the lines
 * of the history of `frodo shell` and the lines of the web console.
 *
 * What counts as a secret is the library's (`frodo.utils.secrets.maskSecretText`, core record 0032). The library cannot
 * know the options of this command line, so the values of the options that are marked secret (`SECRET_FLAGS`) are taken
 * out here first: `--value x`, `--value=x`, a value in quotes and a JSON map in braces.
 *
 * Each expression reads a text once: what is typed into the web console and what a process writes can be long.
 */
import { frodo } from '@rockcarver/frodo-lib';

/**
 * The long flags of the options that the command line marks secret (`markSecret`), for what reads a command line as a
 * text and has no command to ask. `test/unit/SecretText.test.js` holds the list to the options of the command tree.
 */
export const SECRET_FLAGS: readonly string[] = [
  '--authentication-header-overrides',
  '--basic-password',
  '--client-secret',
  '--configuration-header-overrides',
  '--log-api-secret',
  '--mcp-auth-token',
  '--passphrase',
  '--password',
  '--value',
];

/** The short forms of secret options, each with the command that declares it: the letter alone says nothing. */
export const SECRET_SHORT_FLAGS: readonly {
  command: string;
  flag: string;
}[] = [{ command: 'get-access-token', flag: '-s' }];

const MASK = '<redacted>';

// a string in quotes, also one that is not closed (the text was cut)
const DOUBLE_QUOTED = `"[^"\\\\]*(?:\\\\.[^"\\\\]*)*"?`;
const SINGLE_QUOTED = `'[^'\\\\]*(?:\\\\.[^'\\\\]*)*'?`;
// a map in braces as the header options take it: strings and what stands between them, no map in a map
const BRACED = `\\{[^{}"']*(?:(?:${DOUBLE_QUOTED}|${SINGLE_QUOTED})[^{}"']*)*\\}?`;
const VALUE = `${DOUBLE_QUOTED}|${SINGLE_QUOTED}|${BRACED}|[^\\s"']+`;

/**
 * One of the flags and its value: any value after `=`, and after blanks one that does not start with a hyphen, which
 * would be the next option.
 */
const flagAndValue = (flags: readonly string[]): RegExp =>
  new RegExp(
    `(?<![\\w-])(${flags.join('|')})(=|[ \\t]+(?![- \\t]))(?:${VALUE})`,
    'g'
  );

const LONG_FLAGS = flagAndValue(SECRET_FLAGS);
const SHORT_FLAGS = SECRET_SHORT_FLAGS.map(({ command, flag }) => ({
  command,
  expression: flagAndValue([flag]),
}));

/**
 * A text without the values of its secrets. Masking it again changes nothing.
 * @param {string} text a typed line, several lines, or a line that a process wrote
 * @returns {string} the text with `<redacted>` in the place of every secret
 */
export function maskTypedText(text: string): string {
  let masked = text.replace(LONG_FLAGS, `$1$2${MASK}`);
  for (const { command, expression } of SHORT_FLAGS) {
    if (masked.includes(command)) {
      masked = masked.replace(expression, `$1$2${MASK}`);
    }
  }
  return frodo.utils.secrets.maskSecretText(masked);
}
