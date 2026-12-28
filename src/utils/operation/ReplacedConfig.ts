/**
 * The two configuration objects of Identity Management whose write as a whole deletes what the data lacks: `managed` holds the
 * managed object types, and `sync` the connector mappings. A name of a configuration is read as a server reads it: without a
 * query, with its escapes decoded, its `.` and `..` segments resolved and its path parameters left out.
 */

/** The configuration that holds a list of named objects. */
export type ReplacedConfig = 'managed' | 'sync';

/**
 * A path as a server reads it, without a leading or trailing slash.
 * @param {string} value the path
 * @returns {string} the segments that are left, joined by `/`
 */
function asRead(value: string): string {
  let name = value.split(/[?#]/)[0];
  try {
    name = decodeURIComponent(name);
  } catch {
    // a `%` that escapes nothing stays as it is
  }
  const segments: string[] = [];
  for (const segment of name.split('/').map((part) => part.split(';')[0])) {
    if (segment === '..') segments.pop();
    else if (segment !== '' && segment !== '.') segments.push(segment);
  }
  return segments.join('/');
}

/**
 * Which of the two configurations the id of an IDM configuration object names.
 * @param {string} id the id, as an import writes it (`managed`)
 * @returns {ReplacedConfig | undefined} the configuration, or undefined for any other
 */
export function replacedConfigOf(id: string): ReplacedConfig | undefined {
  const name = asRead(id);
  return name === 'managed' || name === 'sync' ? name : undefined;
}

/**
 * Which of the two configurations the path of a raw request writes.
 * @param {string | undefined} path the path in the tenant, as a raw push takes it (`/openidm/config/managed`)
 * @returns {ReplacedConfig | undefined} the configuration, or undefined for any other
 */
export function replacedConfigOfPath(
  path: string | undefined
): ReplacedConfig | undefined {
  const match = /^openidm\/config\/(.*)$/.exec(asRead(path ?? ''));
  return match ? replacedConfigOf(match[1]) : undefined;
}
