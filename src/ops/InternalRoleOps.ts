import fs from 'fs';
import { frodo, type InternalRoleExportInterface } from '@rockcarver/frodo-lib';
import {
  createProgressIndicator,
  createTable,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { causeOf } from '../utils/ErrorCause';
import { importItemsOfFile } from '../utils/ImportItems';
import { OperationRun, printSkippedBuiltInRoles } from '../utils/OperationRun';

const {
  getTypedFilename,
  saveToFile,
  saveJsonToFile,
  getFilePath,
  getWorkingDirectory,
} = frodo.utils;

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

/** True if the two texts are the same apart from the case of their letters. */
function sameIgnoringCase(a: string | undefined, b: string): boolean {
  return a !== undefined && a.toLowerCase() === b.toLowerCase();
}

/**
 * Delete internal roles: the one with the given id or name, or all of the
 * regular ones. One function does the plan, the dry run and the delete (the dry
 * run is the same code with nothing sent), so what a preview shows is what a
 * delete does.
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
 * @returns {Promise<boolean>} false, after printing why, if the id or name is empty, names an internal system role, is not found or is the name of more than one role, the roles cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete and no role was named
 */
export async function deleteRoles(
  selector: RoleDeleteSelector,
  dryRun: boolean = false,
  allowFailures: boolean = false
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
    selected = roles;
  } else {
    const typedValue = typed as string;
    // a system role is named by its id or its name: refuse both, whichever
    // option was used (a role of an id of its own that is named like one is
    // reached by its id only)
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
      printMessage(`Internal role '${typedValue}' not found.`, 'error');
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
    printMessage('No internal roles found to delete.', 'warn');
    return true;
  }
  const run = new OperationRun({ unit: 'internal role', allowFailures });
  for (const role of selected) {
    const label = roleLabel(role);
    if (dryRun) {
      printMessage(`Dry run: Deleting internal role: ${label}`);
      continue;
    }
    try {
      // the id the role was listed with, never the text that was typed
      await frodo.role.deleteInternalRole(role._id as string);
      printMessage(`Deleting internal role: ${label}`);
      run.recordSuccess();
    } catch (error) {
      // the error of the library names the id: the line names the role
      printError(error, `Error deleting internal role ${label}`);
      run.recordFailure(label, causeOf(error));
    }
  }
  return run.finish();
}
