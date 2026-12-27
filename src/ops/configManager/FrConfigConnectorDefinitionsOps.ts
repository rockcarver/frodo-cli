import {
  frodo,
  type ConnectorReference,
  type ConnectorSkeleton,
  type PullResult,
} from '@rockcarver/frodo-lib';
import { nameInFolder } from '../../utils/ConfigTreePath';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import {
  reasonOf,
  unreadableSources,
} from '../../utils/operation/ReferenceDelete';
import { OperationRun } from '../../utils/OperationRun';
import {
  isPlainName,
  PLAIN_NAME_RULE,
  printable,
  shownId,
} from '../../utils/PlainName';
import type { ApplicationLayoutDecision } from '../../utils/settings/TreeLayout';
import { printError, printMessage } from '../../utils/terminal/Console';
import {
  ownedObjectMessage,
  OwnedObjects,
  skipsOwnedObjects,
} from '../ApplicationOwnedObjects';
import { pullToFolder, pushIntoFolder, pushSurroundings } from '../FileSetRuns';
import {
  idOfPulledFile,
  nothingSeenOfFiles,
  readerOfFiles,
  withoutEmptyFolders,
} from '../FlatFileNarrowing';
import { findingsOfId, keepingAll, readSelection } from '../ListSelection';
import {
  leftAloneWords,
  withoutNotOfType,
  type JsonObject,
} from '../ObjectFolderNarrowing';
import { nothingSeenOfSelection } from '../SelectedObjects';

const { getWorkingDirectory } = frodo.utils;

const { readConnectors, deleteConnector, findConnectorReferences } =
  frodo.idm.connector;

/** The prefix of the id of a connector definition in the configuration of IDM. */
const CONNECTOR_PREFIX = 'provisioner.openicf/';

/** The folder of the connector definitions in the file set of the library. */
const CONNECTORS_FOLDER = 'sync/connectors';

/** The id of the connector definition that a name stands for: `provisioner.openicf/zion`. */
const idOfConnector = (name: string): string => `${CONNECTOR_PREFIX}${name}`;

/**
 * The connector definitions: pull, push and delete.
 *
 * The pull and the push of the connector definitions are the library's file-set functions
 * (`pullConnectorDefinitionsConfig`, `pushConnectorDefinitionsConfig`), run through `pullToFolder` and `pushIntoFolder` of
 * `src/ops/FileSetRuns.ts`, as the steps of the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below stay as thin functions of this file, with the
 * names and the arguments that the two commands and the steps of `pull all`, `pull all-static` and `push all-static` call, for
 * two reasons: the file holds the delete, which is not a file-set function and stays; and a tree that keeps what an application
 * owns in the folder of the application leaves the connector definitions that an application owns to `pull apps` and
 * `push apps`, which only the CLI knows. The library takes the connector that is named (`select`), so the CLI only reads its
 * answer (`src/ops/ListSelection.ts`); it refuses the two files of one id that a push names, which the library would not do for
 * a file that it cannot read.
 */

/**
 * What a pull gave, without the connector definitions that an application owns: each is named and left out, with the findings
 * about it.
 * @param {PullResult} pulled what the library gave
 * @param {OwnedObjects} owned who owns what
 * @returns {{ pulled: PullResult; skipped: number }} the set without them, and how many were left out
 */
function withoutOwnedConnectors(
  pulled: PullResult,
  owned: OwnedObjects
): { pulled: PullResult; skipped: number } {
  const ownedIds = new Set<string>();
  for (const file of pulled.fileSet.files) {
    const id = idOfPulledFile(file);
    const connectorName = id?.split('/')[1];
    if (id === undefined || !connectorName) continue;
    const owners = owned.ownersInAnyRealm('connector', connectorName);
    if (owners.length === 0) continue;
    printMessage(
      ownedObjectMessage('connector', connectorName, owners, true),
      'info'
    );
    ownedIds.add(id);
  }
  if (ownedIds.size === 0) return { pulled, skipped: 0 };
  return {
    pulled: {
      fileSet: {
        files: pulled.fileSet.files.filter(
          (file) => !ownedIds.has(idOfPulledFile(file) ?? '')
        ),
        ownedFolders: pulled.fileSet.ownedFolders,
      },
      findings: pulled.findings.filter(
        (finding) => !ownedIds.has(finding.id ?? '')
      ),
    },
    skipped: ownedIds.size,
  };
}

/**
 * The choice of a push in a tree that keeps what an application owns in the folder of the application: every file is listed
 * but the file of a connector that an application owns, which is named and left to `push apps`. With a name, only the files of
 * the named connector are looked at (`found` tells that a file holds it).
 * @param {OwnedObjects} owned who owns what
 * @param {string | undefined} name the name of the connector that was named
 * @param {(connector: JsonObject) => boolean} isNamed whether a file holds the named connector
 * @returns {(connector: JsonObject) => { keep: boolean; found: boolean }} the choice
 */
function withoutOwnedFiles(
  owned: OwnedObjects,
  name: string | undefined,
  isNamed: (connector: JsonObject) => boolean
): (connector: JsonObject) => { keep: boolean; found: boolean } {
  return (connector) => {
    if (name && !isNamed(connector)) return { keep: true, found: false };
    const id = typeof connector._id === 'string' ? connector._id : '';
    const connectorName = id.split('/')[1];
    const owners = connectorName
      ? owned.ownersInAnyRealm('connector', connectorName)
      : [];
    if (owners.length === 0) return { keep: true, found: !!name };
    printMessage(
      ownedObjectMessage('connector', connectorName, owners, true, 'pushed'),
      'info'
    );
    return { keep: false, found: !!name };
  };
}

/**
 * Export connector in fr-config manager format: one file for each connector definition, `sync/connectors/<name>.json`.
 * Every connector is one operation of an {@link OperationRun}: a connector whose file cannot be
 * written is printed and named in one summary, and the others are still written. A failure to read
 * the connectors, or a named connector that does not exist, ends the command whatever
 * `--allow-failures` says.
 * In a tree that uses the application layout (decision record 0042) a connector that an
 * application owns is not exported here: `pull apps` writes it into the folder of the
 * application. It is named and skipped, which is not a failure. Connectors belong to the tenant,
 * not to a realm, so the applications of every realm are asked; if they cannot be read the
 * command fails.
 * @param {string} name The connector name
 * @param {boolean} allowFailures true to report connectors that could not be exported but still succeed. Default: false
 * @param {ApplicationLayoutDecision} layout The layout of the tree, when `pull all` has decided it before its first step; default: read from the marker of the tree
 * @returns {Promise<boolean>} True if successful, false otherwise
 */
export async function configManagerExportConnectorDefinitions(
  name?: string,
  allowFailures: boolean = false,
  layout?: ApplicationLayoutDecision
): Promise<boolean> {
  let owned: OwnedObjects | undefined;
  try {
    owned = skipsOwnedObjects(layout) ? new OwnedObjects() : undefined;
    if (owned) await owned.loadAllRealms();
  } catch (error) {
    printError(error, `Error pulling connector${name ? ` ${name}` : 's'}`);
    return false;
  }
  let named = true;
  let skipped = 0;
  let written = 0;
  const succeeded = await pullToFolder(
    async () => {
      let pulled = withoutNotOfType(
        await frodo.idm.connector.pullConnectorDefinitionsConfig(
          name ? { name } : undefined
        )
      );
      if (name) {
        pulled = findingsOfId(pulled, idOfConnector(name));
        named = pulled.fileSet.files.length + pulled.findings.length > 0;
      }
      if (owned) {
        const without = withoutOwnedConnectors(pulled, owned);
        pulled = without.pulled;
        skipped = without.skipped;
      }
      pulled = withoutEmptyFolders(pulled);
      written = pulled.fileSet.files.length;
      return pulled;
    },
    'connector definitions',
    { unit: 'connector', allowFailures: allowFailures && !name }
  );
  if (!named) {
    printMessage(`Connector definition '${name}' not found.`, 'error');
    return false;
  }
  if (succeeded && !name && written === 0 && skipped === 0) {
    printMessage('No connector definitions found to export.', 'info');
  }
  return succeeded;
}

/**
 * Import connectors in fr-config-manager format: the `.json` files of the folder `sync/connectors`.
 * Every connector is one operation: a file that cannot be read is printed and named in the one
 * summary, and the connectors of the other files are still imported. The connectors that the
 * library cannot import are named in the summary too. A folder without connector files, and a
 * named connector without a file, end the command whatever `--allow-failures` says.
 * In a tree that uses the application layout (decision record 0042) a connector that an
 * application owns is not imported here: `push apps` imports it from the folder of the
 * application. A connector file that an application folder of any realm owns is named and skipped,
 * which is not a failure, and no file of the tree is changed. Connectors belong to the tenant, not
 * to a realm, so the application folders of every realm are asked; if one cannot be read the
 * command fails and nothing is imported.
 * @param {string} name optional name of connector definition to import
 * @param {boolean} allowFailures true to report connectors that could not be imported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportConnectors(
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const what = `connector${name ? ` ${name}` : 's'}`;
  let owned: OwnedObjects | undefined;
  try {
    // `.` and `..` name no connector: the words of a pull
    if (name) nameInFolder(name);
    owned = skipsOwnedObjects() ? new OwnedObjects() : undefined;
    owned?.loadAllRealmsOfTree(getWorkingDirectory());
  } catch (error) {
    printError(error, `Error pushing ${what}`);
    return false;
  }
  const run = new OperationRun({
    unit: 'connector',
    allowFailures: allowFailures && !name,
  });
  const selection = nothingSeenOfSelection();
  const seen = { ...nothingSeenOfFiles(), ...selection };
  const connectorDir = `${getWorkingDirectory()}/${CONNECTORS_FOLDER}`;
  const isNamed = (connector: JsonObject): boolean =>
    connector._id === idOfConnector(name);
  const leftOut: string[] = [];
  let missing = false;
  const succeeded = await pushIntoFolder(
    async (reader) => {
      const files = readerOfFiles(
        reader,
        CONNECTORS_FOLDER,
        owned
          ? withoutOwnedFiles(owned, name, isNamed)
          : name
            ? keepingAll(isNamed)
            : undefined,
        seen,
        pushSurroundings().fill,
        {
          // in a tree with applications the reader leaves the broken neighbours of a named connector alone itself: the library
          // never sees the named one when an application owns it
          named: owned !== undefined && name !== undefined,
          ...(name ? { refusesSharedId: isNamed } : {}),
        }
      );
      if (!name) {
        return frodo.idm.connector.pushConnectorDefinitionsConfig(files);
      }
      const selected = readSelection(
        await frodo.idm.connector.pushConnectorDefinitionsConfig(files, {
          name,
        }),
        selection
      );
      leftOut.push(...selected.leftOut);
      missing = selected.missing;
      return selected.outcomes;
    },
    'connector definitions',
    run
  );
  if (succeeded === undefined) return false;
  for (const left of [...seen.leftOut, ...leftOut]) {
    printMessage(
      leftAloneWords(printable(left), 'connector definition'),
      'warn'
    );
  }
  if (seen.folderMissing) {
    printMessage(
      `No connector definition folder found: ${connectorDir} does not exist.`,
      'error'
    );
    return false;
  }
  // a file that could not be read may have been the named one: its failure says so
  // (`seen.found`: an application owns the named connector, so the library was never given its file)
  if (missing && !seen.found && !run.hasFailures) {
    printMessage(
      `Connector definition '${name}' not found: no file in ${connectorDir} holds the _id '${idOfConnector(name)}'.`,
      'error'
    );
    return false;
  }
  if (!name && seen.files === 0) {
    printMessage(
      `No connector definition files found in ${connectorDir}.`,
      'error'
    );
    return false;
  }
  return run.finish();
}

/** Why a listed id that is not a plain name counts as a failed delete, in the dry run and in the real run. */
const NOT_PLAIN_REASON = 'its id is not a plain name';

/** What a delete of connector definitions needs to know besides the id, the dry run and `--allow-failures`. */
export type DeleteConnectorDefinitionsOptions = {
  /** For a delete of all, why a connector is kept (a preset): it is named and not deleted. */
  keep?: KeepRule;
  /** Delete a named connector definition although other objects still name it. Nothing but the connector definition is changed. */
  force?: boolean;
  /** With `dryRun`: the dry run is the plan that is shown before a question, so its text says plan and not dry run. */
  plan?: boolean;
  /**
   * Delete the mappings of each connector definition with it. A mapping that names the connector
   * definition then does not hold the delete back; every other holder still does. What names those
   * mappings is not looked up.
   */
  deep?: boolean;
};

/** The most holders that the plan of a delete of all connector definitions lists for one connector definition. */
const MOST_HOLDERS_LISTED = 20;

/** What a source of the lookup is called when it could not be read. */
const SOURCE_LABELS: Record<ConnectorReference['source'], string> = {
  mapping: 'mappings',
  application: 'applications',
  schedule: 'schedules',
  'authentication-module': 'authentication modules',
};

/**
 * What one holder is, for a message: the type of holder, its name or id and the
 * field that holds the name of the connector definition.
 * @param {ConnectorReference} reference the holder, as the library found it
 * @returns {string} the holder as one phrase
 */
function describeHolder(reference: ConnectorReference): string {
  switch (reference.source) {
    case 'mapping':
      return `mapping '${reference.name ?? reference.id}' (${reference.from})`;
    case 'application':
      return `application '${reference.name ?? reference.id}'${reference.realm ? ` of realm '${reference.realm}'` : ''} (${reference.from})`;
    case 'schedule':
      return `schedule '${reference.id}' (${reference.from})`;
    case 'authentication-module':
      return `authentication module '${reference.id}' (${reference.from})`;
    default:
      return `'${(reference as ConnectorReference).id}' (${(reference as ConnectorReference).from})`;
  }
}

/** One line for a holder: what it is, and how much it depends on the connector definition (the library's flag). */
function holderLine(reference: ConnectorReference): string {
  return `${describeHolder(reference)}, ${reference.dependency}`;
}

/** What still names the connector definition, one line each, for a message. */
function namedByLines(references: ConnectorReference[]): string[] {
  return references.map((reference) => `  - ${holderLine(reference)}`);
}

/**
 * Asks the library what names a connector definition. A lookup that cannot read
 * every source fails closed (it never answers from a part of the sources), and
 * so does this.
 * @param {string} connectorId the connector definition, without the type prefix
 * @returns {Promise<{ references?: ConnectorReference[]; unreadable?: string[] }>} the references, or one line for each source that could not be read
 */
async function lookUpReferences(
  connectorId: string
): Promise<{ references?: ConnectorReference[]; unreadable?: string[] }> {
  try {
    return { references: await findConnectorReferences(connectorId) };
  } catch (error) {
    return { unreadable: unreadableSources(error) };
  }
}

/**
 * The lines of the plan of a delete of one connector definition, before it is
 * deleted.
 * @param {string} connectorId the connector definition
 * @param {ConnectorReference[]} references what still names it (only with `--force` is there any)
 * @param {boolean} lookupFailed true if not every source could be read
 * @param {boolean} asPlan true for the plan shown before a question, false for a dry run
 * @param {ConnectorReference[]} ownMappings the mappings that are deleted with it (only when they are deleted too)
 * @returns {string[]} the lines
 */
function namedPlanLines(
  connectorId: string,
  references: ConnectorReference[],
  lookupFailed: boolean,
  asPlan: boolean,
  ownMappings: ConnectorReference[] = []
): string[] {
  const lines = [
    asPlan
      ? `Plan: connector definition '${printable(connectorId)}' would be deleted.`
      : `Dry run: would delete connector definition '${printable(connectorId)}'.`,
  ];
  if (ownMappings.length > 0) {
    lines.push(
      '  These mappings of the connector definition would be deleted with it:',
      ...ownMappings.map((reference) => `    - ${holderLine(reference)}`),
      '  What names those mappings is not looked up.'
    );
  }
  if (references.length > 0) {
    lines.push(
      '  Leave these alone, they would name a connector definition that does not exist afterwards:',
      ...references.map((reference) => `    - ${holderLine(reference)}`)
    );
  }
  if (lookupFailed) {
    // an empty list is not "nothing names it": the sources could not all be read
    lines.push(
      '  What else names the connector definition is not known: not every source could be read.'
    );
  } else if (references.length === 0) {
    lines.push(
      ownMappings.length > 0
        ? '  Nothing else names the connector definition.'
        : '  Nothing else names the connector definition, and nothing else is changed.'
    );
  }
  return lines;
}

/** What a lookup for all the connector definitions found, and what it could not read. */
type BulkLookup = {
  /** The holders of each connector definition, by id. */
  references: Record<string, ConnectorReference[]>;
  /** The sources that could not be read, by the name they are called in a message. */
  unreadable: string[];
  /** Why the lookup could not be made at all, if it could not. */
  failed?: string;
};

/**
 * Asks the library once what names all of these connector definitions: the same
 * reads answer every id. A source that cannot be read does not fail the lookup,
 * it is named in `unreadable`, and a plan that is shown is not refused for it.
 * @param {string[]} connectorIds the connector definitions
 * @returns {Promise<BulkLookup>} the holders and what could not be read
 */
async function lookUpAllReferences(
  connectorIds: string[]
): Promise<BulkLookup> {
  try {
    const found = await findConnectorReferences(connectorIds);
    return {
      references: found.references,
      unreadable: found.unreadable.map((source) => SOURCE_LABELS[source]),
    };
  } catch (error) {
    return { references: {}, unreadable: [], failed: reasonOf(error) };
  }
}

/**
 * The lines of the plan of a delete of all connector definitions: which would
 * be deleted and what names them. Nothing is refused here: a delete of all
 * goes ahead, and says so.
 * @param {string[]} connectorIds the connector definitions that would be deleted
 * @param {BulkLookup} lookup what names them
 * @param {boolean} asPlan true for the plan shown before a question, false for a dry run
 * @param {boolean} deep true if the mappings of each are deleted with it: they are not listed as holders
 * @returns {string[]} the lines
 */
function bulkPlanLines(
  connectorIds: string[],
  lookup: BulkLookup,
  asPlan: boolean,
  deep: boolean = false
): string[] {
  const count = connectorIds.length;
  const what =
    count === 1
      ? `The one connector definition would be deleted: ${printable(connectorIds[0])}.`
      : `All ${count} connector definitions would be deleted: ${connectorIds.map(printable).join(', ')}.`;
  const lines = [
    asPlan ? `Plan: ${what}` : `Dry run: nothing is deleted. ${what}`,
  ];
  // the mappings that are deleted with a connector definition do not name it in a way that matters
  const holdersOf = (id: string) =>
    (lookup.references[id] ?? []).filter(
      (reference) => !deep || reference.source !== 'mapping'
    );
  if (deep) {
    lines.push(
      '  The mappings of each connector definition would be deleted with it, and what names those mappings is not looked up.'
    );
  }
  const named = connectorIds.filter((id) => holdersOf(id).length > 0);
  if (named.length > 0) {
    lines.push(
      `  ${named.length} of them ${named.length === 1 ? 'is' : 'are'} named by other objects. Those objects are not changed, and they would name connector definitions that do not exist afterwards:`
    );
    for (const id of named) {
      const holders = holdersOf(id);
      for (const reference of holders.slice(0, MOST_HOLDERS_LISTED)) {
        lines.push(`    - ${printable(id)}: ${holderLine(reference)}`);
      }
      if (holders.length > MOST_HOLDERS_LISTED) {
        lines.push(
          `    - ${printable(id)}: and ${holders.length - MOST_HOLDERS_LISTED} more`
        );
      }
    }
  }
  if (lookup.failed !== undefined) {
    lines.push(
      `  What names them could not be looked up (${lookup.failed}), so this list of objects is not complete.`
    );
  } else if (lookup.unreadable.length > 0) {
    lines.push(
      `  These could not be read, so this list of objects is not complete: ${lookup.unreadable.join(', ')}.`
    );
  } else if (named.length === 0) {
    lines.push('  No other object names them.');
  }
  return lines;
}

/**
 * Delete one connector definition by id, or delete all connector definitions.
 *
 * A named connector definition is looked up in the list of the connector
 * definitions of the tenant (an exact, case-sensitive match) and the listed id is
 * what is deleted: the id of the command line is never put into a request, so it
 * cannot be anything but an id. Before it is deleted, the library is asked what
 * still names it: a mapping, an application, a schedule or an authentication
 * module. Anything that does stops the delete, until `force` is given; then the
 * connector definition is deleted and nothing else is changed, every holder is
 * left as it is and listed. A source that cannot be read stops it too, and
 * `force` goes on after saying that it was not checked.
 *
 * Deleting all connector definitions does not look at what names them and never
 * refuses; only a plan (`dryRun`) looks, once for all of them, and lists the
 * holders. A dry run reads and writes nothing else, and says how a real run
 * would end: a listed id that is not a plain name is a failed delete there, so
 * it is a failure of the dry run too, which `allowFailures` forgives as it does
 * a real run. The plan that is shown before a question fails for it whatever
 * `allowFailures` says, so that nothing is asked.
 * @param {string} id Exact id of the connector definition, without the type prefix. An empty id is an error, never "all". Omit it to delete all.
 * @param {boolean} dryRun Show what would be done without doing any of it.
 * @param {boolean} allowFailures Keep the result true when a deletion failed. Neither a named connector definition that does not exist, nor a refusal because something still names it, is a failure that it can turn into success.
 * @param {DeleteConnectorDefinitionsOptions} options `force`, for a named delete, `plan`, and `deep`.
 * @returns {Promise<boolean>} False if the id is refused, the connector definitions cannot be read, a named connector definition does not exist or is still named (or cannot be checked) and `force` was not given, or, unless failures are allowed, a deletion failed, or a dry run of a delete of all lists an id that is not a plain name (a plan before a question lists one: also with failures allowed). Nothing to delete is a success.
 */
export async function configManagerDeleteConnectorDefinitions(
  id?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  {
    force = false,
    plan = false,
    deep = false,
    keep,
  }: DeleteConnectorDefinitionsOptions = {}
): Promise<boolean> {
  // "not given" and "given but empty" are different: an empty id must never
  // select every connector definition
  if (id !== undefined && id.trim() === '') {
    printMessage(
      'The connector definition id (-i) must not be empty. To delete all connector definitions, use -a.',
      'error'
    );
    return false;
  }
  let connectors: ConnectorSkeleton[];
  try {
    connectors = await readConnectors();
  } catch (error) {
    printError(error, 'Error reading the connector definitions');
    return false;
  }
  if (id !== undefined) {
    return deleteNamedConnectorDefinition(
      id,
      connectors,
      dryRun,
      allowFailures,
      force,
      plan,
      deep
    );
  }
  return deleteAllConnectorDefinitions(
    withoutKept(connectors, 'connector', keep, (connector) => ({
      id: String(connector._id).slice(CONNECTOR_PREFIX.length),
    })),
    dryRun,
    allowFailures,
    plan,
    deep
  );
}

/**
 * Deletes one connector definition; with `deep` its mappings go first. Without `deep` the library
 * is called with the id alone.
 * @param {string} target the id of the connector definition, without the type prefix
 * @param {boolean} deep true to delete the mappings of the connector definition too
 * @returns {Promise<unknown>} what the library answers
 */
function removeConnectorDefinition(
  target: string,
  deep: boolean
): Promise<unknown> {
  return deep ? deleteConnector(target, true) : deleteConnector(target);
}

/**
 * Delete one connector definition. See {@link configManagerDeleteConnectorDefinitions}.
 * @param {string} id the id of the command line
 * @param {ConnectorSkeleton[]} connectors the connector definitions of the tenant
 * @param {boolean} dryRun show what would be done
 * @param {boolean} allowFailures keep the result true when the delete failed
 * @param {boolean} force go ahead although something names the connector definition
 * @param {boolean} asPlan the dry run is the plan shown before a question
 * @param {boolean} deep delete the mappings of the connector definition with it
 * @returns {Promise<boolean>} true if the command succeeded
 */
async function deleteNamedConnectorDefinition(
  id: string,
  connectors: ConnectorSkeleton[],
  dryRun: boolean,
  allowFailures: boolean,
  force: boolean,
  asPlan: boolean,
  deep: boolean
): Promise<boolean> {
  const listed = connectors.find(
    (candidate) => candidate._id === `${CONNECTOR_PREFIX}${id}`
  );
  const { references, unreadable } = await lookUpReferences(id);

  if (!listed) {
    // a named connector definition that is not there is not an operation that
    // failed among others: it fails the command whatever --allow-failures says
    printMessage(`Connector definition '${printable(id)}' not found.`, 'error');
    if (references && references.length > 0) {
      printMessage(
        `Still named by:\n${namedByLines(references).join('\n')}`,
        'warn'
      );
    }
    return false;
  }
  // the listed id is what is deleted, never the text that was typed
  const target = listed._id.slice(CONNECTOR_PREFIX.length);
  if (!isPlainName(target)) {
    // the tenant lists an id that cannot be put into a path as it is: it would
    // name another object than the one that was listed
    printMessage(
      `Connector definition ${shownId(listed._id)} is listed with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`,
      'error'
    );
    return false;
  }

  if (unreadable) {
    printMessage(
      `Cannot tell what still names connector definition '${printable(target)}': these could not be read:\n${unreadable
        .map((line) => `  - ${line}`)
        .join('\n')}`,
      'error'
    );
    if (!force) {
      printMessage(
        'Nothing was deleted. --force deletes the connector definition without that check.',
        'error'
      );
      return false;
    }
    printMessage(
      `Because --force was given, the connector definition ${dryRun ? 'would be' : 'is'} deleted without that check.`,
      'warn'
    );
  }

  const every = references ?? [];
  // with deep the mappings of the connector definition go with it: they do not hold it back
  const ownMappings = deep
    ? every.filter((reference) => reference.source === 'mapping')
    : [];
  const found = deep
    ? every.filter((reference) => reference.source !== 'mapping')
    : every;
  if (found.length > 0 && !force) {
    // an application owns the connector definition that it names
    const owner = found.some((reference) => reference.source === 'application')
      ? '\nAn application owns the connector definition that it names: frodo app delete removes both.'
      : '';
    printMessage(
      `${dryRun ? 'Dry run: the delete would be refused. ' : ''}Connector definition '${printable(target)}' is still named by:\n${namedByLines(found).join('\n')}${owner}\nNothing was deleted. --force deletes it anyway: it deletes the connector definition and nothing else, every object above is left as it is and names a connector definition that does not exist afterwards.`,
      'error'
    );
    return false;
  }

  if (dryRun) {
    printMessage(
      namedPlanLines(
        target,
        found,
        unreadable !== undefined,
        asPlan,
        ownMappings
      ).join('\n')
    );
    return true;
  }

  const run = new OperationRun({ unit: 'connector', allowFailures });
  const deleted = await run.run(printable(target), async () => {
    await removeConnectorDefinition(target, deep);
    printMessage(`Deleted connector definition '${printable(target)}'.`);
  });
  if (deleted && found.length > 0) {
    printMessage(
      `Left alone, these now name a connector definition that does not exist:\n${namedByLines(found).join('\n')}`,
      'warn'
    );
  }
  return run.finish();
}

/**
 * Delete every connector definition, one operation each. See
 * {@link configManagerDeleteConnectorDefinitions}.
 * @param {ConnectorSkeleton[]} connectors the connector definitions of the tenant
 * @param {boolean} dryRun show what would be deleted
 * @param {boolean} allowFailures keep the result true when a deletion failed
 * @param {boolean} asPlan the dry run is the plan shown before a question
 * @param {boolean} deep delete the mappings of each connector definition with it
 * @returns {Promise<boolean>} true if the command succeeded
 */
async function deleteAllConnectorDefinitions(
  connectors: ConnectorSkeleton[],
  dryRun: boolean,
  allowFailures: boolean,
  asPlan: boolean,
  deep: boolean
): Promise<boolean> {
  // only what the library lists as a connector definition: an id that does not
  // start with the prefix is not one, and cutting the prefix off it would name
  // another object
  const listedIds = connectors
    .filter(
      (connector) =>
        typeof connector._id === 'string' &&
        connector._id.startsWith(CONNECTOR_PREFIX)
    )
    .map((connector) => connector._id);
  if (listedIds.length === 0) {
    printMessage('No connector definitions found to delete.', 'warn');
    return true;
  }
  // a listed id that is not a plain name is never sent to the tenant
  const isListedPlain = (id: string) =>
    isPlainName(id.slice(CONNECTOR_PREFIX.length));
  const connectorIds = listedIds
    .filter(isListedPlain)
    .map((id) => id.slice(CONNECTOR_PREFIX.length));
  const notPlain = listedIds.filter((id) => !isListedPlain(id));
  if (dryRun) {
    // the only place that looks at what names them: one lookup for all of them
    const lines =
      connectorIds.length > 0
        ? bulkPlanLines(
            connectorIds,
            await lookUpAllReferences(connectorIds),
            asPlan,
            deep
          )
        : [];
    if (notPlain.length > 0) {
      lines.push(
        `  These listed ids are not plain names (${PLAIN_NAME_RULE}). No request would be sent for them, and each would count as a failed delete: ${notPlain.map(shownId).join(', ')}.`
      );
    }
    printMessage(lines.join('\n'));
    // a plan without a failure is followed by the question
    if (asPlan && notPlain.length === 0) return true;
    // a dry run says how a real run would end: a listed id that is not a plain
    // name is a failed delete there, so it is one here
    const run = new OperationRun({
      unit: 'connector',
      allowFailures: allowFailures && !asPlan,
    });
    connectorIds.forEach(() => run.recordSuccess());
    for (const listedId of notPlain) {
      run.recordFailure(shownId(listedId), NOT_PLAIN_REASON);
    }
    const ended = run.finish();
    if (!asPlan) return ended;
    // a plan with a failure asks nothing
    // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md,
    // a plan never asks over a list it could not complete), as the deletes of all services and of all CORS
    // configurations do: the user is told why and what is left
    printMessage(
      `Nothing was asked and nothing was deleted: a delete of all connectors stops at a plan with ids that are not plain names (${notPlain.map(shownId).join(', ')}). With -y the other connectors are deleted and the ones named here count as failed; with -i one connector is deleted.`,
      'error'
    );
    return false;
  }
  const run = new OperationRun({ unit: 'connector', allowFailures });
  for (const listedId of listedIds) {
    if (!isListedPlain(listedId)) {
      printMessage(
        `Connector definition ${shownId(listedId)} is listed with an id that is not a plain name (${PLAIN_NAME_RULE}): it is not deleted, and no request was sent for it.`,
        'error'
      );
      run.recordFailure(shownId(listedId), NOT_PLAIN_REASON);
      continue;
    }
    const connectorId = listedId.slice(CONNECTOR_PREFIX.length);
    await run.run(printable(connectorId), async () => {
      await removeConnectorDefinition(connectorId, deep);
      printMessage(`Deleted connector definition '${printable(connectorId)}'.`);
    });
  }
  return run.finish();
}
