import fs from 'fs';
import path from 'path';
import {
  frodo,
  state,
  type OAuth2ClientExportInterface,
  type OAuth2ClientExportOptions,
  type OAuth2ClientImportOptions,
  type Readable,
} from '@rockcarver/frodo-lib';
import { saveJsonToFile } from '../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../utils/configtree/TreeLinks';
import { refuseListedId } from '../utils/ListedId';
import {
  previewDeleteAll,
  previewDeleteOne,
} from '../utils/operation/DeletePreview';
import { importItemsOfFile } from '../utils/operation/ImportItems';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import c from '../utils/terminal/ColorTheme';
import {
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
} from '../utils/terminal/Console';
import { formatOptionalStringArray } from './utils/ArrayFormat.js';

const { getTypedFilename, titleCase, getFilePath, getWorkingDirectory } =
  frodo.utils;
const {
  readOAuth2Clients,
  exportOAuth2Client,
  exportOAuth2Clients,
  deleteOAuth2Client,
  importOAuth2Client,
  importFirstOAuth2Client,
  importOAuth2Clients,
} = frodo.oauth2oidc.client;

/**
 * List OAuth2 clients
 * @param [long=false] list with additional details
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listOAuth2Clients(long = false) {
  try {
    const clients = await readOAuth2Clients();
    clients.sort((a, b) => a._id.localeCompare(b._id));
    if (long) {
      const table = createTable([
        'Client Id',
        'Status',
        'Client Type',
        'Grant Types',
        'Scopes',
        'Redirect URIs',
        // 'Description',
      ]);
      const grantTypesMap = {
        authorization_code: 'Authz Code',
        client_credentials: 'Client Creds',
        refresh_token: 'Refresh Token',
        password: 'ROPC',
        'urn:ietf:params:oauth:grant-type:uma-ticket': 'UMA',
        implicit: 'Implicit',
        'urn:ietf:params:oauth:grant-type:device_code': 'Device Code',
        'urn:ietf:params:oauth:grant-type:saml2-bearer': 'SAML2 Bearer',
        'urn:openid:params:grant-type:ciba': 'CIBA',
        'urn:ietf:params:oauth:grant-type:token-exchange': 'Token Exchange',
        'urn:ietf:params:oauth:grant-type:jwt-bearer': 'JWT Bearer',
      };
      clients.forEach((client) => {
        const grantTypes = (
          client.advancedOAuth2ClientConfig.grantTypes as
            Readable<string[]> | undefined
        )?.map((type) => grantTypesMap[type] ?? type);
        table.push([
          client._id,
          client.coreOAuth2ClientConfig.status === 'Active'
            ? c.positive('Active')
            : (c.heading(client.coreOAuth2ClientConfig.status) as string),
          client.coreOAuth2ClientConfig.clientType,
          formatOptionalStringArray(grantTypes),
          formatOptionalStringArray(
            client.coreOAuth2ClientConfig.scopes as Readable<string[]>
          ),
          formatOptionalStringArray(
            client.coreOAuth2ClientConfig.redirectionUris as string[]
          ) as any,
          // wordwrap(client.description, 30),
        ]);
      });
      printMessage(table.toString(), 'data');
      return true;
    } else {
      clients.forEach((client) => {
        printMessage(`${client._id}`, 'data');
      });
      return true;
    }
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export OAuth2 client to file
 * @param {string} clientId client id
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {OAuth2ClientExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportOAuth2ClientToFile(
  clientId: string,
  file: string,
  includeMeta: boolean = true,
  options: OAuth2ClientExportOptions = {
    useStringArrays: true,
    deps: true,
  }
): Promise<boolean> {
  debugMessage(`cli.OAuth2ClientOps.exportOAuth2ClientToFile: begin`);
  showSpinner(`Exporting ${clientId}...`);
  try {
    let fileName = getTypedFilename(clientId, 'oauth2.app');
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    const exportData = await exportOAuth2Client(clientId, options);
    saveJsonToFile(exportData, filePath, includeMeta);
    succeedSpinner(`Exported ${clientId} to ${filePath}.`);
    return true;
  } catch (error) {
    failSpinner(`Error exporting ${clientId}`);
    printError(error);
  }
  debugMessage(`cli.OAuth2ClientOps.exportOAuth2ClientToFile: end`);
  return false;
}

/**
 * Export all OAuth2 clients to file
 * One operation: the library reports the items it could not export in one combined error and returns no export
 * data then, so no file is written and the command fails (`--allow-failures` does not apply to a file that does not
 * exist). The printed error names the items.
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {OAuth2ClientExportOptions} options export options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportOAuth2ClientsToFile(
  file: string,
  includeMeta: boolean = true,
  options: OAuth2ClientExportOptions = {
    useStringArrays: true,
    deps: true,
  }
): Promise<boolean> {
  debugMessage(`cli.OAuth2ClientOps.exportOAuth2ClientsToFile: begin`);
  showSpinner(`Exporting all clients...`);
  try {
    let fileName = getTypedFilename(
      `all${titleCase(frodo.utils.getRealmName(state.getRealm()))}Applications`,
      'oauth2.app'
    );
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    const exportData = await exportOAuth2Clients(options);
    saveJsonToFile(exportData, filePath, includeMeta);
    succeedSpinner(`Exported all clients to ${filePath}.`);
    debugMessage(`cli.OAuth2ClientOps.exportOAuth2ClientsToFile: end]`);
    return true;
  } catch (error) {
    failSpinner(`Error exporting all clients`);
    printError(error);
  }
  return false;
}

/**
 * Export all OAuth2 clients to separate files
 * Every client is exported on its own: a client that cannot be exported or saved does not stop the others, one summary
 * names the ones that could not be, and a failure to read the clients ends the command whatever `--allow-failures`
 * says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {OAuth2ClientExportOptions} options export options
 * @param {boolean} allowFailures true to report clients that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportOAuth2ClientsToFiles(
  includeMeta: boolean = true,
  options: OAuth2ClientExportOptions = {
    useStringArrays: true,
    deps: true,
  },
  allowFailures = false
): Promise<boolean> {
  debugMessage(`cli.OAuth2ClientOps.exportOAuth2ClientsToFiles: begin`);
  let indicatorId: string;
  try {
    const clients = await readOAuth2Clients();
    indicatorId = createProgressIndicator(
      'determinate',
      clients.length,
      'Exporting clients...'
    );
    const run = new OperationRun({ unit: 'client', allowFailures });
    for (const client of clients) {
      await run.run(client._id, async () => {
        try {
          const file = getTypedFilename(client._id, 'oauth2.app');
          const exportData: OAuth2ClientExportInterface =
            await exportOAuth2Client(client._id, options);
          saveJsonToFile(exportData, getFilePath(file, true), includeMeta);
          updateProgressIndicator(indicatorId, `Exported ${client._id}.`);
        } catch (error) {
          updateProgressIndicator(
            indicatorId,
            `Error exporting ${client._id}.`
          );
          throw error;
        }
      });
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Some clients could not be exported.`
        : `Export complete.`,
      run.hasFailures ? 'fail' : 'success'
    );
    debugMessage(`cli.OAuth2ClientOps.exportOAuth2ClientsToFiles: end`);
    return run.finish();
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting client(s) to file(s)`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import first OAuth2 client from file
 * @param {string} clientId client id
 * @param {string} file file name
 * @param {OAuth2ClientImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importOAuth2ClientFromFile(
  clientId: string,
  file: string,
  options: OAuth2ClientImportOptions = { deps: true }
): Promise<boolean> {
  debugMessage(`cli.OAuth2ClientOps.importOAuth2ClientFromFile: begin`);
  showSpinner(`Importing ${clientId}...`);
  try {
    const data = fs.readFileSync(getFilePath(file), 'utf8');
    const fileData = JSON.parse(data);
    await importOAuth2Client(clientId, fileData, options);
    succeedSpinner(`Imported ${clientId}.`);
    debugMessage(`cli.OAuth2ClientOps.importOAuth2ClientFromFile: end`);
    return true;
  } catch (error) {
    failSpinner(`Error importing ${clientId}.`);
    printError(error);
  }
  return false;
}

/**
 * Import first OAuth2 client from file
 * @param {string} file file name
 * @param {OAuth2ClientImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstOAuth2ClientFromFile(
  file: string,
  options: OAuth2ClientImportOptions = { deps: true }
): Promise<boolean> {
  debugMessage(`cli.OAuth2ClientOps.importFirstOAuth2ClientFromFile: begin`);
  const filePath = getFilePath(file);
  showSpinner(`Importing ${filePath}...`);
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const fileData = JSON.parse(data);
    await importFirstOAuth2Client(fileData, options);
    succeedSpinner(`Imported ${filePath}.`);
    debugMessage(`cli.OAuth2ClientOps.importFirstOAuth2ClientFromFile: end`);
    return true;
  } catch (error) {
    failSpinner(`Error importing ${filePath}.`);
    printError(error);
  }
  return false;
}

/**
 * Import OAuth2 clients from file
 * Every client in the file is tried: one that cannot be imported is printed and named in one summary,
 * and the others are still imported. A file that cannot be read or parsed ends the command
 * whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {OAuth2ClientImportOptions} options import options
 * @param {boolean} allowFailures true to report clients that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importOAuth2ClientsFromFile(
  file: string,
  options: OAuth2ClientImportOptions = { deps: true },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'client', allowFailures });
  debugMessage(`cli.OAuth2ClientOps.importOAuth2ClientsFromFile: begin`);
  const filePath = getFilePath(file);
  showSpinner(`Importing ${filePath}...`);
  let clientData: OAuth2ClientExportInterface;
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    clientData = JSON.parse(data);
  } catch (error) {
    // not an item failure: the file that was named cannot be read
    failSpinner(`Error importing ${filePath}.`);
    printError(error);
    return false;
  }
  await importItemsOfFile(run, clientData, {
    count: (data) => Object.keys(data.application).length,
    importItems: (data) => importOAuth2Clients(data, options),
    fallbackName: file,
  });
  const outcome = run.finish();
  if (outcome) succeedSpinner(`Imported ${filePath}.`);
  else failSpinner(`Error importing ${filePath}.`);
  debugMessage(`cli.OAuth2ClientOps.importOAuth2ClientsFromFile: end`);
  return outcome;
}

/**
 * Import OAuth2 clients from files
 * Every file is tried: a file that cannot be read, or a client in it that cannot be imported, is
 * printed and named in one summary, and the others are still imported. A directory that cannot be
 * read ends the command whatever `--allow-failures` says.
 * @param {OAuth2ClientImportOptions} options import options
 * @param {boolean} allowFailures true to report clients that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importOAuth2ClientsFromFiles(
  options: OAuth2ClientImportOptions = { deps: true },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'client', allowFailures });
  debugMessage(`cli.OAuth2ClientOps.importOAuth2ClientsFromFiles: begin`);
  let files: string[];
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    files = names
      .filter((name) => name.toLowerCase().endsWith('.oauth2.app.json'))
      .map((name) => getFilePath(name));
  } catch (error) {
    printError(error);
    return false;
  }
  const indicatorId = createProgressIndicator(
    'determinate',
    files.length,
    'Importing clients...'
  );
  for (const file of files) {
    let fileData: OAuth2ClientExportInterface;
    try {
      refuseImportLinkOut(file);
      fileData = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      printError(error);
      run.recordFailure(path.basename(file), error);
      updateProgressIndicator(
        indicatorId,
        `Error importing client(s) from ${file}`
      );
      continue;
    }
    await importItemsOfFile(run, fileData, {
      count: (data) => Object.keys(data.application).length,
      importItems: (data) => importOAuth2Clients(data, options),
      fallbackName: path.basename(file),
    });
    updateProgressIndicator(indicatorId, `Imported client(s) from ${file}`);
  }
  const outcome = run.finish();
  stopProgressIndicator(
    indicatorId,
    outcome
      ? `Finished importing client(s) from ${files.length} file(s).`
      : `Error importing oauth2 clients.`,
    outcome ? 'success' : 'fail'
  );
  debugMessage(`cli.OAuth2ClientOps.importOAuth2ClientsFromFiles: end`);
  return outcome;
}

/**
 * Delete oauth2 client by id
 * @param {String} id script id
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteOauth2ClientById(
  clientId: string
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting ${clientId}...`
  );
  try {
    await deleteOAuth2Client(clientId);
    stopProgressIndicator(spinnerId, `Deleted ${clientId}.`, 'success');
    return true;
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}

/** Whether a listed client is refused, for the delete and for its preview. */
function refuseListedClient(run: OperationRun, clientId: string): boolean {
  return refuseListedId({
    run,
    subject: 'OAuth2 client',
    listedId: clientId,
    label: printable(clientId),
    where: ` in realm '${printable(state.getRealm())}'`,
  });
}

/**
 * Preview the delete of all oauth2 clients
 * @param {boolean} allowFailures the value of `--allow-failures`. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function previewDeleteOauth2Clients(
  allowFailures = false
): Promise<boolean> {
  return previewDeleteAll({
    kind: 'OAuth2 client',
    plural: 'OAuth2 clients',
    read: () => readOAuth2Clients(),
    nameOf: (client) => client._id,
    refuse: (run, client) => refuseListedClient(run, client._id),
    allowFailures,
  });
}

/**
 * Preview the delete of one oauth2 client
 * @param {string} clientId client id
 * @returns {Promise<boolean>} true if the client is there, false otherwise
 */
export async function previewDeleteOauth2Client(
  clientId: string
): Promise<boolean> {
  return previewDeleteOne('OAuth2 client', clientId, () =>
    frodo.oauth2oidc.client.readOAuth2Client(clientId)
  );
}

/**
 * Delete all oauth2 clients. A client whose listed id is not a plain name is refused and no request is sent for it; the
 * others are deleted, and one summary names the clients that failed.
 * @param {boolean} allowFailures true to report clients that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteOauth2Clients(
  allowFailures = false
): Promise<boolean> {
  const spinnerId = createProgressIndicator(
    'indeterminate',
    undefined,
    `Deleting all OAuth2 clients...`
  );
  try {
    const clients = await readOAuth2Clients();
    const run = new OperationRun({ unit: 'client', allowFailures });
    for (const client of clients) {
      // the id is put into the path of the delete as the tenant listed it (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
      // an id selector is a plain name in every command): a client whose id is not a plain name is a failed item, and no
      // request is sent for it
      if (refuseListedClient(run, client._id)) continue;
      await run.run(printable(client._id), async () => {
        await deleteOAuth2Client(client._id);
      });
    }
    stopProgressIndicator(
      spinnerId,
      run.hasFailures
        ? `Some OAuth2 clients could not be deleted.`
        : `Deleted ${clients.length} OAuth2 clients.`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(spinnerId, `Error: ${error.message}`, 'fail');
    printError(error);
  }
  return false;
}
