import {
  frodo,
  type FileSetEntry,
  type FileSetReader,
  type PullResult,
  type VirtualFile,
} from '@rockcarver/frodo-lib';
import { pullToFolder, pushFromFolder } from '../ops/FileSetRuns';
import { nameInFolder } from '../utils/ConfigTreePath';
import { printError, printMessage } from '../utils/Console';

/**
 * The internal roles of the IDM configuration: pull and push.
 *
 * The pull and the push of the internal roles are the library's file-set functions (`pullInternalRolesConfig`,
 * `pushInternalRolesConfig`), run through `pullToFolder` and `pushFromFolder` of `src/ops/FileSetRuns.ts`, as the other
 * types are (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below stay as thin functions of this file, with the
 * names and the arguments that the two commands and the steps of `pull all` call, because the library has no way to name
 * one role (`-i`, `-n`): the CLI narrows what the library gives, as `FrConfigLocalesOps.ts` does for the locales. A pull
 * keeps the file and the findings of the named role, and a push hands the library a reader that lists the files that hold
 * the named role only. The narrowing goes when the library takes the id or the name itself.
 */

/** The folder of the internal roles in the file set of the library. */
const ROLES_FOLDER = 'internal-roles';

/** Which role a command names: its id (`-i`) or its name (`-n`), none for all of them. */
type Named = { id?: string; name?: string };

/**
 * What a file of a role holds of its id and its name, which is what says whose file it is: the name of a file is the name
 * of the role (shortened for a long one) and is never read back as the id.
 * @param {string} content the text of the file
 * @returns {{ _id?: unknown; name?: unknown } | undefined} the members, or undefined when the text is not a JSON object
 */
function membersOf(
  content: string
): { _id?: unknown; name?: unknown } | undefined {
  try {
    const parsed = JSON.parse(content);
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a file of a pull is the file of the named role.
 * @param {VirtualFile} file one file of the set that the library gave
 * @param {Named} named the role that was named
 * @returns {boolean} true if the file holds the id or the name that was named
 */
function isNamed(file: VirtualFile, named: Named): boolean {
  const members = membersOf(file.content);
  return named.id !== undefined
    ? members?._id === named.id
    : members?.name === named.name;
}

/**
 * What a pull gave, cut down to the one role that was named: its file, and the findings about it (the finding of its id, and
 * the collision of a role that has the same name, which the library says by the id that keeps the name). The folder is kept
 * for a file that is left, so that the file is written where the set puts it.
 * @param {PullResult} pulled what the library gave for every role
 * @param {Named} named the role that was named
 * @returns {PullResult} the file and the findings of that role, none if the tenant has no such role with privileges
 */
function narrowedPull(pulled: PullResult, named: Named): PullResult {
  const files = pulled.fileSet.files.filter((file) => isNamed(file, named));
  const ids = new Set(
    files.map((file) => membersOf(file.content)?._id).filter(Boolean)
  );
  return {
    fileSet: {
      files,
      ownedFolders: files.length > 0 ? pulled.fileSet.ownedFolders : [],
    },
    findings: pulled.findings.filter(
      (finding) =>
        (named.id !== undefined && finding.id === named.id) ||
        (named.id === undefined &&
          (ids.has(finding.id) ||
            (finding.kind === 'collision' &&
              finding.firstId !== undefined &&
              ids.has(finding.firstId))))
    ),
  };
}

/** What a pull that names a role found, besides what the library gave. */
type Found = {
  /** A role of that id or name does not exist (the tenant answered no such role). */
  missing: boolean;
};

/**
 * What a pull that names a role gave, when the library gave nothing about that role: the roles are read once more, to say
 * why. A role that the tenant has but that has no privileges is not written and is no failure; a role with privileges that the
 * library did not write is one that it refused, so its findings are given; a role that the tenant does not have is a failure.
 * @param {PullResult} pulled what the library gave for every role
 * @param {Named} named the role that was named
 * @param {Found} found where this tells whether the role exists
 * @returns {Promise<PullResult>} nothing to write, and the findings about the role if the library refused it
 */
async function whyNothing(
  pulled: PullResult,
  named: Named,
  found: Found
): Promise<PullResult> {
  const roles = (await frodo.role.readInternalRoles()).filter((role) =>
    named.id !== undefined ? role._id === named.id : role.name === named.name
  );
  const empty = { files: [], ownedFolders: [] };
  if (roles.length === 0) {
    found.missing = true;
    return { fileSet: empty, findings: [] };
  }
  const ids = new Set(roles.map((role) => role._id));
  const findings = pulled.findings.filter(
    (finding) =>
      ids.has(finding.id) ||
      (finding.kind === 'collision' &&
        finding.firstId !== undefined &&
        ids.has(finding.firstId))
  );
  if (findings.length === 0) {
    printMessage(
      `Internal role ${named.id ?? named.name} has no privileges and is not exported.`,
      'info'
    );
  }
  return { fileSet: empty, findings };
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
  const named: Named | undefined =
    id !== undefined ? { id } : name ? { name } : undefined;
  const found: Found = { missing: false };
  const succeeded = await pullToFolder(
    async () => {
      const pulled = await frodo.role.pullInternalRolesConfig();
      if (!named) {
        if (pulled.fileSet.files.length === 0 && pulled.findings.length === 0) {
          printMessage(
            'No internal roles with privileges found to export.',
            'info'
          );
        }
        return pulled;
      }
      const narrowed = narrowedPull(pulled, named);
      if (narrowed.fileSet.files.length + narrowed.findings.length > 0) {
        return narrowed;
      }
      return whyNothing(pulled, named, found);
    },
    'internal roles',
    { unit: 'internal role', allowFailures }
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
  /** A file that holds the id or the name that was named was listed. */
  found: boolean;
  /** The push threw (the folder cannot be listed, say): its error is the whole answer, and nothing is "not found". */
  threw: boolean;
};

/**
 * The reader that a push of the internal roles is given. It is the reader of the folder, and it tells `seen` what it met of the
 * folder `internal-roles`. When a role is named, the listing of that folder holds the files that hold its id or its name and
 * the files that cannot be read or parsed (the library fails those, so that a broken file next to the named one still fails the
 * run), and nothing else: a file that holds another id or name is not listed, so the library never reads it. Entries that are
 * not `.json` files go through, because the library leaves them alone.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {Named | undefined} named the role that was named, or undefined for all
 * @param {Seen} seen where the reader tells what it met
 * @returns {FileSetReader} the reader for the library
 */
function readerOfRoles(
  reader: FileSetReader,
  named: Named | undefined,
  seen: Seen
): FileSetReader {
  return {
    readFile: (filePath) => reader.readFile(filePath),
    listDirectory: async (folder) => {
      const entries = await reader.listDirectory(folder);
      if (folder !== ROLES_FOLDER) return entries;
      if (entries === undefined) {
        seen.folderMissing = true;
        return entries;
      }
      const isJson = (entry: FileSetEntry): boolean =>
        !entry.isDirectory && entry.name.endsWith('.json');
      seen.jsonFiles = entries.filter(isJson).length;
      if (!named) return entries;
      const kept: FileSetEntry[] = [];
      for (const entry of entries) {
        if (!isJson(entry)) {
          kept.push(entry);
          continue;
        }
        let members: { _id?: unknown; name?: unknown } | undefined;
        try {
          const text = await reader.readFile(`${folder}/${entry.name}`);
          members = text === undefined ? undefined : membersOf(text);
        } catch {
          // a file that cannot be read is the library's to fail
          kept.push(entry);
          continue;
        }
        if (members === undefined) {
          // a file that is not JSON is the library's to fail
          kept.push(entry);
        } else if (
          named.id !== undefined
            ? members._id === named.id
            : members.name === named.name
        ) {
          seen.found = true;
          kept.push(entry);
        }
      }
      return kept;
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
 * @param {string} id The id (`_id`) of the internal role to import instead of a name. An empty id selects nothing, so it is not found (the command refuses an empty value before it connects); an id that no file holds ends the command.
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
  const named: Named | undefined =
    id !== undefined
      ? { id }
      : internalRoleName
        ? { name: internalRoleName }
        : undefined;
  const seen: Seen = {
    folderMissing: false,
    jsonFiles: 0,
    found: false,
    threw: false,
  };
  const succeeded = await pushFromFolder(
    async (reader) => {
      try {
        return await frodo.role.pushInternalRolesConfig(
          readerOfRoles(reader, named, seen)
        );
      } catch (error) {
        seen.threw = true;
        throw error;
      }
    },
    'internal roles',
    { unit: 'internal role', allowFailures }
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
  if (named && !seen.found) {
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
