/**
 * The type-independent parts of a config-manager kind that works with one agent type under
 * `realms/<realm>/realm-config/agents/<AgentType>/<id>.json`: the commands `oauth-cimd-profiles`,
 * `oauth-issuers`, `oauth-software-publishers` and `aiagents`, and any later one of the same shape.
 *
 * This module is in `src/ops` and not in the deprecated `src/configManagerOps/` layer, on purpose:
 * decision records 0023 and 0024 (deprecated) and the accepted record 0042 say that new
 * config-manager code is built library first and wrapped in `src/ops`, and the skill
 * `add-a-cli-command` says the same. A command passes the library's file-set functions of its type
 * ({@link pullAgentKindFileSet} and {@link pushAgentKindFileSet} run them), so the rules of the family
 * are written once:
 * - a realm, a name and the root realm of a Cloud tenant are handled the same way in every kind;
 * - every object is one operation of an {@link OperationRun} (decision record 0040), and what the
 *   command line names must exist whatever `--allow-failures` says (decision record 0041).
 */
import {
  frodo,
  FrodoError,
  state,
  type FileSetReader,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../utils/advice/ErrorCause';
import { realmList } from '../utils/configtree/FrConfig';
import { fsFileSetReader } from '../utils/configtree/FsFileSetReader';
import { fileNameOf, realmFolderOf } from '../utils/ConfigTreePath';
import { refuseListedId } from '../utils/ListedId';
import { withoutKept, type KeepRule } from '../utils/operation/KeptItems';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import {
  printError,
  printMessage,
  verboseMessage,
} from '../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullToFolder,
  pushFromFolder,
} from './FileSetRuns';

const { DEFAULT_REALM_KEY, CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;
const { readJsonFile, getFilePath, getWorkingDirectory } = frodo.utils;

/** What a kind is called, in the words of its messages. */
export interface AgentKindSpec {
  /** The agent type, which is also the name of the folder of its files. */
  agentType: string;
  /** One object, for the messages: `CIMD profile`. */
  label: string;
  /** Several objects, for the messages: `CIMD profiles`. */
  plural: string;
}

/** The overrides file of a kind: for each realm the objects that get overrides. */
export type KindOverrides = Record<
  string,
  { id: string; overrides?: Record<string, unknown> }[]
>;

/**
 * The realm that a realm folder of a tree stands for.
 * @param {string} realmDir the folder name
 * @returns {string} the realm, as the state names it
 */
export const realmOfDir = (realmDir: string): string =>
  realmDir === 'root' ? '/' : realmDir;

/**
 * The path of the file of one object, relative to the working directory.
 * @param {string} agentType the agent type, which names the folder
 * @param {string} realm the realm, as the state names it
 * @param {string} fileName the file name without the extension
 * @returns {string} `realms/<realm or root>/realm-config/agents/<agentType>/<fileName>.json`
 */
export function agentKindFilePath(
  agentType: string,
  realm: string,
  fileName: string
): string {
  return `realms/${realmFolderOf(realm)}/realm-config/agents/${agentType}/${fileName}.json`;
}

/**
 * The message for the root realm of a Cloud tenant, which has no agents endpoint at all.
 * @param {AgentKindSpec} kind the kind
 * @returns {string} the message
 */
export const rootRealmMessage = (kind: AgentKindSpec): string =>
  `The root realm of an Identity Cloud tenant has no ${kind.plural}.`;

/**
 * The message for a name that needs a realm to look in.
 * @param {AgentKindSpec} kind the kind
 * @returns {string} the message
 */
export const singleRealmMessage = (kind: AgentKindSpec): string =>
  `Error: for a named ${kind.label}, specify a single realm`;

/**
 * Whether the realm that was asked for is the root realm of a Cloud tenant, which the kinds of this
 * family answer with a message and do not visit.
 * @param {string} realm the realm that was given, if any
 * @returns {boolean} true for `/` on Cloud
 */
export function isCloudRootRealm(realm?: string): boolean {
  return (
    realm === '/' && state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
  );
}

/**
 * The realms a command visits: the realm that was given, or every realm of the deployment. The
 * root realm of a Cloud tenant is left out: it has no agents endpoint, and skipping it saves a
 * request that is refused (the same rule as the applications).
 * @param {string} realm the realm that was given; none, or the default key, means every realm
 * @returns {Promise<string[]>} the realms
 */
export async function realmsToVisit(realm?: string): Promise<string[]> {
  const realms =
    realm && realm !== DEFAULT_REALM_KEY ? [realm] : await realmList();
  return state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
    ? realms.filter((r) => r !== '/')
    : realms;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Read the optional overrides file of a kind: `{ "<realm>": [ { "id": "<id>", "overrides": { ... } } ] }`
 * (the shape of the other config files, without the level of the type). The file itself is not
 * resolved for placeholders: its values are written into the pulled files as they are.
 * @param {string} file the path of the file
 * @param {AgentKindSpec} kind the kind, for the message
 * @returns {KindOverrides} the entries of each realm
 * @throws {FrodoError} if the file cannot be read or parsed, or does not have the shape; the message names the file
 */
export function readOverridesFile(
  file: string,
  kind: AgentKindSpec
): KindOverrides {
  const content = readJsonFile(file, false) as unknown;
  const problem = (reason: string) =>
    new FrodoError(
      `The overrides file for ${kind.plural} (${file}) ${reason}. Expected: { "<realm>": [ { "id": "<id>", "overrides": { ... } } ] }`
    );
  if (!isRecord(content)) throw problem('is not a JSON object');
  for (const [realm, entries] of Object.entries(content)) {
    if (!Array.isArray(entries)) {
      throw problem(`has no list for the realm '${realm}'`);
    }
    for (const entry of entries) {
      if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id === '') {
        throw problem(`has an entry in the realm '${realm}' without an id`);
      }
      if (entry.overrides !== undefined && !isRecord(entry.overrides)) {
        throw problem(
          `has an entry '${entry.id}' in the realm '${realm}' whose overrides are not an object`
        );
      }
    }
  }
  return content as KindOverrides;
}

/** The settings of a pull. */
export interface PullSettings {
  name?: string;
  realm?: string;
  /** True for the step of `pull all`: say nothing when there is nothing to export. */
  quiet?: boolean;
  allowFailures?: boolean;
  /** The optional overrides file. */
  overridesFile?: string | null;
}

/**
 * Run one object as an operation of a run, with the reason at the bottom of the error chain in the
 * summary (a library error says what it was doing, "Error deleting alpha realm CIMD profile x", and
 * the reason worth showing is what went wrong underneath).
 * @param {OperationRun} run the run
 * @param {string} label what the operation is called in the summary
 * @param {() => Promise<void> | void} work the work
 * @returns {Promise<boolean>} true if the work succeeded
 */
async function runWithCause(
  run: OperationRun,
  label: string,
  work: () => Promise<void> | void
): Promise<boolean> {
  try {
    await work();
    run.recordSuccess();
    return true;
  } catch (error) {
    printError(error);
    run.recordFailure(label, causeOf(error));
    return false;
  }
}

/** The settings of a push. */
export interface PushSettings {
  name?: string;
  realm?: string;
  allowFailures?: boolean;
  /** Only for {@link pushAgentKindFileSet}: called with the text of each file that the push reads, to warn about its id or content. A warning changes no exit code. */
  inspectFile?: (realm: string, file: string, text: string) => void;
}

/**
 * The pull of the library for one type, as the command of that type gives it to {@link pullAgentKindFileSet}: `pullCimdProfilesConfig` of the
 * library, say, with the arguments in one object.
 */
export type KindPull = (arguments_: {
  /** The one realm to pull; every realm of the deployment when it is left out. */
  realm?: string;
  /** The ids to read, for each realm; nothing else is read. */
  select?: Record<string, string[]>;
  /** The overrides, for each realm. */
  overrides?: KindOverrides;
}) => Promise<PullResult>;

/** The push of the library for one type, as the command of that type gives it to {@link pushAgentKindFileSet}. */
export type KindPush = (
  reader: FileSetReader,
  realm?: string
) => Promise<PushOutcome[]>;

/**
 * Whether a finding is about a realm as a whole: a realm that does not offer the type, the root realm of a Cloud tenant.
 * The id of such a finding is the folder of the realm (or `root`), and the id of a finding about an object is
 * `<realm folder>/<id>`; the folder of a sub-realm holds a slash too, so a notice about one of those is told too,
 * which is never less than it was.
 * @param {PullFinding} finding what the pull found
 * @returns {boolean} true for a notice about a realm
 */
function isRealmNotice(finding: PullFinding): boolean {
  return finding.kind === 'notice' && !(finding.id ?? '').includes('/');
}

/**
 * Export the objects of one agent type of every realm (or one realm, or one object) into the
 * tree, one file per object, through the library's pull of the type and `pullToFolder`: the library
 * reads the realms, names the files and says what it left out, this function says it and writes the files.
 *
 * Every object is one operation of an {@link OperationRun}: an object that cannot be read or
 * written, and a realm whose list cannot be read, are named in one summary and the others are
 * still pulled. A named object that does not exist, a name that needs a realm, and an overrides
 * file that cannot be read fail the command whatever `--allow-failures` says. A realm or a
 * deployment that does not offer the type has nothing to export, which is a notice and not a failure.
 * @param {AgentKindSpec} kind what the kind is called
 * @param {KindPull} pull the pull of the library for the type
 * @param {PullSettings} settings the command line
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function pullAgentKindFileSet(
  kind: AgentKindSpec,
  pull: KindPull,
  {
    name,
    realm,
    quiet = false,
    allowFailures = false,
    overridesFile,
  }: PullSettings
): Promise<boolean> {
  try {
    if (isCloudRootRealm(realm)) {
      if (name) {
        printMessage(rootRealmMessage(kind), 'error');
        return false;
      }
      if (!quiet) printMessage(rootRealmMessage(kind), 'info');
      return true;
    }
    // a name is looked for in one realm: the one that was given, or the only one that the deployment has
    let oneRealm = realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;
    if (name && oneRealm === undefined) {
      const realms = await realmsToVisit(realm);
      if (realms.length !== 1) {
        printMessage(singleRealmMessage(kind), 'error');
        return false;
      }
      oneRealm = realms[0];
    }
    let overrides: KindOverrides | undefined;
    if (overridesFile) {
      try {
        overrides = readOverridesFile(overridesFile, kind);
      } catch (error) {
        // the file is named on the command line: nothing for --allow-failures to allow
        printError(error);
        return false;
      }
    }
    let nothingFound = false;
    const succeeded = await pullToFolder(
      async () => {
        const pulled = await pull({
          realm: oneRealm ?? realm,
          select: name && oneRealm ? { [oneRealm]: [name] } : undefined,
          overrides,
        });
        nothingFound =
          pulled.fileSet.files.length === 0 && pulled.findings.length === 0;
        return quiet
          ? {
              ...pulled,
              findings: pulled.findings.filter(
                (finding) => !isRealmNotice(finding)
              ),
            }
          : pulled;
      },
      kind.plural,
      // the one object that was asked for must be there: nothing for the flag to allow
      { unit: kind.label, allowFailures: name ? false : allowFailures }
    );
    if (succeeded && nothingFound && !quiet) {
      printMessage(`No ${kind.plural} found.`, 'info');
    }
    return succeeded;
  } catch (error) {
    printError(error, `Error pulling ${kind.plural}`);
    return false;
  }
}

/** What the reader of a push saw of the folders of the type. */
interface SeenByPush {
  /** The file that was named was listed. */
  found: boolean;
  /** The push gave its outcomes, and how many. */
  outcomes: number;
  /** The push threw: its error is the whole answer, and nothing is "not found". */
  threw: boolean;
}

/**
 * The reader that a push is given: the reader of the folder, with the folder of the type narrowed to the one file that was
 * named (the file name of that id: a name is an id, never a path: `a/b` is the file `a%2Fb.json`; an id that does not fit in
 * a file name is its shortened name), and each file that is read told to `inspectFile`.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {AgentKindSpec} kind what the agent type is called, which names the folder
 * @param {string | undefined} name the object that was named, or undefined for all
 * @param {SeenByPush} seen where the reader tells what it met
 * @param {PushSettings['inspectFile']} inspectFile what to tell about each file
 * @returns {FileSetReader} the reader for the library
 */
function readerOfKind(
  reader: FileSetReader,
  kind: AgentKindSpec,
  name: string | undefined,
  seen: SeenByPush,
  inspectFile: PushSettings['inspectFile']
): FileSetReader {
  const wanted = name === undefined ? undefined : `${fileNameOf(name)}.json`;
  const folderOfType = new RegExp(
    `^realms/(.+)/realm-config/agents/${kind.agentType.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`
  );
  return {
    readFile: async (filePath) => {
      const text = await reader.readFile(filePath);
      if (inspectFile && text !== undefined) {
        const slash = filePath.lastIndexOf('/');
        const folder = folderOfType.exec(filePath.slice(0, Math.max(slash, 0)));
        if (folder) {
          inspectFile(realmOfDir(folder[1]), filePath.slice(slash + 1), text);
        }
      }
      return text;
    },
    listDirectory: async (folder) => {
      const entries = await reader.listDirectory(folder);
      if (!folderOfType.test(folder)) return entries;
      if (entries === undefined) {
        verboseMessage(`No ${kind.plural} in ${getFilePath(folder)}.`);
        return entries;
      }
      if (wanted === undefined) return entries;
      const kept = entries.filter(
        (entry) => !entry.isDirectory && entry.name === wanted
      );
      if (kept.length > 0) seen.found = true;
      return kept;
    },
  };
}

/**
 * Import the objects of one agent type from the files of the tree, in every realm folder (or one
 * realm, or one file), through the library's push of the type and `pushFromFolder`: the library reads
 * the files, fills the placeholders, refuses what it cannot write and writes the rest, this function says it.
 *
 * Every file is one operation of an {@link OperationRun}: a file that cannot be read or parsed
 * (an unresolved placeholder included), a file that holds no `_id` (the id of an object is the id that
 * its file holds, never read from the name of the file), a second file for an id that an earlier one has (ids are
 * compared ignoring case, because the server holds one object for ids that differ only in case),
 * and an object the library refuses or cannot import are named in one summary, and the
 * other files are still pushed. A realm or a deployment that does not offer the type is skipped
 * with a warning. A missing `realms` folder, a named file that is missing or cannot be read, a
 * name without a single realm and a named realm that does not offer the type fail the command
 * whatever `--allow-failures` says. Nothing is ever deleted.
 * @param {AgentKindSpec} kind what the kind is called
 * @param {KindPush} push the push of the library for the type
 * @param {PushSettings} settings the command line
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function pushAgentKindFileSet(
  kind: AgentKindSpec,
  push: KindPush,
  { name, realm, allowFailures = false, inspectFile }: PushSettings
): Promise<boolean> {
  try {
    if (isCloudRootRealm(realm)) {
      if (name) {
        printMessage(rootRealmMessage(kind), 'error');
        return false;
      }
      printMessage(rootRealmMessage(kind), 'info');
      return true;
    }
    // the folder of a realm that is a link that cannot be followed is listed, so that it fails and is not left out
    const tree = await namingLinkedFolders(
      fsFileSetReader(getWorkingDirectory()),
      'realms'
    ).listDirectory('realms');
    if (tree === undefined) {
      printMessage(
        `There is no 'realms' folder in '${getWorkingDirectory()}', so there are no ${kind.plural} to push.`,
        'error'
      );
      return false;
    }
    const realmsInTree =
      realm && realm !== DEFAULT_REALM_KEY
        ? [realm]
        : tree
            .filter((entry) => entry.isDirectory)
            .map((entry) => realmOfDir(entry.name))
            .sort();
    const realms =
      state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
        ? realmsInTree.filter((r) => r !== '/')
        : realmsInTree;
    if (name && realms.length !== 1) {
      printMessage(singleRealmMessage(kind), 'error');
      return false;
    }

    const seen: SeenByPush = { found: false, outcomes: 0, threw: false };
    const succeeded = await pushFromFolder(
      async (reader) => {
        try {
          const outcomes = await push(
            readerOfKind(
              namingLinkedFolders(reader, 'realms'),
              kind,
              name,
              seen,
              inspectFile
            ),
            name ? realms[0] : realm
          );
          seen.outcomes = outcomes.length;
          // the one file that was named must be pushed: a realm that does not offer the type cannot receive it
          return name
            ? outcomes.map((outcome) =>
                outcome.skipped === undefined
                  ? outcome
                  : {
                      id: outcome.id,
                      error: new FrodoError(
                        `${kind.plural.charAt(0).toUpperCase()}${kind.plural.slice(1)} are not available in realm '${realms[0]}' of this deployment, so '${name}' cannot be pushed.`
                      ),
                    }
              )
            : outcomes;
        } catch (error) {
          seen.threw = true;
          throw error;
        }
      },
      kind.plural,
      // the one file that was asked for must be pushed: nothing for the flag to allow
      { unit: kind.label, allowFailures: name ? false : allowFailures }
    );
    if (seen.threw) return false;
    if (name && !seen.found) {
      printMessage(
        `No ${kind.label} file '${fileNameOf(name)}.json' in ${getFilePath(
          `realms/${realmFolderOf(realms[0])}/realm-config/agents/${kind.agentType}`
        )}.`,
        'error'
      );
      return false;
    }
    if (!name && seen.outcomes === 0) {
      printMessage(
        `No ${kind.label} files found in '${getFilePath('realms')}'.`,
        'info'
      );
    }
    return succeeded;
  } catch (error) {
    printError(error, `Error pushing ${kind.plural}`);
    return false;
  }
}

/** What a kind provides to {@link deleteAgentKind} and {@link showAgentKindDeletePlan}. */
export interface DeleteHooks {
  /** Whether the current realm offers the type. A realm that does not has nothing to delete (with a name it fails). */
  isAvailable?: () => Promise<boolean>;
  /** The objects of the current realm (the state is set to it). A failure is the failure of the realm. */
  list: () => Promise<{ _id?: string }[]>;
  /** Deletes one object by its stored id. */
  remove: (id: string) => Promise<unknown>;
  /** The sentence of the plan that says what a deletion does to whatever depends on the objects. */
  effect: string;
}

/** The settings of a delete. */
export interface DeleteSettings {
  name?: string;
  realm?: string;
  dryRun?: boolean;
  allowFailures?: boolean;
  /** For a delete of all, why an object is kept (a preset): it is named and not deleted. */
  keep?: KeepRule;
}

/** The objects to delete in one realm. */
interface DeleteSelection {
  realm: string;
  realmDir: string;
  ids: string[];
}

/**
 * The message for an id that is given but empty: `-i "$UNSET"` must never mean "all".
 * @param {AgentKindSpec} kind the kind
 * @returns {string} the message
 */
export const emptyNameMessage = (kind: AgentKindSpec): string =>
  `The ${kind.label} id (-i) must not be empty. To delete all ${kind.plural}, use -a.`;

/**
 * Select what a delete (or its plan) works on, the same way for both so that the plan and the
 * deletion cannot disagree: the objects of every realm that offers the type, or the one that was
 * named (matched ignoring case, deleted by its stored id).
 * @param {AgentKindSpec} kind what the kind is called
 * @param {DeleteHooks} hooks what the kind reads
 * @param {DeleteSettings} settings the command line
 * @param {(realmDir: string, error: unknown) => void} onRealmFailure called for a realm whose objects cannot be read, after the error was printed
 * @returns {Promise<{ selections: DeleteSelection[]; namedFailed: boolean } | undefined>} the selection, or undefined if the command cannot go on (the reason has been printed): an empty name, a name without a single realm, or the root realm of a Cloud tenant with a name
 */
async function selectAgentKindToDelete(
  kind: AgentKindSpec,
  hooks: DeleteHooks,
  { name, realm }: DeleteSettings,
  onRealmFailure: (realmDir: string, error: unknown) => void
): Promise<
  | { selections: DeleteSelection[]; namedFailed: boolean; done?: true }
  | undefined
> {
  if (name !== undefined && name.trim() === '') {
    printMessage(emptyNameMessage(kind), 'error');
    return undefined;
  }
  if (isCloudRootRealm(realm)) {
    if (name) {
      printMessage(rootRealmMessage(kind), 'error');
      return undefined;
    }
    printMessage(rootRealmMessage(kind), 'info');
    return { selections: [], namedFailed: false, done: true };
  }
  const realms = await realmsToVisit(realm);
  if (name && realms.length !== 1) {
    printMessage(singleRealmMessage(kind), 'error');
    return undefined;
  }
  const capital = `${kind.label.charAt(0).toUpperCase()}${kind.label.slice(1)}`;
  const selections: DeleteSelection[] = [];
  let namedFailed = false;
  for (const currentRealm of realms) {
    state.setRealm(currentRealm);
    const realmDir = realmFolderOf(currentRealm);
    try {
      if (hooks.isAvailable && !(await hooks.isAvailable())) {
        if (name) {
          printMessage(
            `${kind.plural.charAt(0).toUpperCase()}${kind.plural.slice(1)} are not available in realm '${currentRealm}' of this deployment, so '${name}' cannot be deleted.`,
            'error'
          );
          namedFailed = true;
        } else {
          verboseMessage(
            `${kind.plural} are not available in realm '${currentRealm}' of this deployment.`
          );
        }
        continue;
      }
      const all = (await hooks.list()).filter(
        (item): item is { _id: string } => typeof item._id === 'string'
      );
      // an exact match wins; otherwise the match ignoring case, which must be one object
      // (the servers of some types hold one object for ids that differ only in case, others may not)
      const exact =
        name === undefined ? all : all.filter((item) => item._id === name);
      const chosen =
        name === undefined || exact.length > 0
          ? exact
          : all.filter((item) => item._id.toLowerCase() === name.toLowerCase());
      if (name !== undefined && chosen.length === 0) {
        printMessage(
          `${capital} '${name}' not found in realm '${currentRealm}'.`,
          'error'
        );
        namedFailed = true;
        continue;
      }
      if (name !== undefined && chosen.length > 1) {
        printMessage(
          `${capital} '${name}' matches several ${kind.plural} in realm '${currentRealm}' (${chosen.map((item) => item._id).join(', ')}); use the exact name.`,
          'error'
        );
        namedFailed = true;
        continue;
      }
      selections.push({
        realm: currentRealm,
        realmDir,
        ids: chosen.map((item) => item._id).sort((a, b) => a.localeCompare(b)),
      });
    } catch (error) {
      printError(
        error,
        `Error reading the ${kind.plural} of realm '${currentRealm}'`
      );
      // the one object that was asked for: nothing for the flag to allow
      if (name) namedFailed = true;
      else onRealmFailure(realmDir, error);
    }
  }
  return { selections, namedFailed };
}

/**
 * Delete the objects of one agent type of every realm (or one realm, or one object) from the
 * tenant. The objects are read first, so that the plan, the dry run and the answer "not found" for
 * a name are the same as what a deletion does (the server answers 404 for an object that is
 * gone and for one that never was). Nothing is deleted in a dry run.
 *
 * Every deletion is one operation of an {@link OperationRun}: one that fails, and a realm whose
 * objects cannot be read, are named in one summary and the others are still deleted. A name that
 * is empty, a name without a single realm and a named object that does not exist fail the command
 * whatever `--allow-failures` says. Nothing to delete, when no name was given, is success.
 * @param {AgentKindSpec} kind what the kind is called
 * @param {DeleteHooks} hooks what the kind reads and deletes
 * @param {DeleteSettings} settings the command line
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteAgentKind(
  kind: AgentKindSpec,
  hooks: DeleteHooks,
  { name, realm, dryRun = false, allowFailures = false, keep }: DeleteSettings
): Promise<boolean> {
  const run = new OperationRun({ unit: kind.label, allowFailures });
  try {
    const selected = await selectAgentKindToDelete(
      kind,
      hooks,
      { name, realm },
      (realmDir, error) =>
        run.recordFailure(`realm ${realmDir}`, causeOf(error))
    );
    if (!selected) return false;
    if (selected.done) return true;
    let found = 0;
    for (const { realm: currentRealm, realmDir, ids } of selected.selections) {
      state.setRealm(currentRealm);
      for (const id of withoutKept(
        ids,
        kind.label,
        name === undefined ? keep : undefined,
        (one) => ({ id: one }),
        ` in realm '${printable(realmDir)}'`
      )) {
        found++;
        if (
          refuseListedId({
            run,
            subject: `The ${kind.label}`,
            listedId: id,
            label: `${kind.label} ${printable(realmDir)}/${printable(id)}`,
            where: ` in realm '${printable(realmDir)}'`,
          })
        ) {
          continue;
        }
        if (dryRun) {
          printMessage(`Dry run: Deleting ${kind.label}: ${realmDir}/${id}`);
          continue;
        }
        await runWithCause(run, `${realmDir}/${id}`, async () => {
          await hooks.remove(id);
          printMessage(`Deleted ${kind.label}: ${realmDir}/${id}`);
        });
      }
    }
    if (name === undefined && found === 0 && !run.hasFailures) {
      printMessage(`No ${kind.plural} found to delete.`, 'info');
    }
    return run.finish() && !selected.namedFailed;
  } catch (error) {
    printError(error, `Error deleting ${kind.plural}`);
    if (run.hasFailures) run.finish();
    return false;
  }
}

/**
 * Show what a delete would delete and what that does, without deleting: the question of the
 * bulk-delete guard shows it. It selects exactly as the deletion does.
 * @param {AgentKindSpec} kind what the kind is called
 * @param {DeleteHooks} hooks what the kind reads
 * @param {string} name optional name: only that object
 * @param {string} realm optional realm: only that realm
 * @returns {Promise<boolean>} false, after printing why, if the objects cannot be read
 */
export async function showAgentKindDeletePlan(
  kind: AgentKindSpec,
  hooks: DeleteHooks,
  name?: string,
  realm?: string
): Promise<boolean> {
  try {
    let unreadable = false;
    const selected = await selectAgentKindToDelete(
      kind,
      hooks,
      { name, realm },
      () => {
        unreadable = true;
      }
    );
    if (!selected || selected.namedFailed || unreadable) return false;
    let count = 0;
    for (const { realmDir, ids } of selected.selections) {
      for (const id of ids) {
        count++;
        printMessage(`Dry run: Deleting ${kind.label}: ${realmDir}/${id}`);
      }
    }
    if (count === 0) {
      printMessage(`No ${kind.plural} found to delete.`, 'info');
    } else {
      printMessage(
        `${count} ${count === 1 ? kind.label : kind.plural} would be deleted. ${hooks.effect}`,
        'warn'
      );
    }
    return true;
  } catch (error) {
    printError(error, `Error reading the ${kind.plural} to delete`);
    return false;
  }
}
