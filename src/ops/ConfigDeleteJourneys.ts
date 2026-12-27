import {
  frodo,
  type FrodoError,
  type NodeSkeleton,
  type TreeSkeleton,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../utils/advice/ErrorCause';
import { refuseListedId } from '../utils/ListedId';
import type { KeepRule } from '../utils/operation/KeptItems';
import { OperationRun } from '../utils/OperationRun';
import {
  isPlainName,
  printable,
  shownIdInSingleQuotes,
} from '../utils/PlainName';
import { printError, printMessage } from '../utils/terminal/Console';
import { keptJourneys, type KeptJourney } from './ConfigDeleteReferences';
import type { SelfIdentity } from './ConfigDeleteSelf';
import { configManagerDeleteJourneys } from './configManager/FrConfigJourneysOps';

/**
 * The journeys step of `frodo config delete`: the regular delete of all
 * journeys of a realm (`frodo journey delete -a`), except for the journeys that
 * an object outside the run still names. Access Management refuses to delete a
 * journey that an OAuth2 client or a SAML provider names, and an AI agent that
 * names a deleted journey can no longer be changed, so such a journey is kept,
 * and a kept journey is a refusal: the run exits 1 and `--allow-failures` never
 * forgives it. With `--force` the regular forced delete of one journey clears
 * the holders (with the read-back and the restore of that command) and deletes
 * the journey, but only a journey whose holders were all read and none of which
 * is the identity of the run: a journey whose holders could not be read is kept
 * also with `--force` (fail closed), and so is a journey that the identity of the
 * run names, because the run never deletes or clears what it logs in with. That
 * differs from `frodo journey delete -i <id> --force`, which deletes that one
 * journey without the check: this command deletes every journey of a realm, so
 * a journey that could not be checked is not deleted unseen.
 *
 * When nothing is kept the regular delete of all journeys runs as it is, so what
 * it sends is what that command sends. A journey that the tenant lists with an id
 * that is not a plain name (a slash, a `?`, a `;`, a `..`) is never deleted by id:
 * the library puts the id into the path as it is, so it would name another
 * journey than the one that was listed. It is a failed item of the run, in the plan
 * as in the run, and the other journeys are deleted one by one, as when one is kept.
 */

/** The outcome of the step: whether it went well, and the journeys that were kept. */
export type JourneysOutcome = {
  ok: boolean;
  kept: string[];
  /** The ids of the journeys that are still there. */
  stays?: string[];
};

/** The line that says a journey stays because a preset keeps what names it: expected, and no error. */
function sparedLine(kept: KeptJourney, realm: string): string {
  const keeps = kept.preset ?? [];
  const holders =
    keeps.length === kept.because.length
      ? `${kept.because.join('; ')}, which the preset keeps`
      : `${kept.because.join('; ')}, of which the preset keeps ${keeps.join('; ')}`;
  return `Keeping journey '${kept.id}' in realm '${realm}': named by ${holders}, so the journey stays, also with --force.`;
}

/** The line that says a journey is kept, and what to do. */
function keptLine(kept: KeptJourney, realm: string, force: boolean): string {
  if (kept.unreadable) {
    return `Kept: journey '${kept.id}' in realm '${realm}': what names it could not be read, so it is not deleted${force ? ', and --force does not delete it either: it clears only what it has read' : ''}:\n${kept.because.map((line) => `  - ${line}`).join('\n')}`;
  }
  if (kept.identity.length > 0) {
    const one = kept.identity.length === 1;
    return `Kept: journey '${kept.id}' in realm '${realm}' is named by ${kept.because.join('; ')}. ${kept.identity.join('; ')} ${one ? 'is' : 'are'} the identity this run uses: ${one ? 'it is' : 'they are'} never deleted or cleared, so the journey stays, also with --force.`;
  }
  return `Kept: journey '${kept.id}' in realm '${realm}' is named by ${kept.because.join('; ')}. Delete what names it first, or use --force.`;
}

/**
 * Deletes every journey of the realm that nothing outside the run names, then
 * every orphaned node of the realm, as the regular delete of all journeys does.
 * @param {TreeSkeleton[]} journeys the journeys to delete
 * @param {string} realm the realm
 * @param {boolean} dryRun true to show what would be deleted and delete nothing
 * @param {boolean} allowFailures true to succeed although a delete failed
 * @returns {Promise<boolean>} true if nothing failed, or the failures are allowed
 */
async function deleteSparing(
  journeys: TreeSkeleton[],
  realm: string,
  dryRun: boolean,
  allowFailures: boolean
): Promise<boolean> {
  const run = new OperationRun({ unit: 'deletion', allowFailures });
  for (const journey of journeys) {
    const id = journey._id as string;
    if (
      refuseListedId({
        run,
        subject: 'Journey',
        listedId: id,
        label: `journey ${shownIdInSingleQuotes(id)} in realm '${printable(realm)}'`,
        where: ` in realm '${printable(realm)}'`,
      })
    ) {
      continue;
    }
    if (dryRun) {
      printMessage(
        `Dry run: would delete journey '${id}' in realm '${realm}'.`
      );
      continue;
    }
    try {
      // the library answers a failed delete with a status that carries the error
      const status = await frodo.authn.journey.deleteJourney(id, {
        deep: false,
        verbose: false,
        progress: false,
      });
      if (status.status !== 'success') {
        throw (
          (status as { error?: FrodoError }).error ??
          new Error(`Journey '${id}' in realm '${realm}' could not be deleted.`)
        );
      }
      run.recordSuccess();
      printMessage(`Deleted journey '${id}' in realm '${realm}'.`);
    } catch (error) {
      printError(error as Error);
      run.recordFailure(`journey '${id}' in realm '${realm}'`, causeOf(error));
    }
  }
  try {
    const listed = await frodo.authn.node.findOrphanedNodes();
    const describeNode = (node: NodeSkeleton) =>
      `orphaned node '${node._id}' (${node._type._id}) in realm '${realm}'`;
    // the library puts the id of a node into the path of the delete as it is: a node whose id is not a plain name is refused
    const orphans = listed.filter(
      (node) =>
        !refuseListedId({
          run,
          subject: 'The orphaned node',
          listedId: node._id,
          label: `orphaned node ${shownIdInSingleQuotes(node._id)} (${printable(node._type._id)}) in realm '${printable(realm)}'`,
          where: ` in realm '${printable(realm)}'`,
        })
    );
    if (listed.length === 0) {
      printMessage(`No orphaned nodes found in realm '${realm}'.`);
    } else if (dryRun) {
      for (const node of orphans) {
        printMessage(`Dry run: would delete ${describeNode(node)}.`);
      }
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
        if (!failed.has(node._id))
          printMessage(`Deleted ${describeNode(node)}.`);
      }
    }
  } catch (error) {
    printError(error, `Error deleting the orphaned nodes of realm '${realm}'`);
    run.recordFailure(`the orphaned nodes of realm '${realm}'`, causeOf(error));
  }
  return run.finish();
}

/**
 * Deletes the journeys of one realm, keeping the ones that an object outside
 * the run names. The realm is the active realm of the state.
 * @param {object} run what to do
 * @param {string} run.realm the realm
 * @param {boolean} run.dryRun true to show what would be deleted and delete nothing
 * @param {boolean} run.allowFailures true to succeed although a delete failed
 * @param {boolean} run.force true to clear the holders of a kept journey and delete it
 * @param {ReadonlySet<string>} run.before the steps this run has run before the journeys
 * @param {ReadonlySet<string>} [run.stillThere] what those steps left standing, as `<step>:<id>`: the holders that a step spared
 * @param {SelfIdentity[]} [run.self] the identities of the run: a journey that one of them names is kept also with `--force`
 * @param {ReadonlySet<string>} [run.leftAlone] the steps that a preset leaves alone: a journey that their objects name stays, which is expected
 * @param {ReadonlySet<string>} [run.presetHeld] the holders that a preset keeps by name, as `<step>:<id>`: a journey that they name stays, which is expected
 * @param {KeepRule} [run.keep] why a journey is kept by name (a preset, or a default that the run writes names it): it is said and not deleted, and that is no error
 * @returns {Promise<JourneysOutcome>} the outcome
 */
export async function deleteJourneysOfRealm({
  realm,
  dryRun,
  allowFailures,
  force,
  before,
  stillThere = new Set(),
  self = [],
  leftAlone = new Set(),
  presetHeld = new Set(),
  keep,
}: {
  realm: string;
  dryRun: boolean;
  allowFailures: boolean;
  force: boolean;
  before: ReadonlySet<string>;
  stillThere?: ReadonlySet<string>;
  self?: SelfIdentity[];
  leftAlone?: ReadonlySet<string>;
  presetHeld?: ReadonlySet<string>;
  keep?: KeepRule;
}): Promise<JourneysOutcome> {
  let journeys: TreeSkeleton[];
  try {
    journeys = await frodo.authn.journey.readJourneys();
  } catch (error) {
    printError(error, `Error reading the journeys of realm '${realm}'`);
    return { ok: false, kept: [] };
  }
  // what is kept by name is left as it is, whatever names it
  const keptByName: string[] = [];
  const others = journeys.filter((journey) => {
    const why = keep?.(journey._id as string);
    if (why === undefined) return true;
    printMessage(
      `Keeping journey '${printable(journey._id as string)}' in realm '${realm}': ${why}.`
    );
    keptByName.push(journey._id as string);
    return false;
  });
  const kept = await keptJourneys(
    others.map((journey) => journey._id as string),
    before,
    self,
    stillThere,
    leftAlone,
    presetHeld
  );
  // the regular delete of all journeys deletes inside the library, where the CLI cannot refuse an id: a
  // journey whose id is not a plain name, or is no text at all (a listing can hold a number or null), sends the run
  // through the one-by-one delete, which can
  const unsafe = journeys.some(
    (journey) => typeof journey._id !== 'string' || !isPlainName(journey._id)
  );
  if (kept.length === 0 && !unsafe && keptByName.length === 0) {
    const ok = await configManagerDeleteJourneys(
      undefined,
      realm,
      dryRun,
      allowFailures
    );
    return { ok, kept: [] };
  }
  const keptIds = new Set(kept.map((journey) => journey.id));
  let ok = await deleteSparing(
    others.filter((journey) => !keptIds.has(journey._id as string)),
    realm,
    dryRun,
    allowFailures
  );
  const stillKept: string[] = [];
  const stays: string[] = [...keptByName];
  for (const journey of kept) {
    // what a preset keeps is never deleted and never cleared out of: its journey stays, and that is what was asked for
    if (Object.hasOwn(journey, 'preset') && !journey.unreadable) {
      printMessage(sparedLine(journey, realm));
      continue;
    }
    // --force clears what it has read; a journey whose holders could not be read
    // may be named by an AI agent that could no longer be changed once the
    // journey is gone, so it is kept with --force too; so is a journey that the
    // identity of the run names, because the run never clears what it logs in with
    if (!force || journey.unreadable || journey.identity.length > 0) {
      printMessage(keptLine(journey, realm, force), 'error');
      stillKept.push(`journey '${journey.id}' in realm '${realm}'`);
      stays.push(journey.id);
      continue;
    }
    const forced = await configManagerDeleteJourneys(
      journey.id,
      realm,
      dryRun,
      allowFailures,
      { force: true }
    );
    ok = ok && forced;
  }
  return { ok, kept: stillKept, ...(stays.length > 0 ? { stays } : {}) };
}
