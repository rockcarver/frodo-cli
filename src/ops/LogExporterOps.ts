import { frodo, type TelemetryExporterCategory } from '@rockcarver/frodo-lib';
import type { KeepRule } from '../utils/operation/KeptItems';
import { printError, printMessage } from '../utils/terminal/Console';
import { configManagerDeleteTelemetry } from './configManager/FrConfigTelemetryOps';

/**
 * The categories of the tenant that hold an exporter with this id.
 * @param {string} exporterId the id of the exporter
 * @returns {Promise<string[]>} the categories (`otlp`, `splunk`) that have such an exporter
 */
async function categoriesHolding(exporterId: string): Promise<string[]> {
  const telemetry = (await frodo.cloud.telemetry.readTelemetry()) as Record<
    string,
    unknown
  >;
  return Object.entries(telemetry ?? {})
    .filter(
      ([, exporters]) =>
        Array.isArray(exporters) &&
        exporters.some(
          (exporter) => (exporter as { id?: unknown } | null)?.id === exporterId
        )
    )
    .map(([category]) => category);
}

/**
 * Delete the log exporters (the telemetry exporters, OTLP and Splunk) of a
 * Cloud tenant: the ones of a category, one exporter by its id, or all of them.
 * One function does the plan, the dry run and the delete (the dry run is the
 * same code with nothing sent), so what a preview shows is what a delete does.
 * An exporter without an id is never handed to the library, which would take
 * the missing id for every exporter of the category. An id without a category
 * is looked up: it is deleted in the one category that has it, and refused when
 * both categories have it, because that would delete two exporters. The lookup
 * reads the exporters and says so if that fails.
 * @param {TelemetryExporterCategory} category optional category (`otlp` or `splunk`). If omitted, the exporters of every category are selected.
 * @param {string} exporterId optional exact id of one exporter. If omitted, every exporter of the category is selected.
 * @param {boolean} dryRun true to show which exporters would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some exporters could not be deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the exporter is not found or exists in both categories, the exporters cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteLogExporters(
  category?: TelemetryExporterCategory,
  exporterId?: string,
  dryRun = false,
  allowFailures = false,
  keep?: KeepRule
): Promise<boolean> {
  if (category === undefined && exporterId !== undefined) {
    let holding: string[];
    try {
      holding = await categoriesHolding(exporterId);
    } catch (error) {
      printError(error, 'Error reading the telemetry exporters');
      return false;
    }
    if (holding.length > 1) {
      printMessage(
        `The telemetry exporter '${exporterId}' exists in the categories ${holding.join(' and ')}: name the one to delete with -c.`,
        'error'
      );
      return false;
    }
    // the one category that has it; none leaves the delete to say that it is not found
    category = holding[0] as TelemetryExporterCategory | undefined;
  }
  return configManagerDeleteTelemetry(
    category,
    exporterId,
    dryRun,
    allowFailures,
    ...((keep ? [keep] : []) as [KeepRule?])
  );
}
