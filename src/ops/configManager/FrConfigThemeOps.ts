import {
  frodo,
  state,
  type FileSetReader,
  type FrodoError,
  type ObjectSelector,
  type PullResult,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { realmList } from '../../utils/configtree/FrConfig';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import { folderNamesOf, isThere } from '../../utils/configtree/TreeLinks';
import { realmFolderOf, trimRealmSlashes } from '../../utils/ConfigTreePath';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../FileSetRuns';
import { withoutEmptyFolders } from '../FlatFileNarrowing';
import {
  leftAloneWords,
  nothingSeen,
  readerOfObjectFolders,
  type JsonObject,
  type ObjectFolderSeen,
} from '../ObjectFolderNarrowing';
import {
  holdsText,
  mayHaveFailedTheNamed,
  nothingSeenOfSelection,
  selectionOutcomes,
  withoutClashesOfOthers,
  withoutNotFound,
  type SelectionSeen,
} from '../SelectedObjects';

const { DEFAULT_REALM_KEY, CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;
const { getWorkingDirectory } = frodo.utils;
const {
  readThemes,
  readTheme,
  readThemeByName,
  deleteTheme,
  deleteThemeByName,
  deleteThemes,
} = frodo.theme;

/**
 * The themes of the realms: pull and push.
 *
 * The pull and the push are the library's file-set functions (`pullThemesConfig`, `pushThemesConfig`), run through
 * `pullIntoFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two commands
 * and the steps of `pull all`, `pull all-static` and `push all-static` call. A theme has a folder of its own,
 * `realms/<realm folder>/themes/<name>/`, with its JSON and its pages. The library takes the selector of a theme by id or by
 * name, so the command line names one theme and the library pulls and pushes it: the id of a theme is the `_id` that its JSON
 * holds, never the name of its folder. A theme that is named needs a single realm.
 */

/** The folder of the themes of one realm in the file set of the library: `realms/<realm folder>/themes`. */
const THEMES_FOLDER = /^realms\/([^/]+)\/themes$/;

/**
 * The realm that a command names, or undefined for every realm (the default realm key is no name). The themes of the tenant
 * are one document that has a key for each realm, and the library takes the realm text as that key: a slash realm would
 * make a key of its own, so none leaves this module.
 */
const namedRealm = (realm?: string): string | undefined =>
  realm && realm !== DEFAULT_REALM_KEY ? trimRealmSlashes(realm) : undefined;

/** The selector of the theme that the command line names by its id or by its name, or undefined for every theme. */
const selectorOfTheme = (
  id?: string,
  name?: string
): ObjectSelector | undefined =>
  id !== undefined ? { id } : name !== undefined ? { name } : undefined;

/** The words of a theme that was asked for by its id or by its name. */
const themeWords = (id: string | undefined): string =>
  id !== undefined ? 'with id' : 'named';

/**
 * Exports realms in fr-config-manager format. Every theme is one operation of the run: a theme that cannot be pulled is a
 * finding of the library, printed and named in the one summary, and the other themes of the realm and the other realms are still
 * written.
 * A theme can be selected by its id or by its name; the library reads the realm as for all themes and gives the theme that
 * was selected, so no other request is made.
 * Like a named script, a theme that is selected (named: by id or by name) needs
 * a single realm, and any failure of such a pull (the theme that is not delivered, a second theme of the name, a file that
 * cannot be written) fails the command whatever `allowFailures` says.
 * @param {string} realm The realm to export from
 * @param {boolean} allowFailures True to succeed although some themes could not be exported (the failures are still summarised)
 * @param {string} id Optional id (`_id`) of the one theme to export
 * @param {string} name Optional name of the one theme to export
 * @returns {Promise<boolean>} a promise that evaluates to false if the realms cannot be listed or a theme could not be exported (unless failures are allowed and no theme is selected), or a selected theme is not delivered, true otherwise
 */
export async function configManagerExportThemes(
  realm?: string,
  allowFailures: boolean = false,
  id?: string,
  name?: string
): Promise<boolean> {
  const selected = id ?? name;
  const select = selectorOfTheme(id, name);
  try {
    const named = namedRealm(realm);
    const realms = named !== undefined ? [named] : await realmList();
    if (selected !== undefined && realms.length !== 1) {
      printMessage('Error: for a named theme, specify a single realm', 'error');
      return false;
    }
    // the one theme that was asked for is not forgiven
    const run = new OperationRun({
      unit: 'theme',
      allowFailures: allowFailures && selected === undefined,
    });
    // a pull that threw is printed already, and fails the command whatever `allowFailures` says
    let pullThrew = false;
    let selectedNotFound = false;
    for (const current of realms) {
      // the root realm of a Cloud tenant has no themes: nothing is asked for it
      if (
        current === '/' &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      ) {
        if (selected !== undefined) {
          printMessage(
            `The root realm of a Cloud tenant has no themes: nothing to pull for '${selected}'.`,
            'warn'
          );
        }
        continue;
      }
      let realmFolder: string | undefined;
      try {
        realmFolder = realmFolderOf(current);
      } catch {
        // the realm is no name of a folder: the library refuses it, and nothing of it is written
        realmFolder = undefined;
      }
      let addressed = true;
      const done = await pullIntoFolder(
        async () => {
          // an empty id or name selects nothing, so nothing is asked of the library
          let pulled: PullResult =
            selected === ''
              ? { fileSet: { files: [], ownedFolders: [] }, findings: [] }
              : await frodo.theme.pullThemesConfig(current, select);
          if (select !== undefined) {
            pulled = withoutClashesOfOthers(
              withoutNotFound(pulled, select, realmFolder),
              select,
              realmFolder
            );
            const delivered = pulled.fileSet.files.length > 0;
            // the theme that was asked for has to be there, or something has to say why it is not
            addressed =
              delivered ||
              pulled.findings.some((finding) => finding.kind !== 'notice');
          }
          return withoutEmptyFolders(pulled);
        },
        'themes',
        run,
        realmFolder === undefined ? undefined : `realms/${realmFolder}/themes`
      );
      if (done === undefined) pullThrew = true;
      if (!addressed) {
        // the one theme that was asked for: nothing for the flag to allow
        printMessage(
          `Theme ${themeWords(id)} '${printable(selected ?? '')}' not found in realm '${printable(current)}'.`,
          'error'
        );
        selectedNotFound = true;
      }
    }
    return run.finish() && !pullThrew && !selectedNotFound;
  } catch (error) {
    printError(error);
    return false;
  }
}

/**
 * The reader that a push of the themes is given: for the folder of the themes of each realm that the library lists, the reader
 * of the working directory, with what it met kept in a record of its own. The library selects the theme that was named, so the
 * reader leaves nothing out: it refuses a folder of the named theme (of any theme, when none is named) whose id another folder
 * holds too, and lists a link that cannot be followed as a folder. A realm of a push of every realm that has no folder of themes
 * is skipped with a warning.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {((theme: JsonObject) => boolean) | undefined} isNamed says for the JSON of a theme whether it is the theme that was named
 * @param {boolean} everyRealm true for a push of every realm
 * @param {SelectionSeen} selection where the reader tells which folders hold the named theme and which another one
 * @param {ObjectFolderSeen[]} seen where a record of each folder that was listed is put
 * @returns {FileSetReader} the reader for the library
 */
function readerOfThemes(
  reader: FileSetReader,
  isNamed: ((theme: JsonObject) => boolean) | undefined,
  everyRealm: boolean,
  selection: SelectionSeen,
  seen: ObjectFolderSeen[]
): FileSetReader {
  const folders = new Map<string, FileSetReader>();
  const choose =
    isNamed === undefined
      ? undefined
      : (theme: JsonObject) => ({ keep: true, found: isNamed(theme) });
  return {
    readFile: (filePath) => {
      const folder = /^(realms\/[^/]+\/themes)\//.exec(filePath)?.[1];
      return (
        folder === undefined ? reader : (folders.get(folder) ?? reader)
      ).readFile(filePath);
    },
    listDirectory: async (listed) => {
      const realmFolder = THEMES_FOLDER.exec(listed)?.[1];
      if (realmFolder === undefined) return reader.listDirectory(listed);
      const met = { ...nothingSeen(), ...selection };
      seen.push(met);
      const scoped = readerOfObjectFolders(
        reader,
        listed,
        choose,
        met,
        pushSurroundings(),
        { refusesSharedId: isNamed }
      );
      folders.set(listed, scoped);
      const entries = await scoped.listDirectory(listed);
      if (entries === undefined && everyRealm) {
        printMessage(
          `Skipping realm '${printable(realmFolder === 'root' ? '/' : realmFolder)}': it has no themes folder.`,
          'warn'
        );
      }
      return entries;
    },
  };
}

/**
 * Imports realms from fr-config-manager format. Every theme is its own operation: a theme that cannot be
 * imported is reported and does not stop the others, and one summary names the themes that failed (the library replaces the
 * themes of a realm in one request, so a request that fails fails every theme of the realm, and the summary names each).
 * A realm that was named but has no themes folder fails the command; when all realms are imported, a realm
 * without a themes folder is skipped with a warning, and the realms are written in the order of the names of their folders.
 * A theme can be selected by its id (`_id` of its file) or by its name, and then the library imports
 * only that theme: it merges it into the themes of the
 * realm and leaves the other themes alone. Like a named script, a selected
 * theme needs a single realm, and a theme that the config folder does not hold
 * fails the command whatever `allowFailures` says.
 * @param {string} realm The realm to import to
 * @param {boolean} allowFailures True to succeed although some themes could not be imported (the failures are still summarised)
 * @param {string} id Optional id (`_id`) of the one theme to import
 * @param {string} name Optional name of the one theme to import
 * @returns {Promise<boolean>} a promise that evaluates to false if the themes cannot be found or a theme could not be imported (unless failures are allowed), or a selected theme is not in the config folder, true otherwise
 */
export async function configManagerImportThemes(
  realm?: string,
  allowFailures: boolean = false,
  id?: string,
  name?: string
): Promise<boolean> {
  const selected = id ?? name;
  const select = selectorOfTheme(id, name);
  try {
    const realmsDir = `${getWorkingDirectory()}/realms`;
    const named = namedRealm(realm);
    if (named === undefined && !isThere(realmsDir)) {
      printMessage(
        `No themes to import: the folder '${printable(realmsDir)}' does not exist.`,
        'error'
      );
      return false;
    }
    const realms: string[] =
      named !== undefined
        ? [named === '/' ? 'root' : named]
        : folderNamesOf(realmsDir);
    if (selected !== undefined && realms.length !== 1) {
      printMessage('Error: for a named theme, specify a single realm', 'error');
      return false;
    }
    // the root realm of a Cloud tenant has no themes: the library sends nothing for it, with a folder for it or without
    const rootRealmOfCloud =
      named === '/' && state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY;
    if (named !== undefined && !rootRealmOfCloud) {
      let folder: string | undefined;
      try {
        folder = `realms/${realmFolderOf(named)}/themes`;
      } catch {
        // the realm is no name of a folder: the library refuses it, with its words
        folder = undefined;
      }
      // a folder that cannot be listed (a link out of the tree) is the library's to fail, with the words of the reader
      if (
        folder !== undefined &&
        (await fsFileSetReader(getWorkingDirectory())
          .listDirectory(folder)
          .catch(() => [])) === undefined
      ) {
        printMessage(
          `No themes to import: the folder '${printable(realmsDir)}/${printable(realms[0])}/themes' does not exist.`,
          'error'
        );
        return false;
      }
    }
    const run = new OperationRun({
      unit: 'theme',
      allowFailures: allowFailures && selected === undefined,
    });
    const seen: ObjectFolderSeen[] = [];
    const selection = nothingSeenOfSelection();
    const leftOut: string[] = [];
    let outcomes: PushOutcome[] = [];
    const succeeded = await pushIntoFolder(
      async (folderReader) => {
        // an empty id or name selects nothing, so nothing is asked of the library
        if (selected === '') return [];
        const pushed = await frodo.theme.pushThemesConfig(
          readerOfThemes(
            // the folder of a realm that is a link out of the tree is one failed realm, and the others are pushed
            namingLinkedFolders(folderReader, 'realms'),
            select === undefined
              ? undefined
              : (theme) =>
                  id !== undefined
                    ? holdsText(theme, '_id', id)
                    : holdsText(theme, 'name', name as string),
            named === undefined,
            selection,
            seen
          ),
          named,
          select,
          // the realms in the order of their folders, the order in which a push of every realm has always written them
          'folder-name'
        );
        outcomes =
          select === undefined
            ? pushed
            : selectionOutcomes(pushed, selection, leftOut);
        return outcomes;
      },
      'themes',
      run
    );
    if (succeeded === undefined) return false;
    for (const left of leftOut) {
      printMessage(leftAloneWords(printable(left), 'theme'), 'warn');
    }
    // a folder that could not be read may have been the named one: its failure says so
    const notFound =
      selected !== undefined &&
      !seen.some((met) => met.found) &&
      !mayHaveFailedTheNamed(outcomes, selection);
    if (notFound) {
      printMessage(
        `Theme ${themeWords(id)} '${printable(selected)}' not found in the themes of realm '${printable(realms[0] === 'root' ? '/' : realms[0])}'.`,
        'error'
      );
    }
    return run.finish() && !notFound;
  } catch (error) {
    printError(error);
    return false;
  }
}

/**
 * Whether an error of the library only says that there is nothing to delete: a
 * realm without themes, or a theme that is not in the realm. It is told from
 * the message, because the library raises both as plain errors.
 * @param {unknown} error the error that was thrown
 * @returns {boolean} true if there was nothing to delete
 */
function isNothingToDelete(error: unknown): boolean {
  const message =
    typeof (error as FrodoError)?.getCombinedMessage === 'function'
      ? (error as FrodoError).getCombinedMessage()
      : String((error as Error)?.message ?? error);
  return /No theme configuration found for realm|not found in realm/.test(
    message
  );
}

/**
 * Delete themes in the specified realm, or in all listed realms if omitted.
 * Skips the root realm on Cloud deployments. Every realm is processed: one that
 * has nothing to delete is reported and skipped, one that fails is reported and
 * does not stop the others.
 * A theme that is not in the realm is an error when the realm was given, and a
 * warning when all realms are processed (fr-config-manager only warns).
 * An id that none of the realms has is an error too, also when all realms are
 * processed and whatever `allowFailures` says: it names one theme, so not
 * finding it is no result and no operation to let pass.
 * @param {string} name Optional exact name of the theme to target.
 * @param {string} realm Optional realm to process.
 * @param {boolean} dryRun Show which themes would be deleted without deleting them.
 * @param {boolean} allowFailures True to succeed although some realms could not be processed (the failures are still summarised); it does not let an id pass that the realm, or every realm, lacks
 * @param {string} id Optional id (`_id`) of the one theme to target instead of a name, an error when the realm was given and has no such theme; across realms a warning for each realm that lacks it, and an error when no realm has it. An empty id selects nothing (the command refuses an empty value before it connects).
 * @returns {Promise<boolean>} False if a realm could not be processed (unless failures are allowed); otherwise true.
 */
export async function configManagerDeleteThemes(
  name?: string,
  realm?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  id?: string,
  keep?: KeepRule
): Promise<boolean> {
  // what the command line names: an id, or a name (an empty name means all themes)
  const selected = id ?? (name || undefined);
  try {
    const named = namedRealm(realm);
    const oneRealm = named !== undefined;
    const realms = oneRealm ? [named] : await realmList();
    const run = new OperationRun({ unit: 'realm', allowFailures });
    // an id that was found in no realm of the run is an error (the id names one theme: not finding it is no result)
    let idFound = false;
    // the one realm that was given does not have the id
    let givenRealmLacksId = false;
    for (const currentRealm of realms) {
      if (
        currentRealm === '/' &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      ) {
        continue;
      }
      state.setRealm(currentRealm);
      try {
        const themes = dryRun
          ? id !== undefined
            ? [await readTheme(id)]
            : name
              ? [await readThemeByName(name)]
              : withoutKept(
                  await readThemes(),
                  'theme',
                  keep,
                  (theme) => ({ id: theme._id, name: theme.name }),
                  ` in realm '${currentRealm}'`
                )
          : id !== undefined
            ? [await deleteTheme(id)]
            : name
              ? [await deleteThemeByName(name)]
              : await deleteThemes(currentRealm);
        if (themes.length === 0) {
          printMessage(
            `No themes found to delete in realm '${currentRealm}'.`,
            'warn'
          );
          run.recordSuccess();
          continue;
        }
        for (const theme of themes) {
          printMessage(
            `${dryRun ? 'Dry run: ' : ''}Deleting theme '${theme.name}' in realm '${currentRealm}'`
          );
        }
        if (id !== undefined) idFound = true;
        run.recordSuccess();
      } catch (error) {
        if (isNothingToDelete(error) && (selected === undefined || !oneRealm)) {
          printMessage(
            selected !== undefined
              ? `Theme ${id !== undefined ? 'with id ' : ''}'${selected}' not found in realm '${currentRealm}'.`
              : `No themes found to delete in realm '${currentRealm}'.`,
            'warn'
          );
          run.recordSuccess();
          continue;
        }
        if (id !== undefined && isNothingToDelete(error)) {
          // the id names one theme, so a realm that was given and lacks it is no operation that allowFailures could let pass
          printError(error, `Error deleting themes in realm '${currentRealm}'`);
          givenRealmLacksId = true;
          continue;
        }
        printError(error, `Error deleting themes in realm '${currentRealm}'`);
        run.recordFailure(currentRealm, causeOf(error));
      }
    }
    // a realm that failed or that was given has said why already
    const idMissing =
      id !== undefined && !idFound && !givenRealmLacksId && !run.hasFailures;
    if (idMissing) {
      printMessage(`Theme with id '${id}' not found in any realm.`, 'error');
    }
    return run.finish() && !idMissing && !givenRealmLacksId;
  } catch (error) {
    printError(error);
    return false;
  }
}
