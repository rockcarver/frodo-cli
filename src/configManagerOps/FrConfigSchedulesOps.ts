import { frodo, type IdObjectSkeletonInterface } from '@rockcarver/frodo-lib';
import { pullToFolder, pushIntoFolder } from '../ops/FileSetRuns';
import {
  narrowedObjectPull,
  nothingSeen,
  readerOfObjectFolders,
  withoutNotOfType,
} from '../ops/ObjectFolderNarrowing';
import { nameInFolder } from '../utils/ConfigTreePath';
import { printError, printMessage } from '../utils/Console';
import { causeOf } from '../utils/ErrorCause';
import { fileFilter } from '../utils/FrConfig';
import { refuseListedId } from '../utils/ListedId';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';

const { readConfigEntitiesByType, deleteConfigEntity } = frodo.idm.config;
const { getFilePath } = frodo.utils;

/**
 * The schedules: pull, push and delete.
 *
 * The pull and the push of the schedules are the library's file-set functions (`pullSchedulesConfig`,
 * `pushSchedulesConfig`), run through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the steps of the
 * other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below stay as thin functions of this file, with the
 * names and the arguments that the two commands and the steps of `pull all`, `pull all-static` and `push all-static`
 * call, for two reasons: the file holds the delete, which is not a file-set function and stays, and the library has no way
 * to name one schedule or to filter the scripts of a push, so the CLI narrows what the library gives (a pull keeps the
 * folder and the findings of the named schedule) and what the library may read (a push lists the folders of the
 * schedules that the command chose). The narrowing is `src/ops/ObjectFolderNarrowing.ts`, and goes when the library takes
 * the name itself.
 */

/** The folder of the schedules in the file set of the library. */
const SCHEDULES_FOLDER = 'schedules';

/** The id of the schedule that a name stands for: `schedule/taskscan_activate`. */
const idOfSchedule = (name: string): string => `schedule/${name}`;

/** The text of a value, or an empty text when the value is not a text (the name of a file that a JSON refers to). */
const textOf = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/** The parts of the JSON of a schedule that say which script it runs: where a pull puts the reference to the file of the script. */
type ScheduleScripts = {
  invokeService?: unknown;
  invokeContext?: {
    script?: { file?: unknown };
    task?: { script?: { file?: unknown } };
  };
};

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
  let named = true;
  let none = false;
  const succeeded = await pullToFolder(
    async () => {
      const pulled = withoutNotOfType(
        await frodo.idm.config.pullSchedulesConfig()
      );
      if (!name) {
        none = pulled.fileSet.files.length + pulled.findings.length === 0;
        return pulled;
      }
      const wanted = idOfSchedule(name);
      const narrowed = narrowedObjectPull(pulled, SCHEDULES_FOLDER, {
        matches: (schedule) => schedule._id === wanted,
        findingId: wanted,
      });
      named = narrowed.fileSet.files.length + narrowed.findings.length > 0;
      return narrowed;
    },
    'schedules',
    { unit: 'schedule', allowFailures }
  );
  if (!named) {
    printMessage(`Schedule '${name}' not found.`, 'error');
    return false;
  }
  if (none) printMessage('No schedules found to export.');
  return succeeded;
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
  } catch (error) {
    printError(error, 'Error importing schedules');
    return false;
  }
  const run = new OperationRun({ unit: 'schedule', allowFailures });
  const seen = nothingSeen();
  const narrowed = !!schedulesName || filenameFilter !== undefined;
  let pushed = 0;
  const succeeded = await pushIntoFolder(
    async (reader) => {
      try {
        const outcomes = await frodo.idm.config.pushSchedulesConfig(
          readerOfObjectFolders(
            reader,
            SCHEDULES_FOLDER,
            narrowed
              ? (schedule) => {
                  // the name that was given is found even when the filter leaves the schedule out
                  const named =
                    !schedulesName ||
                    schedule._id === idOfSchedule(schedulesName);
                  // a schedule that runs no script has no file to filter, and is kept
                  const { invokeService, invokeContext } =
                    schedule as ScheduleScripts;
                  return {
                    keep:
                      named &&
                      fileFilter(
                        textOf(
                          invokeService === 'script'
                            ? invokeContext?.script?.file
                            : invokeService === 'taskscanner'
                              ? invokeContext?.task?.script?.file
                              : undefined
                        ),
                        filenameFilter
                      ),
                    found: named,
                  };
                }
              : undefined,
            seen
          )
        );
        pushed = outcomes.length;
        return outcomes;
      } catch (error) {
        seen.threw = true;
        throw error;
      }
    },
    'schedules',
    run
  );
  if (succeeded === undefined) return false;
  const schedulesPath = getFilePath(SCHEDULES_FOLDER);
  if (seen.folderMissing) {
    printMessage(`Schedules folder not found: ${schedulesPath}`, 'error');
    return false;
  }
  if (schedulesName && !seen.found) {
    printMessage(
      `Schedule '${schedulesName}' not found in ${schedulesPath}`,
      'error'
    );
    return false;
  }
  if (pushed === 0 && !run.hasFailures) {
    printMessage(`No schedules found to import in ${schedulesPath}`);
    return true;
  }
  return run.finish();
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
    if (
      refuseListedId({
        run,
        subject: 'Schedule',
        listedId: schedule._id,
        pathId: scheduleName,
        label: `schedule ${printable(scheduleName)}`,
      })
    ) {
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
