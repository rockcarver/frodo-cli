import {
  frodo,
  type PullResult,
  type SecretSkeleton,
  type SecretsPrunePlan,
  type SecretsPushOutcome,
  type VersionOfSecretSkeleton,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { csvEscape, friendlyTimestamp } from '../../utils/configtree/FrConfig';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import { refuseListedId } from '../../utils/ListedId';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../../utils/terminal/Console';
import { pullIntoFolder, pushIntoFolder } from '../FileSetRuns';

const { getFilePath, getWorkingDirectory } = frodo.utils;
const {
  readSecrets,
  deleteSecret,
  pullSecretsConfig,
  pushSecretsConfig,
  findSecretsConfigVersionsToPrune,
} = frodo.cloud.secret;

/** The folder of the secrets in the tree that `pull secrets` writes and `push secrets` reads. */
const SECRETS_FOLDER = 'esvs/secrets';

// The words of the library that these commands read: a finding of a pull and the outcome of a push hold a message and an id and
// no code that tells these two cases from the others, and the words are not a promise of the library (the functions are
// experimental), so rows of `ConfigManagerSecretsFakeTenant.test.js` that run the real library pin them: a reworded message
// turns such a row red.
/** The finding of a pull of one secret for an id that the list of the tenant does not hold. */
const NOT_IN_THE_LIST = 'the list holds no secret with this id';
/** The error of the outcome of a push that was given an id, found no file that holds it, and found no file that failed. */
const NO_FILE_HOLDS_THE_SECRET =
  'No file of the folder esvs/secrets holds the secret that was selected.';

/**
 * Whether the pull of one secret found nothing to select: the list of the tenant holds no secret with the id, or the library
 * refuses the selection itself (an id that selects nothing). Neither is a failure that `--allow-failures` allows.
 * @param {PullResult} pulled what the library gave for the selection
 * @param {string} id the id that was selected
 * @returns {boolean} true when nothing was selected
 */
function isMissingFrom(pulled: PullResult, id: string): boolean {
  return (
    pulled.fileSet.files.length === 0 &&
    pulled.findings.some((finding) =>
      finding.id === undefined
        ? finding.kind === 'refused'
        : finding.id === id && finding.message === NOT_IN_THE_LIST
    )
  );
}

/**
 * Print the secrets of the tenant as CSV: names and settings, never a value.
 * @param {SecretSkeleton[]} secrets the secrets
 */
function printSecretsReport(secrets: SecretSkeleton[]): void {
  printMessage(
    'Name, Description, Encoding, Use in Placeholders, Last Changed',
    'data'
  );
  for (const secret of secrets) {
    printMessage(
      [
        secret._id,
        csvEscape(secret.description),
        secret.encoding,
        secret.useInPlaceholders,
        friendlyTimestamp(secret.lastChangeDate),
      ].join(','),
      'data'
    );
  }
}

/**
 * Export all secrets to individual files in fr-config-manager format: the library's pull of the secrets
 * (`pullSecretsConfig`), run through `pullIntoFolder` of `src/ops/FileSetRuns.ts` as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). A file holds a placeholder for each value and never a value
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0013-secrets-are-never-exported-in-the-clear.md,
 * secrets are never exported in the clear); the report reads the list with `readSecrets` and holds no value either.
 * Every secret is its own operation of an {@link OperationRun}: a secret that cannot be exported is printed and named in one
 * summary, and the others are still written. Secrets that cannot be read at all fail the command whatever `--allow-failures`
 * says, and so does the report, which is one operation.
 * @param {boolean} activeOnly true to write one placeholder for each secret, false to write one for each version
 * @param {boolean} report true to report in csv format
 * @param {boolean} allowFailures true to succeed although some secrets could not be exported (the failures are still summarised)
 * @param {string} id optional id of the one secret to export or report (the report holds that secret only). The id is looked for in the list of all secrets that the export reads, so no other request is made for it. An empty id selects nothing (the command refuses an empty value before it connects); an id that no secret has fails the command.
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerExportSecrets(
  activeOnly?: boolean,
  report?: boolean,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Reading secrets...`
  );
  const notFound = () => {
    stopProgressIndicator(spinnerId, `Secret '${id}' not found.`, 'fail');
    return false;
  };
  const read = (secrets: number | string) =>
    stopProgressIndicator(
      spinnerId,
      `Successfully read ${secrets} secrets.`,
      'success'
    );
  try {
    if (report) {
      let secrets = await readSecrets();
      if (id !== undefined) {
        secrets = secrets.filter((secret) => secret._id === id);
        if (secrets.length === 0) return notFound();
      }
      secrets.sort((a, b) => a._id.localeCompare(b._id));
      read(secrets.length);
      printSecretsReport(secrets);
      return true;
    }

    const pulled = await pullSecretsConfig(
      id === undefined ? undefined : { id },
      !!activeOnly
    );
    if (id !== undefined && isMissingFrom(pulled, id)) return notFound();
    // the secrets that the list held: those of the files and those that the pull could not put into one. A notice is about a
    // secret that has its file. A finding that names no secret may stand for one entry or for several, so then no number is said
    read(
      pulled.findings.some((finding) => finding.id === undefined)
        ? 'the'
        : pulled.fileSet.files.length +
            pulled.findings.filter((finding) => finding.kind !== 'notice')
              .length
    );

    const run = new OperationRun({
      unit: 'secret',
      allowFailures: allowFailures && id === undefined,
    });
    // the summary names a secret by its id, not by the path of its file
    const idByPath = new Map<string, string>(
      pulled.fileSet.files.map((file) => [
        file.path,
        JSON.parse(file.content)._id,
      ])
    );
    let exported = 0;
    const indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Exporting secrets'
    );
    const done = await pullIntoFolder(
      async () => pulled,
      'secret',
      run,
      { objectsOf: () => (path) => idByPath.get(path) },
      {
        onWritten: (paths) => {
          exported = paths.length;
        },
      }
    );
    if (done === undefined) {
      stopProgressIndicator(
        indicatorId,
        `Error exporting secrets to files`,
        'fail'
      );
      return false;
    }
    stopProgressIndicator(
      indicatorId,
      `${exported} secrets exported.`,
      run.hasFailures ? 'fail' : undefined
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error exporting secrets to files`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Whether the folder of the secrets is there, asked of the reader that the library is given, so that a push never takes a folder
 * for missing that the command takes for there: a folder of another spelling on a file system that ignores case is not the
 * folder, and a push that read nothing would succeed.
 * @returns {Promise<string | undefined>} the message for a folder that is not there, or undefined when it is
 * @throws {Error} if the reader cannot list the folder, for example a link that leads out of the folder of the file set
 */
async function missingSecretsFolder(): Promise<string | undefined> {
  const entries = await fsFileSetReader(getWorkingDirectory()).listDirectory(
    SECRETS_FOLDER
  );
  return entries
    ? undefined
    : `No secrets to import: the folder '${getFilePath(`${SECRETS_FOLDER}/`)}' does not exist`;
}

/**
 * What a push that was given an id makes of its outcomes: the outcomes of the files that are part of the run, and, when the id
 * is in no file that can be used, what to say about that. A file that the selection leaves alone (the selected secret is in
 * another file) is not part of the run, and the library's sentence for no file is said in the command's own words.
 * @param {SecretsPushOutcome[]} all the outcomes of the library
 * @param {string} secretName optional id that was selected
 * @returns the outcomes of the run, and the message when the selected secret is in no usable file
 */
function outcomesOfSelection<T extends { id: string; error?: Error }>(
  all: (T & { skipped?: string })[],
  secretName?: string
): { outcomes: T[]; missing?: string } {
  const outcomes = all.filter(
    (outcome) =>
      outcome.skipped === undefined &&
      outcome.error?.message !== NO_FILE_HOLDS_THE_SECRET
  );
  if (!secretName || outcomes.some((outcome) => outcome.id === secretName)) {
    return { outcomes };
  }
  // the file that `-i` most likely meant has said why it cannot be used; say for any other that no secret was found
  const fileOfName = `${SECRETS_FOLDER}/${secretName}.json`;
  return {
    outcomes,
    missing: outcomes.some((outcome) => outcome.id === fileOfName)
      ? 'No secrets pushed.'
      : `No matching secret found for ${secretName}`,
  };
}

/**
 * What `push secrets --prune` would delete, found without deleting anything:
 * the versions to delete per secret, the secrets that could not be checked, and
 * the run that counts the checks.
 */
export type SecretPushPruneCheck = {
  plan: { secretId: string; versions: VersionOfSecretSkeleton[] }[];
  notChecked: { secretId: string; reason?: string }[];
  run: OperationRun;
  /** what the prune keeps besides the active version, for the table that shows the plan */
  keepLoaded: boolean;
  keepDeactivated: boolean;
};

/**
 * Finds the versions that `push secrets --prune` would delete, without deleting
 * or importing anything: the library's preview of its push
 * (`findSecretsConfigVersionsToPrune`), which reads the files as the push reads
 * them. A secret that is not in the tenant yet has nothing to prune. A file that
 * cannot be used, or a secret whose versions cannot be read or whose answers do
 * not say which version is active or loaded, is reported, is listed as not
 * checked, is a failed operation of the run and does not stop the others. A
 * missing folder, a named secret that no usable file holds, and a list of
 * secrets that cannot be read are reported and end the check.
 * @param {string} secretName optional id of the secret to check (the `_id` that its file holds, never the name of the file)
 * @param {boolean} allowFailures true to let the run succeed although some secrets could not be checked
 * @returns {Promise<SecretPushPruneCheck | undefined>} what would be pruned, or undefined if nothing could be checked (the reason has been printed)
 */
export async function findSecretVersionsToPrune(
  secretName?: string,
  allowFailures: boolean = false
): Promise<SecretPushPruneCheck | undefined> {
  let indicatorId: string;
  let found: SecretsPrunePlan;
  try {
    const missingFolder = await missingSecretsFolder();
    if (missingFolder) {
      printMessage(missingFolder, 'error');
      return undefined;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Finding the versions to prune...'
    );
    found = await findSecretsConfigVersionsToPrune(
      fsFileSetReader(getWorkingDirectory()),
      secretName ? { id: secretName } : undefined
    );
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        'Error finding the versions to prune',
        'fail'
      );
    }
    printError(error);
    return undefined;
  }
  const { outcomes, missing } = outcomesOfSelection(found.outcomes, secretName);
  if (missing) {
    for (const outcome of outcomes) printError(outcome.error);
    stopProgressIndicator(indicatorId, missing, 'fail');
    return undefined;
  }
  const check: SecretPushPruneCheck = {
    plan: found.plan,
    notChecked: [],
    // the preview of one secret that is named answers as its run does: the option is not for it
    run: new OperationRun({
      unit: 'operation',
      allowFailures: allowFailures && !secretName,
    }),
    keepLoaded: found.keepLoaded,
    keepDeactivated: found.keepDeactivated,
  };
  for (const outcome of outcomes) {
    if (!outcome.error) {
      check.run.recordSuccess();
      continue;
    }
    const name = printable(outcome.id);
    const reason = printable(causeOf(outcome.error));
    printError(outcome.error, 'Error checking secret');
    check.notChecked.push({ secretId: name, reason });
    check.run.recordFailure(`check of secret ${name}`, reason);
  }
  stopProgressIndicator(
    indicatorId,
    check.notChecked.length === 0
      ? `Checked ${outcomes.length} ${outcomes.length === 1 ? 'secret' : 'secrets'}.`
      : `Could not check ${check.notChecked.length} of ${outcomes.length} secrets`,
    check.notChecked.length === 0 ? 'success' : 'fail'
  );
  return check;
}

/**
 * Print what a push did for one secret, as far as it got: the versions that the prune deleted, the secret that was created and
 * each version that was written. A version is unchanged when the tenant already held the value as its newest one. No value is
 * printed: the outcome of the library holds numbers only.
 * @param {SecretsPushOutcome} outcome what the library did for one file
 */
function printSecretOutcome(outcome: SecretsPushOutcome): void {
  const secret = `Secret ${printable(outcome.id)}`;
  for (const version of outcome.pruned ?? []) {
    printMessage(`${secret} pruned version ${printable(version)}`);
  }
  if (outcome.created) printMessage(`${secret} created`);
  for (const { version, unchanged } of outcome.versions ?? []) {
    printMessage(
      `${secret} ${unchanged ? 'unchanged' : 'created'} version ${printable(version)}`
    );
  }
}

/**
 * Import secrets to cloud from fr-config-manager format: the library's push of the secrets (`pushSecretsConfig`), run through
 * `pushIntoFolder` of `src/ops/FileSetRuns.ts`. The library reads every `.json` file of the folder, fills its placeholders and
 * writes each secret: a secret that the tenant does not hold is created, and each version of the file is written in the order
 * of the numbers, so that the last one is the active version. A secret that is created and names an ESV that the tenant does
 * not hold in its description is refused unless `--allow-unresolved-esv` is given. Every secret file is its own operation: one
 * that cannot be used or written is reported and does not stop the others, and one summary names the secrets that failed. A
 * missing secrets folder, or a named secret that no usable file holds, fails the command whatever `allowFailures` says.
 * @param {string} secretName optional id of the secret to import (the `_id` that its file holds, never the name of the file)
 * @param {boolean} prune if true, deletes the old versions of each secret that the tenant holds before its versions are written: all but the active one, the loaded one and the disabled ones
 * @param {boolean} allowFailures true to succeed although some secrets could not be imported (the failures are still summarised)
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportSecrets(
  secretName?: string,
  prune?: boolean,
  allowFailures: boolean = false
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing secrets...`
  );
  const failed = (message: string) => {
    stopProgressIndicator(indicatorId, message, 'fail');
    return false;
  };
  try {
    const missingFolder = await missingSecretsFolder();
    if (missingFolder) return failed(missingFolder);

    const run = new OperationRun({
      unit: 'secret',
      allowFailures: allowFailures && !secretName,
    });
    let outcomes: SecretsPushOutcome[] = [];
    let missing: string | undefined;
    const done = await pushIntoFolder(
      async (reader) => {
        const all = await pushSecretsConfig(
          reader,
          secretName ? { id: secretName } : undefined,
          !!prune
        );
        ({ outcomes, missing } = outcomesOfSelection(all, secretName));
        return outcomes;
      },
      'secret',
      run,
      printSecretOutcome
    );
    if (done === undefined) return failed(`Error importing secrets.`);
    if (missing) return failed(missing);
    if (outcomes.length === 0) {
      // nothing to import, when no secret was named, is a success
      stopProgressIndicator(indicatorId, 'No secrets found to import', 'warn');
      return true;
    }

    stopProgressIndicator(
      indicatorId,
      `Finished importing secrets.`,
      run.hasFailures ? 'fail' : undefined
    );

    // only a secret that was written without a failure says whether its active version changed
    const updated = outcomes.filter((outcome) => outcome.changed).length;
    const unchanged = outcomes.filter(
      (outcome) => outcome.changed === false
    ).length;
    printMessage(
      updated > 0
        ? `Changes made to secrets: ${updated} updated, ${unchanged} unchanged`
        : `No changes, (${unchanged} secrets(s) already up to date)`
    );

    return run.finish();
  } catch (error) {
    printError(error, `Error importing secrets.`);
    return failed(`Error importing secrets.`);
  }
}

/**
 * Reads the secrets of the tenant for something that deletes. A listing that
 * fails, or that is not a list, is reported and is not "no secrets": the caller
 * deletes nothing then.
 * @returns {Promise<SecretSkeleton[] | undefined>} the secrets, or undefined if they could not be read (the error has been printed)
 */
async function readSecretsOrReport(): Promise<SecretSkeleton[] | undefined> {
  try {
    const secrets = await readSecrets();
    if (!Array.isArray(secrets)) {
      throw new Error('Error reading secrets: the answer is not a list.');
    }
    return secrets;
  } catch (error) {
    printError(error);
    return undefined;
  }
}

/**
 * Shows what deleting all secrets would delete, for the question that is asked
 * first: every secret by name, how many there are, and that the values of a
 * deleted secret cannot be recovered. Nothing is deleted.
 * @returns {Promise<boolean>} False if the secrets cannot be read; otherwise true.
 */
export async function showSecretDeletePlan(): Promise<boolean> {
  const secrets = await readSecretsOrReport();
  if (!secrets) return false;
  if (secrets.length === 0) {
    printMessage('No secrets found to delete.');
    return true;
  }
  for (const secret of secrets) {
    printMessage(`Dry run: Deleting secret: ${secret._id}`);
  }
  printMessage(
    `${secrets.length} ${secrets.length === 1 ? 'secret' : 'secrets'} would be deleted. The values of a deleted secret cannot be recovered.`,
    'warn'
  );
  return true;
}

/**
 * Delete secrets from the tenant: the one with the given name, or all of them.
 * A secret that cannot be deleted does not stop the others; one summary names
 * the secrets that failed. Secrets that cannot be read fail the command and
 * nothing is deleted, whatever `allowFailures` says.
 * @param {string} name Optional exact secret ID. If omitted (undefined), targets all secrets. An empty name is an error, never "all".
 * @param {boolean} dryRun Show matching secret IDs without deleting them.
 * @param {boolean} allowFailures True to succeed although some secrets could not be deleted (the failures are still summarised)
 * @returns {Promise<boolean>} False if the name is empty, reading or any deletion fails (unless failures are allowed for a deletion), or a named secret is not found; true otherwise, also when there is nothing to delete.
 */
export async function configManagerDeleteSecrets(
  name?: string,
  dryRun = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  // "not given" and "given but empty" are different: an empty name must never
  // select every secret
  const named = name !== undefined;
  if (named && name.trim() === '') {
    printMessage(
      'The secret id (-i) must not be empty. To delete all secrets, use -a.',
      'error'
    );
    return false;
  }
  const secrets = await readSecretsOrReport();
  if (!secrets) return false;
  const selectedSecrets = named
    ? secrets.filter((secret) => secret._id === name)
    : secrets;
  if (selectedSecrets.length === 0) {
    if (named) {
      printMessage(`Secret '${name}' not found.`, 'error');
      return false;
    }
    printMessage('No secrets found to delete.');
    return true;
  }
  const run = new OperationRun({ unit: 'secret', allowFailures });
  for (const secret of withoutKept(selectedSecrets, 'secret', keep)) {
    if (
      refuseListedId({
        run,
        subject: 'Secret',
        listedId: secret._id,
        label: `secret ${printable(secret._id)}`,
      })
    ) {
      continue;
    }
    if (dryRun) {
      printMessage(`Dry run: Deleting secret: ${secret._id}`);
      continue;
    }
    try {
      await deleteSecret(secret._id);
      printMessage(`Deleted secret: ${secret._id}`);
      run.recordSuccess();
    } catch (error) {
      printError(error, `Failed to delete secret ${secret._id}`);
      run.recordFailure(secret._id, causeOf(error));
    }
  }
  return run.finish();
}
