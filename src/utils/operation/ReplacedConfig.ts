/**
 * The configuration objects of Identity Management that hold a list of things with identities of their own, and whose write as
 * a whole therefore deletes what the data lacks: `managed` holds the managed object types, `sync` the connector mappings,
 * `ui/themerealm` the themes of every realm, `selfservice.terms` the versions of the terms and conditions, `selfservice.kba`
 * the security questions, `provisioner.openicf.connectorinfoprovider` the remote connector servers, clients and their groups,
 * `privilegeAssignments` the privilege assignments of organizations, and `<realm>OrgPrivileges` (`privileges` for the root
 * realm) the organization privileges of one realm. A name of a configuration is read as a server reads it: without a query,
 * with its escapes decoded, its `.` and `..` segments resolved and its path parameters left out.
 */

/** The configurations that have one id each, by the id that they are written under. */
export const REPLACED_CONFIG_IDS = {
  managed: 'managed',
  sync: 'sync',
  themes: 'ui/themerealm',
  terms: 'selfservice.terms',
  kba: 'selfservice.kba',
  connectorServers: 'provisioner.openicf.connectorinfoprovider',
} as const;

/** The ids of the configurations of the organization privileges, which are their own names. */
export type PrivilegesConfigId =
  'privilegeAssignments' | 'privileges' | `${string}OrgPrivileges`;

/** A configuration that holds such a list. */
export type ReplacedConfig =
  keyof typeof REPLACED_CONFIG_IDS | PrivilegesConfigId;

/**
 * Whether an id is the id of a configuration of the organization privileges.
 * @param {string} id the id
 * @returns {boolean} true if it is
 */
export function isPrivilegesConfigId(id: string): id is PrivilegesConfigId {
  return (
    id === 'privilegeAssignments' ||
    id === 'privileges' ||
    (/^[^/]+OrgPrivileges$/.test(id) && id.length > 'OrgPrivileges'.length)
  );
}

/**
 * The id that a configuration is read and written under.
 * @param {ReplacedConfig} config the configuration
 * @returns {string} the id
 */
export function configIdOf(config: ReplacedConfig): string {
  return isPrivilegesConfigId(config) ? config : REPLACED_CONFIG_IDS[config];
}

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
 * Which of these configurations the id of an IDM configuration object names.
 * @param {string} id the id, as an import writes it (`managed`)
 * @returns {ReplacedConfig | undefined} the configuration, or undefined for any other
 */
export function replacedConfigOf(id: string): ReplacedConfig | undefined {
  const name = asRead(id);
  if (isPrivilegesConfigId(name)) return name;
  return (
    Object.keys(REPLACED_CONFIG_IDS) as (keyof typeof REPLACED_CONFIG_IDS)[]
  ).find((config) => REPLACED_CONFIG_IDS[config] === name);
}

/**
 * Which of these configurations the path of a raw request writes.
 * @param {string | undefined} path the path in the tenant, as a raw push takes it (`/openidm/config/managed`)
 * @returns {ReplacedConfig | undefined} the configuration, or undefined for any other
 */
export function replacedConfigOfPath(
  path: string | undefined
): ReplacedConfig | undefined {
  const match = /^openidm\/config\/(.*)$/.exec(asRead(path ?? ''));
  return match ? replacedConfigOf(match[1]) : undefined;
}
