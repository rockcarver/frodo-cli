/**
 * What `frodo feature` adds for the terminal to the two sources of features
 * that the library lists and routes (`frodo.cloud.feature`): the list of one
 * source, the note for a source that a login cannot read, and what is said of
 * a cloud feature by a command that checks IDM features only.
 *
 * The library is reached when a function runs, not when the module loads, so
 * that a test may give a command only the part of the facade it uses.
 */
import { frodo } from '@rockcarver/frodo-lib';
import { causeOf } from '../utils/advice/ErrorCause';
import {
  readRowsOfSource,
  type FeatureList,
  type FeatureSource,
} from '../utils/domain/FeatureRows';

/** What came of reading one source. */
export type FeatureSourceOutcome = FeatureList['outcomes'][number];

/** The scope that reads each source, and the words that name the source in a sentence. */
const SOURCE_WORDS: Record<
  FeatureSource,
  { features: string; scope: string; hint: string }
> = {
  idm: { features: 'IDM features', scope: 'fr:idm:*', hint: '' },
  cloud: {
    features: 'Cloud features',
    scope: 'fr:idc:feature:read',
    hint: ' A service account can carry it (fr:idc:feature:* also installs and uninstalls).',
  },
};

/**
 * Whether an error is, or wraps, the refusal of the library to send a request
 * that the token has no scope for. The code says it: the class of that error
 * has a name of its own.
 * @param {unknown} error what was thrown
 * @returns {boolean} true for a missing scope
 */
function lacksScope(error: unknown): boolean {
  const pending: unknown[] = [error];
  for (let looked = 0; pending.length > 0 && looked < 32; looked++) {
    const link = pending.shift() as {
      code?: unknown;
      originalErrors?: unknown;
    } | null;
    if (link?.code === 'INSUFFICIENT_SCOPE') return true;
    if (Array.isArray(link?.originalErrors)) {
      pending.push(...(link.originalErrors as unknown[]));
    }
  }
  return false;
}

/**
 * The features of both sources, or of one. With a source only that source is
 * read: no request, and no attempt to log in with another credential, for a
 * scope nobody asked for. A source that the login cannot read is an outcome
 * `not-applicable`, as the library reports it for the combined list; any other
 * failure of a single source is thrown.
 * @param {FeatureSource} source `idm` or `cloud`; both when not given
 * @returns {Promise<FeatureList>} the rows and the outcome of each source that was read
 */
export async function readFeatureList(
  source?: FeatureSource
): Promise<FeatureList> {
  if (!source) return frodo.cloud.feature.readFeatures();
  try {
    const rows = await readRowsOfSource(source);
    return { rows, outcomes: [{ source, outcome: 'ok' }] };
  } catch (error) {
    if (!lacksScope(error)) throw error;
    return {
      rows: [],
      outcomes: [
        {
          source,
          outcome: 'not-applicable',
          reason: causeOf(error),
          error: error as FeatureSourceOutcome['error'],
        },
      ],
    };
  }
}

/**
 * The one line that says why the features of a source are not in a list: the
 * login does not carry the scope that reads them.
 * @param {FeatureSource} source the source that was not read
 * @returns {string} the line
 */
export function notApplicableNote(source: FeatureSource): string {
  const { features, scope, hint } = SOURCE_WORDS[source];
  return `${features} are not listed: this login does not carry the scope ${scope}.${hint}`;
}

/** What is known about an id among the features of the environment. */
export type CloudLookup = 'listed' | 'not-listed' | 'unreadable';

/**
 * Whether an id that IDM does not know is a feature of the environment.
 * `unreadable` means that this login cannot read the list of the environment,
 * so nothing is known.
 * @param {string} featureId the id
 * @returns {Promise<CloudLookup>} what is known
 */
export async function lookUpCloudFeature(
  featureId: string
): Promise<CloudLookup> {
  try {
    await frodo.cloud.feature.readFeature(featureId, 'cloud');
    return 'listed';
  } catch (error) {
    return lacksScope(error) ? 'unreadable' : 'not-listed';
  }
}

/**
 * Whether a diagnosis of the library is the one of an id that IDM does not
 * know: nothing is judged, nothing is installed and no version is offered.
 * @param {object} diagnosis the diagnosis
 * @returns {boolean} true if IDM does not know the id
 */
export function isUnknownToIdm(diagnosis: {
  supported?: boolean;
  installedVersion?: string | null;
  availableVersions?: string[];
}): boolean {
  return (
    !diagnosis.supported &&
    !diagnosis.installedVersion &&
    !diagnosis.availableVersions?.length
  );
}

/**
 * What `validate` says for a feature of the environment: it checks IDM
 * features only.
 * @param {string} featureId the id
 * @returns {string} the line
 */
export function cloudValidateMessage(featureId: string): string {
  return `Feature "${featureId}" is a cloud feature: "frodo feature validate" checks IDM features only. Run "frodo feature describe -i ${featureId}" to see its status.`;
}
