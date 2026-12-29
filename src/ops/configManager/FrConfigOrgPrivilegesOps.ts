import { frodo, FrodoError, type FileSetReader } from '@rockcarver/frodo-lib';
import { realmList } from '../../utils/configtree/FrConfig';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import {
  leftAloneRealmsMessage,
  limitedRealm,
} from '../../utils/configtree/RealmLimit';
import { nameInFolder } from '../../utils/ConfigTreePath';
import { isPrivilegesConfigId } from '../../utils/operation/ReplacedConfig';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import {
  printError,
  printMessage,
  verboseMessage,
} from '../../utils/terminal/Console';
import { pullToFolder, pushIntoFolder, pushSurroundings } from '../FileSetRuns';
import { nothingSeenOfFiles, readerOfFiles } from '../FlatFileNarrowing';
import { guardOfConfigWrites, type ConfigWrite } from '../IdmReplacementGuard';
import { findingsOfId, keepingAll, readSelection } from '../ListSelection';
import {
  leftAloneWords,
  withoutNotOfType,
  type JsonObject,
} from '../ObjectFolderNarrowing';
import type { ReplacementGuard } from '../ReplacementGuard';
import { nothingSeenOfSelection } from '../SelectedObjects';

const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;

/** The folder of the organization privileges in the file set of the library. */
const ORG_PRIVILEGES_FOLDER = 'org-privileges';

/** The id of the configuration that holds the global privilege assignments. */
const PRIVILEGE_ASSIGNMENTS = 'privilegeAssignments';

/**
 * The organization privileges: pull and push.
 *
 * The pull and the push are the library's file-set functions (`pullOrgPrivilegesConfig`, `pushOrgPrivilegesConfig`), run
 * through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two
 * commands and the steps of `pull all`, `pull all-static` and `push all-static` call. The library takes the configuration that
 * is named (`select`), so the CLI only reads its answer (`src/ops/ListSelection.ts`); it refuses the two files of one id that a
 * push names, which the library would not do for a file that it cannot read. The id of a configuration is the `_id` that its
 * file holds, never the name of the file. A push of the whole folder reads the list of realms of the tenant, as it always did,
 * and leaves alone the file of a realm that the tenant does not have (and the file of the root realm of a Cloud tenant): a push
 * never creates a configuration that the realms of the tenant do not own.
 */

/** The realm that a command names, or undefined for every realm (the default realm key is no name). */
const namedRealm = (realm?: string): string | undefined =>
  realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;

/** The id of the configuration of a realm. */
const idOfRealm = (realm: string): string =>
  realm === '/' ? 'privileges' : `${realm}OrgPrivileges`;

/**
 * The ids of the configurations that a push of the whole folder may write, as they have always been: the global privilege
 * assignments and the configuration of every realm that the tenant lists (`<realm>OrgPrivileges`, and `privileges` for the root
 * realm of a deployment that is not Identity Cloud, which has none). The library reads no list of realms for this type, so a
 * file of a realm that the tenant does not have would be written, and an IDM `PUT` creates the entity that is not there.
 * With a realm that is given, only that realm's configuration (and the global assignments) may be written.
 * @param {string} onlyRealm the realm that was given; default: every realm of the tenant
 * @return {Promise<Set<string>>} the ids
 * @throws {FrodoError} if the realm that was given is not a realm of the tenant
 */
async function idsOfTheTenant(onlyRealm?: string): Promise<Set<string>> {
  const realms = await realmList();
  // the root realm is one of every tenant, listed or not
  if (
    onlyRealm !== undefined &&
    onlyRealm !== '/' &&
    !realms.includes(onlyRealm)
  ) {
    throw new FrodoError(
      `Realm '${printable(onlyRealm)}' is not a realm of the tenant.`
    );
  }
  return new Set([
    PRIVILEGE_ASSIGNMENTS,
    ...realms
      .filter((realm) => onlyRealm === undefined || realm === onlyRealm)
      .filter(
        (realm) =>
          realm !== '/' ||
          frodo.state.getDeploymentType() !== CLOUD_DEPLOYMENT_TYPE_KEY
      )
      .map(idOfRealm),
  ]);
}

/** Whether an id is the id of the configuration of a realm, which the tenant may not have. */
const isOfARealm = (id: unknown): id is string =>
  typeof id === 'string' &&
  (id === 'privileges' || id.endsWith('OrgPrivileges'));

/**
 * Whether a named configuration is that of another realm than the one the run is limited to, which is said and refused:
 * nothing of another realm is read or written.
 * @param {string | undefined} name the configuration that is named, if any
 * @param {string | undefined} onlyRealm the realm that was given, if any
 * @return {boolean} true if the run must stop
 */
function isOfAnotherRealm(name?: string, onlyRealm?: string): boolean {
  if (!name || onlyRealm === undefined) return false;
  if (!isOfARealm(name) || name === idOfRealm(onlyRealm)) return false;
  printMessage(
    `Organization privileges configuration '${printable(name)}' is not of realm '${printable(onlyRealm)}', which was given.`,
    'error'
  );
  return true;
}

/**
 * The choice of a push of the whole folder: every file is read but the file of a realm that the push does not cover (a realm
 * that the tenant does not have, or another realm than the one that is given), which says so in the verbose output and is
 * never listed, so the library never reads it. A file that holds no id of a realm is left to the library, which refuses it.
 * @param {Set<string>} ids the ids that the push may write
 * @param {string} onlyRealm the realm that was given, if any
 * @return {(configuration: JsonObject) => { keep: boolean; found: boolean }} the choice
 */
function onlyOfTheTenant(
  ids: Set<string>,
  onlyRealm?: string
): (configuration: JsonObject) => { keep: boolean; found: boolean } {
  return (configuration) => {
    const id = configuration._id;
    if (!isOfARealm(id) || ids.has(id)) return { keep: true, found: false };
    verboseMessage(
      onlyRealm === undefined
        ? `Skipping '${printable(id)}': it is not the configuration of a realm of the tenant, nothing to import.`
        : `Skipping '${printable(id)}': it is not the configuration of realm '${printable(onlyRealm)}', nothing to import.`
    );
    return { keep: false, found: false };
  };
}

/**
 * The realms whose configuration the folder holds and the push for one realm does not send. The configuration of the root
 * realm is never one on Cloud, which has none. A file that cannot be read is left to the push, which says why.
 * @param {FileSetReader} reader the reader that the push is given
 * @param {Set<string>} ids the ids that the push may write
 * @returns {Promise<string[]>} the realms, in the order of their names
 */
async function realmsOfFilesLeftAlone(
  reader: FileSetReader,
  ids: Set<string>
): Promise<string[]> {
  const cloud = frodo.state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY;
  const realms = new Set<string>();
  for (const entry of (await reader.listDirectory(ORG_PRIVILEGES_FOLDER)) ??
    []) {
    if (entry.isDirectory || !entry.name.endsWith('.json')) continue;
    let id: unknown;
    try {
      const content = await reader.readFile(
        `${ORG_PRIVILEGES_FOLDER}/${entry.name}`
      );
      id = JSON.parse(String(content))?._id;
    } catch {
      continue;
    }
    if (!isOfARealm(id) || ids.has(id)) continue;
    if (id !== 'privileges') realms.add(id.slice(0, -'OrgPrivileges'.length));
    else if (!cloud) realms.add('/');
  }
  return [...realms].sort();
}

/** A file of the folder that the push would fail for, and why. */
type UnusableFile = { path: string; reason: string };

/**
 * The writes that a push of the folder would make, one for each file, and the files that it would fail for. It reads the files
 * as the push does: the files of a realm that the tenant does not have are left alone, a named push takes the file that holds
 * the name, and the files of one id that two files hold are not written.
 * @param {FileSetReader} reader the reader that the push is given
 * @param {string | undefined} name the one configuration of a named push
 * @param {Set<string> | undefined} ofTheTenant the ids that the tenant owns, for a push of the whole folder
 * @returns {Promise<{ writes: ConfigWrite[]; unusable: UnusableFile[] } | undefined>} undefined when there is no folder
 */
async function writesOfFolder(
  reader: FileSetReader,
  name: string | undefined,
  ofTheTenant: Set<string> | undefined
): Promise<{ writes: ConfigWrite[]; unusable: UnusableFile[] } | undefined> {
  const listing = await reader.listDirectory(ORG_PRIVILEGES_FOLDER);
  if (listing === undefined) return undefined;
  const found: { id: string; path: string; data: unknown }[] = [];
  const unusable: UnusableFile[] = [];
  const cloud = frodo.state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY;
  for (const entry of listing) {
    if (entry.isDirectory || !entry.name.endsWith('.json')) continue;
    const path = `${ORG_PRIVILEGES_FOLDER}/${entry.name}`;
    let data: { _id?: unknown };
    try {
      data = JSON.parse(
        frodo.utils.fillFileSetPlaceholders(String(await reader.readFile(path)))
      );
    } catch (error) {
      unusable.push({
        path,
        reason: `cannot be read: ${(error as Error).message}`,
      });
      continue;
    }
    const id = data?._id;
    if (name !== undefined && id !== name) continue;
    if (ofTheTenant && isOfARealm(id) && !ofTheTenant.has(id)) continue;
    if (typeof id !== 'string' || !isPrivilegesConfigId(id)) {
      unusable.push({
        path,
        reason:
          'does not hold the id of an organization privileges configuration',
      });
    } else if (cloud && id === 'privileges') {
      unusable.push({
        path,
        reason:
          'holds the organization privileges of the root realm, which a Cloud deployment does not have',
      });
    } else {
      found.push({ id, path, data });
    }
  }
  const writes: ConfigWrite[] = [];
  for (const { id, path, data } of found) {
    if (found.filter((other) => other.id === id).length > 1) {
      unusable.push({ path, reason: 'holds an id that another file holds' });
      continue;
    }
    writes.push({
      config: id as ConfigWrite['config'],
      data,
      source: `file ${printable(path)}`,
      inSource: 'in the file',
    });
  }
  return { writes, unusable };
}

/**
 * The `preflight` of the `org-privileges` step of `push all-static`: asked before the first step of the run writes.
 * @param {Pick<ReplacementGuard, 'yes'>} guard what the command line said
 * @param {string} realm the one realm of the run; default: every realm
 * @returns {Promise<boolean>} true if the run may go on, false when nothing is to be sent (the reason is printed)
 */
export async function guardPushOfAllOrgPrivileges(
  guard: Pick<ReplacementGuard, 'yes'>,
  realm?: string
): Promise<boolean> {
  if (guard.yes) return true;
  try {
    const folder = await writesOfFolder(
      fsFileSetReader(frodo.utils.getWorkingDirectory()),
      undefined,
      await idsOfTheTenant(limitedRealm(realm))
    );
    return (
      folder === undefined ||
      (await guardOfConfigWrites(folder.writes, guard)) !== 'refused'
    );
  } catch (error) {
    printError(error as Error, 'Error pushing org privileges');
    return false;
  }
}

/**
 * What `push all-static --dry-run` shows for the `org-privileges` step.
 * @param {string} realm the one realm of the run; default: every realm
 * @returns {Promise<boolean>} true when the plan was shown and every file can be used
 */
export function previewPushOfAllOrgPrivileges(
  realm?: string
): Promise<boolean> {
  return configManagerImportOrgPrivileges(
    undefined,
    false,
    { dryRun: true },
    realm
  );
}

/**
 * Export the organization privileges configurations in fr-config manager format:
 * the global privilege assignments plus the configuration of every realm, of one realm when a realm is given,
 * or the one configuration that is named. Every configuration is one operation of an {@link OperationRun}: a configuration
 * that cannot be exported is printed and named in one summary, and the others are still written. A named configuration that the
 * tenant does not have ends the command whatever `--allow-failures` says.
 * @param {string} name Optional id of the one configuration to export: `privilegeAssignments` or the id of the configuration of a realm (`alphaOrgPrivileges`). All configurations when omitted.
 * @param {boolean} allowFailures True to succeed although some configurations could not be exported (the failures are still summarised)
 * @param {string} realm Optional name of the one realm to export (its configuration plus the global assignments). All realms when omitted or the default realm key.
 * @return {Promise<boolean>} False if the realms cannot be listed, the named configuration is not there, or a configuration cannot be exported (unless failures are allowed), true otherwise
 */
export async function configManagerExportOrgPrivileges(
  name?: string,
  allowFailures: boolean = false,
  realm?: string
): Promise<boolean> {
  let addressed = true;
  const succeeded = await pullToFolder(
    async () => {
      let pulled = withoutNotOfType(
        await frodo.idm.config.pullOrgPrivilegesConfig(
          namedRealm(realm),
          name === undefined ? undefined : { id: name }
        )
      );
      if (name !== undefined) {
        pulled = findingsOfId(pulled, name);
        // a realm that has no configuration is only a notice for the library: what was named has to exist
        addressed =
          pulled.fileSet.files.length > 0 ||
          pulled.findings.some((finding) => finding.kind !== 'notice');
      }
      return pulled;
    },
    'organization privileges',
    {
      unit: 'configuration',
      allowFailures: allowFailures && name === undefined,
    }
  );
  if (!addressed) {
    printMessage(
      `Organization privileges configuration '${printable(name ?? '')}' not found.`,
      'error'
    );
    return false;
  }
  return succeeded;
}

/**
 * Import privilege assignments and all per-realm organization privileges configurations in fr-config manager format,
 * or the one configuration that is named. A file has to hold the id of a configuration of the type (`privilegeAssignments`,
 * or one that ends in `OrgPrivileges`), and the name that is given is found by the `_id` that a file holds. Every file is
 * imported even when another one failed, and one summary names the failed ones. Each file replaces its configuration, so the
 * assignments or privileges that it lacks are deleted: with `guard` the command asks first, before anything is sent. With a realm, the files of the configurations
 * of other realms are left alone: the realm's configuration and the global privilege assignments are imported.
 * @param {string} name Optional id of the organization privileges configuration to import. All files when omitted.
 * @param {boolean} allowFailures True to succeed although some configurations could not be imported (the failures are still summarised)
 * @param {string} realm The one realm to import; default: every realm
 * @return {Promise<boolean>} False if the org-privileges folder is missing, the realms cannot be listed (a push of the whole folder), the named configuration has no file or is of another realm than the one that is given, or a file cannot be imported (unless failures are allowed), true otherwise
 */
export async function configManagerImportOrgPrivileges(
  name?: string,
  allowFailures: boolean = false,
  guard?: ReplacementGuard,
  realm?: string
): Promise<boolean> {
  const onlyRealm = limitedRealm(realm);
  if (isOfAnotherRealm(name, onlyRealm)) return false;
  try {
    // `.` and `..` name no configuration: the words of a pull
    if (name) nameInFolder(name);
  } catch (error) {
    printError(error, 'Error pushing org privileges');
    return false;
  }
  const run = new OperationRun({
    unit: 'configuration',
    allowFailures: allowFailures && !name,
  });
  const selection = nothingSeenOfSelection();
  const seen = { ...nothingSeenOfFiles(), ...selection };
  const isNamed = (configuration: JsonObject): boolean =>
    configuration._id === name;
  const folder = `${frodo.utils.getWorkingDirectory()}/${ORG_PRIVILEGES_FOLDER}`;
  const leftOut: string[] = [];
  let missing = false;
  let listingFailure: { error: unknown } | undefined;
  const asked: { outcome: 'go' | 'preview' | 'refused' } = { outcome: 'go' };
  const succeeded = await pushIntoFolder(
    async (reader) => {
      let ofTheTenant: Set<string> | undefined;
      // a folder that is not there is said below, before the realms are asked for
      if (
        name === undefined &&
        (await reader.listDirectory(ORG_PRIVILEGES_FOLDER)) !== undefined
      ) {
        try {
          ofTheTenant = await idsOfTheTenant(onlyRealm);
        } catch (error) {
          listingFailure = { error };
          return [];
        }
        if (onlyRealm !== undefined) {
          const leftAlone = await realmsOfFilesLeftAlone(reader, ofTheTenant);
          if (leftAlone.length > 0) {
            printMessage(
              leftAloneRealmsMessage(
                leftAlone,
                onlyRealm,
                'organization privileges'
              ),
              'info'
            );
          }
        }
      }
      if (guard && (guard.dryRun || !guard.yes)) {
        const written = await writesOfFolder(reader, name, ofTheTenant);
        if (written !== undefined) {
          asked.outcome = await guardOfConfigWrites(written.writes, guard);
          // a dry run fails for the files that the push would fail for
          if (asked.outcome === 'preview') {
            for (const { path, reason } of written.unusable) {
              const error = new Error(`The file ${path} ${reason}`);
              printError(error, 'Error importing organization privileges');
              run.recordFailure(printable(path), printable(error.message));
            }
            missing =
              name !== undefined &&
              written.writes.length === 0 &&
              written.unusable.length === 0;
          }
          if (asked.outcome !== 'go') return [];
        }
      }
      const files = readerOfFiles(
        reader,
        ORG_PRIVILEGES_FOLDER,
        name === undefined
          ? ofTheTenant && onlyOfTheTenant(ofTheTenant, onlyRealm)
          : keepingAll(isNamed),
        seen,
        pushSurroundings().fill,
        {
          directoryNamedLikeAFileFails: true,
          ...(name === undefined ? {} : { refusesSharedId: isNamed }),
        }
      );
      if (name === undefined) {
        return frodo.idm.config.pushOrgPrivilegesConfig(files);
      }
      const selected = readSelection(
        await frodo.idm.config.pushOrgPrivilegesConfig(files, { id: name }),
        selection
      );
      leftOut.push(...selected.leftOut);
      missing = selected.missing;
      return selected.outcomes;
    },
    'organization privileges',
    run
  );
  if (listingFailure !== undefined) {
    printError(listingFailure.error as Error, 'Error pushing org privileges');
    return false;
  }
  if (succeeded === undefined) return false;
  if (asked.outcome === 'refused') return false;
  for (const left of leftOut) {
    printMessage(
      leftAloneWords(printable(left), 'privileges configuration'),
      'warn'
    );
  }
  if (seen.folderMissing) {
    printMessage(
      `No org-privileges folder found to import from: ${folder}`,
      'error'
    );
    return false;
  }
  // a file that could not be read may have been the named one: its failure says so
  if (missing && !run.hasFailures) {
    printMessage(
      `Organization privileges configuration '${printable(name)}' not found: no file in ${folder} holds the _id '${printable(name)}'.`,
      'error'
    );
    return false;
  }
  return run.finish();
}
