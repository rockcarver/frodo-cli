import {
  frodo,
  FrodoError,
  state,
  type FileSetReader,
  type JourneyReference,
  type NodeSkeleton,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type TreeSkeleton,
  type VirtualFileSet,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { realmList } from '../../utils/configtree/FrConfig';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import { fileNameOf } from '../../utils/ConfigTreePath';
import { isUnsentJourneyId } from '../../utils/domain/UnsentJourneyId';
import { listedIdRefusal, refuseListedId } from '../../utils/ListedId';
import {
  unreadableSources,
  type ClearingError,
} from '../../utils/operation/ReferenceDelete';
import { OperationRun } from '../../utils/OperationRun';
import {
  isPlainName,
  PLAIN_NAME_RULE,
  printable,
  shownIdInSingleQuotes,
} from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
} from '../FileSetRuns';
import { idOfPulledFile } from '../FlatFileNarrowing';
import { journeyFoldersOf, journeysOfPaths } from '../JourneyFileSet';
import { printJourneyFindingsHint } from '../JourneyFindingsHint';
import {
  clearJourneyReference,
  describeReference,
  planJourneyDelete,
  referenceLine,
  unlinkJourneyReference,
  type JourneyDeletePlan,
} from '../JourneyReferenceClearing';

const { readJourneys, deleteJourney, deleteJourneys } = frodo.authn.journey;
const { DEFAULT_REALM_KEY, CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

/**
 * The realm that a command names, or undefined for every realm (the default realm key is no name). A slash at the end is no part
 * of the name of a realm: `alpha/` and `alpha//` are the realm `alpha`, as the old commands took them, and the library would take
 * the empty text after the last slash for the name of the realm. A name that is only slashes is the root realm, `/`.
 * @param {string | undefined} realm the realm that the command line gives
 * @returns {string | undefined} the realm, or undefined for every realm
 */
const namedRealm = (realm?: string): string | undefined => {
  if (!realm || realm === DEFAULT_REALM_KEY) return undefined;
  let end = realm.length;
  while (end > 0 && realm[end - 1] === '/') end--;
  return end === 0 ? '/' : realm.slice(0, end);
};

/**
 * The realm that a push of the journeys means by the name `root`: the root realm (`/`), as the push has always read it, because
 * the folder of the root realm is `realms/root`. A pull takes `root` for a realm of that name.
 * @param {string | undefined} realm the realm that the command names
 * @returns {string | undefined} the realm, with `root` read as `/`
 */
const rootRealmNamedRoot = (realm: string | undefined): string | undefined =>
  realm === 'root' ? '/' : realm;

/** What the command passes for the dependencies of a journey: the scripts and the inner journeys, or none (`--no-deps`). */
const dependenciesOf = (dependencies: boolean): ('journeys' | 'scripts')[] =>
  dependencies ? ['journeys', 'scripts'] : [];

// The words of the library that the commands read. The library gives a finding of a pull and an outcome of a push a message and an
// id and no code, and the words are not a promise of the library (the functions are experimental), so each is pinned by a row of
// `ConfigManagerJourneysFakeTenant.test.js` that runs the real library: a reworded message turns that row red.

/** The `unreadable` finding of a realm that was read and has no journey with the id that was named (its id ends with `/<id>`). */
const NO_JOURNEY_IN_REALM = 'the realm has no object with this id';
/** The start of the message of the `unreadable` finding of a realm that could not be read (its id is the folder of the realm). */
const REALM_UNREADABLE = 'the realm could not be read';
/** The id of the `unreadable` finding of the list of realms that could not be read. */
const REALM_LIST = 'realms';

/**
 * The folders of a push whose entries are listed as folders when they are links that cannot be followed, so that they fail: the
 * realms, the journeys of a realm, and the nodes of a journey, where the nodes inside a page node have a folder.
 */
const LINKED_FOLDERS = /^realms(\/[^/]+\/journeys(\/[^/]+\/nodes)?)?$/;
/** A path below the scripts of a realm; the first group is the folder of the realm. */
const BELOW_SCRIPTS = /^realms\/([^/]+)\/scripts(\/|$)/;
/** How the file-set reader starts what it says of a link that it does not follow. */
const LINK_REFUSED = "The link '";
/** The start of the message of the `notice` finding of a journey whose validation found something, or could not be run. */
const VALIDATION_NOTICE = 'its validation ';
/** The error of the outcome of a realm of a push that was given a journey and holds no file of it. */
const NO_FILE_HOLDS_THE_JOURNEY =
  'No file of the realm holds the object that was selected.';
/** The start of the error of the outcome of a journey that needs a script or a journey that no usable file holds. */
const JOURNEY_REQUIRES = 'The journey requires the ';
/** What a person can do about a journey that needs a file that is not in the folder. */
const PULL_THE_DEPENDENCY = 'Pull the dependency too, or push with --no-deps.';
/** The start of the message of a journey that needs a script that no usable file holds. */
const JOURNEY_REQUIRES_A_SCRIPT = `${JOURNEY_REQUIRES}script `;
/** Why the file of a realm that does not hold the journey that was named is no failure of the push, once another realm holds it. */
const LEFT_ALONE_IN_ANOTHER_REALM =
  'the file cannot be used, and the journey that was named is in another realm, so this one is left alone';

/**
 * A member of an object, if the object itself has it as a plain value. A member that only the prototype chain holds, a getter and
 * anything that throws when it is asked (a revoked `Proxy`) cannot be read, and the answer says so: `ok` is false, which is not
 * the same as a member that is not there.
 * @param {unknown} value the object
 * @param {string} key the name of the member
 * @returns {{ ok: boolean; value?: unknown }} whether the object could be asked, and the value (undefined when the object has no such member)
 */
function ownMember(
  value: unknown,
  key: string
): { ok: boolean; value?: unknown } {
  try {
    if (typeof value !== 'object' || value === null) return { ok: false };
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) return { ok: true };
    return 'value' in descriptor
      ? { ok: true, value: descriptor.value }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

/**
 * A text member of an object, if the object itself has it as a plain value (see {@link ownMember}).
 * @param {unknown} value the object
 * @param {string} key the name of the member
 * @returns {string | undefined} the text, or undefined
 */
function ownText(value: unknown, key: string): string | undefined {
  const member = ownMember(value, key);
  return member.ok && typeof member.value === 'string'
    ? member.value
    : undefined;
}

/** What the command says of a finding that the library gave and that cannot be read: it fails the run. */
const UNREADABLE_FINDING = 'the library gave a finding that cannot be read';
/** What the command says of an outcome that the library gave and that cannot be read: it is a failed journey. */
const UNREADABLE_OUTCOME = 'the library gave an outcome that cannot be read';

/**
 * A finding as the plain object that the shared run prints: only the members that it reads, and only when the finding itself holds
 * them as text. A finding that cannot be read (a revoked proxy, a getter that throws, a hole of the list, a member that only the
 * prototype holds) is a failure of its own, so that it is never taken for a journey that was found.
 * @param {unknown} finding what the library gave
 * @returns {PullFinding} the finding to print and to count
 */
function plainFinding(finding: unknown): PullFinding {
  const type = ownText(finding, 'kind');
  const message = ownText(finding, 'message');
  if (type === undefined || message === undefined) {
    return { kind: 'unreadable', message: UNREADABLE_FINDING } as PullFinding;
  }
  const id = ownText(finding, 'id');
  const firstId = ownText(finding, 'firstId');
  return {
    kind: type,
    message,
    ...(id === undefined ? {} : { id }),
    ...(firstId === undefined ? {} : { firstId }),
  } as PullFinding;
}

/**
 * Whether a folder of the file set is there on the disk, looked at through the reader that a push uses (a link that leaves the
 * folder of the set is no folder of the set). A folder that cannot be listed because it is a file, or for another reason, is taken
 * for one that is there: the writer then says what is wrong with it.
 * @param {string} folder the folder, as a path of the file set
 * @returns {Promise<boolean>} true if the folder is there
 */
async function folderIsThere(folder: string): Promise<boolean> {
  try {
    const entries = await fsFileSetReader(
      frodo.utils.getWorkingDirectory()
    ).listDirectory(folder);
    return entries !== undefined;
  } catch {
    return true;
  }
}

/** What the command makes of a pull of the journeys before it writes it. */
type ShapedJourneysPull = {
  /** The files and the folders to clean, and the findings that are left to print. */
  pulled: PullResult;
  /** True when a realm was read that has no journey with the name, and no realm has it: the command says so, once. */
  notFound: boolean;
  /** True when the validation of a journey found something (or could not be run): the command hints at `--verbose`, once. */
  hint: boolean;
  /** True when a realm or the list of realms could not be read: no option forgives it. */
  unforgiven: boolean;
  /** The realms whose folder of journeys `--clean` left alone, because a journey of the realm could not be read: the command says so, once for each. */
  cleanSkipped: string[];
};

/**
 * What a pull of the journeys gave, shaped for the command. The library says things that the command has always said in its own
 * way, and the command keeps them that way:
 * - a realm that was read and has no journey of the name is one finding of the realm; a name that no realm has is the one line
 *   `Journey 'x' not found.`, and a name that another realm has is no finding at all;
 * - the validation of a journey that found something is a notice of the journey, which is not printed as a line: the command hints
 *   once that `--verbose` lists the findings;
 * - a realm, or the list of realms, that could not be read is a failure that `--allow-failures` does not forgive;
 * - the folder of the journeys of a realm that has no journey is made only to be cleaned, and only when it is there (the library
 *   owns every folder of a realm that it read, an empty one too);
 * - `--clean` of a named journey removes the nodes of each journey that is written, as it always did, because a pull of a named
 *   journey owns no folder.
 * @param {PullResult} pulled what the library gave
 * @param {string | undefined} name the journey that was named
 * @param {boolean} clean true when the folders that the set owns are cleaned
 * @returns {Promise<ShapedJourneysPull>} the pull as it is written, and what the command says about it
 */
async function shapedJourneysPull(
  pulled: PullResult,
  name: string | undefined,
  clean: boolean
): Promise<ShapedJourneysPull> {
  const { files, ownedFolders } = pulled.fileSet;
  if (
    !Array.isArray(files) ||
    !Array.isArray(ownedFolders) ||
    !Array.isArray(pulled.findings)
  ) {
    throw new Error('the library gave no list of files, folders and findings');
  }
  const journeys = journeyFoldersOf(files.map((file) => file.path));
  const byPath = new Map(files.map((file) => [file.path, file]));
  const found =
    Boolean(name) &&
    journeys.some((journey) => {
      const tree = byPath.get(journey.treeFile);
      return tree !== undefined && idOfPulledFile(tree) === name;
    });
  let sawNotFound = false;
  let hint = false;
  let unforgiven = false;
  const findings: PullFinding[] = [];
  for (const finding of Array.from(pulled.findings, plainFinding)) {
    const type = finding.kind as string;
    const id = (finding as { id?: string }).id;
    const message = finding.message;
    if (
      name &&
      type === 'unreadable' &&
      message === NO_JOURNEY_IN_REALM &&
      id?.endsWith(`/${name}`)
    ) {
      sawNotFound = true;
      continue;
    }
    if (type === 'notice' && message?.startsWith(VALIDATION_NOTICE)) {
      hint = true;
      continue;
    }
    if (
      type === 'unreadable' &&
      (id === REALM_LIST || message?.startsWith(REALM_UNREADABLE))
    ) {
      unforgiven = true;
    }
    findings.push(finding);
  }
  // with `--clean`, a realm in which a journey could not be read is left alone: the library does not own its folder of journeys then
  const cleanSkipped: string[] = [];
  if (clean && !name) {
    const realmsSeen = new Set(journeys.map((journey) => journey.realmFolder));
    for (const finding of findings) {
      const id = (finding as { id?: string }).id;
      if (
        finding.kind === 'unreadable' &&
        id !== undefined &&
        id !== REALM_LIST &&
        !finding.message.startsWith(REALM_UNREADABLE) &&
        id.includes('/')
      ) {
        realmsSeen.add(id.slice(0, id.lastIndexOf('/')));
      }
    }
    for (const realmFolder of [...realmsSeen].sort()) {
      if (!ownedFolders.includes(`realms/${realmFolder}/journeys`)) {
        cleanSkipped.push(realmFolder);
      }
    }
  }
  const owned = [...ownedFolders];
  if (clean && name) {
    for (const journey of journeys) owned.push(`${journey.folder}/nodes`);
  }
  const kept: string[] = [];
  for (const folder of owned) {
    if (
      files.some((file) => file.path.startsWith(`${folder}/`)) ||
      (clean && (await folderIsThere(folder)))
    ) {
      kept.push(folder);
    }
  }
  const fileSet: VirtualFileSet = { files, ownedFolders: kept };
  return {
    pulled: { fileSet, findings },
    notFound: sawNotFound && !found,
    hint,
    unforgiven,
    cleanSkipped,
  };
}

/**
 * Export journeys in fr-config-manager format: the library's pull of the journeys (`pullJourneys`), run through `pullIntoFolder` of
 * `src/ops/FileSetRuns.ts` as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). Every journey is one operation of an {@link OperationRun}, named
 * `<realm folder>/<journey>`: one that cannot be written, or that the library could not read, is printed and named in one summary,
 * and the others are still written. A realm, or the list of realms, that cannot be read fails the command whatever
 * `allowFailures` says.
 * @param {string} name exports only the specifically named journey and, unless `pullDependencies` is false, the journeys that it needs
 * @param {string} realm exports journeys only in specified realm
 * @param {boolean} pullDependencies true (the default) to export the scripts that the journeys use and, when a journey is named, its inner journeys, false to export the journeys alone
 * @param {boolean} clean if true remove what the folders that the pull owns hold and it did not write: for the journeys of a whole realm, its folder of journeys (only when every journey of the realm was read), for a named journey, the nodes of each journey that is written
 * @param {boolean} allowFailures true to succeed although some journeys could not be exported (the failures are still summarised)
 * @returns {Promise<boolean>} A promise that resolves to false if a journey cannot be exported (unless failures are allowed), a realm cannot be read or the named journey does not exist, true otherwise
 */
export async function configManagerExportJourneys(
  name?: string,
  realm?: string,
  pullDependencies: boolean = true,
  clean: boolean = false,
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    let pulled: PullResult;
    try {
      // the library is asked first: the run that counts the failures must know which of them no option forgives
      pulled = await frodo.authn.journey.pullJourneys(
        namedRealm(realm),
        name ? { id: name } : undefined,
        dependenciesOf(pullDependencies)
      );
    } catch (error) {
      printError(error as Error, 'Error exporting journeys');
      return false;
    }
    const shaped = await shapedJourneysPull(pulled, name, clean);
    const run = new OperationRun({
      unit: 'journey',
      // a named journey is not forgiven, and neither is a script or an inner journey that it needs
      allowFailures: allowFailures && !name && !shaped.unforgiven,
    });
    const written = await pullIntoFolder(
      async () => shaped.pulled,
      'journeys',
      run,
      { objectsOf: journeysOfPaths, othersCountWhenFailed: true },
      { clean }
    );
    for (const realmFolder of shaped.cleanSkipped) {
      printMessage(
        `journeys ${shownIdInSingleQuotes(realmFolder)}: --clean removed nothing from the realm, because a journey of the realm could not be read.`,
        'warn'
      );
    }
    if (shaped.hint && !state.getVerbose()) printJourneyFindingsHint();
    // a pull that threw or a set that could not be written is printed, and fails whatever the option says
    if (written === undefined) return false;
    const succeeded = run.finish() && !shaped.unforgiven;
    // a journey that failed to be read has been reported already
    if (name && shaped.notFound && !run.hasFailures) {
      printMessage(`Journey '${printable(name)}' not found.`, 'error');
      return false;
    }
    return succeeded;
  } catch (error) {
    printError(error as Error, 'Error exporting journeys');
    return false;
  }
}

/** How many errors deep the search for the cause that a journey needs a file goes, and how many errors of a level it looks at. */
const ADVICE_DEPTH = 4;
const ADVICE_BREADTH = 20;

/**
 * The same error with a line of advice after the cause that says that a journey needs a script or a journey that no file holds.
 * That cause is the error itself (the error of a realm is not wrapped) or one of the errors that it wraps, a few levels down (the
 * error of a journey is wrapped by the library: `Error processing <realm>/<id>`, and the cause is what it wraps). The errors on the
 * way are made again with the same message, the same code and the same causes; only members that the errors hold themselves are
 * read, and an error that cannot be read is no such cause.
 * @param {unknown} error the error of an outcome, or one that it wraps
 * @param {(message: string) => string} advice gives the line to add after the message of the cause
 * @param {number} depth how deep the error is below the error of the outcome
 * @returns {FrodoError | undefined} the error with the advice, or undefined when no cause below it says that the journey needs a file
 */
function adviseWhatTheJourneyNeeds(
  error: unknown,
  advice: (message: string) => string,
  depth: number
): FrodoError | undefined {
  try {
    const message = ownText(error, 'message');
    if (message === undefined) return undefined;
    const originals = ownMember(error, 'originalErrors').value;
    const code = ownMember(error, 'code').value;
    const errorCode =
      typeof code === 'string' ? (code as FrodoError['code']) : undefined;
    if (message.startsWith(JOURNEY_REQUIRES)) {
      return new FrodoError(
        `${message}\n${advice(message)}`,
        // the library's own error holds an empty list when it wraps nothing, and its constructor refuses an empty list
        Array.isArray(originals) && originals.length > 0
          ? originals
          : undefined,
        errorCode
      );
    }
    if (depth >= ADVICE_DEPTH || !Array.isArray(originals)) return undefined;
    for (let at = 0; at < Math.min(originals.length, ADVICE_BREADTH); at++) {
      const inner = adviseWhatTheJourneyNeeds(originals[at], advice, depth + 1);
      if (inner !== undefined) {
        const causes = originals.slice();
        causes[at] = inner;
        return new FrodoError(message, causes, errorCode);
      }
    }
  } catch {
    // an error that cannot be read is printed as it is, without the advice
  }
  return undefined;
}

/**
 * The tree file of a folder of a journey that the library could not use, as it names it in an outcome: `realms/<realm folder>/
 * journeys/<folder>/<folder>.json`. The outcome of a journey that was read is named `<realm folder>/<id>` and never ends with `.json`
 * at a path below `realms`.
 * @param {string} id the id of an outcome
 * @returns {boolean} true if the id is the path of the file of a folder that could not be used
 */
const isFileOfUnusableFolder = (id: string): boolean =>
  id.startsWith('realms/') && id.endsWith('.json') && id.includes('/journeys/');

/**
 * Whether a file is in a folder that could be the folder of the journey that was named: a folder that a pull would give the
 * journey, or one that a pull cut and gave a checksum (which any journey can have). The library says the same of a folder whose
 * tree it cannot read: the name of the folder is all that there is to go by.
 * @param {string} file the path of the tree file that could not be used
 * @param {string} name the id of the journey that was named
 * @returns {boolean} true if the file may be the file of the journey that was named
 */
function mayBeFileOfJourney(file: string, name: string): boolean {
  const parts = file.split('/');
  const folder = parts[parts.length - 2];
  if (folder === name || /~[0-9a-f]{8}$/.test(folder)) return true;
  try {
    return folder === fileNameOf(name);
  } catch {
    return true;
  }
}

/**
 * A push that names a journey and no realm looks in every realm folder. The library leaves a file that cannot be used alone, with
 * a warning, when the journey that was named is in another file of the same realm; a realm that does not hold the journey at all
 * cannot tell, so every file of it that cannot be used is a failure there, and a broken file of another journey in another realm
 * failed a push that had pushed the journey that was named. It is no failure of the journey that was named, and the push has
 * always told it so: once a realm holds the journey, a file that cannot be used in a realm that does not is left alone, with a
 * warning. A folder that could be the folder of the journey itself (its name is the name that a pull gives the journey) stays a
 * failure, in whatever realm it is: the journey was named, and a copy of it that cannot be pushed is a copy that failed.
 * @param {PushOutcome[]} outcomes the outcomes, shaped
 * @param {string} name the id of the journey that was named
 * @returns {PushOutcome[]} the outcomes, with the failed files of other journeys in realms that do not hold the journey left alone
 */
function leavingAloneWhatIsNotTheJourney(
  outcomes: PushOutcome[],
  name: string
): PushOutcome[] {
  const ending = `/${name}`;
  const holding: string[] = [];
  for (const outcome of outcomes) {
    if (
      typeof outcome.id === 'string' &&
      outcome.id.endsWith(ending) &&
      outcome.id.length > ending.length &&
      !isFileOfUnusableFolder(outcome.id)
    ) {
      holding.push(outcome.id.slice(0, -ending.length));
    }
  }
  if (holding.length === 0) return outcomes;
  return outcomes.map((outcome) => {
    if (
      !outcome.error ||
      typeof outcome.id !== 'string' ||
      !isFileOfUnusableFolder(outcome.id) ||
      mayBeFileOfJourney(outcome.id, name) ||
      holding.some((realm) =>
        outcome.id.startsWith(`realms/${realm}/journeys/`)
      )
    ) {
      return outcome;
    }
    return { id: outcome.id, skipped: LEFT_ALONE_IN_ANOTHER_REALM };
  });
}

/**
 * The reader of a push of journeys, which keeps what the reader says of a link below the scripts of a realm that it does not
 * follow. The library reads those files for the scripts that the journeys need and drops what it could not read, so a journey
 * that needs one says only that no usable file holds it.
 * @param {FileSetReader} reader the reader of the file set
 * @param {Map<string, Set<string>>} links where the words are kept, for each folder of a realm
 * @returns {FileSetReader} the reader to hand to the library
 */
function keepingLinksOfScripts(
  reader: FileSetReader,
  links: Map<string, Set<string>>
): FileSetReader {
  const keeping = async <T>(setPath: string, read: Promise<T>): Promise<T> => {
    try {
      return await read;
    } catch (error) {
      const realm = BELOW_SCRIPTS.exec(setPath)?.[1];
      const words = ownText(error, 'message');
      if (realm !== undefined && words?.startsWith(LINK_REFUSED)) {
        links.set(realm, (links.get(realm) ?? new Set()).add(words));
      }
      throw error;
    }
  };
  return {
    listDirectory: (setPath) => keeping(setPath, reader.listDirectory(setPath)),
    readFile: (setPath) => keeping(setPath, reader.readFile(setPath)),
  };
}

/**
 * What a push of the journeys gave, shaped for the command, as the command has always told it:
 * - a realm that holds no file of the journey that was named is no failure when another realm pushed it, and when none did the
 *   command says `No journey files found to import.` (the caller says it, for an answer without an outcome);
 * - a file that cannot be used in a realm that does not hold the journey that was named is left alone while another realm holds it;
 * - a journey that needs a script or a journey that no file holds says what to do about it, and a journey that needs a script
 *   names the links among the scripts of its realm that could not be followed instead, since its file may be behind one.
 * @param {PushOutcome[]} outcomes what the library gave
 * @param {boolean} dependencies true when the dependencies are pushed, which can be turned off
 * @param {string} name the id of the journey that was named, if one was
 * @param {Map<string, Set<string>>} linksOfScripts what the reader said of the links below the scripts of each realm
 * @returns {PushOutcome[]} the outcomes to count and print
 */
function shapedJourneyOutcomes(
  outcomes: unknown,
  dependencies: boolean,
  name: string | undefined,
  linksOfScripts: Map<string, Set<string>>
): PushOutcome[] {
  if (!Array.isArray(outcomes)) {
    throw new Error('the library gave no list of outcomes');
  }
  const shaped: PushOutcome[] = [];
  // the list is walked by its index: a hole is an outcome that cannot be read, and is a failure of its own
  for (let index = 0; index < outcomes.length; index++) {
    const outcome: unknown = outcomes[index];
    const id = ownText(outcome, 'id');
    const error = ownMember(outcome, 'error');
    const skipped = ownText(outcome, 'skipped');
    if (!error.ok || id === undefined) {
      shaped.push({
        id: id ?? '(no id)',
        error: new FrodoError(UNREADABLE_OUTCOME),
      });
      continue;
    }
    if (error.value === undefined) {
      shaped.push(skipped === undefined ? { id } : { id, skipped });
      continue;
    }
    if (ownText(error.value, 'message') === NO_FILE_HOLDS_THE_JOURNEY) continue;
    // the library wraps the error of a journey that fails (`Error processing <realm>/<id>`) and holds the cause in the errors that it
    // wraps, where it says what the journey needs: the advice goes after that cause
    // the id of the outcome of a journey is `<realm folder>/<journey id>`
    const links = linksOfScripts.get(id.split('/')[0]);
    const advised = dependencies
      ? adviseWhatTheJourneyNeeds(
          error.value,
          (message) =>
            links && message.startsWith(JOURNEY_REQUIRES_A_SCRIPT)
              ? [...links].join('\n')
              : PULL_THE_DEPENDENCY,
          0
        )
      : undefined;
    if (advised !== undefined) {
      shaped.push({ id, error: advised });
      continue;
    }
    shaped.push({ id, error: error.value as FrodoError });
  }
  return name ? leavingAloneWhatIsNotTheJourney(shaped, name) : shaped;
}

/**
 * Import journeys from fr-config-manager file structure: the library's push of the journeys (`pushJourneys`), run through
 * `pushIntoFolder` of `src/ops/FileSetRuns.ts`. Every journey is imported even when another one failed, and one summary names the
 * failed ones. A journey whose files cannot be used, whose script files or inner journey files are missing, or that the tenant
 * refuses is not imported, and neither is a journey that needs it. A realm that cannot be imported does not stop the others.
 * @param {string} name optional journey name to import
 * @param {string} realm optional realm to import to
 * @param {boolean} dependencies true (the default) to push the scripts that the journeys use and the inner journeys of a journey that is named, false to push the journey alone
 * @param {boolean} validate if true, validate the journeys on import
 * @param {boolean} allowFailures true to succeed although some journeys could not be imported (the failures are still summarised)
 * @returns false if there is no journey to import (no journey files, or the named one does not exist) or a journey or realm cannot be imported (unless failures are allowed), true otherwise
 */
export async function configManagerImportJourneys(
  name?: string,
  realm?: string,
  dependencies: boolean = true,
  validate: boolean = true,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({
    unit: 'journey',
    allowFailures: allowFailures && !name,
  });
  try {
    let nothingToImport = false;
    const linksOfScripts = new Map<string, Set<string>>();
    const pushed = await pushIntoFolder(
      async (reader) => {
        const outcomes = shapedJourneyOutcomes(
          await frodo.authn.journey.pushJourneys(
            keepingLinksOfScripts(
              namingLinkedFolders(reader, LINKED_FOLDERS),
              linksOfScripts
            ),
            rootRealmNamedRoot(namedRealm(realm)),
            name ? { id: name } : undefined,
            dependenciesOf(dependencies),
            validate
          ),
          dependencies,
          name,
          linksOfScripts
        );
        nothingToImport = outcomes.length === 0;
        return outcomes;
      },
      'journeys',
      run
    );
    // a push that threw is printed, and fails whatever the option says
    if (pushed === undefined) return false;
    if (nothingToImport) {
      printMessage('No journey files found to import.', 'error');
      return false;
    }
    return run.finish();
  } catch (error) {
    printError(error as Error, 'Error importing journeys');
    if (run.hasFailures) run.finish();
  }
  return false;
}

/** What a delete of journeys needs to know besides the id, the realm and the dry run. */
export type DeleteJourneysOptions = {
  /** Delete a named journey although other objects still name it: clear them first. */
  force?: boolean;
  /** With `force`: leave the links of the themes as they are. */
  keepLinks?: boolean;
  /** With `dryRun`: the dry run is the plan that is shown before a question, so its text says plan and not dry run. */
  plan?: boolean;
  /** Delete the node artifacts of each journey too (the library's deep delete, for older Access Management versions). */
  deep?: boolean;
};

/** The deletion of one journey or of every journey is one operation of the run, and so is each orphaned node. */
const DELETE_UNIT = 'deletion';

/**
 * Delete one journey by id, or every journey of the realms and then their
 * orphaned nodes. Skips the root realm on Cloud deployments when no journey is
 * named.
 *
 * A named journey is looked up in the list of the realm (an exact, case-sensitive
 * match) and the listed id is what is deleted: the id of the command line is
 * never put into a request, so it cannot be anything but an id. Before it is
 * deleted, the library is asked what still names it. Anything that does, hard or
 * soft, stops the delete, until `force` is given: then the journey is cleared
 * out of the OAuth2 clients, SAML providers and AI agents that name it, removed
 * from the themes that link it (unless `keepLinks`), and deleted; every other
 * holder is left alone and reported.
 *
 * A dry run deletes nothing, orphaned nodes included, and writes nothing: it
 * reads, and says what would be done.
 * @param {string} id Exact journey id. A named delete needs a single realm. An empty id is an error, never "all".
 * @param {string} realm Realm to process. Omit to use every realm, for a delete of all journeys.
 * @param {boolean} dryRun Show what would be done without doing any of it.
 * @param {boolean} allowFailures Keep the result true when a deletion failed. Neither a named journey that does not exist, nor a refusal because something still names it, nor a failed clearing is a failure that it can turn into success.
 * @param {DeleteJourneysOptions} options `force` and `keepLinks`, for a named delete, `plan`, and `deep`.
 * @returns {Promise<boolean>} False if the arguments are refused, the realms cannot be listed, a named journey is not in the realm or is still named by something and `force` was not given, a clearing failed, or, unless failures are allowed, a deletion failed. Nothing to delete is a success.
 */
export async function configManagerDeleteJourneys(
  id?: string,
  realm?: string,
  dryRun = false,
  allowFailures = false,
  {
    force = false,
    keepLinks = false,
    plan = false,
    deep = false,
  }: DeleteJourneysOptions = {}
): Promise<boolean> {
  // "not given" and "given but empty" are different: an empty id must never
  // select every journey
  if (id === '') {
    printMessage(
      'The journey id (-i) must not be empty. To delete all journeys, use -a.',
      'error'
    );
    return false;
  }
  const concreteRealm =
    realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;
  if (id !== undefined && !concreteRealm) {
    printMessage(
      'The -i, --journey-id option requires a realm argument to be specified.',
      'error'
    );
    return false;
  }
  // the realm is set per realm below; the caller (for example the question of
  // the bulk-delete guard, which names the realm) must find it as it was
  const realmBefore = state.getRealm();
  try {
    if (id !== undefined) {
      return await deleteNamedJourney(
        id,
        concreteRealm,
        dryRun,
        allowFailures,
        force,
        keepLinks,
        plan,
        deep
      );
    }
    let realms: string[];
    try {
      realms = concreteRealm ? [concreteRealm] : await realmList();
    } catch (error) {
      printError(error, 'Error reading realms');
      return false;
    }
    return await deleteAllJourneys(realms, dryRun, allowFailures, deep, plan);
  } finally {
    state.setRealm(realmBefore);
  }
}

/** The message of a realm that holds no journey. */
function printNoJourneys(realm: string): void {
  printMessage(`No journeys found to delete in realm '${realm}'.`, 'warn');
}

/** The lines that say what a delete with `--force` does, before it does it. */
function planLines(
  journeyId: string,
  realm: string,
  plan: JourneyDeletePlan,
  lookupFailed = false,
  asPlan = false
): string[] {
  // the plan before a question is not a dry run: it says what is about to be done
  const lines = [
    asPlan
      ? `Plan: journey '${journeyId}' in realm '${realm}' would be deleted.`
      : `Dry run: would delete journey '${journeyId}' in realm '${realm}'.`,
  ];
  const section = (title: string, items: { toString(): string }[]) => {
    if (items.length === 0) return;
    lines.push(`  ${title}`, ...items.map((item) => `    - ${item}`));
  };
  section(
    'Before that, clear the journey in these:',
    plan.clear.map(describeReference)
  );
  section(
    'Before that, remove the journey from the list of journeys of these themes (--keep-links leaves it):',
    plan.removeLinks.map(describeReference)
  );
  section(
    'Keep the link in these themes (--keep-links):',
    plan.kept.map(describeReference)
  );
  section(
    'Leave these alone, they would name a journey that does not exist afterwards:',
    plan.dangling.map(referenceLine)
  );
  if (lookupFailed) {
    // an empty plan is not "nothing names it": the sources could not all be read
    lines.push(
      '  What else names the journey is not known: not every source could be read, so nothing is cleared.'
    );
  } else if (lines.length === 1) {
    lines.push(
      asPlan
        ? '  Nothing else names the journey: no other object is changed.'
        : '  nothing else names the journey.'
    );
  }
  return lines;
}

/** What still names the journey, one line each, for a message. */
function namedByLines(references: JourneyReference[]): string[] {
  return references.map((reference) => `  - ${referenceLine(reference)}`);
}

/**
 * Asks the library what names a journey. A lookup that cannot read every source
 * fails closed (it never answers from a part of the sources), and so does this.
 * @param {string} journeyId the journey
 * @returns {Promise<{ references?: JourneyReference[]; unreadable?: string[] }>} the references, or one line for each source that could not be read
 */
async function lookUpReferences(
  journeyId: string
): Promise<{ references?: JourneyReference[]; unreadable?: string[] }> {
  try {
    return {
      references: await frodo.authn.journey.findJourneyReferences(journeyId),
    };
  } catch (error) {
    return { unreadable: unreadableSources(error) };
  }
}

/**
 * Delete one journey of one realm. See {@link configManagerDeleteJourneys}.
 * @param {string} id the id of the command line
 * @param {string} realm the realm
 * @param {boolean} dryRun show what would be done
 * @param {boolean} allowFailures keep the result true when the delete failed
 * @param {boolean} force go ahead although something names the journey
 * @param {boolean} keepLinks leave the links of the themes
 * @param {boolean} asPlan the dry run is the plan shown before a question
 * @param {boolean} deep delete the node artifacts of the journey too
 * @returns {Promise<boolean>} true if the command succeeded
 */
async function deleteNamedJourney(
  id: string,
  realm: string,
  dryRun: boolean,
  allowFailures: boolean,
  force: boolean,
  keepLinks: boolean,
  asPlan: boolean,
  deep: boolean
): Promise<boolean> {
  state.setRealm(realm);
  let journeys: TreeSkeleton[];
  try {
    journeys = await readJourneys();
  } catch (error) {
    printError(error, `Error reading the journeys of realm '${realm}'`);
    return false;
  }
  const journey = journeys.find((candidate) => candidate._id === id);
  const { references, unreadable } = await lookUpReferences(id);

  if (!journey) {
    // a named journey that is not there is not an operation that failed among
    // others: it fails the command whatever --allow-failures says
    printMessage(`Journey '${id}' not found in realm '${realm}'.`, 'error');
    if (references && references.length > 0) {
      printMessage(
        `Still named in realm '${realm}':\n${namedByLines(references).join('\n')}` +
          (references.some((reference) => reference.source === 'ai-agent')
            ? '\nAn AI agent that names a journey that does not exist can no longer be updated or deleted. To repair it, create a journey with that name, clear the journey in the AI agent, and delete the journey again.'
            : ''),
        'warn'
      );
    }
    return false;
  }
  // the listed id is what is deleted, never the text that was typed
  const target = journey._id as string;
  if (!isPlainName(target)) {
    // the tenant lists an id that cannot be put into a path as it is: it would name another journey
    // than the one that was listed
    printMessage(
      `Journey ${shownIdInSingleQuotes(target)} is listed in realm '${printable(realm)}' with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`,
      'error'
    );
    return false;
  }

  if (unreadable) {
    printMessage(
      `Cannot tell what still names journey '${target}' in realm '${realm}': these could not be read:\n${unreadable
        .map((line) => `  - ${line}`)
        .join('\n')}`,
      'error'
    );
    if (!force) {
      printMessage(
        'Nothing was deleted. --force deletes the journey without that check.',
        'error'
      );
      return false;
    }
    printMessage(
      `Because --force was given, the journey ${dryRun ? 'would be' : 'is'} deleted without that check: nothing that names it is cleared, and Access Management can still refuse the delete.`,
      'warn'
    );
  }

  const found = references ?? [];
  if (found.length > 0 && !force) {
    printMessage(
      `${dryRun ? 'Dry run: the delete would be refused. ' : ''}Journey '${target}' in realm '${realm}' is still named by:\n${namedByLines(found).join('\n')}\nNothing was deleted. --force deletes it anyway: it clears the journey in OAuth2 clients, SAML providers and AI agents, removes it from the themes (--keep-links leaves them), and leaves every other holder naming a journey that does not exist.`,
      'error'
    );
    return false;
  }

  const plan = planJourneyDelete(found, { keepLinks });
  if (dryRun) {
    printMessage(
      planLines(target, realm, plan, unreadable !== undefined, asPlan).join(
        '\n'
      )
    );
    return true;
  }

  // clear first, then delete: an AI agent that names a journey that is gone can
  // no longer be updated, so nothing is deleted after a clearing that failed
  const run = new OperationRun({ unit: 'step', allowFailures });
  // the holders that were changed and stay so, and the ones whose step failed
  // after it wrote them, so that they may differ from what they were
  const changedHolders: string[] = [];
  const notRestored: string[] = [];
  const stepFailed = (error: unknown, reference: JourneyReference) => {
    if ((error as ClearingError).holderChanged) {
      notRestored.push(describeReference(reference));
    }
  };
  let stepsDone = true;
  for (const reference of plan.clear) {
    const done = await run.run(
      `clear the journey in ${describeReference(reference)}`,
      async () => {
        try {
          const { was } = await clearJourneyReference(reference, target);
          changedHolders.push(describeReference(reference));
          printMessage(
            `Cleared the journey in ${describeReference(reference)} (it held '${was}').`
          );
        } catch (error) {
          stepFailed(error, reference);
          throw error;
        }
      },
      { dependent: true }
    );
    stepsDone &&= done;
  }
  for (const reference of plan.removeLinks) {
    const done = await run.run(
      `remove the journey from ${describeReference(reference)}`,
      async () => {
        try {
          const { was } = await unlinkJourneyReference(reference, target);
          changedHolders.push(describeReference(reference));
          printMessage(
            `Removed journey '${target}' from ${describeReference(reference)} (the list held '${was}').`
          );
        } catch (error) {
          stepFailed(error, reference);
          throw error;
        }
      },
      { dependent: true }
    );
    stepsDone &&= done;
  }
  const deleteStep = `delete journey '${target}'`;
  let deleted = false;
  if (!stepsDone) {
    // a step before it failed and stopped the run: the summary says that the
    // delete was not attempted
    await run.run(deleteStep, () => undefined);
  } else {
    try {
      // the library answers a failed delete with a status that carries the
      // error, and does not throw
      const status = await deleteJourney(target, {
        deep,
        verbose: false,
        progress: false,
      });
      if (status.status !== 'success') {
        throw (
          (status as { error?: FrodoError }).error ??
          new Error(
            `Journey '${target}' in realm '${realm}' could not be deleted.`
          )
        );
      }
      run.recordSuccess();
      deleted = true;
      printMessage(`Deleted journey '${target}' in realm '${realm}'.`);
    } catch (error) {
      printError(error as Error);
      // the summary carries the cause, as the one of a delete of all journeys
      // does. The delete is a step like any other that fails: --allow-failures
      // applies, and the closing text below says what stays changed
      run.recordFailure(deleteStep, causeOf(error));
    }
  }
  if (deleted) {
    if (plan.kept.length > 0) {
      printMessage(
        `Kept the link of the journey in these themes (--keep-links):\n${plan.kept.map((reference) => `  - ${describeReference(reference)}`).join('\n')}`,
        'warn'
      );
    }
    if (plan.dangling.length > 0) {
      printMessage(
        `Left alone, these now name a journey that does not exist:\n${plan.dangling.map((reference) => `  - ${referenceLine(reference)}`).join('\n')}`,
        'warn'
      );
    }
  } else if (stepsDone && force) {
    // the delete itself failed, although everything before it went well: say
    // what still names the journey
    const again = await lookUpReferences(target);
    if (again.references && again.references.length > 0) {
      printMessage(
        `Still named by:\n${namedByLines(again.references).join('\n')}`,
        'warn'
      );
    }
  }
  const succeeded = run.finish();
  if (!deleted && (changedHolders.length > 0 || notRestored.length > 0)) {
    printMessage(
      `Journey '${target}' was not deleted.` +
        (changedHolders.length > 0
          ? `\nChanged before, and they stay changed: ${changedHolders.join('; ')}.`
          : '') +
        (notRestored.length > 0
          ? `\nChanged by the step that failed, and NOT restored: ${notRestored.join('; ')}.`
          : '') +
        `\nTo undo, set the journey '${target}' in each of them again. To finish, run the command again: a holder that was cleared no longer names it.`,
      'warn'
    );
  }
  return succeeded;
}

/**
 * Delete every journey of the realms, then every orphaned node of each realm.
 * See {@link configManagerDeleteJourneys}.
 * @param {string[]} realms the realms
 * @param {boolean} dryRun show what would be deleted
 * @param {boolean} allowFailures keep the result true when a deletion failed
 * @param {boolean} deep delete the node artifacts of each journey too
 * @param {boolean} asPlan the dry run is the plan shown before a question
 * @returns {Promise<boolean>} true if the command succeeded
 */
async function deleteAllJourneys(
  realms: string[],
  dryRun: boolean,
  allowFailures: boolean,
  deep: boolean,
  asPlan: boolean
): Promise<boolean> {
  if (realms.length === 0) {
    printMessage('No realms found to delete journeys from.', 'warn');
    return true;
  }
  const run = new OperationRun({ unit: DELETE_UNIT, allowFailures });
  let journeyCount = 0;
  let orphanCount = 0;
  if (dryRun) {
    printMessage(
      'Dry run: nothing is deleted. A delete of all journeys deletes every journey of the realm, the journeys that the realm uses for login included, and then every orphaned node of the realm, also a node that never belonged to a deleted journey.'
    );
  }
  for (const currentRealm of realms) {
    if (
      currentRealm === '/' &&
      state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
    ) {
      printMessage('The root realm (/) is skipped on a Cloud tenant.');
      continue;
    }
    state.setRealm(currentRealm);
    // one message and one failed item for a journey that is never sent, in the dry run and in the run; the plan before a
    // question says the message and counts no failure: it is complete, so the question follows, and the run counts it
    const refuseJourney = (journeyId: string, name = journeyId): boolean => {
      const listed = {
        subject: 'Journey',
        listedId: journeyId,
        where: ` in realm '${printable(currentRealm)}'`,
      };
      if (!asPlan) {
        return refuseListedId({
          ...listed,
          run,
          label: `journey ${shownIdInSingleQuotes(name)} in realm '${printable(currentRealm)}'`,
        });
      }
      const refusal = listedIdRefusal(listed);
      if (refusal !== undefined) printMessage(refusal, 'error');
      return refusal !== undefined;
    };

    try {
      if (dryRun) {
        const journeys = await readJourneys();
        for (const [index, journey] of journeys.entries()) {
          const journeyId = journey._id as string;
          // an id that is deleted although it is no plain name is planned; an
          // id that is no text is named as the library names it in the run
          if (
            isUnsentJourneyId(journeyId) &&
            refuseJourney(
              journeyId,
              typeof journeyId === 'string'
                ? journeyId
                : `(not text, entry ${index + 1})`
            )
          ) {
            continue;
          }
          printMessage(
            `Dry run: would delete journey '${journeyId}' in realm '${currentRealm}'.`
          );
          run.recordSuccess();
          journeyCount += 1;
        }
        if (journeys.length === 0) printNoJourneys(currentRealm);
      } else {
        // unless `deep` is given: the delete of a journey already takes its nodes with it,
        // and the orphaned nodes that are left are cleaned up below. The library
        // tries every journey and answers with the status of each, a failed one
        // included (it carries the error); it throws only when it cannot list them
        const statuses = await deleteJourneys({ deep, verbose: false });
        for (const [journeyId, status] of Object.entries(statuses)) {
          if (status.status === 'success') {
            printMessage(
              `Deleted journey '${journeyId}' in realm '${currentRealm}'.`
            );
            run.recordSuccess();
            journeyCount += 1;
          } else {
            if (isUnsentJourneyId(journeyId) && refuseJourney(journeyId)) {
              continue;
            }
            const error = (status as { error?: FrodoError }).error;
            printError(
              error ??
                new Error(
                  `Journey '${journeyId}' in realm '${currentRealm}' could not be deleted.`
                )
            );
            run.recordFailure(
              `journey '${journeyId}' in realm '${currentRealm}'`,
              error === undefined ? undefined : causeOf(error)
            );
          }
        }
        if (Object.keys(statuses).length === 0) printNoJourneys(currentRealm);
      }
    } catch (error) {
      printError(
        error,
        `Error deleting the journeys of realm '${currentRealm}'`
      );
      run.recordFailure(
        `the journeys of realm '${currentRealm}'`,
        causeOf(error)
      );
    }

    try {
      const listed = await frodo.authn.node.findOrphanedNodes();
      const describeNode = (node: NodeSkeleton) =>
        `orphaned node '${node._id}' (${node._type._id}${node._type.version ? ` ${node._type.version}` : ''}) in realm '${currentRealm}'`;
      // the library puts the id of a node into the path of the delete as it is: a node whose id is not a plain name is refused
      const orphans = listed.filter(
        (node) =>
          !refuseListedId({
            run,
            subject: 'The orphaned node',
            listedId: node._id,
            label: `orphaned node ${shownIdInSingleQuotes(node._id)} (${printable(node._type._id)}) in realm '${printable(currentRealm)}'`,
            where: ` in realm '${printable(currentRealm)}'`,
          })
      );
      if (listed.length === 0) {
        printMessage(`No orphaned nodes found in realm '${currentRealm}'.`);
      } else if (dryRun) {
        for (const node of orphans) {
          printMessage(`Dry run: would delete ${describeNode(node)}.`);
          // counted as the run counts it, so that both say `N of M failed`
          run.recordSuccess();
        }
        orphanCount += orphans.length;
      } else if (orphans.length > 0) {
        const failed = new Set(
          (
            await frodo.authn.node.removeOrphanedNodes(
              orphans,
              run.resultCallback()
            )
          ).map((node) => node._id)
        );
        for (const node of orphans) {
          if (!failed.has(node._id)) {
            printMessage(`Deleted ${describeNode(node)}.`);
            orphanCount += 1;
          }
        }
      }
    } catch (error) {
      printError(
        error,
        `Error deleting the orphaned nodes of realm '${currentRealm}'`
      );
      run.recordFailure(
        `the orphaned nodes of realm '${currentRealm}'`,
        causeOf(error)
      );
    }
  }

  printMessage('--- Journey deletion summary ---');
  if (dryRun) {
    printMessage(`Journeys that would be deleted: ${journeyCount}`);
    printMessage(
      `Orphaned nodes that would be deleted: ${orphanCount} (only the orphaned nodes that exist now; nodes that the deleted journeys would leave behind are not counted)`
    );
  } else {
    printMessage(`Journeys deleted: ${journeyCount}`);
    printMessage(`Orphaned nodes deleted: ${orphanCount}`);
  }
  return run.finish();
}
