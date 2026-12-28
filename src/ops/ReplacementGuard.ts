import {
  state,
  type FileSetReader,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { confirmBulkDelete } from '../utils/BulkDeleteGuard';
import { printable } from '../utils/PlainName';
import { printError, printMessage } from '../utils/terminal/Console';
import { scannedEntry, type FillAsPushed } from './ObjectFolderNarrowing';

/**
 * A push or an import that replaces one configuration of the tenant as a whole (the `sync` configuration, which holds the
 * connector mappings, or the `managed` configuration, which holds the managed object types) deletes every entry that the data
 * lacks, so it is a command that can delete more than the one object it names
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * a command that can delete more than the one object it names asks first). This is the one question of all of them, with its
 * plan, and the one way their dry run checks a folder without sending anything.
 */

/** What the guard of a replacement needs from the command line. */
export type ReplacementGuard = {
  /** `-y, --yes`: replace without asking. */
  yes?: boolean;
  /** `-d, --dry-run`: say what would be replaced and deleted, and send nothing. */
  dryRun?: boolean;
};

/** What the words say of an entry whose name is not what a person knows it by: the label of a theme is its name. */
export type Labels = ReadonlyMap<string, string>;

/** The names of the entries that the files hold, and the files that give no name. */
export type FileNames = {
  names: string[];
  unusable: string[];
  labels?: Labels;
};

/** The names of the entries that the tenant holds, and how many of its entries have no name that is a text. */
export type TenantNames = { names: string[]; unnamed: number; labels?: Labels };

/** What is replaced, and the words for it. */
export type Replacement = {
  /** What one entry is, as the question names it: `connector mapping`. */
  noun: string;
  /** What an entry without a name is called: `mapping`. */
  unnamedNoun: string;
  /** What replaces the configuration, as the question names it: `folder sync/mappings`. */
  source: string;
  /** Where an entry that is added is, in the plan: `in the folder`. */
  inSource: string;
  /** The first line of the plan. */
  heading: string;
  /**
   * What the warning says after the host, when the configuration belongs to one realm or to every realm: ` (realm alpha)`.
   * Most configurations of Identity Management belong to no realm, so the realm of the command line is never named.
   */
  where?: string;
  /** Reads the names of the entries of the tenant; throws if the configuration cannot be read. */
  readTenant: () => Promise<TenantNames>;
  /** The header of the error of a configuration that cannot be read. */
  readFailed: string;
};

/**
 * The names that a folder of one folder for each entry holds (`<folder>/<name>/<name>.json`), as the library will read them:
 * the `name` of the JSON of each folder, with its placeholders filled in, and the JSON files that give no name (that cannot be
 * read, that are not a JSON object, or hold no `name` that is a text), which make the library refuse the replacement as a whole.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string} folder the folder, as a path of the file set
 * @param {FillAsPushed} fill fills the placeholders of a text as the push does
 * @returns {Promise<FileNames>} the names, in the order of the folders, and the paths of the files that give none
 * @throws {Error} if the folder cannot be listed
 */
export async function namesInFolder(
  reader: FileSetReader,
  folder: string,
  fill: FillAsPushed
): Promise<FileNames> {
  const names: string[] = [];
  const unusable: string[] = [];
  for (const entry of (await reader.listDirectory(folder)) ?? []) {
    if (!entry.isDirectory) continue;
    const scanned = await scannedEntry(
      reader,
      entry,
      `${folder}/${entry.name}/${entry.name}.json`,
      fill
    );
    const name = scanned.object?.name;
    if (typeof name === 'string' && name !== '') names.push(name);
    else unusable.push(scanned.path);
  }
  return { names, unusable };
}

/**
 * The words for the entries that the replacement would delete: their names, and how many have no name.
 * @param {string[]} names the names of the entries that the tenant holds and the files lack
 * @param {number} unnamed how many entries of the tenant have no name that is a text
 * @param {string} noun what such an entry is called
 * @returns {string} the words, `none` when there is none
 */
function deletedWords(names: string[], unnamed: number, noun: string): string {
  const shown = names.join(', ');
  const without = `${unnamed} ${noun}${unnamed === 1 ? '' : 's'} without a name`;
  if (unnamed === 0) return shown === '' ? 'none' : shown;
  return shown === '' ? without : `${shown} and ${without}`;
}

/**
 * The guard of a replacement. It reads the entries of the tenant and the names that the files hold, and:
 * - with `--dry-run` says what would be replaced, added and deleted and asks the caller to check the files as the push does,
 *   without sending anything (`preview`);
 * - with `--yes` asks nothing and reads nothing (the push is as it always was);
 * - when the files lack no entry that the tenant holds, or a file gives no name (the push fails by itself and sends nothing),
 *   asks nothing;
 * - otherwise asks, on a terminal, and refuses without one.
 * @param {Replacement} replacement what is replaced, and the words for it
 * @param {ReplacementGuard} guard what the command line said
 * @param {() => Promise<FileNames>} held the names that the files hold; called only when they are needed
 * @returns {Promise<'go' | 'preview' | 'refused'>} `go` when the push may be made, `preview` when a dry run has said what it would replace and the files are to be checked, `refused` when nothing was sent and the command fails (the reason is printed)
 */
export async function guardOfReplacement(
  replacement: Replacement,
  guard: ReplacementGuard,
  held: () => Promise<FileNames>
): Promise<'go' | 'preview' | 'refused'> {
  if (guard.yes && !guard.dryRun) return 'go';
  let stored: TenantNames;
  try {
    stored = await replacement.readTenant();
  } catch (error) {
    printError(error as Error, replacement.readFailed);
    return 'refused';
  }
  const { names: tenant, unnamed, labels: tenantLabels } = stored;
  const { names: files, unusable, labels: fileLabels } = await held();
  const labelOf = (name: string) =>
    printable(tenantLabels?.get(name) ?? fileLabels?.get(name) ?? name);
  const deleted = tenant.filter((name) => !files.includes(name));
  const replaced = [...new Set(files)].filter((name) => tenant.includes(name));
  const added = [...new Set(files)].filter((name) => !tenant.includes(name));
  const shown = (names: string[]) =>
    names.length > 0 ? names.map(labelOf).join(', ') : 'none';
  const inWords = deletedWords(
    deleted.map(labelOf),
    unnamed,
    replacement.unnamedNoun
  );
  const showPlan = async () => {
    printMessage(
      `${replacement.heading}\n` +
        `  replaced (in both): ${shown(replaced)}\n` +
        `  added (only ${replacement.inSource}): ${shown(added)}\n` +
        `  deleted (only on the tenant): ${inWords}` +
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
  const count = deleted.length + unnamed;
  // a file that gives no name fails the replacement by itself, and nothing is sent: no question is worth asking
  if (count === 0 || unusable.length > 0) return 'go';
  const what = `${count} ${replacement.noun}${count === 1 ? '' : 's'} that the tenant holds and the ${replacement.source} lacks (${inWords})`;
  if (
    !(await confirmBulkDelete({
      what,
      showPlan,
      warning: `This permanently deletes ${what} from ${state.getHost()}${replacement.where ?? ''}.`,
    }))
  ) {
    printMessage('Nothing was sent.', 'info');
    return 'refused';
  }
  return 'go';
}

/**
 * The name of a folder that the folder of the type does not hold, for the check of a dry run.
 * @param {FileSetReader} reader the reader that the push is given
 * @param {string} folder the folder of the type
 * @returns {Promise<string | undefined>} the name, or undefined when the folder holds no folder at all (the push then fails by itself)
 */
async function refusedFolderName(
  reader: FileSetReader,
  folder: string
): Promise<string | undefined> {
  const listing = (await reader.listDirectory(folder)) ?? [];
  if (!listing.some((entry) => entry.isDirectory)) return undefined;
  const taken = new Set(listing.map((entry) => entry.name));
  let name = 'frodo-dry-run';
  for (let place = 1; taken.has(name); place++) name = `frodo-dry-run-${place}`;
  return name;
}

/**
 * The reader of the check of a dry run: the folders that the push would read, and one more that the reader does not hold (it
 * lists no file, as a folder that is not there).
 * The library reads every folder first and replaces the configuration only when each of them can be used, and a folder that
 * holds no object cannot be used, so a file set that holds one makes it say, for each folder, why it cannot be used (or that
 * another cannot), and send nothing. The check is the push, as far as the library goes before it asks for the ESVs that the
 * files name. The canaries of the dry runs (test/unit/*DryRunCanary.test.js) pin that the library still does so.
 * @param {FileSetReader} reader the reader that the push is given
 * @param {string} folder the folder of the type
 * @param {string} refused the name of the folder that is not there (see {@link refusedFolderName})
 * @returns {FileSetReader} the reader
 */
function readerThatRefusesOneFolder(
  reader: FileSetReader,
  folder: string,
  refused: string
): FileSetReader {
  return {
    readFile: (filePath) => reader.readFile(filePath),
    listDirectory: async (listed) => {
      const listing = await reader.listDirectory(listed);
      if (listed !== folder || listing === undefined) return listing;
      return [...listing, { name: refused, isDirectory: true }];
    },
  };
}

/**
 * The replacement as a dry run makes it: the push of the library, with one folder more that holds no file, so that the library
 * checks every folder and sends nothing.
 * @param {FileSetReader} reader the reader that the push is given
 * @param {string} folder the folder of the type
 * @param {(reader: FileSetReader) => Promise<T[]>} replace the replacement of the library
 * @returns {Promise<T[]>} the outcomes of the folders that are there
 */
export async function replacementThatSendsNothing<T extends PushOutcome>(
  reader: FileSetReader,
  folder: string,
  replace: (reader: FileSetReader) => Promise<T[]>
): Promise<T[]> {
  const refused = await refusedFolderName(reader, folder);
  const outcomes = await replace(
    refused === undefined
      ? reader
      : readerThatRefusesOneFolder(reader, folder, refused)
  );
  return outcomes.filter(
    (outcome) =>
      refused === undefined ||
      !String(outcome.id).includes(`${folder}/${refused}/`)
  );
}
