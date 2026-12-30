import {
  frodo,
  type FileSetReader,
  type FrodoError,
  type PullFinding,
  type PullPage,
  type PullResult,
  type PushOutcome,
  type VirtualFileSet,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../utils/advice/ErrorCause';
import {
  fsFileSetReader,
  isLinkThatCannotBeFollowed,
} from '../utils/configtree/FsFileSetReader';
import {
  fsFileSetWriter,
  type FileSetWriteResult,
} from '../utils/configtree/FsFileSetWriter';
import { OperationRun, type OperationRunOptions } from '../utils/OperationRun';
import { printable, shownIdInSingleQuotes } from '../utils/PlainName';
import { printError, printMessage } from '../utils/terminal/Console';
import { type PushSurroundings } from './ObjectFolderNarrowing';

/**
 * The two functions that carry a configuration type's pull and push of the library to and from the working
 * directory: `pullToFolder` writes what a pull gives, `pushFromFolder` hands a push the folder to read. A type that
 * the library turns into a file set (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md)
 * is one call of each in its two commands and its steps of the commands that run many types.
 *
 * Both return whether the run succeeded and never exit or set the exit code (the command does:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md).
 * A type with one object is one operation: no summary of "N of M" and no `--allow-failures`; a command that runs many
 * operations counts the boolean as one step of its own run
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).
 * A type with a list of objects passes a third argument, the options of an `OperationRun` (`unit`, `allowFailures`):
 * then every object is one operation of its own, one summary of "N of M" names the ones that failed, and
 * `--allow-failures` keeps the answer true for them (a pull or a push that throws fails whatever the option says: there is
 * nothing to count). A push counts one operation for each outcome. A pull of a type whose objects each have a folder
 * (`objectFolder`) counts one operation for each object, however many files the object has: a failed file marks its object
 * once, an object whose files were all written counts once, and a failing finding is an object of its own (the entry that
 * the library left out of the set). A type whose objects are not all below one folder (the journeys of a realm are below
 * `realms/<realm>/journeys/`, and a realm may be a path) says which object a path belongs to ({@link ObjectsOfPaths}).
 * A pull of any other type counts each file. Without the argument nothing of this is done. A pull that is given `clean` removes
 * what the folders that the set owns hold and the set does not list, as the writer does (`FsFileSetWriter`): only when every
 * file and folder of the write succeeded.
 * They take no per-object callback and show no progress: the library reports progress through the indicators that the
 * command framework plugs in. A path is never built from an id here, and an error is printed through `printError`
 * (its message and its causes) and never as an object, because the request of a failed call can hold a value that
 * a placeholder filled in.
 */

/**
 * Prints one finding of a pull as one line: the type, the id as a quoted text that cannot change what a terminal
 * shows, and the message of the library. A notice (`not-of-type` or `notice`) is a warning, everything else an error.
 * @param {PullFinding} finding what the pull found and left out of the file set
 * @param {string} what the type, as a message names it
 */
export function printFinding(finding: PullFinding, what: string): void {
  const subject =
    finding.id === undefined
      ? what
      : `${what} ${shownIdInSingleQuotes(finding.id)}`;
  const keptBy =
    finding.kind === 'collision' && finding.firstId !== undefined
      ? ` (the name is kept by ${shownIdInSingleQuotes(finding.firstId)})`
      : '';
  printMessage(
    `${subject}: ${finding.message}${keptBy}`,
    isNotice(finding) ? 'warn' : 'error'
  );
}

/**
 * Whether a finding is a notice: an entry that is not an object of the type (`not-of-type`), or something that the caller
 * should be told and that is no failure (`notice`: a realm that does not offer the type, the root realm of a Cloud
 * tenant, an entry of the overrides that matched nothing, a key set that was replaced by a variable).
 * @param {PullFinding} finding what the pull found
 * @returns {boolean} true for a notice
 */
function isNotice(finding: PullFinding): boolean {
  return finding.kind === 'not-of-type' || finding.kind === 'notice';
}

/**
 * Whether a finding fails the run. An entry that could not be read, or could not be written to a file, is a failure; a
 * notice is not, because "not applicable" is not a failure
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md,
 * what a failure is).
 * @param {PullFinding} finding what the pull found
 * @returns {boolean} true if the run fails for it
 */
export function failsTheRun(finding: PullFinding): boolean {
  return !isNotice(finding);
}

/**
 * What a finding is called in the summary of a run: its id, written out so that no control or format character is raw.
 * @param {PullFinding} finding what the pull found
 * @returns {string} the id, or a word for an entry that holds none
 */
function nameOfFinding(finding: PullFinding): string {
  return finding.id === undefined ? '(no id)' : printable(finding.id);
}

/**
 * Prints the error of a file that could not be written for a run that is counted. The path of the file is made of the id
 * of an object of the tenant, so each line is written out: no control or format character reaches a terminal raw.
 * @param {FrodoError} error the error that the writer gave for the file
 */
export function printFailedFile(error: FrodoError): void {
  // the lines of the message stay lines: only what is inside a line is written out
  printMessage(
    String(error.getCombinedMessage()).split('\n').map(printable).join('\n'),
    'error'
  );
}

/**
 * What the narrowing of a push needs from the library and the working directory: the fill of the text of a file as the push of
 * a file set fills it (the values of `-E` and `--env-file`), and the test for a link of the working directory that cannot be
 * followed. The fill is the library's own, so that what the narrowing reads is what the push will parse.
 * @returns {PushSurroundings} the fill and the test
 */
export function pushSurroundings(): PushSurroundings {
  return {
    fill: (text) => frodo.utils.fillFileSetPlaceholders(text),
    isLinkThatCannotBeFollowed: (setPath) =>
      isLinkThatCannotBeFollowed(frodo.utils.getWorkingDirectory(), setPath),
  };
}

/**
 * Which object of a pull a path of the file set belongs to, for a type whose objects are not all below one folder (the journeys:
 * `realms/<realm folder>/journeys/<name>/`, and a realm folder may be a path of names). The function is made once for the whole
 * set, so that it can look at every path of the set and not at one path alone (the folder of an object is known by its file).
 */
export interface ObjectsOfPaths {
  /**
   * Makes the function that names the object of a path, for the paths of the set that was written.
   * @param {readonly string[]} paths the path of every file of the set
   * @returns {(path: string) => string | undefined} the name of the object that a path (of a file, or of a folder that failed) belongs to, or undefined when it belongs to none
   */
  objectsOf(paths: readonly string[]): (path: string) => string | undefined;
  /**
   * True when a path that belongs to no object is counted only when it failed (the files of the scripts that a journey needs
   * belong to no journey: a script that was written is no journey in "N of M journeys", a script that failed is a failure that must
   * be named). False or left out: each such path is one operation, as a path below no folder of objects is for `objectFolder`.
   */
  othersCountWhenFailed?: boolean;
}

/** The options of a pull that counts what it did: the options of an `OperationRun` and where the objects are. */
export interface PullRunOptions extends OperationRunOptions {
  /**
   * The folder of the file set below which each object of the type has a folder of its own (`endpoints`,
   * `custom-nodes/nodes`), or the rule that names the object of a path ({@link ObjectsOfPaths}). With it the run counts one
   * operation for each object, however many files the object has. Without it each file is one operation.
   */
  objectFolder?: string | ObjectsOfPaths;
}

/** What the write of a pull is told besides the set. */
export interface PullWriteOptions {
  /** True to remove what the owned folders of the set hold and the set does not list (nothing is removed when a file or a folder failed). */
  clean?: boolean;
  /** Told the paths of the files that were written, for a caller that prints something about them. */
  onWritten?: (paths: readonly string[]) => void;
}

/**
 * The object that a path of a file set belongs to: the first part of the path below the folder of the objects.
 * @param {string} path the path of a file or a folder of the set
 * @param {string | undefined} objectFolder the folder below which each object has a folder of its own
 * @returns {string | undefined} the name of the folder of the object, or undefined when the path is not below the folder of the objects
 */
function objectBelow(
  path: string,
  objectFolder: string | undefined
): string | undefined {
  if (objectFolder === undefined || !path.startsWith(`${objectFolder}/`)) {
    return undefined;
  }
  const below = path.slice(objectFolder.length + 1);
  const slash = below.indexOf('/');
  return slash === -1 ? below : below.slice(0, slash);
}

/**
 * Counts what a write did in the run of a pull. The operations are the objects that the set holds (every file below the
 * folder of an object belongs to it) and, for a path that is not below `objectFolder`, each file. An operation fails when a
 * file of it failed, named by the object and told by the first error of its files; it succeeds when everything of it was
 * written. A folder that failed is counted only when no file below it failed (the files say it already, with the same
 * cause), so that the number of failures never exceeds the number of operations. So when the folder of the objects itself
 * cannot be made, every object of the set fails, each with the error that the writer gave for its first file.
 * @param {OperationRun} run the run of the pull
 * @param {VirtualFileSet} fileSet the set that was written
 * @param {FileSetWriteResult} result what the writer did
 * @param {string | ObjectsOfPaths | undefined} objectFolder the folder below which each object has a folder of its own, or the rule that names the object of a path, or undefined to count each file
 */
function countWritten(
  run: OperationRun,
  fileSet: VirtualFileSet,
  { failed }: FileSetWriteResult,
  objectFolder?: string | ObjectsOfPaths
): void {
  const operations = new Map<string, { name: string; error?: FrodoError }>();
  const paths = new Set(fileSet.files.map((file) => file.path));
  const objectOf =
    typeof objectFolder === 'object'
      ? objectFolder.objectsOf([...paths])
      : (path: string) => objectBelow(path, objectFolder);
  const onlyFailedOthers =
    typeof objectFolder === 'object' &&
    objectFolder.othersCountWhenFailed === true;
  const operationOf = (path: string) => {
    const object = objectOf(path);
    const key = object === undefined ? `path:${path}` : `object:${object}`;
    let operation = operations.get(key);
    if (!operation) {
      operation = { name: object ?? path };
      operations.set(key, operation);
    }
    return operation;
  };
  for (const path of paths) {
    if (onlyFailedOthers && objectOf(path) === undefined) continue;
    operationOf(path);
  }
  const failedFiles = failed.filter(({ path }) => paths.has(path));
  for (const { path, error } of failedFiles) {
    const operation = operationOf(path);
    operation.error ??= error;
  }
  for (const { path, error } of failed) {
    if (paths.has(path)) continue;
    // a folder that failed is counted when no file below it failed
    if (failedFiles.some((file) => file.path.startsWith(`${path}/`))) continue;
    operationOf(path).error ??= error;
  }
  for (const { name, error } of operations.values()) {
    if (error) run.recordFailure(printable(name), printable(causeOf(error)));
    else run.recordSuccess();
  }
}

/**
 * Runs a pull of the library and writes the files that it gives below the working directory, counting what it did in a run
 * that the caller owns: the caller can add other operations to the same run (the OAuth2 clients that the library does not
 * pull, for one) and prints its summary once.
 *
 * Every finding is printed before anything is written, so that a write that throws cannot hide one, and the rest of
 * the file set is written all the same (one bad entry does not stop the others). Nothing is removed unless `writeOptions` says
 * `clean`: the folders of the set are made, and a file that is not in the set stays.
 * @param {() => Promise<PullResult>} pull the pull of the type, for example `() => frodo.idm.config.pullKbaConfig()`
 * @param {string} what the type, as a message names it (`KBA`)
 * @param {OperationRun} run the run to count in: an object (or, without `objectFolder`, a file) that was written is one operation that succeeded, a failing finding and an object or a file that failed are failures. Without it nothing is counted and the answer says what happened
 * @param {string | ObjectsOfPaths} objectFolder the folder of the file set below which each object has a folder of its own, or the rule that names the object of a path: with it the run counts one operation for each object and not for each file
 * @param {PullWriteOptions} writeOptions how the set is written: `clean` removes what the owned folders of the set hold and the set does not list (nothing is removed when a file or a folder failed); `onWritten` is told the paths of the files that were written
 * @returns {Promise<boolean | undefined>} `undefined` when the pull threw or the set could not be written at all (it is printed, and the caller fails whatever the run says); otherwise true if the pull read the tenant, every file was written and no finding fails the run
 */
export async function pullIntoFolder(
  pull: () => Promise<PullResult>,
  what: string,
  run?: OperationRun,
  objectFolder?: string | ObjectsOfPaths,
  writeOptions: PullWriteOptions = {}
): Promise<boolean | undefined> {
  const header = `Error exporting ${what}`;
  let pulled: PullResult;
  try {
    pulled = await pull();
  } catch (error) {
    printError(error as Error, header);
    return undefined;
  }
  return writePulled(pulled, what, header, run, objectFolder, writeOptions);
}

/**
 * Runs a pull of the library that gives its files page by page, for a type with no bound on its objects, and writes each page
 * below the working directory as it arrives, so that no more than one page is held. The findings of a page are printed and its
 * files are written and counted as {@link pullIntoFolder} does it for a whole pull. The file set of a page owns no folder and
 * nothing is removed.
 * @param {() => AsyncIterable<PullPage>} pages the pull of the type, for example `() => frodo.oauth2oidc.client.pullOAuth2ClientsConfig(realm)`
 * @param {string} what the type, as a message names it (`OAuth2 clients`)
 * @param {string} header the first line of an error of the pull, which names what was being read
 * @param {OperationRun} run the run to count in: a file that was written is one operation that succeeded, a failing finding and a file that failed are failures
 * @returns {Promise<boolean | undefined>} `undefined` when a page could not be read or written at all (it is printed; the pages before it are written and the caller fails whatever the run says); otherwise true if every file was written and no finding fails the run
 */
export async function pullPagesIntoFolder(
  pages: () => AsyncIterable<PullPage>,
  what: string,
  header: string,
  run: OperationRun
): Promise<boolean | undefined> {
  let succeeded = true;
  try {
    for await (const page of pages()) {
      const written = await writePulled(page, what, header, run);
      if (written === undefined) return undefined;
      succeeded &&= written;
    }
  } catch (error) {
    printError(error as Error, header);
    return undefined;
  }
  return succeeded;
}

/**
 * Prints the findings of what a pull gave, writes its files below the working directory and counts in the run, for
 * {@link pullIntoFolder} and {@link pullPagesIntoFolder}, which say what the parameters are.
 * @returns {Promise<boolean | undefined>} `undefined` when the set could not be written at all (it is printed); otherwise true if every file was written and no finding fails the run
 */
async function writePulled(
  pulled: PullResult,
  what: string,
  header: string,
  run?: OperationRun,
  objectFolder?: string | ObjectsOfPaths,
  writeOptions: PullWriteOptions = {}
): Promise<boolean | undefined> {
  const { fileSet, findings } = pulled;
  for (const finding of findings) {
    printFinding(finding, what);
    if (failsTheRun(finding)) {
      run?.recordFailure(nameOfFinding(finding), finding.message);
    }
  }
  let succeeded = !findings.some(failsTheRun);
  try {
    const result = await fsFileSetWriter(
      frodo.utils.getWorkingDirectory()
    ).write(fileSet, { clean: writeOptions.clean === true });
    writeOptions.onWritten?.(result.written);
    if (result.failed.length > 0) {
      printMessage(header, 'error');
      for (const { error } of result.failed) {
        if (run) printFailedFile(error);
        else printError(error);
      }
      succeeded = false;
    }
    if (run) countWritten(run, fileSet, result, objectFolder);
  } catch (error) {
    printError(error as Error, header);
    return undefined;
  }
  return succeeded;
}

/**
 * Runs a pull of the library and writes the files that it gives below the working directory.
 *
 * Every finding is printed before anything is written, so that a write that throws cannot hide one, and the rest of
 * the file set is written all the same (one bad entry does not stop the others). Nothing is removed: the folders
 * of the set are made, and a file that is not in the set stays.
 * @param {() => Promise<PullResult>} pull the pull of the type, for example `() => frodo.idm.config.pullKbaConfig()`
 * @param {string} what the type, as a message names it (`KBA`)
 * @param {PullRunOptions} options only for a type with a list of objects: count each object (with `objectFolder`; otherwise each file) and each failing finding as one operation of its own, print the summary of the failed ones, and let `--allow-failures` keep the answer true; a pull that throws, or a set that cannot be written at all, fails whatever it says
 * @returns {Promise<boolean>} true if the pull read the tenant, every file was written and no finding fails the run (with `options`: or a failure was allowed)
 */
export async function pullToFolder(
  pull: () => Promise<PullResult>,
  what: string,
  options?: PullRunOptions
): Promise<boolean> {
  const { objectFolder, ...runOptions } = options ?? {};
  const run = options ? new OperationRun(runOptions) : undefined;
  const succeeded = await pullIntoFolder(pull, what, run, objectFolder);
  if (succeeded === undefined) return false;
  return run ? run.finish() : succeeded;
}

/**
 * The reader of a push, with one difference: in the listing of one folder (or of the folders that a pattern names), a link that cannot be followed (it leaves the folder
 * of the file set, leads nowhere or loops) is listed as a folder. The reader lists such a link as a name that is not a directory,
 * and the library takes a name that is not a directory for a file that is not its own and leaves it alone, so the folder of a
 * realm that is a link out of the tree would be skipped, with exit code 0 and nothing pushed for the realm. Listed as a folder,
 * the library lists it, the reader rejects with the words of the link, and the realm is one failed result that names it, as it is
 * when the realm is named; the other realms are pushed.
 * @param {FileSetReader} reader the reader of the file set
 * @param {string | RegExp} folder the folder whose listing names such a link as a folder (`realms`), or the pattern of them
 * @returns {FileSetReader} the reader to hand to the library
 */
export function namingLinkedFolders(
  reader: FileSetReader,
  folder: string | RegExp
): FileSetReader {
  const named = (setPath: string) =>
    typeof folder === 'string' ? setPath === folder : folder.test(setPath);
  return {
    async listDirectory(setPath) {
      const entries = await reader.listDirectory(setPath);
      if (entries === undefined || !named(setPath)) return entries;
      return Promise.all(
        entries.map(async (entry) =>
          !entry.isDirectory &&
          (await isLinkThatCannotBeFollowed(
            frodo.utils.getWorkingDirectory(),
            `${setPath}/${entry.name}`
          ))
            ? { ...entry, isDirectory: true }
            : entry
        )
      );
    },
    readFile: (setPath) => reader.readFile(setPath),
  };
}

/**
 * Warns with what the library tells of an object that a push wrote: nothing failed, but the object may not work as it is
 * (a client whose secret label no secret store of the realm maps).
 * @param {string} what the type, as the message names it
 * @param {PushOutcome} outcome the outcome of the object
 */
export function printPushNotices(what: string, outcome: PushOutcome): void {
  for (const notice of outcome.notices ?? []) {
    printMessage(
      `${what} ${shownIdInSingleQuotes(outcome.id)}: ${printable(notice)}`,
      'warn'
    );
  }
}

/**
 * Runs a push of the library with the working directory as the place that it reads its files from, counting what it did in a
 * run that the caller owns (see {@link pullIntoFolder}).
 *
 * The push says what it did for every object in its outcomes: an outcome with an error is printed (the message and its
 * causes) and fails the run, and the other outcomes are not hidden by it. An outcome that was skipped (a realm that does not
 * offer the type) is a warning with the reason that the library gave: it is no failure, and no operation of the run is
 * counted for it. What the library tells of an object that it wrote (its `notices`: it may not work as it is) is a warning
 * for each, and no failure. Success prints nothing else.
 * @param {(reader: FileSetReader) => Promise<PushOutcome[]>} push the push of the type, for example `(reader) => frodo.idm.config.pushKbaConfig(reader)`
 * @param {string} what the type, as a message names it (`KBA`)
 * @param {OperationRun} run the run to count in: each outcome is one operation. Without it nothing is counted and the answer says what happened
 * @param {(outcome: PushOutcome) => void} report Optional. Told each outcome before its error is printed, for a type whose outcomes say what was done
 * @returns {Promise<boolean | undefined>} `undefined` when the push threw (it is printed, and the caller fails whatever the run says); otherwise true if no outcome has an error
 */
export async function pushIntoFolder<T extends PushOutcome = PushOutcome>(
  push: (reader: FileSetReader) => Promise<T[]>,
  what: string,
  run?: OperationRun,
  report?: (outcome: T) => void
): Promise<boolean | undefined> {
  const header = `Error importing ${what}`;
  let outcomes: T[];
  try {
    outcomes = await push(fsFileSetReader(frodo.utils.getWorkingDirectory()));
  } catch (error) {
    printError(error as Error, header);
    return undefined;
  }
  let succeeded = true;
  for (const outcome of outcomes) {
    report?.(outcome);
    printPushNotices(what, outcome);
    if (outcome.error) {
      printError(outcome.error, header);
      run?.recordFailure(
        printable(outcome.id),
        printable(causeOf(outcome.error))
      );
      succeeded = false;
    } else if (outcome.skipped !== undefined) {
      printMessage(
        `${what} ${shownIdInSingleQuotes(outcome.id)}: ${outcome.skipped}`,
        'warn'
      );
    } else {
      run?.recordSuccess();
    }
  }
  return succeeded;
}

/**
 * Runs a push of the library with the working directory as the place that it reads its files from.
 *
 * The push says what it did for every object in its outcomes: an outcome with an error is printed (the message and its
 * causes) and fails the run, and the other outcomes are not hidden by it. An outcome that was skipped (a realm that does not
 * offer the type) is a warning with the reason that the library gave: it is no failure, and no operation of the run is
 * counted for it. Success prints nothing.
 * @param {(reader: FileSetReader) => Promise<PushOutcome[]>} push the push of the type, for example `(reader) => frodo.idm.config.pushKbaConfig(reader)`
 * @param {string} what the type, as a message names it (`KBA`)
 * @param {OperationRunOptions} options only for a type with a list of objects: count each outcome as one operation, print the summary of the failed ones, and let `--allow-failures` keep the answer true; a push that throws fails whatever the option says
 * @returns {Promise<boolean>} true if the push did not throw and no outcome has an error (with `options`: or a failure was allowed)
 */
export async function pushFromFolder(
  push: (reader: FileSetReader) => Promise<PushOutcome[]>,
  what: string,
  options?: OperationRunOptions
): Promise<boolean> {
  const run = options ? new OperationRun(options) : undefined;
  const succeeded = await pushIntoFolder(push, what, run);
  if (succeeded === undefined) return false;
  return run ? run.finish() : succeeded;
}
