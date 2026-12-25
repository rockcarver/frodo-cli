import {
  frodo,
  state,
  type FileSetReader,
  type ObjectSelector,
  type PullResult,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { fileFilter, realmList } from '../../utils/configtree/FrConfig';
import { realmFolderOf } from '../../utils/ConfigTreePath';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../FileSetRuns';
import {
  nothingSeenOfFiles,
  readerOfFiles,
  type FilesSeen,
} from '../FlatFileNarrowing';
import {
  asObject,
  leftAloneWords,
  textOf,
  withoutNotOfType,
  type JsonObject,
} from '../ObjectFolderNarrowing';
import {
  holdsText,
  mayHaveFailedTheNamed,
  nothingSeenOfSelection,
  selectionOutcomes,
  withoutNotFound,
  type SelectionSeen,
} from '../SelectedObjects';

const { DEFAULT_REALM_KEY, CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;
const { readScripts, deleteScript } = frodo.script;

/**
 * The realm that a command names, or undefined for every realm (the default realm key is no name).
 * @param {string} realm the realm that the command line gives
 * @returns {string | undefined} the realm, or undefined for every realm
 */
const namedRealm = (realm?: string): string | undefined =>
  realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;

/**
 * The realm that a push of the scripts means by the name `root`: the root realm (`/`), as the push has always read it, because
 * the folder of the root realm is `realms/root`. A pull takes `root` for a realm of that name.
 * @param {string | undefined} realm the realm that the command names
 * @returns {string | undefined} the realm, with `root` read as `/`
 */
const rootRealmNamedRoot = (realm: string | undefined): string | undefined =>
  realm === 'root' ? '/' : realm;

/** The folder of the configuration files of the scripts of one realm in the file set of the library. */
const CONFIGS_OF_A_REALM = /^realms\/([\s\S]+)\/scripts\/scripts-config$/;

/**
 * What a pull gave, without the folders that have no file to hold: a realm without a script makes no folder, as the pull has
 * always done (the library lists the folders of every realm that it read as owned, for a caller that cleans them).
 * @param {PullResult} pulled what a pull gave
 * @returns {PullResult} the same findings and files, and the folders that have a file below them
 */
function withoutFoldersWithoutFiles(pulled: PullResult): PullResult {
  return {
    fileSet: {
      files: pulled.fileSet.files,
      ownedFolders: pulled.fileSet.ownedFolders.filter((folder) =>
        pulled.fileSet.files.some((file) => file.path.startsWith(`${folder}/`))
      ),
    },
    findings: pulled.findings,
  };
}

/**
 * Export scripts in config-manager format: one file for each script, `realms/<realm>/scripts/scripts-config/<id>.json`, and one
 * for its text, `realms/<realm>/scripts/scripts-content/<context>/<name>.js`.
 *
 * The pull is the library's file-set function (`pullScriptsConfig`), run through `pullIntoFolder` of `src/ops/FileSetRuns.ts` as the
 * other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The library takes the realm and the selector of a script by name, by id or by
 * prefix, reads the list of the realm and gives the files and the findings of the scripts that were asked for. Every file is one
 * operation of an {@link OperationRun}: one that cannot be written is printed and named in one summary, and the others are still
 * written. The progress line and the closing line are the ones that the command always had.
 * @param {string[]} prefixes optional prefixes array; if not empty, will look only for scripts that start with the prefixes
 * @param {string} realm Designates the specific realm to pull from
 * @param {string} name only exports specifically named script
 * @param {boolean} allowFailures True to succeed although some files could not be written or some realms could not be read (the failures are still summarised)
 * @param {string} id only exports the script with this id (`_id`); an empty id selects nothing, so it is not found (the command refuses an empty value before it connects). Needs a single realm, like a name; the id is looked for in the list that an export of all scripts reads, so no other request is made.
 * @returns {Promise<boolean>} True if export was successful. A file or a realm that cannot be exported does not stop the others; the result is false if any failed, unless failures are allowed. These fail the command whatever the option says: a named script (by name or by id) that no file of the pull holds (nobody has it, it is not a JavaScript script, the library refuses it, or the realm that it is looked for in cannot be read), and a list of realms that cannot be read.
 */
export async function configManagerExportScripts(
  prefixes: string[] = [],
  realm?: string,
  name?: string,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  // what the command line names: an id, or a name (an empty name means all scripts)
  const asked = id !== undefined || !!name;
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Exporting scripts...'
  );
  try {
    let realmToPull = namedRealm(realm);
    if (asked && realmToPull === undefined) {
      const realms = await realmList();
      if (realms.length !== 1) {
        stopProgressIndicator(
          indicatorId,
          'Error: for a named script, specify a single realm',
          'fail'
        );
        return false;
      }
      realmToPull = realms[0];
    }
    const shown = printable(id ?? name ?? '');
    if (
      asked &&
      realmToPull === '/' &&
      state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
    ) {
      printMessage(
        `The root realm of a Cloud tenant has no scripts: nothing to pull for '${shown}'.`,
        'warn'
      );
      stopProgressIndicator(
        indicatorId,
        'Finished exporting scripts.',
        'success'
      );
      return true;
    }
    // the folder of the realm: a finding about a script has `<folder>/<id>` for its id
    let folder: string | undefined;
    try {
      folder =
        realmToPull === undefined ? undefined : realmFolderOf(realmToPull);
    } catch {
      // the realm is no name of a folder: the library says so in a finding of its own
      folder = undefined;
    }
    // the script or the scripts that the command line selects; an empty prefix is every script
    const select: ObjectSelector | undefined =
      id !== undefined
        ? { id }
        : name
          ? { name }
          : prefixes.length > 0 && !prefixes.includes('')
            ? { prefixes: [...prefixes] }
            : undefined;
    // the library is asked first: the run that counts the failures must know which of them no option forgives, to say so (a pull
    // that throws is printed by the catch below and fails whatever --allow-failures says). An empty id selects nothing.
    const result: PullResult =
      id === ''
        ? { fileSet: { files: [], ownedFolders: [] }, findings: [] }
        : await frodo.script.pullScriptsConfig(realmToPull, select);
    // a script that is not JavaScript is no file of the set: the id that was named says so in the words that it always had
    const notJavaScript =
      id !== undefined &&
      result.findings.some(
        (finding) =>
          finding.kind === 'not-of-type' && finding.id === `${folder}/${id}`
      );
    // the list of realms cannot be read: nothing can be pulled, whatever the option says
    const unlistable =
      realmToPull === undefined &&
      result.findings.some(
        (finding) => finding.kind === 'unreadable' && finding.id === 'realms'
      );
    let wanted = withoutNotOfType(result);
    if (asked && select !== undefined) {
      wanted = withoutNotFound(wanted, select, folder);
    }
    const notPulled = asked && wanted.fileSet.files.length === 0;
    // what a finding says (a realm that cannot be read, a script that is refused) is said by the run: nothing else was found
    const addressed =
      !asked ||
      notJavaScript ||
      !notPulled ||
      wanted.findings.some((finding) => finding.kind !== 'notice');
    // what no option forgives is not forgiven by the run either: its summary does not say that the exit code stays 0
    const unforgiven = notPulled || unlistable;
    const run = new OperationRun({
      unit: 'file',
      // nor is anything of a script that was asked for by its id or name
      allowFailures: allowFailures && !unforgiven && id === undefined && !name,
    });
    const pulled = await pullIntoFolder(
      async () => withoutFoldersWithoutFiles(wanted),
      'scripts',
      run
    );
    // what no option forgives: a named script that no file holds (it is of another language, nobody has it, the library refused
    // it, or the realm that it is looked for in cannot be read), and a list of realms that cannot be read
    if (notJavaScript) {
      printMessage(
        `Script '${shown}' is not a JavaScript script and cannot be exported.`,
        'error'
      );
    } else if (!addressed) {
      printMessage(
        id !== undefined
          ? `Script with id '${shown}' not found in realm '${printable(realmToPull ?? '')}'.`
          : `Script '${shown}' not found in realm '${printable(realmToPull ?? '')}'.`,
        'error'
      );
    }
    const failed = pulled === undefined || run.hasFailures || unforgiven;
    stopProgressIndicator(
      indicatorId,
      failed
        ? 'Finished exporting scripts with errors.'
        : 'Finished exporting scripts.',
      failed ? 'fail' : 'success'
    );
    // a pull that threw is printed by the runner and fails whatever --allow-failures says
    if (pulled === undefined) return false;
    return run.finish() && !unforgiven;
  } catch (error) {
    stopProgressIndicator(indicatorId, 'Error exporting scripts.', 'fail');
    printError(error, 'Error exporting scripts.');
    return false;
  }
}

/** What the reader of a push saw of the folder of the configurations of one realm. */
interface FolderSeen {
  /** The name of the folder of the realm below `realms`. */
  realmFolder: string;
  /** What the reader met in the folder. */
  seen: FilesSeen;
}

/**
 * The reader that a push of the scripts is given: for the folder of the configurations of each realm that the library lists, the
 * reader of the working directory, with what it met kept in a record of its own. The library selects the script that was named,
 * so the reader leaves out only the files that the filter of the files does not keep, and refuses a file of the named script (of
 * any script, when none is named) whose id another file holds too. The text of a script is read through the reader of the
 * working directory as it is.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {((configuration: JsonObject) => boolean) | undefined} listed says for the configuration of a script whether the filter of the files keeps it
 * @param {((configuration: JsonObject) => boolean) | undefined} isNamed says for the configuration of a script whether it is the script that was named
 * @param {SelectionSeen} selection where the reader tells which files hold the named script and which another one
 * @param {FolderSeen[]} seen where a record of each folder that was listed is put
 * @returns {FileSetReader} the reader for the library
 */
function readerOfScripts(
  reader: FileSetReader,
  listed: ((configuration: JsonObject) => boolean) | undefined,
  isNamed: ((configuration: JsonObject) => boolean) | undefined,
  selection: SelectionSeen,
  seen: FolderSeen[]
): FileSetReader {
  const folders = new Map<string, FileSetReader>();
  const choose =
    listed === undefined && isNamed === undefined
      ? undefined
      : (configuration: JsonObject) => {
          const keep = listed?.(configuration) ?? true;
          return { keep, found: keep && (isNamed?.(configuration) ?? false) };
        };
  return {
    readFile: (filePath) =>
      (
        folders.get(filePath.slice(0, filePath.lastIndexOf('/'))) ?? reader
      ).readFile(filePath),
    listDirectory: async (listing) => {
      const match = CONFIGS_OF_A_REALM.exec(listing);
      if (match === null) return reader.listDirectory(listing);
      const met = { ...nothingSeenOfFiles(), ...selection };
      seen.push({ realmFolder: match[1], seen: met });
      const scoped = readerOfFiles(
        reader,
        listing,
        choose,
        met,
        pushSurroundings().fill,
        {
          refusesSharedId: isNamed,
          directoryNamedLikeAFileFails: true,
        }
      );
      folders.set(listing, scoped);
      return scoped.listDirectory(listing);
    },
  };
}

/**
 * Import scripts in fr-config-manager format.
 *
 * The push is the library's file-set function (`pushScriptsConfig`), run through `pushIntoFolder` of `src/ops/FileSetRuns.ts` as
 * the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The library takes the realm and the selector of a script by name or by id,
 * reads every file of the folder of the configurations of each realm and writes the script that was asked for: the id of a script
 * is the `_id` that its file holds, never the name of the file. A file that cannot be used and holds no script that was asked for
 * is left alone when the script was found in another file, and fails otherwise. The library has no filter of the files, so the
 * command keeps it (`--filenameFilter`), and it refuses a file of a script whose id another file holds too, which the library
 * would push. Every script is one operation of an {@link OperationRun}, and one summary names the ones that failed. The words of
 * four failures that the library does not report are the command's own, and none of them is forgiven by `--allow-failures`: a
 * tree without the folder `realms`, a named realm whose folder of the configurations is missing (a folder that is a link that
 * leads nowhere is a failure of the realm among the others, which the option forgives), a script that is named and in no file,
 * and a named script without one realm to look in.
 * @param {string} realm option to determine which realm to import (the name `root` is the root realm)
 * @param {string} name option to import a specific script by name
 * @param {string} filenameFilter option to filter imported scripts by the file that holds their text
 * @param {boolean} allowFailures True to succeed although some scripts could not be imported (the failures are still summarised)
 * @param {string} id option to import the script with this id (`_id` of its config file) instead of a name. Needs a single realm, like a name; an empty id selects nothing, so it is not found (the command refuses an empty value before it connects).
 * @returns {Promise<boolean>} True if Import was successful. A script that cannot be imported does not stop the others; the result is false if any failed, unless failures are allowed. A named script (by name or by id) that is not in the config folder, a named realm whose script config folder is missing (not one that is a link that leads nowhere), and a config folder without a realms folder fail the command whatever the option says; a realm folder without script config is skipped with a warning.
 */
export async function configManagerImportScripts(
  realm?: string,
  name?: string,
  filenameFilter?: string,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  // what the command line names: an id (an empty id selects nothing), or a name (an empty name means all scripts)
  const asked = id !== undefined || !!name;
  const select: ObjectSelector | undefined =
    id !== undefined ? { id } : name ? { name } : undefined;
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Importing scripts...'
  );
  try {
    const named = rootRealmNamedRoot(namedRealm(realm));
    const workingDirectory = frodo.utils.getWorkingDirectory();
    const run = new OperationRun({
      unit: 'script',
      allowFailures: allowFailures && !asked,
    });
    const seen: FolderSeen[] = [];
    const selection = nothingSeenOfSelection();
    const leftOut: string[] = [];
    let outcomes: PushOutcome[] = [];
    // words of a failure that the library does not report and no option forgives, and the realm that a named script is looked for in
    let stopped: string | undefined;
    let realmOfTheName =
      named === undefined ? '' : named === '/' ? 'root' : named;
    const succeeded = await pushIntoFolder(
      async (folderReader) => {
        // the folder of a realm that is a link out of the tree is one failed realm, and the others are pushed
        const reader = namingLinkedFolders(folderReader, 'realms');
        if (named === undefined) {
          const entries = await reader.listDirectory('realms');
          if (entries === undefined) {
            stopped = `There is no 'realms' folder in '${workingDirectory}', so there are no scripts to push.`;
            return [];
          }
          const realmFolders = entries
            .filter((entry) => entry.isDirectory)
            .map((entry) => entry.name);
          if (asked && realmFolders.length !== 1) {
            stopped = 'For a named script, specify a single realm';
            return [];
          }
          realmOfTheName = realmFolders[0] ?? '';
        }
        // an empty id selects nothing, so nothing is asked of the library
        if (id === '') return [];
        const pushed = await frodo.script.pushScriptsConfig(
          readerOfScripts(
            reader,
            filenameFilter === undefined
              ? undefined
              : (configuration) =>
                  fileFilter(
                    textOf(asObject(configuration.script)?.file),
                    filenameFilter
                  ),
            asked
              ? (configuration) =>
                  id !== undefined
                    ? holdsText(configuration, '_id', id)
                    : holdsText(configuration, 'name', name as string)
              : undefined,
            selection,
            seen
          ),
          named,
          select
        );
        outcomes = asked
          ? selectionOutcomes(pushed, selection, leftOut)
          : pushed;
        return outcomes;
      },
      'scripts',
      run
    );
    if (succeeded === undefined) {
      stopProgressIndicator(indicatorId, 'Error importing scripts', 'fail');
      return false;
    }
    if (stopped !== undefined) {
      stopProgressIndicator(indicatorId, stopped, 'fail');
      return false;
    }
    for (const left of leftOut) {
      printMessage(leftAloneWords(printable(left), 'script'), 'warn');
    }
    let missingNamedConfig = false;
    for (const { realmFolder, seen: met } of seen) {
      if (!met.folderMissing) continue;
      const directory = `${workingDirectory}/realms/${printable(realmFolder)}/scripts/scripts-config`;
      if (named !== undefined) {
        printMessage(
          `No script config defined in realm ${printable(realmFolder)}. Expecting directory ${directory}`,
          'error'
        );
        missingNamedConfig = true;
      } else {
        printMessage(
          `Warning: no script config defined in realm ${printable(realmFolder)}. Expecting directory ${directory}`,
          'warn'
        );
      }
    }
    // a file that could not be read may have been the named one: its failure says so
    const notFound =
      asked &&
      !seen.some((folder) => folder.seen.found) &&
      !missingNamedConfig &&
      !mayHaveFailedTheNamed(outcomes, selection);
    if (notFound) {
      printMessage(
        id !== undefined
          ? `Script with id '${printable(id)}' not found in the script config of realm ${printable(realmOfTheName)}.`
          : `Script "${printable(name ?? '')}" not found in the script config of realm ${printable(realmOfTheName)}.`,
        'error'
      );
    }
    const failed = run.hasFailures || missingNamedConfig || notFound;
    stopProgressIndicator(
      indicatorId,
      failed
        ? 'Finished importing scripts with errors.'
        : 'Finished importing scripts.',
      failed ? 'fail' : 'success'
    );
    // a named realm whose script config folder is missing, or a named script that is in no file, is not an operation that failed
    // among others: it fails the command whatever --allow-failures says
    return run.finish() && !missingNamedConfig && !notFound;
  } catch (error) {
    stopProgressIndicator(indicatorId, 'Error importing scripts', 'fail');
    printError(error, 'Error importing scripts.');
    return false;
  }
}

/**
 * Delete scripts using config-manager selection rules. Default scripts are
 * never deleted: AM refuses to delete them, and the library's own delete-all
 * leaves them alone too.
 * @param {string[]} prefixes Optional name prefixes. Ignored when name is provided.
 * @param {string} realm Optional realm to process. If omitted, uses the configured realm list.
 * @param {string} name Optional exact name of a script to delete.
 * @param {boolean} dryRun Preview matching scripts without deleting them. For unnamed previews, show counts by context.
 * @param {boolean} allowFailures True to succeed although some scripts could not be deleted (the failures are still summarised)
 * @param {string} id Optional id (`_id`) of the one script to delete instead of a name (needs a single realm too, and the prefixes are ignored, as for a name). The id is looked for in the list of scripts that a delete of all reads, so no other request is made. An empty id selects nothing, so it is not found (the command refuses an empty value before it connects); an id that no script has fails the command, and so does the id of a default script.
 * @returns {Promise<boolean>} True if the operation succeeds, otherwise false. A script that cannot be deleted does not stop the others; the result is false if any failed, unless failures are allowed. A realm whose scripts cannot be read ends the run.
 */
export async function configManagerDeleteScripts(
  prefixes: string[] = [],
  realm?: string,
  name?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  const run = new OperationRun({ unit: 'script', allowFailures });
  // what the command line names: an id, or a name (an empty name means all scripts)
  const selected = id ?? name;
  const named = id !== undefined || !!name;
  const selectedText = id !== undefined ? `id: ${id}` : `name: ${name}`;
  try {
    const realms =
      realm && realm !== DEFAULT_REALM_KEY ? [realm] : await realmList();
    if (named && realms.length !== 1) {
      printMessage(
        `For a script ${id !== undefined ? 'id' : 'name'}, specify a single realm.`,
        'error'
      );
      return false;
    }
    const scriptCountsByContext = new Map<string, number>();
    let eligible = 0;
    for (const currentRealm of realms) {
      if (
        currentRealm === '/' &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      ) {
        continue;
      }
      state.setRealm(currentRealm);
      const scripts = await readScripts();
      const matching = scripts.filter((script) =>
        id !== undefined
          ? script._id === id
          : name
            ? script.name === name
            : script.language === 'JAVASCRIPT' &&
              (prefixes.length === 0 ||
                prefixes.some((prefix) => script.name.startsWith(prefix)))
      );
      if (named && matching.length !== 1) {
        printMessage(
          matching.length === 0
            ? `No script found with ${selectedText}`
            : `Multiple scripts found with ${selectedText}`,
          'error'
        );
        return false;
      }
      if (named && matching[0].default) {
        printMessage(
          `Script ${selected} is a default script and cannot be deleted.`,
          'error'
        );
        return false;
      }
      const eligibleScripts = matching
        .filter((script) => !script.default)
        .sort((a, b) => a.context.localeCompare(b.context));
      eligible += eligibleScripts.length;
      for (const script of eligibleScripts) {
        const label = `${script.name} (${script._id}) in realm ${currentRealm}`;
        if (dryRun) {
          printMessage(`Dry run: Deleting script ${label}`);
          const count = scriptCountsByContext.get(script.context) ?? 0;
          scriptCountsByContext.set(script.context, count + 1);
          continue;
        }
        try {
          await deleteScript(script._id);
          printMessage(`Successfully deleted script ${label}`);
          run.recordSuccess();
        } catch (error) {
          printError(error, `Failed to delete script ${label}`);
          run.recordFailure(
            `${script.name} in realm ${currentRealm}`,
            causeOf(error)
          );
        }
      }
    }
    if (eligible === 0) {
      printMessage('No scripts found to delete.');
    } else if (dryRun && !named) {
      let summary = '--- Scripts Deletion Summary by Type ---';
      for (const [context, count] of scriptCountsByContext) {
        summary += `\n- ${context}: ${count}`;
      }
      printMessage(summary);
    }
    return run.finish();
  } catch (error) {
    printError(error, 'Error deleting scripts.');
    // what failed before the read that failed is still summarised
    run.finish();
    return false;
  }
}
