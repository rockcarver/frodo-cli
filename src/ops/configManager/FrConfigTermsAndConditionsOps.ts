import { frodo } from '@rockcarver/frodo-lib';
import { causeOf, isNotFoundError } from '../../utils/advice/ErrorCause';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import {
  printError,
  printMessage,
  verboseMessage,
} from '../../utils/terminal/Console';
import type { ReplacementGuard } from '../ReplacementGuard';
import { pushFileThatReplaces } from './FrConfigGuardedPush';

const { readConfigEntity, updateConfigEntity } = frodo.idm.config;

/** The file of the terms in the file set of the library. */
const TERMS_FILE = 'terms-conditions/terms-conditions.json';

/**
 * Whether a file of the terms holds what a push of the whole entity needs to keep the terms of the tenant: a list of
 * versions, and in each version an object of translations. The push writes the entity that the file holds in place of the one
 * of the tenant, so a file without versions, or with a version that has no translations, would take the texts of the tenant
 * away.
 * @param {unknown} entity what the JSON of the file holds
 * @param {number | undefined} placeholder the number that stands for each placeholder of the file when it was read (see
 * `entityOfFile`): where the versions, a version or its translations are that number, the push fills in a value that this check
 * cannot see, and the place is left to the library. A literal `null`, or anything else that is not a list or an object, is refused.
 * @returns {boolean} true if the file holds a list of versions that all hold translations
 */
function holdsVersionsWithTranslations(
  entity: unknown,
  placeholder: number | undefined
): boolean {
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const maybe = (value: unknown): boolean =>
    placeholder !== undefined && value === placeholder;
  if (!isObject(entity)) return false;
  if (maybe(entity.versions)) return true;
  if (!Array.isArray(entity.versions)) return false;
  return entity.versions.every(
    (version) =>
      maybe(version) ||
      (isObject(version) &&
        (maybe(version.termsTranslations) ||
          isObject(version.termsTranslations)))
  );
}

/**
 * What the JSON of the file holds, as it stands: the text is read as it is. When it is not JSON as it stands, it is read again
 * with each placeholder (`${NAME}`) put as a number that is not in the text, so that a value that is a placeholder and has no
 * quotes (`"active": ${ACTIVE}`) can be read; in a text, the number only adds digits. The library fills the placeholders after
 * this, so what a placeholder is filled with is not seen here.
 * @param {string} text the text of the file
 * @returns {{ entity: unknown, placeholder: number | undefined } | undefined} what the file holds, and the number that stands for a placeholder when the text was read that way; undefined when the text is not JSON either way (a placeholder that stands for a key, or for a whole pair, is such a file)
 */
function entityOfFile(
  text: string
): { entity: unknown; placeholder: number | undefined } | undefined {
  try {
    return { entity: JSON.parse(text), placeholder: undefined };
  } catch {
    // a placeholder without quotes? read it as a value
  }
  let token: string;
  do {
    token = `1.${Math.floor(Math.random() * 1e15)}e-300`;
  } while (text.includes(token));
  try {
    return {
      entity: JSON.parse(text.replace(/(?<!\\)\$\{[^}]*\}/g, token)),
      placeholder: Number(token),
    };
  } catch {
    return undefined;
  }
}

/**
 * Import terms and conditions from fr-config-manager format: the file `terms-conditions/terms-conditions.json` and the texts
 * that it refers to, through the push of the library.
 * A file that parses as it is written (or with its unquoted placeholders read as values) and holds no list of versions, or a
 * version without translations, is refused here and nothing is sent: the push writes the whole entity, so the library's push of
 * it would remove the versions of the tenant. The library fills the placeholders after this check, so the check does not see what
 * they are filled with, and it does not read a file that is not JSON either way (a placeholder that stands for a key or for a
 * whole pair): such a file, and a placeholder that is filled with something that is not a list of versions, go to the library, which
 * sends what it is given (https://github.com/rockcarver/frodo-lib/issues/1228). A file that is not there or is not JSON is the
 * library's to refuse.
 * The file replaces the configuration, so the versions that it lacks are deleted: with `guard` the command asks first.
 * @param {ReplacementGuard} guard optional: what the command line said (`-y`, `-d`). Default: nothing is asked
 * @returns {Promise<boolean>} true if the push, or the dry run, succeeded
 */
export async function configManagerImportTermsAndConditions(
  guard?: ReplacementGuard
): Promise<boolean> {
  return pushFileThatReplaces({
    config: 'terms',
    path: TERMS_FILE,
    what: 'terms and conditions',
    check: async (reader) => {
      const text = await reader.readFile(TERMS_FILE);
      const read = text === undefined ? undefined : entityOfFile(text);
      if (
        read !== undefined &&
        typeof read.entity === 'object' &&
        read.entity !== null &&
        !Array.isArray(read.entity) &&
        !holdsVersionsWithTranslations(read.entity, read.placeholder)
      ) {
        throw new Error(
          `The file ${TERMS_FILE} holds no list of versions, or a version that holds no translations: nothing is sent, so that the terms of the tenant are kept.`
        );
      }
    },
    send: (reader) => frodo.idm.config.pushTermsAndConditionsConfig(reader),
    guard,
  });
}

/**
 * The terms and conditions of the IDM configuration: the delete.
 *
 * The pull and the push of the terms and conditions are the library's file-set functions (`pullTermsAndConditionsConfig`,
 * `pushTermsAndConditionsConfig`), run through `pullToFolder` and `pushFromFolder` of `src/ops/FileSetRuns.ts` by the two
 * commands and by the steps of `pull all`, `pull all-static` and `push all-static`
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). What is left in this file is the delete, which is not a file-set function.
 */

/**
 * Read the terms and conditions entity. A tenant that never configured terms and
 * conditions has no such entity and answers 404: that is no versions, not a
 * failure. Every other error, a refused request included, is thrown.
 * @returns {Promise<any | undefined>} the entity, or undefined when the tenant has none
 */
async function readTermsAndConditions(): Promise<any | undefined> {
  try {
    return await readConfigEntity('selfservice.terms');
  } catch (error) {
    if (!isNotFoundError(error)) throw error;
    verboseMessage('The tenant has no terms and conditions configured.');
    return undefined;
  }
}

/**
 * Delete terms and conditions versions: the one with the given identifier, or all
 * of them. All versions live in one config entity, so a version is deleted by
 * writing the entity again without it, one write per version. The list that the
 * next write is built from changes only after a write succeeded: a version that
 * could not be deleted is named and does not take the versions after it along.
 * Only the versions are removed; the entity and its other fields stay, `active`
 * included.
 * @param {string} name Optional exact version identifier. If omitted, targets all versions. An empty string is an error, not "all".
 * @param {boolean} dryRun Show which versions would be deleted without updating the configuration.
 * @param {boolean} allowFailures True to succeed although some versions could not be deleted (the failures are still summarised)
 * @returns {Promise<boolean>} False if a named version does not exist, the terms and conditions cannot be read, or a version cannot be deleted (unless failures are allowed). Nothing to delete, also on a tenant without terms and conditions, is a success when no version was named.
 */
export async function configManagerDeleteTermsAndConditions(
  name?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  keep?: KeepRule
): Promise<boolean> {
  if (name === '') {
    printMessage(
      'The terms and conditions version must not be empty.',
      'error'
    );
    return false;
  }
  try {
    const terms = await readTermsAndConditions();
    const versions: any[] = Array.isArray(terms?.versions)
      ? terms.versions
      : [];
    const selectedVersions =
      name !== undefined
        ? versions.filter((entry) => entry.version === name)
        : withoutKept(
            versions,
            'terms and conditions version',
            keep,
            (entry) => ({ id: String(entry.version) })
          );
    if (selectedVersions.length === 0) {
      if (name !== undefined) {
        printMessage(
          `Terms and conditions version '${name}' not found.`,
          'error'
        );
        return false;
      }
      printMessage('No terms and conditions versions found to delete.');
      return true;
    }
    const run = new OperationRun({ unit: 'version', allowFailures });
    let remainingVersions = versions;
    for (const { version: versionId } of selectedVersions) {
      if (dryRun) {
        printMessage(
          `Dry run: Deleting terms and conditions version: ${versionId}`
        );
        continue;
      }
      const nextVersions = remainingVersions.filter(
        (entry) => entry.version !== versionId
      );
      try {
        await updateConfigEntity('selfservice.terms', {
          ...terms,
          versions: nextVersions,
        });
        remainingVersions = nextVersions;
        printMessage(`Deleting terms and conditions version: ${versionId}`);
        run.recordSuccess();
      } catch (error) {
        printError(
          error,
          `Error deleting terms and conditions version ${versionId}`
        );
        run.recordFailure(`${versionId}`, causeOf(error));
      }
    }
    return run.finish();
  } catch (error) {
    printError(error, 'Error deleting terms and conditions versions');
    return false;
  }
}
