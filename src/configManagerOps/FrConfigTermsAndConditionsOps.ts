import { frodo } from '@rockcarver/frodo-lib';
import { pushFromFolder } from '../ops/FileSetRuns';
import { printError, printMessage, verboseMessage } from '../utils/Console';
import { causeOf, isNotFoundError } from '../utils/ErrorCause';
import { OperationRun } from '../utils/OperationRun';

const { readConfigEntity, updateConfigEntity } = frodo.idm.config;

/** The file of the terms in the file set of the library. */
const TERMS_FILE = 'terms-conditions/terms-conditions.json';

/**
 * Whether a file of the terms holds what a push of the whole entity needs to keep the terms of the tenant: a list of
 * versions, and in each version an object of translations. The push writes the entity that the file holds in place of the one
 * of the tenant, so a file without versions, or with a version that has no translations, would take the texts of the tenant
 * away.
 * @param {unknown} entity what the JSON of the file holds
 * @param {boolean} nullIsAPlaceholder true when every placeholder of the file was put as `null` to read it: a `null` where the
 * versions, a version or its translations stand may then be a value that the push fills in, so it is left to the library
 * @returns {boolean} true if the file holds a list of versions that all hold translations
 */
function holdsVersionsWithTranslations(
  entity: unknown,
  nullIsAPlaceholder: boolean
): boolean {
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
  const maybe = (value: unknown): boolean =>
    nullIsAPlaceholder && value === null;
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
 * What the JSON of the file holds, as the push will send it: the library fills the placeholders (`${NAME}`) before it reads the
 * text as JSON, so a file whose text is JSON only after that (a value that is a placeholder and has no quotes: `"active": ${ACTIVE}`)
 * is read here with each placeholder put as `null`, which stands where a value stands and, in a text, only adds letters.
 * @param {string} text the text of the file
 * @returns {{ entity: unknown, nullIsAPlaceholder: boolean } | undefined} what the file holds, or undefined when it cannot be read as JSON either way
 */
function entityOfFile(
  text: string
): { entity: unknown; nullIsAPlaceholder: boolean } | undefined {
  try {
    return { entity: JSON.parse(text), nullIsAPlaceholder: false };
  } catch {
    // a placeholder without quotes? read it as a value
  }
  try {
    return {
      entity: JSON.parse(text.replace(/(?<!\\)\$\{[^}]*\}/g, 'null')),
      nullIsAPlaceholder: true,
    };
  } catch {
    return undefined;
  }
}

/**
 * Import terms and conditions from fr-config-manager format: the file `terms-conditions/terms-conditions.json` and the texts
 * that it refers to, through the push of the library.
 * A file that holds no list of versions, or a version without translations, is refused here and nothing is sent: the push
 * writes the whole entity, so the library's push of it would remove the versions of the tenant. A file that is not there, is not
 * JSON or holds anything else that cannot be used is the library's to refuse.
 * @returns {Promise<boolean>} true if the push did not throw and no outcome has an error
 */
export async function configManagerImportTermsAndConditions(): Promise<boolean> {
  return pushFromFolder(async (reader) => {
    const text = await reader.readFile(TERMS_FILE);
    const read = text === undefined ? undefined : entityOfFile(text);
    if (
      read !== undefined &&
      typeof read.entity === 'object' &&
      read.entity !== null &&
      !Array.isArray(read.entity) &&
      !holdsVersionsWithTranslations(read.entity, read.nullIsAPlaceholder)
    ) {
      throw new Error(
        `The file ${TERMS_FILE} holds no list of versions, or a version that holds no translations: nothing is sent, so that the terms of the tenant are kept.`
      );
    }
    return frodo.idm.config.pushTermsAndConditionsConfig(reader);
  }, 'terms and conditions');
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
  allowFailures: boolean = false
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
        : versions;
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
