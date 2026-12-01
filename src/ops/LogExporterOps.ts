import { type TelemetryExporterCategory } from '@rockcarver/frodo-lib';
import { configManagerDeleteTelemetry } from '../configManagerOps/FrConfigTelemetryOps';

/**
 * Delete the log exporters (the telemetry exporters, OTLP and Splunk) of a
 * Cloud tenant: the ones of a category, one exporter by its id, or all of them.
 * One function does the plan, the dry run and the delete (the dry run is the
 * same code with nothing sent), so what a preview shows is what a delete does.
 * An exporter without an id is never handed to the library, which would take
 * the missing id for every exporter of the category.
 * @param {TelemetryExporterCategory} category optional category (`otlp` or `splunk`). If omitted, the exporters of every category are selected.
 * @param {string} exporterId optional exact id of one exporter. If omitted, every exporter of the category is selected.
 * @param {boolean} dryRun true to show which exporters would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some exporters could not be deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the exporter is not found, the exporters cannot be read, or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete
 */
export async function deleteLogExporters(
  category?: TelemetryExporterCategory,
  exporterId?: string,
  dryRun = false,
  allowFailures = false
): Promise<boolean> {
  return configManagerDeleteTelemetry(
    category,
    exporterId,
    dryRun,
    allowFailures
  );
}
