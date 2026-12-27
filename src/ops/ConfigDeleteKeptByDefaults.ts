import { frodo } from '@rockcarver/frodo-lib';
import { causeOf, isNotFoundError } from '../utils/advice/ErrorCause';
import { isPlainName, shownName } from '../utils/PlainName';
import { resetTargetOf } from './ConfigDeleteResetCore';
import type { ResetItem } from './ConfigDeleteResetRun';
import {
  inRealm,
  isDisabledJourney,
  isKeptPath,
  stockNamesOf,
} from './ConfigDeleteResetStock';
import type { Spared } from './ConfigDeleteStepRuns';

/**
 * What `frodo config delete --all --reset` keeps because a default that the run writes names it: a reset that writes a
 * name must not be followed by a delete of what the name stands for. A journey is kept with what it needs to work, which
 * is what its export lists (its inner journeys, scripts, custom node types, email templates, themes, social identity
 * providers, SAML providers and circles of trust) and the library scripts that those scripts require. The OAuth2 client
 * that the UI configuration names is kept by its id in every realm of the run. It is read before the first write, so
 * that a plan says it, and a run that cannot read it deletes nothing. Keeping is no error.
 *
 * ESVs are not part of it: what a kept object uses is decided with everything else that is left in place.
 *
 * Where a preset keeps a value of the tenant in place of the default, what that value names is kept in the same way: it
 * is what the object names after the run.
 */

/** The export of a journey with what it needs, as the library gives it: only what is read here. */
type JourneyExport = {
  trees: Record<
    string,
    {
      scripts?: Record<
        string,
        { _id?: string; name?: string; script?: unknown }
      >;
      nodeTypes?: Record<
        string,
        { _id?: string; displayName?: string; script?: unknown }
      >;
      emailTemplates?: Record<string, unknown>;
      themes?: { _id?: string; name?: string }[];
      socialIdentityProviders?: Record<string, unknown>;
      saml2Entities?: Record<string, { entityId?: string }>;
      circlesOfTrust?: Record<string, unknown>;
    }
  >;
};

/** What one run keeps for its defaults. */
export type KeptByDefaults = {
  /**
   * Why an object of a step is kept, for the step of a realm (or of the tenant, without a realm): the `spare` of the
   * step, or nothing for a step that keeps none.
   */
  spareOf: (
    step: string,
    realm?: string
  ) =>
    | ((candidate: { id: string; name?: string }) => Spared | undefined)
    | undefined;
  /** The ids and names of what is kept for a step of a realm (or of the tenant): what stays on the tenant. */
  namesOf: (step: string, realm?: string) => string[];
  /** The lines that say at the head of a plan or a run what is kept, and for what. */
  lines: string[];
};

/** The name of the service that holds the social identity providers of a realm. */
const SOCIAL_SERVICE = 'SocialIdentityProviders';

/** For each settings type whose default names a stock object: the reason on a kept object, and the object's clause. */
const NAMED_BY: Readonly<Record<string, [reason: string, clause: string]>> =
  Object.freeze({
    authn: [
      'the authentication settings that --reset writes name it',
      'which the authentication settings name',
    ],
    'ui-config': [
      'the UI configuration that --reset writes names it',
      'which the UI configuration names',
    ],
  });

/** The reason on an object that a kept value names, and its clause. */
const NAMED_BY_KEPT_VALUE: [reason: string, clause: string] = [
  'a value that the preset keeps names it',
  'which a value that the preset keeps names',
];

/** The settings object of a type that names stock objects, as the tenant holds it; nothing for one it does not hold. */
async function heldSettings(
  type: string,
  realm: string | undefined
): Promise<Record<string, unknown>> {
  try {
    const held =
      type === 'authn'
        ? await inRealm(realm as string, () =>
            frodo.authn.settings.readAuthenticationSettings(false)
          )
        : await frodo.idm.config.readConfigEntity('ui/configuration');
    return (held ?? {}) as Record<string, unknown>;
  } catch (error) {
    if (isNotFoundError(error)) return {};
    throw error;
  }
}

/** The words for the objects of a step, one and many, in the line of what a journey needs. */
const NEEDED: readonly [string, string, string][] = [
  ['journeys', 'inner journey', 'inner journeys'],
  ['scripts', 'script', 'scripts'],
  ['nodes', 'custom node', 'custom nodes'],
  ['email-templates', 'email template', 'email templates'],
  ['themes', 'theme', 'themes'],
  ['services', 'service', 'services'],
  [
    'saml',
    'SAML provider or circle of trust',
    'SAML providers or circles of trust',
  ],
];

/** The steps whose objects belong to the tenant, so that what a realm needs of them is kept for the run. */
const TENANT_STEPS: ReadonlySet<string> = new Set(['nodes', 'email-templates']);

/** A call to `require` with a literal name, as scripts name their library scripts. */
const REQUIRE = /\brequire\s*\(\s*(['"`])((?:(?!\1)[^\\\n])+)\1\s*\)/g;

/** The names that a script requires. The text is what a script holds: lines, a text, or base64 as a tenant gives it. */
function requiredBy(script: unknown, encoded = false): string[] {
  const text = Array.isArray(script)
    ? script.join('\n')
    : typeof script === 'string'
      ? encoded
        ? Buffer.from(script, 'base64').toString('utf8')
        : script
      : '';
  return [...text.matchAll(REQUIRE)].map((match) => match[2]);
}

/** The key of the kept objects of a step in a realm, or of the tenant. */
const keyOf = (step: string, realm: string | undefined): string =>
  JSON.stringify([step, TENANT_STEPS.has(step) ? null : (realm ?? null)]);

/**
 * Reads what the defaults that a run writes name, with what that needs.
 * @param {ResetItem[]} items the reset items of the run: the ones that are written count
 * @param {readonly string[]} realms the realms of the run
 * @returns {Promise<KeptByDefaults | { refusal: string }>} what is kept, or why it cannot be told
 */
export async function readKeptByDefaults(
  items: ResetItem[],
  realms: readonly string[]
): Promise<KeptByDefaults | { refusal: string }> {
  /** The objects that are kept, by step and realm, each by the names that a delete may ask with, with the reason. */
  const kept = new Map<string, Map<string, string>>();
  const lines: string[] = [];
  const keep = (
    step: string,
    realm: string | undefined,
    names: (string | undefined)[],
    reason: string
  ): boolean => {
    const key = keyOf(step, realm);
    const objects = kept.get(key) ?? new Map<string, string>();
    kept.set(key, objects);
    const known = names.filter(
      (name): name is string => typeof name === 'string' && name !== ''
    );
    const fresh = known.every((name) => !objects.has(name));
    for (const name of known) {
      if (!objects.has(name)) objects.set(name, reason);
    }
    return fresh && known.length > 0;
  };

  for (const item of items) {
    if (item.action !== 'call' || item.row === undefined) continue;
    const { type } = item.entry;
    const keptPaths = item.keep ?? [];
    const named: { kind: string; id: string; byKept: boolean }[] = stockNamesOf(
      type,
      resetTargetOf({
        current: {},
        row: item.row,
        ...(item.realm === undefined ? {} : { realm: item.realm }),
      }),
      (path) => !isKeptPath(path, keptPaths)
    ).map((one) => ({ ...one, byKept: false }));
    const keptPlaces = (path: readonly string[]) => isKeptPath(path, keptPaths);
    if (keptPaths.length > 0 && Object.hasOwn(NAMED_BY, type)) {
      try {
        const held = await heldSettings(type, item.realm);
        for (const one of stockNamesOf(type, held, keptPlaces)) {
          named.push({ ...one, byKept: true });
        }
      } catch (error) {
        return {
          refusal: `The settings ${type}, of which a preset keeps a value, cannot be read (${causeOf(error)}), so what that value names cannot be kept.`,
        };
      }
    }
    for (const { kind, id, byKept } of named) {
      const [why, clause] = byKept ? NAMED_BY_KEPT_VALUE : NAMED_BY[type];
      if (kind === 'oauth2-client') {
        for (const realm of realms) keep('oauth-clients', realm, [id], why);
        lines.push(
          `Kept for what --reset writes: the OAuth2 client ${shownName(id)}, ${clause}.`
        );
        continue;
      }
      const realm = item.realm;
      // a name that no request can address is not read: the reset of the type refuses it
      if (realm === undefined || !isPlainName(id)) continue;
      const where = `of realm '${shownName(realm)}'`;
      try {
        const journey = await inRealm(realm, () =>
          frodo.authn.journey.readJourney(id)
        );
        // a journey that is disabled, like one that is not there, is not kept: the reset of the type refuses it. One
        // that a kept value names is not written by the reset, so it stays as it is
        if (!byKept && isDisabledJourney(journey)) continue;
      } catch (error) {
        if (isNotFoundError(error)) continue;
        return {
          refusal: `The sign-in journey ${shownName(id)} ${where}, which the authentication settings that --reset writes name, cannot be read (${causeOf(error)}), so it cannot be kept.`,
        };
      }
      const counts = new Map<string, number>();
      const count = (step: string) =>
        counts.set(step, (counts.get(step) ?? 0) + 1);
      try {
        await inRealm(realm, async () => {
          const exported = (await frodo.authn.journey.exportJourney(id, {
            useStringArrays: true,
            deps: true,
            coords: false,
          })) as unknown as JourneyExport;
          const need = `the journey ${shownName(id)} needs it`;
          const also = (
            step: string,
            names: (string | undefined)[],
            reason = need
          ) => {
            if (keep(step, realm, names, reason)) count(step);
          };
          keep('journeys', realm, [id], why);
          const required: string[] = [];
          for (const [treeId, tree] of Object.entries(exported.trees)) {
            if (treeId !== id) also('journeys', [treeId]);
            for (const script of Object.values(tree.scripts ?? {})) {
              also('scripts', [script._id, script.name]);
              required.push(...requiredBy(script.script));
            }
            for (const node of Object.values(tree.nodeTypes ?? {})) {
              also('nodes', [node._id, node.displayName]);
              required.push(...requiredBy(node.script));
            }
            for (const template of Object.keys(tree.emailTemplates ?? {})) {
              also('email-templates', [template]);
            }
            for (const theme of tree.themes ?? []) {
              also('themes', [theme._id, theme.name]);
            }
            if (Object.keys(tree.socialIdentityProviders ?? {}).length > 0) {
              also('services', [SOCIAL_SERVICE]);
            }
            for (const provider of Object.values(tree.saml2Entities ?? {})) {
              also('saml', [provider.entityId]);
            }
            for (const circle of Object.keys(tree.circlesOfTrust ?? {})) {
              also('saml', [circle]);
            }
          }
          // the export lists the library scripts that a script requires, not the ones that those require
          if (required.length === 0) return;
          const scripts = await frodo.script.readScripts();
          const byName = new Map(
            scripts.map((script) => [script.name, script])
          );
          const seen = new Set<string>();
          while (required.length > 0) {
            const name = required.pop() as string;
            const library = byName.get(name);
            if (library === undefined || seen.has(name)) continue;
            seen.add(name);
            also('scripts', [library._id, library.name]);
            required.push(...requiredBy(library.script, true));
          }
        });
      } catch (error) {
        return {
          refusal: `What the sign-in journey ${shownName(id)} ${where} needs, which the authentication settings that --reset writes name, cannot be read (${causeOf(error)}), so it cannot be kept.`,
        };
      }
      const needs = NEEDED.filter(([step]) => counts.has(step)).map(
        ([step, one, many]) =>
          `${counts.get(step)} ${counts.get(step) === 1 ? one : many}`
      );
      lines.push(
        `Kept for what --reset writes (realm ${shownName(realm)}): the sign-in journey ${shownName(id)}, ${clause}${needs.length > 0 ? `, with what it needs: ${needs.join(', ')}` : ''}.`
      );
    }
  }

  return {
    spareOf: (step, realm) => {
      const objects = kept.get(keyOf(step, realm));
      if (objects === undefined) return undefined;
      return ({ id, name }) => {
        const reason =
          objects.get(id) ??
          (name === undefined ? undefined : objects.get(name));
        return reason === undefined ? undefined : { reason, refused: false };
      };
    },
    namesOf: (step, realm) => [...(kept.get(keyOf(step, realm))?.keys() ?? [])],
    lines: [...new Set(lines)],
  };
}
