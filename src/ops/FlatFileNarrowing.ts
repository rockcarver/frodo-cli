import {
  type FileSetEntry,
  type FileSetReader,
  type PullResult,
  type VirtualFile,
} from '@rockcarver/frodo-lib';
import {
  asObject,
  filledText,
  type JsonObject,
  type PlaceholderValues,
} from './ObjectFolderNarrowing';

/**
 * Two helpers for a configuration type whose objects are each one JSON file in one folder (the connector definitions in
 * `sync/connectors`, the remote proxies in `remote-proxies`): the library's pull gives every object of the type and its push
 * takes every file of the folder, and neither can name one object, so a command that names one (`-i`, `-n`) narrows what the
 * library gives ({@link narrowedFilePull}) and what the library is given to read ({@link readerOfFiles}). The narrowing goes
 * when the library takes the name itself. The types whose objects have a folder each have the same two helpers in
 * `src/ops/ObjectFolderNarrowing.ts`, and the locales their own in `FrConfigLocalesOps.ts`.
 *
 * Both are pure but for what the reader reads: no file system, no output, no call of the library. The id of an object is the
 * `_id` that its file holds and never the name of the file, which a pull may shorten
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets).
 */

/**
 * The id that a file of a pull holds.
 * @param {VirtualFile} file one file of the set that the library gave
 * @returns {string | undefined} the text of `_id`, or undefined when the file holds none or is no JSON
 */
export function idOfPulledFile(file: VirtualFile): string | undefined {
  try {
    const id = (JSON.parse(file.content) as { _id?: unknown })._id;
    return typeof id === 'string' ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a pull gave, cut down to the one object that was named: its file, and the findings about its id (a run that names an
 * object shows no finding about another entry). The folders that the set owns are kept for a file that is left, so that the
 * file is written where the set puts it.
 * @param {PullResult} pulled what the library gave for every object of the type
 * @param {string} wantedId the id of the object that was named (`provisioner.openicf/zion`)
 * @returns {PullResult} the file and the findings of that object, none if the tenant has no such object
 */
export function narrowedFilePull(
  pulled: PullResult,
  wantedId: string
): PullResult {
  const files = pulled.fileSet.files.filter(
    (file) => idOfPulledFile(file) === wantedId
  );
  return {
    fileSet: {
      files,
      ownedFolders: files.length > 0 ? pulled.fileSet.ownedFolders : [],
    },
    findings: pulled.findings.filter((finding) => finding.id === wantedId),
  };
}

/**
 * What a pull gave, but with no folder to make when there is no file to write: a pull of a type that has no object, or none
 * that is left after the narrowing, made no folder before, and a folder `sync/connectors` or `sync/mappings` that exists, empty
 * or not, says that the tree keeps its objects in folders of the types and not in the folders of the applications
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md).
 * @param {PullResult} pulled what a pull gave
 * @returns {PullResult} the same findings and files, and no folder of the set when no file is left
 */
export function withoutEmptyFolders(pulled: PullResult): PullResult {
  return pulled.fileSet.files.length > 0 ||
    pulled.fileSet.ownedFolders.length === 0
    ? pulled
    : { fileSet: { files: [], ownedFolders: [] }, findings: pulled.findings };
}

/** What the reader of a push saw of the folder of the type, for the message after the push. */
export type FilesSeen = {
  /** The push asked for the folder of the type and there is none. */
  folderMissing: boolean;
  /** A file that the choice names as the object that was named was listed. */
  found: boolean;
  /** How many `.json` files the folder held, before any choice left one out. */
  files: number;
};

/** A new record of what the reader of a push has seen: nothing yet. */
export const nothingSeenOfFiles = (): FilesSeen => ({
  folderMissing: false,
  found: false,
  files: 0,
});

/**
 * The reader that a push of a type with one file for each object is given. It is the reader of the working directory, and it
 * tells `seen` when the folder of the type is not there and how many `.json` files it holds.
 *
 * When `choose` is given, the listing of the folder of the type holds the files whose JSON it keeps, and the files that cannot
 * be read, filled and parsed, or that are no JSON object (the library fails those, so that a broken file next to the named one
 * still fails the run), and nothing else: a file that holds another object is not listed, so the library never reads it. Which
 * object a file holds is decided on the text that the library will parse, that is, on the text with its placeholders filled
 * from the same values (`-E`, `--env-file`). Entries that are not `.json` files go through, because the library leaves them
 * alone.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string} folder the folder of the type in the file set (`remote-proxies`)
 * @param {((object: JsonObject) => { keep: boolean; found: boolean }) | undefined} choose says for the JSON of an object whether the push reads it (`keep`) and whether it is the object that was named (`found`); undefined when nothing narrows the push
 * @param {FilesSeen} seen where the reader tells what it met
 * @param {PlaceholderValues} values where the values of the placeholders are (the state of the library)
 * @returns {FileSetReader} the reader for the library
 */
export function readerOfFiles(
  reader: FileSetReader,
  folder: string,
  choose:
    ((object: JsonObject) => { keep: boolean; found: boolean }) | undefined,
  seen: FilesSeen,
  values: PlaceholderValues
): FileSetReader {
  return {
    readFile: (filePath) => reader.readFile(filePath),
    listDirectory: async (listed) => {
      const listing = await reader.listDirectory(listed);
      if (listed !== folder) return listing;
      if (listing === undefined) {
        seen.folderMissing = true;
        return listing;
      }
      const isJsonFile = (entry: FileSetEntry) =>
        !entry.isDirectory && entry.name.endsWith('.json');
      seen.files = listing.filter(isJsonFile).length;
      if (choose === undefined) return listing;
      const kept: FileSetEntry[] = [];
      for (const entry of listing) {
        if (!isJsonFile(entry)) {
          kept.push(entry);
          continue;
        }
        let object: JsonObject | undefined;
        try {
          const text = await reader.readFile(`${folder}/${entry.name}`);
          // the text as the library parses it, filled: no value for a placeholder, or no JSON, is the library's to fail
          object =
            text === undefined
              ? undefined
              : asObject(JSON.parse(filledText(text, values)));
        } catch {
          kept.push(entry);
          continue;
        }
        if (object === undefined) {
          kept.push(entry);
          continue;
        }
        const choice = choose(object);
        if (choice.found) seen.found = true;
        if (choice.keep) kept.push(entry);
      }
      return kept;
    },
  };
}
