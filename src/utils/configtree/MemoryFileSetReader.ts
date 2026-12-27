import {
  frodo,
  type FileSetEntry,
  type FileSetReader,
} from '@rockcarver/frodo-lib';
import { shownIdInSingleQuotes } from '../PlainName';

/**
 * A reader of a file set that holds its files in memory: the `FileSetReader` that a push is given when the files are a
 * map of paths to text (a test, or a caller that built the text itself). The library exports the type of a reader and
 * not a reader of its own, and `fsFileSetReader` reads a folder.
 *
 * The reader keeps the contract of the library's `FileSetReader`:
 * - A path is relative to the root of the set, with `/` between the parts, and every call checks it with
 *   `frodo.utils.assertFileSetPath` before anything else: an empty path (the root cannot be listed), an absolute path, a
 *   `..` part, a backslash, a control character (NUL included) or a lone surrogate rejects. A path in the map that the
 *   gate refuses is refused when the reader is made.
 * - A directory exists when a file lies below it. It lists its direct children, sorted by name in ordinal order (by UTF-16
 *   code unit), and a child that has something below it is a directory. A directory or a file that is not there gives
 *   `undefined`.
 * - A file asked for as a directory, a directory asked for as a file, and a path that is a file and also holds files
 *   below it (`a` and `a/b.json`, which no file system holds) reject.
 * - A path is looked up as it is written: `A.json` is not `a.json`. The reader never writes, and what it serves is a
 *   copy of the map as it was when the reader was made.
 * @param {ReadonlyMap<string, string> | Readonly<Record<string, string>>} files the files: the path of each file and its text
 * @returns {FileSetReader} the reader
 * @throws {Error} if a path is not a path of a file set, a text is not text, or a file is also a directory
 */
export function memoryFileSetReader(
  files: ReadonlyMap<string, string> | Readonly<Record<string, string>>
): FileSetReader {
  const entries: [string, unknown][] =
    files instanceof Map ? [...files] : Object.entries(files);
  const texts = new Map<string, string>();
  /** The directories that exist, each with its direct children (name to whether it is a directory). */
  const directories = new Map<string, Map<string, boolean>>();
  directories.set('', new Map());
  for (const [path, text] of entries) {
    frodo.utils.assertFileSetPath(path);
    if (typeof text !== 'string') {
      throw new Error('A file of a file set holds text.');
    }
    texts.set(path, text);
  }
  for (const path of texts.keys()) {
    const parts = path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const directory = parts.slice(0, i).join('/');
      const name = parts[i];
      const isDirectory = i < parts.length - 1;
      const children = directories.get(directory) ?? new Map<string, boolean>();
      directories.set(directory, children);
      if (children.has(name) && children.get(name) !== isDirectory) {
        throw new Error('A path of a file set is both a file and a directory.');
      }
      children.set(name, isDirectory);
      if (isDirectory && !directories.has(parts.slice(0, i + 1).join('/'))) {
        directories.set(parts.slice(0, i + 1).join('/'), new Map());
      }
    }
  }

  return {
    async listDirectory(setPath: string): Promise<FileSetEntry[] | undefined> {
      frodo.utils.assertFileSetPath(setPath);
      if (texts.has(setPath)) {
        throw new Error(
          `The path ${shownIdInSingleQuotes(setPath)} is a file, not a directory.`
        );
      }
      const children = directories.get(setPath);
      if (!children) return undefined;
      return [...children]
        .map(([name, isDirectory]) => ({ name, isDirectory }))
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },

    async readFile(setPath: string): Promise<string | undefined> {
      frodo.utils.assertFileSetPath(setPath);
      if (directories.has(setPath)) {
        throw new Error(
          `The path ${shownIdInSingleQuotes(setPath)} is a directory, not a file.`
        );
      }
      return texts.get(setPath);
    },
  };
}
