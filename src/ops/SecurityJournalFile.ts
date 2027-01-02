/**
 * The journal file of `frodo security mitigate` and `frodo security revert`. The library makes the journal and reads
 * it, as data; the command line owns the file that holds it. The file is the journal together with the host and the
 * deployment type that it was made for, because a journal has no place for them and a revert writes to a tenant: a
 * journal of one environment is never used on another. Every save is a whole file that replaces the last one, and it
 * is refused when the file is no longer the one that was read or written last, so that no entry is lost to another
 * run.
 */

import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { frodo, FrodoError, type SecurityJournal } from '@rockcarver/frodo-lib';
import { fsFileSetWriter } from '../utils/configtree/FsFileSetWriter';
import { isThere } from '../utils/configtree/TreeLinks';
import { removeUserInfo } from '../utils/connection/HostUserInfo';
import { normalizedHost } from '../utils/connection/SavedProfiles';
import { printable } from '../utils/PlainName';

const { getFilePath } = frodo.utils;

/** The host and the deployment type that a journal is about. */
export interface SecurityJournalEnvironment {
  host: string;
  deployment: string;
}

const MEMBERS = ['schema', 'host', 'deployment', 'journal'];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The text of a file, or null when there is no such file. A link that leads nowhere or round in a loop is an error, not
 * a journal that is not there yet: it would be replaced by a new one, and what its place was meant to hold be lost.
 */
function textOf(path: string): string | null {
  if (!isThere(path)) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new FrodoError(`Error reading file ${path}`, error);
  }
}

/** What a journal file holds: the environment it was made for, and the journal. */
export interface SecurityJournalDocument extends SecurityJournalEnvironment {
  journal: SecurityJournal;
}

/**
 * The content of the text of a journal file.
 * @param text the text of the file
 * @param path the file, for the messages
 * @returns the content, whose journal the library has not looked at yet
 * @throws {FrodoError} if the text is no journal file
 */
function documentOf(text: string, path: string): SecurityJournalDocument {
  let document: unknown;
  try {
    document = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    // the message of the parser quotes the start of the file, which may be any file that was named by mistake
    throw new FrodoError(
      `${path} is not a journal of frodo security mitigate (it is not JSON): it is left as it is`
    );
  }
  if (
    !isObject(document) ||
    Object.keys(document).some((member) => !MEMBERS.includes(member)) ||
    document.schema !== 1 ||
    typeof document.host !== 'string' ||
    !document.host ||
    typeof document.deployment !== 'string' ||
    !document.deployment ||
    !isObject(document.journal)
  )
    throw new FrodoError(
      `${path} is not a journal of frodo security mitigate: it is left as it is`
    );
  return {
    host: document.host,
    deployment: document.deployment,
    journal: document.journal as unknown as SecurityJournal,
  };
}

/**
 * The journal of the text of a journal file that a run is to use.
 * @param text the text of the file
 * @param path the file, for the messages
 * @param environment the host and the deployment type of this run
 * @returns the journal, which the library has not looked at yet
 * @throws {FrodoError} if the text is no journal file, or one of another environment
 */
function journalOf(
  text: string,
  path: string,
  environment: SecurityJournalEnvironment
): SecurityJournal {
  const document = documentOf(text, path);
  if (
    normalizedHost(document.host) !== normalizedHost(environment.host) ||
    document.deployment !== environment.deployment
  )
    throw new FrodoError(
      `Refusing to use journal ${path}: it was made for ${printable(removeUserInfo(document.host))} (${printable(document.deployment)}), not for ${removeUserInfo(environment.host)} (${environment.deployment})`
    );
  return document.journal;
}

/**
 * The library checks a journal before anything else, and applying no finding does that and nothing more: no request is
 * made.
 * @throws {FrodoError} if the library refuses the journal
 */
async function checkJournal(
  journal: SecurityJournal,
  file: string
): Promise<void> {
  try {
    await frodo.security.mitigate.apply([], {
      journal,
      saveJournal: () => {},
    });
  } catch (error) {
    throw new FrodoError(`Journal ${file} cannot be used`, error);
  }
}

/**
 * Reads a journal file to show what it records. Nothing is written with it, so a file of any environment is read: the
 * caller says which one it was made for.
 * @param file the file, relative to the working directory or absolute
 * @returns what the file holds, or null when there is no such file
 * @throws {FrodoError} if the file is no journal, or the library refuses its journal
 */
export async function readSecurityJournal(
  file: string
): Promise<SecurityJournalDocument | null> {
  const text = textOf(getFilePath(file, false));
  if (text === null) return null;
  const document = documentOf(text, file);
  await checkJournal(document.journal, file);
  return document;
}

/** One journal file, open for a run. */
export class SecurityJournalFile {
  /** The file, as it is named to the person. */
  readonly file: string;
  /** Whether there was a file when it was opened. */
  readonly existed: boolean;
  /** Set when a save failed: the file may then not say what was done. */
  saveFailed = false;
  private current: SecurityJournal;
  private text: string | null;
  private readonly environment: SecurityJournalEnvironment;

  private constructor(
    file: string,
    text: string | null,
    journal: SecurityJournal,
    environment: SecurityJournalEnvironment
  ) {
    this.file = file;
    this.existed = text !== null;
    this.text = text;
    this.current = journal;
    this.environment = environment;
  }

  /** The journal as it was read, or as it was saved last. */
  get journal(): SecurityJournal {
    return this.current;
  }

  /**
   * Opens a journal file; a file that is not there is an empty journal. Nothing is written.
   * @param file the file, relative to the working directory or absolute
   * @param environment the host and the deployment type of this run
   * @returns the open journal
   * @throws {FrodoError} if the file is no journal, belongs to another environment, or the library refuses its journal
   */
  static async open(
    file: string,
    environment: SecurityJournalEnvironment
  ): Promise<SecurityJournalFile> {
    const text = textOf(getFilePath(file, false));
    const journal: SecurityJournal =
      text === null
        ? { schema: 1, entries: [] }
        : journalOf(text, file, environment);
    await checkJournal(journal, file);
    return new SecurityJournalFile(file, text, journal, environment);
  }

  /**
   * Writes the next journal, whole, in place of the file. This is the `saveJournal` hook of the library: when it
   * throws before a write, the library does not make that write.
   * @param next the journal that replaces the one of the file
   * @throws {FrodoError} if the file changed since it was read or saved, or cannot be written
   */
  readonly save = async (next: SecurityJournal): Promise<void> => {
    try {
      const path = getFilePath(this.file, true);
      if (textOf(path) !== this.text)
        throw new FrodoError(
          `Journal ${this.file} changed since it was read: it is left as it is`
        );
      const content = `${JSON.stringify(
        {
          schema: 1,
          host: removeUserInfo(this.environment.host),
          deployment: this.environment.deployment,
          journal: next,
        },
        null,
        2
      )}\n`;
      const result = await fsFileSetWriter(dirname(path)).write({
        files: [{ path: basename(path), content }],
        ownedFolders: [],
      });
      if (result.failed.length) throw result.failed[0].error;
      this.text = content;
      this.current = next;
    } catch (error) {
      this.saveFailed = true;
      throw error;
    }
  };
}
