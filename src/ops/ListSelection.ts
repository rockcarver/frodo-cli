import {
  type PullFinding,
  type PullResult,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { type JsonObject } from './ObjectFolderNarrowing';
import { type SelectionSeen } from './SelectedObjects';

/**
 * What a command does around the selector of the library's file-set functions, for a type with one list for the tenant (custom
 * nodes, endpoints, schedules, locales, internal roles, email templates, organization privileges, remote proxies, connector
 * definitions, connector mappings, managed objects): the library decides what is pulled and pushed, and these helpers read its
 * answer
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The types with a list in each realm are `SelectedObjects.ts`; the secret
 * mappings are one of them and use these helpers too.
 *
 * The library says that the list has no such object in a finding of a pull, and that nothing holds it in the error of an outcome
 * of a push; it says that it left a file or a folder alone in the reason of an outcome that is skipped. It gives these no code,
 * and the words are not a promise of the library (the functions are experimental), so each is pinned by rows of the tables of
 * the fake tenant that run the real library: a reworded message turns a row red.
 */

/** The start of the message of the `unreadable` finding of a list that was read and holds no object with the id or the name. */
const LIST_HOLDS_NONE = 'the list holds no ';

/** The error of the outcome of a push that was given a selection, when no file or folder holds the selected object. */
const NOTHING_HOLDS_THE_SELECTION =
  /^No (?:file|folder) of the folder .+ holds the .+ that was selected\.$/;

/** The reason of the outcome of a file or a folder that cannot be used and was left alone: the selected object is in another one. */
const LEFT_ALONE =
  /^the (?:file|folder) cannot be used, and .+, so this one is left alone$/;

/**
 * Whether a finding of a pull says that the list of the tenant holds no object that was selected.
 * @param {PullFinding} finding what the pull found
 * @returns {boolean} true for that finding
 */
export function isNotInList(finding: PullFinding): boolean {
  return (
    finding.kind === 'unreadable' && finding.message.startsWith(LIST_HOLDS_NONE)
  );
}

/**
 * What a pull gave for a selection, as the command reports it: the findings of the object that was named by its id, and none
 * when it was named by a name that tells no id (the display name of a custom node). The finding that the list holds no such
 * object is left out, because the command says that in its own words.
 * @param {PullResult} pulled what the library gave for the selection
 * @param {string | undefined} id the `_id` of the object that was named, or undefined when the name tells none
 * @returns {PullResult} the same file set and the findings of the named object
 */
export function findingsOfId(
  pulled: PullResult,
  id: string | undefined
): PullResult {
  return {
    fileSet: pulled.fileSet,
    findings: pulled.findings.filter(
      (finding) =>
        id !== undefined && finding.id === id && !isNotInList(finding)
    ),
  };
}

/**
 * The outcomes of a push of a selection without the one that says that no file or folder holds the selected object: the command
 * says that in its own words, after the errors of the files.
 * @param {PushOutcome[]} outcomes what the library gave
 * @returns {{ outcomes: PushOutcome[]; missing: boolean }} the outcomes to report, and whether the library said that nothing holds the selected object
 */
export function withoutMissing(outcomes: PushOutcome[]): {
  outcomes: PushOutcome[];
  missing: boolean;
} {
  const reported = outcomes.filter(
    (outcome) =>
      !(
        outcome.error && NOTHING_HOLDS_THE_SELECTION.test(outcome.error.message)
      )
  );
  return { outcomes: reported, missing: reported.length < outcomes.length };
}

/**
 * The choice of a reader of a push that names one object, which the library selects: every file or folder is listed, and the
 * reader tells which hold the named object and which hold another one.
 * @param {(object: JsonObject) => boolean} isNamed whether a file holds the object that was named
 * @returns {(object: JsonObject) => { keep: boolean; found: boolean }} the choice
 */
export function keepingAll(
  isNamed: (object: JsonObject) => boolean
): (object: JsonObject) => { keep: boolean; found: boolean } {
  return (object) => ({ keep: true, found: isNamed(object) });
}

/**
 * The outcomes of a push of a selection as the command reports them, without the ones that it says in its own words: a file or a
 * folder that cannot be used and was left alone, and the one that says that nothing holds the selected object. Nothing is said
 * about a file or a folder that the reader saw to hold another object, which the library may refuse to read (a member name
 * written twice): the command named one object, and such a file does not stand for it.
 * @param {PushOutcome[]} outcomes what the library gave
 * @param {SelectionSeen} seen optional: what the reader of the push saw
 * @returns {{ outcomes: PushOutcome[]; leftOut: string[]; missing: boolean }} the outcomes to report, the paths of the files that were left alone, and whether the library said that nothing holds the selected object
 */
export function readSelection(
  outcomes: PushOutcome[],
  seen?: SelectionSeen
): {
  outcomes: PushOutcome[];
  leftOut: string[];
  missing: boolean;
} {
  const mine = outcomes.filter(({ id }) => !seen?.ofAnother.has(id));
  const leftAlone = (outcome: PushOutcome) =>
    LEFT_ALONE.test(outcome.skipped ?? '');
  const rest = withoutMissing(mine.filter((outcome) => !leftAlone(outcome)));
  return {
    ...rest,
    leftOut: mine.filter(leftAlone).map(({ id }) => id),
  };
}
