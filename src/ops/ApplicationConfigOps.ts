import fs from 'fs';
import path from 'path';
import {
  frodo,
  FrodoError,
  state,
  type FileSetReader,
  type ObjectSelector,
  type PullFinding,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import { causeOf } from '../utils/advice/ErrorCause';
import { realmList } from '../utils/configtree/FrConfig';
import { fsFileSetReader } from '../utils/configtree/FsFileSetReader';
import { fsFileSetWriter } from '../utils/configtree/FsFileSetWriter';
import { folderNamesOf, isThere } from '../utils/configtree/TreeLinks';
import { realmFolderOf, sameOnAnyFileSystem } from '../utils/ConfigTreePath';
import { OperationRun } from '../utils/OperationRun';
import { printable, shownIdInSingleQuotes } from '../utils/PlainName';
import {
  decideApplicationLayout,
  writeTreeMarker,
  type ApplicationLayoutDecision,
} from '../utils/settings/TreeLayout';
import { printError, printMessage } from '../utils/terminal/Console';
import {
  failsTheRun,
  namingLinkedFolders,
  printFailedFile,
  printFinding,
  printPushNotices,
  pushSurroundings,
} from './FileSetRuns';
import { whyReferenceLeavesFolder } from './ObjectFolderNarrowing';

/**
 * `pull apps`, `push apps` and the pull of `migrate apps`: the library turns the applications of a realm into a file set and
 * a file set back into applications
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md).
 * The command line decides where the files are (the layout of the tree), what a run counts and when it fails.
 */

const { getWorkingDirectory } = frodo.utils;
const { DEFAULT_REALM_KEY, CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

/** The record of an application in the file set of a pull: `realms/<realm folder>/applications/<folder>/application.json`. */
const APPLICATION_RECORD =
  /^(realms\/.+\/applications\/[^/]+)\/application\.json$/;

/** What starts a finding of a script or a circle of trust, which applications share and which is not a finding of one of them. */
const SHARED_OBJECT = /^a (script|circle of trust) that an application uses: /;

/** What starts the finding of a pull that was asked for one application and read none. */
const NOT_HELD = [
  'the realm has no object with this ',
  'more than one application of the realm has this ',
  'the id of the selection is not one name',
];

/** The errors of a push that was asked for one application and could not tell which one, or found none. */
const NO_FOLDER =
  'No folder of the realm holds the application that was selected.';
const NO_SUCH_ID =
  'The realm has no application with the id that was selected.';
const SHARED_NAME =
  'More than one application of the realm has this name, so it is not known which of them the folder is: nothing was written for it.';
/** The errors of a list of the applications of a realm that cannot be read. */
const LIST_NOT_READ =
  /^Error reading (.* realm applications$|the applications: )/;

/** A file of a mapping of an application, with the folder of the mapping that its file references are relative to. */
const MAPPING_FILE =
  /^(realms\/.+\/applications\/[^/]+\/mappings\/[^/]+)\/[^/]+\.json$/;

/** The folders of a push that are listed as folders when a link that cannot be followed is in their place, so that they fail. */
const LINKED_FOLDERS =
  /^realms(\/[^/]+(\/applications(\/[^/]+\/mappings)?)?)?$/;

/** What one pull of the applications of a realm wrote and could not write. */
export interface RealmPull {
  /** The applications that the pull read, by name: the folder of one that was written, and why one is not complete. */
  applications: Map<string, { folder?: string; failure?: string }>;
  /** The failures that are not about one application: the realm, a shared script or circle of trust, a file. */
  failures: { name: string; reason: string }[];
  /** Why a pull that was asked for one application read none. */
  notHeld?: string;
}

/**
 * The folder of an application, relative to the working directory:
 * `realms/<realm>/applications/<folder name>` (the root realm is written as `root`).
 * @param {string} realm the realm of the application
 * @param {string} folderName the folder name of the application, see applicationFolderName
 * @returns {string} the folder
 */
export function applicationFolderPath(
  realm: string,
  folderName: string
): string {
  return `realms/${realmFolderOf(realm)}/applications/${folderName}`;
}

/**
 * The name that the record of an application holds in a file of a file set: the file has every `${` escaped.
 * @param {string} content the text of the file
 * @returns {string} the name
 */
function nameInRecord(content: string): string {
  return String(JSON.parse(content).name).replace(/\\\$\{/g, '${');
}

/**
 * Pull the applications of one realm with the library and write what it gives, the findings printed first.
 * @param {string} realm the realm
 * @param {object} options what to pull and write
 * @param {ObjectSelector} options.select the one application to pull, every one of the realm when left out
 * @param {(name: string) => boolean} options.takes says whether an application is written and counted (every one by default)
 * @param {() => void} options.beforeWrite runs before the first file is written, if one is written
 * @returns {Promise<RealmPull>} what was written and what failed
 * @throws {FrodoError} if the library or the writer of the files fails as a whole
 */
export async function pullRealmApplications(
  realm: string,
  {
    select,
    takes = () => true,
    beforeWrite = () => {},
  }: {
    select?: ObjectSelector;
    takes?: (name: string) => boolean;
    beforeWrite?: () => void;
  } = {}
): Promise<RealmPull> {
  const realmDir = realmFolderOf(realm);
  const { fileSet, findings } = await frodo.app.pullApplicationsConfig(
    realm,
    select
  );
  const folders = fileSet.files.flatMap(({ path: filePath, content }) => {
    const folder = APPLICATION_RECORD.exec(filePath)?.[1];
    return folder ? [{ folder, name: nameInRecord(content) }] : [];
  });
  const folderOf = (filePath: string) =>
    folders.find(({ folder }) => filePath.startsWith(`${folder}/`));
  const taken = folders.filter(({ name }) => takes(name));
  const pulled: RealmPull = {
    applications: new Map(taken.map(({ name, folder }) => [name, { folder }])),
    failures: [],
  };
  const fail = (name: string, reason: string) => {
    const application = pulled.applications.get(name) ?? {};
    application.failure ??= reason;
    pulled.applications.set(name, application);
  };
  for (const finding of findings) {
    if (select && NOT_HELD.some((start) => finding.message.startsWith(start))) {
      pulled.notHeld = finding.message;
      continue;
    }
    const name = applicationOfFinding(finding, realmDir);
    if (name !== undefined && !takes(name)) continue;
    if (finding.id === realmDir) {
      printMessage(
        `Applications of realm '${realm}': ${finding.message}`,
        'error'
      );
    } else {
      printFinding(finding, 'application');
    }
    if (!failsTheRun(finding)) continue;
    if (name !== undefined) fail(name, finding.message);
    else {
      pulled.failures.push({
        name:
          finding.id === undefined || finding.id === realmDir
            ? `realm ${realmDir}`
            : finding.id,
        reason: finding.message,
      });
    }
  }
  // the scripts and circles of trust that applications share are written as the library gives them for the realm: all of them as
  // soon as one application is taken (the file set does not say which application uses which)
  const files = taken.length
    ? fileSet.files.filter((file) => {
        const application = folderOf(file.path);
        return !application || takes(application.name);
      })
    : [];
  if (files.length === 0) return pulled;
  beforeWrite();
  const { failed } = await fsFileSetWriter(getWorkingDirectory()).write({
    files,
    ownedFolders: [],
  });
  for (const { path: filePath, error } of failed) {
    printFailedFile(error);
    const application = folderOf(filePath);
    if (application) fail(application.name, causeOf(error));
    else pulled.failures.push({ name: filePath, reason: causeOf(error) });
  }
  return pulled;
}

/**
 * The application that a finding of a pull is about.
 * @param {PullFinding} finding the finding
 * @param {string} realmDir the folder of the realm
 * @returns {string | undefined} its name, or undefined for a finding about a realm or a shared script or circle of trust
 */
function applicationOfFinding(
  finding: PullFinding,
  realmDir: string
): string | undefined {
  if (SHARED_OBJECT.test(finding.message)) return undefined;
  return finding.id?.startsWith(`${realmDir}/`)
    ? finding.id.slice(realmDir.length + 1)
    : finding.name;
}

/**
 * Pull applications in config-manager format
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md):
 * one folder per application, `realms/<realm>/applications/<name>/`, that holds the record
 * (`application.json`) and the objects the application owns (the OAuth2 client,
 * the SAML providers, the connector and its mappings). The scripts and circles of
 * trust that an application shares with others are written where `pull scripts`
 * and `pull saml` write them. The files are the library's (`pullApplicationsConfig`),
 * which writes references to ESVs for the secrets of a connector and variables for those
 * of a SAML provider, as the pulls of the two do.
 *
 * A tree that uses the application layout is marked (`frodo-config-manager.json`
 * at its root). A new tree gets the marker, with the layout of the per-user
 * setting, before the first file is written; a tree that keeps the objects of an
 * application at the paths of their types is never switched here: the command
 * refuses and names `config migrate apps`, and the step of
 * `pull all` (`quiet`) skips with a warning.
 *
 * Every application is one operation of an {@link OperationRun}: an application
 * whose objects cannot all be read or written, or that refers to an object that
 * does not exist, is pulled as far as it goes and named in one summary, and the
 * others are still pulled. A realm whose applications cannot be read is a failed
 * operation too. A named application that cannot be told, a name that needs a
 * realm, a tree that cannot take the layout and a marker that cannot be read fail
 * the command whatever `--allow-failures` says.
 * @param {string} name optional name: pull only that application (needs a single realm)
 * @param {string} realm optional realm: pull only from that realm. Default: every realm (the root realm of a Cloud tenant has no applications)
 * @param {boolean} quiet true for the step of `pull all`: say nothing when there is no application, and skip a tree that does not use the application layout with a warning instead of failing
 * @param {boolean} allowFailures true to report applications that could not be pulled but still succeed. Default: false
 * @param {ApplicationLayoutDecision} layout the decision about the tree that was made before anything was written into it (`pull all` decides once, before its first step); default: decided now
 * @param {string} id optional id (`_id`) of the one application to pull instead of a name (needs a single realm too). An empty id selects nothing (the command refuses an empty value before it connects); an id that the realm does not have fails the command.
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerExportApplications(
  name?: string,
  realm?: string,
  quiet: boolean = false,
  allowFailures: boolean = false,
  layout?: ApplicationLayoutDecision,
  id?: string
): Promise<boolean> {
  // what the command line names: an id, or a name (an empty name means all applications)
  const select: ObjectSelector | undefined =
    id !== undefined ? { id } : name ? { name } : undefined;
  try {
    const realms =
      realm && realm !== DEFAULT_REALM_KEY ? [realm] : await realmList();
    if (select && realms.length !== 1) {
      printMessage(
        'Error: for a named application, specify a single realm',
        'error'
      );
      return false;
    }

    const treeDir = getWorkingDirectory();
    const decision = layout ?? decideApplicationLayout(treeDir);
    if (decision.layout !== 'folders') {
      const reason =
        decision.tree === 'new'
          ? `The layout setting for a new tree is "kind-paths" (frodo settings config-manager-layout), so this tree keeps the objects of an application at the paths of their own kinds.`
          : `This tree keeps the objects of an application at the paths of their own kinds. Move it to one folder per application with "frodo config migrate apps".`;
      if (quiet) {
        printMessage(`Applications were not pulled. ${reason}`, 'warn');
        return true;
      }
      printMessage(`Applications cannot be pulled. ${reason}`, 'error');
      return false;
    }
    let markerWritten = !decision.createMarker;
    const markTree = () => {
      if (!markerWritten) writeTreeMarker(treeDir, 'folders');
      markerWritten = true;
    };

    // one application that is asked for is not forgiven, nor anything that it holds
    const run = new OperationRun({
      unit: 'application',
      allowFailures: allowFailures && !select,
    });
    let namedFailed = false;
    let found = 0;
    for (const currentRealm of realms) {
      if (
        currentRealm === '/' &&
        state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
      ) {
        if (select) {
          printMessage(
            `The root realm of a Cloud tenant has no applications: nothing to pull for '${id ?? name}'.`,
            'warn'
          );
        }
        continue;
      }
      let pulled: RealmPull;
      try {
        pulled = await pullRealmApplications(currentRealm, {
          select,
          beforeWrite: markTree,
        });
      } catch (error) {
        printError(
          error,
          `Error pulling the applications of realm '${currentRealm}'`
        );
        if (select) namedFailed = true;
        else
          run.recordFailure(`realm ${printable(currentRealm)}`, causeOf(error));
        continue;
      }
      if (pulled.notHeld !== undefined) {
        printMessage(
          notHeldMessage(currentRealm, pulled.notHeld, name, id),
          'error'
        );
        namedFailed = true;
        continue;
      }
      for (const [applicationName, { failure }] of pulled.applications) {
        found++;
        if (failure === undefined) run.recordSuccess();
        else {
          run.recordFailure(
            printable(`${realmFolderOf(currentRealm)}/${applicationName}`),
            printable(failure)
          );
        }
      }
      for (const { name: failed, reason } of pulled.failures) {
        // a realm that cannot be read holds no answer for the one application that was asked for: nothing for the option to
        // allow, so it is not counted as one of the failures that the option keeps at exit code 0
        if (select && failed === `realm ${realmFolderOf(currentRealm)}`) {
          namedFailed = true;
        } else {
          run.recordFailure(printable(failed), printable(reason));
        }
      }
    }

    if (found === 0 && !namedFailed && !quiet) {
      printMessage('No applications found.', 'info');
    }
    return run.finish() && !namedFailed;
  } catch (error) {
    printError(error, 'Error pulling applications');
    return false;
  }
}

/** The words of a pull that was asked for one application and read none. */
function notHeldMessage(
  realm: string,
  reason: string,
  name?: string,
  id?: string
): string {
  if (id !== undefined) {
    return `Application with id '${printable(id)}' not found in realm '${realm}'.`;
  }
  return reason.startsWith('more than one')
    ? `More than one application of realm '${realm}' is named '${printable(name)}'.`
    : `Application '${printable(name)}' not found in realm '${realm}'.`;
}

/**
 * The part of a path that the tree spells otherwise than the path does (`Applications`, `cot`): a name that a file system
 * that ignores case or Unicode form takes for the one of the path.
 * @param {string} root the folder that holds the tree
 * @param {string} setPath the path, with `/` between its parts
 * @returns {{ spelled: string; expected: string } | undefined} the path as the tree spells it and as it is read, or undefined when no part is spelled otherwise
 */
function otherSpelling(
  root: string,
  setPath: string
): { spelled: string; expected: string } | undefined {
  const parts = setPath.split('/');
  let folder = root;
  for (const [index, part] of parts.entries()) {
    let names: string[];
    try {
      names = fs.readdirSync(folder);
    } catch {
      return undefined;
    }
    if (!names.includes(part)) {
      const other = names.find(
        (entry) => sameOnAnyFileSystem(entry) === sameOnAnyFileSystem(part)
      );
      return other === undefined
        ? undefined
        : {
            spelled: [...parts.slice(0, index), other].join('/'),
            expected: parts.slice(0, index + 1).join('/'),
          };
    }
    folder = path.join(folder, part);
  }
  return undefined;
}

/**
 * The reader of a push, with one difference: a file that the tree spells otherwise than the push reads it
 * (`Application.json`) is an error that names it. The library says so of a folder below `realms`; for a file it only
 * says that the folder has none.
 * @param {FileSetReader} reader the reader of the file set
 * @returns {FileSetReader} the reader to hand to the library
 */
function refusingOtherSpellings(reader: FileSetReader): FileSetReader {
  return {
    listDirectory: (setPath) => reader.listDirectory(setPath),
    readFile: async (setPath) => {
      const found = await reader.readFile(setPath);
      const other =
        found === undefined
          ? otherSpelling(getWorkingDirectory(), setPath)
          : undefined;
      if (other) {
        throw new FrodoError(
          `The path '${printable(other.spelled)}' is spelled otherwise than '${printable(other.expected)}', which is what a push reads: rename it.`
        );
      }
      return found;
    },
  };
}

/**
 * The reader of a push, with one difference: a mapping of an application whose script reference leaves its folder is an
 * error, so that its application is not pushed. The library reads no file outside the folder and sends such a reference as
 * it is, and the server would take it for a file of its own (the push of the connector mappings refuses it the same way).
 * @param {FileSetReader} reader the reader of the file set
 * @returns {FileSetReader} the reader to hand to the library
 */
function refusingReferencesThatLeave(reader: FileSetReader): FileSetReader {
  return {
    listDirectory: (setPath) => reader.listDirectory(setPath),
    async readFile(setPath) {
      const text = await reader.readFile(setPath);
      const folder = MAPPING_FILE.exec(setPath)?.[1];
      if (text === undefined || folder === undefined) return text;
      let mapping: unknown;
      try {
        mapping = JSON.parse(pushSurroundings().fill(text));
      } catch {
        // the library says why the file cannot be used
        return text;
      }
      if (typeof mapping === 'object' && mapping !== null) {
        const why = whyReferenceLeavesFolder(
          mapping as Record<string, unknown>,
          folder,
          false
        );
        if (why) throw new FrodoError(why);
      }
      return text;
    },
  };
}

/**
 * Whether an error of a push comes from the list of the applications of a realm that cannot be read: a push that was
 * asked for a name reads that list inside the work of the application, so the outcome is named like any other.
 * @param {unknown} error the error of an outcome
 * @returns {boolean} true if the error, or one that it wraps, is about that list
 */
function isListNotRead(error: unknown): boolean {
  type Wrapped = { message?: string; originalErrors?: unknown[] };
  for (
    let current = error as Wrapped | undefined;
    current;
    current = current.originalErrors?.[0] as Wrapped | undefined
  ) {
    if (LIST_NOT_READ.test(current.message ?? '')) return true;
  }
  return false;
}

/**
 * The folders of the realms of a tree that hold applications.
 * @param {string} realmsDir the folder `realms` of the tree
 * @returns {string[]} their names
 */
function realmFoldersWithApplications(realmsDir: string): string[] {
  // a link that cannot be followed is an error here: whether its realm holds the application cannot be known
  return folderNamesOf(realmsDir).filter((name) =>
    isThere(`${realmsDir}/${name}/applications`)
  );
}

/**
 * Push applications from the files that `pull apps` writes
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md):
 * one folder per application, `realms/<realm>/applications/<name>/`. The
 * push is the library's (`pushApplicationsConfig`): it reads and checks
 * everything of an application before it writes anything of it, matches the
 * application by the name of its record, writes what the application uses first
 * and the record last, and never writes members, owners, roles, the glossary or
 * request forms. A folder or a file that the tree spells otherwise than the push
 * reads it, and a link that leads out of the tree, are errors.
 *
 * Every folder is one operation of an {@link OperationRun}. A push needs no
 * marker: the folders are the input. A tree without a `realms` folder, a named
 * application without a folder, an id that the realm does not have, a name that
 * two applications of the tenant have when it is the one that was asked for, a
 * list of applications that cannot be read when one was asked for, and a name that
 * needs a realm, fail the command whatever `--allow-failures` says; a realm
 * without applications is not a failure.
 * @param {string} name optional name: push only that application (needs a single realm)
 * @param {string} realm optional realm: push only that realm. Default: every realm folder that has applications
 * @param {boolean} allowFailures true to report applications that could not be pushed but still succeed. Default: false
 * @param {string} id optional id of an application of the tenant, instead of a name (needs a single realm too)
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportApplications(
  name?: string,
  realm?: string,
  allowFailures: boolean = false,
  id?: string
): Promise<boolean> {
  try {
    const treeDir = getWorkingDirectory();
    const realmsDir = `${treeDir}/realms`;
    const realmsSpelled = otherSpelling(treeDir, 'realms');
    if (realmsSpelled) {
      printMessage(
        `The path '${printable(realmsSpelled.spelled)}' is spelled otherwise than 'realms', which is what a push reads: rename it.`,
        'error'
      );
      return false;
    }
    // the type is named by the command: a tree that has no realms folder cannot hold what it names
    if (!isThere(realmsDir)) {
      printMessage(
        `There is no 'realms' folder in '${treeDir}', so there are no applications to push.`,
        'error'
      );
      return false;
    }
    let pushed = realm && realm !== DEFAULT_REALM_KEY ? realm : undefined;
    const asked = id !== undefined || !!name;
    if (asked && !pushed) {
      const folders = realmFoldersWithApplications(realmsDir);
      if (folders.length !== 1) {
        printMessage(
          'Error: for a named application, specify a single realm',
          'error'
        );
        return false;
      }
      pushed = folders[0] === 'root' ? '/' : folders[0];
    }
    const notFound = () =>
      printMessage(
        `Application with id '${printable(id)}' not found in realm '${pushed}'.`,
        'error'
      );
    if (id === '') {
      notFound();
      return false;
    }
    const noFolder = () =>
      printMessage(
        id !== undefined
          ? `Application with id '${printable(id)}' has no folder in realm ${pushed}.`
          : `Application '${printable(name)}' has no folder in realm ${pushed}.`,
        'error'
      );

    const outcomes: PushOutcome[] = await frodo.app.pushApplicationsConfig(
      namingLinkedFolders(
        refusingReferencesThatLeave(
          refusingOtherSpellings(fsFileSetReader(treeDir))
        ),
        LINKED_FOLDERS
      ),
      pushed,
      id !== undefined ? { id } : name ? { name } : undefined,
      'folder-name'
    );

    // the library says which object failed around the error that says why
    const reasons = outcomes.map(
      (outcome) => outcome.error && causeOf(outcome.error)
    );
    // what cannot answer for the one application that was asked for fails the command whatever --allow-failures says: no
    // folder or no application of that name or id, two applications of the name, a realm that cannot be read, and the root
    // realm of a Cloud tenant
    const unanswered = outcomes.map((outcome, index) => {
      const reason = reasons[index];
      if (reason === NO_SUCH_ID || reason === NO_FOLDER) return true;
      if (!asked) return false;
      if (outcome.skipped !== undefined) return outcome.id === 'root';
      // a realm that cannot be read is named by the folder of its applications, which an application named `applications`
      // is not
      return (
        reason === SHARED_NAME ||
        isListNotRead(outcome.error) ||
        (!!outcome.error &&
          outcome.id.startsWith('realms/') &&
          outcome.id ===
            `realms/${realmFolderOf(pushed as string)}/applications`)
      );
    });
    // when no folder holds the application that was asked for and other folders cannot be used, only they are answered
    const onlyOtherFolders =
      asked &&
      !unanswered.includes(true) &&
      outcomes.length > 0 &&
      outcomes.every((outcome) => outcome.id.startsWith('realms/'));
    const askedFailed = unanswered.includes(true) || onlyOtherFolders;

    // a command that fails in any case does not say that the option keeps its exit code at 0
    const run = new OperationRun({
      unit: 'application',
      allowFailures: allowFailures && !asked && !askedFailed,
    });
    for (const [index, outcome] of outcomes.entries()) {
      const reason = reasons[index];
      if (reason === NO_SUCH_ID) notFound();
      else if (reason === NO_FOLDER) noFolder();
      else if (outcome.skipped !== undefined) {
        if (outcome.id !== 'root') {
          printMessage(
            `application ${shownIdInSingleQuotes(outcome.id)}: ${outcome.skipped}`,
            'warn'
          );
        } else if (!asked) {
          printMessage(
            'Applications of the root realm are skipped: the root realm of a Cloud tenant has no applications.',
            'warn'
          );
        } else {
          printMessage(
            `${id !== undefined ? `Application with id '${printable(id)}'` : `Application '${printable(name)}'`} was not pushed: the root realm of a Cloud tenant has no applications.`,
            'error'
          );
        }
      } else if (outcome.error) {
        printError(
          outcome.error,
          `Error pushing application ${shownIdInSingleQuotes(outcome.id)}`
        );
        // the error of an asked application that cannot be told is the answer of the command, not one item of a run
        if (!unanswered[index]) {
          run.recordFailure(printable(outcome.id), printable(reason));
        }
      } else {
        printPushNotices('application', outcome);
        run.recordSuccess();
      }
    }
    if (onlyOtherFolders) noFolder();
    if (!asked && outcomes.length === 0) {
      printMessage('No applications found to push.', 'info');
    }
    return run.finish() && !askedFailed;
  } catch (error) {
    printError(error, 'Error pushing applications');
    return false;
  }
}
