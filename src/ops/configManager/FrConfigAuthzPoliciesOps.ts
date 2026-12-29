import fs from 'fs';
import {
  frodo,
  state,
  type PolicySkeleton,
  type PullFinding,
  type PullResult,
  type PushOutcome,
  type VirtualFile,
} from '@rockcarver/frodo-lib';
import { realmList } from '../../utils/configtree/FrConfig';
import {
  entriesOfRealm,
  leftAloneRealmsMessage,
  leftOutRealmsMessage,
  limitedRealm,
  realmsLeftAlone,
  realmTreeFolder,
} from '../../utils/configtree/RealmLimit';
import { isThere, isThereOrBrokenLink } from '../../utils/configtree/TreeLinks';
import { realmFolderOf } from '../../utils/ConfigTreePath';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
} from '../FileSetRuns';

/**
 * Pull and push of the authorization policies (policy sets, policies, resource types): the file-set functions of the library,
 * run through `src/ops/FileSetRuns.ts`
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The library cannot name one policy, so for `-i` the CLI pulls the set of
 * the policy and keeps the files of that policy.
 */

const { DEFAULT_REALM_KEY } = frodo.utils.constants;
const { getWorkingDirectory, readJsonFile } = frodo.utils;
const { pullPolicySetsConfig, pushPolicySetsConfig } = frodo.authz.policySet;
const { readPolicies } = frodo.authz.policy;

/** What the authorization configuration is called in the messages of a pull and a push. */
const WHAT = 'authorization policies';

/**
 * The folders of a push whose entries are folders that the library visits: the realms, and the policy sets of a realm. A link
 * that cannot be followed among them is listed as a folder, so that it fails and is not left out without a word.
 */
const FOLDERS_OF_FOLDERS = /^realms(\/[^/]+\/authorization\/policy-sets)?$/;

/**
 * The realm of a pull that selects one object: the realm that was given, or the only realm of the tenant.
 * @param {string} what what the selector names, for the message
 * @param {string} onlyRealm the realm that was given
 * @returns {Promise<string | undefined>} the realm; undefined, after the reason was printed, when there is not exactly one
 */
async function singleRealm(
  what: string,
  onlyRealm?: string
): Promise<string | undefined> {
  const realms =
    onlyRealm && onlyRealm !== DEFAULT_REALM_KEY
      ? [onlyRealm]
      : await realmList();
  if (realms.length !== 1) {
    printMessage(`Error: for a named ${what}, specify a single realm`, 'error');
    return undefined;
  }
  return realms[0];
}

/** Whether what a config file holds is an object of realms, which a realm that is given can limit. */
function isObjectOfRealms(content: unknown): boolean {
  return (
    typeof content === 'object' && content !== null && !Array.isArray(content)
  );
}

/**
 * Whether a pull of every realm got nothing but the finding that the realms could not be listed.
 * @param {PullResult} pulled what the library gave for every realm
 * @returns {boolean} true if the realms could not be listed
 */
function realmsNotListed(pulled: PullResult): boolean {
  return (
    pulled.fileSet.files.length === 0 &&
    pulled.findings.length === 1 &&
    pulled.findings[0].id === 'realms'
  );
}

/**
 * Whether a pull of one named set got nothing only because a read failed, which `--allow-failures` allows. A set that the
 * tenant does not have (a read that answered 404) and a name that the library refuses are not that.
 * @param {PullFinding[]} findings what the library said about the named set
 * @returns {boolean} true if every finding is a failed read of a set that may be there
 */
function onlyReadsFailed(findings: PullFinding[]): boolean {
  return (
    findings.length > 0 &&
    findings.every(
      (finding) =>
        finding.message.startsWith('it could not be read from the tenant') &&
        !finding.message.endsWith('(HTTP 404)')
    )
  );
}

/**
 * What a pull gave without the folders that its file set owns, which would be made even when nothing is written into them.
 * @param {PullResult} pulled what the library gave
 * @returns {PullResult} the same findings and files
 */
function withoutOwnedFolders(pulled: PullResult): PullResult {
  return {
    fileSet: { files: pulled.fileSet.files, ownedFolders: [] },
    findings: pulled.findings,
  };
}

/**
 * The member of a file of the file set, as its JSON holds it.
 * @param {VirtualFile} file the file
 * @param {string} member the name of the member
 * @returns {unknown} the value
 */
function memberOfFile(file: VirtualFile, member: string): unknown {
  return (JSON.parse(file.content as string) as Record<string, unknown>)[
    member
  ];
}

/**
 * What a pull of the set of one policy gave, cut down to the policy, its set and its resource type, and to the findings about
 * them and the realm. Without a file for the policy nothing is written.
 * @param {PullResult} pulled what the library gave for the policy set
 * @param {string} realmFolder the folder of the realm of the set
 * @param {string} setName the name of the policy set
 * @param {PolicySkeleton} policy the policy, as the list of the realm holds it
 * @returns {PullResult} the files and the findings of that policy
 */
function onePolicyOf(
  pulled: PullResult,
  realmFolder: string,
  setName: string,
  policy: PolicySkeleton
): PullResult {
  const authorization = `realms/${realmFolder}/authorization/`;
  const below = (pattern: RegExp) =>
    pulled.fileSet.files.filter(
      (file) =>
        file.path.startsWith(authorization) &&
        pattern.test(file.path.slice(authorization.length))
    );
  const policyFile = below(/^policy-sets\/[^/]+\/policies\/[^/]+$/).find(
    (file) => memberOfFile(file, '_id') === policy._id
  );
  const files = policyFile
    ? [
        ...below(/^policy-sets\/[^/]+\/[^/]+$/),
        policyFile,
        ...below(/^resource-types\/[^/]+$/).filter(
          (file) => memberOfFile(file, 'uuid') === policy.resourceTypeUuid
        ),
      ]
    : [];
  const ofThePolicy = [
    realmFolder,
    `${realmFolder}/policy-sets/${setName}`,
    `${realmFolder}/policies/${policy.name}`,
    `${realmFolder}/resource-types/${policy.resourceTypeUuid}`,
  ];
  const findings: PullFinding[] = pulled.findings.filter(
    (finding) => finding.id === undefined || ofThePolicy.includes(finding.id)
  );
  return { fileSet: { files, ownedFolders: [] }, findings };
}

/**
 * Export one policy, the resource type that it uses and the definition of its policy set, looked up by its id in the list of
 * the realm. A policy that is not there or names no set, a set that the library refuses to read, a list that cannot be read
 * and a missing single realm fail whatever `allowFailures` says; anything else that cannot be read or written is one failed
 * object.
 * @param {boolean} allowFailures True to succeed although something of the policy could not be exported
 * @param {string} onlyRealm the realm of the policy
 * @param {string} policyId the id of the policy
 * @returns {Promise<boolean>} false if the command failed
 */
async function exportOnePolicy(
  onlyRealm: string | undefined,
  policyId: string
): Promise<boolean> {
  try {
    const realm = await singleRealm('policy', onlyRealm);
    if (realm === undefined) return false;
    let realmFolder: string;
    try {
      realmFolder = realmFolderOf(realm);
    } catch {
      printMessage(
        `The realm '${realm}' is not '/', a name or a path of names.`,
        'error'
      );
      return false;
    }
    state.setRealm(realm);
    const policy = (await readPolicies()).find(
      (listed) => listed._id === policyId
    );
    if (!policy) {
      printMessage(
        `Policy '${printable(policyId)}' not found in realm '${realm}'.`,
        'error'
      );
      return false;
    }
    const setName = policy.applicationName;
    if (typeof setName !== 'string' || setName === '') {
      printMessage(
        `Policy '${printable(policyId)}' of realm '${realm}' cannot be pulled: it names no policy set.`,
        'error'
      );
      return false;
    }
    // one policy was asked for: --allow-failures is not for it, nor for what it needs
    const run = new OperationRun({ unit: 'object' });
    // a policy set that is refused (its name is not one name) is never read: there is nothing for the flag to allow
    let refused = false;
    const succeeded = await pullIntoFolder(
      async () => {
        const pulled = onePolicyOf(
          await pullPolicySetsConfig(undefined, { [realm]: [setName] }),
          realmFolder,
          setName,
          policy
        );
        refused = pulled.findings.some(
          (finding) =>
            finding.kind === 'refused' &&
            finding.id === `${realmFolder}/policy-sets/${setName}`
        );
        return pulled;
      },
      WHAT,
      run
    );
    if (succeeded === undefined || refused) return false;
    return run.finish();
  } catch (error) {
    printError(error, 'Error exporting the policy');
    return false;
  }
}

/**
 * Export policy sets: every set of the realm that was given or of every realm, the sets that a config file lists, one set by
 * its name or one policy by its id (both in a single realm). Every object that is written is one operation, and so is every
 * finding of the library. A named set that the realm does not have or that is refused, a selection of a file that the library
 * refuses and a list of realms that cannot be read fail whatever `allowFailures` says.
 * @param {string | null} configFile reference file for what sets to export; null to export every policy set
 * @param {boolean} allowFailures True to succeed although some objects could not be exported
 * @param {string} onlyRealm Without a file: the realm to export; default: every realm
 * @param {string} policyId Without a file: export only the policy with this id
 * @param {string} setId Without a file: export only the policy set with this name
 * @returns {Promise<boolean>} false if the command failed
 */
export async function configManagerExportAuthzPolicySets(
  configFile: string | null,
  allowFailures: boolean = false,
  onlyRealm?: string,
  policyId?: string,
  setId?: string
): Promise<boolean> {
  if (configFile === null && policyId !== undefined) {
    return exportOnePolicy(onlyRealm, policyId);
  }
  let indicatorId: string | undefined;
  try {
    let realm: string | undefined =
      onlyRealm && onlyRealm !== DEFAULT_REALM_KEY ? onlyRealm : undefined;
    let select: Record<string, string[]> | undefined;
    if (configFile !== null) {
      select = readJsonFile(configFile, false) as
        Record<string, string[]> | undefined;
      if (!select) return false;
      // a realm that is given limits the sets of the file, which lists them for each realm; a file of another shape is
      // the library's to refuse, with its words
      if (realm !== undefined && isObjectOfRealms(select)) {
        const limit = limitedRealm(realm);
        const { kept, leftOut } = entriesOfRealm(select, limit);
        if (leftOut.length > 0) {
          printMessage(leftOutRealmsMessage(leftOut, limit), 'info');
        }
        if (Object.keys(kept).length === 0) return true;
        select = kept;
      }
      realm = undefined;
    } else if (setId !== undefined) {
      const single = await singleRealm('policy set', onlyRealm);
      if (single === undefined) return false;
      select = { [single]: [setId] };
      realm = undefined;
    }
    indicatorId = createProgressIndicator(
      'indeterminate',
      0,
      'Exporting policy sets...'
    );
    // one set that is asked for is not forgiven
    const run = new OperationRun({
      unit: 'object',
      allowFailures: allowFailures && setId === undefined,
    });
    // there is nothing for the flag to allow when the one set that was asked for, the selection of the file or the list of
    // the realms cannot be used
    let fatal = false;
    const succeeded = await pullIntoFolder(
      async () => {
        const pulled = withoutOwnedFolders(
          await pullPolicySetsConfig(realm, select)
        );
        fatal =
          (configFile !== null &&
            pulled.findings.some(
              (finding) =>
                finding.kind === 'refused' && finding.id === undefined
            )) ||
          (configFile === null &&
            setId !== undefined &&
            pulled.fileSet.files.length === 0 &&
            !onlyReadsFailed(pulled.findings)) ||
          (select === undefined &&
            realm === undefined &&
            realmsNotListed(pulled));
        return pulled;
      },
      WHAT,
      run
    );
    const failed = succeeded === undefined || fatal || run.hasFailures;
    stopProgressIndicator(
      indicatorId,
      failed
        ? 'Finished exporting policy sets with errors.'
        : 'Finished exporting policy sets.',
      failed ? 'fail' : 'success'
    );
    if (succeeded === undefined || fatal) return false;
    return run.finish();
  } catch (error) {
    if (indicatorId) {
      stopProgressIndicator(
        indicatorId,
        'Error exporting policy sets.',
        'fail'
      );
    }
    printError(error, 'Error exporting policy sets');
    return false;
  }
}

/** How many objects of each sort a push wrote or found unchanged: the ids of the outcomes name the folder of the sort. */
function pushedOf(outcomes: PushOutcome[]): {
  sets: number;
  policies: number;
  types: number;
} {
  const pushed = outcomes.filter(
    (outcome) => !outcome.error && outcome.skipped === undefined
  );
  const ofSort = (folder: string) =>
    pushed.filter((outcome) => outcome.id.split('/').at(-2) === folder).length;
  return {
    sets: ofSort('policy-sets'),
    policies: ofSort('policies'),
    types: ofSort('resource-types'),
  };
}

/**
 * Whether the folder of a realm holds files that a push of the policies would send.
 * @param {string} folder the folder of the realm
 * @returns {boolean} true if its `authorization` folder holds a file
 */
function holdsAuthorizationFiles(folder: string): boolean {
  try {
    return fs
      .readdirSync(`${folder}/authorization`, { recursive: true })
      .some((name) => String(name).endsWith('.json'));
  } catch {
    return false;
  }
}

/**
 * Import the resource types, policy sets and policies of every realm folder of the working directory, or of the folder of the
 * one realm that is given, in that order. Every file is one operation; when one of the three steps of a realm fails, the later
 * ones of that realm are not tried.
 * @param {boolean} allowFailures True to succeed although some objects could not be imported
 * @param {string} realm The one realm to import; default: every realm folder of the tree
 * @returns {Promise<boolean>} false if the command failed
 */
export async function configManagerImportAuthzPolicies(
  allowFailures: boolean = false,
  realm?: string
): Promise<boolean> {
  const onlyRealm = limitedRealm(realm);
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Importing policy sets...'
  );
  try {
    const realmsDir = `${getWorkingDirectory()}/realms`;
    if (!isThere(realmsDir)) {
      stopProgressIndicator(
        indicatorId,
        'Error importing policy sets.',
        'fail'
      );
      printMessage(
        `No realms folder found to import policy sets from: ${realmsDir}`,
        'error'
      );
      return false;
    }
    if (
      onlyRealm !== undefined &&
      !isThereOrBrokenLink(
        `${getWorkingDirectory()}/${realmTreeFolder(onlyRealm)}`
      )
    ) {
      stopProgressIndicator(
        indicatorId,
        'Error importing policy sets.',
        'fail'
      );
      printMessage(
        `No folder of realm '${printable(onlyRealm)}' found to import policy sets from: ${getWorkingDirectory()}/${realmTreeFolder(onlyRealm)}`,
        'error'
      );
      return false;
    }
    if (onlyRealm !== undefined) {
      // the library also sends to the root realm of a Cloud tenant, so its folder is one that the realm leaves alone
      const leftAlone = realmsLeftAlone(
        realmsDir,
        onlyRealm,
        holdsAuthorizationFiles,
        true
      );
      if (leftAlone.length > 0) {
        printMessage(
          leftAloneRealmsMessage(
            leftAlone,
            onlyRealm,
            'authorization policies'
          ),
          'info'
        );
      }
    }
    const run = new OperationRun({ unit: 'object', allowFailures });
    let pushed = { sets: 0, policies: 0, types: 0 };
    const succeeded = await pushIntoFolder(
      async (reader) => {
        const outcomes = await pushPolicySetsConfig(
          namingLinkedFolders(reader, FOLDERS_OF_FOLDERS),
          onlyRealm
        );
        pushed = pushedOf(outcomes);
        return outcomes;
      },
      WHAT,
      run
    );
    if (succeeded === undefined) {
      stopProgressIndicator(
        indicatorId,
        'Error importing policy sets.',
        'fail'
      );
      return false;
    }
    stopProgressIndicator(
      indicatorId,
      `Imported ${pushed.sets} policy sets, ${pushed.policies} policies, and ${pushed.types} resource types.`,
      run.hasFailures
        ? 'fail'
        : pushed.sets + pushed.policies + pushed.types > 0
          ? 'success'
          : 'warn'
    );
    return run.finish();
  } catch (error) {
    stopProgressIndicator(indicatorId, 'Error importing policy sets.', 'fail');
    printError(error, 'Error importing policy sets.');
    return false;
  }
}
