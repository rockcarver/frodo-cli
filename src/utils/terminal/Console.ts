/* eslint-disable no-console */
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import {
  frodo,
  FrodoError,
  state,
  type ProgressIndicatorStatusType,
  type ProgressIndicatorType,
} from '@rockcarver/frodo-lib';
import Table, { Table as TableType } from 'cli-table3';
import { stderr as logUpdateStderr } from 'log-update';
import { accessAdviceFor } from '../AccessErrorAdvice';
import { airGappedHintFor } from '../advice/AirGapHint';
import { dccHintOnce } from '../advice/DccHint';
import { esvPlaceholderHintOnce } from '../advice/EsvPlaceholderHint';
import { clearTransientFrame } from '../interactive/TransientFrame';
import c from './ColorTheme';
import {
  renderDocument,
  type DocumentPart,
  type LayoutOptions,
} from './PropertyLayout';
import { terminalSafe, terminalSafeCell } from './TerminalSafe';

const arcSpinner = {
  frames: ['◜', '◠', '◝', '◞', '◡', '◟'],
};

const { appendTextToFile } = frodo.utils;

const indicators = new Map<string, any>();
let renderInterval: NodeJS.Timeout | null = null;

function writeObjectToStderr(
  message: object,
  depth: number,
  color: (value: string) => string = (value) => value
): void {
  console.error(
    terminalSafe(color(inspect(message, { depth, colors: false })))
  );
}

/**
 * Writes what a person reads to stderr. It can hold values of the tenant, so no
 * control sequence but a color gets through (see `terminalSafe`).
 * @param {string} message the message
 * @param {boolean} newline whether to end the line
 */
function writeTextToStderr(message: string, newline: boolean): void {
  if (newline) {
    console.error(terminalSafe(message));
  } else {
    process.stderr.write(terminalSafe(message));
  }
}

/**
 * Output a message in default color to stdout or append to `state.getOutputFile()`
 * @param {string | object} message the message
 */
function data(message: string | object, newline = true) {
  if (message === null || message === undefined || message === '') return;
  if (state.getOutputFile()) {
    if (typeof message === 'object') {
      message = JSON.stringify(message, null, 2);
    }
    if (newline) {
      message += '\n';
    }
    appendTextToFile(message, state.getOutputFile());
  } else if (typeof message === 'object') {
    console.dir(message, {
      depth: 10,
      maxArrayLength: null,
      colors: process.env.NO_COLOR === undefined,
    });
  } else {
    // data that goes into a pipe or a file is what it is; a terminal gets it
    // without control sequences
    const shown =
      process.stdout.isTTY && typeof message === 'string'
        ? terminalSafe(message)
        : message;
    if (newline) {
      console.log(shown);
    } else {
      process.stdout.write(shown);
    }
  }
}

/**
 * Output a default color message to stderr
 * @param {Object} message the message
 */
function text(message: string | object, newline = true) {
  if (!message) return;
  if (typeof message === 'object') {
    writeObjectToStderr(message, 3);
  } else {
    writeTextToStderr(message, newline);
  }
}

/**
 * Output a message in the "positive" color to stderr
 * @param {Object} message the message
 */
function success(message: string | object, newline = true) {
  if (!message) return;
  if (typeof message === 'object') {
    writeObjectToStderr(message, 3, c.positive);
  } else {
    writeTextToStderr(c.positive(message), newline);
  }
}

/**
 * Output a message in cyan to stderr
 * @param {Object} message the message
 */
function info(message: string | object, newline = true) {
  if (!message) return;
  if (typeof message === 'object') {
    writeObjectToStderr(message, 3, c.command);
  } else {
    writeTextToStderr(c.command(message), newline);
  }
}

/**
 * Output a message in yellow to stderr
 * @param {Object} message the message
 */
function warn(message: string | object, newline = true) {
  if (!message) return;
  if (typeof message === 'object') {
    writeObjectToStderr(message, 3, c.warning);
  } else {
    writeTextToStderr(c.warning(message), newline);
  }
}

/**
 * Output a message in red to stderr
 * @param {Object} message the message
 */
function error(message: string | object, newline = true) {
  if (!message) return;
  if (typeof message === 'object') {
    writeObjectToStderr(message, 3, c.error);
  } else {
    writeTextToStderr(c.error(message), newline);
  }
}

/**
 * Output a debug message
 * @param {string | object} message the message
 */
function debug(message: string | object, newline = true) {
  if (!message) return;
  if (typeof message === 'object') {
    writeObjectToStderr(message, 6, c.debug);
  } else {
    writeTextToStderr(c.debug(message), newline);
  }
}

/**
 * Output a curlirize message
 * @param {string} message the message
 */
function curlirize(message: string) {
  if (!message) return;
  printMessage(c.command(message));
}

/**
 * Output a message in default color to stderr
 * @param {Object} message the message
 */
export function verboseMessage(message) {
  if (!message) return;
  if (state.getVerbose()) {
    // a frame the connection page left on the screen gives way to the message
    clearTransientFrame();
    text(message);
  }
}

/**
 * What takes the values of the connection out of a debug line of text. The
 * program sets it (`app.ts`): the rules it uses are not the terminal's.
 */
let scrubDebugText: (text: string) => string = (text) => text;

/**
 * Sets what takes the values of the connection out of a debug line of text.
 * @param scrub the text without them
 */
export function setDebugScrub(scrub: (text: string) => string): void {
  scrubDebugText = scrub;
}

/**
 * A debug message as it may be written. This is the one place debug output
 * passes: the values of sensitive names and what is a credential by its shape
 * are replaced by the rules of the library, and a text is then read for the
 * values of the connection.
 * @param {string | object} message the message
 * @returns {string | object} what may be written
 */
function printableDebug(message: string | object): string | object {
  const named = frodo.utils.getPrintableResponseData({
    response: { data: message },
  }) as string | object;
  return typeof named === 'string' ? scrubDebugText(named) : named;
}

/**
 * Output a debug message
 * @param {Object} message the message
 */
export function debugMessage(message) {
  if (!message) return;
  if (state.getDebug()) {
    clearTransientFrame();
    debug(printableDebug(message));
  }
}

/**
 * Output a curlirize message
 * @param {Object} message the message
 */
export function curlirizeMessage(message) {
  if (!message) return;
  if (state.getCurlirize()) {
    curlirize(message);
  }
}

export type MessageType =
  'data' | 'text' | 'info' | 'warn' | 'error' | 'success';

/**
 * Prints a string message to console
 *
 * @param {string} message The string message to print
 * @param {MessageType} [type=text] All but type="data" will be written to stderr.
 * @param {boolean} [newline=true] Whether to add a newline at the end of message
 *
 */
// Two overloads: the first gives normal call sites real MessageType checking
// (catching e.g. a stray 'warning' that was silently falling through to
// plain text instead of hitting the 'warn' case); the second, looser
// `type?: string` signature exists only so `printMessage` itself stays
// assignable to frodo-lib's `state.setPrintHandler`, whose handler contract
// predates (and is shared by non-CLI consumers who can't use) this type.
export function printMessage(
  message: string | object,
  type?: MessageType,
  newline?: boolean
): void;
export function printMessage(
  message: string | object,
  type?: string,
  newline?: boolean
): void;
export function printMessage(
  message: string | object,
  type: string = 'text',
  newline = true
) {
  // a frame the page left on the screen while a login runs gives way to the message
  clearTransientFrame();
  if (indicators.size > 0) {
    logUpdateStderr.clear();
  }

  switch (type) {
    case 'data':
      data(message, newline);
      break;
    case 'text':
      text(message, newline);
      break;
    case 'info':
      info(message, newline);
      break;
    case 'warn':
      warn(message, newline);
      break;
    case 'error':
      error(message, newline);
      break;
    case 'success':
      success(message, newline);
      break;
    default:
      text(message, newline);
  }

  // Render progress indicators after message
  if (indicators.size > 0) {
    renderProgressIndicators();
  }
}

/**
 * Prints a message with the "info" type. Thin, canonical wrapper around
 * `printMessage(message, 'info')`, mirroring `verboseMessage`/`debugMessage`.
 */
export function infoMessage(message: string | object, newline = true) {
  printMessage(message, 'info', newline);
}

/**
 * Prints a message with the "warn" type. Thin, canonical wrapper around
 * `printMessage(message, 'warn')`, mirroring `verboseMessage`/`debugMessage`.
 */
export function warnMessage(message: string | object, newline = true) {
  printMessage(message, 'warn', newline);
}

/**
 * Prints a message with the "error" type. Thin, canonical wrapper around
 * `printMessage(message, 'error')`, mirroring `verboseMessage`/`debugMessage`.
 * Distinct from `printError(error, message?)` below, which understands and
 * formats an actual `Error`/`FrodoError` object -- this is for an arbitrary
 * error-styled string with no underlying Error object.
 */
export function errorMessage(message: string | object, newline = true) {
  printMessage(message, 'error', newline);
}

/**
 * Prints a message with the "success" type. Thin, canonical wrapper around
 * `printMessage(message, 'success')`, mirroring `verboseMessage`/`debugMessage`.
 */
export function successMessage(message: string | object, newline = true) {
  printMessage(message, 'success', newline);
}

/**
 * Prints an error message from an error object and an optional custom message
 *
 * @param error error object
 * @param message a line to print before it
 * @param write how the text of the error itself is written; as it is by default. The advice of the command line that
 *   follows it is not passed through it.
 */
export function printError(
  error: Error,
  message?: string,
  write: (text: string) => string = (text) => text
) {
  if (message) printMessage('' + message, 'error');
  switch (error.name) {
    case 'FrodoError':
      printMessage(
        write('' + (error as FrodoError).getCombinedMessage()),
        'error'
      );
      // An air-gapped refusal of the library states the fact and names no
      // option of this command line: the advice is ours (cli#1307).
      {
        const hint = airGappedHintFor(error);
        if (hint) printMessage(hint, 'info');
      }
      // A script text or a configuration object that names an ESV placeholder
      // for an ESV the tenant does not hold, or that could not be checked, was
      // not written (core 0030): the library states the facts, the way out is ours.
      {
        const hint = esvPlaceholderHintOnce(error);
        if (hint) printMessage(hint, 'info');
      }
      // An interactive login that lacks the reach for the command: name the
      // login and what to use instead (the library states the facts).
      {
        const advice = accessAdviceFor(error);
        if (advice) printMessage(advice, 'info');
      }
      break;

    case 'AxiosError': {
      const code = error['code'];
      const status = error['response'] ? error['response'].status : null;
      // the body of the answer as the library writes it into its own messages
      const data = error['response']
        ? (frodo.utils.getPrintableResponseData(error) as
            { message?: unknown; detail?: unknown } | null | undefined)
        : null;
      const message = data ? data.message : null;
      const detail = data ? data.detail : null;
      let errorMessage = 'HTTP client error';
      errorMessage += code ? `\n  Code: ${code}` : '';
      errorMessage += status ? `\n  Status: ${status}` : '';
      errorMessage += message ? `\n  Message: ${message}` : '';
      errorMessage += detail
        ? `\n  Detail: ${typeof detail === 'object' ? JSON.stringify(detail) : detail}`
        : '';
      printMessage(write(errorMessage), 'error');
      break;
    }

    default:
      printMessage(write(error.message), 'error');
      break;
  }
  // A write of static configuration that the tenant refused as not editable:
  // the answer of the platform says what is wrong, the way on is ours.
  const dccHint = dccHintOnce(
    error,
    state.getDirectConfigurationControl?.() === true
  );
  if (dccHint) printMessage(dccHint, 'info');
}

/**
 * Render progress indicators
 */
function renderProgressIndicators() {
  if (process.env.FRODO_TEST === '1') return;
  const lines: string[] = [];

  for (const ind of indicators.values()) {
    if (ind.type === 'determinate') {
      const percent =
        ind.total > 0 ? Math.floor((ind.current / ind.total) * 100) : 0;
      const barWidth = 40;
      const filledWidth = Math.floor((percent / 100) * barWidth);
      const emptyWidth = barWidth - filledWidth;

      const filledBar = '█'.repeat(filledWidth);
      const emptyBar = '░'.repeat(emptyWidth);
      const bar = c.command(`[${filledBar}${emptyBar}]`);

      const stats = c.muted(`${percent}% | ${ind.current}/${ind.total}`);
      const msg = ind.message ? ` ${ind.message}` : '';
      lines.push(`${bar} ${stats}${msg}`);
    } else {
      const frame = ind.spinner.frames[ind.frame % ind.spinner.frames.length];
      const spinnerIcon = c.command(frame);
      const msg = ind.message ? ` ${ind.message}` : '';

      lines.push(`${spinnerIcon}${msg}`);
    }
  }

  logUpdateStderr(terminalSafe(lines.join('\n')));
}

/**
 * Start the render loop for spinners
 */
function startRenderLoop() {
  if (renderInterval) return;

  renderInterval = setInterval(() => {
    for (const ind of indicators.values()) {
      if (ind.type === 'indeterminate') {
        ind.frame++;
      }
    }
    renderProgressIndicators();
  }, 80);
}

/**
 * Stop the render loop
 */
function stopRenderLoop() {
  if (renderInterval) {
    clearInterval(renderInterval);
    renderInterval = null;
  }
}

export function showSpinner(message: string) {
  return createProgressIndicator('indeterminate', 0, message);
}

export function succeedSpinner(message: string) {
  const id = createProgressIndicator('indeterminate', 0, message);
  stopProgressIndicator(id, message, 'success');
}

export function warnSpinner(message: string) {
  const id = createProgressIndicator('indeterminate', 0, message);
  stopProgressIndicator(id, message, 'warn');
}

export function failSpinner(message: string) {
  const id = createProgressIndicator('indeterminate', 0, message);
  stopProgressIndicator(id, message, 'fail');
}

/**
 * Creates a progress indicator
 * @param {ProgressIndicatorType} type type of progress indicator (determinate or indeterminate)
 * @param {number} [total] total amount of work for determinate indicators
 * @param {string} [message] message to display alongside the indicator
 * @returns {string} unique ID associated with the created progress indicator
 */

export function createProgressIndicator(
  type: ProgressIndicatorType,
  total: number = 0,
  message: string = ''
): string {
  const id = randomUUID();
  debugMessage(`createProgressIndicator: start [${id}]`);
  indicators.set(id, {
    id,
    type,
    message,
    spinner: arcSpinner,
    frame: 0,
    total,
    current: 0,
  });
  startRenderLoop();
  renderProgressIndicators();
  debugMessage(`createProgressIndicator: end [${id}]`);
  return id;
}

/**
 * Updates the progress indicator
 * @param {string} id unique ID associated with the progress indicator
 * @param {string} [message] message to display alongside the indicator
 * @param {number} [current] current progress value for determinate indicators
 * @param {number} [total] total amount of work for determinate indicators
 */
export function updateProgressIndicator(
  id: string,
  message?: string,
  current?: number,
  total?: number
) {
  // frodo-lib stops an indicator in a catch block also when the operation failed
  // before it created one, and then passes the id it never got: nothing to update
  if (id === undefined || id === null) {
    debugMessage(
      `updateProgressIndicator: no indicator was created, nothing to update`
    );
    return;
  }
  const ind = indicators.get(id);
  if (!ind) {
    warn(`Progress indicator ${id} not found.`);
    return;
  }
  if (message !== undefined) ind.message = message;
  if (total !== undefined) ind.total = total;
  if (ind.type === 'determinate') {
    if (current !== undefined) {
      ind.current = current;
    } else {
      ind.current = Math.min(ind.current + 1, ind.total);
    }
  }
  renderProgressIndicators();
}

/**
 * Stop and remove the progress indicator
 * @param {string} id unique ID associated with the progress indicator
 * @param {string} [message] message to display alongside the indicator
 * @param {ProgressIndicatorStatusType} [status='none'] status type for indeterminate indicators
 */
export function stopProgressIndicator(
  id: string,
  message?: string,
  status: ProgressIndicatorStatusType = 'none'
) {
  debugMessage(`stopProgressIndicator: start [${id}]`);

  // frodo-lib stops an indicator in a catch block also when the operation failed
  // before it created one, and then passes the id it never got: nothing to stop
  if (id === undefined || id === null) {
    debugMessage(
      `stopProgressIndicator: no indicator was created, nothing to stop`
    );
    return;
  }
  const ind = indicators.get(id);
  if (!ind) {
    warn(`Progress indicator ${id} not found.`);
    return;
  }

  if (message || status !== 'none') {
    logUpdateStderr.clear();
    let statusIcon: string;
    let colorFn = (s: string) => s;

    switch (status) {
      case 'success':
        statusIcon = '✔';
        colorFn = c.positive;
        break;
      case 'warn':
        statusIcon = '⚠';
        colorFn = c.warning;
        break;
      case 'fail':
        statusIcon = '✖';
        colorFn = c.error;
        break;
      default:
        statusIcon = '•';
      // colorFn stays the identity function -- "no particular status"
      // genuinely means no styling, not a color needing its own intent.
    }
    const finalMsg = message || ind.message;
    if (finalMsg) {
      console.error(terminalSafe(colorFn(`${statusIcon} ${finalMsg}`)));
    }
  }
  indicators.delete(id);
  if (indicators.size === 0) {
    stopRenderLoop();
    logUpdateStderr.clear();
    logUpdateStderr.done();
  } else {
    renderProgressIndicators();
  }
  debugMessage(`stopProgressIndicator end [${id}]`);
}

/**
 * Clean up all progress indicators
 */
export function cleanupProgressIndicators() {
  debugMessage(`cleanupProgressIndicators: start`);
  stopRenderLoop();
  indicators.clear();
  logUpdateStderr.clear();
  logUpdateStderr.done();
  debugMessage(`cleanupProgressIndicators end`);
}

/**
 * A table whose cells hold no control sequence but colors, wherever it is
 * written: a cell is often a value of the tenant. What was put into the table
 * stays as it is; only what is drawn is made safe.
 */
class TerminalTable extends Table {
  override toString(): string {
    const table = this as unknown as { options: { head: unknown } };
    const rows = Array.from({ length: this.length }, (_, at) => this[at]);
    const { head } = table.options;
    // by index: `map` and `splice` would build further tables
    rows.forEach((row, at) => {
      this[at] = terminalSafeCell(row);
    });
    table.options.head = terminalSafeCell(head);
    try {
      return super.toString();
    } finally {
      rows.forEach((row, at) => {
        this[at] = row;
      });
      table.options.head = head;
    }
  }
}

/**
 * Create an empty table
 * @param {string[]} head header row as an array of strings
 * @returns {any} an empty table
 */
export function createTable(head) {
  const table = new TerminalTable({
    head: head.map((h) => (typeof h === 'string' ? c.heading(h) : h)),
    chars: {
      top: '',
      'top-mid': '',
      'top-left': '',
      'top-right': '',
      bottom: '',
      'bottom-mid': '',
      'bottom-left': '',
      'bottom-right': '',
      left: '',
      'left-mid': '',
      mid: '',
      'mid-mid': '',
      right: '',
      'right-mid': '',
      middle: c.muted('│'),
    },
    style: { 'padding-left': 0, 'padding-right': 0, head: [], border: [] },
  });
  return table;
}

/**
 * Create a new key/value table
 * @returns {any} an empty key/value table
 * @deprecated Use `printDocument`.
 */
export function createKeyValueTable() {
  const table = new TerminalTable({
    chars: {
      top: '',
      'top-mid': '',
      'top-left': '',
      'top-right': '',
      bottom: '',
      'bottom-mid': '',
      'bottom-left': '',
      'bottom-right': '',
      left: '',
      'left-mid': '',
      mid: '',
      'mid-mid': '',
      right: '',
      'right-mid': '',
      middle: c.muted('│'),
    },
    style: { 'padding-left': 0, 'padding-right': 0, head: [], border: [] },
    wordWrap: true,
  });
  return table;
}

/**
 * Helper function to determine the total depth of an object
 * @param {Object} object input object
 * @returns {Number} total depth of the input object
 */
function getObjectDepth(object) {
  return Object(object) === object
    ? 1 + Math.max(-1, ...Object.values(object).map(getObjectDepth))
    : 0;
}

/**
 * Helper function to determine if an object has values
 * @param {Object} object input object
 * @returns {boolean} true of the object or any of its sub-objects contain values, false otherwise
 */
function hasValues(object) {
  let has = false;
  const keys = Object.keys(object);
  for (const key of keys) {
    if (Object(object[key]) !== object[key]) {
      return true;
    }
    has = has || hasValues(object[key]);
  }
  return has;
}

/**
 * Helper function (recursive) to add rows to an object table
 * @param {object} object object to render
 * @param {number} depth total depth of initial object
 * @param {number} level current level
 * @param {any} table the object table to add the rows to
 * @param {Object} keyMap optional JSON map to map raw config names to human readable names {'raw': 'readable'}
 * @returns the updated object table
 */
function addRows(object, depth, level, table, keyMap) {
  const space = '  ';
  const keys = Object.keys(object);
  for (const key of keys) {
    if (Object(object[key]) !== object[key]) {
      if (level === 1) {
        table.push([
          keyMap[key] ? c.heading(keyMap[key]) : c.heading(key),
          object[key],
        ]);
      } else {
        table.push([
          {
            hAlign: 'right',
            content: keyMap[key] ? c.heading(keyMap[key]) : c.heading(key),
          },
          object[key],
        ]);
      }
    }
  }
  for (const key of keys) {
    if (Object(object[key]) === object[key]) {
      // only print header if there are any values below
      if (hasValues(object[key])) {
        let indention = new Array(level).fill(space).join('');
        if (level < 3) indention = `\n${indention}`;
        table.push([
          indention.concat(
            keyMap[key] ? c.heading(keyMap[key]) : c.heading(key)
          ),
          '',
        ]);
      }

      table = addRows(object[key], depth, level + 1, table, keyMap);
    }
  }
  return table;
}

/**
 * Create and populate an object table from any JSON object. Use for describe commands.
 * @param {Object} object JSON object to create
 * @param {Object} keyMap optional JSON map to map raw config names to human readable names {'raw': 'readable'}
 * @returns {any} a table that can be printed to the console
 * The layout of `printDocument` has no `keyMap` equivalent yet: the first command that needs one adds a `labels` option.
 * @deprecated Use `printDocument(partsOfObject(object))`.
 */
export function createObjectTable(object, keyMap = {}) {
  const depth = getObjectDepth(object);

  const level = 0;

  const table = new TerminalTable({
    chars: {
      top: '',
      'top-mid': '',
      'top-left': '',
      'top-right': '',
      bottom: '',
      'bottom-mid': '',
      'bottom-left': '',
      'bottom-right': '',
      left: '',
      'left-mid': '',
      mid: '',
      'mid-mid': '',
      right: '',
      'right-mid': '',
      middle: c.muted('│'),
    },
    style: { 'padding-left': 0, 'padding-right': 0, head: [], border: [] },
  });
  addRows(object, depth, level + 1, table, keyMap);
  return table;
}

/**
 * Helper that gets multiple rows for a table for array data
 * @param table The table to push the rows to
 * @param rowName The name of the first row
 * @param array The array of data
 * @deprecated Use `printDocument` (a list of scalars is one row, one line per item).
 */
export function getTableRowsFromArray(
  table: TableType,
  rowName: string,
  array: string[]
): void {
  table.push([c.heading(rowName), array.length > 0 ? array[0] : '']);
  for (let i = 1; i < array.length; ++i) {
    table.push(['', array[i]]);
  }
}

/**
 * The width to wrap a printed document at: the columns of the terminal when
 * stdout is a terminal, and nothing (no wrapping at all) for a pipe, a file or
 * `--output-file`, so that `| grep` and a saved file keep one line per value.
 * A document that chooses between two forms by the width reads it here.
 */
export function documentWidth(): number | undefined {
  if (state.getOutputFile()) return undefined;
  const columns = process.stdout.isTTY ? process.stdout.columns : undefined;
  return typeof columns === 'number' && columns > 0 ? columns : undefined;
}

/**
 * Prints what a command describes: a document of parts (a heading, blocks of
 * label and value rows, headed sections) laid out by `renderDocument` of
 * `PropertyLayout.ts` and written to stdout as data, like any other output.
 * It knows nothing of `--json`: a command prints the library's object on that
 * branch and calls this only for the text a person reads.
 *
 * @param parts the document, or `partsOfObject(object)` for any plain object
 * @param options layout options; the width defaults to the terminal's when stdout is a terminal
 */
export function printDocument(
  parts: readonly DocumentPart[],
  options: LayoutOptions = {}
): void {
  printMessage(
    renderDocument(parts, { width: documentWidth(), ...options }),
    'data'
  );
}

/**
 * Helper that builds an IGA condition filter into a tree for better readability
 * @param {any} filter the filter
 * @returns {string[]} the tree representation string
 */
export function buildConditionFilterTreeOutput(
  filter: string | object,
  prefix = '',
  isFirst = true,
  isLast = false
): string[] {
  if (typeof filter !== 'object' || filter === null) return [String(filter)];
  const op = Object.keys(filter)[0];
  if (!op) return [];
  if (Array.isArray(filter)) {
    return Object.values(filter).flatMap((v, i, arr) => {
      return [
        ...buildConditionFilterTreeOutput(
          v,
          prefix,
          false,
          i === arr.length - 1
        ),
      ];
    });
  }
  if (op === 'and' || op === 'or') {
    return Object.entries(filter).flatMap(([k, v]) => {
      return [
        ...[isFirst ? k : prefix + (isLast ? '└── ' : '├── ') + k],
        ...buildConditionFilterTreeOutput(
          v,
          isFirst ? '' : prefix + (isLast ? '    ' : '│   '),
          false
        ),
      ];
    });
  }
  return Object.values(filter).map((v) => {
    const left = getConditionFilterValue(v.left ?? v.value ?? v.in_string);
    const right = getConditionFilterValue(
      v.right ?? v.prefix ?? v.suffix ?? v.search_string
    );
    return (
      prefix + (isLast ? '└── ' : '├── ') + String(`${left} ${op} ${right}`)
    );
  });
}

/**
 * The text of one side of a condition: a path as it is, a literal as its value.
 * A literal can be `false` or `0`, which are values and not an empty side.
 * @param {unknown} val the left or right side of the condition
 * @returns {unknown} what is printed for it
 */
function getConditionFilterValue(val: unknown) {
  if (typeof val === 'object' && val !== null) {
    return (val as { literal?: unknown }).literal ?? '';
  }
  return val;
}
