import { frodo } from '@rockcarver/frodo-lib';
import { pullToFolder, pushIntoFolder } from '../ops/FileSetRuns';
import {
  narrowedFilePull,
  nothingSeenOfFiles,
  readerOfFiles,
  withoutEmptyFolders,
} from '../ops/FlatFileNarrowing';
import { leftAloneWords, withoutNotOfType } from '../ops/ObjectFolderNarrowing';
import { nameInFolder } from '../utils/ConfigTreePath';
import { printError, printMessage } from '../utils/Console';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';

const { DEFAULT_REALM_KEY } = frodo.utils.constants;

/** The folder of the organization privileges in the file set of the library. */
const ORG_PRIVILEGES_FOLDER = 'org-privileges';

/**
 * The organization privileges: pull and push.
 *
 * The pull and the push are the library's file-set functions (`pullOrgPrivilegesConfig`, `pushOrgPrivilegesConfig`), run
 * through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two
 * commands and the steps of `pull all`, `pull all-static` and `push all-static` call. The library has no way to name one
 * configuration, so the CLI narrows what the library gives (a pull keeps the file of the named configuration) and what the
 * library may read (a push lists the file of the named configuration only), which goes when the library takes the name itself
 * (`src/ops/FlatFileNarrowing.ts`). The id of a configuration is the `_id` that its file holds, never the name of the file.
 */

/** The realm that a command names, or undefined for every realm (the default realm key is no name). */
const namedRealm = (realm?: string): string | undefined =>
  realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;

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
        await frodo.idm.config.pullOrgPrivilegesConfig(namedRealm(realm))
      );
      if (name !== undefined) {
        pulled = narrowedFilePull(pulled, name);
        // a realm that has no configuration is only a notice for the library: what was named has to exist
        addressed =
          pulled.fileSet.files.length > 0 ||
          pulled.findings.some((finding) => finding.kind !== 'notice');
      }
      return withoutEmptyFolders(pulled);
    },
    'organization privileges',
    { unit: 'configuration', allowFailures }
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
 * imported even when another one failed, and one summary names the failed ones.
 * @param {string} name Optional id of the organization privileges configuration to import. All files when omitted.
 * @param {boolean} allowFailures True to succeed although some configurations could not be imported (the failures are still summarised)
 * @return {Promise<boolean>} False if the org-privileges folder is missing, the named configuration has no file, or a file cannot be imported (unless failures are allowed), true otherwise
 */
export async function configManagerImportOrgPrivileges(
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    // `.` and `..` name no configuration: the words of a pull
    if (name) nameInFolder(name);
  } catch (error) {
    printError(error, 'Error pushing org privileges');
    return false;
  }
  const run = new OperationRun({ unit: 'configuration', allowFailures });
  const seen = nothingSeenOfFiles();
  const folder = `${frodo.utils.getWorkingDirectory()}/${ORG_PRIVILEGES_FOLDER}`;
  const succeeded = await pushIntoFolder(
    (reader) =>
      frodo.idm.config.pushOrgPrivilegesConfig(
        readerOfFiles(
          reader,
          ORG_PRIVILEGES_FOLDER,
          name !== undefined
            ? (configuration) => {
                const named = configuration._id === name;
                return { keep: named, found: named };
              }
            : undefined,
          seen,
          frodo.state,
          { named: name !== undefined }
        )
      ),
    'organization privileges',
    run
  );
  if (succeeded === undefined) return false;
  for (const left of seen.leftOut) {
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
  if (name !== undefined && !seen.found && !run.hasFailures) {
    printMessage(
      `Organization privileges configuration '${printable(name)}' not found: no file in ${folder} holds the _id '${printable(name)}'.`,
      'error'
    );
    return false;
  }
  return run.finish();
}
