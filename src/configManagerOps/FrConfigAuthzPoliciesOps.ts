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
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
} from '../ops/FileSetRuns';
import { realmList } from '../utils/configtree/FrConfig';
import { realmFolderOf } from '../utils/ConfigTreePath';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import {
  createProgressIndicator,
  printError,
  printMessage,
  stopProgressIndicator,
} from '../utils/terminal/Console';

/**
 * The authorization policies (policy sets, their policies and the resource types that the policies use): pull and push.
 *
 * The pull and the push are the library's file-set functions (`pullPolicySetsConfig`, `pushPolicySetsConfig`), run through
 * `pullIntoFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The functions below keep the names and the arguments that the two commands
 * and the steps of `pull all` call. The files are below `realms/<realm folder>/authorization`:
 * `policy-sets/<set>/<set>.json`, `policy-sets/<set>/policies/<policy>.json` and `resource-types/<name>.json`. The library has
 * no way to name one policy, so the CLI finds the policy set of the policy that was named, pulls that set and keeps the files
 * of the one policy, which goes when the library takes the policy itself.
 */

const { DEFAULT_REALM_KEY } = frodo.utils.constants;
const { getWorkingDirectory, readJsonFile } = frodo.utils;
const { pullPolicySetsConfig, pushPolicySetsConfig } = frodo.authz.policySet;
const { readPolicies } = frodo.authz.policy;

/** What the authorization configuration is called in the messages of a pull and a push. */
const WHAT = 'authorization policies';

/**
 * The realm of a pull that selects one object, which needs a single realm: the realm that was given,
 * or the only realm of the tenant.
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

/**
 * Whether a pull of every realm got nothing but the finding that the realms could not be listed. It says nothing about
 * the tenant, so `--allow-failures` has nothing to allow.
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
 * Whether a pull of one named policy set got nothing only because the reads failed: the tenant holds the set, or may hold
 * it, and `--allow-failures` allows that as any failed object. Anything else that leaves nothing fails the command whatever
 * the flag says: a name that the tenant does not have (the library's message of a read that answered 404) and a name that the
 * library refuses to read.
 * @param {PullFinding[]} findings what the library said about the named set
 * @returns {boolean} true if every finding is a read that failed for another reason than a set that is not there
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
 * What a pull gave without the folders that its file set owns. A pull of this type removes nothing, and a folder that the
 * set owns is made even when nothing is written into it, which the pull never did: only the folders of the files exist.
 * @param {PullResult} pulled what the library gave
 * @returns {PullResult} the same findings and files, and no folder of its own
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
 * What a pull of the policy set of one policy gave, cut down to that policy: the file of the policy, the definition of its
 * policy set and the resource type that it uses, and the findings about them (and about the realm). When the policy has no
 * file, nothing is written.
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
 * Export one policy: the policy, the resource type that it uses and the definition of the policy
 * set that it is in, nothing else, with the same files as `configManagerExportAuthzPolicySets`
 * writes for a policy set. The policy is looked up by its id in the list of the realm (which needs
 * a single realm) and the listed policy is what says its policy set and its resource type. A policy
 * that the list does not hold, a policy whose policy set the library refuses to read, a list that
 * cannot be read and a missing single realm fail the command whatever `allowFailures` says; a
 * policy or a resource type that cannot be read or written is one failed operation.
 * @param {boolean} allowFailures True to succeed although the policy could not be exported (the failure is still summarised)
 * @param {string} onlyRealm the realm of the policy
 * @param {string} policyId the id of the policy
 * @returns {Promise<boolean>} false if the policy is not found, the library refuses to read its policy set, or the policy cannot be exported (unless failures are allowed), true otherwise
 */
async function exportOnePolicy(
  allowFailures: boolean,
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
    const run = new OperationRun({ unit: 'object', allowFailures });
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
 * Export policy sets. Without a config file (`null`) every policy set of the realm that was given,
 * or of every realm of the tenant, is exported; the name of a policy set narrows that to the one
 * policy set, and the id of a policy to the one policy (see {@link exportOnePolicy}), both in a
 * single realm. With a file, the file selects what is exported and the realm is not used. Every
 * object that is written is one operation, and so is every finding of the library (an object that it
 * could not read or must not write), which the others do not depend on. A named policy set that the
 * realm does not have, or that the library refuses to read, and a list of realms that cannot be read,
 * fail the command whatever `allowFailures` says.
 * @param {string | null} configFile reference file for what sets to export; null to export every policy set
 * @param {boolean} allowFailures True to succeed although some objects could not be exported (the failures are still summarised)
 * @param {string} onlyRealm Without a file: the realm to export; default: every realm
 * @param {string} policyId Without a file: export only the policy with this id (needs a single realm)
 * @param {string} setId Without a file: export only the policy set with this name (needs a single realm)
 * @returns {Promise<boolean>} false if the config file cannot be read or something cannot be exported (unless failures are allowed), true otherwise
 */
export async function configManagerExportAuthzPolicySets(
  configFile: string | null,
  allowFailures: boolean = false,
  onlyRealm?: string,
  policyId?: string,
  setId?: string
): Promise<boolean> {
  if (configFile === null && policyId !== undefined) {
    return exportOnePolicy(allowFailures, onlyRealm, policyId);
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
    const run = new OperationRun({ unit: 'object', allowFailures });
    // there is nothing for the flag to allow when the one set that was asked for, or the list of the realms, is not there
    let fatal = false;
    const succeeded = await pullIntoFolder(
      async () => {
        const pulled = withoutOwnedFolders(
          await pullPolicySetsConfig(realm, select)
        );
        fatal =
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
 * Import the authorization policies of every realm folder of the working directory: the resource types, the policy sets and the
 * policies of each, in that order. Every file is one operation of the run; when one of the three steps of a realm fails, the
 * later ones of that realm are not tried, and the other realms still are.
 * @param {boolean} allowFailures True to succeed although some objects could not be imported (the failures are still summarised)
 * @returns {Promise<boolean>} false if the realms folder is missing or an object cannot be imported (unless failures are allowed), true otherwise
 */
export async function configManagerImportAuthzPolicies(
  allowFailures: boolean = false
): Promise<boolean> {
  const indicatorId = createProgressIndicator(
    'indeterminate',
    0,
    'Importing policy sets...'
  );
  try {
    const realmsDir = `${getWorkingDirectory()}/realms`;
    if (!fs.existsSync(realmsDir)) {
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
    const run = new OperationRun({ unit: 'object', allowFailures });
    let pushed = { sets: 0, policies: 0, types: 0 };
    const succeeded = await pushIntoFolder(
      async (reader) => {
        // a realm folder that is a link out of the tree is a failure and is not skipped without a word
        const outcomes = await pushPolicySetsConfig(
          namingLinkedFolders(reader, 'realms')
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
