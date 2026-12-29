import fs from 'fs';
import { frodo, type InternalRoleExportInterface } from '@rockcarver/frodo-lib';
import { causeOf } from '../utils/advice/ErrorCause';
import { saveJsonToFile, saveToFile } from '../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../utils/configtree/TreeLinks';
import { listedIdRefusal } from '../utils/ListedId';
import { importItemsOfFile } from '../utils/operation/ImportItems';
import { withoutKept, type KeepRule } from '../utils/operation/KeptItems';
import {
  ALLOW_FAILURES_OPTION,
  OperationRun,
  printSkippedBuiltInRoles,
  withoutBuiltInRoleRefusals,
} from '../utils/OperationRun';
import { shownName } from '../utils/PlainName';
import {
  createProgressIndicator,
  createTable,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/terminal/Console';

const { getTypedFilename, getFilePath, getWorkingDirectory } = frodo.utils;

const {
  readInternalRoles,
  exportInternalRole,
  exportInternalRoleByName,
  exportInternalRoles,
  importInternalRole,
  importInternalRoleByName,
  importInternalRoles,
  importFirstInternalRole,
} = frodo.role;

/**
 * List internal roles
 * @param {boolean} [long=false] detailed list
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listRoles(long: boolean = false): Promise<boolean> {
  try {
    const roles = await readInternalRoles();
    if (long) {
      const table = createTable(['Id', 'Name', 'Description', 'Condition']);
      for (const role of roles) {
        table.push([role._id, role.name, role.description, role.condition]);
      }
      printMessage(table.toString(), 'data');
    } else {
      roles.forEach((role) => {
        printMessage(`${role.name}`, 'data');
      });
    }
    return true;
  } catch (error) {
    printError(error, `Error listing internal roles`);
  }
  return false;
}

/**
 * Export internal role to file
 * @param {string} roleId internal role id
 * @param {string} roleName internal role name
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportInternalRoleToFile(
  roleId: string,
  roleName: string,
  file: string,
  includeMeta: boolean = true
): Promise<boolean> {
  const name = roleName ? roleName : roleId;
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${name}...`
  );
  try {
    let exportData: InternalRoleExportInterface;
    if (roleId) {
      exportData = await exportInternalRole(roleId);
    } else {
      exportData = await exportInternalRoleByName(roleName);
    }
    if (!file) {
      file = getTypedFilename(roleName ? roleName : roleId, 'internalRole');
    }
    const filePath = getFilePath(file, true);
    updateProgressIndicator(indicatorId, `Saving ${name} to ${filePath}...`);
    saveJsonToFile(exportData, getFilePath(filePath, true), includeMeta);
    stopProgressIndicator(
      indicatorId,
      `Exported internal role ${name} to file`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting internal role ${name} to file`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export all internal roles to file
 * One operation: if reading or saving fails there is no file and the command fails (`--allow-failures` does not
 * apply to a file that does not exist).
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportInternalRolesToFile(
  file: string,
  includeMeta: boolean = true
): Promise<boolean> {
  try {
    const exportData = await exportInternalRoles();
    if (!file) {
      file = getTypedFilename(`allInternalRoles`, 'internalRole');
    }
    saveJsonToFile(exportData, getFilePath(file, true), includeMeta);
    return true;
  } catch (error) {
    printError(error, `Error exporting internal roles to file`);
  }
  return false;
}

/**
 * Export all internal roles to separate files
 * Every role is exported on its own: a role that cannot be saved does not stop the others, one summary names the ones
 * that could not be, and a failure to read the roles ends the command whatever `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report roles that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportInternalRolesToFiles(
  includeMeta: boolean = true,
  allowFailures = false
): Promise<boolean> {
  try {
    const exportData = await exportInternalRoles();
    const run = new OperationRun({ unit: 'internal role', allowFailures });
    for (const role of Object.values(exportData.internalRole)) {
      await run.run(role.name, () => {
        saveToFile(
          'internalRole',
          role,
          '_id',
          getFilePath(getTypedFilename(role.name, 'internalRole'), true),
          includeMeta
        );
      });
    }
    return run.finish();
  } catch (error) {
    printError(error, `Error exporting internal roles to files`);
  }
  return false;
}

/**
 * Import a internal role from file
 * @param {string} roleId internal role id
 * @param {string} roleName internal role name
 * @param {string} file import file name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importInternalRoleFromFile(
  roleId: string,
  roleName: string,
  file: string
): Promise<boolean> {
  let indicatorId: string;
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Reading internal role...'
    );
    const importData = JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
    updateProgressIndicator(indicatorId, 'Importing internal role...');
    if (roleId) {
      await importInternalRole(roleId, importData);
    } else {
      await importInternalRoleByName(roleName, importData);
    }
    stopProgressIndicator(
      indicatorId,
      `Successfully imported internal role ${roleName ? roleName : roleId}.`
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing internal role ${roleName ? roleName : roleId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import internal roles from file
 * Every role in the file is tried: one that cannot be imported is printed and named in one summary,
 * and the others are still imported. The built-in roles that an old export holds are not imported
 * and are not failures: one note says that they were skipped. A file that cannot be read or parsed
 * ends the command whatever `--allow-failures` says.
 * @param {String} file file name
 * @param {boolean} allowFailures true to report roles that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importInternalRolesFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'internal role', allowFailures });
  let importData: InternalRoleExportInterface;
  try {
    debugMessage(`importInternalRolesFromFile: start`);
    debugMessage(`importInternalRolesFromFile: importing ${file}`);
    importData = JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
  } catch (error) {
    // not an item failure: the file that was named cannot be read
    printError(error, `Error importing internal roles from file`);
    return false;
  }
  // an old export holds the built-in roles, which the library no longer imports: they are skipped, not failures
  printSkippedBuiltInRoles(
    await importItemsOfFile(run, importData, {
      count: (data) => Object.keys(data.internalRole).length,
      importItems: (data) => importInternalRoles(data),
      fallbackName: file,
      skipBuiltInRoles: true,
    })
  );
  debugMessage(`importInternalRolesFromFile: end`);
  return run.finish();
}

/**
 * Import all internal roles from separate files
 * Every file is tried: a file that cannot be read, or a role in it that cannot be imported, is
 * printed and named in one summary, and the others are still imported. The built-in roles that an
 * old export holds are not imported and are not failures: one note says that they were skipped. A
 * directory that cannot be read ends the command whatever `--allow-failures` says. No role files
 * is nothing to import, which is not a failure.
 * @param {boolean} allowFailures true to report roles that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importInternalRolesFromFiles(
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'internal role', allowFailures });
  let roleFiles: string[];
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    roleFiles = names.filter((name) =>
      name.toLowerCase().endsWith('.internalrole.json')
    );
  } catch (error) {
    printError(error, `Error importing internal roles from files`);
    return false;
  }
  if (roleFiles.length === 0) {
    printMessage('No internal role files found to import.', 'warn');
    return true;
  }
  const skipped: string[] = [];
  for (const file of roleFiles) {
    let importData: InternalRoleExportInterface;
    try {
      refuseImportLinkOut(getFilePath(file));
      importData = JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
    } catch (error) {
      printError(error, `Error importing internal roles from ${file}`);
      run.recordFailure(file, error);
      continue;
    }
    skipped.push(
      ...(await importItemsOfFile(run, importData, {
        count: (data) => Object.keys(data.internalRole).length,
        importItems: (data) => importInternalRoles(data),
        fallbackName: file,
        skipBuiltInRoles: true,
      }))
    );
  }
  // an old export holds the built-in roles, which the library no longer imports: one note for all files
  printSkippedBuiltInRoles(skipped);
  return run.finish();
}

/**
 * Import first internal role from file
 * @param {string} file import file name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstInternalRoleFromFile(
  file: string
): Promise<boolean> {
  let indicatorId: string;
  try {
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Importing role...'
    );
    const importData = JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
    await importFirstInternalRole(importData);
    stopProgressIndicator(
      indicatorId,
      `Imported internal role from ${file}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing internal role from ${file}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/** An internal role as the library lists it. */
type InternalRole = Awaited<ReturnType<typeof readInternalRoles>>[number];

/**
 * Which internal roles `deleteRoles` selects: the one with this id, the one
 * with this name, or all of the regular ones. The three are spelled out so that
 * a value that was dropped on the way never reads as "all".
 */
export type RoleDeleteSelector =
  { all: true } | { roleId: string } | { roleName: string };

/** What to call a role in a message: its name, else its id. */
function roleLabel(role: InternalRole): string {
  return role.name || role._id || '';
}

/**
 * True if the two texts are the same apart from the case of their ASCII
 * letters, which is how the library compares the id of an internal system role
 * with its list. The library takes more spellings than that for the id of a
 * system role (letters of another width, other dashes, the Kelvin sign) and
 * does not list such a role; the library does not export what it folds, so
 * nothing here tries to.
 */
function sameIgnoringCase(a: string | undefined, b: string): boolean {
  const lower = (text: string) =>
    text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  return a !== undefined && lower(a) === lower(b);
}

/**
 * A character other than printable ASCII (a blank is printable): text that
 * holds one may be an id that the library folds onto a system id (letters of
 * another width, other dashes, invisible or control characters). A blank
 * between or around printable characters is no such spelling.
 */
const FOLDABLE_CHARACTER = /[^\x20-\x7e]/;

/**
 * What a role that is not found may be, said for an id or a name that holds a
 * character that the library may fold: it reads some of those spellings as the
 * id of an internal system role and then lists no such role.
 * @param {string} typed the id or name that was typed
 * @returns {string} the message
 */
function notFound(typed: string): string {
  return FOLDABLE_CHARACTER.test(typed)
    ? `Internal role '${typed}' not found. A role whose id is another spelling of the id of an internal system role (other letter widths, other dashes, invisible or control characters) counts as that role: it is not listed and this command does not delete it.`
    : `Internal role '${typed}' not found.`;
}

/**
 * Delete internal roles: the one with the given id or name, or all of the
 * regular ones. One function does the plan, the dry run and the delete (the dry
 * run is the same code with nothing sent), so what a preview shows is what a
 * delete does, with one exception that cannot be seen beforehand: the library
 * lists a role whose id it does not take as one name (it holds a `;`, a `/`, a
 * `%` or a blank at an end), and refuses to delete it. The plan names such a
 * role, the delete fails for it as one item, and the others are still deleted.
 * `frodo config delete` asks for the check of a plain name (`plainIdsOnly`)
 * and then there is no such exception: a role whose id is not a plain name is
 * refused in the plan as in the run, before any request, and the library is
 * given the others.
 * An id that the library reads as the id of an internal system role (`;` after
 * a system id) is refused with the refusal of a named system role, which
 * `allowFailures` does not forgive. The library does not export what it folds
 * onto a system id, so nothing here tries to tell these ids apart in advance.
 *
 * The internal system roles (the built-in roles that IDM defines when it first
 * starts) are never deleted by this function and the function never asks the
 * library to delete one: the roles to delete are the ones that
 * `frodo.role.readInternalRoles` lists, which holds no system role, and each is
 * deleted by the id it was listed with, never by the text that was typed. The
 * system roles are read with `frodo.roleSystem.readInternalSystemRoles` for two
 * things only: a name or id that names one is refused (also in a dry run, and
 * `allowFailures` does not forgive it), and a delete of all of them says which
 * system roles it keeps.
 *
 * The roles are read once and deleted one by one, so that a role that cannot be
 * deleted is reported and does not hide the others. Roles that cannot be read
 * fail the command and nothing is deleted, whatever `allowFailures` says.
 * @param {RoleDeleteSelector} selector all regular roles, or the one with this exact id or this exact name
 * @param {boolean} dryRun true to show which roles would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some roles could not be deleted (the failures are still summarised). Default: false
 * @param {boolean} plainIdsOnly true to refuse a listed role whose id is not a plain name before any request, in the plan as in the run, as one failed item that `allowFailures` forgives, and to delete the others; only `frodo config delete` asks for it, so `frodo role delete` is as it was. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the id or name is empty, names an internal system role, is not found or is the name of more than one role, the roles cannot be read, a role was refused for the id of an internal system role, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete and no role was named
 */
export async function deleteRoles(
  selector: RoleDeleteSelector,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  plainIdsOnly: boolean = false,
  keep?: KeepRule
): Promise<boolean> {
  const typed =
    'roleId' in selector
      ? selector.roleId
      : 'roleName' in selector
        ? selector.roleName
        : undefined;
  // an empty value must never select every role
  if (typed !== undefined && typed.trim() === '') {
    printMessage(
      `The internal role ${'roleId' in selector ? 'id' : 'name'} must not be empty. To delete all internal roles, name none.`,
      'error'
    );
    return false;
  }
  let roles: InternalRole[];
  let systemRoles: InternalRole[];
  try {
    roles = await frodo.role.readInternalRoles();
    systemRoles = await frodo.roleSystem.readInternalSystemRoles();
  } catch (error) {
    printError(error, 'Error reading internal roles');
    return false;
  }
  let selected: InternalRole[];
  if ('all' in selector) {
    // what the delete leaves alone is said, so that nobody wonders
    for (const role of systemRoles) {
      printMessage(`Keeping internal system role: ${roleLabel(role)}`);
    }
    selected = withoutKept(roles, 'internal role', keep, (role) => ({
      id: role._id as string,
      name: role.name,
    }));
  } else {
    const typedValue = typed as string;
    // a system role is named by its id or its name: refuse both, whichever
    // option was used (a role of an id of its own that is named like one is
    // not a system role: -i takes it by its id, and so does -a)
    const namesSystemRole = systemRoles.some(
      (role) =>
        sameIgnoringCase(role._id, typedValue) ||
        ('roleName' in selector && sameIgnoringCase(role.name, typedValue))
    );
    if (namesSystemRole) {
      printMessage(
        `Internal role '${typedValue}' is an internal system role and is not deleted by this command.`,
        'error'
      );
      return false;
    }
    selected = roles.filter((role) =>
      'roleId' in selector ? role._id === typedValue : role.name === typedValue
    );
    if (selected.length === 0) {
      printMessage(notFound(typedValue), 'error');
      return false;
    }
    if (selected.length > 1) {
      printMessage(
        `${selected.length} internal roles are named '${typedValue}' (ids: ${selected.map((role) => role._id).join(', ')}): nothing is deleted. Delete one of them by its id.`,
        'error'
      );
      return false;
    }
  }
  if (selected.length === 0) {
    printMessage('No internal roles found to delete.');
    return true;
  }
  // what happened, told to the run once every role was tried: a role that the
  // library refused as a system role makes the run fail whatever
  // `allowFailures` says, which the run has to know when it prints its summary
  let deleted = 0;
  const failed: { label: string; reason: string }[] = [];
  // roles that the library refused as the id of an internal system role
  const refused: string[] = [];
  for (const role of selected) {
    // `frodo config delete` shows a name with its control characters written out and a long one cut
    const label = plainIdsOnly ? shownName(roleLabel(role)) : roleLabel(role);
    if (plainIdsOnly) {
      // the library does not refuse every id that is not a plain name (a `;`, a text direction control and an
      // invisible separator reach the tenant), so the check is made here, before the plan and before the request
      const shownId = `'${shownName(role._id as string)}'`;
      const refusal = listedIdRefusal({
        subject: 'Internal role',
        listedId: role._id as string,
        shownId,
      });
      if (refusal !== undefined) {
        printMessage(refusal, 'error');
        failed.push({
          label: `internal role ${shownId}`,
          reason: 'its id is not a plain name',
        });
        continue;
      }
    }
    if (dryRun) {
      printMessage(`Dry run: Deleting internal role: ${label}`);
      // a planned role counts as one that succeeded, as the plan of every other step of `frodo config delete` counts it, so
      // that the summary of the refused roles reads `3 of 4` in a plan as in a run
      deleted++;
      continue;
    }
    try {
      // the id the role was listed with, never the text that was typed
      await frodo.role.deleteInternalRole(role._id as string);
      printMessage(`Deleting internal role: ${label}`);
      deleted++;
    } catch (error) {
      if (withoutBuiltInRoleRefusals(error).refused.length > 0) {
        // the library lists this role, and refuses its id as the one of an
        // internal system role (`openidm-admin;x` is read as `openidm-admin`):
        // the same refusal as for a named system role, which no option forgives
        printMessage(
          `Internal role '${label}'${label === role._id ? '' : ` (id '${role._id}')`} counts as an internal system role because of its id, and is not deleted by this command.`,
          'error'
        );
        refused.push(label);
        continue;
      }
      // the error of the library names the id: the line names the role
      printError(error, `Error deleting internal role ${label}`);
      failed.push({ label, reason: causeOf(error) });
    }
  }
  const run = new OperationRun({
    unit: 'internal role',
    allowFailures: allowFailures && refused.length === 0,
  });
  for (let i = 0; i < deleted; i++) run.recordSuccess();
  for (const { label, reason } of failed) run.recordFailure(label, reason);
  const succeeded = run.finish();
  if (refused.length > 0) {
    printMessage(
      `${refused.length} internal ${refused.length === 1 ? 'role was' : 'roles were'} refused and not deleted: ${refused.join(', ')}. ${ALLOW_FAILURES_OPTION} does not apply to that.`,
      'error'
    );
    return false;
  }
  return succeeded;
}
