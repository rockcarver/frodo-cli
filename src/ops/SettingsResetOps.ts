import { state } from '@rockcarver/frodo-lib';
import { printMessage, verboseMessage } from '../utils/terminal/Console';
import { deploymentMapReset, type ResetStep } from './ConfigDeleteReset';
import {
  answerOf,
  lineOf,
  placeOf,
  rowsBaselineOf,
  rowsOf,
} from './ConfigDeleteResetRun';
import { RESET_RUNS, type ResetRun } from './ConfigDeleteResetRuns';
import { isRootRealm } from './ConfigDeleteScope';
import { baselineOf, type Deployment } from './ConfigDeleteSteps';

/**
 * The reset of one settings type, for the `reset` command of its group. It uses the rows, the writers and the lines of
 * `frodo config delete --all --reset`, for one type and, for a type of a realm, the one realm of the command. It asks no
 * question: the command names the one object that it overwrites, and `-d` says which of its keys would change.
 */

/** What a test may replace: the writers and the day that counts as today. */
export type ResetSettingsDeps = {
  writers?: Readonly<Record<string, ResetRun>>;
  now?: () => Date;
};

/** The table entry of a settings type on a deployment type, if it has one. */
function entryOf(deployment: string, type: string): ResetStep | undefined {
  return Object.hasOwn(deploymentMapReset, deployment)
    ? deploymentMapReset[deployment as Deployment].find(
        (entry) => entry.type === type
      )
    : undefined;
}

/**
 * Returns one settings type to its verified default, after the login. A type of a realm is reset in the active realm.
 * @param {string} type the name of the settings type (a name of `config pull all`)
 * @param {boolean} dryRun true to show which keys would change and write nothing. Default: false
 * @param {ResetSettingsDeps} deps what a test replaces
 * @returns {Promise<boolean>} true if the settings are at their default or, in a dry run, would be, false otherwise: a type without a verified default, settings that the tenant does not hold, a read or a write that failed
 */
export async function resetSettings(
  type: string,
  dryRun: boolean = false,
  deps: ResetSettingsDeps = {}
): Promise<boolean> {
  const deployment = state.getDeploymentType();
  const entry = entryOf(deployment, type);
  if (entry === undefined) {
    printMessage(
      `There is no reset of ${type} on a ${deployment} deployment. Nothing was changed.`,
      'error'
    );
    return false;
  }
  const realm = entry.scope === 'realm' ? state.getRealm() : undefined;
  if (realm !== undefined && isRootRealm(realm)) {
    printMessage(
      `The root realm has no ${type} settings on Identity Cloud: name a realm after the host. Nothing was changed.`,
      'error'
    );
    return false;
  }
  const item = {
    entry,
    ...(realm === undefined ? {} : { realm }),
    action: 'call' as const,
  };
  const where = placeOf(item);

  const today = (deps.now ?? (() => new Date()))().toISOString().slice(0, 10);
  const source = rowsBaselineOf(deployment, baselineOf(deployment), today);
  const rows = rowsOf(source, today);
  if (rows.problems.length > 0) {
    printMessage(
      `The default settings cannot be used: ${rows.problems[0]}. Nothing was changed.`,
      'error'
    );
    return false;
  }
  const row = entry.source === 'row' ? rows.find(type, realm) : undefined;
  if (row === undefined) {
    printMessage(
      `${where}: no verified default: kept. Nothing was changed.`,
      'error'
    );
    return false;
  }
  verboseMessage(
    `The default was read from a new Identity Cloud tenant on ${source.manifest.harvestedOn}.`
  );

  const answer = await answerOf(
    { ...item, row },
    {
      writers: deps.writers ?? RESET_RUNS,
      dryRun,
      setRealm: (name) => state.setRealm(name),
    }
  );
  const line = lineOf(where, answer, dryRun, false);
  const done = answer.outcome === 'reset' || answer.outcome === 'already';
  // what did not end at the default is said as an error, also an object that the tenant does not hold
  if (done) printMessage(line.text);
  else printMessage(line.text, 'error');
  return done;
}
