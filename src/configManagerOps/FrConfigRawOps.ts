import fs from 'fs';
import { readFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  frodo,
  FrodoError,
  type IdObjectSkeletonInterface,
} from '@rockcarver/frodo-lib';
import {
  realmsToTellApart,
  refusesRootRealmOfCloud,
  refusesUnknownRealm,
} from '../ops/configManager/RealmRefusal';
import type { ReplacementGuard } from '../ops/ReplacementGuard';
import { causeOf } from '../utils/advice/ErrorCause';
import { saveJsonToFile } from '../utils/configtree/ExportFiles';
import { clearOperationalAttributes } from '../utils/configtree/FrConfig';
import {
  isPushApiVersion,
  type PushApiVersion,
} from '../utils/configtree/PushApiVersion';
import {
  isPathOfOtherRealm,
  limitedRealm,
} from '../utils/configtree/RealmLimit';
import { filesBelow, isThere } from '../utils/configtree/TreeLinks';
import { pulledFilePath, PulledPaths } from '../utils/ConfigTreePath';
import {
  replacedConfigOfPath,
  type ReplacedConfig,
} from '../utils/operation/ReplacedConfig';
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
 * @param {string} realm the one realm to export: an item of the list whose path is of another realm of AM is left out, and a path of another realm is refused; every item when omitted
 * @returns {boolean} True if each file was successfully exported. An item that cannot be exported does not stop the others; the result is false if any failed, unless failures are allowed. A list that does not exist, cannot be parsed or is not a list is a failure.
 */
export async function configManagerExportRaw(
  file: string | undefined,
  allowFailures: boolean = false,
  path?: string,
  stdout: boolean = false,
  pushApiVersion?: PushApiVersion,
  realm?: string
): Promise<boolean> {
  try {
    const onlyRealm = limitedRealm(realm);
    if (
      path !== undefined &&
      isPathOfOtherRealm(
        path,
        onlyRealm,
        await realmsToTellApart(onlyRealm, [path])
      )
    ) {
      printMessage(
        `The path '${path}' is not of realm '${onlyRealm}', which was given.`,
        'error'
      );
      return false;
    }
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

    const items = itemsToPull(list, path, pushApiVersion);
    // an item of another realm than the one that was given is not pulled
    const paths = items.map((item) => item?.path ?? '');
    const tenantRealms = await realmsToTellApart(onlyRealm, paths);
    // a typed mistake would leave every path of a realm alone and succeed
    if (await refusesUnknownRealm(onlyRealm, paths, tenantRealms)) return false;
    const ofTheRun = items.filter(
      (item) => !isPathOfOtherRealm(item?.path ?? '', onlyRealm, tenantRealms)
    );
    if (ofTheRun.length < items.length) {
      printMessage(
        `Only realm '${onlyRealm}' was asked for: ${items.length - ofTheRun.length} of the ${items.length} raw configurations of the list are of other realms and are not pulled.`,
        'info'
      );
    }

    // Create export json file for every item to export; the one item of --path is not forgiven
    const run = new OperationRun({
      unit: 'raw config',
      allowFailures: allowFailures && path === undefined,
    });
    const pulledPaths = new PulledPaths();
    const printed: IdObjectSkeletonInterface[] = [];
    for (const config of ofTheRun) {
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

/** A configuration of a raw push that is written as a whole and holds a list of named objects. */
type RawReplacement = {
  config: ReplacedConfig;
  data: IdObjectSkeletonInterface;
  /** Where the data comes from, as the question names it. */
  source: string;
  /** Where an added entry is, in the plan. */
  inSource: string;
};

/**
 * Asks before a raw push replaces the configuration `managed` or `sync`, which deletes the managed object types or the
 * connector mappings of the tenant that the data lacks
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * a command that can delete more than the one object it names asks first): with `-y` nothing is asked or read, a dry run
 * shows the plan, a terminal is asked, and without one the push is refused.
 * @param {RawReplacement[]} replacements the configurations that the push writes as a whole
 * @param {ReplacementGuard} guard what the command line said
 * @returns {Promise<boolean>} true if the push may go on, false when nothing is to be sent (the reason is printed)
 */
async function mayReplace(
  replacements: RawReplacement[],
  guard: ReplacementGuard
): Promise<boolean> {
  if (replacements.length === 0 || (guard.yes && !guard.dryRun)) return true;
  // loaded when it is needed: only a push of these two configurations asks
  const { guardOfConfigWrites } = await import('../ops/IdmReplacementGuard');
  return (await guardOfConfigWrites(replacements, guard)) !== 'refused';
}

/**
 * Import all raw configuration exported in fr-config-manager format
 * A push of the configuration `openidm/config/managed` replaces every managed object type, and one of `openidm/config/sync`
 * every connector mapping: the command asks before it deletes one, before anything of the run is written (see
 * {@link mayReplace}).
 * @param {string} path optional flag to import only the specific configuration
 * @param {boolean} stdin True to read config from stdin
 * @param {boolean} allowFailures True to succeed although some files could not be imported (the failures are still summarised)
 * @param {ReplacementGuard} guard `yes` to replace those configurations without asking; `dryRun` to send nothing and say what would be pushed
 * @param {string} realm the one realm to import: a file whose path is of another realm of AM is left alone, and a path of another realm is refused; every file when omitted
 * @returns {Promise<boolean>} true if each file was successfully imported. A file that cannot be imported does not stop the others; the result is false if any failed, unless failures are allowed. A path that matches no file, and a config folder without a raw folder, fail the command whatever the option says. Standard input is one configuration: if it fails, the result is false whatever the option.
 */
export async function configManagerImportRaw(
  path?: string,
  stdin = false,
  allowFailures: boolean = false,
  guard: ReplacementGuard = {},
  realm?: string
): Promise<boolean> {
  const onlyRealm = limitedRealm(realm);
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
      const tenantRealms = await realmsToTellApart(onlyRealm, [path ?? '']);
      if (isPathOfOtherRealm(path ?? '', onlyRealm, tenantRealms)) {
        stopIndicator(
          `The path '${path}' is not of realm '${onlyRealm}', which was given.`,
          'fail'
        );
        return false;
      }
      const data = readRawConfigFromStdin();
      clearForPush(data);
      const config = replacedConfigOfPath(path);
      const replacements = config
        ? [
            {
              config,
              data,
              source: 'configuration on standard input',
              inSource: 'on standard input',
            },
          ]
        : [];
      if (!(await mayReplace(replacements, guard))) return false;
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
    const tenantRealms = await realmsToTellApart(
      onlyRealm,
      files.map((file) => rawPathOf(file.path))
    );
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
    const isOfOtherRealm = (filePath: string) =>
      isPathOfOtherRealm(rawPathOf(filePath), onlyRealm, tenantRealms);
    const readForPush = (filePath: string) => {
      // a link that cannot be followed is named as that: the read would say that there is no such file
      isThere(filePath);
      const data = readJsonFile(filePath) as IdObjectSkeletonInterface;
      clearForPush(data);
      return data;
    };

    // a typed mistake would leave every file of a realm alone and succeed
    const selectedPaths = files
      .filter((file) => isSelected(file.path))
      .map((file) => rawPathOf(file.path));
    if (await refusesUnknownRealm(onlyRealm, selectedPaths, tenantRealms)) {
      return false;
    }
    // the paths of the root realm and of no realm are pushed for it; with neither, a run for the root realm of a Cloud
    // tenant would push nothing and succeed
    if (
      !path &&
      selectedPaths.length > 0 &&
      selectedPaths.every((selected) =>
        isPathOfOtherRealm(selected, onlyRealm, tenantRealms)
      ) &&
      refusesRootRealmOfCloud(onlyRealm, 'raw config in this folder')
    ) {
      return false;
    }

    // before the first write, so that a refusal leaves the tenant as it was: the files that replace one of the two
    // configurations are read once, and what was asked about is what is sent
    const readBefore = new Map<
      string,
      { data?: IdObjectSkeletonInterface; error?: unknown }
    >();
    const replacements: RawReplacement[] = [];
    for (const { path: filePath, refusal } of files) {
      const rawPath = rawPathOf(filePath);
      const config = replacedConfigOfPath(rawPath);
      // a file of another realm is not pushed, so nothing is asked about it
      if (
        refusal ||
        !config ||
        !isSelected(filePath) ||
        isOfOtherRealm(filePath)
      ) {
        continue;
      }
      try {
        const data = readForPush(filePath);
        readBefore.set(filePath, { data });
        replacements.push({
          config,
          data,
          source: `file ${printable(`raw${rawPath}.json`)}`,
          inSource: 'in the file',
        });
      } catch (error) {
        // it is one failed file of the run, told below, and nothing is sent for it
        readBefore.set(filePath, { error });
      }
    }
    if (!(await mayReplace(replacements, guard))) return false;

    startIndicator();
    let matched = false;
    // the files that the path selects, of other realms than the one that was given
    let ofOtherRealms = 0;
    for (const { path: filePath, refusal } of files) {
      if (!isSelected(filePath)) continue;
      const rawPath = rawPathOf(filePath);
      if (isOfOtherRealm(filePath)) {
        ofOtherRealms += 1;
        continue;
      }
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
        ofOtherRealms > 0
          ? `The raw config that matches the path '${path}' is not of realm '${onlyRealm}', which was given.`
          : `No raw config in '${rawDir}' matches the path '${path}'. The path is that of the config in the tenant, for example /openidm/config/cluster.`,
        'error'
      );
    } else if (ofOtherRealms > 0) {
      printMessage(
        `Only realm '${onlyRealm}' was asked for: ${ofOtherRealms} raw config files of other realms are left alone.`,
        'info'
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
