/**
 * How a value is written after its option in a command line that a person copies (the command preview of the
 * interactive prompts and the command in the footer of a question). This file imports nothing, so that code that
 * draws no prompt can use it.
 */

/** What makes a value need quotes: white space, quotes and what the shell (the Windows command line) reads as its own. */
const NEEDS_QUOTES_POSIX = /[\s"'\\$`&|;<>(){}*?[\]!#]/;
const NEEDS_QUOTES_WINDOWS = /[\s"&|<>^()%!]/;

/**
 * A value as it is typed after its flag: as it is, or in quotes when it has a
 * space or a character the shell would read as its own (a path such as
 * `My Documents/export.json`). Single quotes, or double quotes on Windows.
 */
export function quoteForCommandLine(
  value: string,
  windows: boolean = process.platform === 'win32'
): string {
  const special = windows ? NEEDS_QUOTES_WINDOWS : NEEDS_QUOTES_POSIX;
  if (value !== '' && !special.test(value)) return value;
  return windows
    ? `"${value.replace(/"/g, '\\"')}"`
    : `'${value.replace(/'/g, `'\\''`)}'`;
}
