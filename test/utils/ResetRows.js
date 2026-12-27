/**
 * Synthetic rows and baselines for the tests of the reset phase of `frodo config delete --all --reset`. A row is
 * made up here: no default value is taken from a recording, from a tenant or from memory, and the baseline that the
 * command ships holds none (it is empty until a harvest adds one).
 */

/** The settings types that have a row on Identity Cloud, by scope, in the order of the table. */
export const GLOBAL_ROW_TYPES = [
  'access-config',
  'audit',
  'cookie-domains',
  'csp',
  'email-provider',
  'idm-authentication',
  'kba',
  'ui-config',
];
export const REALM_ROW_TYPES = ['authn', 'org-privileges', 'password-policy'];
export const ROW_TYPES = [...GLOBAL_ROW_TYPES, ...REALM_ROW_TYPES];

/** The scope of a type, as a row says it. */
export const scopeOfType = (type) =>
  REALM_ROW_TYPES.includes(type) ? 'realm' : 'global';

/**
 * One made-up row: the default holds one made-up key, and no path is kept.
 * @param {string} type the settings type
 * @param {string} [realm] the realm, for a row of one realm (a realm type without it is a shared row)
 */
export function rowOf(type, realm) {
  return {
    type,
    scope: scopeOfType(type),
    ...(realm === undefined ? {} : { realm }),
    default: { synthetic: type },
    keep: [],
  };
}

/**
 * A made-up baseline.
 * @param {object} [options] what differs
 * @param {object[]} [options.settings] the rows (default: one shared row for each of the 11 types that have one)
 * @param {string} [options.harvestedOn] the day of the harvest
 */
export function baselineOf({
  settings = ROW_TYPES.map((type) => rowOf(type)),
  harvestedOn = '2026-11-20',
} = {}) {
  return { manifest: { harvestedOn }, lists: {}, settings };
}
