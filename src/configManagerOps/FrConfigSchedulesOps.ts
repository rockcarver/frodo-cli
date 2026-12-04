import fs from 'fs';
import {
  frodo,
  type FrodoError,
  type IdObjectSkeletonInterface,
} from '@rockcarver/frodo-lib';
import { extractFrConfigDataToFile } from '../utils/Config';
import {
  nameInFolder,
  nameInStem,
  pulledFilePath,
  PulledPaths,
  referencedFilePath,
} from '../utils/ConfigTreePath';
import { printError, printMessage } from '../utils/Console';
import { causeOf } from '../utils/ErrorCause';
import { fileFilter } from '../utils/FrConfig';
import { OperationRun } from '../utils/OperationRun';
import {
  isPlainName,
  PLAIN_NAME_RULE,
  printable,
  shownIdInSingleQuotes,
} from '../utils/PlainName';

const { readConfigEntitiesByType, importConfigEntities, deleteConfigEntity } =
  frodo.idm.config;
const { getFilePath, saveJsonToFile, readJsonFile } = frodo.utils;

/**
 * The schedule that the library names in the error of an entity it could not update.
 * @param {FrodoError} error the error the library reported for one entity
 * @returns {string | undefined} the schedule name, or undefined if the message has another shape
 */
function importedScheduleNameOf(error: FrodoError): string | undefined {
  return error.message?.match(/ config entity schedule\/(.+)$/)?.[1];
}

/**
 * Export schedules in fr-config-manager format.
 * @param {string} name The name of the schedule to export
 * @param {boolean} allowFailures true to succeed although some schedules could not be exported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to false if a named schedule does not exist, the schedules cannot be read, or a schedule cannot be exported (unless failures are allowed). No schedules when none was named is a success.
 */
export async function configManagerExportSchedules(
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    const schedules = (await readConfigEntitiesByType('schedule')).filter(
      (schedule: any) =>
        schedule._id !== 'scheduler' &&
        (!name || schedule._id.split('/')[1] === name)
    );
    if (name && schedules.length === 0) {
      printMessage(`Schedule '${name}' not found.`, 'error');
      return false;
    }
    if (schedules.length === 0) {
      printMessage('No schedules found to export.');
      return true;
    }
    const run = new OperationRun({ unit: 'schedule', allowFailures });
    const pulledPaths = new PulledPaths();
    for (const schedule of schedules as any[]) {
      const scheduleName = schedule._id.split('/')[1];
      try {
        // the tenant names the schedule: its name is the name of its folder and its files here, never a path
        pulledPaths.owner = scheduleName;
        const folderName = nameInFolder(scheduleName);
        const scheduleDir = `schedules/${folderName}`;
        // the reference starts with the name, so a leading drive letter is written as `%3A`
        const scriptFilename = `${nameInStem(scheduleName)}.js`;
        const scheduleFilename = `${scheduleDir}/${folderName}.json`;
        // both files are checked before the first one is written
        pulledFilePath(`${scheduleDir}/${scriptFilename}`, pulledPaths);
        pulledFilePath(scheduleFilename, pulledPaths);
        if (
          schedule.invokeService === 'script' &&
          schedule.invokeContext?.script?.source
        ) {
          extractFrConfigDataToFile(
            schedule.invokeContext.script.source,
            scriptFilename,
            scheduleDir,
            pulledPaths
          );
          delete schedule.invokeContext.script.source;
          schedule.invokeContext.script.file = scriptFilename;
        } else if (
          schedule.invokeService === 'taskscanner' &&
          schedule.invokeContext?.task?.script?.source
        ) {
          extractFrConfigDataToFile(
            schedule.invokeContext.task.script.source,
            scriptFilename,
            scheduleDir,
            pulledPaths
          );
          delete schedule.invokeContext.task.script.source;
          schedule.invokeContext.task.script.file = scriptFilename;
        }

        saveJsonToFile(
          schedule,
          getFilePath(pulledFilePath(scheduleFilename, pulledPaths), true),
          false,
          true
        );
        run.recordSuccess();
      } catch (error) {
        printError(error, `Error exporting schedule ${scheduleName}`);
        run.recordFailure(scheduleName, causeOf(error));
      }
    }
    return run.finish();
  } catch (error) {
    printError(error, `Error exporting schedules to files`);
  }
  return false;
}

/**
 * Import schedules in fr-config-manager format.
 * @param {string} schedulesName Optional name of the schedule to import. If not provided, imports all schedules.
 * @param {string} filenameFilter Optional filter to filter which scripts are imported.
 * @param {boolean} allowFailures true to succeed although some schedules could not be imported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to false if the schedules folder or a named schedule does not exist, or a schedule cannot be read or imported (unless failures are allowed). No schedules to import when none was named is a success.
 */
export async function configManagerImportSchedules(
  schedulesName?: string,
  filenameFilter?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    // `.` and `..` name no schedule: the words of a pull
    if (schedulesName) nameInFolder(schedulesName);
    const schedulesPath = getFilePath('schedules');
    if (!fs.existsSync(schedulesPath)) {
      printMessage(`Schedules folder not found: ${schedulesPath}`, 'error');
      return false;
    }
    const schedulesFiles = fs.readdirSync(schedulesPath);
    const run = new OperationRun({ unit: 'schedule', allowFailures });
    const importScheduleData = { idm: {} };
    let nameFound = false;
    for (const schedulesFile of schedulesFiles) {
      try {
        const jsonFilePath = getFilePath(
          `schedules/${schedulesFile}/${schedulesFile}.json`
        );
        if (!fs.existsSync(jsonFilePath)) continue;
        const importData = readJsonFile(jsonFilePath) as any;
        const id = importData._id;
        if (schedulesName && id !== `schedule/${schedulesName}`) {
          continue;
        }
        nameFound = true;
        if (
          importData.invokeService === 'script' &&
          importData.invokeContext?.script?.file
        ) {
          if (
            !fileFilter(importData.invokeContext.script.file, filenameFilter)
          ) {
            continue;
          }
          const scriptPath = getFilePath(
            referencedFilePath(
              `schedules/${schedulesFile}`,
              importData.invokeContext.script.file
            )
          );
          importData.invokeContext.script.source = fs.readFileSync(
            scriptPath,
            'utf8'
          );
          delete importData.invokeContext.script.file;
        } else if (
          importData.invokeService === 'taskscanner' &&
          importData.invokeContext?.task?.script?.file
        ) {
          if (
            !fileFilter(
              importData.invokeContext.task.script.file,
              filenameFilter
            )
          ) {
            continue;
          }
          const scriptPath = getFilePath(
            referencedFilePath(
              `schedules/${schedulesFile}`,
              importData.invokeContext.task.script.file
            )
          );
          importData.invokeContext.task.script.source = fs.readFileSync(
            scriptPath,
            'utf8'
          );
          delete importData.invokeContext.task.script.file;
        }
        importScheduleData.idm[id] = importData;
      } catch (error) {
        // a schedule that cannot be read or parsed is a failed schedule
        printError(error, `Error reading schedule ${schedulesFile}`);
        run.recordFailure(schedulesFile, causeOf(error));
      }
    }
    if (schedulesName && !nameFound) {
      printMessage(
        `Schedule '${schedulesName}' not found in ${schedulesPath}`,
        'error'
      );
      return false;
    }
    if (Object.keys(importScheduleData.idm).length === 0 && !run.hasFailures) {
      printMessage(`No schedules found to import in ${schedulesPath}`);
      return true;
    }
    await importConfigEntities(
      importScheduleData,
      undefined,
      undefined,
      run.resultCallback(importedScheduleNameOf)
    );
    return run.finish();
  } catch (error) {
    printError(error, `Error importing schedules`);
  }
  return false;
}

/** The start of the id of a schedule in the IDM configuration: `schedule/taskscan_activate`. */
const SCHEDULE_ID_PREFIX = 'schedule/';

/**
 * Delete schedules from the tenant: the one with the given name, or all of them.
 * A schedule is the IDM config entity `schedule/<name>`, and the name is the
 * part of the id after the slash, matched exactly (upper and lower case count).
 * The entities whose id does not start with `schedule/` are not schedules and
 * are never selected, `scheduler` (the settings of the scheduler) among them.
 * The schedules are read once and deleted one by one, so that a schedule that
 * cannot be deleted is reported and does not hide the others. Schedules that
 * cannot be read fail the command and nothing is deleted, whatever
 * `allowFailures` says.
 * @param {string} name Optional exact schedule name (for example `taskscan_activate`). If omitted (undefined), targets all schedules. An empty name is an error, never "all".
 * @param {boolean} dryRun Show which schedules would be deleted without deleting them.
 * @param {boolean} allowFailures True to succeed although some schedules could not be deleted (the failures are still summarised)
 * @returns {Promise<boolean>} False if the name is empty, the schedules cannot be read, a named schedule does not exist, or a schedule cannot be deleted (unless failures are allowed for a deletion); true otherwise, also when there is nothing to delete and no schedule was named.
 */
export async function configManagerDeleteSchedules(
  name?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false
): Promise<boolean> {
  // "not given" and "given but empty" are different: an empty name must never
  // select every schedule
  const named = name !== undefined;
  if (named && name.trim() === '') {
    printMessage(
      'The schedule id (-i) must not be empty. To delete all schedules, use -a.',
      'error'
    );
    return false;
  }
  const run = new OperationRun({ unit: 'schedule', allowFailures });
  let selectedSchedules: IdObjectSkeletonInterface[];
  try {
    const schedules = await readConfigEntitiesByType(SCHEDULE_ID_PREFIX);
    selectedSchedules = schedules.filter((schedule) =>
      named
        ? schedule._id === `${SCHEDULE_ID_PREFIX}${name}`
        : schedule._id.startsWith(SCHEDULE_ID_PREFIX)
    );
  } catch (error) {
    printError(error, 'Error reading schedules');
    return false;
  }
  if (selectedSchedules.length === 0) {
    if (named) {
      printMessage(`Schedule '${name}' not found.`, 'error');
      return false;
    }
    printMessage('No schedules found to delete.', 'warn');
    return true;
  }
  for (const schedule of selectedSchedules) {
    const scheduleName = schedule._id.slice(SCHEDULE_ID_PREFIX.length);
    if (!isPlainName(scheduleName)) {
      // the id goes into the path as it is, so it would name another entity than the one that was listed
      printMessage(
        `Schedule ${shownIdInSingleQuotes(schedule._id)} is listed with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`,
        'error'
      );
      run.recordFailure(
        `schedule ${printable(scheduleName)}`,
        'its id is not a plain name'
      );
      continue;
    }
    if (dryRun) {
      printMessage(`Dry run: Deleting schedule: ${scheduleName}`);
      continue;
    }
    try {
      await deleteConfigEntity(schedule._id);
      printMessage(`Deleting schedule: ${scheduleName}`);
      run.recordSuccess();
    } catch (error) {
      // the error of the library names the schedule (`schedule/<name>`), so no
      // message of our own: the failure is printed once
      printError(error);
      run.recordFailure(scheduleName, causeOf(error));
    }
  }
  return run.finish();
}
