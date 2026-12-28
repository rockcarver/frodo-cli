import fs from 'fs';
import { readFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  frodo,
  FrodoError,
  type IdObjectSkeletonInterface,
} from '@rockcarver/frodo-lib';
import type { ReplacementGuard } from '../ops/configManager/ReplacementGuard';
import { causeOf } from '../utils/advice/ErrorCause';
import { saveJsonToFile } from '../utils/configtree/ExportFiles';
import { clearOperationalAttributes } from '../utils/configtree/FrConfig';
import {
  isPushApiVersion,
  type PushApiVersion,
} from '../utils/configtree/PushApiVersion';
import { filesBelow, isThere } from '../utils/configtree/TreeLinks';
import { pulledFilePath, PulledPaths } from '../utils/ConfigTreePath';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import { readStdinToEndSync } from '../utils/StdinSync';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
  verboseMessage,
} from '../utils/terminal/Console';

const { getFilePath, readJsonFile, getWorkingDirectory } = frodo.utils;
const { exportRawConfig, importRawConfig } = frodo.rawConfig;

/** The same path with or without its leading slash is the same path, as it is for the library. */
const withoutLeadingSlash = (value: unknown): string =>
  String(value).replace(/^\//, '');

/**
 * What to pull: the list of the file as it is, or the one item that `--path` names.
 * When the file lists the path, its item is pulled with its overrides and its push API
 * version; otherwise the path is pulled as it is. A push API version given on the command
 * line wins over the one of the item.
 * @param {any[] | undefined} list the items of the config file, if there is one
 * @param {string} path the API path that was asked for, if any
 * @param {PushApiVersion} pushApiVersion the push API version given on the command line, if any
 * @returns {any[]} the items to pull, in order
 */
function itemsToPull(
  list: any[] | undefined,
  path: string | undefined,
  pushApiVersion: PushApiVersion | undefined
): any[] {
  if (path === undefined) return list ?? [];
  const listed = list?.find(
    (item) =>
      item?.path !== undefined &&
      withoutLeadingSlash(item.path) === withoutLeadingSlash(path)
  );
  return [
    {
      ...(listed ?? { path }),
      ...(pushApiVersion && { pushApiVersion }),
    },
  ];
}

/**
 * Export every item from the list in the provided json file, or the one item of an API path
 * @param {string} file the json file that lists what to export; optional when a path is given
 * @param {boolean} allowFailures True to succeed although some items could not be exported (the failures are still summarised)
 * @param {string} path the API path of the one item to export. When the file lists it, the item of the file is used with its overrides and push API version
 * @param {boolean} stdout True to print the configuration as JSON on standard output instead of writing files: the object itself for a path, one list in the order of the file otherwise
 * @param {PushApiVersion} pushApiVersion the push API version to record in the item of a path, which a later push sends
 * @returns {boolean} True if each file was successfully exported. An item that cannot be exported does not stop the others; the result is false if any failed, unless failures are allowed. A list that does not exist, cannot be parsed or is not a list is a failure.
 */
export async function configManagerExportRaw(
  file: string | undefined,
  allowFailures: boolean = false,
  path?: string,
  stdout: boolean = false,
  pushApiVersion?: PushApiVersion
): Promise<boolean> {
  try {
    let list: any[] | undefined;
    if (file !== undefined) {
      if (!fs.existsSync(file)) {
        printMessage(`The raw config file '${file}' does not exist.`, 'error');
        return false;
      }
      const jsonData = JSON.parse(await readFile(file, { encoding: 'utf8' }));
      if (!Array.isArray(jsonData)) {
        printMessage(
          `The raw config file '${file}' must contain a list of items to export, each with a "path".`,
          'error'
        );
        return false;
      }
      list = jsonData;
    } else if (path === undefined) {
      printMessage(
        'Give the API path to export with --path, or a config file with --config-file.',
        'error'
      );
      return false;
    }

    // Create export json file for every item to export; the one item of --path is not forgiven
    const run = new OperationRun({
      unit: 'raw config',
      allowFailures: allowFailures && path === undefined,
    });
    const pulledPaths = new PulledPaths();
    const printed: IdObjectSkeletonInterface[] = [];
    for (const config of itemsToPull(list, path, pushApiVersion)) {
      const name = String(config?.path ?? JSON.stringify(config));
      try {
        pulledPaths.owner = String(config?.path);
        const response: IdObjectSkeletonInterface =
          await exportRawConfig(config);
        // no pull writes a secret: each has a variable in its place, in a file and on standard output alike
        const { data, notices } = frodo.rawConfig.replaceRawConfigSecrets(
          String(config.path),
          response
        );
        for (const notice of notices) {
          printMessage(`raw config '${name}': ${notice}`, 'warn');
        }
        if (stdout) {
          printed.push(data);
        } else {
          verboseMessage(`Saving ${data._id} at ${config.path}.json.`);
          saveJsonToFile(
            data,
            // the path is a path by design (`/openidm/config/cluster`), and it stays inside the config folder
            getFilePath(
              pulledFilePath(`raw/${config.path}.json`, pulledPaths),
              true
            ),
            false,
            true
          );
        }
        run.recordSuccess();
      } catch (error) {
        printError(error, `Error exporting raw config '${name}'`);
        run.recordFailure(name, causeOf(error));
      }
    }

    // standard input of the next command: one JSON document and nothing else
    if (stdout && (path === undefined || printed.length > 0)) {
      printMessage(
        JSON.stringify(path === undefined ? printed : printed[0], null, 2),
        'data'
      );
    }

    return run.finish();
  } catch (error) {
    printError(error);
    return false;
  }
}

/**
 * The raw configuration piped in on standard input.
 *
 * The text is read by the shared stdin helper (`utils/StdinSync.ts`), which
 * waits for a slow producer instead of failing with EAGAIN, and then goes
 * through frodo-lib's `readJsonFile` like any config file, so placeholders
 * are resolved exactly as they are for files. `readJsonFile` only takes a
 * path or a file descriptor, hence the short-lived private file (a 0700
 * directory, a 0600 file, removed again in every case).
 */
function readRawConfigFromStdin(): IdObjectSkeletonInterface {
  const text = readStdinToEndSync();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-stdin-'));
  try {
    const file = path.join(dir, 'stdin.json');
    fs.writeFileSync(file, text, { mode: 0o600 });
    return readJsonFile(file) as IdObjectSkeletonInterface;
  } catch (error) {
    throw new FrodoError('Error reading JSON from stdin', error);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Removes the attributes that a push must not send, but keeps `_pushApiVersion`: the library
 * reads it to set the API version of the request and takes it out of what it sends. A value
 * that is not a push API version (a text, `null`, a version without a resource, a version whose
 * text holds a comma or a blank) is dropped with the other attributes, silently, as every push
 * ignored it before the version was kept: the library would build `resource=undefined` or a
 * longer header from it, or fail.
 * @param {IdObjectSkeletonInterface} data the configuration read from a file or from standard input
 */
function clearForPush(data: IdObjectSkeletonInterface): void {
  const pushApiVersion = data._pushApiVersion;
  clearOperationalAttributes(data);
  if (isPushApiVersion(pushApiVersion)) data._pushApiVersion = pushApiVersion;
}

/**
 * Whether the raw path of a push names the configuration `managed` of IDM. A push writes it as a whole, so that every managed
 * object type of the tenant that the data lacks is deleted. The path is read as a server reads it: without a query, with its
 * escapes decoded, its `.` and `..` segments resolved and its path parameters left out.
 * @param {string | undefined} rawPath the path of the configuration in the tenant
 * @returns {boolean} true for `openidm/config/managed`
 */
function replacesManagedConfig(rawPath: string | undefined): boolean {
  let name = String(rawPath ?? '').split(/[?#]/)[0];
  try {
    name = decodeURIComponent(name);
  } catch {
    // a `%` that escapes nothing stays as it is
  }
  return (
    path.posix
      .normalize(`/${name}`)
      .split('/')
      .map((segment) => segment.split(';')[0])
      .filter(Boolean)
      .join('/') === 'openidm/config/managed'
  );
}

/**
 * Asks before a raw push replaces the configuration `managed` with `data`, which deletes the managed object types of the
 * tenant that it lacks
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * a command that can delete more than the one object it names asks first): with `-y` nothing is asked or read, a dry run
 * shows the plan, a terminal is asked, and without one the push is refused.
 * @param {IdObjectSkeletonInterface} data what the push sends
 * @param {string} source where it comes from, as the question names it
 * @param {string} inSource where an added type is, in the plan
 * @param {ReplacementGuard} guard what the command line said
 * @returns {Promise<boolean>} true if the push may go on, false when nothing is to be sent (the reason is printed)
 */
async function mayReplaceManagedConfig(
  data: IdObjectSkeletonInterface,
  source: string,
  inSource: string,
  guard: ReplacementGuard
): Promise<boolean> {
  if (guard.yes && !guard.dryRun) return true;
  // loaded when it is needed: only a push of this one configuration asks
  const { guardOfManagedReplacement } =
    await import('../ops/configManager/FrConfigManagedObjectsOps');
  const types: unknown[] = Array.isArray(data?.objects) ? data.objects : [];
  const names = types
    .map((type) => (type as { name?: unknown } | null)?.name)
    .filter((name): name is string => typeof name === 'string' && name !== '');
  const gate = await guardOfManagedReplacement(
    guard,
    async () => ({ names, unusable: [] }),
    { source, inSource }
  );
  return gate !== 'refused';
}

/**
 * Import all raw configuration exported in fr-config-manager format
 * A push of the configuration `openidm/config/managed` replaces every managed object type: the command asks before it deletes a
 * type, before anything of the run is written (see {@link mayReplaceManagedConfig}).
 * @param {string} path optional flag to import only the specific configuration
 * @param {boolean} stdin True to read config from stdin
 * @param {boolean} allowFailures True to succeed although some files could not be imported (the failures are still summarised)
 * @param {ReplacementGuard} guard `yes` to replace the managed configuration without asking; `dryRun` to send nothing and say what would be pushed
 * @returns {Promise<boolean>} true if each file was successfully imported. A file that cannot be imported does not stop the others; the result is false if any failed, unless failures are allowed. A path that matches no file, and a config folder without a raw folder, fail the command whatever the option says. Standard input is one configuration: if it fails, the result is false whatever the option.
 */
export async function configManagerImportRaw(
  path?: string,
  stdin = false,
  allowFailures: boolean = false,
  guard: ReplacementGuard = {}
): Promise<boolean> {
  const dryRun = guard.dryRun === true;
  let indicatorId: string | undefined;
  // drawn once nothing is asked any more: a question and a spinner do not share the terminal
  const startIndicator = () => {
    if (!dryRun) {
      indicatorId ??= createProgressIndicator(
        'indeterminate',
        0,
        'Importing raw config...'
      );
    }
  };
  const stopIndicator = (message: string, status: 'success' | 'fail') => {
    if (dryRun) {
      if (status === 'fail') printMessage(message, 'error');
      return;
    }
    startIndicator();
    stopProgressIndicator(indicatorId, message, status);
  };
  const nothingWasSent = () => {
    if (dryRun) printMessage('Dry run: nothing was sent.', 'info');
  };
  try {
    if (stdin) {
      const data = readRawConfigFromStdin();
      clearForPush(data);
      if (
        replacesManagedConfig(path) &&
        !(await mayReplaceManagedConfig(
          data,
          'configuration on standard input',
          'on standard input',
          guard
        ))
      ) {
        return false;
      }
      if (dryRun) {
        printMessage(
          `Would push the configuration on standard input to '${printable(path)}'.`,
          'info'
        );
        nothingWasSent();
        return true;
      }
      startIndicator();
      await importRawConfig({ path }, data);
      stopIndicator('Raw config import completed.', 'success');
      return true;
    }

    const rawDir = `${getWorkingDirectory()}/raw`;
    if (!isThere(rawDir)) {
      stopIndicator(
        `There is no 'raw' folder in '${getWorkingDirectory()}', so there is no raw config to push.`,
        'fail'
      );
      return false;
    }
    const rawPathOf = (filePath: string) =>
      filePath
        .slice(rawDir.length)
        .replace(/\.json$/, '')
        .replace(/\\/g, '/');
    const files = filesBelow(rawDir, (name) => name.endsWith('.json'));
    // a path that is the path of a file names that object, which is not forgiven; a part of a path selects files, as a filter does
    const named = files.some((file) => rawPathOf(file.path) === path);
    const run = new OperationRun({
      unit: 'raw config',
      allowFailures: allowFailures && !named,
    });
    // a link to a folder that cannot be followed holds the path that was asked for when the path goes below it
    const isSelected = (filePath: string) =>
      !path ||
      rawPathOf(filePath).startsWith(path) ||
      (!filePath.endsWith('.json') &&
        path.startsWith(`${rawPathOf(filePath)}/`));
    const readForPush = (filePath: string) => {
      // a link that cannot be followed is named as that: the read would say that there is no such file
      isThere(filePath);
      const data = readJsonFile(filePath) as IdObjectSkeletonInterface;
      clearForPush(data);
      return data;
    };

    // before the first write, so that a refusal leaves the tenant as it was: the files that replace the managed
    // configuration are read once, and what was asked about is what is sent
    const readBefore = new Map<
      string,
      { data?: IdObjectSkeletonInterface; error?: unknown }
    >();
    for (const { path: filePath, refusal } of files) {
      const rawPath = rawPathOf(filePath);
      if (refusal || !isSelected(filePath) || !replacesManagedConfig(rawPath)) {
        continue;
      }
      let data: IdObjectSkeletonInterface;
      try {
        data = readForPush(filePath);
      } catch (error) {
        // it is one failed file of the run, told below, and nothing is sent for it
        readBefore.set(filePath, { error });
        continue;
      }
      readBefore.set(filePath, { data });
      if (
        !(await mayReplaceManagedConfig(
          data,
          `file ${printable(`raw${rawPath}.json`)}`,
          'in the file',
          guard
        ))
      ) {
        return false;
      }
    }

    startIndicator();
    let matched = false;
    for (const { path: filePath, refusal } of files) {
      if (!isSelected(filePath)) continue;
      const rawPath = rawPathOf(filePath);
      matched = true;

      try {
        if (refusal) throw new Error(refusal);
        const before = readBefore.get(filePath);
        if (before?.error) throw before.error;
        const data = before?.data ?? readForPush(filePath);

        if (dryRun) {
          printMessage(
            `Would push raw config '${printable(rawPath)}'.`,
            'info'
          );
        } else {
          await importRawConfig({ path: rawPath }, data);
        }
        run.recordSuccess();
      } catch (error) {
        printError(error, `Raw import of '${rawPath}' failed`);
        run.recordFailure(rawPath, causeOf(error));
      }
    }
    const noMatch = !!path && !matched;
    if (noMatch) {
      printMessage(
        `No raw config in '${rawDir}' matches the path '${path}'. The path is that of the config in the tenant, for example /openidm/config/cluster.`,
        'error'
      );
    }
    const failed = run.hasFailures || noMatch;
    if (dryRun) {
      nothingWasSent();
    } else {
      stopIndicator(
        failed
          ? 'Raw config import finished with errors.'
          : 'Raw config import completed.',
        failed ? 'fail' : 'success'
      );
    }
    // a path that matches nothing is not an operation that failed among others:
    // it fails the command whatever --allow-failures says
    return run.finish() && !noMatch;
  } catch (error) {
    stopIndicator('Raw config import failed.', 'fail');
    printError(error, 'Raw import failed');
    return false;
  }
}
