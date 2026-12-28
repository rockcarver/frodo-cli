import {
  frodo,
  state,
  type FileSetReader,
  type IdObjectSkeletonInterface,
  type MappingSkeleton,
} from '@rockcarver/frodo-lib';
import { isNotFoundError } from '../utils/advice/ErrorCause';
import { fsFileSetReader } from '../utils/configtree/FsFileSetReader';
import { canPrompt } from '../utils/interactive/PromptGateState';
import {
  configIdOf,
  isPrivilegesConfigId,
  replacedConfigOf,
  type REPLACED_CONFIG_IDS,
  type ReplacedConfig,
} from '../utils/operation/ReplacedConfig';
import { printable } from '../utils/PlainName';
import { printError, printMessage } from '../utils/terminal/Console';
import {
  guardOfFormAssignments,
  type WorkflowImport,
} from './cloud/iga/FormAssignmentGuard';
import {
  guardOfReplacement,
  type Replacement,
  type ReplacementGuard,
  type TenantNames,
} from './ReplacementGuard';

/**
 * The guard of every write of one of the configurations of IDM that hold a list of things with identities of their own, as a
 * whole (see `ReplacementGuard.ts` and `ReplacedConfig.ts`): the pushes of the managed objects, the connector mappings, the
 * security questions and the terms and conditions, `push raw`, and the imports (`idm import`, `idm schema object import`,
 * `config import`).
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

/** The kinds of the configurations: the organization privileges of a realm are one kind. */
type Kind =
  keyof typeof REPLACED_CONFIG_IDS | 'privilegeAssignments' | 'orgPrivileges';

/**
 * The kind of a configuration.
 * @param {ReplacedConfig} config the configuration
 * @returns {Kind} the kind
 */
function kindOf(config: ReplacedConfig): Kind {
  if (!isPrivilegesConfigId(config)) return config;
  return config === 'privilegeAssignments'
    ? 'privilegeAssignments'
    : 'orgPrivileges';
}

/** The words of each kind of configuration. */
const WORDS: Record<
  Kind,
  {
    noun: string;
    unnamedNoun: string;
    heading: (source: string, id: string) => string;
    readFailed: string;
  }
> = {
  managed: {
    noun: 'managed object type',
    unnamedNoun: 'type',
    heading: (source) =>
      `The managed configuration of the tenant would be replaced with the managed object types of the ${source}:`,
    readFailed: 'Error reading the managed objects of the tenant',
  },
  sync: {
    noun: 'connector mapping',
    unnamedNoun: 'mapping',
    heading: (source) =>
      `The sync configuration of the tenant would be replaced with the mappings of the ${source}:`,
    readFailed: 'Error reading the mappings of the tenant',
  },
  themes: {
    noun: 'theme',
    unnamedNoun: 'theme',
    heading: (source) =>
      `The themes of every realm (ui/themerealm) would be replaced with the themes of the ${source}:`,
    readFailed: 'Error reading the themes of the tenant',
  },
  terms: {
    noun: 'terms and conditions version',
    unnamedNoun: 'version',
    heading: (source) =>
      `The terms and conditions of the tenant would be replaced with the versions of the ${source}:`,
    readFailed: 'Error reading the terms and conditions of the tenant',
  },
  kba: {
    noun: 'security question',
    unnamedNoun: 'question',
    heading: (source) =>
      `The security questions of the tenant would be replaced with the questions of the ${source}:`,
    readFailed: 'Error reading the security questions of the tenant',
  },
  connectorServers: {
    noun: 'connector server definition',
    unnamedNoun: 'definition',
    heading: (source) =>
      `The connector servers, clients and groups of the tenant would be replaced with those of the ${source}:`,
    readFailed: 'Error reading the connector servers of the tenant',
  },
  privilegeAssignments: {
    noun: 'privilege assignment',
    unnamedNoun: 'assignment',
    heading: (source) =>
      `The privilege assignments of the tenant (privilegeAssignments) would be replaced with the assignments of the ${source}:`,
    readFailed: 'Error reading the privilege assignments of the tenant',
  },
  orgPrivileges: {
    noun: 'organization privilege',
    unnamedNoun: 'privilege',
    heading: (source, id) =>
      `The organization privileges of the tenant (${printable(id)}) would be replaced with the privileges of the ${source}:`,
    readFailed: 'Error reading the organization privileges of the tenant',
  },
};

/** The lists of the connector info provider configuration, and what an entry of each is called. */
const CONNECTOR_LISTS = {
  remoteConnectorServers: 'server',
  remoteConnectorClients: 'client',
  remoteConnectorServersGroups: 'server group',
  remoteConnectorClientsGroups: 'client group',
};

/**
 * The connector servers, clients and groups of the configuration `provisioner.openicf.connectorinfoprovider`. An entry is
 * known by its list and `name`.
 * @param {unknown} data the configuration
 * @returns {TenantNames} the entries, with the words for each
 */
function connectorEntriesOf(data: unknown): TenantNames {
  const held = isObject(data) ? data : {};
  const names: string[] = [];
  const labels = new Map<string, string>();
  let unnamed = 0;
  for (const [list, word] of Object.entries(CONNECTOR_LISTS)) {
    const entries = namesOfList(held[list]);
    unnamed += entries.unnamed;
    for (const name of entries.names) {
      const key = `${list}/${name}`;
      names.push(key);
      labels.set(key, `${word} ${name}`);
    }
  }
  return { names, unnamed, labels };
}

/**
 * Whether a value is an object that is no list.
 * @param {unknown} value the value
 * @returns {boolean} true if it is
 */
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The names of the entries of a list, each given by one of its members, and how many entries give none.
 * @param {unknown} list the list; anything else holds no entry
 * @param {string} member the member that names an entry
 * @returns {TenantNames} the names and the count of the entries without one
 */
function namesOfList(list: unknown, member: string = 'name'): TenantNames {
  const entries: unknown[] = Array.isArray(list) ? list : [];
  const names = entries
    .map((entry) => (isObject(entry) ? entry[member] : undefined))
    .map((name) => (typeof name === 'number' ? String(name) : name))
    .filter((name): name is string => typeof name === 'string' && name !== '');
  return { names, unnamed: entries.length - names.length };
}

/**
 * The themes of every realm of the configuration `ui/themerealm`. A theme is known by its realm and its `_id`, and said by
 * its realm and name.
 * @param {unknown} data the configuration
 * @returns {TenantNames} the themes, with the words for each
 */
function themesOf(data: unknown): TenantNames {
  const realms = isObject(data) && isObject(data.realm) ? data.realm : {};
  const names: string[] = [];
  const labels = new Map<string, string>();
  let unnamed = 0;
  for (const [realm, themes] of Object.entries(realms)) {
    for (const theme of Array.isArray(themes) ? themes : []) {
      if (!theme) continue;
      const { _id, name } = theme as { _id?: unknown; name?: unknown };
      if (typeof _id !== 'string' || _id === '') {
        unnamed++;
        continue;
      }
      const key = `${realm}/${_id}`;
      names.push(key);
      labels.set(
        key,
        `${realm}/${typeof name === 'string' && name !== '' ? name : _id}`
      );
    }
  }
  return { names, unnamed, labels };
}

/**
 * The things that a configuration holds, by the names that tell them apart.
 * @param {ReplacedConfig} config the configuration
 * @param {unknown} data what it holds
 * @returns {TenantNames} the names, and how many entries give none
 */
function entriesOf(config: ReplacedConfig, data: unknown): TenantNames {
  const held = isObject(data) ? data : {};
  switch (kindOf(config)) {
    case 'connectorServers':
      return connectorEntriesOf(data);
    case 'privilegeAssignments':
      return namesOfList(held.privilegeAssignments);
    case 'orgPrivileges':
      return namesOfList(held.privileges);
    case 'managed':
      return namesOfList(held.objects);
    case 'sync':
      return namesOfList(held.mappings);
    case 'themes':
      return themesOf(data);
    case 'terms':
      return namesOfList(held.versions, 'version');
    case 'kba':
      return {
        names: isObject(held.questions) ? Object.keys(held.questions) : [],
        unnamed: 0,
      };
  }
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
 * The things that a configuration of the tenant holds. A configuration that the tenant does not have holds none that a
 * replacement could delete.
 * @param {ReplacedConfig} config the configuration
 * @returns {Promise<TenantNames>} the names, and how many entries give none (the replacement deletes those too)
 * @throws {Error} if the configuration cannot be read
 */
async function tenantEntries(config: ReplacedConfig): Promise<TenantNames> {
  if (config === 'sync') return tenantMappings();
  let entity: IdObjectSkeletonInterface;
  try {
    entity = await frodo.idm.config.readConfigEntity(configIdOf(config));
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    return { names: [], unnamed: 0 };
  }
  return entriesOf(config, entity);
}

/**
 * Which realm a configuration belongs to, for the warning: most belong to none.
 * @param {ReplacedConfig} config the configuration
 * @returns {string} the words after the host, empty for a configuration of no realm
 */
function whereOf(config: ReplacedConfig): string {
  if (config === 'themes') return ' (every realm)';
  if (kindOf(config) !== 'orgPrivileges') return '';
  if (config === 'privileges') return ' (realm /)';
  return ` (realm ${printable(config.slice(0, -'OrgPrivileges'.length))})`;
}

/**
 * What the replacement of a configuration is, in words and reads.
 * @param {ReplacedConfig} config the configuration
 * @param {ReplacementSource} from where the data that replaces it comes from
 * @returns {Replacement} the replacement
 */
function replacementOf(
  config: ReplacedConfig,
  { source, inSource }: ReplacementSource
): Replacement {
  const words = WORDS[kindOf(config)];
  return {
    noun: words.noun,
    unnamedNoun: words.unnamedNoun,
    source,
    inSource,
    heading: words.heading(source, configIdOf(config)),
    where: whereOf(config),
    readTenant: () => tenantEntries(config),
    readFailed: words.readFailed,
  };
}

/**
 * The guard of one replacement of a configuration (see `guardOfReplacement`), for a caller that knows the names of its entries
 * from files of its own.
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
 * The writes of an import that replace one of these configurations.
 * @param {Record<string, unknown> | undefined} entities the configuration objects that the import writes, by id
 * @param {ReplacementSource} from where they come from
 * @returns {ConfigWrite[]} the writes, none when the import writes none of them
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
 * The names of a write, with the `${NAME}` of each filled as an import fills it.
 * @param {TenantNames} stored the names as the data writes them
 * @returns {{ names: string[]; unusable: string[]; labels: Map<string, string> }} the filled names and words
 */
function filled(stored: TenantNames): {
  names: string[];
  unusable: string[];
  labels: Map<string, string>;
} {
  const envs = state.getEnvs?.() ?? {};
  const fill = (text: string) =>
    text.replace(/\$\{([^}]*)\}/g, (placeholder, key) =>
      Object.hasOwn(envs, key) ? String(envs[key]) : placeholder
    );
  return {
    names: stored.names.map(fill),
    unusable: [],
    labels: new Map(
      [...(stored.labels ?? [])].map(([name, label]) => [
        fill(name),
        fill(label),
      ])
    ),
  };
}

/**
 * Asks before writes that replace one of these configurations, before the first of them is sent: with `-y` nothing is asked or
 * read, a dry run shows the plan of each, a terminal is asked once for each that deletes something, and without one the run
 * is refused, after each has said what it would delete, so that nobody gives `-y` having seen one of them only. What a write
 * sends is what is compared.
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
    const names = filled(entriesOf(write.config, write.data));
    const outcome = await guardOfReplacement(
      replacementOf(write.config, write),
      guard,
      async () => names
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
 * The guard of a push of one file that replaces a configuration (`push kba`, `push terms-and-conditions`): it asks about the
 * file as the push reads it, with its placeholders filled. A file that the push refuses by itself (it is not there, is no JSON
 * or holds another id) asks nothing, and a dry run says why.
 * @param {FileSetReader} reader the reader that the push is given
 * @param {string} path the path of the file in the file set
 * @param {ReplacedConfig} config the configuration that the file replaces
 * @param {ReplacementGuard} guard what the command line said
 * @returns {Promise<'go' | 'preview' | 'refused'>} `go` when the push may be made, `preview` for a dry run that found nothing wrong, `refused` when nothing is to be sent
 */
export async function guardOfConfigFile(
  reader: FileSetReader,
  path: string,
  config: ReplacedConfig,
  guard: ReplacementGuard
): Promise<'go' | 'preview' | 'refused'> {
  if (guard.yes && !guard.dryRun) return 'go';
  const id = configIdOf(config);
  let data: unknown;
  let problem: string | undefined;
  try {
    const text = await reader.readFile(path);
    if (text === undefined) {
      problem = `The file ${path} does not exist.`;
    } else {
      data = JSON.parse(frodo.utils.fillFileSetPlaceholders(String(text)));
      if (!isObject(data) || data._id !== id) {
        problem = `The file ${path} does not hold the id of this type, "${id}".`;
      }
    }
  } catch (error) {
    problem = `The file ${path} cannot be read: ${(error as Error).message}`;
  }
  if (problem) {
    // the push says why, and sends nothing
    if (!guard.dryRun) return 'go';
    printError(
      new Error(problem),
      `Error importing ${WORDS[kindOf(config)].noun}s`
    );
    return 'refused';
  }
  return guardOfConfigWrites(
    [{ config, data, source: `file ${path}`, inSource: 'in the file' }],
    guard
  );
}

/**
 * The `preflight` of a step of `push all-static` that pushes one file that replaces a configuration: asked before the first
 * step of the run writes.
 * @param {ReplacedConfig} config the configuration
 * @param {string} path the path of the file in the file set
 * @param {Pick<ReplacementGuard, 'yes'>} guard what the command line said
 * @returns {Promise<boolean>} true if the run may go on, false when nothing is to be sent (the reason is printed)
 */
export async function guardPushOfConfigFile(
  config: ReplacedConfig,
  path: string,
  guard: Pick<ReplacementGuard, 'yes'>
): Promise<boolean> {
  const reader = fsFileSetReader(frodo.utils.getWorkingDirectory());
  return (await guardOfConfigFile(reader, path, config, guard)) !== 'refused';
}

/**
 * What `push all-static --dry-run` shows for such a step.
 * @param {ReplacedConfig} config the configuration
 * @param {string} path the path of the file in the file set
 * @returns {Promise<boolean>} true when the plan was shown, false when the file cannot be used (the reason is printed)
 */
export async function previewPushOfConfigFile(
  config: ReplacedConfig,
  path: string
): Promise<boolean> {
  const reader = fsFileSetReader(frodo.utils.getWorkingDirectory());
  return (
    (await guardOfConfigFile(reader, path, config, { dryRun: true })) ===
    'preview'
  );
}

/**
 * What an import asks before it sends anything, given the configuration objects that it is about to write, by id, where they
 * come from, and the workflows that it imports. `refused`: nothing is to be sent and the command fails (the reason is
 * printed). `preview`: a dry run, which sends nothing.
 */
export type ImportGate = (
  entities: Record<string, unknown>,
  from: ReplacementSource,
  workflows?: WorkflowImport[]
) => Promise<'go' | 'preview' | 'refused'>;

/**
 * The gate of an import that asks only before it deletes: see `guardOfConfigWrites`, and `guardOfFormAssignments` for the
 * request form assignments that the import of workflows removes. Without a terminal both say what they would delete.
 * @param {ReplacementGuard} guard what the command line said
 * @returns {ImportGate} the gate
 */
export const deletionGate =
  (guard: ReplacementGuard): ImportGate =>
  async (entities, from, workflows) => {
    const configs = await guardOfConfigWrites(
      configWritesOf(entities, from),
      guard
    );
    if (!workflows || (configs === 'refused' && canPrompt())) return configs;
    const assignments = await guardOfFormAssignments(
      workflows,
      guard,
      from.source
    );
    return configs === 'refused' ? configs : assignments;
  };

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
