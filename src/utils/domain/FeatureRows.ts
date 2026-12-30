/**
 * The features of one source in the shape the library gives the features of
 * both (`frodo.cloud.feature.readFeatures`): one row per feature. It is for the
 * commands and the picker of `frodo feature` when one source is asked for, so
 * that nothing is read from the other one.
 *
 * The library is reached when a function runs, not when the module loads, so
 * that a test may give a command only the part of the facade it uses.
 */
import { frodo } from '@rockcarver/frodo-lib';

/** What `readFeatures` of the library answers: rows of both sources and what came of reading each. */
export type FeatureList = Awaited<
  ReturnType<typeof frodo.cloud.feature.readFeatures>
>;
/** One feature of one source. */
export type FeatureRow = FeatureList['rows'][number];
/** `idm`, the tenant-configuration features of IDM, or `cloud`, the features of the environment. */
export type FeatureSource = FeatureRow['source'];

/** The sources in the order the library lists them. */
export const FEATURE_SOURCES: readonly FeatureSource[] = ['idm', 'cloud'];

/** The words that the platform uses for a cloud feature that is installed and for one that is not. */
export const INSTALLED = 'installed';
export const UNINSTALLED = 'uninstalled';

/**
 * The features of one source. The IDM list has no status.
 * @param {FeatureSource} source `idm` or `cloud`
 * @returns {Promise<FeatureRow[]>} the rows, in the order of the answer
 */
export async function readRowsOfSource(
  source: FeatureSource
): Promise<FeatureRow[]> {
  if (source === 'idm') {
    const features = await frodo.cloud.idmFeature.readIdmFeatures();
    return features.map((feature) => ({
      id: feature._id,
      source,
      status: undefined,
      installedVersion: feature.installedVersion ?? undefined,
      availableVersions: feature.availableVersions ?? [],
    }));
  }
  const features = await frodo.cloud.env.readEnvFeatures();
  return features.map((feature) => ({
    id: feature._id,
    source,
    status: feature.status,
    installedVersion: feature.installedVersion,
    availableVersions: feature.availableVersions ?? [],
  }));
}

/**
 * The order of the features in a list and in the picker: by id.
 * @param {FeatureRow} a one row
 * @param {FeatureRow} b the other
 * @returns {number} negative when `a` comes first, 0 for one id
 */
export function byFeatureId(a: FeatureRow, b: FeatureRow): number {
  return a.id.localeCompare(b.id);
}

/**
 * The status of a feature as the commands print it. The platform gives a cloud
 * feature a status, which is printed as it is, and gives an IDM feature none:
 * its word is read from the installed version. It is for the terminal only. The
 * rows, and so `--json`, hold what the platform said (frodo-lib record 0029).
 * @param {FeatureRow} row the row
 * @returns {string} the word, or `-` for a cloud feature that came without one
 */
export function shownStatusOf(row: FeatureRow): string {
  if (row.status) return row.status;
  if (row.source !== 'idm') return '-';
  return row.installedVersion ? INSTALLED : UNINSTALLED;
}

/**
 * The state of a row in a word, when it is worth saying beside an id: that it
 * is uninstalled, or the word the platform uses while it changes.
 * @param {FeatureRow} row the row
 * @returns {string | undefined} the word, or undefined for an installed feature
 */
export function stateWordOf(row: FeatureRow): string | undefined {
  if (row.status && row.status !== INSTALLED && row.status !== UNINSTALLED) {
    return row.status;
  }
  return row.installedVersion || row.status === INSTALLED
    ? undefined
    : UNINSTALLED;
}
