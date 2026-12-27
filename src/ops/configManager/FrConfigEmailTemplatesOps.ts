import { frodo, FrodoError } from '@rockcarver/frodo-lib';
import { causeOf } from '../../utils/advice/ErrorCause';
import { nameInFolder } from '../../utils/ConfigTreePath';
import { refuseListedId } from '../../utils/ListedId';
import { withoutKept, type KeepRule } from '../../utils/operation/KeptItems';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import { withoutBuiltIns } from '../BuiltInConfig';
import { pullToFolder, pushIntoFolder, pushSurroundings } from '../FileSetRuns';
import { withoutEmptyFolders } from '../FlatFileNarrowing';
import { readSelection } from '../ListSelection';
import {
  leftAloneWords,
  nothingSeen,
  readerOfObjectFolders,
  withoutNotOfType,
} from '../ObjectFolderNarrowing';

const { getWorkingDirectory } = frodo.utils;
const { readEmailTemplates, deleteEmailTemplate } = frodo.email.template;

/**
 * The email templates: pull, push and delete.
 *
 * The pull and the push are the library's file-set functions (`pullEmailTemplatesConfig`, `pushEmailTemplatesConfig`), run
 * through `pullToFolder` and `pushIntoFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The functions below keep the names and the arguments that the commands and
 * the steps of `pull all`, `pull all-static` and `push all-static` call. The library takes the names of the templates to read
 * itself (`select`: one read for each name, no list), so a pull that names a template reads that template and nothing else; a
 * push that names one takes the selector too, and the CLI only reads its answer (`src/ops/ListSelection.ts`). The library
 * refuses only the later of two folders with one id when nothing is named, so a push of every template narrows what the library
 * may read so that both are refused (`src/ops/ObjectFolderNarrowing.ts`). The file holds the delete too, which is not a
 * file-set function and stays.
 */

/** The folder of the email templates in the file set of the library. */
const EMAIL_TEMPLATES_FOLDER = 'email-templates';

/**
 * Export email templates in fr-config-manager format.
 * Every template is one operation of an {@link OperationRun}: a template whose files cannot be written is printed and named in one
 * summary, and the others are still written. A failure to read the templates, or a named template that the tenant does not
 * have (or cannot read), ends the command whatever `--allow-failures` says.
 * @param {string} name Optional template name. If not specified, exports all email templates.
 * @param {boolean} allowFailures true to report templates that could not be exported but still succeed. Default: false
 * @return {Promise<boolean>} a promise that resolves to true if successful, false otherwise
 */
export async function configManagerExportEmailTemplates(
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  return pullToFolder(
    async () => {
      const pulled = withoutNotOfType(
        await frodo.email.template.pullEmailTemplatesConfig(
          name ? [name] : undefined
        )
      );
      // a tenant without templates made no folder before, and said so
      if (
        !name &&
        pulled.fileSet.files.length === 0 &&
        pulled.findings.length === 0
      ) {
        printMessage('No email templates found to export.', 'info');
      }
      return withoutEmptyFolders(pulled);
    },
    'email templates',
    {
      unit: 'email template',
      // the one template that was named has to be read: what the pull says about it (not found, cannot be read, not a name) is no
      // operation that failed among others, so `--allow-failures` does not keep it
      allowFailures: allowFailures && !name,
      objectFolder: EMAIL_TEMPLATES_FOLDER,
    }
  );
}

/**
 * Imports email templates that were exported using config-manager.
 * Every template folder is read on its own: a template that cannot be read is printed and named in the one summary, and the
 * other templates are still imported. A missing folder, a folder without templates and a named template that no folder holds
 * end the command whatever `--allow-failures` says. A template is found by the `_id` that its JSON holds and never by the name
 * of its folder.
 * @param {string} templateName Optional template name. If not specified, imports all email templates.
 * @param {boolean} allowFailures true to report templates that could not be imported but still succeed; not for a named template. Default: false
 * @returns {boolean} true if successful, false otherwise; a named template that the tenant protects is not successful
 */
export async function configManagerImportEmailTemplates(
  templateName?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  try {
    // `.` and `..` name no email template: the words of a pull
    if (templateName) nameInFolder(templateName);
  } catch (error) {
    printError(error, 'Error importing email templates to files');
    return false;
  }
  const templatesDir = `${getWorkingDirectory()}/${EMAIL_TEMPLATES_FOLDER}`;
  const run = new OperationRun({
    unit: 'email template',
    allowFailures: allowFailures && !templateName,
  });
  const seen = nothingSeen();
  const leftOut: string[] = [];
  let missing = false;
  let noFolder: string | undefined;
  const succeeded = await pushIntoFolder(
    async (reader) => {
      // the words of the command line: the library takes a folder that is not there for nothing to push
      const listing = await reader.listDirectory(EMAIL_TEMPLATES_FOLDER);
      if (listing === undefined) {
        noFolder = `No email templates folder found: ${templatesDir} does not exist.`;
        return [];
      }
      if (listing.length === 0) {
        noFolder = `No email template folders found in ${templatesDir}.`;
        return [];
      }
      const result = readSelection(
        await frodo.email.template.pushEmailTemplatesConfig(
          readerOfObjectFolders(
            reader,
            EMAIL_TEMPLATES_FOLDER,
            undefined,
            seen,
            pushSurroundings(),
            templateName ? undefined : {}
          ),
          templateName ? { name: templateName } : undefined
        )
      );
      missing = result.missing;
      leftOut.push(...result.leftOut);
      if (!templateName) return result.outcomes;
      // the library skips a template that the tenant protects, without an error. The one that is named was asked for, so it
      // has failed; a push of all of them goes on without it
      return result.outcomes.map((outcome) =>
        outcome.id === `emailTemplate/${templateName}` &&
        outcome.skipped !== undefined
          ? { id: outcome.id, error: new FrodoError(outcome.skipped) }
          : outcome
      );
    },
    'email templates',
    run
  );
  if (succeeded === undefined) return false;
  for (const left of leftOut) {
    printMessage(leftAloneWords(printable(left), 'template'), 'warn');
  }
  if (noFolder !== undefined) {
    printMessage(noFolder, 'error');
    return false;
  }
  // a folder that could not be read may have been the named one: its failure says so
  if (missing && !run.hasFailures) {
    printMessage(
      `Email template ${printable(templateName)} not found in ${templatesDir}.`,
      'error'
    );
    return false;
  }
  return run.finish();
}

/**
 * Delete email templates: the one with the given name, or all of them. The
 * templates are read once and deleted one by one, so that one that cannot be
 * deleted is reported and does not hide the others. A delete of all leaves the
 * built-in ones, those of Identity Governance, and names each
 * (`withoutBuiltIns`); the one that is named is deleted, one of those included.
 * @param {string} name Optional exact template name. If omitted, targets all templates.
 * @param {boolean} dryRun Show which templates would be deleted without deleting them.
 * @param {boolean} allowFailures True to succeed although some templates could not be deleted (the failures are still summarised)
 * @returns {Promise<boolean>} False if a named template does not exist or a read or deletion fails (unless failures are allowed for a deletion); true otherwise, also when there is nothing to delete.
 */
export async function configManagerDeleteEmailTemplates(
  name?: string,
  dryRun: boolean = false,
  allowFailures: boolean = false,
  keep?: KeepRule
): Promise<boolean> {
  try {
    const allTemplates = await readEmailTemplates();
    const templates = name
      ? allTemplates.filter(
          (template) => template._id === `emailTemplate/${name}`
        )
      : withoutKept(
          withoutBuiltIns(allTemplates, 'email template', 'emailTemplate/'),
          'email template',
          keep,
          (template) => ({ id: template._id.slice('emailTemplate/'.length) })
        );
    if (templates.length === 0) {
      if (name) {
        printMessage(`Email template '${name}' not found.`, 'error');
        return false;
      }
      printMessage('No email templates found to delete.');
      return true;
    }
    const run = new OperationRun({ unit: 'email template', allowFailures });
    for (const template of templates) {
      const templateName = template._id.split('/')[1];
      // the id after `emailTemplate/` is one name: `emailTemplate/a/b` would be read as `a` here
      if (
        refuseListedId({
          run,
          subject: 'Email template',
          listedId: template._id,
          pathId: template._id.slice('emailTemplate/'.length),
          label: `email template ${printable(template._id.slice('emailTemplate/'.length))}`,
        })
      ) {
        continue;
      }
      if (!dryRun) {
        try {
          await deleteEmailTemplate(templateName);
          run.recordSuccess();
        } catch (error) {
          printError(error, `Failed to delete email template ${templateName}`);
          run.recordFailure(templateName, causeOf(error));
          continue;
        }
      }
      printMessage(
        `${dryRun ? 'Dry run: ' : ''}Deleting emailTemplate: ${templateName}`
      );
    }
    return run.finish();
  } catch (error) {
    printError(error, 'Error deleting email templates');
    return false;
  }
}
