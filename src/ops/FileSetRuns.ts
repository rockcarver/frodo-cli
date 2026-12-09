import {
  frodo,
  type FileSetReader,
  type FrodoError,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type VirtualFileSet,
} from '@rockcarver/frodo-lib';
import { printError, printMessage } from '../utils/Console';
import { causeOf } from '../utils/ErrorCause';
import { fsFileSetReader } from '../utils/FsFileSetReader';
import {
  fsFileSetWriter,
  type FileSetWriteResult,
} from '../utils/FsFileSetWriter';
import { OperationRun, type OperationRunOptions } from '../utils/OperationRun';
import { printable, shownIdInSingleQuotes } from '../utils/PlainName';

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
 * then every object is one operation of its own, a failing finding, a failed file and a failing outcome are counted, one
 * summary of "N of M" names them, and `--allow-failures` keeps the answer true for them (a pull or a push that throws
 * fails whatever the option says: there is nothing to count). Without the argument nothing of this is done.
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
function printFinding(finding: PullFinding, what: string): void {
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
function failsTheRun(finding: PullFinding): boolean {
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
function printFailedFile(error: FrodoError): void {
  // the lines of the message stay lines: only what is inside a line is written out
  printMessage(
    String(error.getCombinedMessage()).split('\n').map(printable).join('\n'),
    'error'
  );
}

/**
 * Counts what a write did in the run of a pull: a file that was written is one operation that succeeded, a file that failed
 * is one that failed, named by its path. A folder that failed is counted only when no file below it failed (the files
 * say it already, with the same cause), so that the number of failures never exceeds the number of operations.
 * @param {OperationRun} run the run of the pull
 * @param {VirtualFileSet} fileSet the set that was written
 * @param {FileSetWriteResult} result what the writer did
 */
function countWritten(
  run: OperationRun,
  fileSet: VirtualFileSet,
  { written, failed }: FileSetWriteResult
): void {
  for (let count = 0; count < written.length; count++) run.recordSuccess();
  const paths = new Set(fileSet.files.map((file) => file.path));
  const failedFiles = failed.filter(({ path }) => paths.has(path));
  const failedFolders = failed.filter(
    ({ path }) =>
      !paths.has(path) &&
      !failedFiles.some((file) => file.path.startsWith(`${path}/`))
  );
  for (const { path, error } of [...failedFiles, ...failedFolders]) {
    run.recordFailure(printable(path), printable(causeOf(error)));
  }
}

/**
 * Runs a pull of the library and writes the files that it gives below the working directory, counting what it did in a run
 * that the caller owns: the caller can add other operations to the same run (the OAuth2 clients that the library does not
 * pull, for one) and prints its summary once.
 *
 * Every finding is printed before anything is written, so that a write that throws cannot hide one, and the rest of
 * the file set is written all the same (one bad entry does not stop the others). Nothing is removed: the folders
 * of the set are made, and a file that is not in the set stays.
 * @param {() => Promise<PullResult>} pull the pull of the type, for example `() => frodo.idm.config.pullKbaConfig()`
 * @param {string} what the type, as a message names it (`KBA`)
 * @param {OperationRun} run the run to count in: a file that was written is one operation that succeeded, a failing finding and a file that failed are failures. Without it nothing is counted and the answer says what happened
 * @returns {Promise<boolean | undefined>} `undefined` when the pull threw or the set could not be written at all (it is printed, and the caller fails whatever the run says); otherwise true if the pull read the tenant, every file was written and no finding fails the run
 */
export async function pullIntoFolder(
  pull: () => Promise<PullResult>,
  what: string,
  run?: OperationRun
): Promise<boolean | undefined> {
  const header = `Error exporting ${what}`;
  let pulled: PullResult;
  try {
    pulled = await pull();
  } catch (error) {
    printError(error as Error, header);
    return undefined;
  }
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
    ).write(fileSet, { clean: false });
    if (result.failed.length > 0) {
      printMessage(header, 'error');
      for (const { error } of result.failed) {
        if (run) printFailedFile(error);
        else printError(error);
      }
      succeeded = false;
    }
    if (run) countWritten(run, fileSet, result);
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
 * @param {OperationRunOptions} options only for a type with a list of objects: count each file and each failing finding as one operation of its own, print the summary of the failed ones, and let `--allow-failures` keep the answer true; a pull that throws, or a set that cannot be written at all, fails whatever it says
 * @returns {Promise<boolean>} true if the pull read the tenant, every file was written and no finding fails the run (with `options`: or a failure was allowed)
 */
export async function pullToFolder(
  pull: () => Promise<PullResult>,
  what: string,
  options?: OperationRunOptions
): Promise<boolean> {
  const run = options ? new OperationRun(options) : undefined;
  const succeeded = await pullIntoFolder(pull, what, run);
  if (succeeded === undefined) return false;
  return run ? run.finish() : succeeded;
}

/**
 * Runs a push of the library with the working directory as the place that it reads its files from, counting what it did in a
 * run that the caller owns (see {@link pullIntoFolder}).
 *
 * The push says what it did for every object in its outcomes: an outcome with an error is printed (the message and its
 * causes) and fails the run, and the other outcomes are not hidden by it. An outcome that was skipped (a realm that does not
 * offer the type) is a warning with the reason that the library gave: it is no failure, and no operation of the run is
 * counted for it. Success prints nothing.
 * @param {(reader: FileSetReader) => Promise<PushOutcome[]>} push the push of the type, for example `(reader) => frodo.idm.config.pushKbaConfig(reader)`
 * @param {string} what the type, as a message names it (`KBA`)
 * @param {OperationRun} run the run to count in: each outcome is one operation. Without it nothing is counted and the answer says what happened
 * @returns {Promise<boolean | undefined>} `undefined` when the push threw (it is printed, and the caller fails whatever the run says); otherwise true if no outcome has an error
 */
export async function pushIntoFolder(
  push: (reader: FileSetReader) => Promise<PushOutcome[]>,
  what: string,
  run?: OperationRun
): Promise<boolean | undefined> {
  const header = `Error importing ${what}`;
  let outcomes: PushOutcome[];
  try {
    outcomes = await push(fsFileSetReader(frodo.utils.getWorkingDirectory()));
  } catch (error) {
    printError(error as Error, header);
    return undefined;
  }
  let succeeded = true;
  for (const outcome of outcomes) {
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
