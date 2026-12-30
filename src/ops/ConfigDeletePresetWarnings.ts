import { frodo } from '@rockcarver/frodo-lib';
import { shownName } from '../utils/PlainName';
import {
  matchesPattern,
  objectPatterns,
  type ConfigDeletePreset,
} from './ConfigDeletePreset';
import type {
  PresetListers,
  PresetObject,
  PresetResolution,
} from './ConfigDeletePresetResolve';
import type { DeleteStep } from './ConfigDeleteSteps';

/**
 * What a kept object needs that the run deletes, as warnings before the first step. Kept is what a preset keeps by name
 * or with another object, and every object of a type that it leaves alone. A warning changes nothing: the run goes on
 * and the exit code is not touched.
 *
 * This is best effort: an object is read as data and its references are found by what names what (a script by its id,
 * a journey by its name in a field of a tree or journey, an email template, a theme, a custom node, a script that
 * another one `require`s, a connector, a mapping, a connector server, the application that owns a client or provider,
 * the OAuth2 provider of a client, the secret store mapping of a secret label). A name that is built at run time cannot
 * be seen.
 */

/** The library values, read when a function runs and not at module level: many tests replace the library by a stub. */
const lib = () => frodo;

/** What the warnings need to know about the run. */
export type WarningFacts = {
  preset: ConfigDeletePreset;
  realms: readonly string[];
  /** The steps of the run: what they do not keep, they delete. */
  steps: readonly DeleteStep[];
  resolution: PresetResolution;
  /** Whether the run writes the authentication settings of the realms back to their default. */
  authnReset: boolean;
};

/** An object that is kept, with what it holds. */
type Holder = {
  type: string;
  realm?: string;
  noun: string;
  name: string;
  data: unknown;
};

/** One thing that a kept object needs: a type, how to find it among the objects of that type, and the words for it. */
type Need = {
  type: string;
  noun: string;
  verb: string;
  matches: (object: PresetObject) => boolean;
};

/** The most warnings that are printed; the rest is counted. */
const MOST_WARNINGS = 25;

/** The kept object types of a realm that are read for what they need. */
const REALM_HOLDERS = [
  'oauth-clients',
  'saml',
  'journeys',
  'apps',
  'services',
  'authz-policies',
  'scripts',
] as const;

/** The kept object types of the tenant that are read for what they need. */
const TENANT_HOLDERS = [
  'connector-mappings',
  'schedules',
  'connectors',
] as const;

/** Every text of some data with the name of the member that holds it, own members only. */
function textsOf(data: unknown): [string, string][] {
  const texts: [string, string][] = [];
  const seen = new Set<object>();
  const work: [string, unknown][] = [['', data]];
  while (work.length > 0) {
    const [key, node] = work.pop() as [string, unknown];
    if (typeof node === 'string') {
      texts.push([key, node]);
    } else if (typeof node === 'object' && node !== null && !seen.has(node)) {
      seen.add(node);
      for (const member of Object.keys(node)) {
        work.push([
          Array.isArray(node) ? key : member,
          (node as Record<string, unknown>)[member],
        ]);
      }
    }
  }
  return texts;
}

/** The text of a script, decoded where it is base64, or joined where it is a list of lines. */
function sourceOf(script: unknown): string {
  const source = (script as { script?: unknown })?.script;
  if (Array.isArray(source)) return source.join('\n');
  if (typeof source !== 'string') return '';
  return /^[A-Za-z0-9+/\r\n]+={0,2}$/.test(source)
    ? Buffer.from(source, 'base64').toString('utf8')
    : source;
}

const byName =
  (name: string) =>
  (object: PresetObject): boolean =>
    object.names.includes(name);

/** The kept objects whose own journey the journeys step keeps with them: there is nothing to warn about. */
const KEEPS_ITS_JOURNEY: ReadonlySet<string> = new Set([
  'oauth-clients',
  'saml',
]);

/** What one kept object needs. */
function needsOf(holder: Holder, apps: PresetObject[]): Need[] {
  const needs: Need[] = [];
  const add = (
    type: string,
    noun: string,
    verb: string,
    matches: Need['matches']
  ) => needs.push({ type, noun, verb, matches });
  const texts = textsOf(holder.data);
  const values = new Set(texts.map(([, value]) => value));
  // a script is named by its id
  if (holder.type !== 'scripts') {
    add('scripts', 'script', 'uses', (script) =>
      (script.keys ?? []).some((id) => values.has(id))
    );
  }
  for (const [key, value] of texts) {
    // the members that the library reads as a reference of a client or provider to its journey keep that journey
    const staysWithIt =
      KEEPS_ITS_JOURNEY.has(holder.type) && /^(redirectT|t)reeName$/.test(key);
    if (/tree|journey/i.test(key) && !staysWithIt) {
      add('journeys', 'journey', 'names', byName(value));
    }
    const theme = /themeId=([^\s;&]+)/.exec(value);
    if (theme) add('themes', 'theme', 'uses', byName(theme[1]));
    if (key === 'emailTemplateName') {
      add('email-templates', 'email template', 'uses', byName(value));
    }
    for (const connector of value.matchAll(/(?:^|[^\w])system\/([^/]+)\//g)) {
      add('connectors', 'connector', 'uses', byName(connector[1]));
    }
    if (key === 'connectorHostRef') {
      add('connector-servers', 'connector server', 'uses', byName(value));
    }
    if (holder.type === 'schedules' && key === 'mapping') {
      add('connector-mappings', 'mapping', 'runs', byName(value));
    }
    if (
      (holder.type === 'oauth-clients' || holder.type === 'saml') &&
      /secret.*(identifier|label)/i.test(key) &&
      value !== ''
    ) {
      add('secretstore-mappings', 'secret store mapping', 'uses', (mapping) =>
        mapping.names.some((name) => `${name}.`.includes(`.${value}.`))
      );
    }
  }
  if (holder.type === 'scripts') {
    for (const required of sourceOf(holder.data).matchAll(
      /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g
    )) {
      add('scripts', 'library script', 'requires', byName(required[1]));
    }
  }
  if (holder.type === 'oauth-clients') {
    add('services', 'service', 'needs', byName('oauth-oidc'));
  }
  if (holder.type === 'oauth-clients' || holder.type === 'saml') {
    const kind =
      holder.type === 'oauth-clients' ? 'oauth2Client' : 'saml2Provider';
    add('apps', 'application', 'belongs to', (app) =>
      lib()
        .app.getApplicationRecordReferences(app.raw as never)
        .some(
          (reference) => reference.kind === kind && reference.id === holder.name
        )
    );
    if (apps.length === 0) needs.pop();
  }
  return needs;
}

/** The data of a kept object, where the list of its type holds only a part of it. */
async function fullData(type: string, object: PresetObject): Promise<unknown> {
  if (type === 'saml') {
    return lib().saml2.entityProvider.readSaml2Provider(object.names[0]);
  }
  return object.raw;
}

/** The nodes of a journey, the ones inside its page nodes included, with the configuration of each. */
function nodesOf(
  journey: unknown,
  nodes: Map<string, Record<string, unknown>>
): Record<string, unknown>[] {
  const ids = Object.keys(
    (journey as { nodes?: Record<string, unknown> })?.nodes ?? {}
  );
  const found: Record<string, unknown>[] = [];
  for (const id of ids) {
    const node = nodes.get(id);
    if (!node) continue;
    found.push(node);
    const inner = node['nodes'];
    for (const child of Array.isArray(inner) ? inner : []) {
      const one = nodes.get(child?._id);
      if (one) found.push(one);
    }
  }
  return found;
}

/**
 * The warnings of a preset: what a kept object needs that the run deletes.
 * @param {WarningFacts} facts what the run keeps and deletes
 * @param {object} deps how to list the objects of a type, and how to make a realm the active one
 * @param {PresetListers} deps.listers the listers by type
 * @param {(realm: string) => void} deps.setRealm makes a realm the active one
 * @returns {Promise<string[]>} the lines; none when nothing that is kept needs anything that is deleted
 */
export async function presetWarnings(
  { preset, realms, steps, resolution, authnReset }: WarningFacts,
  {
    listers,
    setRealm,
  }: { listers: PresetListers; setRealm: (realm: string) => void }
): Promise<string[]> {
  const deletes = new Set(steps.map((step) => step.name));
  const derived = resolution.derived ?? [];
  // a preset that keeps nothing has nothing to warn about, and reads nothing
  if (
    preset.exclude.size === 0 &&
    resolution.kept.length === 0 &&
    derived.length === 0
  ) {
    return [];
  }
  const listed = new Map<string, Promise<PresetObject[]>>();
  const objectsOf = (type: string, realm?: string) => {
    const key = JSON.stringify([type, realm ?? null]);
    let list = listed.get(key);
    if (!list) {
      const lister = Object.hasOwn(listers, type) ? listers[type] : undefined;
      list = lister
        ? (async () => {
            if (realm !== undefined) setRealm(realm);
            return lister.list(realm);
          })()
        : Promise.resolve([]);
      listed.set(key, list);
    }
    return list;
  };
  const isKept = (type: string, object: PresetObject, realm?: string) =>
    preset.exclude.has(type) ||
    objectPatterns(preset, type, realm).some(({ pattern }) =>
      object.names.some((name) => matchesPattern(pattern, name))
    ) ||
    derived.some(
      (one) =>
        one.type === type &&
        (one.realm ?? realm) === realm &&
        object.names.includes(one.id)
    );
  const lines: string[] = [];
  const seen = new Set<string>();
  const warn = (
    holder: Pick<Holder, 'noun' | 'name' | 'realm'>,
    verb: string,
    noun: string,
    type: string,
    thing: string
  ) => {
    const where =
      holder.realm === undefined ? '' : ` (${shownName(holder.realm, 80)})`;
    const line = `${holder.noun} '${shownName(holder.name, 80)}'${where} ${verb} ${noun} '${shownName(thing, 80)}'. To keep it: "${type}": [${JSON.stringify(shownName(thing, 80))}]`;
    if (!seen.has(line)) {
      seen.add(line);
      lines.push(line);
    }
  };
  try {
    for (const realm of [...realms, undefined]) {
      const types: readonly string[] =
        realm === undefined ? TENANT_HOLDERS : REALM_HOLDERS;
      const holders: Holder[] = [];
      for (const type of types) {
        const named =
          objectPatterns(preset, type, realm).length > 0 ||
          derived.some(
            (one) => one.type === type && (one.realm ?? realm) === realm
          );
        if (!named && !preset.exclude.has(type)) continue;
        const lister = Object.hasOwn(listers, type) ? listers[type] : undefined;
        for (const object of await objectsOf(type, realm)) {
          if (!isKept(type, object, realm)) continue;
          if (realm !== undefined) setRealm(realm);
          holders.push({
            type,
            realm,
            noun: object.noun?.[0] ?? (lister?.one as string),
            name: type === 'apps' ? object.shown : object.names[0],
            data: await fullData(type, object),
          });
        }
      }
      if (realm !== undefined && holders.length > 0) {
        setRealm(realm);
        // a service is listed without its configuration, and a journey without the one of its nodes
        if (holders.some((holder) => holder.type === 'services')) {
          const full = new Map(
            (await lib().service.getFullServices(false, () => undefined)).map(
              (service) => [String(service._type?._id), service]
            )
          );
          for (const holder of holders) {
            if (holder.type === 'services') {
              holder.data = full.get(holder.name) ?? holder.data;
            }
          }
        }
        const journeys = holders.filter((holder) => holder.type === 'journeys');
        if (journeys.length > 0) {
          const nodes = new Map(
            (await lib().authn.node.readNodes()).map((node) => [
              String(node._id),
              node as Record<string, unknown>,
            ])
          );
          for (const holder of journeys) {
            const own = nodesOf(holder.data, nodes);
            holder.data = { nodes: own };
            for (const theme of deletes.has('themes')
              ? await objectsOf('themes', realm)
              : []) {
              const linked = (theme.raw as { linkedTrees?: unknown })
                ?.linkedTrees;
              if (
                Array.isArray(linked) &&
                linked.includes(holder.name) &&
                !isKept('themes', theme, realm)
              ) {
                warn(holder, 'uses', 'theme', 'themes', theme.shown);
              }
            }
            if (!deletes.has('nodes')) continue;
            for (const custom of await objectsOf('nodes')) {
              const used = own.some((node) =>
                String(
                  (node['_type'] as { _id?: unknown })?._id ?? ''
                ).includes(custom.keys?.[0] as string)
              );
              if (used && !isKept('nodes', custom)) {
                warn(holder, 'uses', 'custom node', 'nodes', custom.shown);
              }
            }
          }
        }
      }
      const apps =
        realm !== undefined && deletes.has('apps')
          ? await objectsOf('apps', realm)
          : [];
      for (const holder of holders) {
        for (const need of needsOf(holder, apps)) {
          if (!deletes.has(need.type)) continue;
          // what belongs to the tenant has no realm
          const of = steps.find((step) => step.name === need.type);
          const places =
            of?.phase !== 'realm'
              ? [undefined]
              : holder.realm === undefined
                ? realms
                : [holder.realm];
          for (const place of places) {
            for (const object of await objectsOf(need.type, place)) {
              if (!need.matches(object) || isKept(need.type, object, place)) {
                continue;
              }
              if (need.type === holder.type && object.shown === holder.name) {
                continue;
              }
              warn(holder, need.verb, need.noun, need.type, object.shown);
            }
          }
        }
      }
      // the authentication settings of a realm name journeys
      if (realm !== undefined && !authnReset && deletes.has('journeys')) {
        const journeys = await objectsOf('journeys', realm);
        setRealm(realm);
        const settings =
          await lib().authn.settings.readAuthenticationSettings(false);
        const values = new Set(textsOf(settings).map(([, value]) => value));
        for (const journey of journeys) {
          if (
            journey.names.some((name) => values.has(name)) &&
            !isKept('journeys', journey, realm)
          ) {
            warn(
              { noun: 'the authentication settings', name: realm, realm },
              'name',
              'journey',
              'journeys',
              journey.shown
            );
          }
        }
      }
    }
  } catch (error) {
    return [
      `What the kept objects need could not be checked: ${shownName((error as Error)?.message ?? String(error), 200)}`,
    ];
  }
  if (lines.length === 0) return [];
  const shown = lines.slice(0, MOST_WARNINGS);
  const more = lines.length - shown.length;
  return [
    `Warning: kept objects need ${lines.length} ${lines.length === 1 ? 'thing' : 'things'} that this run deletes.`,
    ...shown.map((line) => `  ${line}`),
    ...(more > 0 ? [`  and ${more} more.`] : []),
  ];
}
