import {
  frodo,
  state,
  type IdObjectSkeletonInterface,
  type MappingSkeleton,
} from '@rockcarver/frodo-lib';
import { isNotFoundError } from '../utils/advice/ErrorCause';
import { canPrompt } from '../utils/interactive/PromptGateState';
import {
  replacedConfigOf,
  type ReplacedConfig,
} from '../utils/operation/ReplacedConfig';
import { printable } from '../utils/PlainName';
import { printMessage } from '../utils/terminal/Console';
import {
  guardOfReplacement,
  type Replacement,
  type ReplacementGuard,
  type TenantNames,
} from './ReplacementGuard';

/**
 * The guard of every write of the configuration `managed` or `sync` of IDM as a whole (see `ReplacementGuard.ts`): the pushes
 * of the managed objects and of the connector mappings, `push raw`, and the imports (`idm import`, `idm schema object
 * import`, `config import`).
 */

/** Where the data that replaces a configuration comes from, in the words of the question and of the plan. */
export type ReplacementSource = {
  /** As the question names it: `folder managed-objects`. */
  source: string;
  /** Where an added entry is, in the plan: `in the folder`. */
  inSource: string;
};

/** One write of a configuration as a whole. */
export type ConfigWrite = ReplacementSource & {
  config: ReplacedConfig;
  /** What the write sends. */
  data: unknown;
};

/**
 * The names of the entries of a list, and how many entries give none.
 * @param {unknown} list the list; anything else holds no entry
 * @returns {TenantNames} the names and the count of the entries without one
 */
function namesOfList(list: unknown): TenantNames {
  const entries: unknown[] = Array.isArray(list) ? list : [];
  const names = entries
    .map((entry) => (entry as { name?: unknown } | null)?.name)
    .filter((name): name is string => typeof name === 'string' && name !== '');
  return { names, unnamed: entries.length - names.length };
}

/**
 * The managed object types that the configuration `managed` of the tenant holds, by name. A configuration that holds no list
 * of objects holds none that a replacement could delete, and so does a configuration that the tenant does not have.
 * @returns {Promise<TenantNames>} the names, and how many entries have no name that is a text (the replacement deletes those too)
 * @throws {Error} if the configuration cannot be read
 */
async function tenantTypes(): Promise<TenantNames> {
  let managed: IdObjectSkeletonInterface;
  try {
    managed = await frodo.idm.config.readConfigEntity('managed');
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    return { names: [], unnamed: 0 };
  }
  return namesOfList(managed.objects);
}

/**
 * Whether a failure of the library comes from an answer that holds no list of mappings (it could not take the list apart): the
 * library says so with an error of the language underneath, where a failed request has an HTTP error.
 * @param {unknown} error the error that the library threw
 * @returns {boolean} true if a `TypeError` is in the causes
 */
function holdsTypeError(error: unknown): boolean {
  const queue: unknown[] = [error];
  const visited = new Set<unknown>();
  while (queue.length > 0) {
    const current = queue.shift() as
      { name?: unknown; originalErrors?: unknown } | undefined;
    if (!current || typeof current !== 'object' || visited.has(current)) {
      continue;
    }
    visited.add(current);
    if (current.name === 'TypeError') return true;
    if (Array.isArray(current.originalErrors)) {
      queue.push(...current.originalErrors);
    }
  }
  return false;
}

/**
 * The mappings that the `sync` configuration of the tenant holds, by name. A configuration that holds no list of mappings (no
 * `mappings` member, or one that is no list) holds none that a replacement could delete: the write is then the first set of
 * mappings that it holds. A configuration that the tenant does not have is the library's to answer (it holds none).
 * @returns {Promise<TenantNames>} the names, and how many mappings have no name that is a text (the replacement deletes those too)
 * @throws {Error} if the configuration cannot be read
 */
async function tenantMappings(): Promise<TenantNames> {
  let mappings: MappingSkeleton[];
  try {
    mappings = await frodo.idm.mapping.readSyncMappings();
  } catch (error) {
    // an answer that holds no list of mappings: the library cannot take it apart, and the configuration says so itself
    if (
      !holdsTypeError(error) ||
      Array.isArray((await frodo.idm.config.readConfigEntity('sync')).mappings)
    ) {
      throw error;
    }
    mappings = [];
  }
  return namesOfList(mappings);
}

/**
 * What the replacement of one of the two configurations is, in words and reads.
 * @param {ReplacedConfig} config the configuration
 * @param {ReplacementSource} from where the data that replaces it comes from
 * @returns {Replacement} the replacement
 */
function replacementOf(
  config: ReplacedConfig,
  { source, inSource }: ReplacementSource
): Replacement {
  return config === 'managed'
    ? {
        noun: 'managed object type',
        unnamedNoun: 'type',
        source,
        inSource,
        heading: `The managed configuration of the tenant would be replaced with the managed object types of the ${source}:`,
        readTenant: tenantTypes,
        readFailed: 'Error reading the managed objects of the tenant',
      }
    : {
        noun: 'connector mapping',
        unnamedNoun: 'mapping',
        source,
        inSource,
        heading: `The sync configuration of the tenant would be replaced with the mappings of the ${source}:`,
        readTenant: tenantMappings,
        readFailed: 'Error reading the mappings of the tenant',
      };
}

/**
 * The guard of one replacement of the configuration `managed` or `sync` (see `guardOfReplacement`), for a caller that knows
 * the names of its entries from files of its own.
 * @param {ReplacedConfig} config the configuration
 * @param {ReplacementGuard} guard what the command line said
 * @param {() => Promise<{ names: string[]; unusable: string[] }>} held the names that the data holds, and the files that give none
 * @param {ReplacementSource} from where the data comes from
 * @returns {Promise<'go' | 'preview' | 'refused'>} see `guardOfReplacement`
 */
export function guardOfConfigReplacement(
  config: ReplacedConfig,
  guard: ReplacementGuard,
  held: () => Promise<{ names: string[]; unusable: string[] }>,
  from: ReplacementSource
): Promise<'go' | 'preview' | 'refused'> {
  return guardOfReplacement(replacementOf(config, from), guard, held);
}

/**
 * The writes of an import that replace the configuration `managed` or `sync`.
 * @param {Record<string, unknown> | undefined} entities the configuration objects that the import writes, by id
 * @param {ReplacementSource} from where they come from
 * @returns {ConfigWrite[]} the writes, none when the import writes neither
 */
export function configWritesOf(
  entities: Record<string, unknown> | undefined,
  from: ReplacementSource
): ConfigWrite[] {
  return Object.entries(entities ?? {}).flatMap(([id, data]) => {
    const config = replacedConfigOf(id);
    return config ? [{ config, data, ...from }] : [];
  });
}

/**
 * Asks before writes that replace the configuration `managed` or `sync`, before the first of them is sent: with `-y` nothing
 * is asked or read, a dry run shows the plan of each, a terminal is asked once for each that deletes something, and without
 * one the run is refused, after each has said what it would delete, so that nobody gives `-y` having seen one of them only.
 * What a write sends is what is compared, and the `${NAME}` of a name is filled as an import fills it.
 * @param {ConfigWrite[]} writes the writes
 * @param {ReplacementGuard} guard what the command line said
 * @returns {Promise<'go' | 'preview' | 'refused'>} `go` when the writes may be made, `preview` for a dry run, `refused` when nothing is to be sent (the reason is printed)
 */
export async function guardOfConfigWrites(
  writes: ConfigWrite[],
  guard: ReplacementGuard
): Promise<'go' | 'preview' | 'refused'> {
  if (guard.yes && !guard.dryRun) return 'go';
  let refused = false;
  for (const write of writes) {
    const list = write.config === 'managed' ? 'objects' : 'mappings';
    const stored = namesOfList(
      (write.data as Record<string, unknown> | null | undefined)?.[list]
    );
    const envs = state.getEnvs?.() ?? {};
    const names = stored.names.map((name) =>
      name.replace(/\$\{([^}]*)\}/g, (placeholder, key) =>
        Object.hasOwn(envs, key) ? String(envs[key]) : placeholder
      )
    );
    const outcome = await guardOfReplacement(
      replacementOf(write.config, write),
      guard,
      async () => ({ names, unusable: [] })
    );
    if (outcome === 'refused') {
      refused = true;
      // a person who said no is not asked again
      if (canPrompt()) break;
    }
  }
  if (refused) return 'refused';
  return guard.dryRun ? 'preview' : 'go';
}

/**
 * What an import asks before it sends anything, given the configuration objects that it is about to write, by id, and where
 * they come from. `refused`: nothing is to be sent and the command fails (the reason is printed). `preview`: a dry run, which
 * sends nothing.
 */
export type ImportGate = (
  entities: Record<string, unknown>,
  from: ReplacementSource
) => Promise<'go' | 'preview' | 'refused'>;

/**
 * The gate of an import that asks only before it deletes: see `guardOfConfigWrites`.
 * @param {ReplacementGuard} guard what the command line said
 * @returns {ImportGate} the gate
 */
export const deletionGate =
  (guard: ReplacementGuard): ImportGate =>
  (entities, from) =>
    guardOfConfigWrites(configWritesOf(entities, from), guard);

/**
 * Says what a dry run of an import would write.
 * @param {string[]} ids the ids of the configuration objects
 */
export function sayWouldImport(ids: string[]): void {
  printMessage(
    ids.length > 0
      ? `Dry run: nothing was sent. The import would write these config entities: ${ids.map(printable).join(', ')}.`
      : 'Dry run: nothing was sent. The import would write no config entity.',
    'info'
  );
}
