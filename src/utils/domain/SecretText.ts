/**
 * What a person typed or a process wrote, without its secrets, for what the command line keeps or shows of it: the lines
 * of the history of `frodo shell` and the lines of the web console.
 *
 * What counts as a secret is the library's (`frodo.utils.secrets.maskSecretText`, core record 0032). The library cannot
 * know this command line, so what only it can tell is taken out here first:
 * - the values of the options that are marked secret (`SECRET_FLAGS`): `--value x`, `--value=x`, a value in quotes, a
 *   map in braces, and for a short form also a value that is attached to it (`-sx`);
 * - in a line that was typed as a command of frodo, every word from the fourth on: the password that a command takes as
 *   an argument is one of them. The shell runs JavaScript, so such a line was never run and nothing is lost that runs.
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

/**
 * The names and aliases of the command groups, for a command that is typed without `frodo` in front, as the prompt of the
 * shell invites. `test/unit/SecretText.test.js` holds the list to the command tree.
 */
export const COMMAND_GROUPS: readonly string[] = [
  'admin',
  'agent',
  'aiagent',
  'app',
  'authn',
  'authz',
  'config',
  'config-manager',
  'conn',
  'connector',
  'dcc',
  'debug',
  'email',
  'esv',
  'feature',
  'idm',
  'idp',
  'iga',
  'info',
  'journey',
  'log',
  'login',
  'mapping',
  'mcp',
  'node',
  'oauth',
  'realm',
  'role',
  'saml',
  'script',
  'secretstore',
  'security',
  'server',
  'service',
  'session',
  'settings',
  'shell',
  'theme',
];

const MASK = '<redacted>';

// a string in quotes, also one that is not closed (the text was cut)
const DOUBLE_QUOTED = `"[^"\\\\]*(?:\\\\.[^"\\\\]*)*"?`;
const SINGLE_QUOTED = `'[^'\\\\]*(?:\\\\.[^'\\\\]*)*'?`;
// what a text processor makes of quotes
const TYPOGRAPHIC = `“[^“”]*”?|‘[^‘’]*’?`;
/** One word of a command line: parts in quotes and parts without that touch. */
const WORD = `(?:${DOUBLE_QUOTED}|${SINGLE_QUOTED}|${TYPOGRAPHIC}|[^\\s"'“‘]+)+`;
// a map in braces, as the header options take it: the rest of its line, so that no map in it ends it early
const VALUE = `\\{[^\\n]*|${WORD}`;

// after a flag, any next word is its value (an option that requires one takes it whatever it begins with), but for
// the name of a long option
const AFTER_BLANKS = `[ \\t]+(?![ \\t]|--[a-z][a-z-]*(?![^\\s=]))`;

/** An option of those that are given, what separates it from its value, and the value. */
const optionAndValue = (options: string, separator: string): RegExp =>
  new RegExp(`(?<![\\w-])(${options})(${separator})(?:${VALUE})`, 'g');

const LONG_FLAGS = optionAndValue(SECRET_FLAGS.join('|'), `=|${AFTER_BLANKS}`);

// a short form: alone or last in a cluster of letters, its value attached or after it
const SHORT_FLAGS = SECRET_SHORT_FLAGS.map(({ command, flag }) => ({
  command,
  expression: optionAndValue(
    `-(?!-)[A-Za-z]*?${flag.slice(1)}`,
    `=|${AFTER_BLANKS}|(?=[^\\s=])`
  ),
}));

// `frodo` and a word, wherever it stands, or a group of frodo and a word at the start of a line. The word is no operator
// of JavaScript (`journey in journeys`).
const NEXT_WORD = `[ \\t]+(?!(?:in|instanceof|of|as|satisfies)(?![\\w-]))(?=[\\w"'“‘]|--?[A-Za-z])`;
const COMMAND = new RegExp(
  `(?<![\\w.$-])frodo(?=${NEXT_WORD})|^[ \\t]*(?:[$!][ \\t]*)?(?=(?:${COMMAND_GROUPS.join('|')})${NEXT_WORD})`
);

/** A line with the lines that a backslash at its end continues. */
const LOGICAL_LINE_END = /((?<!\\\r?)\n)/;

const WORDS = new RegExp(WORD, 'g');

/** What reads as the name of an option, and is therefore no word of the command. A value can begin with a hyphen too. */
const OPTION_NAME = /^(?:-[A-Za-z]|--[a-z][a-z-]*(?:=[^]*)?)$/;

/** The first word of a command line that is replaced: no password that is an argument stands before it. */
const FIRST_MASKED_WORD = 4;

/** A line of a command with every word from the fourth on replaced; its options and their names stay. */
function maskCommandLine(line: string): string {
  const start = COMMAND.exec(line);
  if (!start) return line;
  const at = start.index + start[0].length;
  let words = 0;
  const rest = line.slice(at).replace(WORDS, (word) => {
    if (OPTION_NAME.test(word) || word === '\\') return word;
    words += 1;
    return words < FIRST_MASKED_WORD ? word : MASK;
  });
  return line.slice(0, at) + rest;
}

/** The values of the secret options of a text. */
function maskOptionValues(text: string): string {
  let masked = text.replace(LONG_FLAGS, `$1$2${MASK}`);
  for (const { command, expression } of SHORT_FLAGS) {
    if (masked.includes(command)) {
      masked = masked.replace(expression, `$1$2${MASK}`);
    }
  }
  return masked;
}

/**
 * What a process wrote, without the values of its secrets. Masking it again changes nothing.
 * @param {string} text a line that a process wrote
 * @returns {string} the text with `<redacted>` in the place of every secret
 */
export function maskOutputText(text: string): string {
  return frodo.utils.secrets.maskSecretText(maskOptionValues(text));
}

/**
 * What a person typed, without the values of its secrets: also the words of a line typed as a command of frodo that can
 * be a password. Masking it again changes nothing.
 * @param {string} text a typed line, or several lines
 * @returns {string} the text with `<redacted>` in the place of every secret
 */
export function maskTypedText(text: string): string {
  const lines = maskOptionValues(text)
    .split(LOGICAL_LINE_END)
    .map(maskCommandLine)
    .join('');
  return frodo.utils.secrets.maskSecretText(lines);
}
