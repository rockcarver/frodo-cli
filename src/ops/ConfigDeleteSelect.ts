import { refuseListedId } from '../utils/ListedId';
import { OperationRun } from '../utils/OperationRun';
import { shownName } from '../utils/PlainName';
import { printError, printMessage } from '../utils/terminal/Console';

/**
 * The select-plan-delete of the steps of `frodo config delete` whose type has no
 * regular delete command with a plan of its own: list what exists, say what
 * would be deleted and what is kept and why, and, unless it is a plan, delete
 * item by item and fail late. The plan and the run are the same function with
 * `dryRun` set or not, so what a plan shows is what a run does, and a plan sends
 * nothing that changes the tenant.
 *
 * A step that cannot read what it is to delete fails whatever `allowFailures`
 * says: nothing was tried, and "nothing found" would be a guess. A failed delete
 * is one failed item, the others are still tried, and `allowFailures` forgives
 * it and nothing else.
 *
 * A listed id goes into the path of the delete, so it must be a plain name
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * a listed id is a plain name too): an id that is not one would name another
 * object than the one that was listed, so no request is sent for it, the plan and
 * the run name it, and it counts as one failed item that is still there, as a
 * failed delete does. A step whose delete does not put the id into a path says
 * so with `idInPath: false` (the SAML providers: the library finds a provider by a
 * query on its entity id, which is a URL as a rule, and puts the base64 id that the
 * tenant minted into the path).
 */

/** One object of a type, as the step lists it. */
export type DeleteCandidate<Item = unknown> = {
  /** The id or name that the delete takes and the lines name. */
  id: string;
  /** What the lines call the object, when it is not the id. */
  label?: string;
  /** Why the object is kept. An object that is kept is named and never deleted. */
  keep?: string;
  /** What the delete needs besides the id, when the id alone does not say which object it is (a draft and a published workflow share one). */
  item?: Item;
  /** What the line of the plan and of the delete says after the name and the realm, for an object that is deleted: ` (trusted providers: a, b)`. */
  note?: string;
};

/** What a select-plan-delete did: whether it went well. */
export type SelectOutcome = {
  /** False if the list could not be read, or a delete failed and was not forgiven. */
  ok: boolean;
  /** How many objects were deleted, or would be deleted in a plan. */
  selected: number;
  /** How many objects are still there because their delete failed (forgiven or not). A plan leaves none, and a list that could not be read counts none: `unread` says so. */
  left: number;
  /** The ids of those objects, for a step that deletes what names them next. */
  leftIds: string[];
  /** True if the list could not be read: nothing was tried, and what is there is not known. */
  unread: boolean;
  /** The ids of the objects that the step kept, because it has a reason not to delete them (the identity of the run, an object that another step deletes): they are still there, and a step that must know what remains counts the ones that matter to it. */
  keptIds: string[];
};

/**
 * What a step answers to the runner: whether it went well, what it kept because
 * something it names is still there, how many objects of its type are still
 * there because their delete failed, and which objects it spared. A kept object
 * is a refusal, the exit code is 1, and `--allow-failures` never forgives it. A
 * failed delete that `--allow-failures` forgave is not a refusal, but it left
 * the object on the tenant, so the step has not deleted what it names: the
 * runner does not count the step among the steps that ran before, and a journey
 * that the left object names is kept by the journeys step. A spared object is
 * the identity of the run, which no step deletes: the step still counts as
 * having run, and `spared` names the ids that are still there, so that the
 * journeys step keeps the journeys that these objects name and no other (in a
 * plan, which deletes nothing, as in a run).
 */
export type StepOutcome = {
  ok: boolean;
  kept: string[];
  left: number;
  spared: string[];
  /** The ids of objects that are still there for another reason than the identity of the run. */
  stays?: string[];
  /** True when what the step kept names no other object (a circle of trust): the step still counts as having deleted what it found. */
  keptNameNothing?: boolean;
};

/**
 * Lists the objects of one type, keeps the ones that have a reason to be kept,
 * and deletes (or plans to delete) the others.
 * @param {object} what what to select and how to delete it
 * @param {string} what.noun what one object is called: `OAuth2 client`
 * @param {string} what.nouns what several are called: `OAuth2 clients`
 * @param {string} [what.realm] the realm of the objects, named in every line; none for the configuration of the tenant
 * @param {Function} what.list reads what exists
 * @param {Function} what.remove deletes one object
 * @param {boolean} what.dryRun true to say what would be deleted and delete nothing
 * @param {boolean} what.allowFailures true to forgive a failed delete
 * @param {boolean} [what.idInPath] false when the delete does not put the id into the path of a request (default: true, and the id must be a plain name)
 * @returns {Promise<SelectOutcome>} whether it went well, how many objects it deleted or would delete, and how many are still there
 */
export async function selectPlanDelete<Item = unknown>({
  noun,
  nouns,
  realm,
  list,
  remove,
  dryRun,
  allowFailures,
  idInPath = true,
}: {
  noun: string;
  nouns: string;
  realm?: string;
  list: () => Promise<DeleteCandidate<Item>[]>;
  remove: (candidate: DeleteCandidate<Item>) => Promise<unknown>;
  dryRun: boolean;
  allowFailures: boolean;
  idInPath?: boolean;
}): Promise<SelectOutcome> {
  const where = realm !== undefined ? ` in realm '${realm}'` : '';
  let candidates: DeleteCandidate<Item>[];
  try {
    candidates = await list();
  } catch (error) {
    printError(error, `Error reading the ${nouns}${where}`);
    return {
      ok: false,
      selected: 0,
      left: 0,
      leftIds: [],
      unread: true,
      keptIds: [],
    };
  }
  // what the tenant calls an object is shown with its control characters written out and a long name cut: the one place
  // where the lines of these steps name an object (the request carries the id as it was listed)
  const shown = (candidate: DeleteCandidate<Item>) =>
    shownName(candidate.label ?? candidate.id);
  for (const candidate of candidates.filter(({ keep }) => keep)) {
    printMessage(
      `Keeping ${noun} '${shown(candidate)}'${where}: ${candidate.keep}.`
    );
  }
  const keptIds = candidates.filter(({ keep }) => keep).map(({ id }) => id);
  const selected = candidates.filter(({ keep }) => !keep);
  if (selected.length === 0) {
    printMessage(`No ${nouns} found to delete${where}.`);
    return {
      ok: true,
      selected: 0,
      left: 0,
      leftIds: [],
      unread: false,
      keptIds,
    };
  }
  const run = new OperationRun({ unit: noun, allowFailures });
  const leftIds: string[] = [];
  for (const candidate of selected) {
    const name = shown(candidate);
    if (
      idInPath &&
      refuseListedId({
        run,
        subject: `${noun.charAt(0).toUpperCase()}${noun.slice(1)}`,
        listedId: candidate.id,
        shownId: `'${shownName(candidate.id)}'`,
        label: `${noun} '${name}'${where}`,
        where,
      })
    ) {
      // the object is still there: what it names is still named, as for a delete that failed
      leftIds.push(candidate.id);
      continue;
    }
    if (dryRun) {
      printMessage(
        `Dry run: would delete ${noun} '${name}'${where}${candidate.note ?? ''}.`
      );
      // counted as a run counts a delete, so that the summary of a refused id says the same in a plan as in a run
      run.recordSuccess();
      continue;
    }
    // a delete that answers is a success whatever it answers: only a throw fails
    const done = await run.run(`${noun} '${name}'${where}`, async () => {
      await remove(candidate);
    });
    if (done) {
      printMessage(`Deleted ${noun} '${name}'${where}${candidate.note ?? ''}.`);
    } else leftIds.push(candidate.id);
  }
  return {
    ok: run.finish(),
    selected: selected.length,
    left: leftIds.length,
    leftIds,
    unread: false,
    keptIds,
  };
}
