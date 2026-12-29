import fs from 'fs';
import {
  frodo,
  state,
  type SecretEncodingType,
  type SecretsExportInterface,
  type SecretSkeleton,
  type VersionOfSecretSkeleton,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import {
  getFullExportConfigForSearch,
  getIdLocations,
} from '../../utils/Config';
import { saveJsonToFile } from '../../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../../utils/configtree/TreeLinks';
import { refuseListedId } from '../../utils/ListedId';
import {
  countItems,
  recordImportOfFile,
} from '../../utils/operation/ImportItems';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import c from '../../utils/terminal/ColorTheme';
import {
  createKeyValueTable,
  createProgressIndicator,
  createTable,
  debugMessage,
  failSpinner,
  printError,
  printMessage,
  showSpinner,
  stopProgressIndicator,
  succeedSpinner,
  updateProgressIndicator,
  warnSpinner,
} from '../../utils/terminal/Console';
import {
  configManagerDeleteSecrets,
  showSecretDeletePlan,
} from '../configManager/FrConfigSecretOps';
import wordwrap from '../utils/Wordwrap';

const { resolveUserName } = frodo.idm.managed;
const {
  readSecrets,
  createSecret: _createSecret,
  readVersionsOfSecret,
  readSecret,
  exportSecret,
  exportSecrets,
  importSecret,
  importSecrets,
  enableVersionOfSecret,
  disableVersionOfSecret,
  createVersionOfSecret: _createVersionOfSecret,
  updateSecretDescription,
  deleteSecret: _deleteSecret,
  deleteVersionOfSecret: _deleteVersionOfSecret,
  pruneVersionsOfSecret: _pruneVersionsOfSecret,
} = frodo.cloud.secret;

const { getFilePath, getTypedFilename, getWorkingDirectory } = frodo.utils;

/**
 * List secrets
 * @param {boolean} long Long version, all the fields besides usage
 * @param {boolean} usage Display usage field
 * @param {String | null} file Optional filename to determine usage
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listSecrets(
  long: boolean = false,
  usage: boolean = false,
  file: string | null = null
): Promise<boolean> {
  let spinnerId: string;
  let secrets: SecretSkeleton[];
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Reading secrets...`
    );
    secrets = await readSecrets();
    secrets.sort((a, b) => a._id.localeCompare(b._id));
    stopProgressIndicator(
      spinnerId,
      `Successfully read ${secrets.length} secrets.`,
      'success'
    );
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error reading secrets`, 'fail');
    printError(error);
    return false;
  }
  if (!long && !usage) {
    secrets.forEach((secret) => {
      printMessage(secret._id, 'data');
    });
    return true;
  }
  let fullExport = null;
  const headers = long
    ? [
        c.heading('Id'),
        { hAlign: 'right', content: c.command('Active\nVersion') },
        { hAlign: 'right', content: c.command('Loaded\nVersion') },
        c.heading('Status'),
        c.heading('Description'),
        c.heading('Modifier'),
        c.heading('Modified (UTC)'),
      ]
    : [c.heading('Id')];
  if (usage) {
    try {
      fullExport = await getFullExportConfigForSearch(file);
    } catch (error) {
      printError(error);
      return false;
    }
    //Delete secrets from full export so they aren't mistakenly used for determining usage
    delete fullExport.global.secret;
    headers.push(c.heading('Used'));
  }
  const table = createTable(headers);
  for (const secret of secrets) {
    let lastChangedBy = secret.lastChangedBy;
    if (long) {
      try {
        lastChangedBy = state.getUseBearerTokenForAmApis()
          ? secret.lastChangedBy
          : await resolveUserName('teammember', secret.lastChangedBy);
      } catch {
        // ignore
      }
    }
    const values = long
      ? [
          secret._id,
          { hAlign: 'right', content: secret.activeVersion },
          { hAlign: 'right', content: secret.loadedVersion },
          secret.loaded
            ? (c.positive('loaded') as any)
            : (c.negative('unloaded') as any),
          wordwrap(secret.description, 40),
          lastChangedBy,
          new Date(secret.lastChangeDate).toUTCString(),
        ]
      : [secret._id];
    if (usage) {
      const locations = getIdLocations(fullExport, secret._id, true);
      values.push(
        locations.length > 0
          ? `${c.positive('yes')} (${locations.length === 1 ? `at` : `${locations.length} uses, including:`} ${locations[0]})`
          : c.negative('no')
      );
    }
    table.push(values);
  }
  printMessage(table.toString(), 'data');
  return true;
}

/**
 * Create secret
 * @param {string} id secret id
 * @param {string} value secret value
 * @param {string} description secret description
 * @param {SecretEncodingType} encoding secret encoding
 * @param {boolean} useInPlaceholders use secret in placeholders
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function createSecret(
  id: string,
  value: string,
  description: string,
  encoding: SecretEncodingType,
  useInPlaceholders: boolean
): Promise<boolean> {
  let outcome = false;
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Creating secret ${id}...`
  );
  try {
    await _createSecret(id, value, description, encoding, useInPlaceholders);
    stopProgressIndicator(spinnerId, `Created secret ${id}`, 'success');
    outcome = true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error creating secret ${id}`, 'fail');
    printError(error);
  }
  return outcome;
}

/**
 * Create secret from file (pem / base64hmac)
 * @param {string} id secret id
 * @param {string} file certificate file name
 * @param {string} description secret description
 * @param {SecretEncodingType} encoding secret encoding
 * @param {boolean} useInPlaceholders use secret in placeholders
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function createSecretFromFile(
  id: string,
  file: string,
  description: string,
  encoding: SecretEncodingType,
  useInPlaceholders: boolean
): Promise<boolean> {
  let outcome = false;
  const value = fs.readFileSync(getFilePath(file), 'utf8');
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Creating secret ${id}...`
  );
  try {
    await _createSecret(id, value, description, encoding, useInPlaceholders);
    stopProgressIndicator(spinnerId, `Created secret ${id}`, 'success');
    outcome = true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error creating secret ${id} from file ${getFilePath(file)}`,
      'fail'
    );
    printError(error);
  }
  return outcome;
}

/**
 * Set description of secret
 * @param {string} secretId secret id
 * @param {string} description secret description
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function setSecretDescription(
  secretId: string,
  description: string
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Setting description of secret ${secretId}...`
  );
  try {
    if (await updateSecretDescription(secretId, description)) {
      stopProgressIndicator(
        spinnerId,
        `Set description of secret ${secretId}`,
        'success'
      );
    } else {
      stopProgressIndicator(
        spinnerId,
        `Description of secret ${secretId} not updated since it's already set to the specified value`,
        'warn'
      );
    }
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error creating secret ${secretId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete a secret
 * @param {string} secretId secret id
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteSecret(secretId: string): Promise<boolean> {
  let outcome = false;
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Deleting secret ${secretId}...`
  );
  try {
    await _deleteSecret(secretId);
    stopProgressIndicator(spinnerId, `Deleted secret ${secretId}`, 'success');
    outcome = true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error deleting secret ${secretId}`,
      'fail'
    );
    printError(error);
  }
  return outcome;
}

/**
 * Delete all secrets
 * @param {boolean} allowFailures true to report secrets that could not be deleted but still succeed. Default: false
 * @param {KeepRule} [keep] why a secret is kept; each kept one is named and left
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteSecrets(
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Reading secrets...`
  );
  try {
    const secrets = await readSecrets();
    secrets.sort((a, b) => a._id.localeCompare(b._id));
    stopProgressIndicator(
      spinnerId,
      `Successfully read ${secrets.length} secrets.`,
      'success'
    );
    const selected = withoutKept(secrets, 'secret', keep);
    const indicatorId = createProgressIndicator(
      'determinate',
      selected.length,
      `Deleting secrets...`
    );
    const run = new OperationRun({ unit: 'secret', allowFailures });
    for (const secret of selected) {
      if (
        refuseListedId({
          run,
          subject: 'Secret',
          listedId: secret._id,
          label: `secret ${printable(secret._id)}`,
        })
      ) {
        updateProgressIndicator(
          indicatorId,
          `Not deleted: ${printable(secret._id)}`
        );
        continue;
      }
      await run.run(secret._id, async () => {
        await _deleteSecret(secret._id);
        updateProgressIndicator(indicatorId, `Deleted secret ${secret._id}`);
      });
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Some secrets could not be deleted.`
        : keep !== undefined && selected.length === 0
          ? `No secrets deleted.`
          : `Secrets deleted.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error deleting secrets`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Show the secrets that deleting all of them would delete, before the question
 * is asked: every secret by id, how many there are, and that the value of a
 * deleted secret cannot be recovered. Nothing is deleted.
 * @returns {Promise<boolean>} false if the secrets cannot be read, true otherwise
 */
export async function printSecretDeletePlan(): Promise<boolean> {
  return showSecretDeletePlan();
}

/**
 * Show which secrets a delete would delete, deleting nothing: the secret with
 * the given id (an id that no secret has is an error), or all secrets. The
 * result never depends on `--allow-failures`: a secret that is not there fails
 * the preview as it fails the delete.
 * @param {string} secretId secret id. If omitted, all secrets are shown.
 * @returns {Promise<boolean>} false if the secrets cannot be read or the named secret does not exist, true otherwise
 */
export async function previewSecretDelete(
  secretId?: string,
  keep?: KeepRule
): Promise<boolean> {
  return configManagerDeleteSecrets(secretId, true, false, keep);
}

/**
 * List all the versions of the secret
 * @param {String} secretId secret id
 * @param {boolean} json output versions as json. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listSecretVersions(
  secretId: string,
  json = false
): Promise<boolean> {
  let spinnerId: string;
  let versions: VersionOfSecretSkeleton[];
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Reading secret versions...`
    );
    versions = await readVersionsOfSecret(secretId);
    stopProgressIndicator(
      spinnerId,
      `Successfully read ${versions.length} secret versions.`,
      'success'
    );
    if (json) {
      printMessage(versions, 'data');
      return true;
    }
    const table = createTable([
      { hAlign: 'right', content: c.heading('Version') },
      c.heading('Status'),
      c.heading('Loaded'),
      c.heading('Created'),
    ]);
    const statusMap = {
      ENABLED: c.positive('active'),
      DISABLED: c.negative('inactive'),
      DESTROYED: c.negative('deleted'),
    };
    for (const version of versions) {
      table.push([
        { hAlign: 'right', content: version.version },
        statusMap[version.status],
        version.loaded ? c.positive('loaded') : c.negative('unloaded'),
        new Date(version.createDate).toLocaleString(),
      ]);
    }
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error reading secret versions`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Describe a secret
 * @param {string} secretId secret id
 * @param {string} file optional export file
 * @param {boolean} usage true to describe usage, false otherwise. Default: false
 * @param {boolean} json output description as json. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function describeSecret(
  secretId: string,
  file?: string,
  usage = false,
  json = false
): Promise<boolean> {
  try {
    const secret = (await readSecret(secretId)) as SecretSkeleton & {
      locations: string[];
    };
    if (usage) {
      try {
        const fullExport = await getFullExportConfigForSearch(file);
        //Delete secrets from full export so they aren't mistakenly used for determining usage
        delete fullExport.global.secret;
        secret.locations = getIdLocations(fullExport, secretId, true);
      } catch (error) {
        printError(error);
        return false;
      }
    }
    if (json) {
      printMessage(secret, 'data');
    } else {
      const table = createKeyValueTable();
      table.push([c.heading('Name'), secret._id]);
      table.push([c.heading('Active Version'), secret.activeVersion]);
      table.push([c.heading('Loaded Version'), secret.loadedVersion]);
      table.push([
        c.heading('Status'),
        secret.loaded ? c.positive('loaded') : c.negative('unloaded'),
      ]);
      table.push([c.heading('Description'), wordwrap(secret.description, 60)]);
      table.push([
        c.heading('Modified'),
        new Date(secret.lastChangeDate).toLocaleString(),
      ]);
      let lastChangedBy = secret.lastChangedBy;
      try {
        lastChangedBy = state.getUseBearerTokenForAmApis()
          ? secret.lastChangedBy
          : await resolveUserName('teammember', secret.lastChangedBy);
      } catch {
        // ignore
      }
      table.push([c.heading('Modifier'), lastChangedBy]);
      table.push([c.heading('Modifier UUID'), secret.lastChangedBy]);
      table.push([c.heading('Encoding'), secret.encoding]);
      table.push([c.heading('Use In Placeholders'), secret.useInPlaceholders]);
      if (usage) {
        table.push([
          c.heading(`Usage Locations (${secret.locations.length} total)`),
          secret.locations.length > 0 ? secret.locations[0] : '',
        ]);
        for (let i = 1; i < secret.locations.length; i++) {
          table.push(['', secret.locations[i]]);
        }
      }
      printMessage(table.toString(), 'data');
    }
    printMessage('\nSecret Versions:', 'data');
    await listSecretVersions(secretId, json);
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export a single secret to file
 * @param {String} secretId Secret id
 * @param {String} file Optional filename
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {boolean} includeActiveValue include active value of secret (default: false)
 * @param {string} target Host URL of target environment to encrypt secret value for
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSecretToFile(
  secretId: string,
  file: string | null,
  includeMeta: boolean,
  keepModifiedProperties: boolean = false,
  includeActiveValue?: boolean,
  target?: string
): Promise<boolean> {
  debugMessage(
    `Cli.SecretsOps.exportSecretToFile: start [secretId=${secretId}, file=${file}]`
  );
  let fileName = file;
  if (!fileName) {
    fileName = getTypedFilename(secretId, 'secret');
  }
  const filePath = getFilePath(fileName, true);
  let spinnerId: string;
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Exporting secret ${secretId}`
    );
    const fileData = await exportSecret(secretId, includeActiveValue, target);
    saveJsonToFile(
      fileData,
      filePath,
      includeMeta,
      false,
      keepModifiedProperties
    );
    stopProgressIndicator(
      spinnerId,
      `Exported ${c.heading(secretId)} to ${c.heading(filePath)}.`,
      'success'
    );
    debugMessage(
      `Cli.SecretsOps.exportSecretToFile: end [secretId=${secretId}, file=${file}]`
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error exporting secret ${secretId} to ${filePath}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export all secrets to single file
 * @param {string} file Optional filename
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {boolean} includeActiveValue include active value of secret (default: false)
 * @param {string} target Host URL of target environment to encrypt secret value for
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSecretsToFile(
  file: string,
  includeMeta: boolean,
  keepModifiedProperties: boolean = false,
  includeActiveValue?: boolean,
  target?: string
): Promise<boolean> {
  try {
    debugMessage(`Cli.SecretsOps.exportSecretsToFile: start [file=${file}]`);
    let fileName = file;
    if (!fileName) {
      fileName = getTypedFilename(`allSecrets`, 'secret');
    }
    const secretsExport = await exportSecrets(includeActiveValue, target);
    saveJsonToFile(
      secretsExport,
      getFilePath(fileName, true),
      includeMeta,
      false,
      keepModifiedProperties
    );
    debugMessage(`Cli.SecretsOps.exportSecretsToFile: end [file=${file}]`);
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export all secrets to individual files
 * Every secret is its own operation: a secret that cannot be exported or saved is printed and counted, the
 * others are still exported, and one summary names the ones that failed (record 0040). A failure to read the
 * secrets fails the command whatever `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} keepModifiedProperties true to keep modified properties, otherwise delete them. Default: false
 * @param {boolean} includeActiveValues include active value of secret (default: false)
 * @param {string} target Host URL of target environment to encrypt secret value for
 * @param {boolean} allowFailures true to report secrets that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportSecretsToFiles(
  includeMeta: boolean,
  keepModifiedProperties: boolean = false,
  includeActiveValues?: boolean,
  target?: string,
  allowFailures = false
): Promise<boolean> {
  let secrets: SecretSkeleton[];
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Reading secrets...`
  );
  try {
    secrets = await readSecrets();
    secrets.sort((a, b) => a._id.localeCompare(b._id));
    stopProgressIndicator(
      spinnerId,
      `Successfully read ${secrets.length} secrets.`,
      'success'
    );
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error exporting secrets to files`,
      'fail'
    );
    printError(error);
    return false;
  }
  const indicatorId = createProgressIndicator(
    'determinate',
    secrets.length,
    'Exporting secrets'
  );
  const run = new OperationRun({ unit: 'secret', allowFailures });
  for (const secret of secrets) {
    await run.run(secret._id, async () => {
      const fileName = getTypedFilename(secret._id, 'secret');
      const exportData: SecretsExportInterface = await exportSecret(
        secret._id,
        includeActiveValues,
        target
      );
      saveJsonToFile(
        exportData,
        getFilePath(fileName, true),
        includeMeta,
        false,
        keepModifiedProperties
      );
      updateProgressIndicator(indicatorId, `Exported secret ${secret._id}`);
    });
  }
  stopProgressIndicator(
    indicatorId,
    run.hasFailures
      ? `Some secrets could not be exported.`
      : `${secrets.length} secrets exported.`,
    run.hasFailures ? 'fail' : 'success'
  );
  return run.finish();
}

/**
 * Import secret from file
 * @param {string} secretId secret id/name
 * @param {string} file file name
 * @param {boolean} includeActiveValue include active value of secret (default: false)
 * @param {string} source Host URL of source environment where the secret was exported from
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSecretFromFile(
  secretId: string,
  file: string,
  includeActiveValue: boolean = false,
  source: string
): Promise<boolean> {
  debugMessage(
    `cli.SecretsOps.importSecretFromFile: begin [value=${includeActiveValue}, source=${source}]`
  );
  showSpinner(`Importing ${secretId ? secretId : 'first secret'}...`);
  try {
    const data = fs.readFileSync(getFilePath(file), 'utf8');
    const fileData = JSON.parse(data);
    const secret = await importSecret(
      secretId,
      fileData,
      includeActiveValue,
      source
    );
    if (secret) {
      succeedSpinner(`Imported ${secretId ? secretId : 'first secret'}.`);
    } else {
      warnSpinner(
        `Did not import ${secretId ? secretId : 'first secret'} since no changes were made.`
      );
    }
    debugMessage(`cli.SecretsOps.importSecretFromFile: end`);
    return true;
  } catch (error) {
    failSpinner(`Error importing ${secretId ? secretId : 'first secret'}`);
    printError(error);
  }
  return false;
}

/**
 * Import secrets from file
 * Every secret of the file is one operation: the secrets that cannot be imported are printed and named in one
 * summary, and the others are still imported (record 0040). A file that cannot be read or parsed fails the command
 * whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {boolean} includeActiveValues include active values of secrets (default: false)
 * @param {string} source Host URL of source environment where the secrets were exported from
 * @param {boolean} allowFailures true to report secrets that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSecretsFromFile(
  file: string,
  includeActiveValues: boolean = false,
  source: string,
  allowFailures: boolean = false
): Promise<boolean> {
  debugMessage(`cli.SecretsOps.importSecretsFromFile: begin`);
  const run = new OperationRun({ unit: 'secret', allowFailures });
  const filePath = getFilePath(file);
  showSpinner(`Importing ${filePath}...`);
  let fileData: SecretsExportInterface;
  try {
    fileData = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    failSpinner(`Error importing ${filePath}`);
    printError(error);
    return false;
  }
  const { result: secrets, error } = await recordImportOfFile({
    run,
    itemCount: countItems(fileData, 'secret'),
    fileName: filePath,
    importItems: () => importSecrets(fileData, includeActiveValues, source),
  });
  if (error) {
    failSpinner(`Error importing ${filePath}`);
    printError(error);
  } else {
    (secrets.length ? succeedSpinner : warnSpinner)(
      `Imported ${secrets.length} secrets from ${filePath}.`
    );
  }
  debugMessage(`cli.SecretsOps.importSecretsFromFile: end`);
  return run.finish();
}

/**
 * Import secrets from files
 * Every secret of every file is one operation, and a file that cannot be read or parsed is a failure that is named
 * too: the others are still imported and one summary names the failures (record 0040). A directory that cannot be
 * read fails the command whatever `--allow-failures` says.
 * @param {boolean} includeActiveValues include active values of secrets (default: false)
 * @param {string} source Host URL of source environment where the secrets were exported from
 * @param {boolean} allowFailures true to report secrets that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importSecretsFromFiles(
  includeActiveValues: boolean = false,
  source: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'secret', allowFailures });
  let indicatorId: string;
  try {
    debugMessage(`cli.SecretsOps.importSecretsFromFiles: begin`);
    const names = fs.readdirSync(getWorkingDirectory());
    const files = names
      .filter((name) => name.toLowerCase().endsWith('.secret.json'))
      .map((name) => getFilePath(name));
    indicatorId = createProgressIndicator(
      'determinate',
      files.length,
      'Importing secrets...'
    );
    let total = 0;
    for (const file of files) {
      let fileData: SecretsExportInterface;
      try {
        refuseImportLinkOut(file);
        fileData = JSON.parse(fs.readFileSync(file, 'utf8'));
      } catch (error) {
        printError(error);
        run.recordFailure(file, error);
        updateProgressIndicator(
          indicatorId,
          `Error importing secrets from ${file}`
        );
        continue;
      }
      const { result: secrets, error } = await recordImportOfFile({
        run,
        itemCount: countItems(fileData, 'secret'),
        fileName: file,
        importItems: () => importSecrets(fileData, includeActiveValues, source),
      });
      if (error) {
        updateProgressIndicator(
          indicatorId,
          `Error importing secrets from ${file}`
        );
        printError(error);
      } else {
        total += secrets.length;
        updateProgressIndicator(
          indicatorId,
          `Imported ${secrets.length} secrets from ${file}`
        );
      }
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Finished importing ${total} secrets from ${files.length} files; some could not be imported.`
        : `Finished importing ${total} secrets from ${files.length} files.`,
      run.hasFailures ? 'fail' : total ? 'success' : 'warn'
    );
    debugMessage(`cli.SecretsOps.importSecretsFromFiles: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the directory could not be read
    stopProgressIndicator(indicatorId, `Error importing secrets`, 'fail');
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Create new version of secret
 * @param {string} secretId secret id
 * @param {string} value secret value
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function createVersionOfSecret(
  secretId: string,
  value: string
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Creating new version of secret ${secretId}...`
  );
  try {
    const version = await _createVersionOfSecret(secretId, value);
    stopProgressIndicator(
      spinnerId,
      `Created version ${version.version} of secret ${secretId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error creating new version of secret ${secretId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Create new version of secret from file
 * @param {string} secretId secret id
 * @param {string} file filename
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function createVersionOfSecretFromFile(
  secretId: string,
  file: string
): Promise<boolean> {
  let spinnerId: string;
  try {
    const value = fs.readFileSync(getFilePath(file), 'utf8');
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Creating new version of secret ${secretId}...`
    );
    const version = await _createVersionOfSecret(secretId, value);
    stopProgressIndicator(
      spinnerId,
      `Created version ${version.version} of secret ${secretId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error creating new version of secret ${secretId} from ${getFilePath(
        file
      )}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Activate a version of a secret
 * @param {string} secretId secret id
 * @param {string} version version of secret
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function activateVersionOfSecret(
  secretId: string,
  version: string
): Promise<boolean> {
  let spinnerId: string;
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Activating version ${version} of secret ${secretId}...`
    );
    await enableVersionOfSecret(secretId, version);
    stopProgressIndicator(
      spinnerId,
      `Activated version ${version} of secret ${secretId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error activating version ${version} of secret ${secretId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Deactivate a version of a secret
 * @param {string} secretId secret id
 * @param {string} version version of secret
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deactivateVersionOfSecret(
  secretId: string,
  version: string
): Promise<boolean> {
  let spinnerId: string;
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Deactivating version ${version} of secret ${secretId}...`
    );
    await disableVersionOfSecret(secretId, version);
    stopProgressIndicator(
      spinnerId,
      `Deactivated version ${version} of secret ${secretId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error deactivating version ${version} of secret ${secretId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Delete version of secret
 * @param {String} secretId secret id
 * @param {Number} version version of secret
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteVersionOfSecret(
  secretId: string,
  version: string
): Promise<boolean> {
  let spinnerId: string;
  try {
    spinnerId = createProgressIndicator(
      'indeterminate',
      0,
      `Deleting version ${version} of secret ${secretId}...`
    );
    await _deleteVersionOfSecret(secretId, version);
    stopProgressIndicator(
      spinnerId,
      `Deleted version ${version} of secret ${secretId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      spinnerId,
      `Error deleting version ${version} of secret ${secretId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Prune the versions of a secret: delete every version except the active one
 * (the library never deletes the active version). The library reports each
 * version it cannot delete to the result callback of an {@link OperationRun}
 * and goes on with the others; one summary names the versions that failed. A
 * secret or versions that cannot be read end the command whatever
 * `--allow-failures` says.
 * @param {String} secretId secret id
 * @param {boolean} keepLoaded keep the versions that are currently loaded. Default: false
 * @param {boolean} keepDeactivated keep the deactivated versions. Default: false
 * @param {boolean} allowFailures true to report versions that could not be pruned but still succeed. Default: false
 * @returns {Promise<boolean>} true if every version was pruned, false otherwise
 */
export async function pruneVersionsOfSecret(
  secretId: string,
  keepLoaded = false,
  keepDeactivated = false,
  allowFailures = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'version', allowFailures });
  const report = run.resultCallback();
  try {
    // a pruned version is counted from what the library returns, so only the failures are counted here
    const pruned = await _pruneVersionsOfSecret(
      secretId,
      keepLoaded,
      keepDeactivated,
      (error) => {
        if (error) report(error);
      }
    );
    for (const version of pruned) if (version) run.recordSuccess();
  } catch (error) {
    // not a version failure: the secret or its versions could not be read
    printError(error);
    if (run.hasFailures) run.finish();
    return false;
  }
  return run.finish();
}

/** The versions of one secret that a prune would delete. */
export type SecretPrunePlan = {
  secretId: string;
  versions: VersionOfSecretSkeleton[];
};

/** A secret whose versions could not be read, so that nothing is known about what a prune would delete in it. */
export type SecretNotChecked = {
  secretId: string;
  /** What went wrong, where it is known. */
  reason?: string;
};

/**
 * What the check of the secrets found: the plan for the secrets that could be
 * checked, the secrets that could not, and the one run that the whole command
 * is counted in (the checks and, later, the deletions), so that there is one
 * summary at the end.
 */
export type SecretPruneCheck = {
  plan: SecretPrunePlan[];
  notChecked: SecretNotChecked[];
  run: OperationRun;
};

/**
 * The run of a prune of several secrets: every check of a secret and every
 * deletion of a version is one operation, and one summary names the ones that
 * failed.
 * @param {boolean} allowFailures true to report what failed but still succeed. Default: false
 * @returns {OperationRun} the run
 */
export function createPruneRun(allowFailures = false): OperationRun {
  return new OperationRun({ unit: 'operation', allowFailures });
}

/**
 * End the run of a prune with its one summary, for a command that does not
 * delete (a dry run, a declined question, nothing to delete).
 * @param {SecretPruneCheck} check what the check of the secrets found
 * @param {object} settings `forgive`: false after a no, which is exit code 1 whatever `--allow-failures` says. Default: true
 * @returns {boolean} true if the command succeeded: nothing failed, or something failed and `--allow-failures` was given
 */
export function finishPrune(
  check: SecretPruneCheck,
  settings?: { forgive?: boolean }
): boolean {
  return check.run.finish(settings);
}

/**
 * Collapse version numbers into a compact list: 1, 2, 3 and 5 become "1-3, 5".
 * @param {string[]} versions version numbers
 * @returns {string} the versions as ranges, ascending
 */
export function formatVersionRanges(versions: string[]): string {
  const numbers = versions.map(Number);
  if (numbers.some((n) => !Number.isInteger(n))) return versions.join(', ');
  numbers.sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < numbers.length;) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
    parts.push(j > i ? `${numbers[i]}-${numbers[j]}` : `${numbers[i]}`);
    i = j + 1;
  }
  return parts.join(', ');
}

/**
 * Count what a prune plan covers.
 * @param {SecretPrunePlan[]} plan the plan
 * @returns the number of secrets checked, of secrets with versions to delete, and of versions to delete
 */
export function summarizePrunePlan(plan: SecretPrunePlan[]): {
  secrets: number;
  affected: number;
  versions: number;
} {
  return {
    secrets: plan.length,
    affected: plan.filter((p) => p.versions.length > 0).length,
    versions: plan.reduce((sum, p) => sum + p.versions.length, 0),
  };
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Find the versions a prune would delete in each of the given secrets, without
 * deleting anything. Every secret is checked; a secret that cannot be checked
 * is a failed operation of the run, is listed as not checked, and does not
 * stop the others.
 * @param {string[]} secretIds secret ids
 * @param {boolean} keepLoaded keep the versions that are currently loaded. Default: false
 * @param {boolean} keepDeactivated keep the deactivated versions. Default: false
 * @param {boolean} allowFailures true to report the secrets that could not be checked but still succeed. Default: false
 * @returns {Promise<SecretPruneCheck>} the plan of the secrets that could be checked, the ones that could not, and the run
 */
async function findPrunePlans(
  secretIds: string[],
  keepLoaded: boolean,
  keepDeactivated: boolean,
  allowFailures: boolean
): Promise<SecretPruneCheck> {
  const indicatorId = createProgressIndicator(
    'determinate',
    secretIds.length,
    `Finding the versions to prune...`
  );
  const plan: SecretPrunePlan[] = [];
  const notChecked: SecretNotChecked[] = [];
  const run = createPruneRun(allowFailures);
  for (const secretId of secretIds) {
    try {
      plan.push({
        secretId,
        versions: await frodo.cloud.secret.findVersionsToPrune(
          secretId,
          keepLoaded,
          keepDeactivated
        ),
      });
      run.recordSuccess();
    } catch (error) {
      printError(error);
      notChecked.push({ secretId, reason: causeOf(error) });
      run.recordFailure(`check of secret ${secretId}`, causeOf(error));
    }
    updateProgressIndicator(indicatorId, `Checked secret ${secretId}`);
  }
  if (notChecked.length > 0) {
    stopProgressIndicator(
      indicatorId,
      `Could not check ${notChecked.length} of ${count(secretIds.length, 'secret')}`,
      'fail'
    );
  } else {
    stopProgressIndicator(
      indicatorId,
      `Checked ${count(secretIds.length, 'secret')}.`,
      'success'
    );
  }
  return { plan, notChecked, run };
}

/**
 * Find the versions a prune would delete in one secret, without deleting anything.
 * @param {string} secretId secret id
 * @param {boolean} keepLoaded keep the versions that are currently loaded. Default: false
 * @param {boolean} keepDeactivated keep the deactivated versions. Default: false
 * @param {boolean} allowFailures true to report a secret that could not be checked but still succeed. Default: false
 * @returns {Promise<SecretPruneCheck>} the plan, or the secret as not checked
 */
export async function findVersionsToPruneOfSecret(
  secretId: string,
  keepLoaded = false,
  keepDeactivated = false,
  allowFailures = false
): Promise<SecretPruneCheck> {
  return findPrunePlans([secretId], keepLoaded, keepDeactivated, allowFailures);
}

/**
 * Find the versions a prune would delete in all secrets, without deleting anything.
 * @param {boolean} keepLoaded keep the versions that are currently loaded. Default: false
 * @param {boolean} keepDeactivated keep the deactivated versions. Default: false
 * @param {boolean} allowFailures true to report the secrets that could not be checked but still succeed. Default: false
 * @returns {Promise<SecretPruneCheck | undefined>} the plan of the secrets that could be checked and the ones that could not, or undefined if the list of secrets could not be read (the error has been printed)
 */
export async function findVersionsToPruneOfAllSecrets(
  keepLoaded = false,
  keepDeactivated = false,
  allowFailures = false
): Promise<SecretPruneCheck | undefined> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    0,
    `Reading secrets...`
  );
  let secrets: SecretSkeleton[];
  try {
    secrets = await frodo.cloud.secret.readSecrets();
    secrets.sort((a, b) => a._id.localeCompare(b._id));
    stopProgressIndicator(
      spinnerId,
      `Successfully read ${secrets.length} secrets.`,
      'success'
    );
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error reading secrets`, 'fail');
    printError(error);
    return undefined;
  }
  return findPrunePlans(
    secrets.map((secret) => secret._id),
    keepLoaded,
    keepDeactivated,
    allowFailures
  );
}

/**
 * Print the secrets that could not be checked.
 * @param {SecretNotChecked[]} notChecked the secrets
 */
function printNotChecked(notChecked: SecretNotChecked[]): void {
  if (notChecked.length === 0) return;
  printMessage(
    `\nNot checked, so nothing is selected for ${count(notChecked.length, 'secret')}:\n` +
      notChecked
        .map(
          ({ secretId, reason }) =>
            `  - ${secretId}${reason ? `: ${reason}` : ''}`
        )
        .join('\n'),
    'warn'
  );
}

/**
 * Print what a prune plan would delete: a table of the affected secrets, the
 * totals, what is always kept and the secrets that could not be checked.
 * @param {SecretPrunePlan[]} plan the plan of the secrets that could be checked
 * @param {boolean} keepLoaded the plan keeps the versions that are currently loaded. Default: false
 * @param {boolean} keepDeactivated the plan keeps the deactivated versions. Default: false
 * @param {SecretNotChecked[]} notChecked the secrets that could not be checked. Default: none
 */
export function printPrunePlan(
  plan: SecretPrunePlan[],
  keepLoaded = false,
  keepDeactivated = false,
  notChecked: SecretNotChecked[] = []
): void {
  const { secrets, affected, versions } = summarizePrunePlan(plan);
  if (versions === 0) {
    printMessage(
      secrets === 0 && notChecked.length > 0
        ? `Nothing to prune: ${count(notChecked.length, 'secret')} could not be checked.`
        : `Nothing to prune: ${count(secrets, 'secret')} checked, none has a version that is not kept.`,
      'info'
    );
    printNotChecked(notChecked);
    return;
  }
  const table = createTable([
    'Secret',
    { hAlign: 'right', content: c.heading('Count') },
    'Versions to delete',
  ]);
  for (const { secretId, versions: toDelete } of plan) {
    if (toDelete.length === 0) continue;
    table.push([
      secretId,
      { hAlign: 'right', content: String(toDelete.length) },
      formatVersionRanges(toDelete.map((v) => v.version)),
    ]);
  }
  printMessage(table.toString(), 'data');
  const kept = [
    'the active version of each secret',
    ...(keepLoaded ? ['the loaded versions'] : []),
    ...(keepDeactivated ? ['the deactivated versions'] : []),
  ];
  printMessage(
    `\nSelected for deletion: ${count(versions, 'version')} in ${affected} of ${count(secrets, 'secret')}.`,
    'data'
  );
  printMessage(`Always kept: ${kept.join(', ')}.`, 'data');
  printNotChecked(notChecked);
  printMessage('Deleted versions cannot be recovered.', 'warn');
}

/**
 * Delete the versions of a prune plan, and only those. A version is deleted
 * only if it is in the plan and the library still selects it for pruning just
 * before its secret is processed, so a version that has become active since the
 * plan was made is skipped. A failure does not stop the remaining versions.
 * @param {SecretPrunePlan[]} plan the confirmed plan
 * @param {boolean} keepLoaded the plan keeps the versions that are currently loaded. Default: false
 * @param {boolean} keepDeactivated the plan keeps the deactivated versions. Default: false
 * @param {OperationRun} run the run of the command: the one of the check that made the plan, so that the secrets that could not be checked and the versions that could not be deleted are in one summary. Default: a new run
 * @returns {Promise<boolean>} true if the command succeeded: no check and no deletion failed (skipped versions are not failures), or something failed and `--allow-failures` was given. False otherwise
 */
export async function pruneVersionsOfPlan(
  plan: SecretPrunePlan[],
  keepLoaded = false,
  keepDeactivated = false,
  run: OperationRun = createPruneRun()
): Promise<boolean> {
  // every version is one operation; the summary names the versions that failed
  const work = plan.filter((p) => p.versions.length > 0);
  const total = summarizePrunePlan(work).versions;
  const indicatorId = createProgressIndicator(
    'determinate',
    total,
    `Deleting ${count(total, 'version')}...`
  );
  let deleted = 0;
  let failed = 0;
  let skipped = 0;
  for (const { secretId, versions } of work) {
    let eligible: Set<string>;
    try {
      eligible = new Set(
        (
          await frodo.cloud.secret.findVersionsToPrune(
            secretId,
            keepLoaded,
            keepDeactivated
          )
        ).map((v) => v.version)
      );
    } catch (error) {
      printError(error);
      failed += versions.length;
      versions.forEach((v) => {
        run.recordFailure(
          `version ${v.version} of secret ${secretId}`,
          causeOf(error)
        );
        updateProgressIndicator(
          indicatorId,
          `Could not check secret ${secretId}`
        );
      });
      continue;
    }
    for (const v of versions) {
      if (!eligible.has(v.version)) {
        skipped++;
      } else {
        try {
          await frodo.cloud.secret.deleteVersionOfSecret(secretId, v.version);
          deleted++;
          run.recordSuccess();
        } catch (error) {
          failed++;
          printError(error);
          run.recordFailure(
            `version ${v.version} of secret ${secretId}`,
            causeOf(error)
          );
        }
      }
      updateProgressIndicator(
        indicatorId,
        `Processed version ${v.version} of secret ${secretId}`
      );
    }
  }
  stopProgressIndicator(
    indicatorId,
    failed === 0
      ? `Deleted ${count(deleted, 'version')}.`
      : `Deleted ${count(deleted, 'version')}, failed to delete ${failed}.`,
    failed === 0 ? 'success' : 'fail'
  );
  if (skipped > 0) {
    printMessage(
      `Skipped ${count(skipped, 'version')} that changed since the plan was made (for example a version that became active).`,
      'warn'
    );
  }
  return run.finish();
}
