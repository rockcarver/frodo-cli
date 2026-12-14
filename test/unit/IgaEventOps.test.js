import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { getTypedFilename as libTypedFilename } from '../utils/LibFilenames.js';

/**
 * The ops of the `frodo iga event` commands (src/ops/cloud/iga/IgaEventOps.ts):
 * what the terminal side does with what the library returns, with the library
 * and the console as spies. The library does the work and is tested there; here
 * are the decisions of the CLI: a run that could not do what was asked fails
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)
 * and the ops function leaves the exit code to its caller
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md).
 *
 * The real import graph of the ops module pulls in all of frodo-lib, whose
 * bundled ESM cannot load under jest's ESM runtime, so the library is a stub
 * (the facade functions are spies) and the console is a set of spies. The run
 * tracker (OperationRun) is the real one.
 */

class FrodoError extends Error {
  constructor(message, originalErrors) {
    super(message);
    this.name = 'FrodoError';
    this.originalErrors = originalErrors;
  }
}

const event = {
  importEvents: jest.fn(),
  readEvent: jest.fn(),
  readEventByName: jest.fn(),
  readEvents: jest.fn(),
  exportEvent: jest.fn(),
  exportEventByName: jest.fn(),
  exportEvents: jest.fn(),
  deleteEvent: jest.fn(),
  deleteEventByName: jest.fn(),
  deleteEvents: jest.fn(),
};
const utils = {
  getTypedFilename: jest.fn((name, type) => `${name}.${type}.json`),
  saveJsonToFile: jest.fn(),
  getFilePath: jest.fn((file) => file),
  getWorkingDirectory: jest.fn(),
  readJsonFile: jest.fn(),
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { utils, cloud: { iga: { event } } },
  FrodoError,
  state: {},
}));

const printMessage = jest.fn();
const printError = jest.fn();
/** The tables that the ops function made: each one holds the rows pushed to it. */
const tables = [];
const makeTable = () => {
  const table = { rows: [], push: (row) => table.rows.push(row) };
  table.toString = () => table.rows.map((row) => row.join(' | ')).join('\n');
  tables.push(table);
  return table;
};
const createProgressIndicator = jest.fn(() => 'indicator');
const stopProgressIndicator = jest.fn();
const updateProgressIndicator = jest.fn();
const getTableRowsFromArray = jest.fn((table, header, rows) =>
  table.push([header, rows.join(', ')])
);
jest.unstable_mockModule('../../src/utils/Console', () => ({
  buildConditionFilterTreeOutput: jest.fn(() => ['a filter']),
  createKeyValueTable: jest.fn(makeTable),
  createProgressIndicator,
  createTable: jest.fn(makeTable),
  getTableRowsFromArray,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
}));
jest.unstable_mockModule('../../src/utils/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));
jest.unstable_mockModule('../../src/ops/EmailTemplateOps', () => ({
  getOneLineDescription: (template) => `template ${template.name}`,
}));
jest.unstable_mockModule('../../src/ops/utils/OpsUtils', () => ({
  errorHandler: jest.fn(),
}));

const ops = await import('../../src/ops/cloud/iga/IgaEventOps.ts');

const A = { id: 'a-id', name: 'Alpha Event' };
const B = { id: 'b-id', name: 'Beta Event' };
const FILE = { event: { [A.id]: A, [B.id]: B } };

/** The errors that were printed, as their messages. */
const printedErrors = () =>
  printError.mock.calls.map(([error]) => String(error?.message ?? error));
/** The last message of the progress indicator. */
const stopped = () => stopProgressIndicator.mock.calls.at(-1);
/** The messages that were printed, one string. */
const printed = () => printMessage.mock.calls.map(([text]) => text).join('\n');
/** A failed item, as the library reports it to the result callback. */
const failure = (message, cause) => new FrodoError(message, [new Error(cause)]);

let exitCodeBefore;
beforeEach(() => {
  jest.clearAllMocks();
  tables.length = 0;
  exitCodeBefore = process.exitCode;
  process.exitCode = undefined;
  utils.readJsonFile.mockReturnValue(FILE);
  event.importEvents.mockResolvedValue([A]);
});
afterEach(() => {
  // the ops functions leave the exit code to the command
  // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md)
  expect(process.exitCode).toBeUndefined();
  process.exitCode = exitCodeBefore;
});

describe('delete of one event (-i, -n)', () => {
  test('deletes by id with the id, and by name with the name', async () => {
    event.deleteEvent.mockResolvedValue(A);
    event.deleteEventByName.mockResolvedValue(B);

    expect(await ops.deleteEvent(A.id)).toBe(true);
    expect(event.deleteEvent).toHaveBeenCalledWith(A.id);
    expect(event.deleteEventByName).not.toHaveBeenCalled();

    jest.clearAllMocks();
    expect(await ops.deleteEvent(undefined, B.name)).toBe(true);
    expect(event.deleteEventByName).toHaveBeenCalledWith(B.name);
    expect(event.deleteEvent).not.toHaveBeenCalled();
  });

  test('fails and says why when the library cannot delete it', async () => {
    event.deleteEvent.mockRejectedValue(new FrodoError('Error deleting event'));

    expect(await ops.deleteEvent(A.id)).toBe(false);

    expect(printedErrors()).toEqual(['Error deleting event']);
    expect(stopped()[2]).toBe('fail');
  });
});

describe('the preview of a delete (-d)', () => {
  test('prints every event that a delete of all of them would remove, and deletes nothing', async () => {
    event.readEvents.mockResolvedValue([A, B]);

    expect(await ops.printEventPlan()).toBe(true);

    expect(printMessage.mock.calls.map(([text]) => text)).toEqual([
      'The following events would be deleted:',
      `  ${A.id}  ${A.name}`,
      `  ${B.id}  ${B.name}`,
    ]);
    expect(event.deleteEvent).not.toHaveBeenCalled();
    expect(event.deleteEvents).not.toHaveBeenCalled();
  });

  test('says so when there are no events, and succeeds', async () => {
    event.readEvents.mockResolvedValue([]);

    expect(await ops.printEventPlan()).toBe(true);

    expect(printMessage.mock.calls.map(([text]) => text)).toEqual([
      'No events found.',
    ]);
  });

  test('fails when the events cannot be read', async () => {
    event.readEvents.mockRejectedValue(new FrodoError('read failed'));

    expect(await ops.printEventPlan()).toBe(false);

    expect(printedErrors()).toEqual(['read failed']);
  });

  test('deleteEvents with the dry run prints the plan and never deletes', async () => {
    event.readEvents.mockResolvedValue([A, B]);

    expect(await ops.deleteEvents(false, true)).toBe(true);

    expect(event.readEvents).toHaveBeenCalledTimes(1);
    expect(event.deleteEvents).not.toHaveBeenCalled();
    expect(event.deleteEvent).not.toHaveBeenCalled();
    expect(printMessage.mock.calls[0][0]).toBe(
      'The following events would be deleted:'
    );
    expect(createProgressIndicator).not.toHaveBeenCalled();
  });

  test('deleteEvents with the dry run fails, and deletes nothing, when the events cannot be read', async () => {
    event.readEvents.mockRejectedValue(new FrodoError('read failed'));

    expect(await ops.deleteEvents(true, true)).toBe(false);

    expect(event.deleteEvents).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual(['read failed']);
  });

  test('previews one event by id or by name, reading it and deleting nothing', async () => {
    event.readEvent.mockResolvedValue(A);
    event.readEventByName.mockResolvedValue(B);

    expect(await ops.previewEventDelete(A.id)).toBe(true);
    expect(await ops.previewEventDelete(undefined, B.name)).toBe(true);

    expect(event.readEvent).toHaveBeenCalledWith(A.id);
    expect(event.readEventByName).toHaveBeenCalledWith(B.name);
    expect(printMessage.mock.calls.map(([text]) => text)).toEqual([
      'The following event would be deleted:',
      `  ${A.id}  ${A.name}`,
      'The following event would be deleted:',
      `  ${B.id}  ${B.name}`,
    ]);
    expect(event.deleteEvent).not.toHaveBeenCalled();
    expect(event.deleteEventByName).not.toHaveBeenCalled();
  });

  test('an event that is not there fails the preview, as it fails the delete', async () => {
    event.readEvent.mockRejectedValue(new FrodoError('Event not found'));

    expect(await ops.previewEventDelete('nope')).toBe(false);

    expect(printedErrors()).toEqual(['Event not found']);
    expect(printMessage).not.toHaveBeenCalled();
  });
});

describe('delete of all events (-a)', () => {
  test('deletes through the library, counts what it reports, and says how many', async () => {
    event.deleteEvents.mockImplementation(async (callback) => {
      callback(undefined, A);
      callback(undefined, B);
      return [A, B];
    });

    expect(await ops.deleteEvents()).toBe(true);

    expect(event.deleteEvents).toHaveBeenCalledTimes(1);
    expect(stopped()).toEqual(['indicator', 'Deleted 2 events.', 'success']);
  });

  test('says "event" for one', async () => {
    event.deleteEvents.mockImplementation(async (callback) => {
      callback(undefined, A);
      return [A];
    });

    expect(await ops.deleteEvents()).toBe(true);

    expect(stopped()[1]).toBe('Deleted 1 event.');
  });

  test('on a tenant without events says so, deletes nothing and succeeds', async () => {
    event.deleteEvents.mockResolvedValue([]);

    expect(await ops.deleteEvents()).toBe(true);

    expect(stopped()).toEqual([
      'indicator',
      'No events found to delete.',
      'success',
    ]);
  });

  test('names the event that failed in one summary, the others are still deleted, and it fails', async () => {
    event.deleteEvents.mockImplementation(async (callback) => {
      callback(undefined, A);
      callback(failure(`Error deleting event ${B.id}`, 'forbidden'), undefined);
      return [A];
    });

    expect(await ops.deleteEvents(false)).toBe(false);

    expect(printed()).toContain('1 of 2 events failed');
    expect(printed()).toContain(B.id);
    expect(stopped()).toEqual([
      'indicator',
      'Some events could not be deleted.',
      'fail',
    ]);
  });

  test('--allow-failures keeps it successful and still names the event that failed', async () => {
    event.deleteEvents.mockImplementation(async (callback) => {
      callback(failure(`Error deleting event ${B.id}`, 'forbidden'), undefined);
      return [];
    });

    expect(await ops.deleteEvents(true)).toBe(true);

    expect(printed()).toContain(B.id);
    expect(printed()).toContain('--allow-failures');
  });

  test('fails whatever --allow-failures says when the events cannot be read', async () => {
    event.deleteEvents.mockRejectedValue(new FrodoError('Cannot read'));

    expect(await ops.deleteEvents(true)).toBe(false);

    expect(printedErrors()).toEqual(['Cannot read']);
    expect(stopped()[2]).toBe('fail');
  });
});
