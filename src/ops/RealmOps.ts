import fs from 'fs';
import { frodo, type RealmExportInterface } from '@rockcarver/frodo-lib';
import { saveJsonToFile, saveToFile } from '../utils/configtree/ExportFiles';
import { refuseImportLinkOut } from '../utils/configtree/TreeLinks';
import { importItemsOfFile } from '../utils/operation/ImportItems';
import { OperationRun } from '../utils/OperationRun';
import c from '../utils/terminal/ColorTheme';
import {
  createKeyValueTable,
  createProgressIndicator,
  createTable,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/terminal/Console';

const {
  readRealm,
  readRealms,
  readRealmByName,
  exportRealms,
  importRealms,
  updateRealm,
} = frodo.realm;

const { getTypedFilename, getFilePath, getWorkingDirectory } = frodo.utils;

/**
 * Per-invocation cache of the realm list. The realm picker reads
 * realms right after auth, and commands like `frodo realm list` read them
 * again moments later -- two HTTP calls to the same endpoint that would
 * (a) double the latency and (b) break Polly's order-matched replay in e2e
 * recordings, which have one entry for the endpoint. Sharing one memoized
 * read keeps both callers on a single fetch.
 */
let realmsCache: Awaited<ReturnType<typeof readRealms>> | undefined;

/**
 * Reads all realms, memoized for the remainder of this invocation. Callers
 * that need fresh data (import/export mutations) call frodo.realm
 * .readRealms directly.
 */
export async function readRealmsCached() {
  if (!realmsCache) {
    realmsCache = await readRealms();
  }
  return realmsCache;
}

/**
 * Clears the memoized realm list (test hygiene between invocations).
 */
export function resetRealmsCacheForTests(): void {
  realmsCache = undefined;
}

/**
 * List realms
 * @param {boolean} long Long list format with details
 */
export async function listRealms(long = false) {
  try {
    const realms = await readRealmsCached();
    if (long) {
      const table = createTable([
        c.heading('Id'),
        c.heading('Name'),
        c.heading('Status'),
        c.heading('Custom Domains'),
        c.heading('Parent Path'),
      ]);
      realms.forEach((realmConfig) => {
        table.push([
          realmConfig._id,
          realmConfig.name,
          realmConfig.active ? c.positive('active') : c.negative('inactive'),
          realmConfig.aliases.join('\n'),
          realmConfig.parentPath,
        ]);
      });
      printMessage(table.toString(), 'data');
    } else {
      realms.forEach((realmConfig) => {
        printMessage(
          (realmConfig.parentPath || '') +
            (realmConfig.parentPath && !realmConfig.parentPath.endsWith('/')
              ? '/'
              : '') +
            realmConfig.name,
          'data'
        );
      });
    }
  } catch (error) {
    printMessage(error, 'error');
    printMessage(`Error listing realms: ${error.message}`, 'error');
    printMessage(
      frodo.utils.getPrintableResponseData(error) as string | object,
      'error'
    );
  }
}

/**
 * Export realm to file by id
 * @param {string} realmId realm id
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportRealmById(
  realmId: string,
  file: string,
  includeMeta: boolean = true
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${realmId}...`
  );
  try {
    const realm = await readRealm(realmId);
    let fileName = getTypedFilename(realmId, `realm`);
    if (file) {
      fileName = file;
    }
    updateProgressIndicator(indicatorId, `Saving ${realmId} to ${fileName}...`);
    saveToFile(
      'realm',
      [realm],
      '_id',
      getFilePath(fileName, true),
      includeMeta
    );
    stopProgressIndicator(
      indicatorId,
      `Exported realm ${realmId} to file`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting realm ${realmId} to file`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export realm to file by name
 * @param {string} realmName realm name
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportRealmByName(
  realmName: string,
  file: string,
  includeMeta: boolean = true
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    `Exporting ${realmName}...`
  );
  try {
    const realm = await readRealmByName(realmName);
    let fileName = getTypedFilename(
      !realmName || realmName === '/' ? 'root' : realmName,
      `realm`
    );
    if (file) {
      fileName = file;
    }
    updateProgressIndicator(
      indicatorId,
      `Saving ${realmName} to ${fileName}...`
    );
    saveToFile(
      'realm',
      [realm],
      '_id',
      getFilePath(fileName, true),
      includeMeta
    );
    stopProgressIndicator(
      indicatorId,
      `Exported realm ${realmName} to file`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting realm ${realmName} to file`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Export all realms to file
 * One operation: if reading or saving fails there is no file and the command fails (`--allow-failures` does not
 * apply to a file that does not exist).
 * @param {string} file file name
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportRealmsToFile(
  file: string,
  includeMeta: boolean = true
): Promise<boolean> {
  try {
    const exportData = await exportRealms();
    let fileName = getTypedFilename(`allRealms`, `realm`);
    if (file) {
      fileName = file;
    }
    saveJsonToFile(exportData, getFilePath(fileName, true), includeMeta);
    return true;
  } catch (error) {
    printError(error, `Error exporting realms to file`);
  }
  return false;
}

/**
 * Export all realms to separate files
 * Every realm is exported on its own: a realm that cannot be saved does not stop the others, one summary names the ones
 * that could not be, and a failure to read the realms ends the command whatever `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report realms that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportRealmsToFiles(
  includeMeta: boolean = true,
  allowFailures = false
): Promise<boolean> {
  try {
    const realms = await readRealms();
    const run = new OperationRun({ unit: 'realm', allowFailures });
    for (const realm of realms) {
      const name = !realm.name || realm.name === '/' ? 'root' : realm.name;
      await run.run(name, () => {
        saveToFile(
          'realm',
          realm,
          '_id',
          getFilePath(getTypedFilename(name, 'realm'), true),
          includeMeta
        );
      });
    }
    return run.finish();
  } catch (error) {
    printError(error, `Error exporting realms to files`);
  }
  return false;
}

/**
 * Import a realm from file. The first realm from the file will be imported if no id/name is provided.
 * @param {string} realmId realm id
 * @param {string} realmName realm name
 * @param {string} file import file name
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importRealmFromFile(
  realmId: string,
  realmName: string,
  file: string
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'determinate',
    1,
    'Importing realm...'
  );
  try {
    const importData = JSON.parse(
      fs.readFileSync(getFilePath(file), 'utf8')
    ) as RealmExportInterface;
    if (!realmId && !realmName) {
      const firstRealm = Object.values(importData.realm)[0];
      if (!firstRealm) {
        stopProgressIndicator(indicatorId, `No realms found!`, 'fail');
        return false;
      }
      realmName = firstRealm.name;
    }
    updateProgressIndicator(
      indicatorId,
      `Importing realm ${realmName ? realmName : realmId}.`
    );
    await importRealms(importData, realmId, realmName);
    stopProgressIndicator(indicatorId, `Successfully imported realm.`);
    return true;
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error importing realm`, 'fail');
    printError(error);
  }
  return false;
}

/**
 * Import all realms from file
 * Every realm in the file is tried: one that cannot be imported is printed and named in one summary,
 * and the others are still imported. A file that cannot be read or parsed ends the command
 * whatever `--allow-failures` says.
 * @param {string} file import file name
 * @param {boolean} allowFailures true to report realms that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importRealmsFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'realm', allowFailures });
  let importData: RealmExportInterface;
  try {
    debugMessage(`importRealmsFromFile: start`);
    const filePath = getFilePath(file);
    const data = fs.readFileSync(filePath, 'utf8');
    debugMessage(`importRealmsFromFile: importing ${filePath}`);
    importData = JSON.parse(data);
  } catch (error) {
    // not an item failure: the file that was named cannot be read
    printError(error, `Error importing realms from file`);
    return false;
  }
  await importItemsOfFile(run, importData, {
    count: (data) => Object.keys(data.realm).length,
    importItems: (data) => importRealms(data),
    fallbackName: file,
  });
  debugMessage(`importRealmsFromFile: end`);
  return run.finish();
}

/**
 * Import all realms from separate files
 * Every file is tried: a file that cannot be read, or a realm in it that cannot be imported, is
 * printed and named in one summary, and the others are still imported. A directory that cannot be
 * read ends the command whatever `--allow-failures` says.
 * @param {boolean} allowFailures true to report realms that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function importRealmsFromFiles(
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'realm', allowFailures });
  let realmFiles: string[];
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    realmFiles = names.filter((name) =>
      name.toLowerCase().endsWith('.realm.json')
    );
  } catch (error) {
    printError(error, `Error importing realms from files`);
    return false;
  }
  for (const file of realmFiles) {
    let importData: RealmExportInterface;
    try {
      refuseImportLinkOut(getFilePath(file));
      importData = JSON.parse(fs.readFileSync(getFilePath(file), 'utf8'));
    } catch (error) {
      printError(error, `Error importing realms from ${file}`);
      run.recordFailure(file, error);
      continue;
    }
    await importItemsOfFile(run, importData, {
      count: (data) => Object.keys(data.realm).length,
      importItems: (data) => importRealms(data),
      fallbackName: file,
    });
  }
  return run.finish();
}

/**
 * Describe realm
 * @param {String} realm realm name
 * @returns {Promise<boolean>} true if the realm was printed, false if it could not be (it does not exist, or the realms could not be read); the reason has been printed
 */
export async function describeRealm(realm: string): Promise<boolean> {
  try {
    // The realms are read and searched here, rather than read by name, so that
    // a realm that is not there is told apart from a read that failed: the
    // library throws a plain Error for the first and a FrodoError for the second.
    const realms = await readRealms();
    const realmConfig = realms.find(
      (candidate) => candidate.name === frodo.utils.getRealmName(realm)
    );
    if (!realmConfig) {
      printMessage(`Realm ${realm} not found!`, 'error');
      return false;
    }
    const table = createKeyValueTable();
    table.push([c.heading('Name'), realmConfig.name]);
    table.push([
      c.heading('Status'),
      realmConfig.active ? c.positive('active') : c.negative('inactive'),
    ]);
    table.push([c.heading('Custom Domains'), realmConfig.aliases.join('\n')]);
    table.push([c.heading('Parent'), realmConfig.parentPath]);
    table.push([c.heading('Id'), realmConfig._id]);
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error, `Error describing realm ${realm}`);
  }
  return false;
}

/**
 * Add custom DNS domain name (realm DNS alias)
 * @param {String} realm realm name
 * @param {String} domain domain name
 */
export async function addCustomDomain(realm: string, domain: string) {
  try {
    let realmConfig = await readRealmByName(realm);
    let exists = false;
    realmConfig.aliases.forEach((alias) => {
      if (domain.toLowerCase() === alias.toLowerCase()) {
        exists = true;
      }
    });
    if (!exists) {
      try {
        realmConfig.aliases.push(domain.toLowerCase());
        realmConfig = await updateRealm(realmConfig._id, realmConfig);
        const table = createKeyValueTable();
        table.push([c.heading('Name'), realmConfig.name]);
        table.push([
          c.heading('Status'),
          realmConfig.active ? c.positive('active') : c.negative('inactive'),
        ]);
        table.push([
          c.heading('Custom Domains'),
          realmConfig.aliases.join('\n'),
        ]);
        table.push([c.heading('Parent'), realmConfig.parentPath]);
        table.push([c.heading('Id'), realmConfig._id]);
        printMessage(table.toString(), 'data');
      } catch (error) {
        printMessage(`Error adding custom domain: ${error.message}`, 'error');
      }
    }
  } catch (error) {
    printMessage(`${error.message}`, 'error');
  }
}

/**
 * Remove custom DNS domain name (realm DNS alias)
 * @param {String} realm realm name
 * @param {String} domain domain name
 */
export async function removeCustomDomain(realm: string, domain: string) {
  try {
    let realmConfig = await readRealmByName(realm);
    const aliases = realmConfig.aliases.filter(
      (alias) => domain.toLowerCase() !== alias.toLowerCase()
    );
    if (aliases.length < realmConfig.aliases.length) {
      try {
        realmConfig.aliases = aliases;
        realmConfig = await updateRealm(realmConfig._id, realmConfig);
        const table = createKeyValueTable();
        table.push([c.heading('Name'), realmConfig.name]);
        table.push([
          c.heading('Status'),
          realmConfig.active ? c.positive('active') : c.negative('inactive'),
        ]);
        table.push([
          c.heading('Custom Domains'),
          realmConfig.aliases.join('\n'),
        ]);
        table.push([c.heading('Parent'), realmConfig.parentPath]);
        table.push([c.heading('Id'), realmConfig._id]);
        printMessage(table.toString(), 'data');
      } catch (error) {
        printMessage(`Error removing custom domain: ${error.message}`, 'error');
      }
    }
  } catch (error) {
    printMessage(`${error.message}`, 'error');
  }
}
