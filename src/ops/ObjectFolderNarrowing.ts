import {
  type FileSetEntry,
  type FileSetReader,
  type PullResult,
  type VirtualFile,
} from '@rockcarver/frodo-lib';
import { referencedFilePath } from '../utils/ConfigTreePath';
import type { PlaceholderEnvironment } from './AgentKeySets';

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
 * Both are pure but for what the reader reads: no file system, no output, no call of the library. What a push needs from the
 * library and the working directory (the values that fill a placeholder, the test for a link that cannot be followed) comes in as
 * a parameter ({@link PushSurroundings}).
 */

/** A JSON object as the files of a file set hold it. */
export type JsonObject = Record<string, unknown>;

/**
 * The text of a value, or an empty text when the value is not a text (the name of a file that a JSON refers to).
 * @param {unknown} value what a JSON holds where a text should be
 * @returns {string} the text, or an empty text
 */
export const textOf = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/**
 * The text with every `\\${` (two backslashes) written as `${`: the escape that a pull writes for a `${` of the tenant.
 *
 * The library has this function on its facade (`frodo.utils.unescapePlaceholders`) and this module keeps a copy of it, for two
 * reasons: this module takes only the types of the library and never calls it, so that its tests need no fake of the library,
 * and the heritage tests that stand in for the library answer every call of the facade with a promise, which a text function
 * cannot use. The copy is pinned against the library's function in `test/unit/ObjectFolderNarrowing.test.js` (the spellings of
 * the table of `ConfigManagerObjectFoldersFakeTenant.test.js`), so a change of the escape in the library turns a test red.
 * @param {string} text the text of a file
 * @returns {string} the text with the escaped `${` unescaped
 */
export function unescapedText(text: string): string {
  return text.replace(/\\\\\${/g, '${');
}

/** A placeholder in the text of a file, with the backslashes in front of it that escape it (the library's pattern). */
const PLACEHOLDER_IN_TEXT = /\\*?\${.*?}/g;

/**
 * The value that fills a placeholder: the value that the state holds for the name and, only when the state's switch is on and
 * the state holds none, the variable of that name in the environment of the process. `${BASE64:NAME}` is decoded from Base64.
 * @param {string} placeholder the placeholder as the text holds it (`${NAME}`)
 * @param {PlaceholderValues} values where the values are
 * @returns {string} the value
 * @throws {Error} if there is no value for the name
 */
function valueOfPlaceholder(
  placeholder: string,
  values: PlaceholderValues
): string {
  let name = placeholder.replace(/\${(.*)}/, '$1');
  const decode = name.startsWith('BASE64:');
  if (decode) name = name.substring('BASE64:'.length);
  let value: unknown = values.getEnv(name);
  if (
    value === undefined &&
    values.getUseProcessEnvironmentForPlaceholders?.() === true &&
    Object.prototype.hasOwnProperty.call(process.env, name)
  ) {
    value = process.env[name];
  }
  if (typeof value !== 'string') {
    throw new Error(`No value found for placeholder "${name}"`);
  }
  return decode ? Buffer.from(value, 'base64').toString('utf-8') : value;
}

/**
 * The text of a file of a push with its placeholders filled, as the library fills them before it parses the file: `${NAME}` is
 * replaced by the value of the state (`-E`, `--env-file`; the process environment only when the state's switch is on), a
 * placeholder that is escaped with two backslashes in front is not filled and is written without them, and a value is put in
 * as it is (it is not read again).
 *
 * The library does not give this function out (its facade has `readJsonFile`, which reads a file of the disk, and
 * `unescapePlaceholders`, not the fill of a text), and the narrowing has to decide on the text that the library will parse: a
 * file whose `${X}` stands where a number, a boolean or a list does is not JSON until `-E` has filled it. The copy is pinned
 * against `frodo.utils.readJsonFile` in `test/unit/ObjectFolderNarrowing.test.js`.
 * @param {string} text the text of a file
 * @param {PlaceholderValues} values where the values of the placeholders are
 * @returns {string} the text with the placeholders filled
 * @throws {Error} if a placeholder has no value
 */
export function filledText(text: string, values: PlaceholderValues): string {
  let filled = '';
  let from = 0;
  for (const found of text.matchAll(PLACEHOLDER_IN_TEXT)) {
    const placeholder = found[0];
    filled += unescapedText(text.slice(from, found.index));
    filled += placeholder.startsWith('\\\\')
      ? unescapedText(placeholder)
      : valueOfPlaceholder(placeholder, values);
    from = found.index + placeholder.length;
  }
  return filled + unescapedText(text.slice(from));
}

/** Where the values that fill a placeholder are: the state of the library (`frodo.state`). */
export type PlaceholderValues = Pick<
  PlaceholderEnvironment,
  'getEnv' | 'getUseProcessEnvironmentForPlaceholders'
>;

/**
 * The object that a parsed text is, or undefined for a value that is not a JSON object.
 * @param {unknown} value what `JSON.parse` gave
 * @returns {JsonObject | undefined} the object
 */
export function asObject(value: unknown): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

/**
 * Parses the text of a file that a pull gave as one JSON object, the way the library reads it: a `${` that the file holds as
 * `\\${` is the text `${` (the first of the three differences that the library's file sets have, https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md),
 * so a name that holds one is compared as the library will push it. A pull gives no placeholder that a value fills (it writes
 * every `${` escaped), so nothing is filled here; a push fills the text first ({@link filledText}).
 * @param {string | undefined} text the text of the file
 * @returns {JsonObject | undefined} the object, or undefined when the text is not there, is not JSON or is not an object
 */
function jsonObjectOf(text: string | undefined): JsonObject | undefined {
  if (text === undefined) return undefined;
  try {
    return asObject(JSON.parse(unescapedText(text)));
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
  /** The paths of the files that could not be read as JSON and were left alone, because the object that was named is in another file. */
  leftOut: string[];
};

/** A new record of what the reader of a push has seen: nothing yet. */
export const nothingSeen = (): ObjectFolderSeen => ({
  folderMissing: false,
  found: false,
  leftOut: [],
});

/**
 * Why an object cannot be pushed although the library would accept it: a file reference that leaves the folder of the object.
 * The library keeps a reference with a path as it is (a file of the IDM server, `script/x.js`) and never reads a file outside
 * the folder, but a path that goes up (`..`), is absolute, holds a backslash or starts with a drive letter is no file of the
 * folder and no file of the server either, so the push refuses the object, as it always did. A reference that stays inside
 * the folder is not refused. The walk covers every script (`type` `text/javascript` with a `file`) below the object, at any
 * depth, and, when a push of all the objects asks for it (`ownFile`), the `file` of the object itself, as that push always
 * read it. It is the `refusal` of a {@link PushScan}.
 * @param {JsonObject} object the object, as its file holds it
 * @param {string} folder the folder of the object in the file set (`managed-objects/alpha_user`), which the references are relative to
 * @param {boolean} ownFile whether the `file` of the object itself is a reference that the push refuses when it leaves the folder
 * @returns {string | undefined} the words of the refusal, or undefined when every reference stays inside the folder
 */
export function whyReferenceLeavesFolder(
  object: JsonObject,
  folder: string,
  ownFile: boolean
): string | undefined {
  // the objects that hold a reference: the object itself, and every script below it
  const holders: JsonObject[] = [];
  if (ownFile && object.file) holders.push(object);
  const left: unknown[] = Object.values(object);
  while (left.length > 0) {
    const value = left.pop();
    if (Array.isArray(value)) {
      left.push(...value);
    } else if (typeof value === 'object' && value !== null) {
      const node = value as JsonObject;
      if (node.type === 'text/javascript' && node.file) {
        holders.push(node);
      } else {
        left.push(...Object.values(node));
      }
    }
  }
  for (const holder of holders) {
    try {
      referencedFilePath(folder, holder.file as string);
    } catch (error) {
      return (error as Error).message;
    }
  }
  return undefined;
}

/** What the reader of a push says about the files of the folder of the type besides the choice of the object that was named. */
export type PushScan = {
  /**
   * The push names one object (`-i`, `-n`). A file that cannot be read as the JSON of an object is the library's to fail, as it
   * is for a push of all the objects, unless the named object was found in another file: then the file is left alone (the
   * named object is written and the run does not fail for a neighbour), and `seen.leftOut` tells the caller, who says it.
   */
  named?: boolean;
  /**
   * The member that holds the id of an object (`_id`, or `name` for a mapping), or the path of members that holds it, with a dot
   * between them (`_type._id` for a service, whose `_id` is empty). Default: `_id`.
   */
  idProperty?: string;
  /**
   * Whether an object cannot be pushed for a reason that the library does not see, decided on the JSON of the object and the
   * name of its folder or file. The words are the reason; the library reads the file as one that cannot be read, so the object
   * is the error of its own outcome (a replacement of a whole configuration is refused with it, as for any folder that cannot
   * be used).
   */
  refusal?: (object: JsonObject, name: string) => string | undefined;
  /**
   * Only for the types whose objects are the `.json` files of one folder (`readerOfFiles`): a folder whose name ends in `.json`
   * is listed as a file, so that the library reads it and fails it with the words of the reader (`The path ... is a directory,
   * not a file.`), as the push of every other type does. Without it the folder is left alone, as the push of the connectors does.
   */
  directoryNamedLikeAFileFails?: boolean;
};

/** What the scan of one file or folder of the type made of it. */
export type ScannedEntry = {
  /** The entry of the listing. */
  entry: FileSetEntry;
  /** The path of the JSON file of the object. */
  path: string;
  /** What the JSON holds, when it is a JSON object. */
  object?: JsonObject;
  /** The file could not be read, filled or parsed, or is no JSON object: the library fails it. */
  broken: boolean;
};

/**
 * Reads the file of an object as the library will parse it, and tells what it holds. The text is read and filled from the same
 * values (`-E`, `--env-file`) that the library fills it from: no value for a placeholder, or no JSON, is the library's to fail
 * (`broken`); a file that is not there is nothing to push for the library (not `broken`).
 * @param {FileSetReader} reader the reader of the working directory
 * @param {FileSetEntry} entry the entry of the listing
 * @param {string} path the path of the JSON file of the object
 * @param {PlaceholderValues} values where the values of the placeholders are
 * @returns {Promise<ScannedEntry>} what the scan saw
 */
export async function scannedEntry(
  reader: FileSetReader,
  entry: FileSetEntry,
  path: string,
  values: PlaceholderValues
): Promise<ScannedEntry> {
  try {
    const text = await reader.readFile(path);
    if (text === undefined) return { entry, path, broken: false };
    const object = asObject(JSON.parse(filledText(text, values)));
    return { entry, path, object, broken: object === undefined };
  } catch {
    return { entry, path, broken: true };
  }
}

/** The words for a file that holds an id that a file before it holds too. */
function sameIdWords(
  path: string,
  others: string[],
  idProperty: string
): string {
  return `The file ${path} holds the same ${idProperty} as the file${others.length > 1 ? 's' : ''} ${others.join(', ')}.`;
}

/**
 * Decides which of the scanned entries of the folder of the type the library is given to read, and which of them it can only
 * fail. Nothing narrows a push that names no object (`choose` is undefined): every entry is kept. The rules, in this order:
 * - an object that `choose` does not keep is not listed, so the library never reads it;
 * - when the caller gives a `scan`, an object whose id another file holds too is refused with the same words in both files, whichever of them is read first: a
 *   tree that holds one id twice has no single source of truth, and writing one of the two would be a guess made on the tenant;
 * - an object that `scan.refusal` refuses is refused with its reason;
 * - a file that cannot be read as the JSON of an object is kept for the library to fail, unless the push names an object that
 *   was found in another file: then it is left alone and named in `seen.leftOut`.
 * @param {ScannedEntry[]} scanned what the scan saw, in the order of the listing
 * @param {((object: JsonObject) => { keep: boolean; found: boolean }) | undefined} choose says for the JSON of an object whether the push reads it and whether it is the object that was named
 * @param {PushScan | undefined} scan what the caller says about the files besides the choice
 * @param {{ found: boolean; leftOut: string[] }} seen where the reader tells what it met
 * @returns {{ kept: FileSetEntry[]; refused: Map<string, string> }} the entries that the library is given, and the reason for each file that is refused
 */
export function listedAfterScan(
  scanned: ScannedEntry[],
  choose:
    ((object: JsonObject) => { keep: boolean; found: boolean }) | undefined,
  scan: PushScan | undefined,
  seen: { found: boolean; leftOut: string[] }
): { kept: FileSetEntry[]; refused: Map<string, string> } {
  const idProperty = scan?.idProperty ?? '_id';
  const idOf = (object: JsonObject): unknown =>
    idProperty
      .split('.')
      .reduce<unknown>((value, member) => asObject(value)?.[member], object);
  const holders = new Map<string, string[]>();
  // a caller that gives no `scan` (the types of folders of the earlier steps) keeps its own rules: no refusal of two files
  for (const { object, path } of scan === undefined ? [] : scanned) {
    const id = object ? idOf(object) : undefined;
    if (typeof id !== 'string' || id === '') continue;
    holders.set(id, [...(holders.get(id) ?? []), path]);
  }
  const kept: FileSetEntry[] = [];
  const refused = new Map<string, string>();
  const unreadable: ScannedEntry[] = [];
  for (const entry of scanned) {
    const { object, path } = entry;
    if (object === undefined) {
      if (entry.broken) unreadable.push(entry);
      else kept.push(entry.entry);
      continue;
    }
    const choice = choose ? choose(object) : { keep: true, found: false };
    if (choice.found) seen.found = true;
    if (!choice.keep) continue;
    kept.push(entry.entry);
    const id = idOf(object);
    const others =
      typeof id === 'string'
        ? (holders.get(id) ?? []).filter((held) => held !== path)
        : [];
    const reason =
      others.length > 0
        ? sameIdWords(path, others, idProperty)
        : scan?.refusal?.(object, entry.entry.name);
    if (reason !== undefined) refused.set(path, reason);
  }
  for (const entry of unreadable) {
    if (scan?.named && seen.found) seen.leftOut.push(entry.path);
    else kept.push(entry.entry);
  }
  return { kept, refused };
}

/**
 * The words that say a file was left alone: it cannot be read as the JSON of an object, and the object that was named is in another file.
 * @param {string} path the path of the file
 * @param {string} noun what the objects of the type are called (`remote proxy`)
 * @returns {string} the message
 */
export function leftAloneWords(path: string, noun: string): string {
  return `The file ${path} cannot be read as the JSON of a ${noun}, and the ${noun} that was named is in another file, so it was left alone.`;
}

/** What the reader of a push needs from outside this module. */
export interface PushSurroundings {
  /** Where the values are that fill the placeholders of a file: the state of the library. */
  values: PlaceholderValues;
  /**
   * Whether an entry of the folder of the type is a link that the reader cannot follow (it leaves the folder of the file set,
   * leads nowhere or loops).
   */
  isLinkThatCannotBeFollowed: (setPath: string) => Promise<boolean>;
}

/**
 * The reader that a push of a type with a folder for each object is given. It is the reader of the working directory, and it
 * tells `seen` when the folder of the type is not there.
 *
 * A link in the folder of the type that cannot be followed is listed as a folder. The reader lists such a link as a name that
 * is not a directory, and the library leaves a name that is not a directory alone, so the folder of an object that is a link
 * out would be skipped, with exit code 0 and nothing said. Listed as a folder, the library lists it, the reader rejects with
 * the words of the link, and the folder is one failed object that names it, as the folder of the type that is a link is
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md,
 * a command that runs many operations runs them all, then fails if any failed). The library gives no finding for it: the
 * contract of its reader is that a name that is not a directory is not its own. The agents do the same
 * (`namingLinkedTypeFolders` in `FrConfigOauth2AgentOps.ts`).
 *
 * When an object is named, or a filter is given, the listing of the folder of the type holds the folders whose JSON `choose`
 * keeps, and the folders whose JSON cannot be read, filled and parsed (the library fails those, so that a broken file next to
 * the named one still fails the run), and nothing else: a folder that holds another object is not listed, so the library never
 * reads it. Which object a folder holds is decided on the text that the library will parse, that is, on the text with its
 * placeholders filled from the same values (`-E`, `--env-file`): a file that is JSON only once `-E` has filled an unquoted
 * `${X}` is the object that it holds, and is left out when it is not the named one. A file whose placeholder has no value, or
 * that is no JSON object even when filled, is kept and fails in the library. Entries that are not directories go through,
 * because the library leaves them alone.
 * @param {FileSetReader} reader the reader of the working directory
 * @param {string} folder the folder of the type in the file set (`endpoints`)
 * @param {((object: JsonObject) => { keep: boolean; found: boolean }) | undefined} choose says for the JSON of an object whether the push reads it (`keep`) and whether it is the object that was named (`found`); undefined when nothing narrows the push
 * @param {ObjectFolderSeen} seen where the reader tells what it met
 * @param {PushSurroundings} surroundings the values that fill a placeholder, and the test for a link that cannot be followed
 * @returns {FileSetReader} the reader for the library
 */
export function readerOfObjectFolders(
  reader: FileSetReader,
  folder: string,
  choose:
    ((object: JsonObject) => { keep: boolean; found: boolean }) | undefined,
  seen: ObjectFolderSeen,
  surroundings: PushSurroundings,
  scan?: PushScan
): FileSetReader {
  const { values, isLinkThatCannotBeFollowed } = surroundings;
  const refused = new Map<string, string>();
  /** An entry that is a link that cannot be followed is a folder, so that the library lists it and fails it. */
  const namedIfLinked = async (entry: FileSetEntry): Promise<FileSetEntry> => {
    if (entry.isDirectory) return entry;
    try {
      return (await isLinkThatCannotBeFollowed(`${folder}/${entry.name}`))
        ? { ...entry, isDirectory: true }
        : entry;
    } catch {
      return entry;
    }
  };
  return {
    readFile: async (filePath) => {
      const reason = refused.get(filePath);
      if (reason !== undefined) throw new Error(reason);
      return reader.readFile(filePath);
    },
    listDirectory: async (listed) => {
      const listing = await reader.listDirectory(listed);
      if (listed !== folder) return listing;
      if (listing === undefined) {
        seen.folderMissing = true;
        return listing;
      }
      const entries = await Promise.all(listing.map(namedIfLinked));
      if (choose === undefined && scan === undefined) return entries;
      const passed: FileSetEntry[] = [];
      const scanned: ScannedEntry[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory) {
          passed.push(entry);
          continue;
        }
        scanned.push(
          await scannedEntry(
            reader,
            entry,
            `${folder}/${entry.name}/${entry.name}.json`,
            values
          )
        );
      }
      const listedAfter = listedAfterScan(scanned, choose, scan, seen);
      for (const [path, reason] of listedAfter.refused) {
        refused.set(path, reason);
      }
      // the listing as it was, without the entries that the library is not given: the order is the order of its writes
      const given = new Set([...passed, ...listedAfter.kept]);
      return entries.filter((entry) => given.has(entry));
    },
  };
}
