import fs from 'fs';
import {
  frodo,
  state,
  type FileSetReader,
  type PullFinding,
  type PullResult,
  type ScriptSkeleton,
} from '@rockcarver/frodo-lib';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../ops/FileSetRuns';
import {
  nothingSeenOfFiles,
  readerOfFiles,
  type FilesSeen,
} from '../ops/FlatFileNarrowing';
import {
  asObject,
  leftAloneWords,
  textOf,
  unescapedText,
  withoutNotOfType,
  type JsonObject,
} from '../ops/ObjectFolderNarrowing';
import { causeOf } from '../utils/advice/ErrorCause';
import { fileFilter, realmList } from '../utils/configtree/FrConfig';
import {
  encodedName,
  nameInFolder,
  objectFilePath,
  pulledFilePath,
  PulledPaths,
  realmFolderOf,
  referencedFilePath,
} from '../utils/ConfigTreePath';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../utils/terminal/Console';

const {
  getFilePath,
  saveJsonToFile,
  decodeBase64,
  saveTextToFile,
  readJsonFile,
} = frodo.utils;
const { DEFAULT_REALM_KEY, CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;
const { readScripts, updateScript, deleteScript } = frodo.script;

/**
 * Write one script in config-manager format: the configuration as
 * `realms/<realm>/scripts/scripts-config/<id>.json` and the text of the script
 * as `realms/<realm>/scripts/scripts-content/<context>/<name>.js`. Shared by
 * `pull scripts` and by the commands that pull a script because something else
 * (an application) uses it.
 * @param {ScriptSkeleton} script the script, as the library reads it
 * @param {string} realm the realm the script belongs to (`/` is written as `root`)
 * @param {PulledPaths} pulledPaths Optional. The files of this pull, to refuse a script whose file another one replaces on a file system that ignores case
 * @throws {Error} if the realm, the id, the context or the name of the script is not a name that a file can have
 * @throws {FrodoError} if a file cannot be written
 */
export function exportScriptToFiles(
  script: ScriptSkeleton,
  realm: string,
  pulledPaths?: PulledPaths
) {
  const decodedScript = decodeBase64(
    Array.isArray(script.script) ? script.script.join('\n') : script.script
  );
  // the tenant names the realm, the id, the context and the script: each is one name here, never a path
  const realmDir = realmFolderOf(realm);
  if (pulledPaths) pulledPaths.owner = script._id;
  // the name of a script is the start of the name of its content file, which ends with `.js`
  const scriptName = encodedName(script.name, '.js');
  const relScriptPath = `scripts-content/${nameInFolder(script.context)}/${scriptName}.js`;
  const fileObj = { file: relScriptPath };
  const configFile = pulledFilePath(
    `realms/${realmDir}/scripts/scripts-config/${nameInFolder(script._id)}.json`,
    pulledPaths
  );
  const contentFile = pulledFilePath(
    `realms/${realmDir}/scripts/${relScriptPath}`,
    pulledPaths
  );
  saveJsonToFile(
    { ...script, script: fileObj },
    getFilePath(configFile, true),
    false,
    false,
    true
  );
  saveTextToFile(decodedScript, getFilePath(contentFile, true));
}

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

// The narrowing of a pull and of a push reads two things of the library as text: the layout of the file set
// (`realms/<realm folder>/scripts/scripts-config/<name>.json`, and the reference `script.file` that the file holds), and the id of
// a finding about a script (`<realm folder>/<id>`). A finding has an id and a first id only, no realm and no name, and neither
// format is a promise of the library, so a change of either would turn `-n`, `-i` and `-p` into "not found" without a failure
// here: a known coupling, and a finding with a realm and an id of their own would remove it. The realm folder is a path of names
// for a sub-realm (`realms/a/b/scripts/scripts-config`), so it is whatever lies between `realms/` and the last `/scripts/`, any
// character included (a realm name may hold a line or a paragraph separator, which a dot does not match).

/** The configuration file of a script in a file set of a pull: `realms/<realm folder>/scripts/scripts-config/<name>.json`. */
const CONFIG_OF_A_SCRIPT =
  /^(realms\/([\s\S]+)\/scripts)\/scripts-config\/[^/]+\.json$/;

/** The folder of the configuration files of the scripts of one realm in the file set of the library. */
const CONFIGS_OF_A_REALM = /^realms\/([\s\S]+)\/scripts\/scripts-config$/;

/**
 * Whether a finding is about a script, and not about a realm or the list of realms: its id is `<realm folder>/<id>` for a realm
 * that was read (the folder of its configurations is a folder that the set owns). The id of a realm that could not be read, or is
 * no name of a realm, is the realm itself, and a sub-realm is a path (`a/b`) that is not the script `b` of the realm `a`: such a
 * realm is not read, so it has no owned folder to start the id.
 * @param {PullFinding} finding the finding
 * @param {PullResult} pulled what the library gave, with the folders that it owns
 * @returns {boolean} true if the finding is about one script
 */
function isAboutAScript(finding: PullFinding, pulled: PullResult): boolean {
  if (finding.kind === 'unreadable' || finding.id === undefined) return false;
  const id = finding.id;
  return pulled.fileSet.ownedFolders.some((folder) => {
    const realm = CONFIGS_OF_A_REALM.exec(folder)?.[1];
    return realm !== undefined && id.startsWith(`${realm}/`);
  });
}

/**
 * What a pull gave, cut down to the scripts that `wanted` keeps: the configuration file of each, the text that it refers to, the
 * findings about a realm or the list of realms, the findings about a script that was kept (a script whose files are the files of
 * a kept script is refused with a finding that names it), and the findings that `wantedFinding` keeps. The library names the id
 * of a script in a finding and not its name, so a run that selects by name or by prefix cannot tell whose any other finding is:
 * `wantedFinding` says which of them the run keeps, and the others are left out. The folders that the set owns are kept as they are.
 * @param {PullResult} pulled what the library gave for every script
 * @param {(configuration: JsonObject) => boolean} wanted says for the configuration of a script whether the pull keeps it
 * @param {(finding: PullFinding, anyKept: boolean) => boolean} wantedFinding says for another finding about a script whether the pull keeps it, and whether any script is kept
 * @returns {PullResult} the files and the findings that are left
 */
function narrowedScriptsPull(
  pulled: PullResult,
  wanted: (configuration: JsonObject) => boolean,
  wantedFinding: (finding: PullFinding, anyKept: boolean) => boolean
): PullResult {
  const kept = new Set<string>();
  const keptIds = new Set<string>();
  for (const file of pulled.fileSet.files) {
    const match = CONFIG_OF_A_SCRIPT.exec(file.path);
    if (match === null) continue;
    let configuration: JsonObject | undefined;
    try {
      configuration = asObject(JSON.parse(unescapedText(file.content)));
    } catch {
      configuration = undefined;
    }
    if (configuration === undefined || !wanted(configuration)) continue;
    kept.add(file.path);
    keptIds.add(`${match[2]}/${String(configuration._id)}`);
    const reference = asObject(configuration.script)?.file;
    if (typeof reference === 'string') kept.add(`${match[1]}/${reference}`);
  }
  return {
    fileSet: {
      files: pulled.fileSet.files.filter((file) => kept.has(file.path)),
      ownedFolders: pulled.fileSet.ownedFolders,
    },
    findings: pulled.findings.filter(
      (finding) =>
        !isAboutAScript(finding, pulled) ||
        (finding.kind === 'collision' &&
          finding.firstId !== undefined &&
          keptIds.has(finding.firstId)) ||
        wantedFinding(finding, kept.size > 0)
    ),
  };
}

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
 * Whether a name is one that the library refuses for a script: it leaves no name of a file (`..`, a device name of Windows). A
 * finding that the library makes for a script that has such a name carries the id of the script and not its name, so a pull by
 * name can tie a refusal to the name that it was given only when the name itself is refused.
 * @param {string} name the name of a script
 * @returns {boolean} true if a script with this name cannot be written
 */
function isRefusedName(name: string): boolean {
  try {
    encodedName(name, '.js');
    return false;
  } catch {
    return true;
  }
}

/**
 * Export scripts in config-manager format: one file for each script, `realms/<realm>/scripts/scripts-config/<id>.json`, and one
 * for its text, `realms/<realm>/scripts/scripts-content/<context>/<name>.js`.
 *
 * The pull is the library's file-set function (`pullScriptsConfig`), run through `pullIntoFolder` of `src/ops/FileSetRuns.ts` as the
 * other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The library takes the realm and gives every JavaScript script of it, and has
 * no way to name one, so the CLI narrows what the library gives: a pull of a script by name, by id or by prefix reads the list
 * of the realm and keeps the files of the scripts that were asked for (`src/ops/FlatFileNarrowing.ts` does the same for the
 * types with one file for each object). The id of a script is the `_id` that its file holds, never the name of the file.
 * Every file is one operation of an {@link OperationRun}: one that cannot be written is printed and named in one summary, and the
 * others are still written. The progress line and the closing line are the ones that the command always had.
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
    // the library is asked first: the run that counts the failures must know which of them no option forgives, to say so (a pull
    // that throws is printed by the catch below and fails whatever --allow-failures says)
    const result = await frodo.script.pullScriptsConfig(realmToPull);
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
    let addressed = true;
    let notPulled = false;
    if (asked) {
      wanted = narrowedScriptsPull(
        wanted,
        id !== undefined
          ? (configuration) => configuration._id === id
          : (configuration) => configuration.name === name,
        (finding, anyKept) =>
          id !== undefined
            ? finding.id === `${folder}/${id}`
            : // the finding has the id of a script and not its name: it is the named script's only when that name is refused
              !anyKept &&
              isRefusedName(name ?? '') &&
              finding.kind === 'refused'
      );
      notPulled = wanted.fileSet.files.length === 0;
      // what a finding says (a realm that cannot be read, a script that is refused) is said by the run: nothing else was found
      addressed =
        notJavaScript ||
        !notPulled ||
        wanted.findings.some((finding) => finding.kind !== 'notice');
    } else if (prefixes.length > 0) {
      // a refused script may be one that the prefix selects, and the finding has no name to tell: the run reports it
      wanted = narrowedScriptsPull(
        wanted,
        (configuration) =>
          typeof configuration.name === 'string' &&
          prefixes.some((prefix) =>
            (configuration.name as string).startsWith(prefix)
          ),
        (finding) => finding.kind === 'refused' || finding.kind === 'collision'
      );
    }
    // what no option forgives is not forgiven by the run either: its summary does not say that the exit code stays 0
    const unforgiven = notPulled || unlistable;
    const run = new OperationRun({
      unit: 'file',
      allowFailures: allowFailures && !unforgiven,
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

/**
 * Import one script from the files of config-manager format:
 * `realms/<realm>/scripts/scripts-config/<id>.json` and the text it refers to.
 * Shared by the commands that push a script because something else (an
 * application) uses it.
 * @param {string} scriptId the id of the script (the name of its configuration file)
 * @param {string} realm the realm of the script (`/` is read from `root`); it must be the current realm of the state
 * @throws {FrodoError} if the files cannot be read, the name of the script is blank or the script cannot be updated
 */
export async function importScriptFromFiles(
  scriptId: string,
  realm: string
): Promise<void> {
  const realmDir = realm === '/' ? 'root' : realm;
  const importData = readJsonFile(
    getFilePath(
      objectFilePath(`realms/${realmDir}/scripts/scripts-config`, scriptId)
    )
  ) as any;
  if (!importData.name || importData.name.trim() === '') {
    throw new Error(
      `Script ${importData._id} must have a valid (non-blank) name!`
    );
  }
  const fullScriptPath = getFilePath(
    referencedFilePath(`realms/${realmDir}/scripts`, importData.script.file)
  );
  importData.script = fs.readFileSync(fullScriptPath, 'utf8');
  const importedScript = await updateScript(importData._id, importData);
  if (!importedScript) {
    printMessage(`No change in script ${importData.name} - skipping update`);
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
 * reader of the working directory narrowed to the scripts that the push was asked for, with what it met kept in a record of its
 * own, so that a file that cannot be read is left alone only when the script that was named is in the same folder. The text of a
 * script is read through the reader of the working directory as it is.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {((configuration: JsonObject) => { keep: boolean; found: boolean }) | undefined} choose says for the configuration of a script whether the push reads it and whether it is the script that was named
 * @param {boolean} asked true when the push names one script
 * @param {FolderSeen[]} seen where a record of each folder that was listed is put
 * @returns {FileSetReader} the reader for the library
 */
function readerOfScripts(
  reader: FileSetReader,
  choose:
    | ((configuration: JsonObject) => { keep: boolean; found: boolean })
    | undefined,
  asked: boolean,
  seen: FolderSeen[]
): FileSetReader {
  const folders = new Map<string, FileSetReader>();
  return {
    readFile: (filePath) =>
      (
        folders.get(filePath.slice(0, filePath.lastIndexOf('/'))) ?? reader
      ).readFile(filePath),
    listDirectory: async (listed) => {
      const match = CONFIGS_OF_A_REALM.exec(listed);
      if (match === null) return reader.listDirectory(listed);
      const met = nothingSeenOfFiles();
      seen.push({ realmFolder: match[1], seen: met });
      const scoped = readerOfFiles(
        reader,
        listed,
        choose,
        met,
        pushSurroundings().fill,
        {
          named: asked,
          directoryNamedLikeAFileFails: true,
        }
      );
      folders.set(listed, scoped);
      return scoped.listDirectory(listed);
    },
  };
}

/**
 * Import scripts in fr-config-manager format.
 *
 * The push is the library's file-set function (`pushScriptsConfig`), run through `pushIntoFolder` of `src/ops/FileSetRuns.ts` as
 * the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The library takes the realm and reads every file of the folder of the
 * configurations of each realm, and has no way to name a script or to filter the files, so the CLI narrows what the library may
 * read: a push lists the files of the script that was named (by name or by id) and the files that the filter of the files
 * keeps, which goes when the library takes them itself (`src/ops/FlatFileNarrowing.ts`). The id of a script is the `_id` that its
 * file holds, never the name of the file. Every script is one operation of an {@link OperationRun}, and one summary names the
 * ones that failed. The words of four failures that the library does not report are the command's own, and none of them is
 * forgiven by `--allow-failures`: a tree without the folder `realms`, a named realm whose folder of the configurations is missing
 * (a folder that is a link that leads nowhere is a failure of the realm among the others, which the option forgives), a script that
 * is named and in no file, and a named script without one realm to look in.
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
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Importing scripts...'
  );
  try {
    const named = rootRealmNamedRoot(namedRealm(realm));
    const workingDirectory = frodo.utils.getWorkingDirectory();
    const run = new OperationRun({ unit: 'script', allowFailures });
    const seen: FolderSeen[] = [];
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
        return frodo.script.pushScriptsConfig(
          readerOfScripts(
            reader,
            asked || filenameFilter !== undefined
              ? (configuration) => {
                  const listed = fileFilter(
                    textOf(asObject(configuration.script)?.file),
                    filenameFilter
                  );
                  const wanted =
                    id !== undefined
                      ? configuration._id === id
                      : name
                        ? configuration.name === name
                        : true;
                  return {
                    keep: listed && wanted,
                    found: asked && listed && wanted,
                  };
                }
              : undefined,
            asked,
            seen
          ),
          named
        );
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
    for (const left of seen.flatMap((folder) => folder.seen.leftOut)) {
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
      !run.hasFailures;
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
