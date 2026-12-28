import confirm from '@inquirer/confirm';
import { frodo, state } from '@rockcarver/frodo-lib';
import { isNotFoundError } from '../utils/advice/ErrorCause';
import { confirmProceed } from '../utils/BulkDeleteGuard';
import {
  byFeatureId,
  INSTALLED,
  shownStatusOf,
  UNINSTALLED,
  type FeatureRow,
  type FeatureSource,
} from '../utils/domain/FeatureRows';
import { secondsToMilliseconds } from '../utils/operation/SecondsOption';
import c from '../utils/terminal/ColorTheme';
import {
  createTable,
  printDocument,
  printError,
  printMessage,
} from '../utils/terminal/Console';
import { terminalSafe } from '../utils/terminal/TerminalSafe';
import { featureAdvice } from './FeatureAdvice';
import {
  definitionDriftFindings,
  diagnosisText,
  hasFunctionalProblem,
  installRefusedText,
  type FeatureDiagnosis,
} from './FeatureDiagnosis';
import { featureOutcome } from './FeatureOutcome';
import {
  cloudValidateMessage,
  isUnknownToIdm,
  lookUpCloudFeature,
  notApplicableNote,
  readFeatureList,
  type CloudLookup,
} from './FeatureSources';

const {
  readIdmFeatures,
  hasIdmFeature,
  validateIdmFeature,
  installIdmFeature,
  diagnoseIdmFeature,
  canDiagnoseIdmFeature,
} = frodo.cloud.idmFeature;

/**
 * Prompts for confirmation before a change, printing a warning first.
 * @param {string} warning warning message printed before the prompt
 * @param {string} question the yes/no question to prompt
 * @param {boolean} skipConfirmation true to skip the prompt and proceed
 * @return {Promise<boolean>} a promise that resolves to true if the change should proceed
 */
async function confirmChange(
  warning: string,
  question: string,
  skipConfirmation: boolean
): Promise<boolean> {
  printMessage(warning, 'warn');
  if (skipConfirmation) {
    return true;
  }
  if (!process.stdin.isTTY) {
    printMessage(
      '\nRefusing to prompt for confirmation without an interactive terminal. Use -y/--yes to proceed non-interactively.',
      'error'
    );
    return false;
  }
  return confirm({ message: terminalSafe(question), default: false });
}

/**
 * The failures a feature action reported, one indented line each.
 * @param {string[]} failures the failures, as the tenant lists them
 * @return {string[]} the lines, none when there are no failures
 */
function failureLines(failures: string[]): string[] {
  return failures.map((failure) => `  - ${failure}`);
}

/** What a command of `frodo feature` waits for, and where it looks. */
export type FeatureActionOptions = {
  /** `idm` or `cloud`; the library finds the source of the id when not given. */
  source?: FeatureSource;
  /** Wait until the platform reports the new status (cloud features only). */
  wait?: boolean;
  /** How long to wait, in seconds; the library's default when not given. */
  timeoutSeconds?: number;
};

/** What the platform answered to an install or an uninstall of a cloud feature. */
type CloudActionResult = Awaited<
  ReturnType<typeof frodo.cloud.env.installEnvFeature>
>;

/** How long the library waits when no time is given, in seconds: named in the message only. */
const DEFAULT_WAIT_SECONDS = 1200;

/**
 * List the features of IDM and of the environment, or of one of the two. A
 * source that the login cannot read is said in one line and does not fail the
 * command, unless it is the only source that was asked for; a source that
 * failed does. The plain form is the ids and nothing else, one per line, sorted
 * over both sources; an id that both sources hold is printed once. The table of
 * `long` has a row for each, in the same order. The status of an IDM feature in
 * the table is read from its installed version ({@link shownStatusOf}); `json`
 * prints the rows as the library gave them.
 * @param {object} [options] options
 * @param {boolean} [options.long=false] a table with source, status and versions
 * @param {boolean} [options.json=false] print the rows and the outcome of each source as JSON
 * @param {FeatureSource} [options.source] list the features of this source only
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listFeatures({
  long = false,
  json = false,
  source,
}: {
  long?: boolean;
  json?: boolean;
  source?: FeatureSource;
} = {}): Promise<boolean> {
  try {
    const { rows, outcomes } = await readFeatureList(source);
    if (json) {
      printMessage(
        JSON.stringify(
          {
            rows,
            // the error of an outcome stays out: the reason says what it says
            outcomes: outcomes.map(({ source, outcome, reason }) => ({
              source,
              outcome,
              reason,
            })),
          },
          null,
          2
        ),
        'data'
      );
    } else if (long) {
      const table = createTable([
        'Id',
        'Source',
        'Status',
        'Installed\nVersion',
        'Available\nVersion',
      ]);
      for (const row of [...rows].sort(byFeatureId)) {
        table.push([
          row.id,
          row.source,
          shownStatusOf(row),
          row.installedVersion
            ? c.positive(row.installedVersion)
            : c.muted('-'),
          row.availableVersions.join(', '),
        ]);
      }
      printMessage(table.toString(), 'data');
    } else {
      const ids = new Set([...rows].sort(byFeatureId).map((row) => row.id));
      for (const id of ids) printMessage(id, 'data');
    }
    let successful = true;
    for (const outcome of outcomes) {
      if (outcome.outcome === 'failed') {
        printError(outcome.error, `Error listing ${outcome.source} features`);
        successful = false;
      } else if (outcome.outcome === 'not-applicable') {
        // the one source that was asked for cannot be read
        if (source) successful = false;
        if (!json) {
          printMessage(
            notApplicableNote(outcome.source),
            source ? 'error' : 'warn'
          );
        }
      }
    }
    return successful;
  } catch (error) {
    printError(error, 'Error listing features');
  }
  return false;
}

/** The line that follows the failure of a lookup of a feature. */
const LOOKUP_HINT =
  'Run "frodo feature list" to see the features of this tenant, and which of them this login can read.';

/**
 * Describe one feature of IDM or of the environment.
 * @param {string} featureId feature id, e.g. 'aiagent' or 'remote-mcp'
 * @param {object} [options] options
 * @param {FeatureSource} [options.source] `idm` or `cloud`; found by the id when not given
 * @param {boolean} [options.json=false] print the feature as JSON
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeFeature(
  featureId: string,
  { source, json = false }: { source?: FeatureSource; json?: boolean } = {}
): Promise<boolean> {
  try {
    const row = await frodo.cloud.feature.readFeature(featureId, source);
    if (json) {
      printMessage(JSON.stringify(row, null, 2), 'data');
    } else {
      printDocument([
        { heading: row.id },
        {
          block: [
            ['Source', row.source],
            ['Status', shownStatusOf(row)],
            ['Installed version', row.installedVersion ?? UNINSTALLED],
            ['Available versions', row.availableVersions.join(', ') || '-'],
          ],
        },
      ]);
    }
    return true;
  } catch (error) {
    printError(error, `Error describing feature "${featureId}"`);
    printMessage(LOOKUP_HINT, 'info');
  }
  return false;
}

/**
 * What to tell the user whose feature id the tenant does not know: the id, the
 * ids the tenant does know when the list can be read (a refused read leaves
 * the list out: it is a courtesy, not the reason), and the command that shows
 * which of them are installed. When the features of the environment could not
 * be read, that is said too: the id may be one of them.
 * @param {string} featureId the feature id the tenant answered 404 for
 * @param {CloudLookup} cloud what is known about the id among the cloud features
 * @returns {Promise<string>} the message
 */
async function unknownFeatureMessage(
  featureId: string,
  cloud: CloudLookup
): Promise<string> {
  let known: string[] = [];
  try {
    known = (await readIdmFeatures()).map((feature) => feature._id);
  } catch {
    // the list is left out
  }
  return [
    `Feature "${featureId}" does not exist on this tenant.`,
    known.length > 0 ? `Features of this tenant: ${known.join(', ')}.` : '',
    cloud === 'unreadable'
      ? 'This login cannot read the cloud features, so the id of one is not recognised here.'
      : '',
    `Run "${c.command('frodo feature list --long')}" to see which are installed.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Validate whether an IDM tenant-configuration feature is installable,
 * without installing it, and diagnose it when the library can. A feature of the
 * environment is not checked: the command says so and succeeds. For a feature
 * the library can diagnose (today `aiagent`) the diagnosis comes first: one
 * line per finding, with a summary and, when a repair can fix something, the
 * command for it. Then comes the summary of the validation and, when it cannot
 * be installed, the reasons, one per line; when every reason says that the
 * configuration is already in the tenant, one more line says what that means.
 * All of it goes to stdout, so that the explanation stays with the lines it
 * explains: on a healthy tenant the validation lists every definition of the
 * feature as a failure, and that is expected.
 * Finding that a feature cannot be installed is a result, not an error: the
 * check ran, so this returns true; a diagnosis that finds a functional problem
 * (a finding of severity `error`) makes it return false, so that the command
 * can serve as a health check in a pipeline. A feature the library cannot
 * diagnose (`canDiagnoseIdmFeature` of the library says which, without a
 * request) prints what it always printed and sends the requests it always
 * sent. A feature id that the tenant does
 * not know is said so, with the ids it does know, and the check fails.
 * @param {string} featureId feature id, e.g. 'aiagent'
 * @param {object} [options] options
 * @param {boolean} [options.json=false] print the diagnosis as JSON and nothing else
 * @returns {Promise<boolean>} true if the check ran and found no functional problem, false otherwise
 */
export async function validateFeature(
  featureId: string,
  { json = false }: { json?: boolean } = {}
): Promise<boolean> {
  try {
    if (json) {
      const diagnosis = await diagnoseIdmFeature(featureId);
      // an id that IDM does not know may be a cloud feature, which is not checked
      if (
        isUnknownToIdm(diagnosis) &&
        (await lookUpCloudFeature(featureId)) === 'listed'
      ) {
        printMessage(
          JSON.stringify({ ...diagnosis, source: 'cloud' }, null, 2),
          'data'
        );
        return true;
      }
      printMessage(JSON.stringify(diagnosis, null, 2), 'data');
      return !hasFunctionalProblem(diagnosis);
    }
    let result: Awaited<ReturnType<typeof validateIdmFeature>>;
    try {
      result = await validateIdmFeature(featureId);
    } catch (error) {
      // only the validation answers 404 for an id the tenant does not know
      if (!isNotFoundError(error)) throw error;
      const cloud = await lookUpCloudFeature(featureId);
      if (cloud === 'listed') {
        printMessage(cloudValidateMessage(featureId), 'info');
        return true;
      }
      printMessage(await unknownFeatureMessage(featureId, cloud), 'error');
      return false;
    }
    const { succeeded, message, failures } = featureOutcome(result);
    // The diagnosis is asked for after the validation (the requests and their
    // order are what they always were) but printed first: it says whether the
    // feature works, which is what the failures of the validation of an
    // installed feature cannot say.
    // A feature the library cannot diagnose gets no diagnosis: the library would
    // only read the registry entry again, and the command must keep sending the
    // one request it always sent (the recorded end-to-end test of
    // `feature validate -i groups` replays exactly that). `--json` and `--repair`
    // always ask the library, which stays the authority on what it can diagnose.
    let diagnosis: FeatureDiagnosis | undefined;
    let diagnosisError: unknown;
    if (canDiagnoseIdmFeature(featureId)) {
      try {
        diagnosis = await diagnoseIdmFeature(featureId);
      } catch (error) {
        diagnosisError = error;
      }
    }
    if (diagnosis?.supported) {
      printMessage(`${diagnosisText(diagnosis)}\n`, 'data');
    }
    printMessage(
      [
        `${succeeded ? c.positive('Valid') : c.negative('Invalid')}${message ? `: ${message}` : ''}`,
        ...failureLines(failures),
      ].join('\n'),
      'data'
    );
    const advice = featureAdvice(result);
    if (advice) printMessage(advice, 'data');
    // a diagnosis that cannot be made is an error, after what was printed above
    if (diagnosisError) throw diagnosisError;
    if (diagnosis?.supported) return !hasFunctionalProblem(diagnosis);
    return true;
  } catch (error) {
    printError(error, `Error validating feature "${featureId}"`);
  }
  return false;
}

/**
 * Install a feature. The id decides the source, unless one is named: a cloud
 * feature is installed by `installCloudFeature`; an IDM tenant-configuration
 * feature is irreversible -- uninstalling requires contacting Ping support and
 * rolling back the tenant -- and follows the rest of this text. Refuses
 * unless explicitly confirmed, or already installed. An install that the
 * tenant reports as failed prints its reasons, one per line, and fails.
 * For a feature the library can diagnose (`canDiagnoseIdmFeature`) the
 * diagnosis comes first: when definitions of the feature are in the tenant but
 * differ from the original, the registry reads "uninstalled" and an install
 * would add them a second time, so it refuses (with `-y` too), says what is
 * different and names the commands that look at it and repair it, and sends
 * nothing to the install endpoint. A diagnosis that cannot be made fails the
 * command; any other feature is installed as it always was.
 * @param {string} featureId feature id, e.g. 'aiagent' or 'remote-mcp'
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @param {FeatureActionOptions} [options] the source and, for a cloud feature, the wait
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function installFeatureCli(
  featureId: string,
  skipConfirmation: boolean = false,
  { source, wait, timeoutSeconds }: FeatureActionOptions = {}
): Promise<boolean> {
  try {
    // a named IDM feature needs no look at the environment
    const row =
      source === 'idm'
        ? undefined
        : await frodo.cloud.feature.readFeature(featureId, source);
    if (row?.source === 'cloud') {
      return await installCloudFeature(row, skipConfirmation, {
        wait,
        timeoutSeconds,
      });
    }
    if (wait) {
      printMessage(
        '--wait applies to cloud features only: the install of an IDM feature ends with its answer.',
        'info'
      );
    }
    if (await hasIdmFeature(featureId)) {
      printMessage(`Feature "${featureId}" is already installed.`, 'info');
      return true;
    }
    // The registry reads "uninstalled" also when the definitions of the
    // feature are in the tenant but differ from the original, and installing
    // then would add them a second time: for a feature the library can
    // diagnose, ask it before anything is asked of the user or the tenant.
    // A diagnosis that cannot be made is an error (caught below): the install
    // does not go ahead on a guess.
    if (canDiagnoseIdmFeature(featureId)) {
      const diagnosis = await diagnoseIdmFeature(featureId);
      const drift = diagnosis.supported
        ? definitionDriftFindings(diagnosis)
        : [];
      if (drift.length > 0) {
        printMessage(installRefusedText(featureId, drift), 'error');
        return false;
      }
    }
    if (
      !(await confirmChange(
        `This installs the "${featureId}" feature. This cannot be undone. Uninstalling or disabling a feature requires contacting Ping support and rolling back the environment.`,
        `Install feature "${featureId}"? This cannot be undone. Continue? (y|n):`,
        skipConfirmation
      ))
    ) {
      printMessage('Install aborted.', 'warn');
      return false;
    }
    const { succeeded, message, failures } = featureOutcome(
      await installIdmFeature(featureId)
    );
    if (!succeeded) {
      printMessage(
        [
          `Install failed${message ? `: ${message}` : '.'}`,
          ...failureLines(failures),
        ].join('\n'),
        'error'
      );
      return false;
    }
    printMessage(`Installed feature "${featureId}".`, 'success');
    return true;
  } catch (error) {
    printError(error, `Error installing feature "${featureId}"`);
  }
  return false;
}

/**
 * The wait of the library for an install or an uninstall: none unless asked.
 * @param {FeatureActionOptions} options the options of the command
 * @returns {object | undefined} the options of the library call
 */
function waitOptions({ wait, timeoutSeconds }: FeatureActionOptions) {
  if (!wait) return undefined;
  return {
    wait,
    ...(timeoutSeconds === undefined
      ? {}
      : { timeout: secondsToMilliseconds(timeoutSeconds) }),
  };
}

/**
 * Says that a wait is on, before the call that does not return until it ends.
 * @param {CloudActionResult['action']} action install or uninstall
 * @param {string} featureId the feature
 * @param {FeatureActionOptions} options the options of the command
 */
function announceWait(
  action: CloudActionResult['action'],
  featureId: string,
  { wait, timeoutSeconds = DEFAULT_WAIT_SECONDS }: FeatureActionOptions
): void {
  if (!wait) return;
  printMessage(
    `Waiting up to ${timeoutSeconds} seconds for the ${action} of feature "${featureId}". Interrupting stops the wait, not the ${action}.`,
    'info'
  );
}

/**
 * What came of an install or an uninstall of a cloud feature, said, and whether
 * it is a success: it is for a change that was accepted (and, with a wait, that
 * reached the status), and for a feature that is in the state already. An
 * install or uninstall that runs already, and a wait that timed out, fail.
 * @param {CloudActionResult} result the answer of the library
 * @param {FeatureActionOptions} options the options of the command
 * @returns {boolean} true if successful
 */
function reportCloudAction(
  result: CloudActionResult,
  { wait, timeoutSeconds = DEFAULT_WAIT_SECONDS }: FeatureActionOptions
): boolean {
  const { action, featureId, outcome } = result;
  const install = action === 'install';
  const check = `"frodo feature describe -i ${featureId}"`;
  if (outcome === 'already-installed') {
    printMessage(`Feature "${featureId}" is already installed.`, 'info');
    return true;
  }
  if (outcome === 'already-uninstalled') {
    printMessage(`Feature "${featureId}" is already uninstalled.`, 'info');
    return true;
  }
  if (wait && result.timedOut) {
    printMessage(
      `Feature "${featureId}" did not reach the status ${install ? INSTALLED : UNINSTALLED} within ${timeoutSeconds} seconds (status: ${result.status ?? 'not listed'}). The ${action} may still be running: check with ${check}.`,
      'error'
    );
    return false;
  }
  if (wait) {
    printMessage(
      `${install ? 'Installed' : 'Uninstalled'} feature "${featureId}".`,
      'success'
    );
    return true;
  }
  if (outcome === 'in-progress') {
    printMessage(
      `An install or uninstall of feature "${featureId}" is running already, so this command changed nothing. Run it again later, or check with ${check}.`,
      'error'
    );
    return false;
  }
  printMessage(
    `The ${action} of feature "${featureId}" was accepted and runs on. Check with ${check}, or use --wait.`,
    'success'
  );
  return true;
}

/**
 * Install a feature of the environment, after a question.
 * @param {FeatureRow} row the feature
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @param {FeatureActionOptions} options the wait
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
async function installCloudFeature(
  row: FeatureRow,
  skipConfirmation: boolean,
  options: FeatureActionOptions
): Promise<boolean> {
  if (row.status === INSTALLED) {
    printMessage(`Feature "${row.id}" is already installed.`, 'info');
    return true;
  }
  if (
    !(await confirmProceed({
      what: `install the feature "${row.id}"`,
      yes: skipConfirmation,
      dryRunAvailable: false,
      warning: `This installs the "${row.id}" feature of the environment, which can start workloads in the tenant. "frodo feature uninstall -i ${row.id}" removes it again.`,
      declined: 'Install aborted.',
    }))
  ) {
    return false;
  }
  announceWait('install', row.id, options);
  const { result } = await frodo.cloud.feature.installFeature(
    row.id,
    'cloud',
    waitOptions(options)
  );
  return reportCloudAction(result as CloudActionResult, options);
}

/**
 * Uninstall a feature of the environment, after a question. A feature of IDM
 * cannot be uninstalled: the library says why, before any request.
 * @param {string} featureId feature id, e.g. 'remote-mcp'
 * @param {boolean} skipConfirmation true to skip the confirmation prompt
 * @param {FeatureActionOptions} [options] the source and the wait
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function uninstallFeatureCli(
  featureId: string,
  skipConfirmation: boolean = false,
  { source, wait, timeoutSeconds }: FeatureActionOptions = {}
): Promise<boolean> {
  try {
    const row =
      source === 'idm'
        ? undefined
        : await frodo.cloud.feature.readFeature(featureId, source);
    if (row?.source !== 'cloud') {
      // the library refuses an IDM feature, and says why
      await frodo.cloud.feature.uninstallFeature(featureId, 'idm');
      return false;
    }
    if (row.status === UNINSTALLED) {
      printMessage(`Feature "${featureId}" is already uninstalled.`, 'info');
      return true;
    }
    if (
      !(await confirmProceed({
        what: `uninstall the feature "${featureId}"`,
        yes: skipConfirmation,
        dryRunAvailable: false,
        warning: `This uninstalls the "${featureId}" feature of the environment from ${state.getHost()}: what it provides stops working until it is installed again.`,
        declined: 'Uninstall aborted.',
      }))
    ) {
      return false;
    }
    const options = { wait, timeoutSeconds };
    announceWait('uninstall', featureId, options);
    const { result } = await frodo.cloud.feature.uninstallFeature(
      featureId,
      'cloud',
      waitOptions(options)
    );
    return reportCloudAction(result as CloudActionResult, options);
  } catch (error) {
    printError(error, `Error uninstalling feature "${featureId}"`);
  }
  return false;
}
