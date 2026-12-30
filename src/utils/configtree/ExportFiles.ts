/**
 * Where an export writes. The commands of the first generation name their files after what a tenant answers or what a
 * person typed, and the writers of the library write through a link that is there: a link in the folder that an export
 * writes into, which a repository can hold, would replace the text of a file somewhere else. So every file that the
 * command line writes with a writer of the library passes through here, and none is written through a link: not through
 * a link at the place of the file, wherever it leads, and not through a link on the way that leads out of the folder of
 * the export. `test/unit/ExportWriteLinks.test.js` keeps every writer on this module.
 */

import fs from 'node:fs';
import path from 'node:path';
import { frodo } from '@rockcarver/frodo-lib';
import { assertInside, shownInMessage } from '../ConfigTreePath';

/** The folders whose links the system makes, such as `/dev/stdout`: nothing that a person commits lands in them. */
const SYSTEM_FOLDERS = ['/dev/', '/proc/'];

/**
 * Follows the path one part at a time, so that a link to nothing cannot lead the file out of the folder.
 * @param {string} folder the folder of the export
 * @param {string} relative the path below it, with `/` between the parts
 * @throws {Error} if a link on the way leads out of the folder
 */
export function assertNoLinkOut(folder: string, relative: string): void {
  if (!fs.existsSync(folder)) return;
  const root = fs.realpathSync(folder);
  let current = root;
  for (const part of relative.split('/')) {
    if (part === '' || part === '.') continue;
    const next = path.join(current, part);
    const entry = fs.lstatSync(next, { throwIfNoEntry: false });
    // what is not there yet is made below a folder that was looked at
    if (!entry) return;
    if (!entry.isSymbolicLink()) {
      current = next;
      continue;
    }
    try {
      current = fs.realpathSync(next);
      if (current !== root) assertInside(root, current);
    } catch {
      throw new Error(
        `The path '${shownInMessage(relative)}' is not written: '${shownInMessage(part)}' is a link that leads out of the export folder.`
      );
    }
  }
}

/**
 * Looks at the place of a file that is about to be written.
 * @param {string} file the path of the file, as it is handed to a writer
 * @throws {Error} if the file is a link, or stands below a link that leads out of the export folder
 */
export function assertNoLinkAtOutput(file: string): void {
  const target = path.resolve(file);
  if (SYSTEM_FOLDERS.some((folder) => target.startsWith(folder))) return;
  // the folders between the export folder and the file; a file that is outside of it was named so by the person
  const exportFolder = path.resolve(
    frodo.utils.getWorkingDirectory(false) || '.'
  );
  const between = path.relative(exportFolder, path.dirname(target));
  if (
    between &&
    !path.isAbsolute(between) &&
    between.split(path.sep)[0] !== '..'
  ) {
    assertNoLinkOut(exportFolder, between.split(path.sep).join('/'));
  }
  let entry: fs.Stats | undefined;
  try {
    entry = fs.lstatSync(target, { throwIfNoEntry: false });
  } catch {
    // a part of the path is a file: the writer says so
    return;
  }
  if (entry?.isSymbolicLink()) {
    throw new Error(
      `The file '${shownInMessage(file)}' is not written: it is a link, and nothing is written through a link. Remove the link, or name another file.`
    );
  }
}

/** `frodo.utils.saveJsonToFile`, for a place that is no link. */
export function saveJsonToFile(
  ...args: Parameters<typeof frodo.utils.saveJsonToFile>
): void {
  assertNoLinkAtOutput(args[1]);
  frodo.utils.saveJsonToFile(...args);
}

/** `frodo.utils.saveToFile`, for a place that is no link. */
export function saveToFile(
  ...args: Parameters<typeof frodo.utils.saveToFile>
): void {
  assertNoLinkAtOutput(args[3]);
  frodo.utils.saveToFile(...args);
}

/** `frodo.utils.saveTextToFile`, for a place that is no link. */
export function saveTextToFile(
  ...args: Parameters<typeof frodo.utils.saveTextToFile>
): void {
  assertNoLinkAtOutput(args[1]);
  frodo.utils.saveTextToFile(...args);
}
