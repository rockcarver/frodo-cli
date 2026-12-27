/**
 * Ctrl+C at a prompt: the run was interrupted, so it ends with exit code 130
 * (record 0074), as a run with no prompt does, which the signal itself ends.
 * A prompt gets no signal (its terminal is in raw mode): readline reads the key
 * and inquirer rejects the prompt with ExitPromptError, which many places catch
 * and turn into a failure (exit code 1). So the key is noted where readline
 * reads it (the shim of EscapeSequenceTimeout.ts, which every prompt's
 * interface goes through) and the code is set when the process ends, after all
 * of those places.
 *
 * Zero-import, like its two neighbours ExitAll and EscapeSequenceTimeout.
 */

const INTERRUPTED_EXIT_CODE = 130;

let interrupted = false;
let hooked = false;

/** Says that Ctrl+C was pressed at a prompt. */
export function notePromptInterrupt(): void {
  interrupted = true;
  if (hooked) return;
  hooked = true;
  process.on('exit', () => {
    if (interrupted) process.exitCode = INTERRUPTED_EXIT_CODE;
  });
}

/**
 * Whether Ctrl+C was pressed at a prompt. A catch that reads a rejected prompt
 * as "no value" asks this first: Ctrl+C ends the command.
 * @returns true after Ctrl+C
 */
export function promptInterrupted(): boolean {
  return interrupted;
}

/** For a live view, which Ctrl+C quits: that is its normal end, not an interrupted run. */
export function forgetPromptInterrupt(): void {
  interrupted = false;
}
