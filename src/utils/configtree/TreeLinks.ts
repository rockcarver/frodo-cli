import fs from 'node:fs';
import path from 'node:path';
import { frodo } from '@rockcarver/frodo-lib';
import { printable } from '../PlainName';

/**
 * What a push asks of the tree that it reads. `fs.existsSync` follows links and answers `false` for a link that leads
 * nowhere or round in a loop, as it does for a name that is not there, and the `Dirent` of a link is never a folder: a push
 * that asks either of them leaves such a folder or file out without a word, or says that it is not there. A push asks here
 * instead, and `test/unit/PushPathLinks.test.js` keeps it so.
 *
 * To the questions here, a link that resolves is one that is followed, wherever it leads. A push reads nothing through a
 * link that leads out of the folder of its file set: the file-set reader refuses such a link, and what reads a tree
 * without that reader asks {@link refuseLinkOut} or {@link refuseLinksOutBelow}, or reads what {@link filesBelow} gives.
 * An import of a folder (`import -A`) asks {@link refuseImportLinkOut} or {@link refuseLinksOutBelow} in the same way.
 *
 * The real paths are those of `realpathSync.native`: on a disk that ignores case they are spelled as the disk spells them,
 * so that an absolute link into the tree that spells a folder otherwise is not taken for one that leaves it.
 */

/**
 * Whether there is a file or a folder at a path.
 * @param {string} name the path
 * @returns {boolean} false if nothing is there
 * @throws {Error} if a part of the path is a link that leads nowhere or round in a loop; the message names the first one
 */
export function isThere(name: string): boolean {
  if (fs.existsSync(name)) return true;
  const words = brokenLinkOn(name);
  if (words !== undefined) throw new Error(words);
  return false;
}

/**
 * Whether there is anything at a path that a push has to look at: a file, a folder, or a link on the way that cannot be
 * followed. For a place that only decides whether to go on to what reads the path, which then fails on the link.
 * @param {string} name the path
 * @returns {boolean} false if nothing is there
 */
export function isThereOrBrokenLink(name: string): boolean {
  return fs.existsSync(name) || brokenLinkOn(name) !== undefined;
}

/**
 * The names of the folders in a folder, in the order of the listing. A link to a folder is one of them, and so is a link
 * that cannot be followed, so that what reads below it fails on it ({@link isThere} throws for every path below it) and
 * does not leave it out. A link to a file is not.
 * @param {string} folder the folder to list
 * @returns {string[]} the names
 */
export function folderNamesOf(folder: string): string[] {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() ||
        (entry.isSymbolicLink() &&
          followed(path.join(folder, entry.name)) !== 'file')
    )
    .map((entry) => entry.name);
}

/**
 * Fails on the first link below a folder that cannot be followed, for a reader that reads every file below it (and would
 * say of such a link that there is no such file). Folders that are links are not walked: that reader does not follow them.
 * @param {string} folder the folder
 * @throws {Error} naming the link
 */
export function refuseBrokenLinksBelow(folder: string): void {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const next = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) isThere(next);
    else if (entry.isDirectory()) refuseBrokenLinksBelow(next);
  }
}

/**
 * Fails when a path of a tree is, or goes through, a link that leads out of the tree. The folder of the tree itself may be
 * a link: what it leads to is the tree.
 * @param {string} tree the folder that holds the tree
 * @param {string} name the path of something below that folder
 * @throws {Error} naming the first link of the path that leads out, and the error of the file system for a part that is
 * not there
 */
export function refuseLinkOut(tree: string, name: string): void {
  const root = path.resolve(tree);
  const real = fs.realpathSync.native(root);
  let current = root;
  for (const part of path.relative(root, path.resolve(name)).split(path.sep)) {
    current = path.join(current, part);
    if (
      fs.lstatSync(current).isSymbolicLink() &&
      !isAtOrBelow(real, fs.realpathSync.native(current))
    ) {
      throw new Error(leadsOut(current));
    }
  }
}

/**
 * Fails when a file that an import of a folder (`import -A`) is about to read is a link out of that folder, the working
 * directory, or lies behind one. A link that stays in the folder is followed.
 * @param {string} file the path of the file, below the working directory
 * @throws {Error} naming the link, one that cannot be followed included
 */
export function refuseImportLinkOut(file: string): void {
  // a link that cannot be followed is named as that
  isThere(file);
  refuseLinkOut(frodo.utils.getWorkingDirectory(), file);
}

/**
 * Fails on the first link at or below a folder of a tree that leads out of the tree or cannot be followed, for a reader
 * that reads every file below the folder. Folders that are links are not walked: that reader does not follow them.
 * @param {string} tree the folder that holds the tree
 * @param {string} folder a folder of the tree, which need not be there
 * @throws {Error} naming the link
 */
export function refuseLinksOutBelow(tree: string, folder: string): void {
  if (!isThere(folder)) return;
  refuseLinkOut(tree, folder);
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const next = path.join(folder, entry.name);
    if (entry.isSymbolicLink()) {
      isThere(next);
      refuseLinkOut(tree, next);
    } else if (entry.isDirectory()) refuseLinksOutBelow(tree, next);
  }
}

/** A file below a folder, or a link that {@link filesBelow} does not follow. */
export interface FileBelow {
  /** The path: the folder that was asked for and the names below it, with `/` between them. */
  path: string;
  /** Why a link is not followed. */
  refusal?: string;
}

/**
 * The files below a folder of the tree (the working directory) that `wanted` keeps, in the order of the listings. A link to
 * a folder is walked as the folder; one that leads out of the tree, or back to a folder that is being walked, is given with
 * its refusal instead, and so is a link to a file that leads out of the tree. A link that cannot be followed is given
 * whatever its name is, so that the caller, which asks {@link isThere} before it reads it, fails on it.
 * @param {string} folder the folder
 * @param {(name: string) => boolean} wanted whether a file of this name is given
 * @returns {FileBelow[]} the files and the refused links
 * @throws {Error} if the folder itself is a link that leads out of the tree
 */
export function filesBelow(
  folder: string,
  wanted: (name: string) => boolean
): FileBelow[] {
  const tree = fs.realpathSync.native(
    path.resolve(frodo.utils.getWorkingDirectory())
  );
  refuseLinkOut(frodo.utils.getWorkingDirectory(), folder);
  const found: FileBelow[] = [];
  // `walked` holds the real path of each folder on the way to the listed one, which is the last
  const walk = (listed: string, walked: string[]) => {
    const here = walked[walked.length - 1];
    for (const entry of fs.readdirSync(listed, { withFileTypes: true })) {
      const next = `${listed}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(next, [...walked, path.join(here, entry.name)]);
        continue;
      }
      const link = entry.isSymbolicLink() ? followed(next) : 'file';
      if (link === 'folder') {
        const target = fs.realpathSync.native(next);
        const why =
          isAtOrBelow(target, here) || walked.includes(target)
            ? `The link '${shownLink(path.resolve(next))}' leads round in a loop.`
            : isAtOrBelow(tree, target)
              ? undefined
              : leadsOut(path.resolve(next));
        if (why === undefined) {
          walk(next, [...walked, target]);
        } else {
          found.push({ path: next, refusal: why });
        }
      } else if (link === 'broken' || wanted(entry.name)) {
        const out =
          link === 'file' && !isAtOrBelow(tree, fs.realpathSync.native(next));
        found.push({
          path: next,
          ...(out && { refusal: leadsOut(path.resolve(next)) }),
        });
      }
    }
  };
  walk(folder, [fs.realpathSync.native(folder)]);
  return found;
}

/**
 * @param {string} link the path of a link
 * @returns {'folder' | 'file' | 'broken'} what it leads to
 */
function followed(link: string): 'folder' | 'file' | 'broken' {
  try {
    return fs.statSync(link).isDirectory() ? 'folder' : 'file';
  } catch {
    return 'broken';
  }
}

/**
 * @param {string} folder the real path of a folder
 * @param {string} other a real path
 * @returns {boolean} true if `other` is the folder or is below it
 */
function isAtOrBelow(folder: string, other: string): boolean {
  const relative = path.relative(folder, other);
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..';
}

/**
 * The words for the first part of a path that is a link that cannot be followed. Each part is looked at with `lstat`,
 * because the error under a link that leads nowhere is the error of a name that is not there.
 * @param {string} name the path
 * @returns {string | undefined} what to say, or undefined when no part is such a link
 */
function brokenLinkOn(name: string): string | undefined {
  const resolved = path.resolve(name);
  let current = path.parse(resolved).root;
  for (const part of resolved.slice(current.length).split(path.sep)) {
    current = path.join(current, part);
    let entry: fs.Stats;
    try {
      entry = fs.lstatSync(current);
    } catch {
      return undefined;
    }
    if (!entry.isSymbolicLink()) continue;
    try {
      fs.statSync(current);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ELOOP') {
        return `The link '${shownLink(current)}' leads round in a loop.`;
      }
      // ENOTDIR: the target goes through a file
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        return `The link '${shownLink(current)}' leads nowhere.`;
      }
      return undefined;
    }
  }
  return undefined;
}

/**
 * @param {string} link the absolute path of a link that leads out of the tree
 * @returns {string} what to say
 */
function leadsOut(link: string): string {
  return `The link '${shownLink(link)}' leads out of the folder of the file set.`;
}

/**
 * A link as a message names it: by its path in the working directory when it is in it, as the file-set reader names it,
 * and by its whole path otherwise. No control or format character is raw.
 * @param {string} link the absolute path of the link
 * @returns {string} the name for a message
 */
function shownLink(link: string): string {
  const relative = path.relative(
    path.resolve(frodo.utils.getWorkingDirectory()),
    link
  );
  const inside =
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative);
  return printable(inside ? relative.split(path.sep).join('/') : link);
}
