import { frodo } from '@rockcarver/frodo-lib';
import { objectFilePath, realmFolderOf } from '../../utils/ConfigTreePath';
import { OperationRun } from '../../utils/OperationRun';
import { printMessage } from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullToFolder,
  pushIntoFolder,
} from '../FileSetRuns';

const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;

/**
 * The password policy of the realms: pull and push.
 *
 * The pull and the push are the library's file-set functions (`pullPasswordPolicyConfig`, `pushPasswordPolicyConfig`),
 * run through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two
 * commands and the steps of `pull all`, `pull all-static` and `push all-static` call. The library takes the realm
 * itself, so nothing is narrowed here; the push says two things before it hands the library the working directory, with
 * the words that the command has always used, because they are the command line's: a tree without the folder `realms`,
 * and a named realm without its file, fail the command whatever `--allow-failures` says.
 */

/** The realm that a command names, or undefined for every realm (the default realm key is no name). */
const namedRealm = (realm?: string): string | undefined =>
  realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;

/**
 * The path of the file of the password policy of a realm, below the working directory, as a pull names it.
 * @param {string} realm the realm, `/` for the root realm
 * @return {string | undefined} the path, or undefined when the realm is no name of a folder: the library refuses it, with its words
 */
function passwordPolicyPath(realm: string): string | undefined {
  try {
    return objectFilePath(
      `realms/${realmFolderOf(realm)}/password-policy`,
      `${realm === '/' ? '' : `${realm}_`}user-password-policy`
    );
  } catch {
    return undefined;
  }
}

/**
 * Export IDM password policy configuration object in the fr-config-manager format.
 * Every realm is one operation of an `OperationRun`: a realm that cannot be exported is printed and named in one summary, and
 * the others are still written. The root realm of a Cloud deployment has no password policy and is left out.
 * @param {string} realm Defines a specific realm to pull password-policy config from
 * @param {boolean} allowFailures True to succeed although some realms could not be exported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise. A realm that cannot be exported does not stop the others; the result is false if any failed, unless failures are allowed. Nothing to export is a success.
 */
export async function configManagerExportPasswordPolicy(
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  return pullToFolder(
    () => frodo.idm.config.pullPasswordPolicyConfig(namedRealm(realm)),
    'password policies',
    { unit: 'realm', allowFailures }
  );
}

/**
 * Import IDM password policy configuration object from fr-config-manager export.
 * Every realm is one operation: a realm that cannot be imported is printed and named in one summary, and the other realms
 * are still imported. A realm folder without the file is skipped with a note.
 * @param {string} realm the realm to import into
 * @param {boolean} allowFailures True to succeed although some realms could not be imported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise. A realm that cannot be imported does not stop the others; the result is false if any failed, unless failures are allowed. A named sub-realm fails with the library's words and needs no file. A named realm without a password policy file, or a config folder without a realms folder, fails the command whatever the option says; a realm folder without the file is skipped with a note. The root realm of a Cloud deployment has no password policy: naming it needs no file.
 */
export async function configManagerImportPasswordPolicy(
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  printMessage('Updating password policy');
  const named = namedRealm(realm);
  // a sub-realm (a path of names, where the deployment has them) is the library's to answer: it does not handle its password policy and says so, without a
  // request, so no file is looked for. A named realm that cannot be pushed fails whatever the option says
  const subRealm =
    named !== undefined &&
    named !== '/' &&
    named.includes('/') &&
    frodo.state.getDeploymentType() !== CLOUD_DEPLOYMENT_TYPE_KEY;
  const run = new OperationRun({
    unit: 'realm',
    allowFailures: allowFailures && !subRealm,
  });
  let missing: { words: string } | undefined;
  const succeeded = await pushIntoFolder(
    async (folderReader) => {
      // the folder of a realm that is a link out of the tree is one failed realm, and the others are pushed
      const reader = namingLinkedFolders(folderReader, 'realms');
      if (named === undefined) {
        if ((await reader.listDirectory('realms')) === undefined) {
          missing = {
            words: `There is no 'realms' folder in '${frodo.utils.getWorkingDirectory()}', so there are no password policies to push.`,
          };
          return [];
        }
      } else if (
        // the root realm of a Cloud deployment has no password policy: the library leaves it alone, and so does the command, as it
        // always did, whether the tree holds a file for it or not
        !(
          named === '/' &&
          frodo.state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
        ) &&
        !subRealm
      ) {
        const path = passwordPolicyPath(named);
        if (
          path !== undefined &&
          (await reader.readFile(path).catch(() => '')) === undefined
        ) {
          missing = {
            words: `There is no password policy file for realm '${named}': expected '${frodo.utils.getFilePath(path)}'.`,
          };
          return [];
        }
      }
      return frodo.idm.config.pushPasswordPolicyConfig(reader, named);
    },
    'password policies',
    run
  );
  if (succeeded === undefined) return false;
  if (missing !== undefined) {
    printMessage(missing.words, 'error');
    return false;
  }
  return run.finish();
}
