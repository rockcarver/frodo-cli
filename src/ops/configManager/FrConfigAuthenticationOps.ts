import { frodo } from '@rockcarver/frodo-lib';
import { realmFolderOf } from '../../utils/ConfigTreePath';
import { OperationRun } from '../../utils/OperationRun';
import { printMessage } from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullToFolder,
  pushIntoFolder,
} from '../FileSetRuns';

const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;

/**
 * The authentication settings of the realms: pull and push.
 *
 * The pull and the push are the library's file-set functions (`pullAuthenticationSettingsConfig`,
 * `pushAuthenticationSettingsConfig`), run through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as
 * the other types are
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
 * The realm that a push of the authentication settings means by the name `root`: the root realm (`/`), as the push has always read
 * it, because the folder of the root realm is `realms/root`. The other types and the pull take `root` for a realm of that name.
 * @param {string | undefined} realm the realm that the command names
 * @returns {string | undefined} the realm, with `root` read as `/`
 */
const rootRealmNamedRoot = (realm: string | undefined): string | undefined =>
  realm === 'root' ? '/' : realm;

/**
 * Export authentication settings in the fr-config-manager format: one file for each realm,
 * `realms/<realm>/realm-config/authentication.json`.
 * Every realm is one operation of an `OperationRun`: a realm that cannot be read is printed and named in one summary, and
 * the others are still written. A realm that does not offer authentication settings is a notice and no failure.
 * @param {string} realm The realm to export from. Every realm when it is left out.
 * @param {boolean} allowFailures True to succeed although some realms could not be exported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to false if the realms cannot be listed or a realm cannot be exported (unless failures are allowed), true otherwise
 */
export async function configManagerExportAuthentication(
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  return pullToFolder(
    () =>
      frodo.authn.settings.pullAuthenticationSettingsConfig(namedRealm(realm)),
    'authentication settings',
    { unit: 'realm', allowFailures }
  );
}

/**
 * Import authentication configuration from the fr-config-manager format.
 * Every realm is one operation: a realm that cannot be imported is printed and named in one summary, and the other realms
 * are still imported. A realm folder that holds other configuration and no authentication settings is skipped with a note.
 * @param {string} realm The realm of the authentication configuration being imported (the name `root` is the root realm). If not supplied, will import all authentication configuration.
 * @param {boolean} allowFailures True to succeed although some realms could not be imported (the failures are still summarised)
 * @return {Promise<boolean>} a promise that resolves to false if the realm folders are missing, the file of a named realm is missing (the root realm of a Cloud deployment has none, and none is needed), or a realm cannot be imported (unless failures are allowed), true otherwise
 */
export async function configManagerImportAuthentication(
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  // the realm `root` is the root realm for this push, as it always was (the folder of the root realm is `root`)
  const named = rootRealmNamedRoot(namedRealm(realm));
  const run = new OperationRun({ unit: 'realm', allowFailures });
  let missing: { words: string; failure: boolean } | undefined;
  const succeeded = await pushIntoFolder(
    async (folderReader) => {
      // the folder of a realm that is a link out of the tree is one failed realm, and the others are pushed
      const reader = namingLinkedFolders(folderReader, 'realms');
      if (named === undefined) {
        if ((await reader.listDirectory('realms')) === undefined) {
          missing = {
            words: `No realms folder found to import authentication settings from: ${frodo.utils.getWorkingDirectory()}/realms`,
            failure: true,
          };
          return [];
        }
      } else if (
        // the root realm of a Cloud deployment has no authentication settings: the library leaves it alone, and so does the
        // command, as it always did, whether the tree holds a file for it or not
        !(
          named === '/' &&
          frodo.state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
        )
      ) {
        // the folder of the root realm is `root`; a realm that cannot be a folder name is the library's to refuse, with its words
        let folder: string | undefined;
        try {
          folder = realmFolderOf(named);
        } catch {
          folder = undefined;
        }
        const file =
          folder === undefined
            ? ''
            : await reader
                .readFile(`realms/${folder}/realm-config/authentication.json`)
                .catch(() => '');
        if (file === undefined) {
          missing = {
            words: 'No authentication file found to import.',
            failure: false,
          };
          return [];
        }
      }
      return frodo.authn.settings.pushAuthenticationSettingsConfig(
        reader,
        named
      );
    },
    'authentication settings',
    run
  );
  if (succeeded === undefined) return false;
  if (missing !== undefined) {
    printMessage(missing.words, missing.failure ? 'error' : undefined);
    return false;
  }
  return run.finish();
}
