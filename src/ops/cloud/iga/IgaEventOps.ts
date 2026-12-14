import fs from 'fs';
import {
  frodo,
  FrodoError,
  type CertificationTemplateSkeleton,
  type EventExportInterface,
  type EventExportOptions,
  type EventImportOptions,
  type EventSkeleton,
} from '@rockcarver/frodo-lib';
import c from '../../../utils/ColorTheme';
import { sameOnAnyFileSystem } from '../../../utils/ConfigTreePath';
import {
  buildConditionFilterTreeOutput,
  createKeyValueTable,
  createProgressIndicator,
  createTable,
  getTableRowsFromArray,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../../../utils/Console';
import { OperationRun } from '../../../utils/OperationRun';
import { printable } from '../../../utils/PlainName';
import * as EmailTemplate from '../../EmailTemplateOps';
import { errorHandler } from '../../utils/OpsUtils';

const {
  getTypedFilename,
  saveJsonToFile,
  getFilePath,
  getWorkingDirectory,
  readJsonFile,
} = frodo.utils;
const {
  importEvents,
  readEvent,
  readEventByName,
  readEvents,
  exportEvent,
  exportEventByName,
  exportEvents,
  deleteEvent: _deleteEvent,
  deleteEventByName,
  deleteEvents: _deleteEvents,
} = frodo.cloud.iga.event;

/**
 * Get a one-line description of the event
 * @param {EventSkeleton} eventObj event object to describe
 * @returns {string} a one-line description
 */
export function getOneLineDescription(eventObj: EventSkeleton): string {
  return `[${eventObj.id}] ${eventObj.name}`;
}

/**
 * List all the events
 * @param {boolean} long Long version, all the fields
 * @returns {Promise<boolean>} a promise resolving to true if successful, false otherwise
 */
export async function listEvents(long: boolean = false): Promise<boolean> {
  try {
    const events = await readEvents();
    if (!long) {
      for (const event of events) {
        printMessage(`${event.name || event.id}`, 'data');
      }
      return true;
    }
    const table = createTable([
      'ID',
      'Name',
      'Status',
      'Trigger',
      'Action',
      'Description',
    ]);
    for (const event of events) {
      table.push([
        event.id,
        event.name,
        event.status === 'active'
          ? c.positive(event.status)
          : c.negative(event.status),
        `${event.entityType} ${event.mutationType}`,
        event.action.type === 'orchestration'
          ? `Workflow - ${event.action.name}`
          : `Certification - ${(event.action.template as CertificationTemplateSkeleton).name || event.action.template.id}`,
        event.description,
      ]);
    }
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Describe event. If both eventId or eventName provided, prioritizes eventId.
 * @param {string} eventId The event ID
 * @param {string} eventName The event name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeEvent(
  eventId?: string,
  eventName?: string
): Promise<boolean> {
  try {
    const eventExport = eventId
      ? await exportEvent(eventId)
      : await exportEventByName(eventName);
    const event = Object.values(eventExport.event)[0];
    const propTable = createKeyValueTable();
    propTable.push([c.heading('Id'), event.id]);
    propTable.push([c.heading('Name'), event.name]);
    propTable.push([c.heading('Description'), event.description]);
    propTable.push([
      c.heading('Status'),
      event.status === 'active'
        ? c.positive(event.status)
        : c.negative(event.status),
    ]);
    propTable.push([
      c.heading('Trigger'),
      `${event.entityType} ${event.mutationType}`,
    ]);
    propTable.push([
      c.heading('Action'),
      event.action.type === 'orchestration'
        ? `Workflow - ${event.action.name}`
        : `'Certification - ${(event.action.template as CertificationTemplateSkeleton).name || event.action.template.id}`,
    ]);
    if (event.action.type === 'orchestration') {
      const variableMappings = Object.entries(
        event.action.parameters || {}
      ).map(([variable, value]) => `${variable}=${value}`);
      getTableRowsFromArray(
        propTable,
        `Worflow Variables (${variableMappings.length})`,
        variableMappings
      );
    }
    getTableRowsFromArray(
      propTable,
      `Owners (${event.owners.length})`,
      event.owners.map((o) => `${o.givenName} ${o.sn} (${o.userName})`)
    );
    getTableRowsFromArray(
      propTable,
      'Triggers For',
      Object.keys(event.condition.filter).length
        ? buildConditionFilterTreeOutput(event.condition.filter)
        : ['all']
    );
    printMessage(propTable.toString(), 'data');
    // Email Templates
    if (Object.entries(eventExport.emailTemplate).length) {
      printMessage(
        `\nEmail Templates (${
          Object.entries(eventExport.emailTemplate).length
        }):`,
        'data'
      );
      for (const templateData of Object.values(eventExport.emailTemplate)) {
        printMessage(
          `- ${EmailTemplate.getOneLineDescription(templateData)}`,
          'data'
        );
      }
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export event to file
 * @param {string} eventId The event ID
 * @param {string} eventName The event name
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {EventExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportEventToFile(
  eventId?: string,
  eventName?: string,
  file?: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  options: EventExportOptions = { deps: true }
): Promise<boolean> {
  const identifier = eventId || eventName;
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${identifier}...`
  );
  try {
    const exportData = eventId
      ? await exportEvent(eventId, options)
      : await exportEventByName(eventName, options);
    if (typeof file !== 'string' || !file) {
      file = getTypedFilename(identifier, 'event');
    }
    const filePath = getFilePath(file, true);
    updateProgressIndicator(
      indicatorId,
      `Saving ${identifier} to ${filePath}...`
    );
    saveJsonToFile(
      exportData,
      filePath,
      includeMeta,
      false,
      keepModifiedProperties
    );
    stopProgressIndicator(
      indicatorId,
      `Exported event ${identifier} to file`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting event ${identifier} to file`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export all events to file
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {EventExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportEventsToFile(
  file: string,
  includeMeta: boolean = true,
  keepModifiedProperties: boolean = false,
  options: EventExportOptions = { deps: true }
): Promise<boolean> {
  try {
    const exportData = await exportEvents(options);
    if (typeof file !== 'string' || !file) {
      file = getTypedFilename(`allEvents`, 'event');
    }
    saveJsonToFile(
      exportData,
      getFilePath(file, true),
      includeMeta,
      false,
      keepModifiedProperties
    );
    return true;
  } catch (error) {
    printError(error, `Error exporting events to file`);
  }
  return false;
}

/**
 * Orders two events by id, then by name, as text (code units, so that the order does not depend on the
 * language of the machine).
 * @param {EventSkeleton} a the first event
 * @param {EventSkeleton} b the second event
 * @returns {number} negative if a comes first, positive if b does, 0 if neither
 */
function byIdThenName(a: EventSkeleton, b: EventSkeleton): number {
  const compare = (x: unknown, y: unknown) => {
    const left = String(x ?? '');
    const right = String(y ?? '');
    return left < right ? -1 : left > right ? 1 : 0;
  };
  return compare(a.id, b.id) || compare(a.name, b.name);
}

/**
 * Export all events to separate files named <event-name>.event.json. Event names are not unique, and two
 * names can also give one file name (`Zion Onboarding` and `Zion-Onboarding`, `a/b` and `ab`, `Test` and
 * `test` on a file system that ignores case, or a name that is made only of characters that a file name
 * drops). The events whose names give one file name all get the id in the file name,
 * <event-name>-(<event-id>).event.json (the library turns the blank into a dash), and so does an event
 * without a usable name (<event-id>.event.json), so that no event is left out and no file depends on the
 * order in which the tenant lists the events.
 * The events are taken in the order of their ids (as text, then their names). An event that cannot be
 * exported or saved is printed and counted, the others are still saved, and one summary names the ones
 * that failed. A failure to read the events fails the command whatever `allowFailures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report events that could not be exported but still succeed. Default: false
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {EventExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportEventsToFiles(
  includeMeta: boolean = true,
  allowFailures: boolean = false,
  keepModifiedProperties: boolean = false,
  options: EventExportOptions = { deps: true }
): Promise<boolean> {
  let indicatorId: string;
  const run = new OperationRun({ unit: 'event', allowFailures });
  try {
    const events = [...(await readEvents())].sort(byIdThenName);
    const nameless = getTypedFilename('', 'event');
    const plainFile = (event: EventSkeleton) =>
      getTypedFilename(String(event.name ?? ''), 'event');
    // how many events want each file name, on any file system
    const wanting = new Map<string, number>();
    for (const event of events) {
      const key = sameOnAnyFileSystem(plainFile(event));
      wanting.set(key, (wanting.get(key) ?? 0) + 1);
    }
    indicatorId = createProgressIndicator(
      'determinate',
      events.length,
      `Exporting events...`
    );
    // the event that each file of this run was written for, by the key of the file name on any file system
    const written = new Map<string, string>();
    for (const event of events) {
      const label = printable(String(event.name || event.id));
      // an event that cannot be exported or saved is recorded, and the others are still saved
      try {
        const plain = plainFile(event);
        const file =
          plain === nameless
            ? getTypedFilename(String(event.id), 'event')
            : wanting.get(sameOnAnyFileSystem(plain)) > 1
              ? getTypedFilename(`${event.name} (${event.id})`, 'event')
              : plain;
        const key = sameOnAnyFileSystem(file);
        const first = written.get(key);
        if (first !== undefined) {
          // only two ids that differ in case alone, or a name that is another event's id, get here: a file is never replaced
          const reason = `not exported: its file ${file} is already taken by the event ${printable(first)}`;
          printMessage(`Event ${label} ${reason}`, 'error');
          run.recordFailure(label, new Error(reason));
          continue;
        }
        const filePath = getFilePath(file, true);
        updateProgressIndicator(
          indicatorId,
          `Exporting ${label} to ${filePath}...`
        );
        saveJsonToFile(
          await exportEvent(event.id, options),
          filePath,
          includeMeta,
          false,
          keepModifiedProperties
        );
        written.set(key, String(event.id));
        run.recordSuccess();
      } catch (error) {
        printError(error);
        run.recordFailure(label, error);
      }
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Error(s) exporting events to files`
        : `Successfully exported ${events.length} ${events.length === 1 ? 'event' : 'events'} to files`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the events could not be read
    stopProgressIndicator(
      indicatorId,
      `Error exporting events to files`,
      'fail'
    );
    printError(error, `Error exporting events to files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import an event from file
 * @param {string} file import file name
 * @param {string} eventId The event ID
 * @param {string} eventName The event name
 * @param {boolean} allowFailures true to report events that could not be imported but still succeed. Default: false
 * @param {EventImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importEventFromFile(
  file: string,
  eventId?: string,
  eventName?: string,
  allowFailures: boolean = false,
  options: EventImportOptions = { deps: true }
): Promise<boolean> {
  const run = new OperationRun({ unit: 'event', allowFailures });
  const identifier = eventId || eventName;
  let indicatorId;
  try {
    const importData = readJsonFile(
      getFilePath(file),
      false
    ) as EventExportInterface;
    indicatorId = createProgressIndicator(
      'determinate',
      eventName
        ? Object.values(importData.event).filter((e) => e.name === eventName)
            .length
        : 1,
      `Importing event(s) ${identifier}...`
    );
    const imported = await importEvents(
      importData,
      eventId,
      eventName,
      options,
      (error, event) => {
        updateProgressIndicator(
          indicatorId,
          error
            ? `Error importing event ${identifier}`
            : `Imported event ${identifier}`
        );
        run.resultCallback()(error, event);
      }
    );
    if (imported.length === 0) {
      throw new FrodoError(`Event ${identifier} not found.`);
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Error(s) importing event(s) from file ${file}.`
        : `Successfully imported event(s) from file ${file}.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing event(s) from file ${file}`,
      'fail'
    );
    printError(error, `Error importing event(s) from file ${file}`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import events from file
 * @param {String} file file name
 * @param {boolean} allowFailures true to report events that could not be imported but still succeed. Default: false
 * @param {EventImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importEventsFromFile(
  file: string,
  allowFailures: boolean = false,
  options: EventImportOptions = { deps: true }
): Promise<boolean> {
  const run = new OperationRun({ unit: 'event', allowFailures });
  let indicatorId: string;
  try {
    const importData = readJsonFile(
      getFilePath(file),
      false
    ) as EventExportInterface;
    indicatorId = createProgressIndicator(
      'determinate',
      Object.keys(importData.event).length,
      `Importing events...`
    );
    await importEvents(
      importData,
      undefined,
      undefined,
      options,
      (error, event) => {
        updateProgressIndicator(
          indicatorId,
          error ? 'Error importing event' : `Imported event ${event.name}`
        );
        run.resultCallback()(error, event);
      }
    );
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Error(s) importing events from file ${file}.`
        : `Successfully imported events from file ${file}.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error importing events.`, 'fail');
    printError(error, `Error importing events from file ${file}`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import all events from separate files
 * @param {boolean} allowFailures true to report events that could not be imported but still succeed. Default: false
 * @param {EventImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importEventsFromFiles(
  allowFailures: boolean = false,
  options: EventImportOptions = { deps: true }
): Promise<boolean> {
  const run = new OperationRun({ unit: 'event', allowFailures });
  let indicatorId: string;
  try {
    const directory = getWorkingDirectory();
    const names = fs.readdirSync(directory);
    const eventFiles = names.filter((name) =>
      name.toLowerCase().endsWith('.event.json')
    );
    if (eventFiles.length === 0) {
      printMessage(
        `No event files (*.evemt.json) found in ${directory === '.' ? 'the current directory' : directory}: nothing was imported.`,
        'warn'
      );
      return true;
    }
    indicatorId = createProgressIndicator(
      'determinate',
      eventFiles.length,
      'Importing events...'
    );
    for (const file of eventFiles) {
      try {
        const importData = readJsonFile(
          getFilePath(file),
          false
        ) as EventExportInterface;
        await importEvents(
          importData,
          undefined,
          undefined,
          options,
          run.resultCallback()
        );
        updateProgressIndicator(
          indicatorId,
          `Imported events from file ${file}...`
        );
      } catch (error) {
        updateProgressIndicator(
          indicatorId,
          `Error importing events from file ${file}...`
        );
        printError(error, `Error importing events from ${file}`);
        run.recordFailure(file, error);
      }
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Error(s) importing events.`
        : `Successfully imported events.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    stopProgressIndicator(indicatorId, `Error importing events.`, 'fail');
    printError(error, `Error importing events from files`);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import first event from file
 * @param {string} file import file name
 * @param {EventImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstEventFromFile(
  file: string,
  options: EventImportOptions = { deps: true }
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Importing first event from file ${file}...`
  );
  try {
    const importData = readJsonFile(
      getFilePath(file),
      false
    ) as EventExportInterface;
    const first = Object.values(importData.event)[0];
    if (!first) throw new FrodoError(`No events found in import data`);
    if (!first.id) {
      throw new FrodoError(`The first event of the file ${file} has no id`);
    }
    await importEvents(importData, first.id, undefined, options, errorHandler);
    stopProgressIndicator(
      indicatorId,
      `Successfully imported first event ${first.name} from file ${file}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing first event from file ${file}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete event. If both eventId or eventName provided, prioritizes eventId.
 * @param {string} eventId The event ID
 * @param {string} eventName The event name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteEvent(
  eventId?: string,
  eventName?: string
): Promise<boolean> {
  const identifier = eventId || eventName;
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting event ${identifier}...`
  );
  try {
    if (eventId) {
      await _deleteEvent(eventId);
    } else {
      await deleteEventByName(eventName);
    }
    stopProgressIndicator(
      spinnerId,
      `Deleted event ${identifier}...`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Show which events a delete of all of them would remove, and delete nothing.
 * @returns {Promise<boolean>} true if the events could be read, false after printing why
 */
export async function printEventPlan(): Promise<boolean> {
  try {
    const events = await readEvents();
    if (events.length === 0) {
      printMessage('No events found.', 'info');
      return true;
    }
    printMessage('The following events would be deleted:', 'info');
    for (const event of events) {
      printMessage(`  ${event.id}  ${event.name}`, 'data');
    }
    return true;
  } catch (error) {
    printError(error, 'Error reading the events');
  }
  return false;
}

/**
 * Show which event a delete by id or by name would remove, and delete nothing.
 * The event is looked up the way the delete looks it up, so a event that is not
 * there is an error here too. If both eventId and eventName are provided, eventId wins.
 * @param {string} eventId The event ID
 * @param {string} eventName The event name
 * @returns {Promise<boolean>} true if the event exists, false after printing why
 */
export async function previewEventDelete(
  eventId?: string,
  eventName?: string
): Promise<boolean> {
  try {
    const event = eventId
      ? await readEvent(eventId)
      : await readEventByName(eventName);
    printMessage('The following event would be deleted:', 'info');
    printMessage(`  ${event.id}  ${event.name}`, 'data');
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Delete events.
 * @param {boolean} allowFailures true to report events that could not be deleted but still succeed. Default: false
 * @param {boolean} dryRun true to show which events would be deleted and delete nothing. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteEvents(
  allowFailures?: boolean,
  dryRun: boolean = false
): Promise<boolean> {
  if (dryRun) return printEventPlan();
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting events...`
  );
  const run = new OperationRun({ unit: 'event', allowFailures });
  const report = run.resultCallback<EventSkeleton>();
  let seen = 0;
  try {
    await _deleteEvents((error?: FrodoError, result?: EventSkeleton) => {
      seen++;
      report(error, result);
    });
    if (seen === 0) {
      stopProgressIndicator(spinnerId, `No events found to delete.`, 'success');
      return true;
    }
    stopProgressIndicator(
      spinnerId,
      run.hasFailures
        ? `Some events could not be deleted.`
        : `Deleted ${seen} ${seen === 1 ? 'event' : 'events'}.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}
