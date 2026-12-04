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
import { causeOf } from '../utils/ErrorCause';
import { OperationRun } from '../utils/OperationRun';
import {
  isPlainName,
  PLAIN_NAME_RULE,
  printable,
  shownIdInSingleQuotes,
} from '../utils/PlainName';

const { readConfigEntitiesByType, deleteConfigEntity } = frodo.idm.config;

/**
 * The UI locales of the IDM configuration: pull, push and delete.
 *
 * The pull and the push of the locales are the library's file-set functions (`pullLocalesConfig`, `pushLocalesConfig`),
 * run through `pullToFolder` and `pushFromFolder` of `src/ops/FileSetRuns.ts`, as the steps of the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below stay as thin functions of this file, with
 * the names and the arguments that the two commands and the steps of `pull all`, `pull all-static` and `push all-static`
 * call, for two reasons: the file holds `configManagerDeleteLocales`, which is not a file-set function and stays, and
 * the library has no way to name one locale (`-i`, `-n`), so the CLI narrows what the library gives: a pull keeps the
 * files and the findings of the named id, and a push hands the library a reader that lists the named file only. The
 * narrowing goes when the library takes the id itself.
 */

/** The start of the id of a locale in the IDM configuration: `uilocale/en`. */
const LOCALE_ID_PREFIX = 'uilocale/';

/** The folder of the locales in the file set of the library. */
const LOCALES_FOLDER = 'locales';

/** The id of the locale that a name stands for: `uilocale/fr`. */
const idOfLocale = (name: string): string => `${LOCALE_ID_PREFIX}${name}`;

/**
 * The id that a file of a pull holds, which is what says whose file it is: the name of a file is shortened for a long id and
 * is never read back as the id.
 * @param {VirtualFile} file one file of the set that the library gave
 * @returns {string | undefined} the text of `_id`, or undefined when the file holds none
 */
function idOfPulledFile(file: VirtualFile): string | undefined {
  try {
    const id = (JSON.parse(file.content) as { _id?: unknown })._id;
    return typeof id === 'string' ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a pull gave, cut down to the one locale that was named: its file, or the finding about its id (a run that names
 * a locale shows no finding about another entry). The folder is kept for a file that is left, so that the file is
 * written where the set puts it.
 * @param {PullResult} pulled what the library gave for every locale
 * @param {string} name the locale that was named (`fr`)
 * @returns {PullResult} the file and the findings of that locale, none if the tenant has no such locale
 */
function narrowedPull(pulled: PullResult, name: string): PullResult {
  const wanted = idOfLocale(name);
  const files = pulled.fileSet.files.filter(
    (file) => idOfPulledFile(file) === wanted
  );
  return {
    fileSet: {
      files,
      ownedFolders: files.length > 0 ? pulled.fileSet.ownedFolders : [],
    },
    findings: pulled.findings.filter((finding) => finding.id === wanted),
  };
}

/** What the reader of a push saw of the folder `locales`, for the message after the push. */
type Seen = {
  /** The push asked for the folder and there is none. */
  folderMissing: boolean;
  /** A file that holds the id of the named locale was listed. */
  found: boolean;
  /** The push threw (the folder cannot be listed, say): its error is the whole answer, and nothing is "not found". */
  threw: boolean;
};

/**
 * The reader that a push of the locales is given. It is the reader of the folder, and it tells `seen` when the folder
 * `locales` is not there. When a locale is named, the listing of that folder holds the files that hold its id and the
 * files that cannot be read or parsed (the library fails those, so that a broken file next to the named one still fails
 * the run), and nothing else: a file that holds another id or none is not listed, so the library never reads it.
 * Entries that are not `.json` files go through, because the library leaves them alone.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string | undefined} name the locale that was named, or undefined for all
 * @param {Seen} seen where the reader tells what it met
 * @returns {FileSetReader} the reader for the library
 */
function readerOfLocales(
  reader: FileSetReader,
  name: string | undefined,
  seen: Seen
): FileSetReader {
  const wanted = name === undefined ? undefined : idOfLocale(name);
  return {
    readFile: (filePath) => reader.readFile(filePath),
    listDirectory: async (folder) => {
      const entries = await reader.listDirectory(folder);
      if (folder !== LOCALES_FOLDER) return entries;
      if (entries === undefined) {
        seen.folderMissing = true;
        return entries;
      }
      if (wanted === undefined) return entries;
      const kept: FileSetEntry[] = [];
      for (const entry of entries) {
        if (entry.isDirectory || !entry.name.endsWith('.json')) {
          kept.push(entry);
          continue;
        }
        let id: unknown;
        try {
          const text = await reader.readFile(`${folder}/${entry.name}`);
          id = text === undefined ? undefined : JSON.parse(text)?._id;
        } catch {
          // a file that cannot be read or parsed is the library's to fail
          kept.push(entry);
          continue;
        }
        if (id === wanted) {
          seen.found = true;
          kept.push(entry);
        }
      }
      return kept;
    },
  };
}

/**
 * Export IDM locales configuration in fr-config-manager format: one file for each locale, `locales/<name>.json`.
 * @param {string} name optional name of the locale to export
 * @param {boolean} allowFailures true to succeed although some locales could not be exported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to false if a named locale does not exist, the locales cannot be read, or a locale cannot be exported (unless failures are allowed). No locales when none was named is a success.
 */
export async function configManagerExportLocales(
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  let named = true;
  const succeeded = await pullToFolder(
    async () => {
      const pulled = await frodo.idm.config.pullLocalesConfig();
      if (!name) return pulled;
      const narrowed = narrowedPull(pulled, name);
      named = narrowed.fileSet.files.length + narrowed.findings.length > 0;
      return narrowed;
    },
    'locales',
    { unit: 'locale', allowFailures }
  );
  if (!named) {
    printMessage(`Locale '${name}' not found.`, 'error');
    return false;
  }
  return succeeded;
}

/**
 * Import IDM locales configuration from fr-config-manager format: the `.json` files of the folder `locales`.
 * @param {string} name optional name of the locale to import
 * @param {boolean} allowFailures true to succeed although some locales could not be imported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to false if the locales folder or a named locale does not exist, or a locale cannot be read or imported (unless failures are allowed). No locales when none was named is a success.
 */
export async function configManagerImportLocales(
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    // `.` and `..` name no locale: the words of a pull
    if (name) nameInFolder(name);
  } catch (error) {
    printError(error, 'Error importing locales');
    return false;
  }
  printMessage(`Updating locale${name ? ` ${name}` : 's'}`);
  const seen: Seen = { folderMissing: false, found: false, threw: false };
  const succeeded = await pushFromFolder(
    async (reader) => {
      try {
        return await frodo.idm.config.pushLocalesConfig(
          readerOfLocales(reader, name, seen)
        );
      } catch (error) {
        seen.threw = true;
        throw error;
      }
    },
    'locales',
    { unit: 'locale', allowFailures }
  );
  const localesDir = `${frodo.utils.getWorkingDirectory()}/${LOCALES_FOLDER}`;
  if (seen.folderMissing) {
    printMessage(`Locales folder not found: ${localesDir}`, 'error');
    return false;
  }
  if (name && !seen.found && !seen.threw) {
    printMessage(`Locale '${name}' not found in ${localesDir}`, 'error');
    return false;
  }
  return succeeded;
}

/**
 * Delete locales from the tenant: the one with the given name, or all of them.
 * A locale is the IDM config entity `uilocale/<name>`; the entities whose id
 * does not start with `uilocale/` are not locales and are never selected. The
 * locales are read once and deleted one by one, so that a locale that cannot be
 * deleted is reported and does not hide the others. Locales that cannot be read
 * fail the command and nothing is deleted, whatever `allowFailures` says.
 * @param {string} localeName Optional exact locale name (for example `en`). If omitted (undefined), targets all locales. An empty name is an error, never "all".
 * @param {boolean} dryRun Show which locales would be deleted without deleting them.
 * @param {boolean} allowFailures True to succeed although some locales could not be deleted (the failures are still summarised)
 * @returns {Promise<boolean>} False if the name is empty, the locales cannot be read, a named locale does not exist, or a locale cannot be deleted (unless failures are allowed for a deletion); true otherwise, also when there is nothing to delete and no locale was named.
 */
export async function configManagerDeleteLocales(
  localeName?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false
): Promise<boolean> {
  // "not given" and "given but empty" are different: an empty name must never
  // select every locale
  const named = localeName !== undefined;
  if (named && localeName.trim() === '') {
    printMessage(
      'The locale id (-i) must not be empty. To delete all locales, use -a.',
      'error'
    );
    return false;
  }
  const run = new OperationRun({ unit: 'locale', allowFailures });
  try {
    const locales = await readConfigEntitiesByType('uilocale');
    // the library selects the ids that start with `uilocale` (no slash)
    const selectedLocales = locales.filter((locale) =>
      named
        ? locale._id === `${LOCALE_ID_PREFIX}${localeName}`
        : locale._id.startsWith(LOCALE_ID_PREFIX)
    );
    if (selectedLocales.length === 0) {
      if (named) {
        printMessage(`Locale '${localeName}' not found.`, 'error');
        return false;
      }
      printMessage('No locales found to delete.', 'warn');
      return true;
    }
    for (const locale of selectedLocales) {
      const name = locale._id.slice(LOCALE_ID_PREFIX.length);
      if (!isPlainName(name)) {
        printMessage(
          `Locale ${shownIdInSingleQuotes(locale._id)} is listed with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`,
          'error'
        );
        run.recordFailure(
          `uilocale ${printable(name)}`,
          'its id is not a plain name'
        );
        continue;
      }
      if (dryRun) {
        printMessage(`Dry run: Deleting uilocale: ${name}`);
        continue;
      }
      try {
        await deleteConfigEntity(locale._id);
        printMessage(`Deleting uilocale: ${name}`);
        run.recordSuccess();
      } catch (error) {
        // the error of the library does not name the locale: the line does
        printError(error, `Error deleting uilocale ${name}`);
        run.recordFailure(name, causeOf(error));
      }
    }
    return run.finish();
  } catch (error) {
    printError(error, 'Error deleting config entity locales');
    return false;
  }
}
