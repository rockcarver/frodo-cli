import {
  frodo,
  type FileSetEntry,
  type FileSetReader,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import {
  pullToFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../ops/FileSetRuns';
import {
  leftAloneWords,
  narrowedObjectPull,
  nothingSeen,
  readerOfObjectFolders,
  whyReferenceLeavesFolder,
  type JsonObject,
  type ObjectFolderSeen,
} from '../ops/ObjectFolderNarrowing';
import { objectFilePath, objectFolderPath } from '../utils/ConfigTreePath';
import { OperationRun, type RunSettings } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import {
  debugMessage,
  printError,
  printMessage,
} from '../utils/terminal/Console';

const { getFilePath } = frodo.utils;

/**
 * The managed objects: pull and push.
 *
 * Both are the library's file-set functions (`pullManagedObjectsConfig`, `pushManagedObjectsConfig`), run through `pullToFolder`
 * and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two commands
 * and the steps of `pull all`, `pull all-static` and `push all-static` call. A type has a folder of its own,
 * `managed-objects/<name>/`, with its JSON, the files of its scripts and, with `--custom-relationships`, the schema of its custom
 * relationships. The library has no way to name one type, so the CLI narrows what the library gives (a pull keeps the folder of
 * the named type) and what the library may read (a push lists the folder of the named type only), which goes when the library takes
 * the name itself (`src/ops/ObjectFolderNarrowing.ts`). The name of a type is the `name` that its JSON holds, never the name of its
 * folder.
 */

/** The folder of the managed objects in the file set of the library. */
const MANAGED_FOLDER = 'managed-objects';

/** The folder of the schema of the custom relationships of one type: `managed-objects/<folder>/schema`. */
const SCHEMA_FOLDER = new RegExp(`^${MANAGED_FOLDER}/([^/]+)/schema$`);

/** What the library gives the CLI to say when it refuses an empty replacement: nothing was sent. */
const NOTHING_TO_PUSH =
  'The managed-objects folder holds no managed object: nothing was sent, because pushing it would write an empty list of managed objects to the tenant.';

/**
 * The run of a push. `--allow-failures` forgives a schema file that could not be written, as it did before the library did the
 * push, and nothing else: a type that could not be written, or that was not sent because another folder or file cannot be used,
 * ends the command with exit code 1 whatever the option says, as it did (a failure that the others depend on).
 *
 * Which outcomes are schema files is decided from the order of the outcomes of the library, never from the text of a name, which
 * a type can spell too (a type in a folder named `schema` has the outcome `managed-objects/schema/schema.json`): the library gives
 * one outcome for each folder of the types, in the order of the folders, and then one for each schema file, whose id is
 * `<type>/schema/<file>`. An outcome is a schema file only when both are so; any other is a failure that the others depend on.
 */
class ManagedObjectsPushRun extends OperationRun {
  private readonly schemaFiles = new Set<string>();

  /**
   * Remembers which outcomes of the library are the writes of schema files.
   * @param {PushOutcome[]} outcomes what the library gave
   * @param {number} folders how many folders of the types the library was given to read
   */
  noteSchemaFiles(outcomes: PushOutcome[], folders: number): void {
    for (const { id } of outcomes.slice(folders)) {
      if (id.includes('/schema/')) this.schemaFiles.add(printable(id));
    }
  }

  override recordFailure(
    name: string,
    error?: unknown,
    settings: RunSettings = {}
  ): void {
    super.recordFailure(name, error, {
      ...settings,
      dependent: settings.dependent || !this.schemaFiles.has(name),
    });
  }
}

/**
 * Which type a command line names: the type whose JSON has this `name`.
 * @param {string} name the name that was given
 * @returns {(type: JsonObject) => boolean} the test for the JSON of a type
 */
const isNamed =
  (name: string) =>
  (type: JsonObject): boolean =>
    Object.hasOwn(type, 'name') && type.name === name;

/**
 * Export IDM managed objects in fr-config-manager format.
 * Every managed object is one operation of the run: an object whose files cannot be written, or whose custom relationship schema
 * cannot be read, is a finding of the library, printed and named in one summary, and the others are still written. A failure to
 * read the configuration, or a named object that does not exist, ends the command whatever `--allow-failures` says.
 * With a name, the library reads every type (and, with the custom relationships, the schema of every type's relationships), and
 * only the folder of the named type is written.
 * @param {string} name The managed object name to export
 * @param {boolean} pullCustomRelationships True to pull custom relationship schema
 * @param {boolean} allowFailures True to report objects that could not be exported but still succeed. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerExportManagedObjects(
  name?: string,
  pullCustomRelationships = false,
  allowFailures: boolean = false
): Promise<boolean> {
  let named = true;
  const succeeded = await pullToFolder(
    async () => {
      const pulled = await frodo.idm.managed.schema.pullManagedObjectsConfig(
        pullCustomRelationships
      );
      if (!name) {
        // the words of this command when the tenant holds no type: the library gives an empty file set and says nothing
        if (pulled.fileSet.files.length + pulled.findings.length === 0) {
          printMessage('No managed objects found to export.', 'info');
        }
        return pulled;
      }
      const narrowed = narrowedObjectPull(pulled, MANAGED_FOLDER, {
        matches: isNamed(name),
        findingId: name,
      });
      named = narrowed.fileSet.files.length + narrowed.findings.length > 0;
      return narrowed;
    },
    'managed objects',
    { unit: 'managed object', allowFailures, objectFolder: MANAGED_FOLDER }
  );
  if (!named) {
    printMessage(`Managed object ${printable(name ?? '')} not found.`, 'error');
    return false;
  }
  return succeeded;
}

/**
 * The reader of a push with one addition for a person who looks for a file that a push ignores: it says at debug level which
 * entries of the `schema` folder of a type are not files named `<name of the folder>.schema.<property>.json`. The library reads
 * only those, and leaves any other file or folder there alone without a word.
 * @param {FileSetReader} reader the reader that the library is given
 * @returns {FileSetReader} the reader for the library
 */
function sayingWhatSchemaFoldersIgnore(reader: FileSetReader): FileSetReader {
  return {
    readFile: (setPath) => reader.readFile(setPath),
    listDirectory: async (setPath) => {
      const entries = await reader.listDirectory(setPath);
      const folder = SCHEMA_FOLDER.exec(setPath)?.[1];
      if (entries !== undefined && folder !== undefined) {
        const prefix = `${folder}.schema.`;
        const ignored = entries
          .filter(
            (entry) =>
              entry.isDirectory ||
              !entry.name.startsWith(prefix) ||
              !entry.name.endsWith('.json') ||
              entry.name.length < prefix.length + '.json'.length
          )
          .map((entry) => printable(entry.name))
          .sort();
        if (ignored.length > 0) {
          debugMessage(
            `Ignored in ${printable(folder)}/schema, which are not files named ${printable(prefix)}<property>.json: ${ignored.join(', ')}`
          );
        }
      }
      return entries;
    },
  };
}

/**
 * The reader of a push with one addition for the library: it is told how many folders of the types it lists, so that the run
 * can tell the outcomes of the folders from those of the schema files (see {@link ManagedObjectsPushRun}).
 * @param {FileSetReader} reader the reader that the library is given
 * @param {(folders: number) => void} listed called with the number of folders that the listing of the types holds
 * @returns {FileSetReader} the reader for the library
 */
function countingFolders(
  reader: FileSetReader,
  listed: (folders: number) => void
): FileSetReader {
  return {
    readFile: (setPath) => reader.readFile(setPath),
    listDirectory: async (setPath) => {
      const entries = await reader.listDirectory(setPath);
      if (setPath === MANAGED_FOLDER && entries !== undefined) {
        listed(entries.filter((entry) => entry.isDirectory).length);
      }
      return entries;
    },
  };
}

/**
 * The reader of a push that names one type: a folder that holds no file of its name is not listed, and `left` tells which. The
 * library lists every folder of the types and fails one without its file, which would end the push of one type with exit code 1
 * for a folder that has nothing to do with it (the whole push still fails it, as it always did). A file that cannot be read is
 * not "not there": that folder stays in the listing, and the library fails it.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string[]} left where the paths of the files that are not there are told
 * @returns {FileSetReader} the reader for the narrowing of the push
 */
function leavingFoldersWithoutTheirFile(
  reader: FileSetReader,
  left: string[]
): FileSetReader {
  return {
    readFile: (setPath) => reader.readFile(setPath),
    listDirectory: async (setPath) => {
      const entries = await reader.listDirectory(setPath);
      if (setPath !== MANAGED_FOLDER || entries === undefined) return entries;
      const kept: FileSetEntry[] = [];
      for (const entry of entries) {
        if (entry.isDirectory) {
          const file = `${MANAGED_FOLDER}/${entry.name}/${entry.name}.json`;
          const text = await reader.readFile(file).catch(() => '');
          if (text === undefined) {
            left.push(file);
            continue;
          }
        }
        kept.push(entry);
      }
      return kept;
    },
  };
}

/**
 * The reader that the library is given for a push: the reader of the working directory, narrowed to the type that was named (a
 * folder that holds no file of its name is left alone then), with the refusal of a script file that leaves the folder of its type
 * and of two folders that hold one name.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string | undefined} objectName the name of the type that was asked for, or undefined for the whole folder
 * @param {ObjectFolderSeen} seen where the narrowing tells what it met
 * @param {string[]} withoutFile where the paths of the files that are not there are told
 * @returns {FileSetReader} the reader for the library
 */
function readerOfPush(
  reader: FileSetReader,
  objectName: string | undefined,
  seen: ObjectFolderSeen,
  withoutFile: string[]
): FileSetReader {
  return sayingWhatSchemaFoldersIgnore(
    readerOfObjectFolders(
      objectName ? leavingFoldersWithoutTheirFile(reader, withoutFile) : reader,
      MANAGED_FOLDER,
      objectName
        ? (type) => {
            const found = isNamed(objectName)(type);
            return { keep: found, found };
          }
        : undefined,
      seen,
      pushSurroundings(),
      {
        named: objectName !== undefined,
        idProperty: 'name',
        // a script file that leaves the folder of the type is no file of the type and no file of the server: refused, as it always was
        refusal: (type, folderName) =>
          whyReferenceLeavesFolder(
            type,
            `${MANAGED_FOLDER}/${folderName}`,
            false
          ),
      }
    )
  );
}

/**
 * The push of the library, and what the run needs to tell a schema file from a type in its outcomes.
 * @param {FileSetReader} reader the reader for the library
 * @param {boolean} replaceAll true to replace the whole configuration (a push of the whole folder), false to merge one type
 * @param {ManagedObjectsPushRun} run the run of the push
 * @returns {Promise<PushOutcome[]>} what the library gave
 */
async function pushedFolder(
  reader: FileSetReader,
  replaceAll: boolean,
  run: ManagedObjectsPushRun
): Promise<PushOutcome[]> {
  let folders = 0;
  const outcomes = await frodo.idm.managed.schema.pushManagedObjectsConfig(
    countingFolders(reader, (listed) => {
      folders = listed;
    }),
    replaceAll
  );
  run.noteSchemaFiles(outcomes, folders);
  return outcomes;
}

/**
 * Import IDM managed objects from fr-config-manager format, and the custom relationship schemas in the `schema` folder of each of
 * them (the files that a pull with custom relationships writes).
 * Without a name the folder REPLACES the configuration of the tenant: a type that the folder lacks is deleted, as this command has
 * always done, and the library refuses the whole replacement, with nothing sent, when one folder cannot be used. With a name only
 * that type is written, merged into the configuration, and the other types are left alone. Every type and every schema file is one
 * operation of the run: a failure is printed and named in one summary. A missing folder, an empty one, or a named type that is not
 * in the folder ends the command whatever `--allow-failures` says.
 * @param {string} objectName Optional managed object name. If not specified, imports all the managed objects.
 * @param {boolean} allowFailures True to report objects that could not be written but still succeed. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerImportManagedObjects(
  objectName?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new ManagedObjectsPushRun({
    unit: 'managed object',
    allowFailures,
  });
  const seen = nothingSeen();
  const withoutFile: string[] = [];
  let folderIs: 'missing' | 'empty' | undefined;
  let notFoundWords = '';
  if (objectName) {
    try {
      const file = objectFilePath(
        objectFolderPath(getFilePath(MANAGED_FOLDER), objectName),
        objectName
      );
      notFoundWords = `Managed object '${printable(objectName)}' not found: '${printable(file)}' does not exist.`;
    } catch (error) {
      printError(error, 'Error importing managed objects');
      return false;
    }
  }
  const succeeded = await pushIntoFolder(
    async (reader) => {
      const listing = await reader.listDirectory(MANAGED_FOLDER);
      // what the library would refuse with its words, said with the words of this command, before anything is asked of the tenant
      if (listing === undefined) folderIs = 'missing';
      else if (listing.length === 0 && !objectName) folderIs = 'empty';
      if (folderIs) return [];
      return pushedFolder(
        readerOfPush(reader, objectName, seen, withoutFile),
        !objectName,
        run
      );
    },
    'managed objects',
    run
  );
  if (succeeded === undefined) return false;
  if (folderIs === 'empty') {
    printMessage(NOTHING_TO_PUSH, 'error');
    return false;
  }
  if (folderIs === 'missing' && !objectName) {
    printMessage(
      `No managed objects to import: the folder '${printable(getFilePath(MANAGED_FOLDER))}' does not exist.`,
      'error'
    );
    return false;
  }
  for (const left of seen.leftOut) {
    printMessage(leftAloneWords(printable(left), 'managed object'), 'warn');
  }
  for (const file of seen.found ? withoutFile : []) {
    printMessage(
      `The file ${printable(file)} is not there, so its folder was left alone: a push of one managed object does not read the folders of the others.`,
      'warn'
    );
  }
  // a folder that could not be read may have been the named one: its failure says so
  if (objectName && (folderIs || (!seen.found && !run.hasFailures))) {
    printMessage(notFoundWords, 'error');
    return false;
  }
  return run.finish();
}
