/**
 * Whether the person said that nobody is to be asked: `FRODO_NO_PROMPT`, or
 * `--no-prompt` (and the surfaces that turn prompting off for good). A module
 * of its own with no imports, because a sign-in reads it too: unlike the gate
 * (`canPrompt` in PromptGateState) it says nothing about a terminal, and what
 * a sign-in asks for can still be piped in.
 */

/** Module-scoped hard kill switch for protocol-channel surfaces. */
let neverPrompt = false;

/** Whether the command line said `--no-prompt`. */
let noPromptGiven = false;

/**
 * Permanently disables prompting for the remainder of this process. Used
 * by surfaces whose stdin/stdout are a protocol channel by construction
 * (e.g. the MCP server's stdio transport) as belt-and-braces alongside
 * the natural isTTY check.
 */
export function setNeverPrompt(): void {
  neverPrompt = true;
}

/**
 * The `--no-prompt` option of a command line: prompting is off, and it is the
 * person who said so.
 */
export function setNoPromptOption(): void {
  noPromptGiven = true;
  neverPrompt = true;
}

/**
 * Test-only escape hatch: clears the kill switch so a test can exercise
 * the other gate conditions in any order. Not part of the product
 * surface.
 */
export function resetNeverPromptForTests(): void {
  neverPrompt = false;
  noPromptGiven = false;
}

/** Whether prompting was turned off by the variable or by the option. */
export function promptingOptedOut(): boolean {
  return neverPrompt || !!process.env.FRODO_NO_PROMPT;
}

/**
 * Whether the person said so, with `FRODO_NO_PROMPT` or `--no-prompt`, and not
 * only a server that turned prompting off for itself: the person who starts an
 * HTTP server can still type the code of the sign-in that they chose.
 */
export function personOptedOut(): boolean {
  return noPromptGiven || !!process.env.FRODO_NO_PROMPT;
}
