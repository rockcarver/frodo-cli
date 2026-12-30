import {
  frodo,
  FrodoError,
  type FileSetReader,
  type ObjectSelector,
  type PullResult,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { fsFileSetReader } from '../../utils/configtree/FsFileSetReader';
import { nameInFolder, sameOnAnyFileSystem } from '../../utils/ConfigTreePath';
import { OperationRun } from '../../utils/OperationRun';
import { printable } from '../../utils/PlainName';
import { printError, printMessage } from '../../utils/terminal/Console';
import {
  namingLinkedFolders,
  pullIntoFolder,
  pushIntoFolder,
} from '../FileSetRuns';

/**
 * Pull and push of the IGA workflows: the file-set functions of the library, run through `src/ops/FileSetRuns.ts`
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The library lists, splits, reads and writes; the CLI chooses the workflow
 * that `-i` or `-n` names, gives the words for a name that holds nothing, and keeps a folder that the library would not see
 * from being left out without a word.
 */

const { getWorkingDirectory } = frodo.utils;
const { pullIgaWorkflowsConfig, pushIgaWorkflowsConfig } =
  frodo.cloud.iga.workflow;

/** What the workflows are called in the messages of a pull and a push. */
const WHAT = 'IGA workflows';

/** The folder of the workflows in a file set, which is also the folder below the working directory. */
const WORKFLOWS_FOLDER = 'iga/workflows';

/**
 * The folders of a push whose entries are folders that the library visits: the workflows, and the steps of a workflow. A link
 * that cannot be followed among them is listed as a folder, so that it fails and is not left out without a word: a workflow
 * whose step is left out would be written without it.
 */
const FOLDERS_OF_FOLDERS = /^iga\/workflows(\/[^/]+\/steps)?$/;

/** The folder of the steps of a workflow, whose path names the folder of the workflow. */
const STEPS_FOLDER = /^(iga\/workflows\/[^/]+)\/(steps)$/;

/** The file of a workflow: `iga/workflows/<folder>/<folder>.json`. */
const WORKFLOW_FILE = /^iga\/workflows\/([^/]+)\/\1\.json$/;

/**
 * The selection of the one workflow that `-i` or `-n` names. An empty name selects nothing and so does no name at all: every
 * workflow is taken.
 * @param {string} name the name of the workflow
 * @param {string} id the id of the workflow
 * @returns {ObjectSelector | undefined} the selection, or undefined for every workflow
 */
function selectionOf(name?: string, id?: string): ObjectSelector | undefined {
  if (id !== undefined) return { id };
  return name ? { name } : undefined;
}

/**
 * The reader of a push, with one difference: a folder of steps that is spelled another way (`Steps`, `ſteps`: any name
 * that a file system takes for `steps`) is an error of its workflow. The library takes only `steps` for the folder of the
 * steps, so a workflow with such a folder would be written without any step
 * (https://github.com/rockcarver/frodo-lib/issues/1435).
 * @param {FileSetReader} reader the reader of the file set
 * @returns {FileSetReader} the reader to hand to the library
 */
function refusingOtherSpellingOfSteps(reader: FileSetReader): FileSetReader {
  return {
    async listDirectory(setPath) {
      const listed = await reader.listDirectory(setPath);
      const steps = setPath.match(STEPS_FOLDER);
      if (listed !== undefined || !steps) return listed;
      const other = (await reader.listDirectory(steps[1]))?.find(
        (entry) => sameOnAnyFileSystem(entry.name) === steps[2]
      );
      if (!other) return undefined;
      throw new FrodoError(
        `The folder ${printable(`${steps[1]}/${other.name}`)} is not the folder of the steps, which is spelled '${steps[2]}'.`
      );
    },
    readFile: (setPath) => reader.readFile(setPath),
  };
}

/**
 * The reader of a push that names one workflow, which also notes whether a file of a workflow holds the one that was named,
 * with its placeholders filled as the push fills them. The library leaves no outcome that says so when another folder cannot
 * be used, and a workflow that no file holds fails the command whatever `--allow-failures` says.
 * @param {FileSetReader} reader the reader of the file set
 * @param {ObjectSelector} select the workflow that was named
 * @param {() => void} held called when a file holds it
 * @returns {FileSetReader} the reader to hand to the library
 */
function lookingFor(
  reader: FileSetReader,
  select: ObjectSelector,
  held: () => void
): FileSetReader {
  return {
    listDirectory: (setPath) => reader.listDirectory(setPath),
    async readFile(setPath) {
      const text = await reader.readFile(setPath);
      if (text !== undefined && WORKFLOW_FILE.test(setPath)) {
        try {
          const workflow = JSON.parse(
            frodo.utils.fillFileSetPlaceholders(text)
          ) as { id?: unknown; name?: unknown } | null;
          if (
            select.id !== undefined
              ? workflow?.id === select.id
              : workflow?.name === select.name
          ) {
            held();
          }
        } catch {
          // the push says why the file cannot be used
        }
      }
      return text;
    },
  };
}

/**
 * Export IGA workflows in fr-config-manager format.
 * @param {string} name optional workflow name to filter by (of the version that would be written: the published one when there is a draft too)
 * @param {boolean} includeImmutable if true, also export immutable workflows
 * @param {boolean} allowFailures true to succeed although some workflows could not be exported (the failures are still summarised)
 * @param {string} id optional workflow id (the `id` of the workflow) to filter by. An empty id selects nothing, so it is not found (the command refuses an empty value before it connects).
 * @returns {Promise<boolean>} a promise that resolves to false if a named workflow (by name or by id) does not exist, the workflows cannot be read, or a workflow cannot be exported (unless failures are allowed). No workflows when none was named is a success.
 */
export async function configManagerExportIgaWorkflows(
  name?: string,
  includeImmutable: boolean = false,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  const notFound = () => {
    printMessage(
      id !== undefined
        ? `Workflow with id ${printable(id)} not found`
        : `Workflow ${printable(name as string)} not found`,
      'error'
    );
    return false;
  };
  try {
    if (id === '') return notFound();
    const select = selectionOf(name, id);
    const run = new OperationRun({
      unit: 'workflow',
      allowFailures: allowFailures && !select,
    });
    // what a pull that found nothing means: a named workflow that is not there, or a tenant with nothing to export
    let missing = false;
    let nothing = false;
    const succeeded = await pullIntoFolder(
      async () => {
        const pulled: PullResult = await pullIgaWorkflowsConfig(
          includeImmutable,
          select
        );
        const { files } = pulled.fileSet;
        // the one finding of a selection that the list does not hold names what was selected
        const [finding] = pulled.findings;
        missing =
          select !== undefined &&
          files.length === 0 &&
          pulled.findings.length === 1 &&
          finding.kind === 'unreadable' &&
          (finding.id ?? finding.name) === (id ?? name);
        nothing =
          select === undefined &&
          files.length === 0 &&
          pulled.findings.length === 0;
        return {
          // the folder that the set owns is not made: a pull that writes nothing leaves the tree as it was
          fileSet: { files, ownedFolders: [] },
          // a version that the answer holds twice is no collision with another workflow: the line names no keeper
          findings: missing
            ? []
            : pulled.findings.map((one) =>
                one.firstId === one.id ? { ...one, firstId: undefined } : one
              ),
        };
      },
      WHAT,
      run,
      WORKFLOWS_FOLDER
    );
    if (succeeded === undefined) return false;
    if (missing) return notFound();
    if (nothing) {
      printMessage('No workflows found to export.');
      return true;
    }
    return run.finish();
  } catch (error) {
    printError(error, 'Error exporting IGA workflows to files');
  }
  return false;
}

/**
 * Import IGA workflows in fr-config-manager format.
 * @param {string} name optional workflow name to filter by
 * @param {boolean} draft if true, will import workflow as draft
 * @param {boolean} allowFailures true to succeed although some workflows could not be imported (the failures are still summarised)
 * @param {string} id optional workflow id (the `id` of the workflow file) to filter by instead of a name. An empty id selects nothing, so it is not found (the command refuses an empty value before it connects).
 * @returns {Promise<boolean>} a promise that resolves to false if the workflows folder or a named workflow (by name or by id) does not exist, or a workflow cannot be read or imported (unless failures are allowed). No workflows when none was named is a success.
 */
export async function configManagerImportIgaWorkflows(
  name?: string,
  draft: boolean = false,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  const notFound = () => {
    printMessage(
      id !== undefined
        ? `Requested workflow with id ${printable(id)} not found`
        : `Requested workflow ${printable(name as string)} not found`,
      'error'
    );
    return false;
  };
  try {
    // `.` and `..` name no workflow: the words of a pull
    if (name) nameInFolder(name);
    if (id === '') return notFound();
    const workflowsDir = `${getWorkingDirectory()}/${WORKFLOWS_FOLDER}`;
    // asked of the reader of the push, which does not take a folder spelled in another case for the folder
    const folder = await fsFileSetReader(getWorkingDirectory()).listDirectory(
      WORKFLOWS_FOLDER
    );
    if (folder === undefined) {
      printMessage(`IGA workflows folder not found: ${workflowsDir}`, 'error');
      return false;
    }
    const select = selectionOf(name, id);
    const run = new OperationRun({
      unit: 'workflow',
      allowFailures: allowFailures && !select,
    });
    let held = false;
    let empty = false;
    const succeeded = await pushIntoFolder(
      async (reader) => {
        const folders = refusingOtherSpellingOfSteps(
          namingLinkedFolders(reader, FOLDERS_OF_FOLDERS)
        );
        const outcomes: PushOutcome[] = await pushIgaWorkflowsConfig(
          select
            ? lookingFor(folders, select, () => {
                held = true;
              })
            : folders,
          draft,
          select
        );
        empty = select === undefined && outcomes.length === 0;
        // when no file holds the workflow, the outcome that says so in the library's words gives way to the command's own
        return select === undefined || held
          ? outcomes
          : outcomes.filter(
              (outcome) => outcome.id !== id && outcome.id !== WORKFLOWS_FOLDER
            );
      },
      WHAT,
      run
    );
    if (succeeded === undefined) return false;
    if (select !== undefined && !held) return notFound();
    if (empty) {
      printMessage(`No workflows found to import in ${workflowsDir}`);
      return true;
    }
    return run.finish();
  } catch (error) {
    printError(error, 'Error importing iga-workflows');
  }
  return false;
}
