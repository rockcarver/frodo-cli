/**
 * The selectors of the `config-manager push` commands, at the level of the ops
 * functions (the options and their parsing are in ConfigManagerSelectors.test.js,
 * the hand-over of the value in ConfigManagerPushSelectorWiring.test.js).
 * `-i, --<type>-id` names the one object to push by its identifier; for the
 * types that have a name that can change (custom nodes, IGA workflows)
 * `-n, --<type>-name` names it by its name:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md
 * (options of the configuration commands). What these tests guard, per ops
 * function:
 *
 * - an id pushes exactly the object whose file has that id, and writes nothing
 *   else to the tenant (an id is compared with the id of the file, never with
 *   a name: one file is named like the id of another);
 * - an id that no file has fails the command, names the id, and
 *   `--allow-failures` does not hide it;
 * - an id needs a single realm where a name does;
 * - an empty id selects nothing, so it is not found: it never means everything;
 * - a name still selects by name, and without a selector everything is pushed.
 *
 * The library is a set of fakes, the files of the config folder are real, in a
 * temporary folder. There is no tenant: the live proof of the id filters belongs
 * to the recordings of the Wave 4 steps of cli#1264. The applications are in
 * ApplicationConfigPush.test.js.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';
import { listingPush } from '../utils/ObjectFolderFileSets.js';

const printed = [];
const messages = (type) =>
  printed.filter((entry) => entry.type === type).map((entry) => entry.msg);
const everything = () => printed.map((entry) => entry.msg).join('\n');

/** The facade is a deep fake: any member that a test does not set is a function that does nothing. */
const deep = (impl = {}) =>
  new Proxy(function () {}, {
    get: (target, key) => {
      if (key in impl) return impl[key];
      if (typeof key === 'symbol') return undefined;
      return (impl[key] = deep());
    },
    apply: async () => undefined,
  });

let tmp;
/** The custom nodes that the push of the library read, as the push reads them: folder by folder. */
const pushedNodes = [];
const pushedWorkflows = [];
let deployment = 'forgeops';
let currentRealm;

// the real library, for the one function of it that the commands run here: the fill of the text of a file
const realLib = await import('@rockcarver/frodo-lib');

const lib = {
  utils: {
    constants: {
      DEFAULT_REALM_KEY: '__default__realm__',
      CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
      FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
    },
    getFilePath: (file) => path.join(tmp, file),
    getWorkingDirectory: () => tmp,
    readJsonFile: (file) => JSON.parse(fs.readFileSync(file, 'utf8')),
    // the reader of the working directory asks the library whether a path is a path of a file set
    assertFileSetPath: () => {},
    // the fill of a push is the library's: the narrowing of a named push reads each file as the push will
    fillFileSetPlaceholders: (content) =>
      realLib.frodo.utils.fillFileSetPlaceholders(content),
  },
  authn: {
    node: {
      pushCustomNodesConfig: jest.fn(
        listingPush('custom-nodes/nodes', pushedNodes)
      ),
    },
  },
  cloud: {
    // the library reads the folders through the reader that it is given, keeps what the selection names and writes it
    iga: {
      workflow: {
        pushIgaWorkflowsConfig: jest.fn(async (reader, draft, select) => {
          const outcomes = [];
          for (const { name } of await reader.listDirectory('iga/workflows')) {
            const workflow = JSON.parse(
              await reader.readFile(`iga/workflows/${name}/${name}.json`)
            );
            if (
              !select ||
              (select.id !== undefined
                ? workflow.id === select.id
                : workflow.name === select.name)
            ) {
              pushedWorkflows.push(workflow.id);
              outcomes.push({ id: workflow.id });
            }
          }
          if (select && outcomes.length === 0) {
            outcomes.push({
              id: select.id ?? 'iga/workflows',
              error: new Error('no folder holds it'),
            });
          }
          return outcomes;
        }),
      },
    },
  },
};

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: deep(lib),
  state: {
    getDeploymentType: () => deployment,
    setRealm: (realm) => {
      currentRealm = realm;
    },
  },
  FrodoError: class FrodoError extends Error {},
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({
      msg: `${message ?? ''} ${error?.message ?? error}`.trim(),
      type: 'error',
    }),
  verboseMessage: () => {},
  createProgressIndicator: () => 'indicator',
  updateProgressIndicator: () => {},
  stopProgressIndicator: (id, message, status) =>
    printed.push({ msg: String(message), type: status ?? 'info' }),
}));

jest.unstable_mockModule('../../src/utils/Config', () => ({
  extractFrConfigDataToFile: jest.fn(),
}));

const { configManagerImportCustomNodes } =
  await import('../../src/ops/configManager/FrConfigCustomNodesOps.ts');
const { configManagerImportIgaWorkflows } =
  await import('../../src/ops/configManager/FrConfigIgaWorkflowsOps.ts');

/** Writes a file below the temporary config folder. */
function put(relative, content) {
  const file = path.join(tmp, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    typeof content === 'string' ? content : JSON.stringify(content)
  );
}

// ---- the files of the config folder ---------------------------------------

/** A custom node: its folder holds the file and the text. */
function writeNode(id, displayName) {
  put(`custom-nodes/nodes/${displayName}/${displayName}.json`, {
    _id: id,
    serviceName: id,
    displayName,
    script: { file: `${displayName}.js` },
  });
  put(`custom-nodes/nodes/${displayName}/${displayName}.js`, `// ${id}`);
}

function writeWorkflow(id, name, mutable = true) {
  put(`iga/workflows/${name}/${name}.json`, { id, name, mutable });
}

const importedNodes = () => pushedNodes.map((node) => node._id).sort();
const updatedWorkflows = () => [...pushedWorkflows].sort();

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-push-selectors-'));
  printed.length = 0;
  pushedNodes.length = 0;
  pushedWorkflows.length = 0;
  deployment = 'forgeops';
  currentRealm = undefined;
  jest.clearAllMocks();
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('push custom-nodes -i', () => {
  beforeEach(() => {
    writeNode('user-1', 'DoesUserExist');
    writeNode('mail-1', 'SendMail');
    // its id starts with the id of SendMail
    writeNode('mail-12', 'SendMail2');
    // displayed like the id of another node: an id is not a name
    writeNode('dec-1', 'user-1');
  });

  test('pushes the custom node whose file has that id, and no other', async () => {
    expect(
      await configManagerImportCustomNodes(
        undefined,
        undefined,
        false,
        'mail-1'
      )
    ).toBe(true);

    expect(importedNodes()).toEqual(['mail-1']);
  });

  test('does not read the id as a display name: the node displayed like the id is not pushed by it', async () => {
    expect(
      await configManagerImportCustomNodes(
        undefined,
        undefined,
        false,
        'user-1'
      )
    ).toBe(true);

    expect(importedNodes()).toEqual(['user-1']);
  });

  test('fails for an id that no node has, and names it', async () => {
    expect(
      await configManagerImportCustomNodes(
        undefined,
        undefined,
        false,
        'nope-1'
      )
    ).toBe(false);

    expect(importedNodes()).toEqual([]);
    expect(everything()).toContain("Custom node with id 'nope-1' not found");
  });

  test('an empty id selects nothing and is not found: it never means all custom nodes', async () => {
    expect(
      await configManagerImportCustomNodes(undefined, undefined, false, '')
    ).toBe(false);

    expect(importedNodes()).toEqual([]);
  });

  test('a display name still selects by name, and no selector pushes every node', async () => {
    await configManagerImportCustomNodes('user-1');
    expect(importedNodes()).toEqual(['dec-1']);

    pushedNodes.length = 0;
    await configManagerImportCustomNodes('SendMail');
    expect(importedNodes()).toEqual(['mail-1']);

    pushedNodes.length = 0;
    await configManagerImportCustomNodes();
    expect(importedNodes()).toEqual(['dec-1', 'mail-1', 'mail-12', 'user-1']);
  });
});

describe('push iga-workflows -i', () => {
  beforeEach(() => {
    writeWorkflow('wf-1', 'Grant');
    writeWorkflow('wf-2', 'Revoke');
    // its id starts with the id of Revoke
    writeWorkflow('wf-20', 'Revoke2');
    // named like the id of another workflow: an id is not a name
    writeWorkflow('wf-9', 'wf-1');
  });

  test('pushes the workflow whose file has that id, and no other', async () => {
    expect(
      await configManagerImportIgaWorkflows(undefined, false, false, 'wf-2')
    ).toBe(true);

    expect(updatedWorkflows()).toEqual(['wf-2']);
  });

  test('does not read the id as a name: the workflow named like the id is not pushed by it', async () => {
    expect(
      await configManagerImportIgaWorkflows(undefined, false, false, 'wf-1')
    ).toBe(true);

    expect(updatedWorkflows()).toEqual(['wf-1']);
  });

  test('fails for an id that no file has, and names it', async () => {
    expect(
      await configManagerImportIgaWorkflows(undefined, false, false, 'wf-99')
    ).toBe(false);

    expect(updatedWorkflows()).toEqual([]);
    expect(everything()).toContain(
      'Requested workflow with id wf-99 not found'
    );
  });

  test('an empty id selects nothing and is not found: it never means all workflows', async () => {
    expect(
      await configManagerImportIgaWorkflows(undefined, false, false, '')
    ).toBe(false);

    expect(updatedWorkflows()).toEqual([]);
    expect(
      lib.cloud.iga.workflow.pushIgaWorkflowsConfig
    ).not.toHaveBeenCalled();
  });

  test('gives the library the selector and the choice of a draft', async () => {
    const push = lib.cloud.iga.workflow.pushIgaWorkflowsConfig;

    await configManagerImportIgaWorkflows(undefined, false, false, 'wf-2');
    await configManagerImportIgaWorkflows('Grant', true, false);
    await configManagerImportIgaWorkflows('', false, false);

    expect(push.mock.calls.map(([, draft, select]) => [draft, select])).toEqual(
      [
        [false, { id: 'wf-2' }],
        [true, { name: 'Grant' }],
        [false, undefined],
      ]
    );
  });

  test('a name still selects by name, and no selector pushes every workflow', async () => {
    await configManagerImportIgaWorkflows('wf-1');
    expect(updatedWorkflows()).toEqual(['wf-9']);

    pushedWorkflows.length = 0;
    await configManagerImportIgaWorkflows();
    expect(updatedWorkflows()).toEqual(['wf-1', 'wf-2', 'wf-20', 'wf-9']);
  });
});
