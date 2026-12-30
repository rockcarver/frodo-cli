import { frodo, type FileSetReader } from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { nameInFolder } from '../../utils/ConfigTreePath';
import { refuseListedId } from '../../utils/ListedId';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import { pullToFolder, pushFromFolder } from '../FileSetRuns';
import { findingsOfId, withoutMissing } from '../ListSelection';

const { readConfigEntitiesByType, deleteConfigEntity } = frodo.idm.config;

/**
 * The UI locales of the IDM configuration: pull, push and delete.
 *
 * The pull and the push of the locales are the library's file-set functions (`pullLocalesConfig`, `pushLocalesConfig`),
 * run through `pullToFolder` and `pushFromFolder` of `src/ops/FileSetRuns.ts`, as the steps of the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below stay as thin functions of this file, with
 * the names and the arguments that the two commands and the steps of `pull all`, `pull all-static` and `push all-static`
 * call, for one reason: the file holds `configManagerDeleteLocales`, which is not a file-set function and stays. The library
 * takes the locale that `-i` names, so the CLI only reads its answer (`src/ops/ListSelection.ts`).
 */

/** The start of the id of a locale in the IDM configuration: `uilocale/en`. */
const LOCALE_ID_PREFIX = 'uilocale/';

/** The folder of the locales in the file set of the library. */
const LOCALES_FOLDER = 'locales';

/** The id of the locale that a name stands for: `uilocale/fr`. */
const idOfLocale = (name: string): string => `${LOCALE_ID_PREFIX}${name}`;

/** What the reader of a push saw of the folder `locales`, for the message after the push. */
type Seen = {
  /** The push asked for the folder and there is none. */
  folderMissing: boolean;
};

/**
 * The reader that a push of the locales is given: the reader of the folder, which tells `seen` when the folder `locales` is
 * not there.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {Seen} seen where the reader tells what it met
 * @returns {FileSetReader} the reader for the library
 */
function readerOfLocales(reader: FileSetReader, seen: Seen): FileSetReader {
  return {
    readFile: (filePath) => reader.readFile(filePath),
    listDirectory: async (folder) => {
      const entries = await reader.listDirectory(folder);
      if (folder === LOCALES_FOLDER && entries === undefined) {
        seen.folderMissing = true;
      }
      return entries;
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
      const pulled = await frodo.idm.config.pullLocalesConfig(
        name ? { name } : undefined
      );
      if (!name) return pulled;
      const mine = findingsOfId(pulled, idOfLocale(name));
      named = mine.fileSet.files.length + mine.findings.length > 0;
      return mine;
    },
    'locales',
    { unit: 'locale', allowFailures: allowFailures && !name }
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
  const seen: Seen = { folderMissing: false };
  let missing = false;
  const succeeded = await pushFromFolder(
    async (reader) => {
      const result = withoutMissing(
        await frodo.idm.config.pushLocalesConfig(
          readerOfLocales(reader, seen),
          name ? { name } : undefined
        )
      );
      missing = result.missing;
      return result.outcomes;
    },
    'locales',
    { unit: 'locale', allowFailures: allowFailures && !name }
  );
  const localesDir = `${frodo.utils.getWorkingDirectory()}/${LOCALES_FOLDER}`;
  if (seen.folderMissing) {
    printMessage(`Locales folder not found: ${localesDir}`, 'error');
    return false;
  }
  if (missing) {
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
  allowFailures: boolean = false,
  keep?: KeepRule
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
    const found = locales.filter((locale) =>
      named
        ? locale._id === `${LOCALE_ID_PREFIX}${localeName}`
        : locale._id.startsWith(LOCALE_ID_PREFIX)
    );
    const selectedLocales = withoutKept(
      found,
      'locale',
      named ? undefined : keep,
      (locale) => ({ id: locale._id.slice(LOCALE_ID_PREFIX.length) })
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
      if (
        refuseListedId({
          run,
          subject: 'Locale',
          listedId: locale._id,
          pathId: name,
          label: `uilocale ${printable(name)}`,
        })
      ) {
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
