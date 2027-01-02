/**
 * `frodo security journal list`: what the journal file of `security mitigate` and `security revert` records. It reads
 * local files and nothing else: it logs in nowhere and asks the tenant nothing. The values that were changed are never
 * shown, and every other text of the file is shown as text, since a journal is a file that can be edited.
 */

import { readFileSync } from 'node:fs';
import {
  frodo,
  FrodoError,
  state,
  type SecurityJournalEntry,
} from '@rockcarver/frodo-lib';
import { removeUserInfo } from '../utils/connection/HostUserInfo';
import { printable } from '../utils/PlainName';
import {
  createTable,
  printError,
  printMessage,
} from '../utils/terminal/Console';
import {
  readSecurityJournal,
  type SecurityJournalDocument,
} from './SecurityJournalFile';
import {
  aliasOfHost,
  journalFileName,
  namedRealm,
  type SecurityOptions,
} from './SecurityOps';

export interface JournalListOptions {
  /** The realm whose entries are listed; every realm without one. */
  realm?: string;
  /** `-f`: the journal file; else that of the connection. */
  file?: string;
  /** The findings of `-i`. */
  findingIds?: string[];
  /** The run of `--run-id`. */
  runId?: string;
  long?: boolean;
  json?: boolean;
}

/** The start of a URL, whose user information `removeUserInfo` takes off; other text with an at sign is no URL. */
const URL_START = /^\s*(?:[a-z][a-z0-9+.-]*:\/\/|\/\/|(?:https?|wss?|ftp):)/i;

/** A text of the file without the user information of a URL in it, wherever the URL stands. */
function withoutUserInfo(value: unknown): string {
  const text = String(value);
  return (URL_START.test(text) ? removeUserInfo(text) : text).replace(
    /(:\/\/)[^\s/?#]*@/g,
    '$1'
  );
}

/** A text of the file as a line or a cell shows it. */
const shown = (value: unknown): string => printable(withoutUserInfo(value));

/**
 * JSON that does nothing to a terminal: the controls and the invisible format characters that JSON leaves as they are
 * are written as `\uXXXX`, which is read back as the same text.
 */
const jsonText = (value: unknown): string =>
  JSON.stringify(value, null, 2).replace(
    /[\u007f-\u009f\u2028\u2029\p{Cf}]/gu,
    (character) =>
      character
        .split('')
        .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
        .join('')
  );

/** The time of an entry, to the second, in UTC. */
function changedAt(timestamp: string): string {
  const time = new Date(timestamp);
  return Number.isNaN(time.getTime())
    ? shown(timestamp)
    : time.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * The saved profiles that a connection names, as a login finds them: by alias, else by a part of their host. The file is
 * read as it is: nothing is decrypted.
 */
function profilesNamed(connection: string) {
  try {
    return frodo.conn.findConnectionProfiles(
      JSON.parse(readFileSync(frodo.conn.getConnectionProfilesPath(), 'utf8')),
      connection
    );
  } catch {
    return [];
  }
}

/**
 * The journal files that `security mitigate` may have named for a connection, the likelier first. A login from a saved
 * profile puts the URL of the profile in the place of what was typed, and the file is named after that profile. A login
 * with credentials of its own keeps the URL: the file is then named after the profile of the same host, if there is one,
 * else after the URL.
 * @param connection the host, alias or part of a host, as given or as FRODO_HOST holds it
 * @throws {FrodoError} if there is no connection, or it names no one environment
 */
function journalFilesOfConnection(connection: string | undefined): string[] {
  if (!connection)
    throw new FrodoError(
      'Name the connection whose journal to list, or the journal file with -f.'
    );
  const url = /^https?:\/\//i.test(connection);
  const profiles = profilesNamed(connection);
  const named = printable(removeUserInfo(connection));
  if (profiles.length > 1 && !url)
    throw new FrodoError(
      `Several connection profiles match '${named}': ${profiles.map((profile) => printable(removeUserInfo(profile.tenant))).join(', ')}. Name one of them.`
    );
  if (!profiles.length && !url)
    throw new FrodoError(
      `No connection profile matches '${named}': name a saved connection or the AM base URL, or the journal file with -f.`
    );
  const files: string[] = [];
  if (profiles.length === 1)
    files.push(journalFileName(profiles[0].alias, profiles[0].tenant));
  if (url) files.push(journalFileName(aliasOfHost(connection), connection));
  return files;
}

/** One entry as `--json` prints it: what the table shows, with the subject and the credential, and no value. */
const listed = (entry: SecurityJournalEntry) => ({
  timestamp: withoutUserInfo(entry.timestamp),
  findingId: withoutUserInfo(entry.findingId),
  check: withoutUserInfo(entry.check),
  realm: withoutUserInfo(entry.realm),
  status: withoutUserInfo(entry.status),
  run: withoutUserInfo(entry.run),
  subject: {
    type: withoutUserInfo(entry.subject.type),
    id: withoutUserInfo(entry.subject.id),
  },
  credential: withoutUserInfo(entry.credential),
});

/** A realm with one leading slash, as a journal holds it. */
const canonicalRealm = (realm: string): string =>
  `/${realm.split('/').filter(Boolean).join('/')}`;

/** The entries that the options ask for, oldest first. */
function selected(
  document: SecurityJournalDocument,
  options: JournalListOptions
): SecurityJournalEntry[] {
  const named = namedRealm(options as SecurityOptions);
  const { runId, findingIds } = options;
  return document.journal.entries.filter(
    (entry) =>
      (!named || canonicalRealm(entry.realm) === canonicalRealm(named)) &&
      (!runId || entry.run === runId) &&
      (!findingIds?.length || findingIds.includes(entry.findingId))
  );
}

/** Prints the entries as a table, or the id of each finding once. */
function printEntries(
  entries: SecurityJournalEntry[],
  long: boolean | undefined
): void {
  if (!long) {
    for (const id of new Set(entries.map((entry) => shown(entry.findingId))))
      printMessage(id, 'data');
    return;
  }
  const table = createTable([
    'Changed (UTC)',
    'Finding',
    'Check',
    'Realm',
    'Status',
    'Run',
  ]);
  for (const entry of entries)
    table.push([
      changedAt(entry.timestamp),
      shown(entry.findingId),
      shown(entry.check),
      shown(entry.realm),
      shown(entry.status),
      shown(entry.run),
    ]);
  printMessage(table.toString(), 'data');
}

/**
 * Lists what a journal records. A journal of any environment is listed, with the host that it was made for.
 * @returns false when the journal could not be read
 */
export async function listSecurityJournal(
  options: JournalListOptions
): Promise<boolean> {
  try {
    const files = options.file
      ? [options.file]
      : journalFilesOfConnection(state.getHost());
    let file = files[0];
    let document: SecurityJournalDocument | null = null;
    for (const candidate of files) {
      document = await readSecurityJournal(candidate);
      if (document) {
        file = candidate;
        break;
      }
    }
    if (!document) {
      // the journal of a connection is there after its first change; a file that was named has to be there
      printMessage(
        options.file
          ? `No journal at ${printable(file)}.`
          : `No journal at ${printable(file)}: no change is recorded there. Name another journal with -f.`,
        options.file ? 'error' : 'info'
      );
      if (!options.file && options.json)
        printMessage(jsonText({ file, entries: [] }), 'data');
      return !options.file;
    }
    const host = withoutUserInfo(removeUserInfo(document.host));
    printMessage(
      `Journal: ${printable(file)}, made for ${printable(host)} (${shown(document.deployment)})`,
      'info'
    );
    const entries = selected(document, options);
    if (options.json) {
      printMessage(
        jsonText({
          file,
          host,
          deployment: withoutUserInfo(document.deployment),
          entries: entries.map(listed),
        }),
        'data'
      );
      return true;
    }
    if (!entries.length) {
      printMessage(
        document.journal.entries.length
          ? 'No entry of the journal matches.'
          : 'The journal holds no entry.',
        'info'
      );
      return true;
    }
    printEntries(entries, options.long);
    return true;
  } catch (error) {
    printError(error, 'Error listing the security journal');
    return false;
  }
}
