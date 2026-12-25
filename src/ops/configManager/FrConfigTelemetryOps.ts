import fs from 'fs';
import {
  frodo,
  type LogExporterSkeleton,
  type PushOutcome,
  type TelemetryExporterCategory,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { refuseListedId } from '../../utils/ListedId';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../../utils/terminal/Console';
import { pullToFolder, pushIntoFolder } from '../FileSetRuns';

const { getFilePath } = frodo.utils;
const { readTelemetry, deleteTelemetry } = frodo.cloud.telemetry;

/**
 * The words with which the library says that no exporter has the id that was selected, in the finding of a pull and in the
 * error of the outcome of a push. The command says it in its own words and fails for it whatever `--allow-failures` says.
 */
const NOT_ON_THE_TENANT = 'no exporter has this id';
const NOT_IN_THE_FILES =
  'No file of the folder telemetry holds the exporter that was selected.';

/** Names the exporter of a file of a pull as the findings of the library name it, `<category>/<name>`, for the summary. */
const EXPORTERS_OF_PATHS = {
  objectsOf: () => (path: string) =>
    /^telemetry\/([^/]+\/[^/]+)\.json$/.exec(path)?.[1],
};

/**
 * Exports telemetry configuration in config manager format: the library's pull of the log exporters
 * (`pullTelemetryConfig`), one file for each exporter, `telemetry/<category>/<name>.json`, written through `pullToFolder`.
 * The pull owns the folder of each category whose exporters were all written; nothing is removed from it.
 * @param {TelemetryExporterCategory} category optional parameter to export telemetry by category.
 * @param {string} name optional id of the one exporter to export.
 * @param {boolean} allowFailures true to succeed although some exporters could not be exported (the failures are still summarised)
 * @returns { Promise<boolean> } returns false if a named exporter does not exist, the telemetry cannot be read, or an exporter cannot be exported (unless failures are allowed). No exporters when none was named is a success.
 */
export async function configManagerExportTelemetry(
  category?: TelemetryExporterCategory,
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  let notFound = false;
  const succeeded = await pullToFolder(
    async () => {
      const pulled = await frodo.cloud.telemetry.pullTelemetryConfig(
        category || undefined,
        name ? { id: name } : undefined
      );
      const wanted = category ? `${category}/${name}` : name;
      const findings = pulled.findings.filter(
        ({ id, message }) =>
          !(name && id === wanted && message === NOT_ON_THE_TENANT)
      );
      notFound = findings.length !== pulled.findings.length;
      if (!name && pulled.fileSet.files.length + findings.length === 0) {
        printMessage('No telemetry exporters found to export.');
      }
      return { fileSet: pulled.fileSet, findings };
    },
    'telemetry exporters',
    {
      unit: 'telemetry exporter',
      allowFailures: allowFailures && !name,
      objectFolder: EXPORTERS_OF_PATHS,
    }
  );
  if (notFound) {
    printMessage(`Telemetry exporter '${name}' not found.`, 'error');
    return false;
  }
  return succeeded;
}

/**
 * Imports telemetry configuration in config manager format: the library's push of the log exporters
 * (`pushTelemetryConfig`) from the folders `telemetry/<category>`, run through `pushIntoFolder`. Every exporter is tried,
 * and the id of an exporter is the one that its file holds, never the name of the file.
 * @param {TelemetryExporterCategory} category optional parameter to import telemetry by category.
 * @param {string} name optional id of the one exporter to import.
 * @param {boolean} allowFailures true to succeed although some exporters could not be imported (the failures are still summarised)
 * @returns { Promise<boolean> } returns false if the telemetry folder or a named exporter does not exist, or an exporter cannot be read or imported (unless failures are allowed). No exporters when none was named is a success.
 */
export async function configManagerImportTelemetry(
  category?: TelemetryExporterCategory,
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Importing telemetry exporters...'
  );
  try {
    // the library takes a folder that is not there for nothing to push
    const telemetryDir = getFilePath('telemetry');
    if (!fs.existsSync(telemetryDir)) {
      stopProgressIndicator(
        indicatorId,
        `Telemetry folder not found: ${telemetryDir}`,
        'fail'
      );
      return false;
    }

    const run = new OperationRun({
      unit: 'telemetry exporter',
      allowFailures: allowFailures && !name,
    });
    let outcomes: PushOutcome[] = [];
    let notFound = false;
    const pushed = await pushIntoFolder(
      async (reader) => {
        const all = await frodo.cloud.telemetry.pushTelemetryConfig(
          reader,
          category || undefined,
          name ? { id: name } : undefined
        );
        const wanted = category ? `${category}/${name}` : name;
        notFound =
          Boolean(name) &&
          all.some(
            ({ id, error }) =>
              id === wanted && error?.message === NOT_IN_THE_FILES
          );
        outcomes = notFound ? [] : all;
        return outcomes;
      },
      'telemetry exporters',
      run
    );
    if (pushed === undefined) {
      stopProgressIndicator(indicatorId, `Failed to import Telemetry.`, 'fail');
      return false;
    }
    if (notFound) {
      stopProgressIndicator(
        indicatorId,
        `No matching telemetry exporter found for ${name}`,
        'fail'
      );
      return false;
    }
    const imported = outcomes.filter(
      ({ error, skipped }) => !error && skipped === undefined
    ).length;
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? 'Telemetry import completed with failures.'
        : outcomes.length === 0
          ? 'No telemetry exporters found to import'
          : `Successfully imported ${imported} telemetry exporter(s).`,
      run.hasFailures ? 'fail' : 'success'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(indicatorId, `Failed to import Telemetry.`, 'fail');
    printError(error, 'Error importing telemetry configuration');
    return false;
  }
}

/**
 * Deletes telemetry exporters: the ones of a category, one exporter by its id,
 * or all of them. The exporters are read once and deleted one by one, so that
 * an exporter that cannot be deleted is reported and does not hide the others.
 * An exporter without an id is never handed to the library, which takes a
 * missing id for "every exporter of the category".
 * @param {TelemetryExporterCategory} category optional exporter category (`otlp` or `splunk`). If omitted (undefined), the exporters of every category are targeted.
 * @param {string} name optional exact exporter id. If omitted (undefined), every exporter of the category is targeted; an empty name names no exporter: it is not found, and it never means "all".
 * @param {boolean} dryRun show which exporters would be deleted without deleting them
 * @param {boolean} allowFailures true to succeed although some exporters could not be deleted (the failures are still summarised)
 * @returns {Promise<boolean>} false if a named exporter does not exist, the exporters cannot be read, or an exporter cannot be deleted (unless failures are allowed for a deletion). Nothing to delete is a success when no exporter was named.
 */
export async function configManagerDeleteTelemetry(
  category?: TelemetryExporterCategory,
  name?: string,
  dryRun = false,
  allowFailures = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'telemetry exporter', allowFailures });
  let telemetry: Awaited<ReturnType<typeof readTelemetry>>;
  try {
    telemetry = await readTelemetry();
  } catch (error) {
    printError(error);
    return false;
  }
  const selected: { category: string; exporter: LogExporterSkeleton }[] = [];
  const seen = new Set<string>();
  for (const [exporterCategory, exporters] of Object.entries(telemetry ?? {})) {
    if (category !== undefined && exporterCategory !== category) continue;
    if (!Array.isArray(exporters)) continue;
    for (const exporter of exporters as LogExporterSkeleton[]) {
      if (name !== undefined && exporter?.id !== name) continue;
      // the library deletes every exporter of that id and category at once, so an id is deleted once
      const key = `${exporterCategory}/${exporter?.id}`;
      if (typeof exporter?.id === 'string' && seen.has(key)) continue;
      seen.add(key);
      selected.push({ category: exporterCategory, exporter });
    }
  }
  if (selected.length === 0) {
    if (name !== undefined) {
      printMessage(
        `Telemetry exporter '${name}' not found${category ? ` in category '${category}'` : ''}.`,
        'error'
      );
      return false;
    }
    printMessage(
      `No telemetry exporters found to delete${category ? ` in category '${category}'` : ''}.`,
      'warn'
    );
    return true;
  }
  for (const { category: exporterCategory, exporter } of selected) {
    const id = exporter?.id;
    if (typeof id !== 'string' || id.trim() === '') {
      // never call the library without an id: it would delete the whole category
      const label = `${exporterCategory}/(no id)`;
      printMessage(
        `Cannot delete a telemetry exporter without an id: ${label}`,
        'error'
      );
      run.recordFailure(label, 'the exporter has no id');
      continue;
    }
    const label = `${exporterCategory}/${printable(id)}`;
    if (
      refuseListedId({
        run,
        subject: 'Telemetry exporter',
        listedId: id,
        label,
      })
    ) {
      continue;
    }
    if (dryRun) {
      printMessage(`Dry run: Deleting telemetry exporter: ${label}`);
      continue;
    }
    try {
      const deleted = await deleteTelemetry(
        id,
        exporterCategory as TelemetryExporterCategory
      );
      if (Array.isArray(deleted) && deleted.length === 0) {
        // it was there when the exporters were read and is gone now: nothing was deleted by this run
        printMessage(
          `Telemetry exporter ${label} was already gone, nothing to delete.`,
          'warn'
        );
      } else {
        printMessage(`Deleted telemetry exporter: ${label}`);
      }
      run.recordSuccess();
    } catch (error) {
      // the library's error does not name the exporter
      printError(error, `Error deleting telemetry exporter ${label}`);
      run.recordFailure(label, causeOf(error));
    }
  }
  return run.finish();
}
