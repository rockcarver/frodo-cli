import fs from 'fs';
import path from 'path';
import {
  frodo,
  FrodoError,
  state,
  type CircleOfTrustSkeleton,
  type CirclesOfTrustExportInterface,
} from '@rockcarver/frodo-lib';
import c from '../utils/ColorTheme';
import {
  createProgressIndicator,
  createTable,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
} from '../utils/Console';
import { causeOf } from '../utils/ErrorCause';
import { importItemsOfFile } from '../utils/ImportItems';
import { ALLOW_FAILURES_OPTION, OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';

const {
  getRealmName,
  getTypedFilename,
  saveJsonToFile,
  titleCase,
  getFilePath,
  getWorkingDirectory,
} = frodo.utils;
const {
  readCirclesOfTrust,
  exportCircleOfTrust,
  exportCirclesOfTrust,
  importCircleOfTrust,
  importCirclesOfTrust,
  importFirstCircleOfTrust,
} = frodo.saml2.circlesOfTrust;

/**
 * Get a one-line description of the circle of trust object
 * @param {CircleOfTrustSkeleton} cotObj circle of trust object to describe
 * @returns {string} a one-line description
 */
export function getOneLineDescription(cotObj: CircleOfTrustSkeleton): string {
  const description = `[${c.heading(cotObj._id)}]`;
  return description;
}

/**
 * Get markdown table header
 * @returns {string} markdown table header
 */
export function getTableHeaderMd(): string {
  let markdown = '';
  markdown += '| Name/Id | Status | Trusted Providers |\n';
  markdown += '| ------- | ------ | ----------------- |';
  return markdown;
}

/**
 * Get a table-row of the circle of trust in markdown
 * @param {SocialIdpSkeleton} cotObj circle of trust object to describe
 * @returns {string} a table-row of the circle of trust in markdown
 */
export function getTableRowMd(cotObj: CircleOfTrustSkeleton): string {
  const row = `| ${cotObj._id} | ${
    cotObj.status === 'active'
      ? ':white_check_mark: `active`'
      : ':o: `inactive`'
  } | ${cotObj.trustedProviders
    .map((provider) => provider.split('|')[0])
    .join('<br>')} |`;
  return row;
}

/**
 * List entity providers
 * @param {String} long Long list format with details
 */
export async function listCirclesOfTrust(
  long: boolean = false
): Promise<boolean> {
  let cotList;
  try {
    cotList = await readCirclesOfTrust();
    cotList.sort((a, b) => a._id.localeCompare(b._id));
    if (!long) {
      cotList.forEach((cot) => {
        printMessage(`${cot._id}`, 'data');
      });
      return true;
    } else {
      const table = createTable([
        c.heading('Name'),
        c.heading('Description'),
        c.heading('Status'),
        c.heading('Trusted Providers'),
      ]);
      cotList.forEach((cot) => {
        table.push([
          cot._id,
          cot.description,
          cot.status,
          cot.trustedProviders
            .map((provider) => provider.split('|')[0])
            .join('\n'),
        ]);
      });
      printMessage(table.toString(), 'data');
      return true;
    }
  } catch (error) {
    printError(error);
  }
  return false;
}

/**
 * Export a single circle of trust to file
 * @param {String} cotId circle of trust id/name
 * @param {String} file Optional filename
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 */
export async function exportCircleOfTrustToFile(
  cotId: string,
  file: string = null,
  includeMeta: boolean = true
): Promise<boolean> {
  debugMessage(`cli.CirclesOfTrustOps.exportCircleOfTrustToFile: begin`);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Exporting ${cotId}...`
  );
  try {
    let fileName = getTypedFilename(cotId, 'cot.saml');
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    const exportData = await exportCircleOfTrust(cotId);
    saveJsonToFile(exportData, filePath, includeMeta);
    stopProgressIndicator(
      indicatorId,
      `Exported ${cotId} to ${filePath}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(indicatorId, `Error exporting ${cotId}`, 'fail');
    printError(error);
  }
  debugMessage(`cli.CirclesOfTrustOps.exportCircleOfTrustToFile: end`);
  return false;
}

/**
 * Export all circles of trust to one file
 * One operation: if reading or saving fails there is no file and the command fails (`--allow-failures` does not
 * apply to a file that does not exist).
 * @param {String} file Optional filename
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 */
export async function exportCirclesOfTrustToFile(
  file: string = null,
  includeMeta: boolean = true
): Promise<boolean> {
  debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFile: begin`);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Exporting all circles of trust...`
  );
  try {
    let fileName = getTypedFilename(
      `all${titleCase(getRealmName(state.getRealm()))}CirclesOfTrust`,
      'cot.saml'
    );
    if (file) {
      fileName = file;
    }
    const filePath = getFilePath(fileName, true);
    const exportData = await exportCirclesOfTrust();
    saveJsonToFile(exportData, filePath, includeMeta);
    stopProgressIndicator(
      indicatorId,
      `Exported all circles of trust to ${filePath}.`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting circles of trust`,
      'fail'
    );
    printError(error);
  }
  debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFile: end`);
  return false;
}

/**
 * Export all circles of trust to separate files
 * Every circle of trust is exported on its own: one that cannot be exported or saved does not stop the others, one
 * summary names the ones that could not be, and a failure to read the circles of trust ends the command whatever
 * `--allow-failures` says.
 * @param {boolean} includeMeta true to include metadata, false otherwise. Default: true
 * @param {boolean} allowFailures true to report circles of trust that could not be exported but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function exportCirclesOfTrustToFiles(
  includeMeta: boolean = true,
  allowFailures = false
): Promise<boolean> {
  debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFiles: begin`);
  let indicatorId: string;
  try {
    const cots: CircleOfTrustSkeleton[] = await readCirclesOfTrust();
    indicatorId = createProgressIndicator(
      'determinate',
      cots.length,
      'Exporting circles of trust...'
    );
    const run = new OperationRun({ unit: 'trust circle', allowFailures });
    for (const cot of cots) {
      await run.run(cot._id, async () => {
        try {
          const file = getTypedFilename(cot._id, 'cot.saml');
          const exportData: CirclesOfTrustExportInterface =
            await exportCircleOfTrust(cot._id);
          saveJsonToFile(exportData, getFilePath(file, true), includeMeta);
          updateProgressIndicator(indicatorId, `Exported ${cot.name}.`);
        } catch (error) {
          updateProgressIndicator(indicatorId, `Error exporting ${cot.name}.`);
          throw error;
        }
      });
    }
    stopProgressIndicator(
      indicatorId,
      run.hasFailures
        ? `Some circles of trust could not be exported.`
        : `Export complete.`,
      run.hasFailures ? 'fail' : 'success'
    );
    debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFiles: end`);
    return run.finish();
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error exporting circles of trust`,
      'fail'
    );
    printError(error);
  }
  debugMessage(`cli.CirclesOfTrustOps.exportCirclesOfTrustToFiles: end`);
  return false;
}

/**
 * Import a SAML circle of trust by id/name from file
 * @param {String} cotId Circle of trust id/name
 * @param {String} file Import file name
 */
export async function importCircleOfTrustFromFile(
  cotId: string,
  file: string
): Promise<boolean> {
  const filePath = getFilePath(file);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing circle of trust ${cotId} from ${filePath}...`
  );
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const fileData = JSON.parse(data);
    await importCircleOfTrust(cotId, fileData);
    stopProgressIndicator(
      indicatorId,
      `Imported circle of trust ${cotId}`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing circle of trust ${cotId}`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import first SAML circle of trust from file
 * @param {String} file Import file name
 */
export async function importFirstCircleOfTrustFromFile(
  file: string
): Promise<boolean> {
  const filePath = getFilePath(file);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing first circle of trust from ${filePath}...`
  );
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    const fileData = JSON.parse(data);
    await importFirstCircleOfTrust(fileData);
    stopProgressIndicator(
      indicatorId,
      `Imported first circle of trust`,
      'success'
    );
    return true;
  } catch (error) {
    stopProgressIndicator(
      indicatorId,
      `Error importing first circle of trust`,
      'fail'
    );
    printError(error);
  }
  return false;
}

/**
 * Import all SAML circles of trust from file
 * Every circle of trust in the file is tried: one that cannot be imported is printed and named in one
 * summary, and the others are still imported. A file that cannot be read or parsed ends the command
 * whatever `--allow-failures` says.
 * @param {String} file Import file name
 * @param {boolean} allowFailures true to report circles of trust that could not be imported but still succeed. Default: false
 */
export async function importCirclesOfTrustFromFile(
  file: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'trust circle', allowFailures });
  const filePath = getFilePath(file);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    `Importing circles of trust from ${filePath}...`
  );
  let fileData: CirclesOfTrustExportInterface;
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    fileData = JSON.parse(data);
  } catch (error) {
    // not an item failure: the file that was named cannot be read
    stopProgressIndicator(
      indicatorId,
      `Error importing circles of trust`,
      'fail'
    );
    printError(error);
    return false;
  }
  // the library throws one error for the circles of trust that failed and
  // names none of them (frodo-lib issue: the nested errors are dropped)
  await importItemsOfFile(run, fileData, {
    count: (data) => Object.keys(data.saml.cot).length,
    importItems: (data) => importCirclesOfTrust(data),
    fallbackName: file,
  });
  const outcome = run.finish();
  stopProgressIndicator(
    indicatorId,
    outcome ? `Imported circles of trust` : `Error importing circles of trust`,
    outcome ? 'success' : 'fail'
  );
  return outcome;
}

/**
 * Import all SAML circles of trust from all *.cot.saml.json files in the current directory
 * Every file is tried: a file that cannot be read, or a circle of trust in it that cannot be
 * imported, is printed and named in one summary, and the others are still imported. A directory
 * that cannot be read ends the command whatever `--allow-failures` says.
 * @param {boolean} allowFailures true to report circles of trust that could not be imported but still succeed. Default: false
 */
export async function importCirclesOfTrustFromFiles(
  allowFailures: boolean = false
): Promise<boolean> {
  const run = new OperationRun({ unit: 'trust circle', allowFailures });
  debugMessage(`cli.CirclesOfTrustOps.importCirclesOfTrustFromFiles: begin`);
  let files: string[];
  try {
    const names = fs.readdirSync(getWorkingDirectory());
    files = names
      .filter((name) => name.toLowerCase().endsWith('.cot.saml.json'))
      .map((name) => getFilePath(name));
  } catch (error) {
    printError(error);
    return false;
  }
  const indicatorId = createProgressIndicator(
    'determinate',
    files.length,
    'Importing circles of trust...'
  );
  for (const file of files) {
    let fileData: CirclesOfTrustExportInterface;
    try {
      fileData = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      printError(error);
      run.recordFailure(path.basename(file), error);
      updateProgressIndicator(
        indicatorId,
        `Error importing circles of trust from ${file}`
      );
      continue;
    }
    await importItemsOfFile(run, fileData, {
      count: (data) => Object.keys(data.saml.cot).length,
      importItems: (data) => importCirclesOfTrust(data),
      fallbackName: path.basename(file),
    });
    updateProgressIndicator(
      indicatorId,
      `Imported circles of trust from ${file}`
    );
  }
  const outcome = run.finish();
  stopProgressIndicator(
    indicatorId,
    outcome
      ? `Finished importing circles of trust from ${files.length} file(s).`
      : `Error importing circles of trust from files.`,
    outcome ? 'success' : 'fail'
  );
  debugMessage(`cli.CirclesOfTrustOps.importCirclesOfTrustFromFiles: end`);
  return outcome;
}

/** A circle of trust as the library lists it. */
type CircleOfTrust = Awaited<ReturnType<typeof readCirclesOfTrust>>[number];

/**
 * Which circles of trust `deleteCirclesOfTrust` selects: the one with this id,
 * or all of them. The two are spelled out so that a value that was dropped on
 * the way never reads as "all".
 */
export type CircleOfTrustDeleteSelector = { all: true } | { cotId: string };

/** What a plan, a dry run and a delete of a circle that lists providers say once about what that means. */
const PROVIDERS_NOTE =
  'Deleting a circle of trust does not delete the providers it lists. Without the circle there is no federation between them through it.';

/** The ending of what a circle lists for a SAML 2.0 entity provider: `<entity id>|saml2`. */
const SAML2_ENDING = '|saml2';

/**
 * The providers that a circle of trust lists, or undefined when the circle does
 * not say (no list, or a list that is not a list of texts): nobody can tell
 * then whether it lists any, so it is not deleted.
 * @param {CircleOfTrust} cot the circle of trust
 * @returns {string[] | undefined} the providers as the tenant lists them (`<entity id>|saml2`), or undefined
 */
function listedProviders(cot: CircleOfTrust): string[] | undefined {
  const listed: unknown = cot.trustedProviders;
  return Array.isArray(listed) &&
    listed.every((provider) => typeof provider === 'string')
    ? (listed as string[])
    : undefined;
}

/**
 * What a circle of trust lists, told apart by whether the provider is there:
 * the providers that still exist, and the entries that name a SAML entity
 * provider that the realm does not have any more. Only the first count: a circle
 * that lists none of them is deleted without `force`.
 */
type Listing = {
  existing: string[];
  dangling: string[];
  /** The part of `existing` that was not looked up, because it is not a SAML 2.0 entity provider. */
  unchecked: string[];
};

/**
 * Sorts what a circle of trust lists into the providers that exist and the
 * entries that do not. An entry `<entity id>|saml2` names a SAML 2.0 entity
 * provider and is dangling when the realm has no entity provider with that
 * entity id (compared exactly, blanks included). An entry with any other ending
 * (or none) names something that this command cannot look up, because it can
 * only look up SAML 2.0 entity providers, so it counts as a provider that
 * exists. Each is
 * written as the entity id a person knows it by: a trailing `|saml2` goes away
 * while any other ending stays. `saml cot list -l` cuts each provider at its
 * first `|` instead; the two differ only for an entity id that holds a `|` and
 * for a protocol other than SAML 2.0, and this command keeps the text that the
 * cut would lose because the ending says which protocol a provider speaks and
 * an id may hold a `|`.
 * @param {string[]} entries what the circle lists, as the tenant lists it
 * @param {ReadonlySet<string>} entityIds the entity ids of the SAML entity providers of the realm
 * @returns {Listing} the providers that exist and the entries that do not, written so that none can change what a terminal shows
 */
function sortListing(
  entries: string[],
  entityIds: ReadonlySet<string>
): Listing {
  const listing: Listing = { existing: [], dangling: [], unchecked: [] };
  for (const entry of entries) {
    const saml2 = entry.endsWith(SAML2_ENDING);
    // an entity id is compared as the tenant lists it, with its blanks
    const id = saml2 ? entry.slice(0, -SAML2_ENDING.length) : entry;
    // an entry that names nothing reads as empty, not as a blank
    const shown = printable(id) || '(empty entity id)';
    if (saml2 && !entityIds.has(id)) {
      listing.dangling.push(shown);
    } else {
      listing.existing.push(shown);
      if (!saml2) listing.unchecked.push(shown);
    }
  }
  return listing;
}

/**
 * The part of a line that names what a circle lists: the providers that exist
 * and the entries that name a provider that does not exist any more; empty when
 * it lists nothing.
 * @param {Listing | undefined} listing what the circle lists
 * @returns {string} the part of the line, with its leading blank
 */
function describeListing(listing: Listing | undefined): string {
  const parts: string[] = [];
  if (listing && listing.existing.length > 0) {
    parts.push(`trusted providers: ${listing.existing.join(', ')}`);
  }
  if (listing && listing.dangling.length > 0) {
    parts.push(
      `trusted providers that do not exist: ${listing.dangling.join(', ')}`
    );
  }
  return parts.length > 0 ? ` (${parts.join('; ')})` : '';
}

/** A circle of trust and what it lists; the listing is undefined when the circle does not say. */
type Judged = { cot: CircleOfTrust; listing: Listing | undefined };

/**
 * The line that says a circle of trust is, or would be, deleted: its id and what
 * it lists. The plan of the question, the dry run and the delete say it with this
 * one function, so that a preview describes what a delete does.
 * @param {Judged} judged the circle of trust and what it lists
 * @param {boolean} dryRun true for a line of the plan or of a dry run
 * @returns {string} the line
 */
function deleteLine({ cot, listing }: Judged, dryRun: boolean): string {
  return `${dryRun ? 'Dry run: ' : ''}Deleting circle of trust: ${printable(cot._id)}${describeListing(listing)}`;
}

/** Why a circle of trust is not deleted: it lists providers that exist and `force` was not given, or its providers cannot be read. */
type KeptCircle = Judged & { reason: 'lists' | 'unreadable' };

/**
 * Splits the selected circles into the ones that are deleted and the ones that
 * are kept. A circle that lists a provider that exists is kept unless `force` was
 * given, a circle that lists only entries for providers that do not exist is
 * deleted, and a circle whose providers cannot be read is kept whatever `force`
 * says.
 * @param {CircleOfTrust[]} selected the circles of trust that were selected
 * @param {boolean} force true to delete a circle that lists providers that exist
 * @param {ReadonlySet<string>} entityIds the entity ids of the SAML entity providers of the realm
 * @returns {{ toDelete: Judged[]; kept: KeptCircle[] }} what is deleted and what is kept, in the order of `selected`
 */
function sortOut(
  selected: CircleOfTrust[],
  force: boolean,
  entityIds: ReadonlySet<string>
): { toDelete: Judged[]; kept: KeptCircle[] } {
  const toDelete: Judged[] = [];
  const kept: KeptCircle[] = [];
  for (const cot of selected) {
    const entries = listedProviders(cot);
    if (entries === undefined) {
      kept.push({ cot, listing: undefined, reason: 'unreadable' });
      continue;
    }
    const listing = sortListing(entries, entityIds);
    if (listing.existing.length > 0 && !force) {
      kept.push({ cot, listing, reason: 'lists' });
    } else {
      toDelete.push({ cot, listing });
    }
  }
  return { toDelete, kept };
}

/**
 * An entity id that no provider has, for the one question that tells an empty
 * list of entity providers that the realm gave from one that the library made
 * up (see `confirmNoEntityProviders`). Only lower case letters, digits and
 * hyphens, so that nothing in it is read as part of the filter.
 */
const NO_SUCH_ENTITY_ID =
  'frodo-no-such-entity-provider-7d3f1e0a-5b2c-4c1a-9a1e-3f6b8d2c4a10';

/** The version of the API that the library asks the entity providers with. */
const ENTITY_PROVIDER_API_VERSION = 'protocol=2.1,resource=1.0';

/**
 * Tells an empty list of entity providers that the realm gave from an empty
 * list that the library made up. `readSaml2ProviderStubs` answers `[]` when the
 * realm says that SAML is not available (a `403` with the text of the
 * platform) instead of failing, so `[]` alone does not say that no provider
 * exists, and a circle that lists providers that exist would be judged to list
 * only providers that do not. The library's `readSaml2ProviderStub` does not
 * hide that answer, but it throws the same error for an answer that is not an
 * empty page (an empty body, a page without `result`, a page of other
 * providers), so it cannot be used to be sure. This asks the realm one question
 * of its own, for one entity provider that cannot exist, and believes one
 * answer only: HTTP 200 and a page of the realm with no result (`result` an
 * empty list and `resultCount` 0). Anything else, whatever it is, is not
 * believed.
 * @throws {Error} when the realm does not answer with an empty page
 */
async function confirmNoEntityProviders(): Promise<void> {
  const api = frodo.factory.generateAmApi({
    apiVersion: ENTITY_PROVIDER_API_VERSION,
  });
  const filter = encodeURIComponent(`entityId eq '${NO_SUCH_ENTITY_ID}'`);
  const url = `${state.getHost()}/json${frodo.utils.getCurrentRealmPath()}/realm-config/saml2?_queryFilter=${filter}&_fields=*`;
  let response: { status: number; data?: unknown };
  try {
    response = await api.get(url, { withCredentials: true });
  } catch (error) {
    throw new FrodoError(
      'Error asking the realm for an entity provider that cannot exist',
      error as Error
    );
  }
  const page = response.data as
    { result?: unknown; resultCount?: unknown } | null | undefined;
  if (
    response.status === 200 &&
    typeof page === 'object' &&
    page !== null &&
    Array.isArray(page.result) &&
    page.result.length === 0 &&
    page.resultCount === 0
  ) {
    return;
  }
  throw new Error(
    `The realm did not answer with an empty page of entity providers when asked for one that cannot exist (HTTP ${response.status}).`
  );
}

/**
 * What a run of `deleteCirclesOfTrust` found: whether the circles could be
 * read and selected (a plan could be made), and whether the run succeeded.
 */
type DeleteResult = { planned: boolean; succeeded: boolean };

/**
 * The work of `deleteCirclesOfTrust` and `printCirclesOfTrustDeletePlan`: read
 * the circles once, select, read the SAML entity providers when a selected
 * circle lists anything (one request more, to know which of the listed
 * providers exist), sort out what is deleted and what is kept, and delete one
 * by one (or show, in a dry run).
 * @param {CircleOfTrustDeleteSelector} selector all circles, or the one with this exact id
 * @param {boolean} dryRun true to delete none
 * @param {boolean} allowFailures true to succeed although some deletes failed
 * @param {boolean} force true to delete a circle that lists providers that exist
 * @returns {Promise<DeleteResult>} whether a plan could be made and whether the run succeeded
 */
async function deleteOrPlan(
  selector: CircleOfTrustDeleteSelector,
  dryRun: boolean,
  allowFailures: boolean,
  force: boolean
): Promise<DeleteResult> {
  debugMessage(`cli.CirclesOfTrustOps.deleteCirclesOfTrust: begin`);
  const typed = 'cotId' in selector ? selector.cotId : undefined;
  // an empty value must never select every circle
  if (typed !== undefined && typed.trim() === '') {
    printMessage(
      'The circle of trust id must not be empty. To delete all circles of trust, name none.',
      'error'
    );
    return { planned: false, succeeded: false };
  }
  let circles: CircleOfTrust[];
  try {
    circles = [...(await frodo.saml2.circlesOfTrust.readCirclesOfTrust())];
  } catch (error) {
    printError(error, 'Error reading circles of trust');
    return { planned: false, succeeded: false };
  }
  circles.sort((a, b) => a._id.localeCompare(b._id));
  const selected =
    typed === undefined ? circles : circles.filter((cot) => cot._id === typed);
  if (typed !== undefined && selected.length === 0) {
    printMessage(`Circle of trust '${printable(typed)}' not found.`, 'error');
    return { planned: false, succeeded: false };
  }
  if (selected.length === 0) {
    printMessage('No circles of trust found to delete.');
    return { planned: true, succeeded: true };
  }
  // which of the listed providers exist: only those count. It is read when a
  // selected circle lists anything, also with `force`, and when it cannot be
  // read no circle is touched, because nobody knows which providers are there.
  let entityIds = new Set<string>();
  if (selected.some((cot) => (listedProviders(cot) ?? []).length > 0)) {
    let label = 'Error reading SAML entity providers';
    try {
      const stubs = await frodo.saml2.entityProvider.readSaml2ProviderStubs();
      if (!Array.isArray(stubs)) {
        throw new Error('The answer is not a list of entity providers.');
      }
      entityIds = new Set(stubs.map((stub) => stub.entityId));
      // an empty list is true only if the realm says so (see the function)
      if (
        entityIds.size === 0 &&
        selected.some((cot) =>
          (listedProviders(cot) ?? []).some((entry) =>
            entry.endsWith(SAML2_ENDING)
          )
        )
      ) {
        label =
          'Error reading SAML entity providers (the list was empty, and the realm does not answer when asked for one)';
        await confirmNoEntityProviders();
      }
    } catch (error) {
      printError(error, label);
      printMessage(
        'No circle of trust is deleted: it is not known which of the providers that the circles list exist.',
        'error'
      );
      return { planned: false, succeeded: false };
    }
  }
  const { toDelete, kept } = sortOut(selected, force, entityIds);
  if (typed !== undefined && kept.length > 0) {
    // a named circle that is kept is a refusal, which no option but --force
    // (and never for providers that cannot be read) turns into a delete
    const [{ cot, listing, reason }] = kept;
    const name = printable(cot._id);
    const refusal =
      reason === 'lists'
        ? `Circle of trust '${name}' lists providers (${listing?.existing.join(', ')}), so it is not deleted. --force deletes it anyway: the providers are not deleted, and without the circle there is no federation between them through it.${
            (listing?.unchecked.length ?? 0) > 0
              ? ` An entry that is not for a SAML 2.0 entity provider (${listing?.unchecked.join(', ')}) counts as a provider that exists, because only SAML 2.0 entity providers can be looked up.`
              : ''
          }`
        : `Circle of trust '${name}' is not deleted: the providers it lists cannot be read, so it is not known whether it lists any. --force does not change that.`;
    printMessage(
      `${dryRun ? 'Dry run: the delete would be refused. ' : ''}${refusal}`,
      'error'
    );
    return { planned: true, succeeded: false };
  }
  // what the delete leaves alone is said, so that nobody wonders
  for (const { cot, listing, reason } of kept) {
    printMessage(
      `${dryRun ? 'Dry run: ' : ''}Keeping circle of trust: ${printable(cot._id)}${
        reason === 'lists'
          ? describeListing(listing)
          : ' (its providers cannot be read)'
      }`
    );
  }
  const run = new OperationRun({
    unit: 'circle of trust',
    // a circle that is kept is a refusal, which --allow-failures does not forgive
    allowFailures: allowFailures && kept.length === 0,
  });
  let deletedWithProviders = 0;
  for (const judged of toDelete) {
    if (dryRun) {
      printMessage(deleteLine(judged, true));
      continue;
    }
    try {
      // the id the circle was listed with, never the text that was typed
      await frodo.saml2.circlesOfTrust.deleteCircleOfTrust(judged.cot._id);
      printMessage(deleteLine(judged, false));
      run.recordSuccess();
      if ((judged.listing?.existing.length ?? 0) > 0) deletedWithProviders++;
    } catch (error) {
      // the error of the library names the id: the line names the circle
      printError(
        error,
        `Error deleting circle of trust ${printable(judged.cot._id)}`
      );
      run.recordFailure(printable(judged.cot._id), causeOf(error));
    }
  }
  debugMessage(`cli.CirclesOfTrustOps.deleteCirclesOfTrust: end`);
  // said once, after the lines of the circles that it is about
  if (
    dryRun
      ? toDelete.some(({ listing }) => (listing?.existing.length ?? 0) > 0)
      : deletedWithProviders > 0
  ) {
    printMessage(PROVIDERS_NOTE);
  }
  if (dryRun) {
    // what --force would do, said once after the lines of the circles that it is about
    if (kept.some(({ reason }) => reason === 'lists')) {
      printMessage(
        'A circle of trust that lists providers that exist is kept. --force deletes one of them, named with -i, and the providers stay.'
      );
    }
    return { planned: true, succeeded: kept.length === 0 };
  }
  const succeeded = run.finish();
  if (kept.length > 0) {
    const names = (reason: KeptCircle['reason']) =>
      kept
        .filter((one) => one.reason === reason)
        .map(({ cot }) => printable(cot._id));
    const listing = names('lists');
    const unreadable = names('unreadable');
    for (const [ids, why] of [
      [
        listing,
        listing.length === 1
          ? 'it lists providers that exist'
          : 'they list providers that exist',
      ],
      [
        unreadable,
        unreadable.length === 1
          ? 'the providers it lists cannot be read'
          : 'the providers they list cannot be read',
      ],
    ] as [string[], string][]) {
      if (ids.length === 0) continue;
      printMessage(
        `${ids.length} circle${ids.length === 1 ? '' : 's'} of trust ${ids.length === 1 ? 'was' : 'were'} kept because ${why}: ${ids.join(', ')}.`,
        'error'
      );
    }
    if (listing.length > 0) {
      printMessage(
        '-i with --force deletes a circle of trust that lists providers that exist, and the providers stay.',
        'error'
      );
    }
    printMessage(
      `${ALLOW_FAILURES_OPTION} does not apply to a circle that was kept.`,
      'error'
    );
    return { planned: true, succeeded: false };
  }
  return { planned: true, succeeded };
}

/**
 * Delete circles of trust: the one with the given id, or all of them. One
 * function does the plan, the dry run and the delete (the dry run is the same
 * code with nothing sent), so what a preview shows is what a delete does.
 *
 * A circle of trust that lists a provider that exists is not deleted unless
 * `force` is given: a named one is refused, and one of a delete of all of them
 * is kept and named, which makes the run fail (and no option forgives it). A
 * listed provider counts only if the realm has a SAML entity provider with that
 * entity id (an entry for one that was deleted is dangling and does not count,
 * and an entry that is not for a SAML 2.0 entity provider counts, because it
 * cannot be looked up), so a circle that lists only dangling entries is deleted
 * without `force`. The entity providers are read once, when a selected circle
 * lists anything, which is one request more (a circle that lists nothing needs
 * no read, and is deleted also when it would fail). When the list is empty and a
 * selected circle lists an entry for a SAML 2.0 provider, the realm is asked one
 * more question, for a provider that cannot exist, because the library also
 * answers an empty list when the realm says that SAML is not available: the list
 * is believed only if the realm answers with an empty page. When the entity
 * providers cannot be read, or that answer is anything else, no circle is
 * touched, with or without `force`. With `force` the circle is deleted and the
 * providers it lists stay. A circle whose providers cannot be read (it has no
 * list of them) is kept whatever `force` says. Each line says which providers the
 * circle lists, and a plan, a dry run and a delete of a circle that lists
 * providers that exist say once what that means.
 *
 * The circles are read once and deleted one by one, each by the id the tenant
 * listed for it and never by the text that was typed, so that the result of
 * each delete is known and printed as it happens and a circle that cannot be
 * deleted is reported by name and does not hide the others. The library's
 * `deleteCirclesOfTrust` also goes on after a failed circle, but it reads its
 * own list (filtered by entity providers, not by circle id), has no plan or dry
 * run, prints nothing for each circle and throws one error at the end, which
 * loses the list of the circles that were deleted. Circles that cannot be read
 * fail the command and nothing is deleted, whatever `allowFailures` says. An id
 * that the library does not take for one name (it holds `/`, `\`, `?`, `#`, `%`
 * or a control character, or starts or ends with a blank) is refused by the
 * library as one failed item; an id with a `;` is sent as it is.
 * @param {CircleOfTrustDeleteSelector} selector all circles, or the one with this exact id
 * @param {boolean} dryRun true to show which circles would be deleted and delete none. Default: false
 * @param {boolean} allowFailures true to succeed although some circles could not be deleted (the failures are still summarised). Default: false
 * @param {boolean} force true to delete a circle that lists providers that exist; its providers are not deleted. Default: false
 * @returns {Promise<boolean>} false, after printing why, if the id is empty or not found, the circles or the entity providers cannot be read, a circle was kept or refused (it lists providers that exist and `force` was not given, or its providers cannot be read), or a delete failed (unless failures are allowed); true otherwise, also when there is nothing to delete and no circle was named
 */
export async function deleteCirclesOfTrust(
  selector: CircleOfTrustDeleteSelector,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  force: boolean = false
): Promise<boolean> {
  return (await deleteOrPlan(selector, dryRun, allowFailures, force)).succeeded;
}

/**
 * Print the plan of a delete of all circles of trust, which a question shows
 * before it asks: what is deleted, what is kept (a circle that lists providers
 * that exist, or whose providers cannot be read) and what that means. It is the
 * dry run of `deleteCirclesOfTrust`, except for its answer: a circle that is kept
 * does not make the plan fail, because the question is about what is deleted and
 * the run that follows says what was kept.
 * @returns {Promise<boolean>} true if the plan could be made, false after printing why (the question is not asked then)
 */
export async function printCirclesOfTrustDeletePlan(): Promise<boolean> {
  return (await deleteOrPlan({ all: true }, true, false, false)).planned;
}
