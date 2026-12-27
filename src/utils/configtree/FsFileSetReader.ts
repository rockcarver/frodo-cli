import fs from 'node:fs';
import path from 'node:path';
import {
  frodo,
  FrodoError,
  type FileSetEntry,
  type FileSetReader,
} from '@rockcarver/frodo-lib';
import { assertInside, sameOnAnyFileSystem } from '../ConfigTreePath';
import {
  asSetError,
  codeOf,
  containerOf,
  resolveRoot,
  walk,
  type Walked,
} from './FsFileSetRoot';

/**
 * The file-system reader of a file set: the `FileSetReader` that a push is given when its files
 * are in a folder. Every call is a call of the library's contract (a path is relative to the root
 * of the set, with `/` between the parts; `''` is not a path, so the root cannot be listed).
 *
 * - A path that the library gate refuses rejects, before the disk is touched.
 * - A directory or a file that is not there gives `undefined`, and so does a path below a file. A
 *   path in another case or Unicode form than the entry on a case-insensitive disk is not that
 *   entry: `undefined`.
 * - A first folder of a path that is there only under another spelling (`Realms` where `realms` is
 *   asked for) rejects, on every disk. The library says that of the folders below the first one, by
 *   listing the folder above, and it cannot list the root.
 * - A link is followed when its real path is strictly inside the folder; a link that leaves it, a
 *   link whose target is not there and a loop of links reject.
 * - A listing gives the names as the operating system gives them (nothing is decoded or cut), in
 *   ordinal order (by UTF-16 code unit), and a name that the gate refuses is listed as well: a read
 *   of it rejects. A link to a folder inside the container lists as a directory.
 * - A file is read only when it is a regular file, as strict UTF-8; a byte order mark and carriage
 *   returns are kept. A file that cannot be read (no permission, an I/O error, too many open
 *   files) rejects: it is never `undefined`. A file that vanishes between the listing and the read
 *   is `undefined`.
 *
 * Known differences from the reader that the library keeps in memory: a folder that exists on the
 * disk and is empty lists as `[]` even when no set owns it (the disk knows no ownership), and a root
 * that is not there makes every path `undefined`. The reader never writes, never caches, reads no
 * state and takes no name apart: a name is a name.
 * @param {string} root the folder that holds the set (a relative path is resolved against the working directory when it is made; an empty name is refused)
 * @returns {FileSetReader} the reader
 */
export function fsFileSetReader(root: string): FileSetReader {
  const folder = resolveRoot(root);
  let container: string | undefined;

  /** The real path of the folder, kept after the first success. */
  const containerOfCall = async (): Promise<string | undefined> => {
    if (container === undefined) container = await containerOf(folder, false);
    return container;
  };

  return {
    async listDirectory(setPath: string): Promise<FileSetEntry[] | undefined> {
      frodo.utils.assertFileSetPath(setPath);
      const base = await containerOfCall();
      if (base === undefined) return undefined;
      const walked = await walkOf(base, setPath);
      if (walked.state !== 'found') {
        await assertFirstFolderAsSpelled(base, setPath.split('/')[0], walked);
        return undefined;
      }
      let dirents: fs.Dirent[];
      try {
        dirents = await fs.promises.readdir(walked.real, {
          withFileTypes: true,
        });
      } catch (error) {
        if (codeOf(error) === 'ENOENT') return undefined;
        if (codeOf(error) === 'ENOTDIR') {
          throw new Error(`The path '${setPath}' is a file, not a directory.`, {
            // the error without the folders of the machine, not the caught error itself
            // eslint-disable-next-line preserve-caught-error
            cause: asSetError(error, base),
          });
        }
        throw new FrodoError(
          `Error reading ${setPath}`,
          asSetError(error, base)
        );
      }
      const entries: FileSetEntry[] = [];
      for (const dirent of dirents) {
        entries.push({
          name: dirent.name,
          isDirectory:
            dirent.isDirectory() ||
            (dirent.isSymbolicLink() &&
              (await isFolderInside(
                base,
                path.join(walked.real, dirent.name)
              ))),
        });
      }
      return entries.sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0
      );
    },

    async readFile(setPath: string): Promise<string | undefined> {
      frodo.utils.assertFileSetPath(setPath);
      const base = await containerOfCall();
      if (base === undefined) return undefined;
      const walked = await walkOf(base, setPath);
      if (walked.state !== 'found') {
        // a path of one name is a file at the root, which is no folder of the path
        const parts = setPath.split('/');
        if (parts.length > 1) {
          await assertFirstFolderAsSpelled(base, parts[0], walked);
        }
        return undefined;
      }
      let bytes: Buffer;
      try {
        const info = await fs.promises.lstat(walked.real);
        if (info.isDirectory()) {
          throw new Error(`The path '${setPath}' is a directory, not a file.`);
        }
        // a FIFO, a socket or a device is not opened: opening a FIFO waits for a writer
        if (!isRegularFile(info)) {
          throw new Error(`The path '${setPath}' is not a regular file.`);
        }
        const handle = await fs.promises.open(
          walked.real,
          fs.constants.O_RDONLY |
            (fs.constants.O_NOFOLLOW ?? 0) |
            (fs.constants.O_NONBLOCK ?? 0)
        );
        try {
          // the file that was opened is the file that was looked at
          if (!isRegularFile(await handle.stat())) {
            throw new Error(`The path '${setPath}' is not a regular file.`);
          }
          bytes = await handle.readFile();
        } finally {
          await handle.close();
        }
      } catch (error) {
        if (codeOf(error) === 'ENOENT') return undefined;
        // an error of ours (a folder, a FIFO) has no system code and is thrown as it is
        if (codeOf(error) === undefined) throw error;
        throw new FrodoError(
          `Error reading ${setPath}`,
          asSetError(error, base)
        );
      }
      try {
        // `ignoreBOM` keeps the byte order mark in the text: a file is read byte for byte
        return new TextDecoder('utf-8', {
          fatal: true,
          ignoreBOM: true,
        }).decode(bytes);
      } catch (error) {
        throw new FrodoError(
          `Error reading ${setPath}`,
          new Error('The file is not valid UTF-8 text.', {
            cause: asSetError(error, base),
          })
        );
      }
    },
  };
}

/**
 * Refuse the first folder of a path that was not found and is there only under another spelling: another case or another
 * Unicode form, which a disk may take for the same folder. A push would take it for a missing folder and leave its files
 * out without a word. The library finds that for every folder below the first one, by listing the folder above, and it
 * cannot list the root (https://github.com/rockcarver/frodo-lib/pull/1485).
 * @param {string} container the real path of the container
 * @param {string} first the first folder of the path
 * @param {Walked} walked what the walk of the path found, which was not the path
 * @returns {Promise<void>} a promise that resolves when the first folder is missing, or is there as it is spelled
 * @throws {Error} if it is there under another spelling; the message names the two
 */
async function assertFirstFolderAsSpelled(
  container: string,
  first: string,
  walked: Walked
): Promise<void> {
  // the walk went past the first folder, so it is there as it is spelled
  const pastFirst =
    walked.state === 'notDirectory' ||
    (walked.state === 'otherSpelling' && walked.at !== first) ||
    (walked.state === 'missing' && walked.existing !== container);
  if (pastFirst) return;
  let dirents: fs.Dirent[];
  try {
    dirents = await fs.promises.readdir(container, { withFileTypes: true });
  } catch {
    // nothing can be told of a folder that cannot be listed
    return;
  }
  if (dirents.some((dirent) => dirent.name === first)) return;
  const other = dirents.find(
    (dirent) =>
      (dirent.isDirectory() || dirent.isSymbolicLink()) &&
      sameOnAnyFileSystem(dirent.name) === sameOnAnyFileSystem(first)
  );
  if (other) {
    // the two names differ in case or Unicode form only, so neither holds a character that the other cannot
    throw new Error(
      `The folder '${other.name}' is spelled otherwise than '${first}', which is what is read: rename it.`
    );
  }
}

/**
 * The walk of a path, where a failure of the file system is an error that names the path and keeps the
 * cause, as every other failure to read is. What the walk says about a link has no code of the system and is
 * thrown as it is.
 * @param {string} container the real path of the container
 * @param {string} setPath the path in the set
 * @returns {Promise<Walked>} what the walk found
 */
async function walkOf(container: string, setPath: string): Promise<Walked> {
  try {
    return await walk(container, setPath.split('/'));
  } catch (error) {
    if (codeOf(error) === undefined) throw error;
    throw new FrodoError(
      `Error reading ${setPath}`,
      asSetError(error, container)
    );
  }
}

/**
 * Whether what `lstat` or `fstat` found is a regular file (not a folder, a FIFO, a socket or a device).
 * @param {fs.Stats} info what was found
 * @returns {boolean} true for a regular file
 */
function isRegularFile(info: fs.Stats): boolean {
  return info.isFile();
}

/**
 * Whether a link in a listing is a link to a folder inside the container. A link that leaves it, or
 * that leads nowhere, is listed as a name that is not a directory: a read of it rejects, so the
 * listing is not the place that fails.
 * @param {string} container the real path of the container
 * @param {string} link the path of the link
 * @returns {Promise<boolean>} true if the link leads to a folder strictly inside the container
 */
async function isFolderInside(
  container: string,
  link: string
): Promise<boolean> {
  try {
    const real = await fs.promises.realpath(link);
    assertInside(container, real);
    return (await fs.promises.stat(real)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether an entry of a file set is a link that the reader cannot follow: it leaves the folder of the set, leads nowhere or
 * loops. The reader lists such a link as a name that is not a directory, and a library function that lists a folder takes it
 * for a file that is not its own and leaves it alone; a caller that must not do that asks here, and lists the link as a folder
 * so that the listing of it rejects with the words of the reader.
 * @param {string} root the folder that holds the set, as the reader of it was given
 * @param {string} setPath the path of the entry in the set
 * @returns {Promise<boolean>} true if the entry is there, is a link and cannot be followed; false for every other entry and for an entry that is not there
 */
export async function isLinkThatCannotBeFollowed(
  root: string,
  setPath: string
): Promise<boolean> {
  const container = await containerOf(resolveRoot(root), false);
  if (container === undefined) return false;
  const parts = setPath.split('/');
  try {
    if (
      !(
        await fs.promises.lstat(path.join(container, ...parts))
      ).isSymbolicLink()
    ) {
      return false;
    }
  } catch {
    return false;
  }
  try {
    await walk(container, parts);
    return false;
  } catch {
    return true;
  }
}
