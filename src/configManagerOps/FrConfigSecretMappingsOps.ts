import {
  frodo,
  type FileSetReader,
  type PullResult,
} from '@rockcarver/frodo-lib';
import {
  namingLinkedFolders,
  pullToFolder,
  pushIntoFolder,
  pushSurroundings,
} from '../ops/FileSetRuns';
import {
  narrowedFilePull,
  nothingSeenOfFiles,
  readerOfFiles,
  withoutEmptyFolders,
  type FilesSeen,
} from '../ops/FlatFileNarrowing';
import { leftAloneWords, withoutNotOfType } from '../ops/ObjectFolderNarrowing';
import { realmList } from '../utils/configtree/FrConfig';
import { realmFolderOf } from '../utils/ConfigTreePath';
import { OperationRun } from '../utils/OperationRun';
import { printable } from '../utils/PlainName';
import { printMessage, verboseMessage } from '../utils/terminal/Console';

const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;

/**
 * The secret mappings of the ESV secret store: pull and push.
 *
 * The pull and the push are the library's file-set functions (`pullSecretMappingsConfig`, `pushSecretMappingsConfig`), run
 * through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions below keep the names and the arguments that the two
 * commands and the steps of `pull all`, `pull all-static` and `push all-static` call. The library takes the realm itself and
 * has no way to name one mapping, so the CLI narrows what the library gives (a pull keeps the file of the named mapping) and
 * what the library may read (a push lists the file of the named mapping only), which goes when the library takes the name
 * itself (`src/ops/FlatFileNarrowing.ts`). The id of a mapping is the `_id` that its file holds, never the name of the file.
 * A named realm without its folder of mappings fails the push whatever `--allow-failures` says, with the words that the command
 * has always used. A push of every realm reads the list of realms of the tenant, as it always did, and leaves alone the folder of
 * a realm that the tenant does not have: the library reads no list of realms for this type, so it would try the mappings of a
 * realm that is not there (and a push never writes where the tenant has no realm).
 */

/** The realm that a command names, or undefined for every realm (the default realm key is no name). */
const namedRealm = (realm?: string): string | undefined =>
  realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;

/** A folder of the mappings of one realm in the file set of the library: `realms/<realm folder>/secret-mappings`. */
const MAPPINGS_FOLDER = /^realms\/[^/]+\/secret-mappings$/;

/**
 * What a pull gave, cut down to the one mapping that was named: its file (in every realm that has it), the findings about its id
 * (the id of a finding is `<realm folder>/<id>`) and the findings about a realm or the list of realms, which are what a run
 * that names a mapping still has to fail for (a realm that cannot be read may have been the one that holds it).
 * @param {PullResult} pulled what the library gave for every mapping
 * @param {string} name the id of the mapping that was named
 * @returns {PullResult} the files and the findings of that mapping
 */
function narrowedMappingsPull(pulled: PullResult, name: string): PullResult {
  const narrowed = narrowedFilePull(pulled, name);
  return {
    fileSet: narrowed.fileSet,
    findings: pulled.findings.filter((finding) => {
      const slash = finding.id.indexOf('/');
      return slash === -1 || finding.id.slice(slash + 1) === name;
    }),
  };
}

/**
 * Export all secret-mappings for ESV secret store
 * @param {string} name the id of the one mapping to export; every mapping when omitted
 * @param {string} realm the name of the realm to export from
 * @param {boolean} allowFailures True to succeed although some secret mappings could not be exported (the failures are still summarised)
 * @returns {Promise<boolean>} true if successful, false otherwise. A secret mapping or a realm that cannot be exported does not stop the others; the result is false if any failed, unless failures are allowed. A named secret mapping that exists in none of the realms fails the command whatever the option says; nothing to export is a success.
 */
export async function configManagerExportSecretMappings(
  name?: string,
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  let addressed = true;
  const succeeded = await pullToFolder(
    async () => {
      let pulled = withoutNotOfType(
        await frodo.secretStore.pullSecretMappingsConfig(namedRealm(realm))
      );
      if (name) {
        pulled = narrowedMappingsPull(pulled, name);
        // a realm that has no mappings store is only a notice for the library: what was named has to exist
        addressed =
          pulled.fileSet.files.length > 0 ||
          pulled.findings.some((finding) => finding.kind !== 'notice');
      }
      return withoutEmptyFolders(pulled);
    },
    'secret mappings',
    { unit: 'secret mapping', allowFailures }
  );
  if (!addressed) {
    printMessage(
      `Secret mapping '${printable(name ?? '')}' not found.`,
      'error'
    );
    return false;
  }
  return succeeded;
}

/**
 * The names of the folders of the realms of the tenant, that is, the folders below `realms` that a push of every realm may visit
 * (a realm whose name is no name of a folder has none to find; the library never visits the root realm of a Cloud tenant, which has
 * no mappings, so its folder `root` is listed here and left alone there).
 * @return {Promise<Set<string>>} the names of the folders
 */
async function foldersOfTheTenant(): Promise<Set<string>> {
  const folders = new Set<string>();
  for (const realm of await realmList()) {
    try {
      folders.add(realmFolderOf(realm));
    } catch {
      // not a name of a folder: no folder of the tree is this realm
    }
  }
  return folders;
}

/**
 * The reader that a push of the secret mappings is given: for the folder of the mappings of each realm that the library lists, the
 * reader of the working directory narrowed to the mapping that was named (when one was), with what it met kept in a record of
 * its own, so that a file that cannot be read is left alone only when the mapping that was named is in the same folder. When
 * the realms of the tenant are given (a push of every realm), the folder of a realm that is not one of them is not listed.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string | undefined} name the id of the mapping that was named
 * @param {FilesSeen[]} seen where a record of each folder that was listed is put
 * @param {Set<string> | undefined} ofTheTenant the names of the folders of the realms of the tenant
 * @returns {FileSetReader} the reader for the library
 */
function readerOfMappings(
  reader: FileSetReader,
  name: string | undefined,
  seen: FilesSeen[],
  ofTheTenant?: Set<string>
): FileSetReader {
  const folders = new Map<string, FileSetReader>();
  const choose =
    name === undefined
      ? undefined
      : (mapping: { _id?: unknown }) => {
          const found = mapping._id === name;
          return { keep: found, found };
        };
  return {
    readFile: (filePath) =>
      (
        folders.get(filePath.slice(0, filePath.lastIndexOf('/'))) ?? reader
      ).readFile(filePath),
    listDirectory: async (listed) => {
      if (listed === 'realms' && ofTheTenant !== undefined) {
        const entries = await reader.listDirectory(listed);
        return entries?.filter((entry) => {
          if (!entry.isDirectory || ofTheTenant.has(entry.name)) return true;
          verboseMessage(
            `Skipping the folder 'realms/${printable(entry.name)}': the tenant has no realm of that name, nothing to import.`
          );
          return false;
        });
      }
      if (!MAPPINGS_FOLDER.test(listed)) return reader.listDirectory(listed);
      const met = nothingSeenOfFiles();
      seen.push(met);
      const scoped = readerOfFiles(
        reader,
        listed,
        choose,
        met,
        pushSurroundings().fill,
        {
          named: name !== undefined,
          directoryNamedLikeAFileFails: true,
        }
      );
      folders.set(listed, scoped);
      return scoped.listDirectory(listed);
    },
  };
}

/**
 * Import all secret-mappings for ESV secret store, or the one that is named. A file has to hold the id of its mapping (the
 * library refuses a file that holds none, one that holds more than one name, and one whose `secretId` is another text), and the
 * name that is given is found by the `_id` that a file holds. Every file is imported even when another one failed, and one
 * summary names the failed ones.
 * @param {string} name the id of the mapping to import; every mapping when omitted
 * @param {string} realm the name of the realm to import to
 * @param {boolean} allowFailures True to succeed although some secret mappings could not be imported (the failures are still summarised)
 * @returns {Promise<boolean>} true if successful, false otherwise. A secret mapping that cannot be imported does not stop the others; the result is false if any failed, unless failures are allowed. A named realm without a secret-mappings folder (the root realm of a Cloud deployment has none, and none is needed), a named secret mapping that is in no file, and a list of realms that cannot be read (a push of every realm), fail the command whatever the option says.
 */
export async function configManagerImportSecretMappings(
  name?: string,
  realm?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  const named = namedRealm(realm);
  const run = new OperationRun({ unit: 'secret mapping', allowFailures });
  const seen: FilesSeen[] = [];
  let missing: string | undefined;
  const succeeded = await pushIntoFolder(
    async (folderReader) => {
      // the folder of a realm that is a link out of the tree is one failed realm, and the others are pushed
      const reader = namingLinkedFolders(folderReader, 'realms');
      // as before, the realms of the tenant are asked for first, and a push that cannot ask fails
      const ofTheTenant =
        named === undefined ? await foldersOfTheTenant() : undefined;
      // the root realm of a Cloud deployment has no secret mappings: a push that names it has nothing to find and nothing to
      // send, with a folder for it or without, as it always did (a mapping that is named in it is not found)
      if (
        named !== undefined &&
        !(
          named === '/' &&
          frodo.state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
        )
      ) {
        let folder: string | undefined;
        try {
          folder = `realms/${realmFolderOf(named)}/secret-mappings`;
        } catch {
          // the realm is no name of a folder: the library refuses it, with its words
          folder = undefined;
        }
        if (
          folder !== undefined &&
          (await reader.listDirectory(folder)) === undefined
        ) {
          missing = `There is no secret-mappings folder for realm '${named}': expected '${frodo.utils.getFilePath(`${folder}/`)}'.`;
          return [];
        }
      }
      return frodo.secretStore.pushSecretMappingsConfig(
        readerOfMappings(reader, name || undefined, seen, ofTheTenant),
        named
      );
    },
    'secret mappings',
    run
  );
  if (succeeded === undefined) return false;
  for (const left of seen.flatMap((met) => met.leftOut)) {
    printMessage(leftAloneWords(printable(left), 'secret mapping'), 'warn');
  }
  if (missing !== undefined) {
    printMessage(missing, 'error');
    return false;
  }
  // a file that could not be read may have been the named one: its failure says so
  if (name && !seen.some((met) => met.found) && !run.hasFailures) {
    printMessage(`Secret mapping '${printable(name)}' not found.`, 'error');
    return false;
  }
  return run.finish();
}
