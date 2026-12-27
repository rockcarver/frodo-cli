import { frodo, type IdObjectSkeletonInterface } from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { fileFilter } from '../../utils/configtree/FrConfig';
import { nameInFolder } from '../../utils/ConfigTreePath';
import { refuseListedId } from '../../utils/ListedId';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import { withoutBuiltIns } from '../BuiltInConfig';
import { pullToFolder, pushIntoFolder, pushSurroundings } from '../FileSetRuns';
import { findingsOfId, withoutMissing } from '../ListSelection';
import {
  nothingSeen,
  readerOfObjectFolders,
  textOf,
  withoutNotOfType,
} from '../ObjectFolderNarrowing';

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
 * call. The library takes the schedule that `-i` names, so the CLI only reads its answer (`src/ops/ListSelection.ts`).
 * It has no way to filter the scripts of a push by the name of their file, so `--filename-filter` narrows what the library
 * may read (`src/ops/ObjectFolderNarrowing.ts`). The file holds the delete too, which is not a file-set function and stays.
 */

/** The folder of the schedules in the file set of the library. */
const SCHEDULES_FOLDER = 'schedules';

/** The id of the schedule that a name stands for: `schedule/taskscan_activate`. */
const idOfSchedule = (name: string): string => `schedule/${name}`;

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
        await frodo.idm.config.pullSchedulesConfig(name ? { name } : undefined)
      );
      if (!name) {
        none = pulled.fileSet.files.length + pulled.findings.length === 0;
        return pulled;
      }
      const mine = findingsOfId(pulled, idOfSchedule(name));
      named = mine.fileSet.files.length + mine.findings.length > 0;
      return mine;
    },
    'schedules',
    {
      unit: 'schedule',
      allowFailures: allowFailures && !name,
      objectFolder: SCHEDULES_FOLDER,
    }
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
  const run = new OperationRun({
    unit: 'schedule',
    allowFailures: allowFailures && !schedulesName,
  });
  const seen = nothingSeen();
  let missing = false;
  let pushed = 0;
  const succeeded = await pushIntoFolder(
    async (reader) => {
      const result = withoutMissing(
        await frodo.idm.config.pushSchedulesConfig(
          readerOfObjectFolders(
            reader,
            SCHEDULES_FOLDER,
            // the reader is also asked which folders hold the named schedule: one that the library cannot read and this
            // reader can is a failure of the schedule, not a schedule that is not there
            filenameFilter === undefined && !schedulesName
              ? undefined
              : (schedule) => {
                  // a schedule that runs no script has no file to filter, and is kept
                  const { invokeService, invokeContext } =
                    schedule as ScheduleScripts;
                  return {
                    keep: fileFilter(
                      textOf(
                        invokeService === 'script'
                          ? invokeContext?.script?.file
                          : invokeService === 'taskscanner'
                            ? invokeContext?.task?.script?.file
                            : undefined
                      ),
                      filenameFilter
                    ),
                    // the name that was given is found even when the filter or the library leaves the schedule out
                    found:
                      !!schedulesName &&
                      schedule._id === idOfSchedule(schedulesName),
                  };
                },
            seen,
            pushSurroundings()
          ),
          schedulesName ? { name: schedulesName } : undefined
        )
      );
      missing = result.missing;
      pushed = result.outcomes.length;
      return result.outcomes;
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
  if (missing && !seen.found) {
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
 * A delete of all leaves the built-in ones, those of Identity Governance, and
 * names each (`withoutBuiltIns`); the one that is named is deleted, one of those
 * included.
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
 * @param {KeepRule} [keep] for a delete of all schedules, why one is kept (a preset): it is named and not deleted
 * @returns {Promise<boolean>} False if the name is empty, the schedules cannot be read, a named schedule does not exist, or a schedule cannot be deleted (unless failures are allowed for a deletion); true otherwise, also when there is nothing to delete and no schedule was named.
 */
export async function configManagerDeleteSchedules(
  name?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  keep?: KeepRule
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
  if (!named) {
    selectedSchedules = withoutKept(
      withoutBuiltIns(selectedSchedules, 'schedule', SCHEDULE_ID_PREFIX),
      'schedule',
      keep,
      (schedule) => ({ id: schedule._id.slice(SCHEDULE_ID_PREFIX.length) })
    );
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
