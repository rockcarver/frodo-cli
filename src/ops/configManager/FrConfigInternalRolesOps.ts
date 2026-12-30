import {
  frodo,
  type FileSetReader,
  type ObjectSelector,
  type PullResult,
} from '@rockcarver/frodo-lib';
import { nameInFolder } from '../../utils/ConfigTreePath';
import { printError, printMessage } from '../../utils/terminal/Console';
import { pullToFolder, pushFromFolder } from '../FileSetRuns';
import { isNotInList, withoutMissing } from '../ListSelection';

/**
 * The internal roles of the IDM configuration: pull and push.
 *
 * The pull and the push of the internal roles are the library's file-set functions (`pullInternalRolesConfig`,
 * `pushInternalRolesConfig`), run through `pullToFolder` and `pushFromFolder` of `src/ops/FileSetRuns.ts`, as the other
 * types are (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two
 * commands and the steps of `pull all` call. The library takes the role that `-i` or `-n` names, so the CLI only reads its
 * answer (`src/ops/ListSelection.ts`).
 */

/** The folder of the internal roles in the file set of the library. */
const ROLES_FOLDER = 'internal-roles';

/** The message of the finding of a selected role that the library writes no file for, because it grants nothing. */
const GRANTS_NOTHING = 'it grants no privilege, so no file is written for it';

/** What a pull that names a role found, besides what the library gave. */
type Found = {
  /** A role of that id or name does not exist (the tenant answered no such role). */
  missing: boolean;
};

/**
 * What a pull that names a role gave, as the command reports it. A role that the tenant does not have is a failure; a role
 * that the tenant has but that has no privileges is not written and is no failure; the findings of a role that was named by
 * its id are the ones of that id. When nothing is written, the roles are read once more: the command line always did, to say
 * why, and the library says it now, so the read is only there to keep the requests the same.
 * @param {PullResult} pulled what the library gave for the selection
 * @param {string | undefined} id the id of the role that was named, or undefined when it was named by its name
 * @param {string} name the name of the role that was named, when it was named by its name
 * @param {Found} found where this tells whether the role exists
 * @returns {Promise<PullResult>} the file of the role and the findings about it
 */
async function reportedRole(
  pulled: PullResult,
  id: string | undefined,
  name: string | undefined,
  found: Found
): Promise<PullResult> {
  let grantsNothing = false;
  const findings = pulled.findings.filter((finding) => {
    if (isNotInList(finding)) {
      found.missing = true;
      return false;
    }
    if (finding.message === GRANTS_NOTHING) {
      grantsNothing = true;
      return false;
    }
    return id === undefined || finding.id === id;
  });
  if (grantsNothing) {
    printMessage(
      `Internal role ${id ?? name} has no privileges and is not exported.`,
      'info'
    );
  }
  if (
    pulled.fileSet.files.length === 0 &&
    (id === undefined || findings.length === 0)
  ) {
    await frodo.role.readInternalRoles();
  }
  return { fileSet: pulled.fileSet, findings };
}

/**
 * Export internal roles in fr-config-manager format: one file for each role that has privileges, `internal-roles/<name>.json`.
 * Every role is one operation of a run: a role that the library refuses or whose file cannot be written is printed and named in
 * one summary, and the others are still written. A failure to read the roles, and a named role that does not exist, end the
 * command whatever `--allow-failures` says.
 * @param {string} name The internal role name to export
 * @param {boolean} allowFailures true to report roles that could not be exported but still succeed. Default: false
 * @param {string} id The id (`_id`) of the internal role to export. The id is looked for in the list that an export of all internal roles reads. An empty id selects nothing (the command refuses an empty value before it connects); an id that no role has fails the command.
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerExportInternalRoles(
  name?: string,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  const named: ObjectSelector | undefined =
    id !== undefined ? { id } : name ? { name } : undefined;
  // the library refuses an empty id without a request: no role has it
  const found: Found = { missing: id === '' };
  const succeeded = await pullToFolder(
    async () => {
      const pulled = await frodo.role.pullInternalRolesConfig(named);
      if (named) return reportedRole(pulled, id, name, found);
      if (pulled.fileSet.files.length === 0 && pulled.findings.length === 0) {
        printMessage(
          'No internal roles with privileges found to export.',
          'info'
        );
      }
      return pulled;
    },
    'internal roles',
    { unit: 'internal role', allowFailures: allowFailures && !named }
  );
  if (found.missing) {
    printMessage(
      id !== undefined
        ? `Internal role with id '${id}' not found.`
        : `Internal role '${name}' not found.`,
      'error'
    );
    return false;
  }
  return succeeded;
}

/** What the reader of a push saw of the folder `internal-roles`, for the message after the push. */
type Seen = {
  /** The push asked for the folder and there is none. */
  folderMissing: boolean;
  /** How many `.json` files the folder lists. */
  jsonFiles: number;
  /** The push threw (the folder cannot be listed, say): its error is the whole answer, and nothing is "not found". */
  threw: boolean;
};

/**
 * The reader that a push of the internal roles is given: the reader of the folder, which tells `seen` what it met of the
 * folder `internal-roles`.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {Seen} seen where the reader tells what it met
 * @returns {FileSetReader} the reader for the library
 */
function readerOfRoles(reader: FileSetReader, seen: Seen): FileSetReader {
  return {
    readFile: (filePath) => reader.readFile(filePath),
    listDirectory: async (folder) => {
      const entries = await reader.listDirectory(folder);
      if (folder !== ROLES_FOLDER) return entries;
      if (entries === undefined) {
        seen.folderMissing = true;
        return entries;
      }
      seen.jsonFiles = entries.filter(
        (entry) => !entry.isDirectory && entry.name.endsWith('.json')
      ).length;
      return entries;
    },
  };
}

/**
 * Import internal roles from fr-config-manager format: the `.json` files of the folder `internal-roles`, one request for each
 * role, in the order of the ids.
 * Every file is one operation of a run: a file that cannot be read, a role that the library refuses (an id that is not one name,
 * or that an earlier file has) and a role that the tenant refuses are printed and named in one summary, and the roles of the other
 * files are still imported. A missing folder, a folder without role files and a named role that no file holds end the command
 * whatever `--allow-failures` says.
 * @param {string} internalRoleName The internal role name to import
 * @param {boolean} allowFailures true to report roles that could not be imported but still succeed. Default: false
 * @param {string} id The id (`_id`) of the internal role to import instead of a name. An empty id selects nothing and fails the command (the command refuses an empty value before it connects); an id that no file holds ends the command.
 * @returns {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerImportInternalRoles(
  internalRoleName?: string,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  try {
    // `.` and `..` name no internal role: the words of a pull
    if (internalRoleName) nameInFolder(internalRoleName);
  } catch (error) {
    printError(error, 'Error importing internal roles');
    return false;
  }
  const named: ObjectSelector | undefined =
    id !== undefined
      ? { id }
      : internalRoleName
        ? { name: internalRoleName }
        : undefined;
  const seen: Seen = { folderMissing: false, jsonFiles: 0, threw: false };
  let missing = false;
  const succeeded = await pushFromFolder(
    async (reader) => {
      try {
        const result = withoutMissing(
          await frodo.role.pushInternalRolesConfig(
            readerOfRoles(reader, seen),
            named
          )
        );
        missing = result.missing;
        return result.outcomes;
      } catch (error) {
        seen.threw = true;
        throw error;
      }
    },
    'internal roles',
    { unit: 'internal role', allowFailures: allowFailures && !named }
  );
  const rolesDir = `${frodo.utils.getWorkingDirectory()}/${ROLES_FOLDER}`;
  if (seen.folderMissing) {
    printMessage(
      `No internal roles folder found: ${rolesDir} does not exist.`,
      'error'
    );
    return false;
  }
  if (seen.threw) return succeeded;
  if (seen.jsonFiles === 0) {
    printMessage(`No internal role files found in ${rolesDir}.`, 'error');
    return false;
  }
  if (missing) {
    printMessage(
      id !== undefined
        ? `Internal role with id '${id}' not found in ${rolesDir}.`
        : `Internal role ${internalRoleName} not found in ${rolesDir}.`,
      'error'
    );
    return false;
  }
  return succeeded;
}
