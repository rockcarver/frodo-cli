/**
 * The selectors of the `config-manager pull` commands, at the level of the ops
 * functions (the options and their parsing are in ConfigManagerSelectors.test.js).
 * `-i, --<type>-id` names the one object to pull by its identifier; for the
 * types that have a name that can change (custom nodes, IGA
 * workflows, applications) `-n, --<type>-name` names it by
 * its name:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md
 * (options of the configuration commands). What these tests guard, per ops
 * function:
 *
 * - an id pulls exactly the object that has it and writes nothing else;
 * - the id is looked for in the list that a pull of everything reads: no other
 *   request is made (the name path of a type that reads one object by name is
 *   not called);
 * - an id that no object has fails the command and names the id;
 * - an empty id is refused before anything is read, it never means everything;
 * - without a selector everything is pulled, as before.
 *
 * The library is a set of fakes, the console is captured, nothing touches the
 * file system. There is no tenant: the live proof of the id filters belongs to
 * the recordings of the Wave 4 steps of cli#1264.
 */
import { jest } from '@jest/globals';
import {
  isNamedBy,
  pulledObjectFolders,
  recordingFileSetWriter,
} from '../utils/ObjectFolderFileSets.js';

const printed = [];
const written = [];
const messages = (type) =>
  printed.filter((entry) => entry.type === type).map((entry) => entry.msg);
const everything = () => printed.map((entry) => entry.msg).join('\n');
const writtenFiles = () => written.map((entry) => entry.file).sort();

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

let currentRealm;
let deployment = 'forgeops';
const realmsVisited = [];
let world;

const lib = {
  utils: {
    constants: {
      DEFAULT_REALM_KEY: '__default__realm__',
      CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
      FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
    },
    getFilePath: (file) => file,
    saveJsonToFile: (data, file) => written.push({ file, data }),
    saveTextToFile: (text, file) => written.push({ file, text }),
    decodeBase64: (text) => text,
    readJsonFile: () => ({}),
    getWorkingDirectory: () => '.',
    isBase64Encoded: () => false,
    findFilesByName: () => [],
  },
  realm: {
    readRealms: async () => world.realms.map((name) => ({ name })),
  },
  authn: {
    node: {
      // the pull of the library: one request, every custom node or the one that is selected, one folder for each
      pullCustomNodesConfig: jest.fn(async (select) => {
        const chosen = world.customNodes.filter(
          (node) => !select || isNamedBy(select, node)
        );
        return pulledObjectFolders(
          'custom-nodes/nodes',
          chosen.map((node) => ({
            name: node.displayName,
            json: { ...node, script: { file: `${node.displayName}.js` } },
            files: { [`${node.displayName}.js`]: node.script },
          })),
          select && chosen.length === 0
            ? [
                {
                  kind: 'unreadable',
                  ...select,
                  message: 'the list holds no custom node with this id',
                },
              ]
            : []
        );
      }),
      // no pull of the custom nodes reads one node by name any more
      readCustomNode: jest.fn(async (id, name) =>
        world.customNodes.find((n) => n.displayName === name)
      ),
    },
  },
  cloud: {
    iga: {
      // the library lists, chooses and splits: a file for each workflow that the selection and the read only rule keep
      workflow: {
        pullIgaWorkflowsConfig: jest.fn(async (includeReadOnly, select) => {
          const chosen = world.workflows.filter(
            (workflow) =>
              (includeReadOnly || workflow.mutable) &&
              (!select ||
                (select.id !== undefined
                  ? workflow.id === select.id
                  : workflow.name === select.name))
          );
          return {
            fileSet: {
              files: chosen.map(({ name }) => ({
                path: `iga/workflows/${name}/${name}.json`,
                content: '{}\n',
              })),
              ownedFolders: [],
            },
            findings:
              select && chosen.length === 0
                ? [
                    {
                      kind: 'unreadable',
                      ...select,
                      message: 'no workflow has it',
                    },
                  ]
                : [],
          };
        }),
      },
    },
    secret: {
      readSecrets: jest.fn(async () => world.secrets.map((s) => ({ ...s }))),
      // the pull of the library: one file for each secret, or the one that `{ id }` selects; a selection that no secret has is
      // a finding, and so is an empty one
      pullSecretsConfig: jest.fn(async (select) => {
        if (select && !select.id) {
          return {
            fileSet: { files: [], ownedFolders: [] },
            findings: [{ kind: 'refused', message: 'the selection is empty' }],
          };
        }
        const found = world.secrets.filter(
          (s) => select === undefined || s._id === select.id
        );
        return {
          fileSet: {
            files: found.map((s) => ({
              path: `esvs/secrets/${s._id}.json`,
              content: JSON.stringify({ _id: s._id }),
            })),
            ownedFolders: select ? [] : ['esvs/secrets'],
          },
          findings:
            select && found.length === 0
              ? [
                  {
                    kind: 'unreadable',
                    id: select.id,
                    message: 'the list holds no secret with this id',
                  },
                ]
              : [],
        };
      }),
    },
    variable: {
      readVariables: jest.fn(async () =>
        world.variables.map((v) => ({ ...v }))
      ),
      // the pull of the library: one file for each variable, or the one that `{ id }` selects; a selection that no variable has
      // is a finding, and so is an empty one
      pullVariablesConfig: jest.fn(async (select) => {
        if (select && !select.id) {
          return {
            fileSet: { files: [], ownedFolders: [] },
            findings: [{ kind: 'refused', message: 'the selection is empty' }],
          };
        }
        const found = world.variables.filter(
          (v) => select === undefined || v._id === select.id
        );
        return {
          fileSet: {
            files: found.map((v) => ({
              path: `esvs/variables/${v._id}.json`,
              content: JSON.stringify({ _id: v._id }),
            })),
            ownedFolders: select ? [] : ['esvs/variables'],
          },
          findings:
            select && found.length === 0
              ? [
                  {
                    kind: 'unreadable',
                    id: select.id,
                    message: 'the list holds no variable with this id',
                  },
                ]
              : [],
        };
      }),
    },
  },
};

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: deep(lib),
  state: {
    getDeploymentType: () => deployment,
    setRealm: (realm) => {
      currentRealm = realm;
      realmsVisited.push(realm);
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
jest.unstable_mockModule('../../src/utils/configtree/FsFileSetWriter', () => ({
  fsFileSetWriter: () => recordingFileSetWriter(written),
}));
jest.unstable_mockModule('../../src/utils/Config', () => ({
  extractFrConfigDataToFile: (data, file, directory) => {
    written.push({ file: `${directory}/${file}`, text: data });
    return { file };
  },
}));

const { configManagerExportCustomNodes } =
  await import('../../src/ops/configManager/FrConfigCustomNodesOps.ts');
const { configManagerExportIgaWorkflows } =
  await import('../../src/ops/configManager/FrConfigIgaWorkflowsOps.ts');
const { configManagerExportSecrets } =
  await import('../../src/ops/configManager/FrConfigSecretOps.ts');
const { configManagerExportVariables } =
  await import('../../src/ops/configManager/FrConfigVariableOps.ts');

beforeEach(() => {
  printed.length = 0;
  written.length = 0;
  realmsVisited.length = 0;
  deployment = 'forgeops';
  jest.clearAllMocks();
  world = {
    realms: ['alpha', 'bravo'],
    customNodes: [
      {
        _id: 'user-1',
        serviceName: 'user',
        displayName: 'DoesUserExist',
        script: 'a',
      },
      {
        _id: 'mail-1',
        serviceName: 'mail',
        displayName: 'SendMail',
        script: 'b',
      },
      {
        _id: 'mail-12',
        serviceName: 'mail2',
        displayName: 'SendMail2',
        script: 'c',
      },
    ],
    workflows: [
      { id: 'wf-1', name: 'Grant', mutable: true, steps: [] },
      { id: 'wf-2', name: 'Revoke', mutable: true, steps: [] },
      { id: 'wf-20', name: 'Revoke2', mutable: true, steps: [] },
      { id: 'wf-3', name: 'Builtin', mutable: false, steps: [] },
    ],
    secrets: [
      {
        _id: 'esv-a',
        description: 'a',
        encoding: 'generic',
        useInPlaceholders: true,
        lastChangeDate: '2026-01-01',
      },
      {
        _id: 'esv-ab',
        description: 'ab',
        encoding: 'generic',
        useInPlaceholders: false,
        lastChangeDate: '2026-01-02',
      },
      {
        _id: 'esv-b',
        description: 'b',
        encoding: 'generic',
        useInPlaceholders: false,
        lastChangeDate: '2026-01-02',
      },
      {
        _id: 'esv-bb',
        description: 'bb',
        encoding: 'generic',
        useInPlaceholders: false,
        lastChangeDate: '2026-01-02',
      },
    ],
    variables: [
      {
        _id: 'esv-x',
        description: 'x',
        expressionType: 'string',
        value: 'vx',
        lastChangeDate: '2026-01-01',
      },
      {
        _id: 'esv-xy',
        description: 'xy',
        expressionType: 'int',
        value: 'vxy',
        lastChangeDate: '2026-01-02',
      },
      {
        _id: 'esv-y',
        description: 'y',
        expressionType: 'int',
        value: 'vy',
        lastChangeDate: '2026-01-02',
      },
      {
        _id: 'esv-yy',
        description: 'yy',
        expressionType: 'int',
        value: 'vyy',
        lastChangeDate: '2026-01-02',
      },
    ],
  };
});

describe('pull custom-nodes -i', () => {
  test('pulls the custom node with that id, from the list of all custom nodes', async () => {
    expect(
      await configManagerExportCustomNodes(undefined, false, 'mail-1')
    ).toBe(true);

    expect(writtenFiles()).toEqual([
      'custom-nodes/nodes/SendMail/SendMail.js',
      'custom-nodes/nodes/SendMail/SendMail.json',
    ]);
    expect(lib.authn.node.pullCustomNodesConfig).toHaveBeenCalledTimes(1);
    expect(lib.authn.node.readCustomNode).not.toHaveBeenCalled();
  });

  test('fails for an id that no custom node has, and names it', async () => {
    expect(
      await configManagerExportCustomNodes(undefined, false, 'nope-1')
    ).toBe(false);

    expect(written).toEqual([]);
    expect(everything()).toContain("Custom node with id 'nope-1' not found");
  });

  test('an empty id selects nothing and is not found: it never means all custom nodes', async () => {
    expect(await configManagerExportCustomNodes(undefined, false, '')).toBe(
      false
    );

    expect(written).toEqual([]);
  });

  test('a name pulls the node of that display name out of the one pull of all, and no selector pulls all', async () => {
    await configManagerExportCustomNodes('SendMail', false);
    expect(writtenFiles()).toEqual([
      'custom-nodes/nodes/SendMail/SendMail.js',
      'custom-nodes/nodes/SendMail/SendMail.json',
    ]);
    expect(lib.authn.node.pullCustomNodesConfig).toHaveBeenCalledTimes(1);
    expect(lib.authn.node.readCustomNode).not.toHaveBeenCalled();

    written.length = 0;
    await configManagerExportCustomNodes(undefined, false);
    expect(written.filter((w) => w.file.endsWith('.json'))).toHaveLength(3);
  });
});

describe('pull iga-workflows -i', () => {
  test('pulls the workflow with that id, and no other', async () => {
    expect(
      await configManagerExportIgaWorkflows(undefined, false, false, 'wf-2')
    ).toBe(true);

    expect(writtenFiles()).toEqual(['iga/workflows/Revoke/Revoke.json']);
  });

  test('does not read the id as a name: the name of another workflow is not found by id', async () => {
    expect(
      await configManagerExportIgaWorkflows(undefined, false, false, 'Grant')
    ).toBe(false);

    expect(everything()).toContain('Workflow with id Grant not found');
  });

  test('fails for an id that no workflow has, and names it', async () => {
    expect(
      await configManagerExportIgaWorkflows(undefined, false, false, 'wf-9')
    ).toBe(false);

    expect(written).toEqual([]);
    expect(everything()).toContain('Workflow with id wf-9 not found');
  });

  test('an immutable workflow is found by id only with --include-immutable, as by name', async () => {
    expect(
      await configManagerExportIgaWorkflows(undefined, false, false, 'wf-3')
    ).toBe(false);
    expect(
      await configManagerExportIgaWorkflows(undefined, true, false, 'wf-3')
    ).toBe(true);

    expect(writtenFiles()).toEqual(['iga/workflows/Builtin/Builtin.json']);
  });

  test('an empty id selects nothing and is not found: it never means all workflows', async () => {
    expect(
      await configManagerExportIgaWorkflows(undefined, false, false, '')
    ).toBe(false);

    expect(written).toEqual([]);
    expect(
      lib.cloud.iga.workflow.pullIgaWorkflowsConfig
    ).not.toHaveBeenCalled();
  });

  test('gives the library the selector and the choice of the read only workflows', async () => {
    const pull = lib.cloud.iga.workflow.pullIgaWorkflowsConfig;
    pull.mockClear();

    await configManagerExportIgaWorkflows(undefined, false, false, 'wf-2');
    await configManagerExportIgaWorkflows('Grant', true, false);
    await configManagerExportIgaWorkflows('', false, false);

    expect(pull.mock.calls).toEqual([
      [false, { id: 'wf-2' }],
      [true, { name: 'Grant' }],
      [false, undefined],
    ]);
  });

  test('a name still selects by name, and no selector pulls every mutable workflow', async () => {
    await configManagerExportIgaWorkflows('Grant', false, false);
    expect(writtenFiles()).toEqual(['iga/workflows/Grant/Grant.json']);

    written.length = 0;
    await configManagerExportIgaWorkflows(undefined, false, false);
    expect(written).toHaveLength(3);
  });
});

describe('pull secrets -i', () => {
  test('pulls the secret with that id, and no other', async () => {
    expect(await configManagerExportSecrets(true, false, false, 'esv-b')).toBe(
      true
    );

    expect(writtenFiles()).toEqual(['esvs/secrets/esv-b.json']);
    expect(lib.cloud.secret.pullSecretsConfig).toHaveBeenCalledWith(
      { id: 'esv-b' },
      true
    );
    expect(lib.cloud.secret.readSecrets).not.toHaveBeenCalled();
  });

  test('reports only that secret with -r', async () => {
    expect(await configManagerExportSecrets(false, true, false, 'esv-a')).toBe(
      true
    );

    const rows = messages('data');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain('esv-a');
    expect(everything()).not.toContain('esv-b');
  });

  test('fails for an id that no secret has, and names it', async () => {
    expect(
      await configManagerExportSecrets(true, false, false, 'esv-nope')
    ).toBe(false);

    expect(written).toEqual([]);
    expect(everything()).toContain("Secret 'esv-nope' not found");
  });

  test('an empty id selects nothing and is not found: it never means all secrets', async () => {
    expect(await configManagerExportSecrets(true, false, false, '')).toBe(
      false
    );

    expect(written).toEqual([]);
  });

  test('without an id every secret is pulled, as before', async () => {
    expect(await configManagerExportSecrets(true, false, false)).toBe(true);

    expect(writtenFiles()).toEqual([
      'esvs/secrets/esv-a.json',
      'esvs/secrets/esv-ab.json',
      'esvs/secrets/esv-b.json',
      'esvs/secrets/esv-bb.json',
    ]);
  });
});

describe('pull variables -i', () => {
  test('pulls the variable with that id, and no other', async () => {
    expect(
      await configManagerExportVariables(false, false, false, 'esv-y')
    ).toBe(true);

    expect(writtenFiles()).toEqual(['esvs/variables/esv-y.json']);
    expect(lib.cloud.variable.pullVariablesConfig).toHaveBeenCalledWith({
      id: 'esv-y',
    });
    expect(lib.cloud.variable.readVariables).not.toHaveBeenCalled();
  });

  test('reports and dumps only that variable', async () => {
    expect(
      await configManagerExportVariables(true, false, false, 'esv-x')
    ).toBe(true);
    const report = messages('data');
    expect(report).toHaveLength(2);
    expect(report[1]).toContain('esv-x');
    expect(everything()).not.toContain('esv-y');

    printed.length = 0;
    expect(
      await configManagerExportVariables(false, true, false, 'esv-x')
    ).toBe(true);
    const dump = messages('data');
    expect(dump).toEqual(["ESV_X='vx'"]);
  });

  test('fails for an id that no variable has, and names it', async () => {
    expect(
      await configManagerExportVariables(false, false, false, 'esv-nope')
    ).toBe(false);

    expect(written).toEqual([]);
    expect(everything()).toContain("Variable 'esv-nope' not found");
  });

  test('an empty id selects nothing and is not found: it never means all variables', async () => {
    expect(await configManagerExportVariables(false, false, false, '')).toBe(
      false
    );

    expect(written).toEqual([]);
  });
});

/**
 * `-i` selects by identifier alone. In each world below the NAME of one object
 * is the ID of another, so a filter that also matched by name would pull two
 * objects for one id (and a test that offers no such pair cannot notice it).
 */
describe('an id is not a name: the name of one object equals the id of another', () => {
  test('pull custom-nodes -i pulls the node that has the id, not the one that is named so', async () => {
    world.customNodes.push({
      _id: 'dec-1',
      serviceName: 'decoy',
      displayName: 'mail-1',
      script: 'd',
    });

    expect(
      await configManagerExportCustomNodes(undefined, false, 'mail-1')
    ).toBe(true);

    expect(writtenFiles()).toEqual([
      'custom-nodes/nodes/SendMail/SendMail.js',
      'custom-nodes/nodes/SendMail/SendMail.json',
    ]);
  });
});
