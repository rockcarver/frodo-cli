/**
 * Some commands read configuration through an `export*` function of the library and write no file: a description, a
 * search for where something is used, the log debugger. The library encrypts what such a function returns and says so,
 * which of a read is not true and would stand in the middle of what the command prints. It is left out here, and nothing
 * else: every other message of the library is printed as always, the one about a new master key file included.
 */
import { state } from '@rockcarver/frodo-lib';

/** What the library says of the secrets of an export that it encrypted. */
const ENCRYPTION_NOTICE =
  /^(Encrypted \d+ secrets? of the export|Only that key opens them)/;

/** How many reads are running, so that reads that overlap put the handler back once, when the last one ends. */
let reading = 0;
let original: ReturnType<typeof state.getPrintHandler>;

/**
 * Run a read without the library's notice of what it encrypted.
 * @param {() => Promise<T>} read the read
 * @returns {Promise<T>} what the read returns
 */
export async function readWithoutEncryptionNotice<T>(
  read: () => Promise<T>
): Promise<T> {
  if (reading === 0) {
    const handler = state.getPrintHandler?.();
    if (!handler) return read();
    original = handler;
    state.setPrintHandler((message, type, newline) => {
      if (!ENCRYPTION_NOTICE.test(String(message))) {
        handler(message, type, newline);
      }
    });
  }
  reading++;
  try {
    return await read();
  } finally {
    if (--reading === 0) state.setPrintHandler(original);
  }
}
