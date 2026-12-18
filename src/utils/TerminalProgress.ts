import { state } from '@rockcarver/frodo-lib';
import {
  createProgressIndicator,
  stopProgressIndicator,
  updateProgressIndicator,
} from './Console';

/** A progress indicator that is drawn only at a terminal, and the two calls to drive it. */
export interface TerminalProgress {
  /**
   * Shows what the run is doing now.
   * @param {string} message what the run is doing, one line
   * @param {number} [done] how many units are finished; a bar advances by one without it
   * @param {number} [total] the number of units, when it changed
   */
  update(message: string, done?: number, total?: number): void;
  /** Takes the indicator off the screen. Stopping it again, or updating it after it was stopped, does nothing. */
  stop(): void;
}

/**
 * Shows the work of a long run on stderr, and only at a terminal: a progress bar for `total` units, or a spinner
 * when the number of units is not known. There is nothing to show, and nothing is drawn, when stderr is not a
 * terminal (a pipe or a file never gets screen control sequences), when the command runs with `-v` (the plain
 * lines of `-v` and a bar on the same screen garble each other), and for a run of no units. What a command prints
 * on stdout does not depend on any of this: the indicator goes through the progress functions of the console,
 * which draw on stderr.
 *
 * The caller stops the indicator in a `finally`, so that no exit path leaves one that keeps drawing.
 * @param {number} [total] the number of units of the run: a bar for one or more, a spinner when absent, nothing when 0
 * @param {string} [message] what is shown before the first update
 * @returns {TerminalProgress} the indicator, which does nothing where nothing is drawn
 */
export function terminalProgress(
  total?: number,
  message: string = ''
): TerminalProgress {
  if (!process.stderr.isTTY || state.getVerbose() || total === 0) {
    return { update: () => undefined, stop: () => undefined };
  }
  const id = createProgressIndicator(
    total === undefined ? 'indeterminate' : 'determinate',
    total,
    message
  );
  let stopped = false;
  return {
    update: (text, done, count) => {
      if (stopped) return;
      if (count === undefined) updateProgressIndicator(id, text, done);
      else updateProgressIndicator(id, text, done, count);
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      stopProgressIndicator(id);
    },
  };
}
