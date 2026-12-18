import { jest } from '@jest/globals';

// The progress indicator that long commands show on stderr (`src/utils/TerminalProgress.ts`): it is drawn only at
// a terminal and not under -v, and it goes through the progress functions of the console, which draw on stderr.
// Those functions are stubs here; `JourneyValidateOutput.test.js` and `SecurityProgress.test.js` hold the
// commands that use it, and the PTY tests hold what a terminal and a file really get.

const createProgressIndicator = jest.fn();
const updateProgressIndicator = jest.fn();
const stopProgressIndicator = jest.fn();
let verbose;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: { getVerbose: () => verbose },
}));

jest.unstable_mockModule('../../src/utils/Console', () => ({
  createProgressIndicator,
  updateProgressIndicator,
  stopProgressIndicator,
}));

const { terminalProgress } =
  await import('../../src/utils/TerminalProgress.ts');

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

  test('with -v, which prints plain lines that a bar on the same screen would garble', () => {
    verbose = true;

    const progress = terminalProgress(3, 'Scanning /alpha');
    progress.update('Scanning /bravo', 1);
    progress.stop();

    drawsNothing();
  });
});
