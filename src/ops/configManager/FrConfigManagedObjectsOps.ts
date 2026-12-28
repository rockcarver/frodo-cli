import {
  frodo,
  type FileSetEntry,
  type FileSetReader,
} from '@rockcarver/frodo-lib';
import { causeOf, isNotFoundError } from '../../utils/advice/ErrorCause';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import { objectFilePath, objectFolderPath } from '../../utils/ConfigTreePath';
import { OperationRun, type RunSettings } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import {
  debugMessage,
  printError,
  printMessage,
} from '../../utils/terminal/Console';
import { pullToFolder, pushIntoFolder, pushSurroundings } from '../FileSetRuns';
import { findingsOfId, keepingAll, readSelection } from '../ListSelection';
import {
  leftAloneWords,
  nothingSeen,
  readerOfObjectFolders,
  whyReferenceLeavesFolder,
  type JsonObject,
  type ObjectFolderSeen,
} from '../ObjectFolderNarrowing';
import { nothingSeenOfSelection } from '../SelectedObjects';
import {
  guardOfReplacement,
  namesInFolder,
  replacementThatSendsNothing,
  type FileNames,
  type ReplacementGuard,
  type TenantNames,
} from './ReplacementGuard';

const { getFilePath, getWorkingDirectory } = frodo.utils;

/**
 * The managed objects: pull and push.
 *
 * Both are the library's file-set functions (`pullManagedObjectsConfig`, `pushManagedObjectsConfig`), run through `pullToFolder`
 * and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two commands
 * and the steps of `pull all`, `pull all-static` and `push all-static` call. A type has a folder of its own,
 * `managed-objects/<name>/`, with its JSON, the files of its scripts and, with `--custom-relationships`, the schema of its custom
 * relationships. The library takes the type that is named (`select`), so the CLI only reads its answer
 * (`src/ops/ListSelection.ts`); it refuses the two folders of one name that a push names, which the library would not do for a
 * folder that it cannot read. The name of a type is the `name` that its JSON holds, never the name of its folder.
 *
 * A push of the whole folder replaces the configuration `managed`, and so deletes the types that the folder lacks: it asks
 * first (`src/ops/configManager/ReplacementGuard.ts`).
 */

/** The folder of the managed objects in the file set of the library. */
const MANAGED_FOLDER = 'managed-objects';

/** The folder of the schema of the custom relationships of one type: `managed-objects/<folder>/schema`. */
const SCHEMA_FOLDER = new RegExp(`^${MANAGED_FOLDER}/([^/]+)/schema$`);

/** What stands between the type and the file name in the id of the outcome of a schema file. */
const SCHEMA_PART = '/schema/';

/** The reason of the outcome of a folder without its JSON, which a push of one type leaves alone. */
const HOLDS_NO_JSON =
  'the folder holds no JSON of its name, so it is left alone';

/** What the library gives the CLI to say when it refuses an empty replacement: nothing was sent. */
const NOTHING_TO_PUSH =
  'The managed-objects folder holds no managed object: nothing was sent, because pushing it would write an empty list of managed objects to the tenant.';

/**
 * The run of a push. `--allow-failures` forgives a schema file that could not be written, as it did before the library did the
 * push, and nothing else: a type that could not be written, or that was not sent because another folder or file cannot be used,
 * ends the command with exit code 1 whatever the option says, as it did (a failure that the others depend on).
 *
 * The id of the outcome of a schema file is `<type>/schema/<file>`. An outcome is one only when what follows `/schema/` is the
 * name of a schema file that the reader listed for the library: the text of a name alone does not tell, because the outcome of a
 * type can spell `/schema/` too (a `name` that is a placeholder whose own name holds it, or the path of the JSON of a folder
 * that is named `schema`).
 */
class ManagedObjectsPushRun extends OperationRun {
  private readonly schemaFiles = new Set<string>();

  /**
   * Remembers a schema file that the library reads.
   * @param {string} name the name of the file
   */
  noteSchemaFile(name: string): void {
    this.schemaFiles.add(printable(name));
  }

  /**
   * Whether an outcome is the one of a schema file.
   * @param {string} id the id of the outcome, as it is printed
   * @returns {boolean} true if what follows `/schema/` is the name of a schema file that the reader listed
   */
  isOfSchemaFile(id: string): boolean {
    const at = id.lastIndexOf(SCHEMA_PART);
    return at !== -1 && this.schemaFiles.has(id.slice(at + SCHEMA_PART.length));
  }

  override recordFailure(
    name: string,
    error?: unknown,
    settings: RunSettings = {}
  ): void {
    super.recordFailure(name, error, {
      ...settings,
      dependent: settings.dependent || !this.isOfSchemaFile(name),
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
        pullCustomRelationships,
        name ? { name } : undefined
      );
      if (!name) {
        // the words of this command when the tenant holds no type: the library gives an empty file set and says nothing
        if (pulled.fileSet.files.length + pulled.findings.length === 0) {
          printMessage('No managed objects found to export.', 'info');
        }
        return pulled;
      }
      const mine = findingsOfId(pulled, name);
      named = mine.fileSet.files.length + mine.findings.length > 0;
      return mine;
    },
    'managed objects',
    {
      unit: 'managed object',
      allowFailures: allowFailures && !name,
      objectFolder: MANAGED_FOLDER,
    }
  );
  if (!named) {
    printMessage(`Managed object ${printable(name ?? '')} not found.`, 'error');
    return false;
  }
  return succeeded;
}

/**
 * The managed object types that the configuration `managed` of the tenant holds, by name. A configuration that holds no list
 * of objects holds none that a replacement could delete, and so does a configuration that the tenant does not have.
 * @returns {Promise<TenantNames>} the names, and how many entries have no name that is a text (the replacement deletes those too)
 * @throws {Error} if the configuration cannot be read
 */
async function tenantTypes(): Promise<TenantNames> {
  let managed: JsonObject;
  try {
    managed = await frodo.idm.config.readConfigEntity('managed');
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    return { names: [], unnamed: 0 };
  }
  const types = Array.isArray(managed.objects) ? managed.objects : [];
  const names = types
    .map((type) => (type as JsonObject | null)?.name)
    .filter((name): name is string => typeof name === 'string' && name !== '');
  return { names, unnamed: types.length - names.length };
}

/** Where the types that replace the configuration `managed` come from, in the words of the question and of the plan. */
export type ManagedSource = {
  /** As the question names it: `folder managed-objects`. */
  source: string;
  /** Where an added type is, in the plan: `in the folder`. */
  inSource: string;
};

/** The source of the push of the folder of the types. */
const THE_FOLDER: ManagedSource = {
  source: `folder ${MANAGED_FOLDER}`,
  inSource: 'in the folder',
};

/**
 * The guard of a replacement of the configuration `managed`, which deletes the managed object types of the tenant that the
 * replacement lacks (see `guardOfReplacement`).
 * @param {ReplacementGuard} guard what the command line said
 * @param {() => Promise<FileNames>} held the names of the types that the replacement holds; called only when they are needed
 * @param {ManagedSource} from where they come from. Default: the folder `managed-objects`
 * @returns {Promise<'go' | 'preview' | 'refused'>} see `guardOfReplacement`
 */
export function guardOfManagedReplacement(
  guard: ReplacementGuard,
  held: () => Promise<FileNames>,
  from: ManagedSource = THE_FOLDER
): Promise<'go' | 'preview' | 'refused'> {
  return guardOfReplacement(
    {
      noun: 'managed object type',
      unnamedNoun: 'type',
      source: from.source,
      inSource: from.inSource,
      heading: `The managed configuration of the tenant would be replaced with the managed object types of the ${from.source}:`,
      readTenant: tenantTypes,
      readFailed: 'Error reading the managed objects of the tenant',
    },
    guard,
    held
  );
}

/**
 * The guard of a command that pushes the managed objects as one step of a larger run (the `managed-objects` step of
 * `push all-static`), asked before the first step of the run writes, so that a refusal leaves the tenant as it was. It asks
 * the question of {@link configManagerImportManagedObjects} when that step would delete a type of the tenant, and never
 * otherwise: with `--yes` it asks nothing and reads nothing; a folder that cannot be listed and a folder that holds no
 * folder of a type are the step's own business (it fails by itself and sends nothing). The step is then run without a guard.
 * @param {Pick<ReplacementGuard, 'yes'>} guard what the command line said (`yes`): a dry run of the command never comes here
 * @returns {Promise<boolean>} true if the run may go on, false when nothing is to be sent (the reason is printed)
 */
export async function guardPushOfAllManagedObjects(
  guard: Pick<ReplacementGuard, 'yes'>
): Promise<boolean> {
  if (guard.yes) return true;
  let held: FileNames;
  try {
    held = await namesInFolder(
      fsFileSetReader(getWorkingDirectory()),
      MANAGED_FOLDER
    );
  } catch {
    // the step lists the same folder and fails with its own words, and the other steps run (fail late)
    return true;
  }
  if (held.names.length === 0) return true;
  return (
    (await guardOfManagedReplacement(guard, async () => held)) !== 'refused'
  );
}

/**
 * What `push all-static --dry-run` shows for the `managed-objects` step: the dry run of the push of all the managed objects,
 * as `push managed-objects --dry-run` makes it.
 * @returns {Promise<boolean>} true when the plan was shown and the folder can be used, false otherwise (the reason is printed)
 */
export function previewPushOfAllManagedObjects(): Promise<boolean> {
  return configManagerImportManagedObjects(undefined, false, { dryRun: true });
}

/**
 * The reader of a push with two additions, for the `schema` folder of a type: it says at debug level which entries there are not
 * files named `<name of the folder>.schema.<property>.json` (the library reads only those, and leaves any other file or folder
 * there alone without a word, so a person who looks for a file that a push ignores is told), and it tells the caller the names
 * of the files that are.
 * @param {FileSetReader} reader the reader that the library is given
 * @param {(name: string) => void} isRead called with the name of each schema file of a folder that is listed
 * @returns {FileSetReader} the reader for the library
 */
function sayingWhatSchemaFoldersIgnore(
  reader: FileSetReader,
  isRead: (name: string) => void
): FileSetReader {
  return {
    readFile: (setPath) => reader.readFile(setPath),
    listDirectory: async (setPath) => {
      const entries = await reader.listDirectory(setPath);
      const folder = SCHEMA_FOLDER.exec(setPath)?.[1];
      if (entries !== undefined && folder !== undefined) {
        const prefix = `${folder}.schema.`;
        const isSchemaFile = (entry: FileSetEntry) =>
          !entry.isDirectory &&
          entry.name.startsWith(prefix) &&
          entry.name.endsWith('.json') &&
          entry.name.length >= prefix.length + '.json'.length;
        for (const entry of entries.filter(isSchemaFile)) isRead(entry.name);
        const ignored = entries
          .filter((entry) => !isSchemaFile(entry))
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
 * The reader that the library is given for a push: the reader of the working directory, which refuses a script file that leaves
 * the folder of its type and two folders that hold one name (of the named type only, when one is named: the library refuses the
 * script of the named type itself).
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string | undefined} objectName the name of the type that was asked for, or undefined for the whole folder
 * @param {ObjectFolderSeen} seen where the reader tells what it met (with the folders of the named type and of the others)
 * @param {ManagedObjectsPushRun} run the run of the push, which is told the schema files
 * @returns {FileSetReader} the reader for the library
 */
function readerOfPush(
  reader: FileSetReader,
  objectName: string | undefined,
  seen: ObjectFolderSeen,
  run: ManagedObjectsPushRun
): FileSetReader {
  return sayingWhatSchemaFoldersIgnore(
    readerOfObjectFolders(
      reader,
      MANAGED_FOLDER,
      objectName ? keepingAll(isNamed(objectName)) : undefined,
      seen,
      pushSurroundings(),
      {
        idProperty: 'name',
        ...(objectName
          ? { refusesSharedId: isNamed(objectName) }
          : {
              // a script file that leaves the folder of the type is no file of the type and no file of the server: refused, as it always was
              refusal: (type, folderName) =>
                whyReferenceLeavesFolder(
                  type,
                  `${MANAGED_FOLDER}/${folderName}`,
                  false
                ),
            }),
      }
    ),
    (name) => run.noteSchemaFile(name)
  );
}

/**
 * Import IDM managed objects from fr-config-manager format, and the custom relationship schemas in the `schema` folder of each of
 * them (the files that a pull with custom relationships writes).
 * Without a name the folder REPLACES the configuration of the tenant: a type that the folder lacks is deleted, and the library
 * refuses the whole replacement, with nothing sent, when one folder cannot be used. With `guard` the command says first what it
 * would replace, add and delete, and asks on a terminal when it would delete (see `guardOfReplacement`); without `guard` (the
 * step of `push all-static`, whose run asks before its first step writes: see {@link guardPushOfAllManagedObjects}) nothing is
 * asked. With `guard.dryRun` it shows the plan, checks the folder as the push does and sends nothing. With a name only
 * that type is written, merged into the configuration, and the other types are left alone. Every type and every schema file is one
 * operation of the run: a failure is printed and named in one summary. A missing folder, an empty one, or a named type that is not
 * in the folder ends the command whatever `--allow-failures` says.
 * @param {string} objectName Optional managed object name. If not specified, imports all the managed objects.
 * @param {boolean} allowFailures True to report objects that could not be written but still succeed. Default: false
 * @param {ReplacementGuard} guard optional: the guard of the replacement of the configuration `managed` (`-y`, `-d`). Default: none
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerImportManagedObjects(
  objectName?: string,
  allowFailures: boolean = false,
  guard?: ReplacementGuard
): Promise<boolean> {
  const replaceAll = !objectName;
  if (guard?.dryRun && !replaceAll) {
    printMessage(
      '--dry-run only shows what a push of all the managed objects would replace and delete, because it replaces the managed configuration. This push writes the one type that was named with -i and deletes none, so there is nothing to preview. Leave --dry-run out to push.',
      'error'
    );
    return false;
  }
  const dryRun = guard?.dryRun === true;
  const run = new ManagedObjectsPushRun({
    unit: 'managed object',
    // the one type that is named is not forgiven, nor a schema of it; a folder that a dry run finds that it cannot use is
    // one that keeps the push from being sent, which is not forgiven either
    allowFailures: allowFailures && !objectName && !dryRun,
  });
  let refused = false;
  const selection = nothingSeenOfSelection();
  const seen = { ...nothingSeen(), ...selection };
  const leftOut: string[] = [];
  const withoutFile: string[] = [];
  let missing = false;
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
      // a push of all the types replaces the configuration: ask before it deletes a type
      if (guard && replaceAll && (!guard.yes || guard.dryRun)) {
        const held = await namesInFolder(reader, MANAGED_FOLDER);
        // no folder of a type: the library refuses the empty list by itself and sends nothing, so there is nothing to ask about
        if (
          held.names.length + held.unusable.length > 0 &&
          (await guardOfManagedReplacement(guard, async () => held)) ===
            'refused'
        ) {
          refused = true;
          return [];
        }
      }
      const files = readerOfPush(reader, objectName, seen, run);
      if (!objectName) {
        const replace = (read: FileSetReader) =>
          frodo.idm.managed.schema.pushManagedObjectsConfig(read, true);
        if (!dryRun) return replace(files);
        const checked = await replacementThatSendsNothing(
          files,
          MANAGED_FOLDER,
          replace
        );
        // what a folder or a file says of itself, not that it was not sent because of another
        const own = checked.filter(
          (outcome) =>
            outcome.error &&
            !/^(Nothing was sent|Not attempted)/.test(causeOf(outcome.error))
        );
        // a folder that cannot be used is told as a push tells it, with the outcomes of the others; files of the schema alone
        // are told alone, because what the others would say is about the folder that the check added
        return own.some((outcome) => !run.isOfSchemaFile(printable(outcome.id)))
          ? checked
          : own;
      }
      const selected = readSelection(
        await frodo.idm.managed.schema.pushManagedObjectsConfig(files, false, {
          name: objectName,
        }),
        selection
      );
      leftOut.push(...selected.leftOut);
      missing = selected.missing;
      // a folder that holds no JSON of its name is another one's: the command says so in its own words, below
      return selected.outcomes.filter((outcome) => {
        const empty = outcome.skipped === HOLDS_NO_JSON;
        if (empty) withoutFile.push(outcome.id);
        return !empty;
      });
    },
    'managed objects',
    run
  );
  const finished = (ok: boolean) => {
    if (dryRun) {
      printMessage(
        '\nDry run: nothing was replaced and nothing was pushed. The ESV placeholders that the files name are not checked against the ESVs of the tenant: the push does that.',
        'info'
      );
    }
    return ok;
  };
  if (refused) return false;
  if (succeeded === undefined) return finished(false);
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
  for (const left of leftOut) {
    printMessage(leftAloneWords(printable(left), 'managed object'), 'warn');
  }
  for (const file of missing ? [] : withoutFile) {
    printMessage(
      `The file ${printable(file)} is not there, so its folder was left alone: a push of one managed object does not read the folders of the others.`,
      'warn'
    );
  }
  // a folder that could not be read may have been the named one: its failure says so
  if (objectName && (folderIs || (missing && !run.hasFailures))) {
    printMessage(notFoundWords, 'error');
    return false;
  }
  return finished(run.finish());
}
