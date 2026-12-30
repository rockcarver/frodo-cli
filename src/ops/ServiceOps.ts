import fs from 'fs';
import {
  frodo,
  FrodoError,
  state,
  type ServiceExportInterface,
  type ServiceImportOptions,
} from '@rockcarver/frodo-lib';
import { saveJsonToFile } from '../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../utils/configtree/TreeLinks';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import {
  createProgressIndicator,
  createTable,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../utils/terminal/Console';
import { configManagerDeleteServices } from './configManager/FrConfigServiceOps';
import { createFileEncrypter } from './ExportSecretsOps';

const { DEFAULT_REALM_KEY } = frodo.utils.constants;
const {
  getRealmName,
  getTypedFilename,
  titleCase,
  getFilePath,
  getWorkingDirectory,
} = frodo.utils;
const {
  getListOfServices,
  exportServices,
  exportService,
  getFullServices,
  createServiceExportTemplate,
  importService,
  importServices,
  deleteFullService,
  deleteFullServices,
} = frodo.service;

/**
 * List services
 * @param {boolean} [long=false] detailed list
 * @param {boolean} [globalConfig=false] global services
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function listServices(
  long: boolean = false,
  globalConfig: boolean = false
): Promise<boolean> {
  try {
    const services = await getListOfServices(globalConfig);
    services.sort((a, b) => a._id.localeCompare(b._id));
    if (long) {
      const table = createTable(['Service Id', 'Service Name']);
      for (const service of services) {
        table.push([
          service._id,
          service.name ? service.name : service['_type'].name,
        ]);
      }
      printMessage(table.toString(), 'data');
    } else {
      for (const service of services) {
        printMessage(`${service._id}`, 'data');
      }
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * What a service that could not be read is called in the summary: the library names it in the message of
 * the error ("Unable to retrieve data for service 'email'").
 * @param {FrodoError} error the error of one service
 * @returns {string | undefined} the service id, or undefined if the message has another shape
 */
function unreadServiceNameOf(error: FrodoError): string | undefined {
  const id = error.message.match(
    /^Unable to retrieve data for service '(.*)'$/s
  )?.[1];
  return id === undefined ? undefined : printable(id);
}

/**
 * Export all services to file
 * A service that cannot be read is left out and named in the summary ({@link OperationRun}); the others are
 * written. A failure to list the services ends the command whatever `--allow-failures` says.
 * @param {string} file file name
 * @param {boolean} globalConfig true if the global services are the target of the operation, false otherwise. Default: false
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report services that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportServicesToFile(
  file: string,
  globalConfig: boolean = false,
  includeMeta: boolean = true,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'service', allowFailures });
  try {
    const exportData = await exportServices(
      globalConfig,
      run.resultCallback(unreadServiceNameOf)
    );
    let fileName = getTypedFilename(
      `all${
        globalConfig ? 'Global' : titleCase(getRealmName(state.getRealm()))
      }Services`,
      `service`
    );
    if (file) {
      fileName = file;
    }
    saveJsonToFile(exportData, getFilePath(fileName, true), includeMeta);
    return run.finish();
  } catch (error) {
    // not an item failure: the services could not be listed or the file not written
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Export service to file
 * @param {string} serviceId service id
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportServiceToFile(
  serviceId: string,
  file: string,
  globalConfig: boolean = false,
  includeMeta: boolean = true
): Promise<boolean> {
  try {
    const exportData = await exportService(serviceId, globalConfig);
    let fileName = getTypedFilename(serviceId, `service`);
    if (file) {
      fileName = file;
    }
    saveJsonToFile(exportData, getFilePath(fileName, true), includeMeta);
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export all services to separate files
 * Every service is exported to its own file even after another failed; one summary names the services that
 * could not be read or written. A failure to list the services ends the command whatever `--allow-failures`
 * says.
 * @param {boolean} globalConfig true if the global services are the target of the operation, false otherwise. Default: false
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report services that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportServicesToFiles(
  globalConfig: boolean = false,
  includeMeta: boolean = true,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'service', allowFailures });
  const report = run.resultCallback(unreadServiceNameOf);
  try {
    debugMessage(`cli.ServiceOps.exportServicesToFiles: start`);
    // a service that was read is counted when its file is saved below, so only the failures are counted here
    const services = await getFullServices(globalConfig, (error) => {
      if (error) report(error);
    });
    // a read, not an export of the library: the secrets of a service are encrypted here
    const encrypter = createFileEncrypter();
    for (const service of services) {
      await run.run(service._type._id, () => {
        const fileName = getTypedFilename(service._type._id, `service`);
        const filePath = getFilePath(fileName, true);
        const exportData = createServiceExportTemplate();
        exportData.service[service._type._id] = service;
        debugMessage(
          `cli.ServiceOps.exportServicesToFiles: exporting ${service._type._id} to ${filePath}`
        );
        saveJsonToFile(encrypter.encrypt(exportData), filePath, includeMeta);
      });
    }
    encrypter.report();
    debugMessage(`cli.ServiceOps.exportServicesToFiles: end.`);
    return run.finish();
  } catch (error) {
    // not an item failure: the services could not be read
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Import a service from file
 * @param {string} serviceId service id/name
 * @param {string} file import file name
 * @param {ServiceImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importServiceFromFile(
  serviceId: string,
  file: string,
  options: ServiceImportOptions = {
    clean: false,
    global: false,
    realm: false,
  }
): Promise<boolean> {
  let indicatorId: string;
  try {
    debugMessage(`cli.ServiceOps.importServiceFromFile: start`);
    const filePath = getFilePath(file);
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Importing ${serviceId} from ${filePath}...`
    );
    const data = fs.readFileSync(filePath, 'utf8');
    const importData = JSON.parse(data);
    if (importData?.service[serviceId]) {
      await importService(serviceId, importData, options);
      stopProgressIndicator(
        indicatorId,
        `Imported ${serviceId} from ${filePath}.`,
        'success'
      );
    } else {
      // nothing in the file matched: that is not an import
      stopProgressIndicator(indicatorId, `${serviceId} not found`, 'fail');
      return false;
    }
    debugMessage(`cli.ServiceOps.importServiceFromFile: end`);
    return true;
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error importing ${serviceId}.`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Import first service from file
 * @param {string} file import file name
 * @param {ServiceImportOptions} options import options
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importFirstServiceFromFile(
  file: string,
  options: ServiceImportOptions = {
    clean: false,
    global: false,
    realm: false,
  }
): Promise<boolean> {
  let indicatorId: string;
  try {
    debugMessage(`cli.ServiceOps.importFirstServiceFromFile: start`);
    const filePath = getFilePath(file);
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      `Importing ${filePath}...`
    );
    const data = fs.readFileSync(filePath, 'utf8');
    const importData = JSON.parse(data);
    if (importData && Object.keys(importData.service).length) {
      const serviceId = Object.keys(importData.service)[0];
      await importService(serviceId, importData, options);
      stopProgressIndicator(
        indicatorId,
        `Imported ${serviceId} from ${filePath}.`,
        'success'
      );
    } else {
      stopProgressIndicator(
        indicatorId,
        `No service found in import data`,
        'fail'
      );
      return false;
    }
    debugMessage(`cli.ServiceOps.importFirstServiceFromFile: end`);
    return true;
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error importing first service`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * What an imported service is called in the summary: the library names it at the end of the message of the error
 * ("Error putting alpha realm full service config id-repositories").
 * @param {unknown} error the nested error of one failed service
 * @returns {string | undefined} the service id, or undefined if the message has another shape
 */
export function importedServiceNameOf(error: unknown): string | undefined {
  return (error as Error)?.message?.match(/ full service config (.+)$/)?.[1];
}

/**
 * The library wraps the errors of the services twice ("Error importing services" holds "Error putting ... full
 * service configs", which holds one error per failed service).
 * @param {unknown} error the error `importServices` threw
 * @returns {unknown} the error that carries one nested error per failed service, or the error itself
 */
export function combinedServiceError(error: unknown): unknown {
  const nested = (error as FrodoError)?.originalErrors;
  const inner = Array.isArray(nested) && nested.length === 1 ? nested[0] : null;
  return Array.isArray((inner as FrodoError)?.originalErrors) ? inner : error;
}

/**
 * Import services from file
 * The library tries every service and throws one error with one nested error per service that failed; the summary
 * ({@link OperationRun}) names them. A file that cannot be read or parsed ends the command whatever
 * `--allow-failures` says.
 * @param {String} file file name
 * @param {ServiceImportOptions} options import options
 * @param {boolean} allowFailures true to report services that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importServicesFromFile(
  file: string,
  options: ServiceImportOptions = {
    clean: false,
    global: false,
    realm: false,
  },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'service', allowFailures });
  let filePath: string;
  let importData: ServiceExportInterface;
  try {
    filePath = getFilePath(file);
    debugMessage(
      `cli.ServiceOps.importServiceFromFile: start [file=${filePath}]`
    );
    const data = fs.readFileSync(filePath, 'utf8');
    debugMessage(`cli.ServiceOps.importServiceFromFile: importing ${filePath}`);
    importData = JSON.parse(data) as ServiceExportInterface;
  } catch (error) {
    // not an item failure: the file could not be read
    printError(error);
    return false;
  }
  const total = Object.keys(importData?.service ?? {}).length;
  try {
    await importServices(importData, options);
    for (let i = 0; i < total; i++) run.recordSuccess();
    debugMessage(
      `cli.ServiceOps.importServiceFromFile: end [file=${filePath}]`
    );
  } catch (error) {
    printError(error);
    run.recordCombinedError(combinedServiceError(error), {
      total,
      fallbackName: filePath,
      itemName: importedServiceNameOf,
    });
  }
  return run.finish();
}

/**
 * Import all services from separate files
 * Every service file is imported even after another failed: a file that cannot be read or parsed is a failed file,
 * the services of a file that the library cannot import are named in the summary ({@link OperationRun}). No service
 * file at all is not a failure.
 * @param {ServiceImportOptions} options import options
 * @param {boolean} allowFailures true to report services that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importServicesFromFiles(
  options: ServiceImportOptions = {
    clean: false,
    global: false,
    realm: false,
  },
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'service', allowFailures });
  try {
    debugMessage(`cli.ServiceOps.importServicesFromFiles: start`);
    const names = fs.readdirSync(getWorkingDirectory());
    const serviceFiles = names.filter((name) =>
      name.toLowerCase().endsWith('.service.json')
    );
    for (const file of serviceFiles) {
      let importData: ServiceExportInterface;
      try {
        refuseImportLinkOut(getFilePath(file));
        importData = JSON.parse(
          fs.readFileSync(getFilePath(file), 'utf8')
        ) as ServiceExportInterface;
      } catch (error) {
        printError(error, `Error reading ${file}`);
        run.recordFailure(file, error);
        continue;
      }
      const total = Object.keys(importData?.service ?? {}).length;
      try {
        await importServices(importData, options);
        for (let i = 0; i < total; i++) run.recordSuccess();
      } catch (error) {
        printError(error);
        run.recordCombinedError(combinedServiceError(error), {
          total,
          fallbackName: file,
          itemName: importedServiceNameOf,
        });
      }
    }
    debugMessage(`cli.ServiceOps.importServicesFromFiles: end`);
    return run.finish();
  } catch (error) {
    // not an item failure: the working directory could not be read
    printError(error);
    if (run.hasFailures) run.finish();
  }
  return false;
}

/**
 * Delete a service by id/name
 * @param {string} serviceId Reference to the service to delete
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteService(
  serviceId: string,
  globalConfig = false
): Promise<boolean> {
  try {
    await deleteFullService(serviceId, globalConfig);
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * The one realm of the connection, which a delete of the services of a realm
 * must be given: the delete code of a realm that is not named looks at every
 * realm of the tenant.
 * @returns {string | undefined} the realm, or undefined after printing why there is none
 */
function realmOfConnection(): string | undefined {
  const realm = state.getRealm();
  if (!realm || realm === DEFAULT_REALM_KEY) {
    printMessage('The realm of the service delete is not set.', 'error');
    return undefined;
  }
  return realm;
}

/**
 * Delete the services of the realm of the connection: the one with the given
 * id, or all of them but the ones that are never deleted (the data store).
 * Every service is one operation: one that cannot be deleted does not stop the
 * others, and the run ends with one summary. A service that is not there is an
 * error, and an empty id never means all.
 * @param {string} serviceId id of the service. If omitted, all services of the realm are deleted.
 * @param {boolean} allowFailures true to report services that could not be deleted but still succeed. Default: false
 * @param {Function} [keep] for a delete of all services, why a service is kept (a preset)
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteRealmServices(
  serviceId?: string,
  allowFailures = false,
  keep?: (serviceId: string) => string | undefined
): Promise<boolean> {
  const realm = realmOfConnection();
  if (!realm) return false;
  return keep === undefined
    ? configManagerDeleteServices(serviceId, realm, false, allowFailures)
    : configManagerDeleteServices(serviceId, realm, false, allowFailures, {
        keep,
      });
}

/**
 * Show which services a delete would delete, deleting nothing: the service
 * with the given id (one that is not there is an error), or all services of
 * the realm of the connection, or the global services with `globalConfig`.
 * A dry run ends as the delete would (record 0069), so it is handed
 * `--allow-failures`; a plan before a question is never handed it.
 * @param {string} serviceId id of the service. If omitted, the plan of the delete of all of them is shown.
 * @param {boolean} globalConfig true for the global services, false for the services of the realm. Default: false
 * @param {boolean} allowFailures true if a service of a realm that could not be read does not fail the preview. Default: false
 * @param {Function} [keep] for a delete of all services of a realm, why a service is kept (a preset)
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function previewServiceDelete(
  serviceId?: string,
  globalConfig = false,
  allowFailures = false,
  keep?: (serviceId: string) => string | undefined
): Promise<boolean> {
  if (globalConfig) return printGlobalServicesDeletePlan(serviceId);
  const realm = realmOfConnection();
  if (!realm) return false;
  return configManagerDeleteServices(serviceId, realm, true, allowFailures, {
    plan: serviceId === undefined,
    ...(keep === undefined ? {} : { keep }),
  });
}

/**
 * Show which global services a delete would delete, deleting nothing: the
 * global services the delete walks, or the one with the given id.
 * @param {string} serviceId id of the global service. If omitted, all of them are shown.
 * @returns {Promise<boolean>} true if successful, false after printing why
 */
async function printGlobalServicesDeletePlan(
  serviceId?: string
): Promise<boolean> {
  try {
    const services = await getListOfServices(true);
    const selected =
      serviceId === undefined
        ? services
        : services.filter((service) => service._id === serviceId);
    if (selected.length === 0) {
      if (serviceId !== undefined) {
        printMessage(
          `Service '${serviceId}' not found among the global services.`,
          'error'
        );
        return false;
      }
      printMessage('No global services found to delete.');
      return true;
    }
    for (const service of selected) {
      printMessage(`Dry run: Deleting global service '${service._id}'`);
    }
    if (serviceId === undefined) {
      printMessage(
        `${selected.length} global ${selected.length === 1 ? 'service' : 'services'} would be deleted.`
      );
    }
    return true;
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * What a service is called in the summary: the library names it in quotes in the
 * message of the error ("Error deleting service 'id-repositories'").
 * @param {unknown} error the nested error of one failed service
 * @returns {string | undefined} the service id, or undefined to show the message
 */
function serviceNameOf(error: unknown): string | undefined {
  return /'([^']+)'/.exec((error as Error)?.message ?? '')?.[1];
}

/**
 * Delete all services
 * @param {boolean} globalConfig true to delete the global services, false for the services of the realm. Default: false
 * @param {boolean} allowFailures true to report services that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteServices(
  globalConfig = false,
  allowFailures = false
): Promise<boolean> {
  try {
    // The library tries every service and throws one combined error for those
    // that failed. Reading the list first tells a failed read (nothing was
    // tried, the command fails whatever the flag says) from failed deletes, and
    // gives the number of services for the summary.
    const services = await getListOfServices(globalConfig);
    if (services.length === 0) {
      printMessage('No services found to delete.');
      return true;
    }
    const run = new OperationRun({ unit: 'service', allowFailures });
    try {
      await deleteFullServices(globalConfig);
      for (let i = 0; i < services.length; i++) run.recordSuccess();
    } catch (error) {
      printError(error);
      run.recordCombinedError(error, {
        total: services.length,
        fallbackName: 'services',
        itemName: serviceNameOf,
      });
    }
    return run.finish();
  } catch (error) {
    printError(error);
  }
  return false;
}
