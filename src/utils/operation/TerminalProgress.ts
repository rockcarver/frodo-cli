import { state } from '@rockcarver/frodo-lib';
import { printable } from '../PlainName';
import {
  createProgressIndicator,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../terminal/Console';

/** A progress indicator that is drawn only at a terminal, and the two calls to drive it. */
export interface TerminalProgress {
  /**
   * Shows what the run is doing now.
   * @param {string} message what the run is doing, one line; a control or format character in it is written out
   * @param {number} [done] how many units are finished, kept between 0 and the number of units; a bar advances by one without it
   * @param {number} [total] the number of units, when it changed
   */
  update(message: string, done?: number, total?: number): void;
  /** Takes the indicator off the screen. Stopping it again, or updating it after it was stopped, does nothing. */
  stop(): void;
}

/** A number of units that a bar can show: finite and not negative. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * The units done as a bar can show them: a number between 0 and the number of units (when it is known).
 * A value that is not a number, or is not finite, counts as 0 unless it is positive infinity, which counts as all.
 * @param {unknown} done the units done, as the caller gave them
 * @param {number | undefined} total the number of units, when there is a bar
 * @returns {number | undefined} the units done, undefined when the caller gave none
 */
function unitsDone(
  done: unknown,
  total: number | undefined
): number | undefined {
  if (done === undefined) return undefined;
  if (typeof done !== 'number' || Number.isNaN(done) || done < 0) return 0;
  if (total === undefined) return Number.isFinite(done) ? done : 0;
  return Math.min(done, total);
}

/**
 * Shows the work of a long run on stderr, and only at a terminal: a progress bar for `total` units, or a spinner
 * when the number of units is not known. There is nothing to show, and nothing is drawn, when stderr is not a
 * terminal (a pipe or a file never gets screen control sequences), when the command runs with `--verbose` or
 * `--debug` (their plain lines would be eaten or garbled by a bar on the same screen), and for a run of no
 * units. What a command prints on stdout does not depend on any of this: the indicator goes through the progress
 * functions of the console, which draw on stderr.
 *
 * What the caller gives is made fit for the screen: a control or format character of a message (an escape
 * sequence, a line break) is written out as `\uXXXX`, so that a name from a tenant cannot change what the
 * terminal shows, and the units done are kept between 0 and the number of units, whatever number is given.
 *
 * The caller stops the indicator in a `finally`, so that no exit path leaves one that keeps drawing.
 * @param {number} [total] the number of units of the run: a bar for one or more, a spinner when absent or not a count, nothing when 0
 * @param {string} [message] what is shown before the first update
 * @returns {TerminalProgress} the indicator, which does nothing where nothing is drawn
 */
export function terminalProgress(
  total?: number,
  message: string = ''
): TerminalProgress {
  if (
    !process.stderr.isTTY ||
    state.getVerbose() ||
    state.getDebug() ||
    total === 0
  ) {
    return { update: () => undefined, stop: () => undefined };
  }
  // the number of units of a bar; a spinner has none
  let units = isCount(total) ? total : undefined;
  const id = createProgressIndicator(
    units === undefined ? 'indeterminate' : 'determinate',
    units,
    printable(message)
  );
  let stopped = false;
  return {
    update: (text, done, count) => {
      if (stopped) return;
      const moreUnits = units !== undefined && isCount(count);
      if (moreUnits) units = count;
      const shown = unitsDone(done, units);
      if (moreUnits) {
        updateProgressIndicator(id, printable(text), shown, count);
      } else updateProgressIndicator(id, printable(text), shown);
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      stopProgressIndicator(id);
    },
  };
}
