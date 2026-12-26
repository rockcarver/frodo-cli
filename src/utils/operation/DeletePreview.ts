import { OperationRun } from '../OperationRun';
import { printable } from '../PlainName';
import { printError, printMessage } from '../terminal/Console';

/**
 * The preview of a delete: what `-d, --dry-run` prints, and the plan that a
 * terminal shows before it asks. It reads what the delete would read, names
 * each object and deletes nothing, and it gives the answer that the run would
 * give for the same findings
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md,
 * a dry run gives the exit code of the run it previews).
 */

/** What the help of a command says about its dry run and its plan, in one wording. */
export const DRY_RUN_HELP =
  'A dry run (-d) deletes nothing and follows --allow-failures like the run it previews.\nA plan with a failure asks nothing.\n';

/**
 * The line of a dry run for one object.
 * @param {string} kind what the object is: `agent`, `policy set`
 * @param {string} name the object, shown with its control characters written out
 */
export function printDryRunDelete(kind: string, name: string): void {
  printMessage(`Dry run: Deleting ${kind}: ${printable(String(name))}`);
}

/**
 * Previews the delete of every object of a list.
 * @param {object} list what the delete would delete
 * @param {string} list.kind what one object is: `agent`
 * @param {string} list.plural what many are: `agents`
 * @param {() => Promise<T[]>} list.read the read of the delete
 * @param {(item: T) => string} list.nameOf the id or name of one object, as the delete says it
 * @param {(run: OperationRun, item: T) => boolean} list.refuse only for a delete that refuses some listed objects: says why, records it and answers true
 * @param {boolean} list.allowFailures true to report refused objects but still succeed. Default: false
 * @returns {Promise<boolean>} false if the list cannot be read, which fails whatever `allowFailures` says, or if an object is refused
 */
export async function previewDeleteAll<T>({
  kind,
  plural,
  read,
  nameOf,
  refuse,
  allowFailures = false,
}: {
  kind: string;
  plural: string;
  read: () => Promise<T[]>;
  nameOf: (item: T) => string;
  refuse?: (run: OperationRun, item: T) => boolean;
  allowFailures?: boolean;
}): Promise<boolean> {
  let items: T[];
  try {
    items = await read();
  } catch (error) {
    printError(error);
    return false;
  }
  if (items.length === 0) {
    printMessage(`No ${plural} found to delete.`);
    return true;
  }
  const run = new OperationRun({ unit: kind, allowFailures });
  let planned = 0;
  for (const item of items) {
    if (refuse?.(run, item)) continue;
    run.recordSuccess();
    planned++;
    printDryRunDelete(kind, nameOf(item));
  }
  printMessage(`${planned} ${planned === 1 ? kind : plural} would be deleted.`);
  return run.finish();
}

/**
 * Previews the delete of the one object that the command line names.
 * @param {string} kind what the object is: `agent`
 * @param {string} name the id or name as it was typed
 * @param {() => Promise<unknown>} read reads the object; it fails, or answers nothing, when the tenant does not hold it
 * @returns {Promise<boolean>} false if the object cannot be read or is not there
 */
export async function previewDeleteOne(
  kind: string,
  name: string,
  read: () => Promise<unknown>
): Promise<boolean> {
  try {
    if (!(await read())) {
      printMessage(
        `The ${kind} '${printable(String(name))}' was not found.`,
        'error'
      );
      return false;
    }
  } catch (error) {
    printError(error);
    return false;
  }
  printDryRunDelete(kind, name);
  return true;
}
