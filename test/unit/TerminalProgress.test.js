import { jest } from '@jest/globals';

// The progress indicator that long commands show on stderr (`src/utils/operation/TerminalProgress.ts`): it is drawn only at
// a terminal and not under --verbose or --debug, and it goes through the progress functions of the console, which draw on stderr.
// Those functions are stubs here; `JourneyValidateOutput.test.js` and `SecurityProgress.test.js` hold the
// commands that use it, and the PTY tests hold what a terminal and a file really get.

const createProgressIndicator = jest.fn();
const updateProgressIndicator = jest.fn();
const stopProgressIndicator = jest.fn();
let verbose;
let debug;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: { getVerbose: () => verbose, getDebug: () => debug },
}));

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  createProgressIndicator,
  updateProgressIndicator,
  stopProgressIndicator,
}));

const { terminalProgress } =
  await import('../../src/utils/operation/TerminalProgress.ts');

const originalTty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
const stderrIsTerminal = (isTerminal) =>
  Object.defineProperty(process.stderr, 'isTTY', {
    value: isTerminal,
    configurable: true,
    writable: true,
  });

let stdoutWrite;
let consoleLog;

beforeEach(() => {
  verbose = false;
  debug = false;
  jest.resetAllMocks();
  createProgressIndicator.mockReturnValue('bar');
  stderrIsTerminal(true);
  stdoutWrite = jest
    .spyOn(process.stdout, 'write')
    .mockImplementation(() => true);
  consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  stdoutWrite.mockRestore();
  consoleLog.mockRestore();
  if (originalTty) Object.defineProperty(process.stderr, 'isTTY', originalTty);
  else delete process.stderr.isTTY;
});

const drawsNothing = () => {
  expect(createProgressIndicator).not.toHaveBeenCalled();
  expect(updateProgressIndicator).not.toHaveBeenCalled();
  expect(stopProgressIndicator).not.toHaveBeenCalled();
};

describe('at a terminal', () => {
  test('a bar for the units of the run, with the first message, updated with the units done and stopped once', () => {
    const progress = terminalProgress(3, 'Scanning /alpha');
    progress.update('Scanning /bravo', 1);
    progress.update('Scanning /charlie', 2);
    progress.stop();

    expect(createProgressIndicator.mock.calls).toEqual([
      ['determinate', 3, 'Scanning /alpha'],
    ]);
    expect(updateProgressIndicator.mock.calls).toEqual([
      ['bar', 'Scanning /bravo', 1],
      ['bar', 'Scanning /charlie', 2],
    ]);
    expect(stopProgressIndicator.mock.calls).toEqual([['bar']]);
  });

  test('a new total reaches the bar, and a call without the units done leaves the count to the bar', () => {
    const progress = terminalProgress(2, 'Reading');
    progress.update('Reading more', 1, 5);
    progress.update('Reading on');

    expect(updateProgressIndicator.mock.calls).toEqual([
      ['bar', 'Reading more', 1, 5],
      ['bar', 'Reading on', undefined],
    ]);
  });

  test('a spinner when the number of units is not known', () => {
    const progress = terminalProgress(undefined, 'Scanning alpha');
    progress.update('Scanning alpha', 0);
    progress.stop();

    expect(createProgressIndicator.mock.calls).toEqual([
      ['indeterminate', undefined, 'Scanning alpha'],
    ]);
    expect(stopProgressIndicator).toHaveBeenCalledTimes(1);
  });

  test('nothing for a run of no units', () => {
    const progress = terminalProgress(0, 'Validating undefined');
    progress.update('Validating x', 1);
    progress.stop();

    drawsNothing();
  });

  test('stopping twice stops once, and an update after the stop draws nothing', () => {
    const progress = terminalProgress(2, 'Scanning /alpha');
    progress.stop();
    progress.stop();
    progress.update('Scanning /bravo', 1);

    expect(stopProgressIndicator).toHaveBeenCalledTimes(1);
    expect(updateProgressIndicator).not.toHaveBeenCalled();
  });

  test('prints nothing on stdout: the indicator goes through the progress functions only', () => {
    const progress = terminalProgress(2, 'Scanning /alpha');
    progress.update('Scanning /bravo', 1);
    progress.stop();

    expect(stdoutWrite).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
  });
});

describe('where nothing is drawn', () => {
  test('when stderr is not a terminal, so that a pipe or a file never gets screen control sequences', () => {
    stderrIsTerminal(false);

    const progress = terminalProgress(3, 'Scanning /alpha');
    progress.update('Scanning /bravo', 1);
    progress.stop();

    drawsNothing();
  });

  test('when stderr has no terminal property at all', () => {
    delete process.stderr.isTTY;

    const progress = terminalProgress(3, 'Scanning /alpha');
    progress.update('Scanning /bravo', 1);
    progress.stop();

    drawsNothing();
  });

  test('with --verbose, which prints plain lines that a bar on the same screen would garble', () => {
    verbose = true;

    const progress = terminalProgress(3, 'Scanning /alpha');
    progress.update('Scanning /bravo', 1);
    progress.stop();

    drawsNothing();
  });

  test('with --debug, whose lines the console writes without taking a bar off the screen, so that the next frame erases them', () => {
    debug = true;

    const progress = terminalProgress(3, 'Scanning /alpha');
    progress.update('Scanning /bravo', 1);
    progress.stop();

    drawsNothing();
  });

  test('with --debug and --verbose together', () => {
    debug = true;
    verbose = true;

    const progress = terminalProgress(undefined, 'Scanning alpha');
    progress.stop();

    drawsNothing();
  });
});

describe('what the caller gives is made fit for the screen', () => {
  test('a control or format character of a message is written out, so that a name from a tenant cannot change the screen', () => {
    const progress = terminalProgress(2, 'Validating a\u001b[2Jb');
    progress.update('Validating c\nd\u0007e\u007ff\u009b31mg\u202eh', 1);
    progress.stop();

    expect(createProgressIndicator.mock.calls[0][2]).toBe(
      'Validating a\\u001b[2Jb'
    );
    const [, text] = updateProgressIndicator.mock.calls[0];
    expect(text).toBe(
      'Validating c\\u000ad\\u0007e\\u007ff\\u009b31mg\\u202eh'
    );
    expect(text).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202e]/u);
  });

  test('ordinary text stays as it is, accents and symbols included', () => {
    const progress = terminalProgress(2, 'Validating Überprüfung ☃ (a/b) [c]');
    progress.update('Validating "Login" — 日本語', 1);

    expect(createProgressIndicator.mock.calls[0][2]).toBe(
      'Validating Überprüfung ☃ (a/b) [c]'
    );
    expect(updateProgressIndicator.mock.calls[0][1]).toBe(
      'Validating "Login" — 日本語'
    );
  });

  test('a spinner gets the same text', () => {
    const progress = terminalProgress(undefined, 'Scanning a\u001bb');
    progress.update('Scanning c\nd');

    expect(createProgressIndicator.mock.calls[0][2]).toBe('Scanning a\\u001bb');
    expect(updateProgressIndicator.mock.calls[0][1]).toBe('Scanning c\\u000ad');
  });

  test.each([
    ['more than the units', 7, 3],
    ['a fraction that rounds above the units', 3.0000001, 3],
    ['positive infinity', Infinity, 3],
    ['less than nothing', -2, 0],
    ['negative infinity', -Infinity, 0],
    ['not a number', NaN, 0],
    ['a number that is not one', '2', 0],
    ['null', null, 0],
    ['a number between', 2, 2],
    ['all of them', 3, 3],
    ['none', 0, 0],
  ])(
    'the units done are kept between 0 and the total: %s',
    (_name, done, shown) => {
      const progress = terminalProgress(3, 'Scanning');
      progress.update('Scanning on', done);

      expect(updateProgressIndicator.mock.calls).toEqual([
        ['bar', 'Scanning on', shown],
      ]);
    }
  );

  test('a new total is what the units done are kept under from then on, and a total that is not a count is not passed on', () => {
    const progress = terminalProgress(3, 'Scanning');
    progress.update('a', 9, 5);
    progress.update('b', 9);
    progress.update('c', 4, NaN);
    progress.update('d', 4, -1);
    progress.update('e', 4, Infinity);
    progress.update('f', 1, '8');

    expect(updateProgressIndicator.mock.calls).toEqual([
      ['bar', 'a', 5, 5],
      ['bar', 'b', 5],
      ['bar', 'c', 4],
      ['bar', 'd', 4],
      ['bar', 'e', 4],
      ['bar', 'f', 1],
    ]);
  });

  test('a total that is not a count at the start is a spinner, not a bar that the console cannot draw', () => {
    for (const total of [NaN, Infinity, -1, '3']) terminalProgress(total, 'x');

    expect(createProgressIndicator.mock.calls.map((call) => call[0])).toEqual([
      'indeterminate',
      'indeterminate',
      'indeterminate',
      'indeterminate',
    ]);
  });

  test('a spinner keeps the units done as a count and takes no total', () => {
    const progress = terminalProgress(undefined, 'Scanning');
    progress.update('a', Infinity, 4);
    progress.update('b', 2);

    expect(updateProgressIndicator.mock.calls).toEqual([
      ['bar', 'a', 0],
      ['bar', 'b', 2],
    ]);
  });
});
