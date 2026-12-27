import {
  FrodoError,
  type ObjectSelector,
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { type NamedPaths } from './ObjectFolderNarrowing';

/**
 * What a command does around the selector of the library's file-set functions, for a type whose objects the library selects
 * (scripts, themes, services): the library decides what is pulled and pushed, and these helpers read its answer
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets).
 *
 * The library says that a realm has no such object in a finding of a pull, in the error of a realm of a push, and that it left
 * a file alone in the reason of an outcome that is skipped. It gives these no code, and the words are not a promise of the
 * library (the functions are experimental), so each is pinned by rows of the tables of the fake tenant that run the real
 * library: a reworded message turns a row red.
 */

/** The `unreadable` finding of a realm that was read and has no object with the id that was named (its id ends with `/<id>`). */
const NO_OBJECT_WITH_ID = 'the realm has no object with this id';
/** The start of the message of the `unreadable` finding of a realm that was read and has no object with the name. */
const NO_OBJECT_WITH_NAME = 'the realm has no object with this name';
/** The error of the outcome of a realm of a push that was given a selection and holds no file of it. */
const NO_FILE_HOLDS_THE_SELECTION =
  'No file of the realm holds the object that was selected.';
/** The reason of the outcome of a file that cannot be used and was left alone: the object that was selected is in another one. */
const LEFT_ALONE =
  'the file cannot be used, and the object that was selected is in another file of its realm, so this one is left alone';

/**
 * Whether a finding of a pull says that a realm has no object with the id that was selected.
 * @param {PullFinding} finding what the pull found
 * @returns {boolean} true for that finding
 */
export const isNotInRealm = (finding: PullFinding): boolean =>
  finding.kind === 'unreadable' && finding.message === NO_OBJECT_WITH_ID;

/**
 * Whether the outcome of a push of a selection is the error of a realm that holds no file of the selected object.
 * @param {PushOutcome} outcome what the library gave for a realm or a file
 * @returns {boolean} true for that outcome
 */
export const isRealmWithoutTheSelection = (outcome: PushOutcome): boolean =>
  outcome.error?.message === NO_FILE_HOLDS_THE_SELECTION;

/**
 * Whether an object holds this text as its own member. One that only the prototype chain holds is not read, as the library's
 * selector reads none.
 * @param {object} object what a file holds, or a selection
 * @param {string} member the name of the member
 * @param {string} text the text
 * @returns {boolean} true if the own member is the text
 */
export const holdsText = (
  object: object,
  member: string,
  text: string
): boolean =>
  Object.hasOwn(object, member) &&
  (object as Record<string, unknown>)[member] === text;

/** What a push of a selection was told about the files that its reader listed. */
export type SelectionSeen = Required<NamedPaths>;

/**
 * A new record of what the reader of a push of a selection has seen: nothing yet.
 * @returns {SelectionSeen} the record
 */
export const nothingSeenOfSelection = (): SelectionSeen => ({
  ofNamed: new Set(),
  ofAnother: new Set(),
  refused: new Map(),
});

/**
 * What a pull of a selection gave, without the finding that says that the realm has no such object: the command says that in
 * its own words.
 * @param {PullResult} pulled what the library gave for the selection
 * @param {ObjectSelector} select the selection (an id or a name)
 * @param {string | undefined} realmFolder the folder of the realm that was pulled
 * @returns {PullResult} the same file set and the other findings
 */
export function withoutNotFound(
  pulled: PullResult,
  select: ObjectSelector,
  realmFolder: string | undefined
): PullResult {
  return {
    fileSet: pulled.fileSet,
    findings: pulled.findings.filter((finding) => {
      if (finding.kind !== 'unreadable') return true;
      if (Object.hasOwn(select, 'id')) {
        return !(
          finding.id === `${realmFolder}/${select.id}` &&
          finding.message === NO_OBJECT_WITH_ID
        );
      }
      return !(
        finding.id === undefined &&
        finding.name === select.name &&
        finding.message.startsWith(NO_OBJECT_WITH_NAME)
      );
    }),
  };
}

/**
 * What a pull of a selection gave, without the clashes of other objects: a clash that names the selected object as the one
 * that keeps the name is about an object that was not asked for, and the selected one is written.
 * @param {PullResult} pulled what the library gave for the selection
 * @param {ObjectSelector} select the selection (an id or a name)
 * @param {string | undefined} realmFolder the folder of the realm that was pulled
 * @returns {PullResult} the same file set and the findings that are left
 */
export function withoutClashesOfOthers(
  pulled: PullResult,
  select: ObjectSelector,
  realmFolder: string | undefined
): PullResult {
  return {
    fileSet: pulled.fileSet,
    findings: pulled.findings.filter(
      (finding) =>
        finding.kind !== 'collision' ||
        (Object.hasOwn(select, 'id')
          ? finding.id === `${realmFolder}/${select.id}`
          : finding.name === select.name)
    ),
  };
}

/**
 * The outcomes of a push of a selection as the command reports them:
 * - a realm that holds no file of the object is left out: the command says once that the object is not found;
 * - a file that the library left alone and that cannot be read as the JSON of an object is left out of the outcomes and
 *   named in `leftOut`: the command says it in its words;
 * - a file that the library left alone and that holds the object that was named is a failure: it is not another one's file.
 * A file that was left alone and holds another object is an outcome as the library gave it, a warning with its reason.
 * @param {PushOutcome[]} outcomes what the library gave
 * @param {SelectionSeen} seen what the reader of the push saw
 * @param {string[]} leftOut where the paths of the files that were left alone are put
 * @returns {PushOutcome[]} the outcomes to report
 */
export function selectionOutcomes(
  outcomes: PushOutcome[],
  seen: SelectionSeen,
  leftOut: string[]
): PushOutcome[] {
  return outcomes.flatMap((outcome) => {
    if (isRealmWithoutTheSelection(outcome)) return [];
    if (outcome.skipped !== LEFT_ALONE) return [outcome];
    if (seen.ofNamed.has(outcome.id)) {
      return [{ id: outcome.id, error: cannotBeUsed(outcome.id, seen) }];
    }
    if (seen.ofAnother.has(outcome.id)) return [outcome];
    leftOut.push(outcome.id);
    return [];
  });
}

/** The error of a file of the named object that the library left alone. */
function cannotBeUsed(path: string, seen: SelectionSeen): FrodoError {
  const reason = seen.refused.get(path);
  return new FrodoError(`Error processing ${path}`, [
    reason === undefined
      ? new FrodoError(
          `The file ${path} holds the object that was named and cannot be used; a push of all the objects says why.`
        )
      : new FrodoError(`Error reading file ${path}`, [new Error(reason)]),
  ]);
}

/**
 * Whether a failure of a push of a selection may be a failure of the object that was named: every failure that is not the one
 * of a file that is known to hold another object. While there is one, the command does not say that the object is not found.
 * @param {PushOutcome[]} outcomes the outcomes that are reported
 * @param {SelectionSeen} seen what the reader of the push saw
 * @returns {boolean} true if a failure may be one of the named object
 */
export function mayHaveFailedTheNamed(
  outcomes: PushOutcome[],
  seen: SelectionSeen
): boolean {
  return outcomes.some(
    (outcome) => outcome.error !== undefined && !seen.ofAnother.has(outcome.id)
  );
}
