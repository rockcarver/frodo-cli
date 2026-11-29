import {
  frodo,
  type FileSetReader,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { printError, printMessage } from '../utils/Console';
import { fsFileSetReader } from '../utils/FsFileSetReader';
import { fsFileSetWriter } from '../utils/FsFileSetWriter';
import { shownIdInSingleQuotes } from '../utils/PlainName';

/**
 * The two functions that carry a configuration type's pull and push of the library to and from the working
 * directory: `pullToFolder` writes what a pull gives, `pushFromFolder` hands a push the folder to read. A type that
 * the library turns into a file set (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md)
 * is one call of each in its two commands and its steps of the commands that run many types.
 *
 * Both return whether the run succeeded and never exit or set the exit code (the command does:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md).
 * They are one operation of a type: no summary of "N of M" and no `--allow-failures`; a command that runs many
 * operations counts the boolean as one step of its own run
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).
 * They take no per-object callback and show no progress: the library reports progress through the indicators that the
 * command framework plugs in. A path is never built from an id here, and an error is printed through `printError`
 * (its message and its causes) and never as an object, because the request of a failed call can hold a value that
 * a placeholder filled in.
 */

/**
 * Prints one finding of a pull as one line: the type, the id as a quoted text that cannot change what a terminal
 * shows, and the message of the library. A notice (`not-of-type`) is a warning, everything else an error.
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
    finding.kind === 'not-of-type' ? 'warn' : 'error'
  );
}

/**
 * Whether a finding fails the run. An entry that could not be read, or could not be written to a file, is a failure; an
 * entry that is not an object of the type is a notice, because "not applicable" is not a failure
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md,
 * what a failure is).
 * @param {PullFinding} finding what the pull found
 * @returns {boolean} true if the run fails for it
 */
function failsTheRun(finding: PullFinding): boolean {
  return finding.kind !== 'not-of-type';
}

/**
 * Runs a pull of the library and writes the files that it gives below the working directory.
 *
 * Every finding is printed before anything is written, so that a write that throws cannot hide one, and the rest of
 * the file set is written all the same (one bad entry does not stop the others). Nothing is removed: the folders
 * of the set are made, and a file that is not in the set stays.
 * @param {() => Promise<PullResult>} pull the pull of the type, for example `() => frodo.idm.config.pullKbaConfig()`
 * @param {string} what the type, as a message names it (`KBA`)
 * @returns {Promise<boolean>} true if the pull read the tenant, every file was written and no finding fails the run
 */
export async function pullToFolder(
  pull: () => Promise<PullResult>,
  what: string
): Promise<boolean> {
  const header = `Error exporting ${what}`;
  let pulled: PullResult;
  try {
    pulled = await pull();
  } catch (error) {
    printError(error as Error, header);
    return false;
  }
  const { fileSet, findings } = pulled;
  for (const finding of findings) printFinding(finding, what);
  let succeeded = !findings.some(failsTheRun);
  try {
    const { failed } = await fsFileSetWriter(
      frodo.utils.getWorkingDirectory()
    ).write(fileSet, { clean: false });
    if (failed.length > 0) {
      printMessage(header, 'error');
      for (const { error } of failed) printError(error);
      succeeded = false;
    }
  } catch (error) {
    printError(error as Error, header);
    succeeded = false;
  }
  return succeeded;
}

/**
 * Runs a push of the library with the working directory as the place that it reads its files from.
 *
 * The push says what it did for every object in its outcomes: an outcome with an error is printed (the message and its
 * causes) and fails the run, and the other outcomes are not hidden by it. Success prints nothing.
 * @param {(reader: FileSetReader) => Promise<PushOutcome[]>} push the push of the type, for example `(reader) => frodo.idm.config.pushKbaConfig(reader)`
 * @param {string} what the type, as a message names it (`KBA`)
 * @returns {Promise<boolean>} true if the push did not throw and no outcome has an error
 */
export async function pushFromFolder(
  push: (reader: FileSetReader) => Promise<PushOutcome[]>,
  what: string
): Promise<boolean> {
  const header = `Error importing ${what}`;
  let outcomes: PushOutcome[];
  try {
    outcomes = await push(fsFileSetReader(frodo.utils.getWorkingDirectory()));
  } catch (error) {
    printError(error as Error, header);
    return false;
  }
  let succeeded = true;
  for (const outcome of outcomes) {
    if (outcome.error) {
      printError(outcome.error, header);
      succeeded = false;
    }
  }
  return succeeded;
}
