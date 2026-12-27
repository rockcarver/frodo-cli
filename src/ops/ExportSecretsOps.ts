/**
 * What the command line does with the encrypted secrets of export files (core record 0033, secrets are never exported in
 * the clear). The library encrypts what its `export*` functions return and opens what its `import*` functions are given;
 * this is for what the command line does beside them: the files that it writes from a read, the parts of an export that
 * it writes to files of their own, and the writes of a file's content that are no import of the library.
 */
import { frodo } from '@rockcarver/frodo-lib';
import { printMessage } from '../utils/terminal/Console';

/** What a person is shown in the place of an encrypted value. */
export const ENCRYPTED_SECRET_TEXT = '(encrypted secret)';

/**
 * Whether a value is an encrypted secret of an export: the entry `{ "$frodoSecret": ... }` that stands in the place of a
 * value. Such a value is not written to a file of its own and is not shown: it stays where it is.
 * @param {unknown} value the value
 * @returns {boolean} true for an entry
 */
export function isEncryptedSecret(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.hasOwn(value, '$frodoSecret')
  );
}

/**
 * Say which extracted parts stayed in their export file, because they are encrypted.
 * @param {string[]} names the names of the objects whose script or source was not extracted
 */
export function warnNotExtracted(names: string[]): void {
  if (names.length === 0) return;
  printMessage(
    `Not extracted to a file of its own, because it holds a secret and is encrypted: ${names.join(', ')}. It stays in the export file, and an import opens it there.`,
    'warn'
  );
}

/**
 * Encrypts the secrets of what the command line writes into export files from a read, as the library does for what its
 * `export*` functions return, and says so once at the end.
 */
export function createFileEncrypter() {
  let files = 0;
  return {
    /**
     * @param {T} data an export document, or one object, as it is about to be written
     * @returns {T} the data with its secrets encrypted; the data itself when it holds none
     */
    encrypt<T>(data: T): T {
      const encrypted = frodo.utils.secrets.encryptSecrets(data);
      if (encrypted !== data) files++;
      return encrypted;
    },
    /** Say how many files hold encrypted secrets, and which key opens them. */
    report(): void {
      if (files === 0) return;
      printMessage(
        `Secrets are encrypted in ${files === 1 ? 'the file' : `${files} files`}, with the key in FRODO_EXPORT_KEY, else frodo's master key. Only that key opens them.`,
        'warn'
      );
    },
  };
}

/**
 * The content of a file with its encrypted secrets opened, for a write of the command line that is not an `import*`
 * function of the library (those open what they are given). What cannot be opened stays: the library then keeps the
 * value of the tenant in its place, or sends nothing.
 * @param {T} data the content of the file
 * @returns {T} the data to write
 */
export function getWithOpenedSecrets<T>(data: T): T {
  try {
    return frodo.utils.secrets.decryptSecrets(data);
  } catch (error) {
    printMessage(
      `${error.message}. Where the tenant has a value, it is kept. Set FRODO_EXPORT_KEY to the key that the file was encrypted with.`,
      'warn'
    );
    return data;
  }
}
