import {
  type FileSetEntry,
  type FileSetReader,
  type PullResult,
  type VirtualFile,
} from '@rockcarver/frodo-lib';

/**
 * Two helpers for a configuration type whose objects each have a folder of their own (custom nodes, endpoints, schedules, and
 * later the email templates): the library's pull gives every object of the type and its push takes every folder of the type,
 * and neither can name one object, so a command that names one (`-i`, `-n`) narrows what the library gives
 * ({@link narrowedObjectPull}) and what the library is given to read ({@link readerOfObjectFolders}). The same narrowing
 * serves the four types, because their file sets have the same shape: `<folder of the type>/<name>/<name>.json` for the
 * object and the files that the JSON refers to next to it, in the same folder
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The narrowing goes when the library takes the name itself.
 *
 * Both are pure but for what the reader reads: no file system, no state, no output.
 */

/** A JSON object as the files of a file set hold it. */
type JsonObject = Record<string, unknown>;

/**
 * The text of a value, or an empty text when the value is not a text (the name of a file that a JSON refers to).
 * @param {unknown} value what a JSON holds where a text should be
 * @returns {string} the text, or an empty text
 */
export const textOf = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/**
 * Parses the text of a file as one JSON object, the way the library reads it: a `${` that the file holds as `\\${` is the
 * text `${` (the first of the three differences that the library's file sets have, https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md),
 * so a name that holds one is compared as the library will push it. A placeholder that a value fills (`${NAME}`) is not
 * filled here: the name that is compared is the one that the file holds.
 * @param {string | undefined} text the text of the file
 * @returns {JsonObject | undefined} the object, or undefined when the text is not there, is not JSON or is not an object
 */
function jsonObjectOf(text: string | undefined): JsonObject | undefined {
  if (text === undefined) return undefined;
  try {
    const value: unknown = JSON.parse(text.replace(/\\\\\${/g, '${'));
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as JsonObject)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The name of the folder of an object that a path of a file set lies in.
 * @param {string} folder the folder of the type (`endpoints`, `custom-nodes/nodes`)
 * @param {string} filePath the path of a file of the set
 * @returns {string | undefined} the name of the object's folder, or undefined for a path that is not below the folder of the type
 */
function objectFolderOf(folder: string, filePath: string): string | undefined {
  if (!filePath.startsWith(`${folder}/`)) return undefined;
  const [name, ...rest] = filePath.slice(folder.length + 1).split('/');
  return rest.length > 0 ? name : undefined;
}

/**
 * What a pull gave, without the entries that are not objects of the type (`not-of-type`). The commands left such entries out
 * without a word (the system entries that a tenant always has: the settings of the scheduler, the endpoints that are
 * files on the server), and a warning on every run would teach people to ignore warnings. Every other finding stays.
 * @param {PullResult} pulled what the library gave
 * @returns {PullResult} the same file set and the findings that are not `not-of-type`
 */
export function withoutNotOfType(pulled: PullResult): PullResult {
  return {
    fileSet: pulled.fileSet,
    findings: pulled.findings.filter(
      (finding) => finding.kind !== 'not-of-type'
    ),
  };
}

/**
 * What a pull gave, cut down to the one object that was named: the folder of that object (its JSON and the files next to
 * it) and the findings about its id (a run that names an object shows no finding about another entry). The folders that
 * the set owns are kept for a file that is left, so that the file is written where the set puts it.
 * @param {PullResult} pulled what the library gave for every object of the type
 * @param {string} folder the folder of the type in the file set (`endpoints`)
 * @param {{ matches: (object: JsonObject) => boolean; findingId?: string }} wanted which object was named: `matches` is asked for the JSON of each object (the id or the display name that the command was given), `findingId` is the id whose findings are kept (not there when the name cannot tell an id, as a display name cannot)
 * @returns {PullResult} the folder and the findings of that object, none if the tenant has no such object
 */
export function narrowedObjectPull(
  pulled: PullResult,
  folder: string,
  wanted: { matches: (object: JsonObject) => boolean; findingId?: string }
): PullResult {
  const kept = new Set<string>();
  for (const file of pulled.fileSet.files) {
    const name = objectFolderOf(folder, file.path);
    if (name === undefined || file.path !== `${folder}/${name}/${name}.json`) {
      continue;
    }
    const object = jsonObjectOf(file.content);
    if (object !== undefined && wanted.matches(object)) kept.add(name);
  }
  const files: VirtualFile[] = pulled.fileSet.files.filter((file) => {
    const name = objectFolderOf(folder, file.path);
    return name !== undefined && kept.has(name);
  });
  return {
    fileSet: {
      files,
      ownedFolders: files.length > 0 ? pulled.fileSet.ownedFolders : [],
    },
    findings: pulled.findings.filter(
      (finding) =>
        wanted.findingId !== undefined && finding.id === wanted.findingId
    ),
  };
}

/** What the reader of a push saw of the folder of the type, for the message after the push. */
export type ObjectFolderSeen = {
  /** The push asked for the folder of the type and there is none. */
  folderMissing: boolean;
  /** A folder of the object that was named was listed. */
  found: boolean;
};

/** A new record of what the reader of a push has seen: nothing yet. */
export const nothingSeen = (): ObjectFolderSeen => ({
  folderMissing: false,
  found: false,
});

/**
 * The reader that a push of a type with a folder for each object is given. It is the reader of the working directory, and it
 * tells `seen` when the folder of the type is not there. When an object is named, or a filter is given, the listing of the
 * folder of the type holds the folders whose JSON `choose` keeps, and the folders whose JSON cannot be read or parsed (the
 * library fails those, so that a broken file next to the named one still fails the run), and nothing else: a folder that
 * holds another object is not listed, so the library never reads it. Entries that are not directories go through, because the
 * library leaves them alone.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string} folder the folder of the type in the file set (`endpoints`)
 * @param {((object: JsonObject) => { keep: boolean; found: boolean }) | undefined} choose says for the JSON of an object whether the push reads it (`keep`) and whether it is the object that was named (`found`); undefined when nothing narrows the push
 * @param {ObjectFolderSeen} seen where the reader tells what it met
 * @returns {FileSetReader} the reader for the library
 */
export function readerOfObjectFolders(
  reader: FileSetReader,
  folder: string,
  choose:
    ((object: JsonObject) => { keep: boolean; found: boolean }) | undefined,
  seen: ObjectFolderSeen
): FileSetReader {
  return {
    readFile: (filePath) => reader.readFile(filePath),
    listDirectory: async (listed) => {
      const entries = await reader.listDirectory(listed);
      if (listed !== folder) return entries;
      if (entries === undefined) {
        seen.folderMissing = true;
        return entries;
      }
      if (choose === undefined) return entries;
      const kept: FileSetEntry[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory) {
          kept.push(entry);
          continue;
        }
        let object: JsonObject | undefined;
        try {
          object = jsonObjectOf(
            await reader.readFile(`${folder}/${entry.name}/${entry.name}.json`)
          );
        } catch {
          // a file that cannot be read is the library's to fail
          kept.push(entry);
          continue;
        }
        if (object === undefined) {
          // a folder without its JSON is nothing to push for the library; a file that is not JSON or not an object is its to fail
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
