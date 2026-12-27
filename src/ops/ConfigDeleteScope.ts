/**
 * What `frodo config delete` visits: which categories of configuration (static,
 * dynamic), which phases (the realms, the global configuration) and which
 * realms. The functions are pure: no library call, no output, no state, so that
 * a test pins every combination of the words.
 */

/** The scope words of the command line, as the parser delivers them. */
export type DeleteScopeOptions = {
  static?: boolean;
  dynamic?: boolean;
  realmOnly?: boolean;
  globalOnly?: boolean;
};

/** What a run covers. */
export type DeleteScope = {
  /** Static configuration is deleted: what an environment promotion carries. */
  includeStatic: boolean;
  /** Dynamic configuration is deleted: everything a promotion does not carry. */
  includeDynamic: boolean;
  /** The realm phase runs: the steps that belong to a realm. */
  includeRealms: boolean;
  /** The global phase runs: the steps that belong to the tenant. */
  includeGlobal: boolean;
  /** Only the realm that is named (or the active one) is visited, not every realm. */
  singleRealm: boolean;
};

/**
 * The scope of a run. The words are the ones of `config export` and have the
 * same formula: with neither `--static` nor `--dynamic` both are included, and
 * naming one leaves the other out unless it is named too. `--realm-only` limits
 * the run to one realm and leaves the global phase out, `--global-only` leaves
 * the realms out, and both together are the global phase plus the one realm.
 * @param {DeleteScopeOptions} options the scope words of the command line
 * @returns {DeleteScope} what the run covers
 */
export function scopeOf(options: DeleteScopeOptions): DeleteScope {
  const realmOnly = options.realmOnly === true;
  const globalOnly = options.globalOnly === true;
  return {
    includeStatic: options.static === true || options.dynamic !== true,
    includeDynamic: options.dynamic === true || options.static !== true,
    includeRealms: !globalOnly || realmOnly,
    includeGlobal: !realmOnly || globalOnly,
    singleRealm: realmOnly,
  };
}

/** The realm names that mean the root realm: `/`, `//`, every run of slashes. */
export function isRootRealm(realm: string): boolean {
  return /^\/+$/.test(realm);
}

/** The realms of a run and the reasons for the ones that were left out. */
export type RealmSelection = {
  realms: string[];
  /** One line per realm that was left out on purpose. */
  skipped: string[];
  /** The reason the run cannot go on, when a named realm cannot be used. */
  refusal?: string;
};

/**
 * The realms a run visits. By default every realm of the tenant except the
 * root realm. With `--realm-only` exactly one realm: the one that is named, or
 * else the realm the login ended in; the root realm is touched only when it is
 * named, and never on a Cloud tenant, where it is skipped as every delete
 * command skips it.
 * @param {object} what the facts
 * @param {string[]} what.available the realms of the tenant
 * @param {boolean} what.cloud true for a Cloud tenant
 * @param {boolean} what.singleRealm true with `--realm-only`
 * @param {string} what.named the realm that was named on the command line, if one was
 * @param {string} what.active the realm the login ended in
 * @param {'delete' | 'reset'} [what.verb] what the run does, as a refusal words it. Default: `delete`
 * @returns {RealmSelection} the realms and what was left out
 */
export function realmsToVisit({
  available,
  cloud,
  singleRealm,
  named,
  active,
  verb = 'delete',
}: {
  available: string[];
  cloud: boolean;
  singleRealm: boolean;
  named?: string;
  active?: string;
  verb?: 'delete' | 'reset';
}): RealmSelection {
  if (!singleRealm) {
    const realms = available.filter((realm) => !isRootRealm(realm));
    const skipped = available.some(isRootRealm)
      ? ['the root realm (/) is never visited unless it is named']
      : [];
    return { realms, skipped };
  }
  const realm = named ?? active;
  if (!realm) {
    return {
      realms: [],
      skipped: [],
      refusal: `No realm to ${verb} in: name the realm after the host, as --realm-only needs one.`,
    };
  }
  if (isRootRealm(realm)) {
    if (cloud) {
      return {
        realms: [],
        skipped: ['the root realm (/) is skipped on a Cloud tenant'],
      };
    }
    // the root realm is the active realm of a classic and a ForgeOps login: it is
    // never visited by accident, only when it is named
    if (named === undefined) {
      return {
        realms: [],
        skipped: [],
        refusal:
          'The realm of this login is the root realm (/), which is deleted from only when it is named: name the realm after the host.',
      };
    }
    return { realms: ['/'], skipped: [] };
  }
  if (!available.includes(realm)) {
    return {
      realms: [],
      skipped: [],
      refusal: `Realm '${realm}' was not found. The realms of the tenant: ${available.join(', ') || '(none)'}.`,
    };
  }
  return { realms: [realm], skipped: [] };
}
