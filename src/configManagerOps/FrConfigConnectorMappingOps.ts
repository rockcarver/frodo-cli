import fs from 'fs';
import path from 'path';
import {
  frodo,
  FrodoError,
  type FileSetReader,
  type MappingReference,
  type MappingSkeleton,
  type PullResult,
} from '@rockcarver/frodo-lib';
import {
  ownedObjectMessage,
  OwnedObjects,
  skipsOwnedObjects,
} from '../ops/ApplicationOwnedObjects';
import {
  pullToFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../ops/FileSetRuns';
import { withoutEmptyFolders } from '../ops/FlatFileNarrowing';
import {
  leftAloneWords,
  narrowedObjectPull,
  nothingSeen,
  readerOfObjectFolders,
  scannedEntry,
  type JsonObject,
} from '../ops/ObjectFolderNarrowing';
import { confirmBulkDelete } from '../utils/BulkDeleteGuard';
import { extractFrConfigDataToFile } from '../utils/Config';
import {
  nameInFolder,
  nameInStem,
  objectFilePath,
  pulledFilePath,
  PulledPaths,
  referencedFilePath,
} from '../utils/ConfigTreePath';
import { printError, printMessage } from '../utils/Console';
import { causeOf } from '../utils/ErrorCause';
import { fsFileSetReader } from '../utils/FsFileSetReader';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import { reasonOf, unreadableSources } from '../utils/ReferenceDelete';
import type { ApplicationLayoutDecision } from '../utils/TreeLayout';

const { getFilePath, saveJsonToFile, readJsonFile, getWorkingDirectory } =
  frodo.utils;

/** The folder of the connector mappings in the file set of the library. */
const MAPPINGS_FOLDER = 'sync/mappings';

/**
 * The keys of the values of a mapping that are written to a file of their own: the script values.
 * @param {any} mapping the mapping
 * @returns {string[]} the keys
 */
function scriptKeysOf(mapping: any): string[] {
  return Object.entries(mapping)
    .filter(([, value]: [string, any]) => isScript(value))
    .map(([key]) => key);
}

/**
 * Whether a value of a mapping is a script that a pull writes to a file of its own.
 * @param {any} value the value
 * @returns {boolean} true for a script with a source
 */
function isScript(value: any): boolean {
  return (
    value &&
    typeof value === 'object' &&
    value.type === 'text/javascript' &&
    !!value.source
  );
}

/**
 * The longest ending that a file of one mapping has after the name of the mapping: `.json` for the file of the mapping, and
 * `.<key>.js` for each script of it.
 * @param {any} mapping the mapping, as the tenant has it
 * @returns {string} the longest ending
 */
function longestEnding(mapping: any): string {
  return [
    '.json',
    ...scriptKeysOf(mapping).map((k) => `.${nameInFolder(k)}.js`),
  ].reduce((longest, ending) =>
    Buffer.byteLength(ending) > Buffer.byteLength(longest) ? ending : longest
  );
}

/**
 * The name of the folder of a mapping, which is the name of every file in it: the name of the mapping, made once with the
 * longest ending of its files, so that the folder, the file of the mapping and its scripts have one name. The commands that pull
 * a mapping, and the applications that own one, all take the folder from here.
 * @param {any} mapping the mapping, as the tenant has it (with its `name` and its scripts)
 * @returns {string} the name of the folder
 * @throws {Error} if the name leaves no name, or a script has a key that leaves no name
 */
export function mappingFolderName(mapping: any): string {
  return nameInFolder(mapping.name, longestEnding(mapping));
}

/**
 * Write one mapping in fr-config-manager format: the script sources of the mapping
 * become files next to it (`<name>.<key>.js`, referenced by `file`) and the rest is
 * `<name>.json`, all in one directory. Shared by `pull connector-mappings` and by the
 * commands that pull a mapping because an application owns it. The mapping object is
 * changed: its script sources are replaced by the file references.
 * @param {any} mapping the mapping, with its `name`
 * @param {string} mappingPath the directory (relative to the working directory) that holds the files of this mapping
 * @param {PulledPaths} pulledPaths Optional. The files of this pull, to refuse a file that another one replaces on a file system that ignores case
 * @throws {Error} if the name of the mapping, or the name of a property that has a script, is not a name that a file can have
 * @throws {FrodoError} if a file cannot be written
 */
export function exportMappingToDirectory(
  mapping: any,
  mappingPath: string,
  pulledPaths?: PulledPaths
): void {
  // the tenant names the mapping and its properties: each is one name here, never a path
  const ending = longestEnding(mapping);
  const mappingName = nameInFolder(mapping.name, ending);
  const fileName = `${mappingPath}/${mappingName}.json`;
  const own = (owner: string) => {
    if (pulledPaths) pulledPaths.owner = owner;
  };
  const scripts: { key: string; value: any; filename: string; text: string }[] =
    [];
  Object.entries(mapping).forEach(([key, value]: [string, any]) => {
    if (isScript(value)) {
      scripts.push({
        key,
        value,
        // the reference starts with this name, so a leading drive letter is written as `%3A`
        filename: `${nameInStem(mapping.name, ending)}.${nameInFolder(key)}.js`,
        text: Array.isArray(value.source)
          ? value.source.join('\n')
          : value.source,
      });
    }
  });
  // every file is checked before the first one is written
  for (const { key, filename } of scripts) {
    own(`${mapping.name}.${key}`);
    pulledFilePath(`${mappingPath}/${filename}`, pulledPaths);
  }
  own(mapping.name);
  pulledFilePath(fileName, pulledPaths);

  for (const { key, value, filename, text } of scripts) {
    value.file = filename; // Replace source code with file reference
    own(`${mapping.name}.${key}`);
    extractFrConfigDataToFile(text, filename, mappingPath, pulledPaths);
    delete value.source;
  }

  own(mapping.name);
  saveJsonToFile(
    mapping,
    getFilePath(pulledFilePath(fileName, pulledPaths), true),
    false,
    true
  );
}

/**
 * The connector mappings: pull, push and delete.
 *
 * The pull and the push of the connector mappings are the library's file-set functions (`pullConnectorMappingsConfig`,
 * `pushConnectorMappingsConfig`), run through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the steps of
 * the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below stay as thin functions of this file, with the names
 * and the arguments that the two commands and the steps of `pull all`, `pull all-static` and `push all-static` call, for three
 * reasons: the file holds the delete and the functions that `pull apps` and `push apps` share, which are not file-set
 * functions and stay; the library has no way to name one mapping, so the CLI narrows what the library gives (a pull keeps the
 * folder of the named mapping) and what the library may read (a push lists the folder of the named mapping only), which goes
 * when the library takes the name itself (`src/ops/ObjectFolderNarrowing.ts`); and a tree that keeps what an application owns
 * in the folder of the application leaves the mappings that an application owns to `pull apps` and `push apps`, which only
 * the CLI knows.
 *
 * The two options of the library are set from what the command was given, because the command has none for them: the pull
 * reads the `sync` configuration only (`legacyOnly`), which is where the command always read the mappings and what a push
 * gives back unchanged, and a push of all the mappings of a tree that does not use the application layout replaces the `sync`
 * configuration (`replaceAll`), as the command always did; one that names a mapping, or runs in such a tree, writes each
 * mapping into the stored configuration and deletes none, as the command always did.
 */

/**
 * What a pull gave, without the mappings that an application owns: each is named and left out, with its folder and the
 * findings about it.
 * @param {PullResult} pulled what the library gave
 * @param {OwnedObjects} owned who owns what
 * @returns {{ pulled: PullResult; skipped: number }} the set without them, and how many were left out
 */
function withoutOwnedMappings(
  pulled: PullResult,
  owned: OwnedObjects
): { pulled: PullResult; skipped: number } {
  const ownedFolders = new Set<string>();
  const ownedNames = new Set<string>();
  for (const file of pulled.fileSet.files) {
    const match = file.path.match(/^sync\/mappings\/([^/]+)\/([^/]+)\.json$/);
    if (!match || match[1] !== match[2]) continue;
    let mappingName: unknown;
    try {
      mappingName = (JSON.parse(file.content) as JsonObject).name;
    } catch {
      continue;
    }
    if (typeof mappingName !== 'string') continue;
    const owners = owned.ownersInAnyRealm('mapping', mappingName);
    if (owners.length === 0) continue;
    printMessage(
      ownedObjectMessage('mapping', mappingName, owners, true),
      'info'
    );
    ownedFolders.add(match[1]);
    ownedNames.add(mappingName);
  }
  if (ownedFolders.size === 0) return { pulled, skipped: 0 };
  return {
    pulled: {
      fileSet: {
        files: pulled.fileSet.files.filter(
          (file) => !ownedFolders.has(file.path.split('/')[2])
        ),
        ownedFolders: pulled.fileSet.ownedFolders,
      },
      findings: pulled.findings.filter(
        (finding) => !ownedNames.has(finding.id ?? '')
      ),
    },
    skipped: ownedFolders.size,
  };
}

/**
 * Export all mappings to separate folders in fr-config-manager format: `sync/mappings/<name>/<name>.json`, with the script
 * of a mapping in a file of its own beside it.
 * Every mapping is one operation of an {@link OperationRun}: a mapping whose files cannot be
 * written is printed and named in one summary, and the others are still written. A failure to read
 * the sync configuration, or a named mapping that does not exist, ends the command whatever
 * `--allow-failures` says.
 * In a tree that uses the application layout (decision record 0042) a mapping that an
 * application owns is not exported here: `pull apps` writes it into the folder of the
 * application. It is named and skipped, which is not a failure. Mappings belong to the tenant,
 * not to a realm, so the applications of every realm are asked; if they cannot be read the
 * command fails.
 * @param {string} name connector mapping name
 * @param {boolean} allowFailures true to report mappings that could not be exported but still succeed. Default: false
 * @param {ApplicationLayoutDecision} layout The layout of the tree, when `pull all` has decided it before its first step; default: read from the marker of the tree
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerExportMappings(
  name?: string,
  allowFailures: boolean = false,
  layout?: ApplicationLayoutDecision
): Promise<boolean> {
  let owned: OwnedObjects | undefined;
  try {
    owned = skipsOwnedObjects(layout) ? new OwnedObjects() : undefined;
    if (owned) await owned.loadAllRealms();
  } catch (error) {
    printError(error, `Error exporting mappings to files`);
    return false;
  }
  let named = true;
  let skipped = 0;
  let written = 0;
  const succeeded = await pullToFolder(
    async () => {
      // the mappings of the `sync` configuration only, as they are stored (one request)
      let pulled = await frodo.idm.mapping.pullConnectorMappingsConfig(true);
      if (name) {
        pulled = narrowedObjectPull(pulled, MAPPINGS_FOLDER, {
          matches: (mapping) => mapping.name === name,
          findingId: name,
        });
        named = pulled.fileSet.files.length + pulled.findings.length > 0;
      }
      if (owned) {
        const without = withoutOwnedMappings(pulled, owned);
        pulled = without.pulled;
        skipped = without.skipped;
      }
      pulled = withoutEmptyFolders(pulled);
      written = pulled.fileSet.files.length;
      return pulled;
    },
    'connector mappings',
    { unit: 'mapping', allowFailures, objectFolder: MAPPINGS_FOLDER }
  );
  if (!named) {
    printMessage(`Mapping ${name} not found.`, 'error');
    return false;
  }
  if (succeeded && !name && written === 0 && skipped === 0) {
    printMessage('No connector mappings found to export.', 'info');
  }
  return succeeded;
}

/**
 * Helper that recursively reads in extracted files and stores them back in the connector
 * @param {Record<string, any>} obj The connector configuration
 * @param {string} connectorMappingDirectory The directory where the connector resides
 */
function getExtractedFiles(obj: any, connectorMappingDirectory: string): void {
  if (!obj || typeof obj !== 'object') return;
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    if (value?.type === 'text/javascript' && value.file) {
      const scriptPath = referencedFilePath(
        connectorMappingDirectory,
        value.file
      );
      if (fs.existsSync(scriptPath)) {
        value.source = fs.readFileSync(scriptPath, { encoding: 'utf-8' });
        delete value.file;
      }
    } else if (typeof value === 'object') {
      getExtractedFiles(value, connectorMappingDirectory);
    }
  }
}

/**
 * Helper that returns the import data for a connector mapping given the file where it is saved
 * @param {string} file The file where the connector mapping is saved
 * @returns {object} The connector mapping data from the file, including data from any extracted files
 */
function getConnectorMappingImportData(file: string): object {
  const importData = readJsonFile(file);
  getExtractedFiles(importData, path.dirname(file));
  return importData;
}

/**
 * Why a mapping cannot be pushed although the library would accept it: a file reference that leaves the folder of the mapping.
 * The library keeps a reference with a path as it is (a file of the IDM server, `script/x.js`) and never reads a file outside
 * the folder, but a path that goes up (`..`), is absolute, holds a backslash or starts with a drive letter is no file of the
 * folder and no file of the server either, so the push refuses the mapping, as it always did. A reference that stays inside
 * the folder is not refused. The walk covers every script (`type` `text/javascript` with a `file`) below the mapping, at any
 * depth, and, when a push of all the mappings asks for it (`ownFile`), the `file` of the mapping itself, as the push of all the
 * mappings always read it.
 * @param {JsonObject} mapping the mapping, as its file holds it
 * @param {string} folderName the name of the folder of the mapping
 * @param {boolean} ownFile whether the `file` of the mapping itself is a reference that the push refuses when it leaves the folder
 * @returns {string | undefined} the words of the refusal, or undefined when every reference stays inside the folder
 */
function whyReferenceLeavesFolder(
  mapping: JsonObject,
  folderName: string,
  ownFile: boolean
): string | undefined {
  const folder = `${MAPPINGS_FOLDER}/${folderName}`;
  // the objects that hold a reference: the mapping itself, and every script below it
  const holders: JsonObject[] = [];
  if (ownFile && mapping.file) holders.push(mapping);
  const left: unknown[] = Object.values(mapping);
  while (left.length > 0) {
    const value = left.pop();
    if (Array.isArray(value)) {
      left.push(...value);
    } else if (typeof value === 'object' && value !== null) {
      const node = value as JsonObject;
      if (node.type === 'text/javascript' && node.file) {
        holders.push(node);
      } else {
        left.push(...Object.values(node));
      }
    }
  }
  for (const holder of holders) {
    try {
      referencedFilePath(folder, holder.file as string);
    } catch (error) {
      return (error as Error).message;
    }
  }
  return undefined;
}

/**
 * The mappings that the folder `sync/mappings` holds, as the library will read them: the `name` of the JSON of each folder, with
 * its placeholders filled in, and the JSON files that give no name (that cannot be read, that are not a JSON object, or hold no
 * `name` that is a text), which make the library refuse the replacement of the `sync` configuration as a whole.
 * @returns {Promise<{ names: string[]; unusable: string[] }>} the names, in the order of the folders, and the paths of the files that give none
 */
async function mappingsInFolder(): Promise<{
  names: string[];
  unusable: string[];
}> {
  const reader = fsFileSetReader(getWorkingDirectory());
  const names: string[] = [];
  const unusable: string[] = [];
  for (const entry of (await reader.listDirectory(MAPPINGS_FOLDER)) ?? []) {
    if (!entry.isDirectory) continue;
    const scanned = await scannedEntry(
      reader,
      entry,
      `${MAPPINGS_FOLDER}/${entry.name}/${entry.name}.json`,
      frodo.state
    );
    const name = scanned.object?.name;
    if (typeof name === 'string' && name !== '') names.push(name);
    else unusable.push(scanned.path);
  }
  return { names, unusable };
}

/** What the guard of the replacement of the `sync` configuration needs from the command line. */
export type ReplacementGuard = {
  /** `-y, --yes`: replace without asking. */
  yes?: boolean;
  /** `-d, --dry-run`: say what would be replaced and deleted, and send nothing. */
  dryRun?: boolean;
};

/**
 * Whether a failure of the library comes from an answer that holds no list of mappings (it could not take the list apart): the
 * library says so with an error of the language underneath, where a failed request has an HTTP error.
 * @param {unknown} error the error that the library threw
 * @returns {boolean} true if a `TypeError` is in the causes
 */
function holdsTypeError(error: unknown): boolean {
  const queue: unknown[] = [error];
  const visited = new Set<unknown>();
  while (queue.length > 0) {
    const current = queue.shift() as
      { name?: unknown; originalErrors?: unknown } | undefined;
    if (!current || typeof current !== 'object' || visited.has(current)) {
      continue;
    }
    visited.add(current);
    if (current.name === 'TypeError') return true;
    if (Array.isArray(current.originalErrors)) {
      queue.push(...current.originalErrors);
    }
  }
  return false;
}

/**
 * The mappings that the `sync` configuration of the tenant holds, by name. A configuration that holds no list of mappings (no
 * `mappings` member, or one that is no list) holds none that a replacement could delete: the push is then the first set of
 * mappings that it holds. A configuration that the tenant does not have is the library's to answer (it holds none).
 * @returns {Promise<{ names: string[]; unnamed: number }>} the names, and how many mappings have no name that is a text (the replacement deletes those too)
 * @throws {Error} if the configuration cannot be read
 */
async function tenantMappings(): Promise<{
  names: string[];
  unnamed: number;
}> {
  let mappings: MappingSkeleton[];
  try {
    mappings = await frodo.idm.mapping.readSyncMappings();
  } catch (error) {
    // an answer that holds no list of mappings: the library cannot take it apart, and the configuration says so itself
    if (
      !holdsTypeError(error) ||
      Array.isArray((await frodo.idm.config.readConfigEntity('sync')).mappings)
    ) {
      throw error;
    }
    mappings = [];
  }
  const names = mappings
    .map((mapping) => mapping.name)
    .filter((name): name is string => typeof name === 'string' && name !== '');
  return { names, unnamed: mappings.length - names.length };
}

/**
 * The words for the mappings that the replacement would delete: their names, and how many have no name.
 * @param {string[]} names the names of the mappings that the tenant holds and the folder lacks
 * @param {number} unnamed how many mappings of the tenant have no name that is a text
 * @returns {string} the words, `none` when there is none
 */
function deletedWords(names: string[], unnamed: number): string {
  const shown = names.map(printable).join(', ');
  const without = `${unnamed} mapping${unnamed === 1 ? '' : 's'} without a name`;
  if (unnamed === 0) return shown === '' ? 'none' : shown;
  return shown === '' ? without : `${shown} and ${without}`;
}

/**
 * The guard of a push of all the mappings, which replaces the `sync` configuration of the tenant and so deletes the mappings
 * that the folder lacks
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * a command that can delete more than the one object it names asks first). It reads the mappings of the tenant (`GET
 * config/sync`) and the names that the folder holds, and:
 * - with `--dry-run` says what would be replaced, added and deleted and asks the caller to check the folder as the push does,
 *   without sending anything (`preview`);
 * - with `--yes` asks nothing and reads nothing (the push is as it always was);
 * - when the folder lacks no mapping that the tenant holds, or a file of the folder gives no name (the push fails by itself and
 *   sends nothing), asks nothing; the tenant holds nothing that could be deleted when its `sync` configuration holds no list of
 *   mappings;
 * - otherwise asks, on a terminal, and refuses without one.
 * @param {ReplacementGuard} guard what the command line said
 * @param {{ names: string[]; unusable: string[] }} folderHeld optional: the mappings that the folder holds, when the caller has read them already. Default: read them here
 * @returns {Promise<'go' | 'preview' | 'refused'>} `go` when the push may be made, `preview` when a dry run has said what it would replace and the folder is to be checked, `refused` when nothing was sent and the command fails (the reason is printed)
 */
async function guardOfReplacement(
  guard: ReplacementGuard,
  folderHeld?: { names: string[]; unusable: string[] }
): Promise<'go' | 'preview' | 'refused'> {
  if (guard.yes && !guard.dryRun) return 'go';
  let held: { names: string[]; unnamed: number };
  try {
    held = await tenantMappings();
  } catch (error) {
    printError(error, 'Error reading the mappings of the tenant');
    return 'refused';
  }
  const { names: tenant, unnamed } = held;
  const { names: folder, unusable } = folderHeld ?? (await mappingsInFolder());
  const deleted = tenant.filter((name) => !folder.includes(name));
  const replaced = [...new Set(folder)].filter((name) => tenant.includes(name));
  const added = [...new Set(folder)].filter((name) => !tenant.includes(name));
  const shown = (names: string[]) =>
    names.length > 0 ? names.map(printable).join(', ') : 'none';
  const showPlan = async () => {
    printMessage(
      `The sync configuration of the tenant would be replaced with the mappings of the folder ${MAPPINGS_FOLDER}:\n` +
        `  replaced (in both): ${shown(replaced)}\n` +
        `  added (only in the folder): ${shown(added)}\n` +
        `  deleted (only on the tenant): ${deletedWords(deleted, unnamed)}` +
        (unusable.length > 0
          ? `\n  cannot be used (the push would fail and send nothing): ${unusable.map(printable).join(', ')}`
          : ''),
      'info'
    );
    return true;
  };
  if (guard.dryRun) {
    await showPlan();
    return 'preview';
  }
  // a file that gives no name fails the replacement by itself, and nothing is sent: no question is worth asking
  if (deleted.length + unnamed === 0 || unusable.length > 0) return 'go';
  if (
    !(await confirmBulkDelete({
      what: `${deleted.length + unnamed} connector mapping${deleted.length + unnamed === 1 ? '' : 's'} that the tenant holds and the folder ${MAPPINGS_FOLDER} lacks (${deletedWords(deleted, unnamed)})`,
      showPlan,
    }))
  ) {
    printMessage('Nothing was sent.', 'info');
    return 'refused';
  }
  return 'go';
}

/**
 * The mappings that applications own in the working tree, when the tree uses the application layout.
 * @returns {OwnedObjects | undefined} the owned objects of every realm of the tree, undefined when the tree does not use the layout
 * @throws {Error} if the application folders of a realm cannot be read
 */
function ownedObjectsOfTree(): OwnedObjects | undefined {
  const owned = skipsOwnedObjects() ? new OwnedObjects() : undefined;
  owned?.loadAllRealmsOfTree(getWorkingDirectory());
  return owned;
}

/**
 * The guard of a command that pushes the mappings as one step of a larger run (the `connector-mappings` step of `push all-static`),
 * asked before the first step of the run writes, so that a refusal leaves the tenant as it was. It asks the question of
 * {@link configManagerImportMappings} when that step would replace the `sync` configuration of the tenant and delete a mapping
 * that the folder lacks, with the same read, the same plan and the same words, and never otherwise:
 * - with `--yes` it asks nothing and reads nothing;
 * - a tree that uses the application layout writes the mappings one at a time and deletes none: no question;
 * - a tree whose application folders cannot be read, a folder `sync/mappings` that cannot be listed, and a folder that holds no
 *   mapping folder at all are the step's own business (it fails by itself, with its own words, or refuses the empty list, and
 *   in each case sends nothing and deletes nothing): no question, and the other steps of the run go on as they always did.
 * The caller asks only when the step is to run: a tree without the folder `sync/mappings` skips the step, and nothing is asked
 * for it. The step itself then runs without a guard, as it always did. A dry run of the command does not come here: it never asks
 * and sends nothing for any step (see {@link previewPushOfAllMappings}).
 * @param {Pick<ReplacementGuard, 'yes'>} guard what the command line said (`yes`): a dry run of the command never comes here
 * @returns {Promise<boolean>} true if the run may go on, false when nothing is to be sent (the reason is printed)
 */
export async function guardPushOfAllMappings(
  guard: Pick<ReplacementGuard, 'yes'>
): Promise<boolean> {
  if (guard.yes) return true;
  try {
    // the application layout writes the mappings one at a time and deletes none
    if (ownedObjectsOfTree()) return true;
  } catch {
    // the step reads the same folders and fails with its own words; it sends nothing
    return true;
  }
  let held: { names: string[]; unusable: string[] };
  try {
    held = await mappingsInFolder();
  } catch {
    // the folder cannot be listed: the step fails by itself with its own words, and the other steps run (fail late)
    return true;
  }
  // a folder with no mapping folder in it: the step refuses the empty list and sends nothing
  if (held.names.length === 0) return true;
  return (await guardOfReplacement(guard, held)) !== 'refused';
}

/**
 * What `push all-static --dry-run` shows for the `connector-mappings` step: the dry run of the push of all the mappings, as
 * `push connector-mappings --dry-run` makes it (see {@link configManagerImportMappings}): which mappings the replacement of the
 * `sync` configuration would replace, add and delete, and the check of the folder as the push makes it, with the words and the
 * answer of a push. It sends nothing, asks nothing and never needs a terminal. A tree that uses the application layout has
 * nothing to show: its push writes the mappings one at a time and deletes none, so the step answers why, in one clause.
 * @returns {Promise<boolean | string>} true when the plan was shown and the folder can be used, false when the folder check failed (the reason is printed), the reason why there is nothing to show
 */
export async function previewPushOfAllMappings(): Promise<boolean | string> {
  try {
    if (ownedObjectsOfTree()) {
      return 'this tree keeps the mappings that applications own in their own folders, so a push adds them one at a time and deletes none';
    }
  } catch {
    // the dry run of the push reads the same folders and fails with the words of a push
  }
  try {
    return await configManagerImportMappings(undefined, { dryRun: true });
  } catch (error) {
    // the one thing that throws here is the listing of the folder `sync/mappings` (a file of that name, a folder that cannot be
    // read): the step fails, and the push says it in the same words, because the library wraps the error of the reader
    printError(
      new FrodoError(`Error listing the folder ${MAPPINGS_FOLDER}`, error),
      'Error importing connector mappings'
    );
    return false;
  }
}

/**
 * The name of a folder of the mappings that the folder `sync/mappings` does not hold, for the check of a dry run.
 * @param {FileSetReader} reader the reader that the push is given
 * @returns {Promise<string | undefined>} the name, or undefined when the folder holds no mapping folder at all (the push then fails by itself)
 */
async function refusedFolderName(
  reader: FileSetReader
): Promise<string | undefined> {
  const listing = (await reader.listDirectory(MAPPINGS_FOLDER)) ?? [];
  if (!listing.some((entry) => entry.isDirectory)) return undefined;
  const taken = new Set(listing.map((entry) => entry.name));
  let name = 'frodo-dry-run';
  for (let place = 1; taken.has(name); place++) name = `frodo-dry-run-${place}`;
  return name;
}

/**
 * The reader of the check of a dry run: the folders of the mappings that the push would read, and one more that the reader does not
 * hold (it lists no file, as a folder that is not there).
 * The library reads every folder first and replaces the `sync` configuration only when each of them can be used, and a folder
 * that holds no mapping cannot be used, so a file set that holds one makes it say, for each folder, why it cannot be used (or that
 * another cannot), and send nothing. The check is the push, as far as the library goes before it asks for the ESVs that the files name.
 * @param {FileSetReader} reader the reader that the push is given
 * @param {string} refused the name of the folder that is not there (see {@link refusedFolderName})
 * @returns {FileSetReader} the reader
 */
function readerThatRefusesOneFolder(
  reader: FileSetReader,
  refused: string
): FileSetReader {
  return {
    readFile: (filePath) => reader.readFile(filePath),
    listDirectory: async (listed) => {
      const listing = await reader.listDirectory(listed);
      if (listed !== MAPPINGS_FOLDER || listing === undefined) return listing;
      return [...listing, { name: refused, isDirectory: true }];
    },
  };
}

/**
 * Import all mappings in fr-config-manager format: the folders of `sync/mappings`, each with the script files that its JSON
 * refers to, through the library's file-set push (`pushConnectorMappingsConfig`, run through `pushIntoFolder`).
 * Pushing all the mappings of a tree that does not use the application layout replaces the `sync` configuration of the tenant
 * (`replaceAll`) and so deletes the mappings that the folder lacks: with `guard` it first says what it would replace, add and
 * delete, and asks on a terminal when it would delete (see {@link guardOfReplacement}); without `guard` (the step of `push
 * all-static`, whose run asks before its first step writes: see {@link guardPushOfAllMappings}) it is the push that it always was. A push that names a mapping, or of a tree that uses the
 * application layout, writes the mappings one at a time and deletes none.
 * In a tree that uses the application layout (decision record 0042) a mapping that an application
 * owns is not imported here: `push apps` imports it from the folder of the application. A
 * mapping that an application folder of any realm owns is named and skipped, which is not a
 * failure, and no file of the tree is changed. Mappings belong to the tenant, not to a realm, so the
 * application folders of every realm are asked; if one cannot be read the command fails and nothing
 * is imported. Such a tree does not hold the mappings that applications own, so pushing all mappings
 * adds them to the sync configuration of the tenant, one by one, instead of replacing it: replacing
 * it would delete the mappings of the applications.
 * A push that replaces the sync configuration refuses an empty list, which would delete every mapping, and a
 * folder that cannot be used (a mapping that has no `name`, two folders that hold one `name`, a script file that is not there, a
 * reference to a file that leaves the folder, a file that is not JSON) fails the whole replacement: nothing is sent.
 * @param {string} name optional connector name to import
 * @param {ReplacementGuard} guard optional: the guard of the replacement of the `sync` configuration (`-y`, `-d`). Default: none
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportMappings(
  name?: string,
  guard?: ReplacementGuard
): Promise<boolean> {
  let owned: OwnedObjects | undefined;
  try {
    // `.` and `..` name no mapping: the words of a pull
    if (name) nameInFolder(name);
    owned = ownedObjectsOfTree();
  } catch (error) {
    printError(error, `Error importing mappings from files`);
    return false;
  }
  const mappingDir = getFilePath(MAPPINGS_FOLDER);
  if (!fs.existsSync(mappingDir)) {
    printMessage(
      `No connector mappings to import: the folder '${mappingDir}' does not exist.`,
      'error'
    );
    return false;
  }
  // all the mappings of a tree that has no mappings of applications replace the stored configuration
  const replaceAll = !name && !owned;
  if (guard?.dryRun && !replaceAll) {
    printMessage(
      '--dry-run only shows what a push of all the mappings would replace and delete, because it replaces the sync configuration. This push writes the mappings one at a time (one mapping was named with -i, or the tree keeps the mappings that applications own in their own folders) and deletes none, so there is nothing to preview. Leave --dry-run out to push.',
      'error'
    );
    return false;
  }
  // a dry run says what would be replaced and then checks the folder as the push does, and sends nothing: whatever the guard says
  const dryRun = guard?.dryRun === true && replaceAll;
  if (guard && replaceAll) {
    let folderHeld: { names: string[]; unusable: string[] } | undefined;
    if (!guard.yes || guard.dryRun) {
      // Check the local tree before reading the tenant or asking for confirmation.
      try {
        folderHeld = await mappingsInFolder();
      } catch (error) {
        printError(
          new FrodoError(`Error listing the folder ${MAPPINGS_FOLDER}`, error),
          'Error importing connector mappings'
        );
        return false;
      }
    }
    if ((await guardOfReplacement(guard, folderHeld)) === 'refused')
      return false;
  }
  const run = new OperationRun({ unit: 'mapping', allowFailures: false });
  const seen = nothingSeen();
  const succeeded = await pushIntoFolder(
    async (reader) => {
      const narrowed = readerOfObjectFolders(
        reader,
        MAPPINGS_FOLDER,
        name || owned
          ? (mapping) => {
              const mappingName =
                typeof mapping.name === 'string' ? mapping.name : undefined;
              // the name that was given is found even when an application owns the mapping
              const named = !name || mapping.name === name;
              if (!named) return { keep: false, found: false };
              const owners =
                owned && mappingName !== undefined
                  ? owned.ownersInAnyRealm('mapping', mappingName)
                  : [];
              if (owners.length > 0) {
                printMessage(
                  ownedObjectMessage(
                    'mapping',
                    mappingName as string,
                    owners,
                    true,
                    'pushed'
                  ),
                  'info'
                );
                return { keep: false, found: true };
              }
              return { keep: true, found: true };
            }
          : undefined,
        seen,
        pushSurroundings(),
        {
          named: name !== undefined,
          idProperty: 'name',
          refusal: (mapping, folderName) =>
            whyReferenceLeavesFolder(mapping, folderName, !name),
        }
      );
      if (!dryRun) {
        return frodo.idm.mapping.pushConnectorMappingsConfig(
          narrowed,
          replaceAll
        );
      }
      // the push, with one folder more that holds no file (the library cannot use it): the library then checks every folder and sends nothing
      const refused = await refusedFolderName(narrowed);
      const outcomes = await frodo.idm.mapping.pushConnectorMappingsConfig(
        refused === undefined
          ? narrowed
          : readerThatRefusesOneFolder(narrowed, refused),
        true
      );
      const real = outcomes.filter(
        (outcome) =>
          refused === undefined ||
          !String(outcome.id).includes(`${MAPPINGS_FOLDER}/${refused}/`)
      );
      // every folder that has an error of its own is told as the push tells it; when none has, the folder can be used
      return real.some(
        (outcome) =>
          outcome.error &&
          !causeOf(outcome.error).startsWith('Nothing was sent')
      )
        ? real
        : [];
    },
    'connector mappings',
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
  if (succeeded === undefined) return finished(false);
  for (const left of seen.leftOut) {
    printMessage(leftAloneWords(printable(left), 'connector mapping'), 'warn');
  }
  // a folder that could not be read may have been the named one: its failure says so
  if (name && !seen.found && !run.hasFailures) {
    printMessage(
      `Connector mapping '${name}' not found: no folder of ${mappingDir} holds the name '${name}'.`,
      'error'
    );
    return false;
  }
  return finished(run.finish());
}

/**
 * Read one mapping from its directory, `<dir>/<name>.json` with the script
 * sources that it refers to put back in (the format `pull connector-mappings`
 * and `pull apps` write). Shared by the commands that push a mapping
 * because an application owns it.
 * @param {string} mappingPath the directory of the mapping (relative to the working directory)
 * @param {string} name the name of the mapping
 * @returns {any} the mapping, with the script sources inline
 * @throws {FrodoError} if a file cannot be read
 */
export function readMappingFromDirectory(
  mappingPath: string,
  name: string
): any {
  return getConnectorMappingImportData(
    getFilePath(objectFilePath(mappingPath, name))
  );
}

/** What a delete of mappings needs to know besides the name, the dry run and `--allow-failures`. */
export type DeleteMappingsOptions = {
  /** Delete a named mapping although other objects still name it; this command clears no reference to it. */
  force?: boolean;
  /** With `dryRun`: the dry run is the plan that is shown before a question, so its text says plan and not dry run. */
  plan?: boolean;
  /**
   * Where the mappings are: `'sync'` (the default) is the sync configuration only, and the name is
   * a mapping name; `'all'` is the sync configuration and the mapping configurations, and the name
   * is the full id of a mapping, `sync/<name>` or `mapping/<name>`.
   */
  stores?: 'sync' | 'all';
};

/** The most holders that the plan of a delete of all mappings lists for one mapping. */
const MOST_HOLDERS_LISTED = 20;

/** The prefix of the id that the library lists for a mapping of the sync configuration. */
const SYNC_PREFIX = 'sync/';

/** The prefix of the id that the library lists for a mapping that is a configuration of its own. */
const MAPPING_PREFIX = 'mapping/';

/** What a source of the lookup is called when it could not be read. */
const SOURCE_LABELS: Record<MappingReference['source'], string> = {
  mapping: 'mappings',
  schedule: 'schedules',
  application: 'applications',
};

/**
 * What one holder is, for a message: the type of holder, its name or id and the
 * field that holds the name of the mapping.
 * @param {MappingReference} reference the holder, as the library found it
 * @returns {string} the holder as one phrase
 */
function describeHolder(reference: MappingReference): string {
  switch (reference.source) {
    case 'mapping':
      // the id shows which store the holder is in: `sync/<name>` or `mapping/<name>`
      return `mapping '${printable(reference.id)}' (${reference.from})`;
    case 'application':
      return `application '${printable(reference.name ?? reference.id)}'${reference.realm ? ` of realm '${printable(reference.realm)}'` : ''} (${reference.from})`;
    case 'schedule':
      return `schedule '${printable(reference.id)}' (${reference.from})`;
    default:
      return `'${printable((reference as MappingReference).id)}' (${(reference as MappingReference).from})`;
  }
}

/** One line for a holder: what it is, and how much it depends on the mapping (the library's flag). */
function holderLine(reference: MappingReference): string {
  return `${describeHolder(reference)}, ${reference.dependency}`;
}

/** What still names the mapping, one line each, for a message. */
function namedByLines(references: MappingReference[]): string[] {
  return references.map((reference) => `  - ${holderLine(reference)}`);
}

/**
 * Asks the library what names a mapping. A lookup that cannot read every source
 * fails closed (it never answers from a part of the sources), and so does this.
 * @param {string} name the mapping, without the type prefix
 * @returns {Promise<{ references?: MappingReference[]; unreadable?: string[] }>} the references, or one line for each source that could not be read
 */
async function lookUpReferences(
  name: string
): Promise<{ references?: MappingReference[]; unreadable?: string[] }> {
  try {
    return { references: await frodo.idm.mapping.findMappingReferences(name) };
  } catch (error) {
    return { unreadable: unreadableSources(error) };
  }
}

/**
 * The lines of the plan of a delete of one mapping, before it is deleted.
 * @param {string} name the mapping
 * @param {MappingReference[]} references what still names it (only with `--force` is there any)
 * @param {boolean} lookupFailed true if not every source could be read
 * @param {boolean} asPlan true for the plan shown before a question, false for a dry run
 * @returns {string[]} the lines
 */
function namedPlanLines(
  name: string,
  references: MappingReference[],
  lookupFailed: boolean,
  asPlan: boolean
): string[] {
  const lines = [`${asPlan ? 'Plan' : 'Dry run'}: Deleting mapping: ${name}`];
  if (references.length > 0) {
    lines.push(
      '  This command clears no reference: these would name a mapping that does not exist afterwards:',
      ...references.map((reference) => `    - ${holderLine(reference)}`)
    );
  }
  if (lookupFailed) {
    // an empty list is not "nothing names it": the sources could not all be read
    lines.push(
      '  What else names the mapping is not known: not every source could be read.'
    );
  } else if (references.length === 0) {
    lines.push('  Nothing else names the mapping.');
  }
  return lines;
}

/** What a lookup for all the mappings found, and what it could not read. */
type BulkLookup = {
  /** The holders of each mapping, by name. */
  references: Record<string, MappingReference[]>;
  /** The sources that could not be read, by the name they are called in a message. */
  unreadable: string[];
  /** Why the lookup could not be made at all, if it could not. */
  failed?: string;
};

/**
 * Asks the library once what names all of these mappings: the same reads answer
 * every name. A source that cannot be read does not fail the lookup, it is named
 * in `unreadable`, and a plan that is shown is not refused for it.
 * @param {string[]} names the mappings
 * @returns {Promise<BulkLookup>} the holders and what could not be read
 */
async function lookUpAllReferences(names: string[]): Promise<BulkLookup> {
  try {
    const found = await frodo.idm.mapping.findMappingReferences(names);
    return {
      references: found.references,
      unreadable: found.unreadable.map((source) => SOURCE_LABELS[source]),
    };
  } catch (error) {
    return { references: {}, unreadable: [], failed: reasonOf(error) };
  }
}

/**
 * The lines of the plan of a delete of all mappings: which would be deleted and
 * what names them. Nothing is refused here: a delete of all goes ahead, and says
 * so. A holder that is a mapping of the sync configuration that the same run
 * deletes is left out, it does not exist afterwards.
 * @param {string[]} names the mappings that would be deleted
 * @param {number} nameless how many entries of the sync configuration have no name and would count as failed
 * @param {BulkLookup} lookup what names them
 * @param {boolean} asPlan true for the plan shown before a question, false for a dry run
 * @param {'sync' | 'all'} stores which holders are deleted in the same run: those of the sync configuration, or those of both stores
 * @returns {string[]} the lines
 */
function bulkPlanLines(
  names: string[],
  nameless: number,
  lookup: BulkLookup,
  asPlan: boolean,
  stores: 'sync' | 'all' = 'sync'
): string[] {
  const deleted = new Set(names);
  const deletedPrefixes =
    stores === 'all' ? [SYNC_PREFIX, MAPPING_PREFIX] : [SYNC_PREFIX];
  const lines = names.map(
    (name) =>
      `${asPlan ? 'Plan' : 'Dry run'}: Deleting mapping: ${printable(name)}`
  );
  const holdersOf = (name: string) =>
    (lookup.references[name] ?? []).filter(
      (reference) =>
        !(
          reference.source === 'mapping' &&
          deletedPrefixes.some(
            (prefix) =>
              reference.id.startsWith(prefix) &&
              deleted.has(reference.id.slice(prefix.length))
          )
        )
    );
  const named = names.filter((name) => holdersOf(name).length > 0);
  if (named.length > 0) {
    lines.push(
      `  ${named.length} of them ${named.length === 1 ? 'is' : 'are'} named by other objects. Those objects are not changed, and they would name mappings that do not exist afterwards:`
    );
    for (const name of named) {
      const holders = holdersOf(name);
      for (const reference of holders.slice(0, MOST_HOLDERS_LISTED)) {
        lines.push(`    - ${printable(name)}: ${holderLine(reference)}`);
      }
      if (holders.length > MOST_HOLDERS_LISTED) {
        lines.push(
          `    - ${printable(name)}: and ${holders.length - MOST_HOLDERS_LISTED} more`
        );
      }
    }
  }
  if (lookup.failed !== undefined) {
    lines.push(
      `  What names them could not be looked up (${lookup.failed}), so this list of objects is not complete.`
    );
  } else if (lookup.unreadable.length > 0) {
    lines.push(
      `  These could not be read, so this list of objects is not complete: ${lookup.unreadable.join(', ')}.`
    );
  } else if (named.length === 0) {
    lines.push('  No other object names them.');
  }
  if (nameless > 0) {
    lines.push(
      `  ${nameless} ${nameless === 1 ? 'entry has' : 'entries have'} no name and cannot be deleted: each would count as a failed delete.`
    );
  }
  return lines;
}

// The delete reaches `frodo.idm.mapping.*` where it uses it, and does not take the
// namespace apart when the module loads: the pull and push suites stub `frodo.idm`
// without `mapping`, and they load this module for the pull and the push.

/**
 * Delete one mapping by the id that the library lists for it. Every failure is
 * printed and recorded in the run with its cause.
 * @param {OperationRun} run the run that counts the delete
 * @param {MappingSkeleton} mapping the mapping, as the library listed it
 * @returns {Promise<boolean>} true if the mapping was deleted
 */
async function deleteListedMapping(
  run: OperationRun,
  mapping: MappingSkeleton
): Promise<boolean> {
  const name = printable(mapping.name);
  try {
    // the id that the library listed, never the text that was typed; the library
    // reads the sync configuration again, writes it without the mapping and checks
    // that the mapping is gone, so a refused write leaves it where it was
    await frodo.idm.mapping.deleteMapping(mapping._id);
    printMessage(`Deleted mapping: ${name}`);
    run.recordSuccess();
    return true;
  } catch (error) {
    printError(error, `Error deleting mapping ${name}`);
    run.recordFailure(name, causeOf(error));
    return false;
  }
}

/**
 * Delete one mapping of the sync configuration by name, or delete all of them.
 *
 * A named mapping is looked up in the list of the mappings of the sync
 * configuration (an exact, case-sensitive match) and the listed id is what is
 * deleted: the text of the command line is never put into a request, so it
 * cannot be anything but a mapping that is listed. Before it is deleted, the
 * library is asked what still names it: a schedule, another mapping or an
 * application. Anything that does stops the delete, until `force` is given; then
 * the mapping is deleted and this command clears no reference to it: every
 * holder is listed. A source that cannot be read stops it too, and `force`
 * goes on after saying that it was not checked.
 *
 * The library deletes a mapping by writing the whole sync configuration again
 * without it, with an `_id` and a derived `syncAfter` for every remaining entry,
 * so the other entries of the sync configuration are written too, and this
 * command does not say that nothing else is changed. The library fix is tracked
 * at https://github.com/rockcarver/frodo-lib/issues/1153; the stronger wording
 * can come back once it is fixed.
 *
 * Deleting all mappings does not look at what names them and never refuses; only
 * a plan (`dryRun`) looks, once for all of them, and lists the holders. Every
 * mapping is one delete of the library and one operation of the run: a delete
 * that fails does not stop the others. Only the sync configuration is covered,
 * as in the pull and the push of connector mappings.
 * @param {string} name Exact name of the mapping, without the type prefix. An empty name is an error, never "all". Omit it to delete all.
 * @param {boolean} dryRun Show what would be done without doing any of it.
 * @param {boolean} allowFailures Keep the result true when a deletion failed. Neither a named mapping that does not exist, a refusal because something still names it, nor a list of mappings that cannot be read is a failure that it can turn into success.
 * @param {DeleteMappingsOptions} options `force`, for a named delete, `plan`, and `stores`.
 * @returns {Promise<boolean>} False if the name is refused, the mappings cannot be read, a named mapping does not exist or is still named (or cannot be checked) and `force` was not given, or, unless failures are allowed, a deletion failed. Nothing to delete is a success.
 */
export async function configManagerDeleteMappings(
  name?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  { force = false, plan = false, stores = 'sync' }: DeleteMappingsOptions = {}
): Promise<boolean> {
  // "not given" and "given but empty" are different: an empty name must never
  // select every mapping
  if (name !== undefined && name.trim() === '') {
    printMessage(
      'The mapping id (-i) must not be empty. To delete all mappings, use -a.',
      'error'
    );
    return false;
  }
  let mappings: MappingSkeleton[];
  try {
    mappings =
      stores === 'all'
        ? await frodo.idm.mapping.readMappings()
        : await frodo.idm.mapping.readSyncMappings();
  } catch (error) {
    printError(error, 'Error reading the mappings');
    return false;
  }
  if (name !== undefined) {
    return deleteNamedMapping(
      name,
      mappings,
      dryRun,
      allowFailures,
      force,
      plan,
      stores
    );
  }
  return deleteAllMappings(mappings, dryRun, allowFailures, plan);
}

/**
 * Delete one mapping. See {@link configManagerDeleteMappings}.
 * @param {string} typed the name of the command line, or with both stores its full id
 * @param {MappingSkeleton[]} mappings the mappings that are listed
 * @param {boolean} dryRun show what would be done
 * @param {boolean} allowFailures keep the result true when the delete failed
 * @param {boolean} force go ahead although something names the mapping
 * @param {boolean} asPlan the dry run is the plan shown before a question
 * @param {'sync' | 'all'} stores `'sync'`: `name` is a mapping name of the sync configuration; `'all'`: it is a full id, `sync/<name>` or `mapping/<name>`
 * @returns {Promise<boolean>} true if the command succeeded
 */
async function deleteNamedMapping(
  typed: string,
  mappings: MappingSkeleton[],
  dryRun: boolean,
  allowFailures: boolean,
  force: boolean,
  asPlan: boolean,
  stores: 'sync' | 'all'
): Promise<boolean> {
  // with both stores the typed text is a full id: the store is in its prefix, and
  // what names the mapping is asked for the name that follows it
  const prefix =
    stores === 'all'
      ? [SYNC_PREFIX, MAPPING_PREFIX].find((candidate) =>
          typed.startsWith(candidate)
        )
      : undefined;
  if (stores === 'all' && prefix === undefined) {
    printMessage(
      `Invalid mapping id ${printable(typed)}. Must start with 'sync/' or 'mapping/'`,
      'error'
    );
    return false;
  }
  const name = prefix === undefined ? typed : typed.slice(prefix.length);
  const listed = mappings.find((candidate) =>
    stores === 'all' ? candidate._id === typed : candidate.name === typed
  );
  if (!listed) {
    // a named mapping that is not there is not an operation that failed among
    // others: it fails the command whatever --allow-failures says
    printMessage(`Mapping '${printable(typed)}' not found.`, 'error');
    return false;
  }

  const { references, unreadable } = await lookUpReferences(name);
  if (unreadable) {
    printMessage(
      `Cannot tell what still names mapping '${printable(name)}': these could not be read:\n${unreadable
        .map((line) => `  - ${line}`)
        .join('\n')}`,
      'error'
    );
    if (!force) {
      printMessage(
        'Nothing was deleted. --force deletes the mapping without that check.',
        'error'
      );
      return false;
    }
    printMessage(
      `Because --force was given, the mapping ${dryRun ? 'would be' : 'is'} deleted without that check.`,
      'warn'
    );
  }

  const found = references ?? [];
  if (found.length > 0 && !force) {
    // an application owns the mapping that it names
    const owner = found.some((reference) => reference.source === 'application')
      ? '\nAn application owns the mapping that it names: frodo app delete removes both.'
      : '';
    printMessage(
      `${dryRun ? 'Dry run: the delete would be refused. ' : ''}Mapping '${printable(name)}' is still named by:\n${namedByLines(found).join('\n')}${owner}\nNothing was deleted. --force deletes it anyway: it deletes the mapping and clears no reference itself, and every object above names a mapping that does not exist afterwards.`,
      'error'
    );
    return false;
  }

  if (dryRun) {
    printMessage(
      namedPlanLines(
        printable(name),
        found,
        unreadable !== undefined,
        asPlan
      ).join('\n')
    );
    return true;
  }

  const run = new OperationRun({ unit: 'mapping', allowFailures });
  const deleted = await deleteListedMapping(run, listed);
  if (deleted && found.length > 0) {
    printMessage(
      `These named the mapping before it was deleted; this command clears no reference:\n${namedByLines(found).join('\n')}`,
      'warn'
    );
  }
  return run.finish();
}

/**
 * Delete every mapping of the sync configuration, one delete of the library
 * each. See {@link configManagerDeleteMappings}.
 * @param {MappingSkeleton[]} mappings the mappings of the sync configuration
 * @param {boolean} dryRun show what would be deleted
 * @param {boolean} allowFailures keep the result true when a deletion failed
 * @param {boolean} asPlan the dry run is the plan shown before a question
 * @returns {Promise<boolean>} true if the command succeeded
 */
async function deleteAllMappings(
  mappings: MappingSkeleton[],
  dryRun: boolean,
  allowFailures: boolean,
  asPlan: boolean
): Promise<boolean> {
  if (mappings.length === 0) {
    printMessage('No connector mappings found to delete.', 'warn');
    return true;
  }
  // an entry without a name cannot be addressed: the library would list it as
  // `sync/undefined`
  const hasName = (mapping: MappingSkeleton) =>
    typeof mapping.name === 'string' && mapping.name.trim() !== '';
  const named = mappings.filter(hasName);
  const nameless = mappings.length - named.length;
  if (dryRun) {
    // the only place that looks at what names them: one lookup for all of them
    const names = named.map((mapping) => mapping.name);
    const lines = bulkPlanLines(
      names,
      nameless,
      names.length > 0
        ? await lookUpAllReferences(names)
        : { references: {}, unreadable: [] },
      asPlan
    );
    printMessage(lines.join('\n'));
    return true;
  }
  const run = new OperationRun({ unit: 'mapping', allowFailures });
  for (const mapping of mappings) {
    if (!hasName(mapping)) {
      printMessage(
        'An entry of the sync configuration has no name: it is not deleted, and no request was sent for it.',
        'error'
      );
      run.recordFailure('an entry without a name', 'it has no name');
      continue;
    }
    await deleteListedMapping(run, mapping);
  }
  return run.finish();
}

/**
 * Prints the plan of a delete of all mappings of the sync configuration and of
 * the mapping configurations, optionally of one connector or one managed object
 * type: which mappings would be deleted and what names them, from one lookup for
 * all of them. It reads and changes nothing else, and never refuses: a delete of
 * all goes ahead, and says what is left naming a mapping that does not exist
 * afterwards. A holder that is a mapping that the same run deletes is left out.
 * @param {string} connectorId limit the mappings to this connector
 * @param {string} moType limit the mappings to this managed object type
 * @param {boolean} asPlan true for the plan shown before a question, false for a dry run
 * @returns {Promise<boolean>} false if the mappings cannot be read
 */
export async function showMappingDeletePlan(
  connectorId?: string,
  moType?: string,
  asPlan: boolean = false
): Promise<boolean> {
  let mappings: MappingSkeleton[];
  try {
    mappings = await frodo.idm.mapping.readMappings(connectorId, moType);
  } catch (error) {
    printError(error, 'Error reading the mappings');
    return false;
  }
  if (mappings.length === 0) {
    printMessage('No mappings found to delete.', 'warn');
    return true;
  }
  const hasName = (mapping: MappingSkeleton) =>
    typeof mapping.name === 'string' && mapping.name.trim() !== '';
  const named = mappings.filter(hasName);
  // a name that is in both stores is one name to look up, and one line
  const names = [...new Set(named.map((mapping) => mapping.name))];
  const lookup =
    names.length > 0
      ? await lookUpAllReferences(names)
      : { references: {}, unreadable: [] };
  printMessage(
    bulkPlanLines(
      names,
      mappings.length - named.length,
      lookup,
      asPlan,
      'all'
    ).join('\n')
  );
  return true;
}
