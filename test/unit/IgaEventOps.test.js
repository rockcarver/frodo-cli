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
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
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
// the colours are the identity, except where a test turns the tags on to see which colour a cell gets
let tagColours = false;
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy(
    {},
    {
      get: (_target, colour) => (text) =>
        tagColours && ['positive', 'negative'].includes(colour)
          ? `<${colour}>${text}</${colour}>`
          : text,
    }
  ),
}));
jest.unstable_mockModule('../../src/ops/EmailTemplateOps', () => ({
  getOneLineDescription: (template) => `template ${template.name}`,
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
  tagColours = false;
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

describe('export of all events to separate files (-A)', () => {
  /** The events as the tenant lists them: ids `id-1`, `id-2`, ... in the order of the names. */
  const listed = (...names) =>
    names.map((name, i) => ({ id: `id-${i + 1}`, name }));
  /** What was written: the id of the event and the file it went to. */
  const written = () =>
    utils.saveJsonToFile.mock.calls.map(([data, file]) => [
      Object.keys(data.event)[0],
      file,
    ]);

  beforeEach(() => {
    // the file name is what the library makes of the name (it drops `/` and `\`, turns a blank into `-`)
    utils.getTypedFilename.mockImplementation(libTypedFilename);
    event.exportEvent.mockImplementation(async (id) => ({
      event: { [id]: { id } },
    }));
  });
  afterEach(() => {
    utils.getTypedFilename.mockImplementation(
      (name, type) => `${name}.${type}.json`
    );
  });

  test('names each file after its event when the names are unique, and exports each event with the options', async () => {
    event.readEvents.mockResolvedValue([A, B]);

    expect(
      await ops.exportEventsToFiles(false, false, true, { deps: false })
    ).toBe(true);

    expect(written()).toEqual([
      [A.id, 'Alpha-Event.event.json'],
      [B.id, 'Beta-Event.event.json'],
    ]);
    expect(event.exportEvent.mock.calls).toEqual([
      [A.id, { deps: false }],
      [B.id, { deps: false }],
    ]);
    // includeMeta, keepRev, keepModifiedProperties
    expect(utils.saveJsonToFile.mock.calls[0].slice(2)).toEqual([
      false,
      false,
      true,
    ]);
    expect(stopped()).toEqual([
      'indicator',
      'Successfully exported 2 events to files',
      'success',
    ]);
    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).not.toHaveBeenCalled();
  });

  test('says "event" for one', async () => {
    event.readEvents.mockResolvedValue([A]);

    expect(await ops.exportEventsToFiles()).toBe(true);

    expect(stopped()[1]).toBe('Successfully exported 1 event to files');
  });

  test('events that share a name all get their id in the file name, and the others keep the plain name', async () => {
    event.readEvents.mockResolvedValue(
      listed('Zion Onboarding', 'Matrix Audit', 'Zion Onboarding')
    );

    expect(await ops.exportEventsToFiles()).toBe(true);

    expect(written()).toEqual([
      ['id-1', 'Zion-Onboarding-(id-1).event.json'],
      ['id-2', 'Matrix-Audit.event.json'],
      ['id-3', 'Zion-Onboarding-(id-3).event.json'],
    ]);
  });

  test('the file of an event does not depend on the order in which the tenant lists the events: they are taken by id', async () => {
    const events = listed('Zion Onboarding', 'Zion Onboarding', 'Matrix Audit');
    event.readEvents.mockResolvedValue(events);
    await ops.exportEventsToFiles();
    const forwards = written();

    jest.clearAllMocks();
    utils.getTypedFilename.mockImplementation(libTypedFilename);
    event.readEvents.mockResolvedValue([...events].reverse());
    event.exportEvent.mockImplementation(async (id) => ({
      event: { [id]: { id } },
    }));
    await ops.exportEventsToFiles();

    expect(written()).toEqual(forwards);
    // the list that the library returned is not reordered under it
    expect(events.map((e) => e.id)).toEqual(['id-1', 'id-2', 'id-3']);
  });

  test('two names that give one file name are told apart by the id, and none is left out', async () => {
    event.readEvents.mockResolvedValue(
      listed('Zion Onboarding', 'Zion-Onboarding', 'a/b', 'ab')
    );

    expect(await ops.exportEventsToFiles()).toBe(true);

    expect(written()).toEqual([
      ['id-1', 'Zion-Onboarding-(id-1).event.json'],
      ['id-2', 'Zion-Onboarding-(id-2).event.json'],
      ['id-3', 'ab-(id-3).event.json'],
      ['id-4', 'ab-(id-4).event.json'],
    ]);
  });

  test('two names that differ only in case are one file on a file system that ignores case: both get the id', async () => {
    event.readEvents.mockResolvedValue(listed('Test', 'test'));

    expect(await ops.exportEventsToFiles()).toBe(true);

    expect(written()).toEqual([
      ['id-1', 'Test-(id-1).event.json'],
      ['id-2', 'test-(id-2).event.json'],
    ]);
  });

  test('an event without a name, or with a name that leaves nothing for a file name, is written under its id', async () => {
    event.readEvents.mockResolvedValue([
      { id: 'id-1', name: '' },
      { id: 'id-2' },
      { id: 'id-3', name: '///' },
      { id: 'id-4', name: 'Zion Onboarding' },
    ]);

    expect(await ops.exportEventsToFiles()).toBe(true);

    expect(written()).toEqual([
      ['id-1', 'id-1.event.json'],
      ['id-2', 'id-2.event.json'],
      ['id-3', 'id-3.event.json'],
      ['id-4', 'Zion-Onboarding.event.json'],
    ]);
  });

  test('an event that cannot be exported is named in one summary, the others are still saved, and the run fails and does not say it succeeded', async () => {
    event.readEvents.mockResolvedValue([A, B]);
    event.exportEvent.mockImplementation(async (id) => {
      if (id === A.id) throw new FrodoError(`Error exporting event ${id}`);
      return { event: { [id]: { id } } };
    });

    expect(await ops.exportEventsToFiles(true, false)).toBe(false);

    // both events were attempted, the second one was saved
    expect(event.exportEvent).toHaveBeenCalledTimes(2);
    expect(written()).toEqual([[B.id, 'Beta-Event.event.json']]);
    expect(printedErrors()).toEqual([`Error exporting event ${A.id}`]);
    expect(printed()).toContain('1 of 2 events failed');
    expect(printed()).toContain(A.name);
    expect(stopped()).toEqual([
      'indicator',
      'Error(s) exporting events to files',
      'fail',
    ]);
    expect(
      stopProgressIndicator.mock.calls.filter(
        ([, , status]) => status === 'success'
      )
    ).toEqual([]);
  });

  test('a file that cannot be written is named in the summary, the other files are still saved, and it fails', async () => {
    event.readEvents.mockResolvedValue([A, B]);
    utils.saveJsonToFile.mockImplementationOnce(() => {
      throw new FrodoError('Cannot write the file');
    });

    expect(await ops.exportEventsToFiles(true, false)).toBe(false);

    expect(utils.saveJsonToFile).toHaveBeenCalledTimes(2);
    expect(printedErrors()).toEqual(['Cannot write the file']);
    expect(printed()).toContain(
      `1 of 2 events failed:\n  - ${A.name}: Cannot write the file`
    );
  });

  test('--allow-failures keeps it successful and still names the event that failed', async () => {
    event.readEvents.mockResolvedValue([A, B]);
    event.exportEvent.mockImplementation(async (id) => {
      if (id === B.id) throw new FrodoError(`Error exporting event ${id}`);
      return { event: { [id]: { id } } };
    });

    expect(await ops.exportEventsToFiles(true, true)).toBe(true);

    expect(written()).toEqual([[A.id, 'Alpha-Event.event.json']]);
    expect(printed()).toContain('1 of 2 events failed');
    expect(printed()).toContain('--allow-failures');
    // the event that failed is still not a success
    expect(stopped()[2]).toBe('fail');
  });

  test('fails whatever --allow-failures says when the events cannot be read', async () => {
    event.readEvents.mockRejectedValue(new FrodoError('Cannot read'));

    expect(await ops.exportEventsToFiles(true, true)).toBe(false);

    expect(utils.saveJsonToFile).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual(['Cannot read']);
  });

  test('a file name that another event of the run holds already is not written over: the event fails and names the first', async () => {
    // two ids that differ in case alone, with one name, are one file name on a file system that ignores case
    event.readEvents.mockResolvedValue([
      { id: 'AB', name: 'Zion Onboarding' },
      { id: 'ab', name: 'Zion Onboarding' },
    ]);

    expect(await ops.exportEventsToFiles()).toBe(false);

    expect(written()).toEqual([['AB', 'Zion-Onboarding-(AB).event.json']]);
    expect(printed()).toContain(
      'Event Zion Onboarding not exported: its file Zion-Onboarding-(ab).event.json is already taken by the event AB'
    );
    expect(printed()).toContain('1 of 2 events failed');
  });

  test('a control character or an ANSI escape in a name is written out in the messages, not sent to the terminal', async () => {
    event.exportEvent.mockRejectedValue(new FrodoError('Error exporting'));
    event.readEvents.mockResolvedValue([
      { id: 'e\u001b1', name: 'x\u001b[31my' },
    ]);

    expect(await ops.exportEventsToFiles()).toBe(false);

    expect(printed()).not.toContain('\u001b');
    expect(printed()).toContain('x\\u001b[31my');
    expect(printed()).toContain('1 of 1 event failed');
  });
});

/** True if a run said it had imported something. */
const succeeded = () =>
  stopProgressIndicator.mock.calls.some(([, text]) =>
    String(text).startsWith('Successfully imported')
  );
/** A library import that reports every event of the file that matches to the callback. */
const importsEverything = async (data, id, name, options, callback) => {
  const imported = Object.values(data.event).filter(
    (one) => (!id || one.id === id) && (!name || one.name === name)
  );
  for (const one of imported) callback?.(undefined, one);
  return imported;
};

describe('import of one event by id or name (-i, -n)', () => {
  test('succeeds when the file holds the event, and hands the options on', async () => {
    event.importEvents.mockImplementation(importsEverything);

    expect(
      await ops.importEventFromFile('events.json', A.id, undefined, false, {
        deps: false,
      })
    ).toBe(true);

    expect(event.importEvents).toHaveBeenCalledWith(
      FILE,
      A.id,
      undefined,
      { deps: false },
      expect.any(Function)
    );
    expect(stopped()).toEqual([
      'indicator',
      `Successfully imported event ${A.id} from file events.json.`,
      'success',
    ]);
    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).not.toHaveBeenCalled();
  });

  test('imports by name', async () => {
    event.importEvents.mockImplementation(importsEverything);

    expect(
      await ops.importEventFromFile('events.json', undefined, B.name)
    ).toBe(true);

    expect(event.importEvents).toHaveBeenCalledWith(
      FILE,
      undefined,
      B.name,
      { deps: true },
      expect.any(Function)
    );
  });

  test('succeeds when the tenant has the event already and the library reports nothing: that is not "not found"', async () => {
    event.importEvents.mockResolvedValue([]);

    expect(await ops.importEventFromFile('events.json', A.id)).toBe(true);

    expect(printError).not.toHaveBeenCalled();
    expect(stopped()[2]).toBe('success');
  });

  test('a failed import says so, and neither says "not found" nor "Successfully imported"', async () => {
    event.importEvents.mockImplementation(
      async (data, id, name, options, callback) => {
        callback(failure(`Error importing event '${A.name}'`, 'forbidden'));
        return [];
      }
    );

    expect(await ops.importEventFromFile('events.json', A.id)).toBe(false);

    expect(stopped()).toEqual([
      'indicator',
      `Error importing event ${A.id} from file events.json.`,
      'fail',
    ]);
    expect(succeeded()).toBe(false);
    expect(printed()).not.toContain('not found');
    expect(printed()).toContain('1 of 1 event failed');
    expect(printed()).toContain('forbidden');
  });

  test.each([
    ['its id', () => [A.id, undefined]],
    ['its name', () => [undefined, A.name]],
  ])(
    '--allow-failures does not forgive a failed import of the one event that is named by %s',
    async (_by, selected) => {
      event.importEvents.mockImplementation(
        async (data, id, name, options, callback) => {
          callback(failure(`Error importing event '${A.name}'`, 'forbidden'));
          return [];
        }
      );

      expect(
        await ops.importEventFromFile('events.json', ...selected(), true)
      ).toBe(false);

      expect(stopped()[2]).toBe('fail');
      expect(printed()).toContain('1 of 1 event failed');
      expect(printed()).not.toContain('--allow-failures');
    }
  );

  test('an error that the library reports for a dependency fails the import, whichever event it was for', async () => {
    event.importEvents.mockImplementation(
      async (data, id, name, options, callback) => {
        callback(
          failure('Error importing email template dependencies', 'denied')
        );
        callback(undefined, A);
        return [A];
      }
    );

    expect(await ops.importEventFromFile('events.json', A.id)).toBe(false);

    expect(printed()).toContain('1 of 2 events failed');
    expect(succeeded()).toBe(false);
  });

  test('fails and names the id when the file holds no such event, and imports nothing', async () => {
    expect(await ops.importEventFromFile('events.json', 'nope')).toBe(false);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual([
      'No event with the id nope found in the file events.json',
    ]);
    expect(stopped()[2]).toBe('fail');
  });

  test('fails and names the name when the file holds no such event, and imports nothing', async () => {
    expect(
      await ops.importEventFromFile('events.json', undefined, 'Nope')
    ).toBe(false);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual([
      'No event named Nope found in the file events.json',
    ]);
  });

  test('refuses a name that the file holds more than once, names the count and the ids, and imports nothing', async () => {
    const twin = { id: 'twin-id', name: A.name };
    const third = { id: 'third-id', name: A.name };
    utils.readJsonFile.mockReturnValue({
      event: { [A.id]: A, [twin.id]: twin, [B.id]: B, [third.id]: third },
    });

    expect(
      await ops.importEventFromFile('events.json', undefined, A.name)
    ).toBe(false);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printedErrors()).toHaveLength(1);
    expect(printedErrors()[0]).toBe(
      `The file events.json holds 3 events named ${A.name} (ids: ${A.id}, ${twin.id}, ${third.id}): nothing was imported. Import them all with -a, or name the one to import by its id (-i)`
    );
    expect(stopped()[2]).toBe('fail');
    expect(succeeded()).toBe(false);
  });

  test('imports the one of two events of the same name that the id names', async () => {
    const twin = { id: 'twin-id', name: A.name };
    const data = { event: { [A.id]: A, [twin.id]: twin } };
    utils.readJsonFile.mockReturnValue(data);
    event.importEvents.mockImplementation(importsEverything);

    expect(
      await ops.importEventFromFile('events.json', twin.id, twin.name)
    ).toBe(true);

    expect(event.importEvents).toHaveBeenCalledWith(
      data,
      twin.id,
      twin.name,
      { deps: true },
      expect.any(Function)
    );
  });

  test('refuses an id that the file holds twice, and says to fix the file', async () => {
    utils.readJsonFile.mockReturnValue({
      event: { one: { ...A }, two: { ...A } },
    });

    expect(await ops.importEventFromFile('events.json', A.id)).toBe(false);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printedErrors()[0]).toContain(`2 events with the id ${A.id}`);
    expect(printedErrors()[0]).toContain('fix the file');
    expect(printedErrors()[0]).not.toContain('with -a');
  });

  test('a name of another event than the id names is no match', async () => {
    expect(await ops.importEventFromFile('events.json', A.id, B.name)).toBe(
      false
    );

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printedErrors()[0]).toContain(`with the id ${A.id}`);
  });

  test('fails when the library throws', async () => {
    event.importEvents.mockRejectedValue(new FrodoError('Error importing'));

    expect(await ops.importEventFromFile('events.json', A.id)).toBe(false);

    expect(printedErrors()).toEqual(['Error importing']);
    expect(stopped()[2]).toBe('fail');
  });
});

describe('import of the first event of a file (-f alone)', () => {
  test('imports the first event of the file, by its id, and hands the options on', async () => {
    event.importEvents.mockImplementation(importsEverything);

    expect(
      await ops.importFirstEventFromFile('events.json', { deps: false })
    ).toBe(true);

    expect(event.importEvents).toHaveBeenCalledWith(
      FILE,
      A.id,
      undefined,
      { deps: false },
      expect.any(Function)
    );
    expect(stopped()[2]).toBe('success');
    expect(stopped()[1]).toContain(A.name);
  });

  test('imports the event by the id the entry holds when its key is another', async () => {
    utils.readJsonFile.mockReturnValue({ event: { key: A } });
    event.importEvents.mockImplementation(importsEverything);

    expect(await ops.importFirstEventFromFile('events.json')).toBe(true);

    expect(event.importEvents.mock.calls[0][1]).toBe(A.id);
  });

  test('fails, and imports nothing, when the first event has no id (the library would import all of them)', async () => {
    utils.readJsonFile.mockReturnValue({ event: { key: { name: 'No id' } } });

    expect(await ops.importFirstEventFromFile('events.json')).toBe(false);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual([
      'The first event of the file events.json has no id',
    ]);
  });

  test('fails for a file that holds no events, and imports nothing', async () => {
    utils.readJsonFile.mockReturnValue({ event: {} });

    expect(await ops.importFirstEventFromFile('events.json')).toBe(false);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual(['No events found in import data']);
  });

  test('a failed import says so and does not say "Successfully imported"', async () => {
    event.importEvents.mockImplementation(
      async (data, id, name, options, callback) => {
        callback(failure(`Error importing event '${A.name}'`, 'forbidden'));
        return [];
      }
    );

    expect(await ops.importFirstEventFromFile('events.json')).toBe(false);

    expect(succeeded()).toBe(false);
    expect(stopped()).toEqual([
      'indicator',
      `Error importing first event ${A.name} from file events.json.`,
      'fail',
    ]);
    expect(printed()).toContain('1 of 1 event failed');
  });

  test('fails when the library throws', async () => {
    event.importEvents.mockRejectedValue(new FrodoError('Error importing'));

    expect(await ops.importFirstEventFromFile('events.json')).toBe(false);

    expect(printedErrors()).toEqual(['Error importing']);
    expect(stopped()[2]).toBe('fail');
  });
});

describe('import of all events of one file (-a)', () => {
  test('reports every event to the run, succeeds when none failed and prints no summary', async () => {
    event.importEvents.mockImplementation(importsEverything);

    expect(
      await ops.importEventsFromFile('events.json', false, { deps: false })
    ).toBe(true);

    expect(event.importEvents).toHaveBeenCalledWith(
      FILE,
      undefined,
      undefined,
      { deps: false },
      expect.any(Function)
    );
    expect(stopped()).toEqual([
      'indicator',
      'Successfully imported events from file events.json.',
      'success',
    ]);
    expect(printMessage).not.toHaveBeenCalled();
  });

  test('names the event that failed in one summary and fails, the others are still imported', async () => {
    event.importEvents.mockImplementation(
      async (data, id, name, options, callback) => {
        callback(failure(`Error importing event '${A.name}'`, 'forbidden'));
        callback(undefined, B);
        return [B];
      }
    );

    expect(await ops.importEventsFromFile('events.json')).toBe(false);

    expect(printed()).toContain('1 of 2 events failed');
    expect(printed()).toContain(A.name);
    expect(stopped()).toEqual([
      'indicator',
      'Error(s) importing events from file events.json.',
      'fail',
    ]);
  });

  test('--allow-failures keeps it successful and still names the event that failed', async () => {
    event.importEvents.mockImplementation(
      async (data, id, name, options, callback) => {
        callback(failure(`Error importing event '${A.name}'`, 'forbidden'));
        return [];
      }
    );

    expect(await ops.importEventsFromFile('events.json', true)).toBe(true);

    expect(printed()).toContain(A.name);
    expect(printed()).toContain('--allow-failures');
  });

  test('fails whatever --allow-failures says when the file cannot be read', async () => {
    utils.readJsonFile.mockImplementation(() => {
      throw new FrodoError('Cannot read the file');
    });

    expect(await ops.importEventsFromFile('events.json', true)).toBe(false);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printedErrors()).toEqual(['Cannot read the file']);
  });

  test('a file that is an export and holds no event says so, imports nothing and succeeds', async () => {
    utils.readJsonFile.mockReturnValue({ event: {} });

    expect(await ops.importEventsFromFile('events.json')).toBe(true);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledWith(
      'The file events.json holds no events: nothing was imported.',
      'info'
    );
  });
});

describe('import of all events of the files of a directory (-A)', () => {
  let directory;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-event-ops-'));
    for (const [name, content] of [
      ['a.event.json', { event: { [A.id]: A } }],
      ['b.event.json', { event: { [B.id]: B } }],
      ['c.event.json', { event: { c: { id: 'c', name: 'Gamma' } } }],
      ['notes.txt', 'not an event file'],
      // an export of events that is not named *.event.json: only the files that the help names are read
      ['notes.json', { event: { n: { id: 'n', name: 'Notes' } } }],
      ['events.json', { event: { s: { id: 's', name: 'Events' } } }],
    ]) {
      fs.writeFileSync(
        path.join(directory, name),
        typeof content === 'string' ? content : JSON.stringify(content)
      );
    }
    utils.getWorkingDirectory.mockReturnValue(directory);
    utils.getFilePath.mockImplementation((file) => path.join(directory, file));
    utils.readJsonFile.mockImplementation((file) =>
      JSON.parse(fs.readFileSync(file, 'utf8'))
    );
  });
  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
    utils.getFilePath.mockImplementation((file) => file);
  });

  /** The id of the first event of each file that was handed to the library, in order. */
  const importedFirstIds = () =>
    event.importEvents.mock.calls.map(([data]) => Object.keys(data.event)[0]);

  test('reads the files whose name ends in .event.json whatever the case', async () => {
    fs.writeFileSync(
      path.join(directory, 'd.EVENT.JSON'),
      JSON.stringify({ event: { d: { id: 'd', name: 'Delta' } } })
    );
    event.importEvents.mockResolvedValue([]);

    expect(await ops.importEventsFromFiles()).toBe(true);

    expect(importedFirstIds().sort()).toEqual([A.id, B.id, 'c', 'd'].sort());
  });

  test('imports the *.event.json files and only those, with the options', async () => {
    event.importEvents.mockImplementation(importsEverything);

    expect(await ops.importEventsFromFiles(false, { deps: false })).toBe(true);

    expect(event.importEvents).toHaveBeenCalledTimes(3);
    expect(importedFirstIds()).toEqual([A.id, B.id, 'c']);
    expect(event.importEvents.mock.calls[0][3]).toEqual({ deps: false });
    expect(printMessage).not.toHaveBeenCalled();
    expect(stopped()[2]).toBe('success');
  });

  test('a file that fails is named in one summary, the other files are still imported, and it fails', async () => {
    event.importEvents.mockImplementation(
      async (data, id, name, options, callback) => {
        if (data.event[B.id]) throw new FrodoError('Error importing b');
        for (const one of Object.values(data.event)) callback(undefined, one);
        return [];
      }
    );

    expect(await ops.importEventsFromFiles()).toBe(false);

    expect(event.importEvents).toHaveBeenCalledTimes(3);
    expect(printed()).toContain('b.event.json');
    expect(printed()).toContain('1 of 3 events failed');
    expect(stopped()[2]).toBe('fail');
  });

  test('an event that the library reports as failed in a file is counted, and the others are still imported', async () => {
    event.importEvents.mockImplementation(
      async (data, id, name, options, callback) => {
        if (data.event[B.id]) {
          callback(failure(`Error importing event '${B.name}'`, 'forbidden'));
          return [];
        }
        for (const one of Object.values(data.event)) callback(undefined, one);
        return Object.values(data.event);
      }
    );

    expect(await ops.importEventsFromFiles()).toBe(false);

    expect(event.importEvents).toHaveBeenCalledTimes(3);
    expect(printed()).toContain(B.name);
    expect(stopped()[2]).toBe('fail');
  });

  test('a file that is not an export of events is named in the summary, the others are still imported, and it fails', async () => {
    fs.writeFileSync(path.join(directory, 'b.event.json'), '{}');
    event.importEvents.mockImplementation(importsEverything);

    expect(await ops.importEventsFromFiles()).toBe(false);

    // a.event.json and c.event.json were imported, b.event.json was refused before any request
    expect(event.importEvents).toHaveBeenCalledTimes(2);
    expect(printed()).toContain('b.event.json');
    expect(printed()).toContain('holds no events');
    expect(printed()).toContain('1 of 3 events failed');
  });

  test('--allow-failures keeps it successful when a file failed', async () => {
    event.importEvents.mockImplementation(async (data) => {
      if (data.event[B.id]) throw new FrodoError('Error importing b');
      return [];
    });

    expect(await ops.importEventsFromFiles(true)).toBe(true);

    expect(printed()).toContain('b.event.json');
    expect(printed()).toContain('--allow-failures');
  });

  test('fails when the directory cannot be read', async () => {
    utils.getWorkingDirectory.mockReturnValue(path.join(directory, 'missing'));

    expect(await ops.importEventsFromFiles(true)).toBe(false);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printError).toHaveBeenCalled();
  });

  test('a directory without *.event.json files says so, names the pattern, imports nothing and succeeds', async () => {
    for (const name of fs.readdirSync(directory)) {
      if (name.endsWith('.event.json')) fs.rmSync(path.join(directory, name));
    }

    expect(await ops.importEventsFromFiles()).toBe(true);

    expect(event.importEvents).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledWith(
      `No event files (*.event.json) found in ${directory}: nothing was imported.`,
      'warn'
    );
  });

  test('without -D the directory is the current one, and the message says so', async () => {
    utils.getWorkingDirectory.mockReturnValue('.');
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-event-ops-'));
    const here = process.cwd();
    try {
      process.chdir(empty);

      expect(await ops.importEventsFromFiles()).toBe(true);
    } finally {
      process.chdir(here);
      fs.rmSync(empty, { recursive: true, force: true });
    }

    expect(printMessage.mock.calls[0][0]).toContain(
      'in the current directory: nothing was imported.'
    );
  });
});

describe('an import file that is not an export of events', () => {
  const NOT_EXPORTS = [
    ['{}', {}],
    ['null', null],
    ['a list', []],
    ['a text', 'events'],
    ['an event section that is null', { event: null }],
    ['an event section that is a list', { event: [] }],
    ['an event section that is a text', { event: 'x' }],
  ];

  test.each(NOT_EXPORTS)(
    '%s: every import names the file, imports nothing and fails',
    async (name, content) => {
      utils.readJsonFile.mockReturnValue(content);

      expect(await ops.importEventFromFile('f.json', A.id)).toBe(false);
      expect(await ops.importEventFromFile('f.json', undefined, A.name)).toBe(
        false
      );
      expect(await ops.importFirstEventFromFile('f.json')).toBe(false);
      expect(await ops.importEventsFromFile('f.json')).toBe(false);

      expect(event.importEvents).not.toHaveBeenCalled();
      expect(printedErrors()).toHaveLength(4);
      for (const message of printedErrors()) {
        // a sentence about the file, not a message of the JavaScript engine
        expect(message).toContain('The file f.json holds no events');
        expect(message).not.toMatch(/Cannot (convert|read)|undefined/);
      }
    }
  );

  test('a valid export that holds no event is read as before', async () => {
    utils.readJsonFile.mockReturnValue({ event: {} });

    expect(await ops.importFirstEventFromFile('f.json')).toBe(false);

    expect(printedErrors()).toEqual(['No events found in import data']);
  });
});

describe('export to a file (-i, -n, -a)', () => {
  const exported = { event: { [A.id]: A } };

  test('an event by id goes to <id>.event.json, with the options, and -N and -M reach the file', async () => {
    event.exportEvent.mockResolvedValue(exported);

    expect(
      await ops.exportEventToFile(A.id, undefined, undefined, false, true, {
        deps: false,
      })
    ).toBe(true);

    expect(event.exportEvent).toHaveBeenCalledWith(A.id, { deps: false });
    // includeMeta, keepRev, keepModifiedProperties
    expect(utils.saveJsonToFile).toHaveBeenCalledWith(
      exported,
      `${A.id}.event.json`,
      false,
      false,
      true
    );
    expect(stopped()[2]).toBe('success');
  });

  test('an event by name is exported by name, to the file that was named', async () => {
    event.exportEventByName.mockResolvedValue(exported);

    expect(await ops.exportEventToFile(undefined, B.name, 'mine.json')).toBe(
      true
    );

    expect(event.exportEventByName).toHaveBeenCalledWith(B.name, {
      deps: true,
    });
    expect(event.exportEvent).not.toHaveBeenCalled();
    expect(utils.saveJsonToFile.mock.calls[0][1]).toBe('mine.json');
  });

  test.each([[true], [''], [undefined]])(
    'a -f that has no file name (%j) gives the default file name',
    async (file) => {
      event.exportEvent.mockResolvedValue(exported);

      expect(await ops.exportEventToFile(A.id, undefined, file)).toBe(true);

      expect(utils.saveJsonToFile.mock.calls[0][1]).toBe(`${A.id}.event.json`);
    }
  );

  test('an event that cannot be exported fails and says why', async () => {
    event.exportEventByName.mockRejectedValue(
      new FrodoError('Error exporting event')
    );

    expect(await ops.exportEventToFile(undefined, B.name)).toBe(false);

    expect(printedErrors()).toEqual(['Error exporting event']);
    expect(utils.saveJsonToFile).not.toHaveBeenCalled();
    expect(stopped()[2]).toBe('fail');
  });

  test('all events go to one file, allEvents.event.json unless -f says otherwise, with the options', async () => {
    event.exportEvents.mockResolvedValue(FILE);

    expect(
      await ops.exportEventsToFile(undefined, false, true, { deps: false })
    ).toBe(true);
    expect(await ops.exportEventsToFile('all.json')).toBe(true);
    expect(await ops.exportEventsToFile(true)).toBe(true);

    expect(event.exportEvents.mock.calls).toEqual([
      [{ deps: false }],
      [{ deps: true }],
      [{ deps: true }],
    ]);
    expect(utils.saveJsonToFile.mock.calls.map(([, file]) => file)).toEqual([
      'allEvents.event.json',
      'all.json',
      'allEvents.event.json',
    ]);
    expect(utils.saveJsonToFile.mock.calls[0]).toEqual([
      FILE,
      'allEvents.event.json',
      false,
      false,
      true,
    ]);
  });

  test('fails when the events cannot be exported', async () => {
    event.exportEvents.mockRejectedValue(new FrodoError('Cannot export'));

    expect(await ops.exportEventsToFile('all.json')).toBe(false);

    expect(printedErrors()).toEqual(['Cannot export']);
    expect(utils.saveJsonToFile).not.toHaveBeenCalled();
  });
});

describe('list', () => {
  const workflowEvent = {
    id: 'w-1',
    name: 'Zion Onboarding',
    description: 'Welcome new hires',
    status: 'active',
    entityType: 'user',
    mutationType: 'create',
    action: { type: 'orchestration', name: 'BasicApplicationGrant' },
  };
  const certificationEvent = {
    id: 'c-1',
    name: 'Matrix Audit',
    description: 'Audit logins',
    status: 'inactive',
    entityType: 'user',
    mutationType: 'update',
    action: {
      type: 'certification',
      template: { id: 't-1', name: 'Quarterly' },
    },
  };

  test('prints the names, in the order of the tenant, and the id of an event without a name', async () => {
    event.readEvents.mockResolvedValue([
      workflowEvent,
      { id: 'x-9' },
      certificationEvent,
    ]);

    expect(await ops.listEvents()).toBe(true);

    expect(printMessage.mock.calls.map(([text]) => text)).toEqual([
      'Zion Onboarding',
      'x-9',
      'Matrix Audit',
    ]);
  });

  test('fails when the events cannot be read', async () => {
    event.readEvents.mockRejectedValue(new FrodoError('Cannot read'));

    expect(await ops.listEvents()).toBe(false);

    expect(printedErrors()).toEqual(['Cannot read']);
  });

  test('-l shows the trigger and the action of each event: the workflow it starts, the certification template it creates', async () => {
    event.readEvents.mockResolvedValue([workflowEvent, certificationEvent]);

    expect(await ops.listEvents(true)).toBe(true);

    expect(tables[0].rows).toEqual([
      [
        'w-1',
        'Zion Onboarding',
        'active',
        'user create',
        'Workflow - BasicApplicationGrant',
        'Welcome new hires',
      ],
      [
        'c-1',
        'Matrix Audit',
        'inactive',
        'user update',
        'Certification - Quarterly',
        'Audit logins',
      ],
    ]);
  });

  test('-l names a certification template by its id when the template was deleted and only the id remains', async () => {
    event.readEvents.mockResolvedValue([
      {
        ...certificationEvent,
        action: { type: 'certification', template: { id: 't-9' } },
      },
    ]);

    expect(await ops.listEvents(true)).toBe(true);

    expect(tables[0].rows[0][4]).toBe('Certification - t-9');
  });

  test('-l leaves the status and the trigger empty for an event that has none, and says the part of the trigger that is there', async () => {
    event.readEvents.mockResolvedValue([
      {
        id: 'n-1',
        name: 'Bare',
        status: undefined,
        entityType: undefined,
        mutationType: undefined,
      },
      { ...workflowEvent, id: 'n-2', entityType: undefined },
      { ...workflowEvent, id: 'n-3', mutationType: undefined },
    ]);

    expect(await ops.listEvents(true)).toBe(true);

    expect(tables[0].rows.map((row) => [row[2], row[3]])).toEqual([
      ['', ''],
      ['active', 'create'],
      ['active', 'user'],
    ]);
    expect(JSON.stringify(tables[0].rows)).not.toContain('undefined');
    expect(printError).not.toHaveBeenCalled();
  });

  test('-l colours an active status as positive, any other as negative, and leaves a missing status uncoloured', async () => {
    tagColours = true;
    event.readEvents.mockResolvedValue([
      workflowEvent,
      certificationEvent,
      { id: 'n-1', name: 'Bare' },
    ]);

    expect(await ops.listEvents(true)).toBe(true);

    expect(tables[0].rows.map((row) => row[2])).toEqual([
      '<positive>active</positive>',
      '<negative>inactive</negative>',
      '',
    ]);
  });

  test('-l copes with an event that has no action, or an action without what it names: the others are still listed', async () => {
    event.readEvents.mockResolvedValue([
      { ...workflowEvent, action: undefined },
      { ...certificationEvent, action: { type: 'certification' } },
      workflowEvent,
    ]);

    expect(await ops.listEvents(true)).toBe(true);

    expect(tables[0].rows.map((row) => row[4])).toEqual([
      '',
      'certification',
      'Workflow - BasicApplicationGrant',
    ]);
    expect(printError).not.toHaveBeenCalled();
  });
});

describe('describe', () => {
  const full = {
    id: 'w-1',
    name: 'Zion Onboarding',
    description: 'Welcome new hires',
    status: 'active',
    entityType: 'user',
    mutationType: 'create',
    action: {
      type: 'orchestration',
      name: 'BasicApplicationGrant',
      parameters: { var1: 'val1', var2: 'val2' },
    },
    owners: [{ givenName: 'Thomas', sn: 'Anderson', userName: 'neo' }],
    condition: { filter: { all: true } },
  };
  const rows = () => Object.fromEntries(tables[0].rows);

  test('by id exports the event by id, by name by name', async () => {
    event.exportEvent.mockResolvedValue({
      event: { w: full },
      emailTemplate: {},
    });
    event.exportEventByName.mockResolvedValue({
      event: { w: full },
      emailTemplate: {},
    });

    expect(await ops.describeEvent('w-1')).toBe(true);
    expect(event.exportEvent).toHaveBeenCalledWith('w-1');
    expect(event.exportEventByName).not.toHaveBeenCalled();

    jest.clearAllMocks();
    expect(await ops.describeEvent(undefined, 'Zion Onboarding')).toBe(true);
    expect(event.exportEventByName).toHaveBeenCalledWith('Zion Onboarding');
    expect(event.exportEvent).not.toHaveBeenCalled();
  });

  test('shows the fields of the event, the workflow variables, the owners and what it triggers for', async () => {
    event.exportEvent.mockResolvedValue({
      event: { w: full },
      emailTemplate: { t1: { name: 'welcome' } },
    });

    expect(await ops.describeEvent('w-1')).toBe(true);

    expect(rows()).toEqual({
      Id: 'w-1',
      Name: 'Zion Onboarding',
      Description: 'Welcome new hires',
      Status: 'active',
      Trigger: 'user create',
      Action: 'Workflow - BasicApplicationGrant',
      'Workflow Variables (2)': 'var1=val1, var2=val2',
      'Owners (1)': 'Thomas Anderson (neo)',
      'Triggers For': 'a filter',
    });
    expect(printed()).toContain('Email Templates (1):');
    expect(printed()).toContain('- template welcome');
  });

  test('shows a certification template, and says "all" for an event without a filter', async () => {
    event.exportEvent.mockResolvedValue({
      event: {
        c: {
          ...full,
          action: {
            type: 'certification',
            template: { id: 't-1', name: 'Quarterly' },
          },
          condition: { filter: {} },
        },
      },
      emailTemplate: {},
    });

    expect(await ops.describeEvent('w-1')).toBe(true);

    expect(rows().Action).toBe('Certification - Quarterly');
    expect(rows()['Triggers For']).toBe('all');
    expect(
      Object.keys(rows()).some((key) => key.startsWith('Workflow Variables'))
    ).toBe(false);
  });

  test('copes with an event that has no owners, no condition, no action and no email templates', async () => {
    event.exportEvent.mockResolvedValue({
      event: { bare: { id: 'b-1', name: 'Bare', status: 'inactive' } },
    });

    expect(await ops.describeEvent('b-1')).toBe(true);

    expect(rows()['Owners (0)']).toBe('');
    expect(rows()['Triggers For']).toBe('all');
    expect(rows().Action).toBe('');
    expect(printError).not.toHaveBeenCalled();
    expect(printed()).not.toContain('Email Templates');
  });

  test('colours an active status as positive, any other as negative, and leaves a missing status uncoloured', async () => {
    tagColours = true;
    for (const [status, shown] of [
      ['active', '<positive>active</positive>'],
      ['inactive', '<negative>inactive</negative>'],
      [undefined, ''],
    ]) {
      tables.length = 0;
      event.exportEvent.mockResolvedValue({
        event: { e: { id: 'e-1', name: 'E', status } },
      });

      expect(await ops.describeEvent('e-1')).toBe(true);

      expect(rows().Status).toBe(shown);
    }
  });

  test('prints nothing, not the word undefined, for the status and the trigger of an event that has none, and the part of the trigger that is there', async () => {
    event.exportEvent.mockResolvedValue({
      event: { bare: { id: 'b-1', name: 'Bare' } },
    });
    expect(await ops.describeEvent('b-1')).toBe(true);
    expect(rows().Status).toBe('');
    expect(rows().Trigger).toBe('');
    expect(JSON.stringify(tables[0].rows)).not.toContain('undefined');

    tables.length = 0;
    event.exportEvent.mockResolvedValue({
      event: { half: { id: 'h-1', name: 'Half', mutationType: 'delete' } },
    });
    expect(await ops.describeEvent('h-1')).toBe(true);
    expect(rows().Status).toBe('');
    expect(rows().Trigger).toBe('delete');
  });

  test('fails and says why when the event cannot be read', async () => {
    event.exportEventByName.mockRejectedValue(
      new FrodoError('Error exporting event')
    );

    expect(await ops.describeEvent(undefined, 'Nope')).toBe(false);

    expect(printedErrors()).toEqual(['Error exporting event']);
  });
});

describe('what a one-line description of an event says', () => {
  test('is the id in brackets and the name, as the workflow describe prints it', () => {
    expect(ops.getOneLineDescription(A)).toBe(`[${A.id}] ${A.name}`);
  });
});
