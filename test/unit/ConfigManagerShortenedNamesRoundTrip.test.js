import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import {
  fakePullProviders,
  fakePushProviders,
} from '../utils/FakeSamlFileSets.js';

/**
 * A pull names the file of an object after its id, and a name that does not fit in a file name is written as its shortened
 * name (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0027-a-name-that-does-not-fit-in-a-file-name-is-shortened-and-ends-with-a-checksum.md).
 * The name of a file is therefore no longer the id of its object, and a push must never read an id, a key or a property from
 * the name of a file: it reads them from what the file holds.
 *
 * Every test here is the same proof for one family of objects. The tenant has an object with a long id (or two), the REAL pull
 * writes the files, the REAL push reads them and sends what it sends to the library, which is a fake that records it. Then
 * every file and folder that a pull wrote under the name of an object is renamed to a neutral name (a folder and the file that
 * has its name together; a file that another file refers to keeps its name, because the reference is what names it), and the
 * push is run again: what it sends must be the same, to the last id and key. A push that read an id from a name would send the
 * neutral name.
 *
 * The library is a set of fakes, the file functions are real, and the files are in a temporary folder. The types that the
 * library turns into file sets are not in the rows of this file (their names are the library's, and the table of
 * ConfigManagerJourneysFakeTenant.test.js runs the journeys: `pull: a journey whose id is long`, `push: the file of a journey holds a long id`, `push: the file of a journey holds another id than the folder, its folder is named` and `pull: a journey whose id is a lone surrogate`; the table of
 * ConfigManagerObjectFoldersFakeTenant.test.js runs the real library for the custom nodes, the endpoints and the schedules: a
 * name that is too long, a folder that is renamed, two folders that hold one id; the table of ConfigManagerConnectorSideFakeTenant.test.js
 * does the same for the connector definitions and the connector mappings, and the table of ConfigManagerStaticTypesFakeTenant.test.js for the
 * authentication settings, the password policy, the organization privileges and the secret mappings: a realm with a very long name;
 * the table of ConfigManagerManagedObjectsFakeTenant.test.js does the same for the managed objects and their schema files, and
 * the table of ConfigManagerCorsFakeTenant.test.js has the one CORS file).
 */

const realLib = await import('@rockcarver/frodo-lib');

/** Every fake that was made, so that a test can forget what all of them were told. */
const stubs = [];
function deepStub() {
  const children = new Map();
  const stub = new Proxy(jest.fn(), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (!children.has(prop)) children.set(prop, deepStub());
      return children.get(prop);
    },
  });
  stubs.push(stub);
  return stub;
}
const namespaces = new Map();
const facade = new Proxy(realLib.frodo, {
  get(target, prop) {
    if (prop === 'utils') return realLib.frodo.utils;
    if (typeof prop === 'symbol') return target[prop];
    if (!namespaces.has(prop)) namespaces.set(prop, deepStub());
    return namespaces.get(prop);
  },
});
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  ...realLib,
  frodo: facade,
}));
const printed = [];
const consoleNames = [
  ...fs
    .readFileSync(
      new URL('../../src/utils/terminal/Console.ts', import.meta.url),
      'utf8'
    )
    .matchAll(/^export (?:async )?(?:function|const) (\w+)/gm),
].map((match) => match[1]);
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...Object.fromEntries(consoleNames.map((name) => [name, () => {}])),
  printMessage: (msg) => printed.push(String(msg)),
  printError: (error, message) =>
    printed.push(`${message ?? ''} ${error?.message ?? error}`.trim()),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));

const ops = async (file) => import(`../../src/configManagerOps/${file}.ts`);
const authz = await ops('FrConfigAuthzPoliciesOps');
const telemetry = await ops('FrConfigTelemetryOps');
const serviceObjects = await ops('FrConfigServiceObjectsOps');
const oauth2Agents = await ops('FrConfigOauth2AgentOps');
const saml = await ops('FrConfigSamlOps');
const agentKind = await import('../../src/ops/ConfigManagerAgentKind.ts');
const { fileNameOf, nameInFolder } =
  await import('../../src/utils/ConfigTreePath.ts');
const igaWorkflows = await ops('FrConfigIgaWorkflowsOps');

let root;
let tree;
let directoryBefore;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-shortened-roundtrip-'));
  tree = path.join(root, 'tree');
  fs.mkdirSync(tree, { recursive: true });
  directoryBefore = realLib.state.getDirectory();
  realLib.state.setDirectory(tree);
  printed.length = 0;
  for (const stub of stubs) stub.mockReset();
});
afterEach(() => {
  realLib.state.setDirectory(directoryBefore);
  fs.rmSync(root, { recursive: true, force: true });
});

/** Every file below a folder, relative to it, sorted. */
function filesBelow(folder, base = folder) {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory()
        ? filesBelow(path.join(folder, entry.name), base)
        : [path.relative(base, path.join(folder, entry.name))]
    )
    .sort();
}

/** The names that a pull wrote for a folder of the tree, sorted. */
const listed = (relative) => fs.readdirSync(path.join(tree, relative)).sort();

/** Renames a file or a folder of the tree, both given relative to it. */
const rename = (from, to) =>
  fs.renameSync(path.join(tree, from), path.join(tree, to));

/**
 * The families whose push lists a folder and reads everything from the files: the pull writes a long id as a shortened name,
 * every name is changed, and the push sends the same as before, so no id was read from a name.
 */
describe('every file and folder of a pull can be renamed: the push sends the same', () => {
  // an id of 300 characters, which does not fit in a file name, and an ordinary one
  const LONG = `L${'x'.repeat(299)}`;

  /** What the library was asked to import as configuration entities, sorted. */
  const entities = () =>
    facade.idm.config.importConfigEntities.mock.calls
      .flatMap(([data]) => Object.entries(data.idm))
      .map(([id, entity]) => JSON.stringify([id, entity]))
      .sort();

  /** Every `.json` file directly in a folder gets a neutral name. */
  const renameFiles = (folder) => {
    let serial = 0;
    for (const file of listed(folder)) {
      if (file.endsWith('.json')) {
        rename(`${folder}/${file}`, `${folder}/neutral-${++serial}.json`);
      }
    }
  };

  /**
   * Every folder of a folder gets a neutral name, and the files in it that have the name of the folder (`<folder>.json`, and
   * the other endings that are given) the same one. A file that another file refers to keeps its name: the reference names it.
   */
  const renameFolders = (folder, endings = ['.json']) => {
    let serial = 0;
    for (const name of listed(folder)) {
      const neutral = `neutral-${++serial}`;
      rename(`${folder}/${name}`, `${folder}/${neutral}`);
      for (const ending of endings) {
        const file = `${folder}/${neutral}/${name}${ending}`;
        if (fs.existsSync(path.join(tree, file))) {
          rename(file, `${folder}/${neutral}/${neutral}${ending}`);
        }
      }
    }
  };

  /**
   * Whether what a push sent holds the complete id of the object: the id as the text of its JSON, or, for a family whose
   * long value only names a file, the object that its file holds.
   */
  const carries = (family, entries, id) =>
    family.expectedSent !== undefined
      ? entries.includes(family.expectedSent)
      : entries.some((entry) =>
          entry.includes(JSON.stringify(id).slice(1, -1))
        );

  const importEntities = async (_data, _id, _options, callback) => {
    for (const _item of Object.keys(_data.idm)) callback?.(undefined, {});
  };

  // the agent types push every file of their folder, and read the id from the file
  const AGENT_SPEC = {
    agentType: 'TestAgent',
    label: 'test agent',
    plural: 'test agents',
  };
  let agentId = LONG;
  const pushedAgents = [];

  const FAMILIES = [
    {
      family: 'iga workflows',
      arrange: (id = LONG) =>
        facade.cloud.iga.workflow.readWorkflows.mockResolvedValue([
          {
            id: 'w-1',
            name: id,
            mutable: true,
            steps: [{ displayName: id, name: 'step1', type: 'approvalTask' }],
          },
          { id: 'w-2', name: 'Plain', mutable: true, steps: [] },
        ]),
      pull: () => igaWorkflows.configManagerExportIgaWorkflows(),
      push: (name) => igaWorkflows.configManagerImportIgaWorkflows(name),
      sent: () =>
        facade.cloud.iga.workflow.updateWorkflow.mock.calls
          .map(([id, workflow]) =>
            JSON.stringify([
              id,
              workflow.name,
              (workflow.steps ?? []).map((step) => step.displayName),
            ])
          )
          .sort(),
      // the folder of a step and of a workflow have the name of the file in them
      rename: () => {
        for (const workflow of listed('iga/workflows')) {
          if (
            fs.existsSync(path.join(tree, `iga/workflows/${workflow}/steps`))
          ) {
            renameFolders(`iga/workflows/${workflow}/steps`);
          }
        }
        renameFolders('iga/workflows');
      },
    },
    {
      family: 'authz policy sets',
      arrange: (id = LONG) => {
        facade.authz.policySet.readPolicySets.mockResolvedValue([
          { name: 'set0' },
        ]);
        facade.authz.policySet.readPolicySet.mockResolvedValue({ name: id });
        facade.authz.policy.readPoliciesByPolicySet.mockResolvedValue([]);
      },
      pull: () =>
        authz.configManagerExportAuthzPolicySets(null, false, 'alpha'),
      push: () => authz.configManagerImportAuthzPolicies(),
      sent: () =>
        facade.authz.policySet.importPolicySets.mock.calls
          .flatMap(([data]) => Object.entries(data.policyset))
          .map(([key, set]) => JSON.stringify([key, set.name]))
          .sort(),
      rename: () => renameFolders('realms/alpha/authorization/policy-sets'),
    },
    {
      family: 'authz policies',
      arrange: (id = LONG) => {
        facade.authz.policySet.readPolicySets.mockResolvedValue([
          { name: 'ps' },
        ]);
        facade.authz.policySet.readPolicySet.mockResolvedValue({ name: 'ps' });
        facade.authz.policy.readPoliciesByPolicySet.mockResolvedValue([
          {
            _id: `id-${id}`,
            name: id,
            applicationName: 'ps',
            resourceTypeUuid: 'rt',
          },
        ]);
        facade.authz.resourceType.readResourceType.mockResolvedValue({
          uuid: 'rt',
          name: 'type',
        });
      },
      pull: () =>
        authz.configManagerExportAuthzPolicySets(null, false, 'alpha'),
      push: () => authz.configManagerImportAuthzPolicies(),
      sent: () =>
        facade.authz.policy.importPolicies.mock.calls
          .flatMap(([data]) => Object.entries(data.policy))
          .map(([key, policy]) => JSON.stringify([key, policy.name]))
          .sort(),
      rename: () =>
        renameFiles('realms/alpha/authorization/policy-sets/ps/policies'),
    },
    {
      family: 'authz resource types',
      arrange: (id = LONG) => {
        facade.authz.policySet.readPolicySets.mockResolvedValue([
          { name: 'ps' },
        ]);
        facade.authz.policySet.readPolicySet.mockResolvedValue({ name: 'ps' });
        facade.authz.policy.readPoliciesByPolicySet.mockResolvedValue([
          {
            _id: 'p0',
            name: 'policy0',
            applicationName: 'ps',
            resourceTypeUuid: 'rt0',
          },
        ]);
        facade.authz.resourceType.readResourceType.mockResolvedValue({
          uuid: 'rt0',
          name: id,
        });
      },
      pull: () =>
        authz.configManagerExportAuthzPolicySets(null, false, 'alpha'),
      push: () => authz.configManagerImportAuthzPolicies(),
      sent: () =>
        facade.authz.resourceType.importResourceTypes.mock.calls
          .flatMap(([data]) => Object.entries(data.resourcetype))
          .map(([key, type]) => JSON.stringify([key, type.name]))
          .sort(),
      rename: () => renameFiles('realms/alpha/authorization/resource-types'),
    },
    {
      family: 'telemetry',
      arrange: (id = LONG) =>
        facade.cloud.telemetry.exportTelemetry.mockResolvedValue({
          telemetry: { otlp: [{ id }] },
        }),
      pull: () => telemetry.configManagerExportTelemetry(),
      push: (name) => telemetry.configManagerImportTelemetry(undefined, name),
      sent: () =>
        facade.cloud.telemetry.importTelemetry.mock.calls
          .flatMap(([data]) => data.telemetry.otlp)
          .map((exporter) => JSON.stringify(exporter))
          .sort(),
      rename: () => renameFiles('telemetry/otlp'),
      // an exporter that is named on the command line is looked for by the name that its id has
      byNameAfterRename: false,
    },
    {
      family: 'oauth2 agents',
      arrange: (id = LONG) => {
        facade.agent.readAgentByTypeAndId.mockImplementation(
          async (type, agentId) => ({ _id: agentId, _type: { _id: type } })
        );
        fs.writeFileSync(
          path.join(root, 'agents.json'),
          // the OAuth2 clients are the files that this command writes and reads itself; every other agent type is the library's
          JSON.stringify({ alpha: { OAuth2Client: [{ id }] } })
        );
      },
      pull: () =>
        oauth2Agents.configManagerExportOAuth2Agents(
          path.join(root, 'agents.json')
        ),
      push: () => oauth2Agents.configManagerImportAgents(),
      sent: () =>
        facade.agent.importAgent.mock.calls
          .map(([agentId, data]) =>
            JSON.stringify([agentId, Object.keys(data.agent)])
          )
          .sort(),
      rename: () =>
        renameFiles('realms/alpha/realm-config/agents/OAuth2Client'),
    },
    {
      family: 'saml',
      arrange: (id = LONG) => {
        // the library names the files of a pull and reads the files of a push; the stand-ins name a file as the
        // library does, and hand what a push read to the import that the row records
        facade.saml2.entityProvider.pullSaml2ProvidersConfig.mockImplementation(
          fakePullProviders({
            list: async () => [],
            read: async (_realm, entityId) => ({
              location: 'remote',
              config: { entityId },
              metadata: '<md/>',
            }),
            name: (entityId) => nameInFolder(entityId),
          })
        );
        facade.saml2.entityProvider.pushSaml2ProvidersConfig.mockImplementation(
          fakePushProviders(({ location, entityId, file }) =>
            facade.saml2.entityProvider.importSaml2Providers({
              saml: { [location]: { [entityId]: file.config } },
            })
          )
        );
        fs.writeFileSync(
          path.join(root, 'saml.json'),
          JSON.stringify({
            alpha: { samlProviders: [{ entityId: id }], circlesOfTrust: [] },
          })
        );
      },
      pull: () => saml.configManagerExportSaml(path.join(root, 'saml.json')),
      push: (name) => saml.configManagerImportSaml('alpha', name),
      sent: () =>
        facade.saml2.entityProvider.importSaml2Providers.mock.calls
          .map(([data]) => JSON.stringify(Object.keys(data.saml.remote)))
          .sort(),
      // an id that is not text is refused by the library before any request for it (a row of
      // ConfigManagerSamlFakeTenant.test.js)
      onlyIds: ['252 bytes', '300 bytes'],
      rename: () => renameFiles('realms/alpha/realm-config/saml/remote'),
    },
    {
      family: 'service objects',
      arrange: (id = LONG) => {
        facade.idm.managed.queryManagedObjects.mockResolvedValue([
          { _id: 'one' },
        ]);
        fs.writeFileSync(
          path.join(root, 'service-objects.json'),
          JSON.stringify({
            alpha_user: [{ searchField: 'userName', searchValue: id }],
          })
        );
      },
      pull: () =>
        serviceObjects.configManagerExportServiceObjectsFromFile(
          path.join(root, 'service-objects.json')
        ),
      push: () => serviceObjects.configManagerImportServiceObjects(),
      sent: () =>
        facade.idm.managed.updateManagedObject.mock.calls.map(
          ([type, objectId]) => JSON.stringify([type, objectId])
        ),
      // the long value only names the file: the object that is sent is the one that the file holds (the id `one` of the fake
      // query), and not the name of the file
      expectedSent: JSON.stringify(['alpha_user', 'one']),
      rename: () => renameFiles('service-objects/alpha_user'),
    },
    {
      // the code that the commands for CIMD profiles, trusted JWT issuers and software publishers share. The library names the
      // files of a pull; the stand-in for it names them as the CLI names the file that `-i` looks for
      family:
        'agent types (CIMD profiles, trusted JWT issuers, software publishers)',
      arrange: (id = LONG) => {
        agentId = id;
        pushedAgents.length = 0;
      },
      pull: () =>
        agentKind.pullAgentKindFileSet(
          AGENT_SPEC,
          async () => ({
            fileSet: {
              files: [
                {
                  path: agentKind.agentKindFilePath(
                    'TestAgent',
                    'alpha',
                    fileNameOf(agentId)
                  ),
                  content: `${JSON.stringify({ _id: agentId, n: 1 })}\n`,
                },
              ],
              ownedFolders: [],
            },
            findings: [],
          }),
          { realm: 'alpha' }
        ),
      push: (name) =>
        agentKind.pushAgentKindFileSet(
          AGENT_SPEC,
          async (reader, realm) => {
            const dir = `realms/${realm}/realm-config/agents/TestAgent`;
            const outcomes = [];
            for (const entry of (await reader.listDirectory(dir)) ?? []) {
              const id = JSON.parse(
                await reader.readFile(`${dir}/${entry.name}`)
              )._id;
              pushedAgents.push(id);
              outcomes.push({ id: `${realm}/${id}` });
            }
            return outcomes;
          },
          { name, realm: 'alpha' }
        ),
      sent: () => pushedAgents.map((agent) => JSON.stringify(agent)),
      forget: () => {
        pushedAgents.length = 0;
      },
      // a file that is named on the command line is looked for by the name that its id has
      byNameAfterRename: false,
      rename: () => renameFiles('realms/alpha/realm-config/agents/TestAgent'),
    },
  ];

  beforeEach(() => {
    facade.idm.config.importConfigEntities.mockImplementation(importEntities);
    facade.role.importInternalRoles.mockResolvedValue(undefined);
    facade.idm.connector.importConnectors.mockResolvedValue(undefined);
    facade.script.updateScript.mockResolvedValue({});
    facade.cloud.iga.workflow.updateWorkflow.mockResolvedValue({});
    facade.secretStore.updateSecretStoreMapping.mockResolvedValue({});
    facade.authz.resourceType.importResourceTypes.mockResolvedValue([]);
    facade.authz.policySet.importPolicySets.mockResolvedValue([]);
    facade.authz.policy.importPolicies.mockResolvedValue([]);
    facade.cloud.telemetry.importTelemetry.mockResolvedValue(undefined);
    facade.agent.importAgent.mockResolvedValue({});
    // the agents of every other type are the library's push: this tree holds none
    facade.agent.pushAgentsConfig.mockResolvedValue([]);
    facade.saml2.entityProvider.importSaml2Providers.mockResolvedValue([]);
    facade.idm.managed.updateManagedObject.mockResolvedValue({});
    facade.idm.config.importSubConfigEntity.mockResolvedValue(undefined);
    facade.idm.managed.schema.updateManagedObjectSchemaProperty.mockResolvedValue(
      undefined
    );
  });

  test.each(
    FAMILIES.filter((f) => f.rename && f.byName !== false).map((f) => [
      f.family,
      f,
    ])
  )(
    '%s: a long id is written under a shortened name, and the push of a tree with every name changed sends the same, by listing and by name',
    async (_family, family) => {
      family.arrange();
      expect(await family.pull()).toBe(true);
      // the name of an object is a shortened name that fits, and a folder or file of it is never longer than a file name can be
      const written = filesBelow(tree);
      expect(written.some((file) => file.includes('~'))).toBe(true);
      for (const file of written) {
        for (const part of file.split('/')) {
          expect(Buffer.byteLength(part)).toBeLessThanOrEqual(255);
        }
      }
      const forgetCalls = () => {
        for (const stub of stubs) stub.mockClear();
        family.forget?.();
      };

      expect(await family.push()).toBe(true);
      const listing = family.sent();
      forgetCalls();
      expect(await family.push(LONG)).toBe(true);
      const byName = family.sent();
      forgetCalls();
      // the objects that are sent hold the complete id, not the name of a file
      expect(carries(family, listing, LONG)).toBe(true);
      expect(carries(family, byName, LONG)).toBe(true);

      family.rename();

      expect(await family.push()).toBe(true);
      expect(family.sent()).toEqual(listing);
      if (family.byNameAfterRename === false) return;
      forgetCalls();
      expect(await family.push(LONG)).toBe(true);
      expect(family.sent()).toEqual(byName);
    }
  );

  // the ids of the table: one that fits no file name by a few bytes, one that fits no file name by far, and one that is not text
  const TABLE_IDS = [
    ['252 bytes', 'a'.repeat(252)],
    ['300 bytes', 'b'.repeat(300)],
    ['a lone surrogate', 'x\ud800y'],
  ];

  test.each(
    FAMILIES.flatMap((family) =>
      TABLE_IDS.filter(
        ([label]) => !family.onlyIds || family.onlyIds.includes(label)
      ).map(([label, id]) => [family.family, label, family, id])
    )
  )(
    '%s with an id of %s: the real pull, the real push of its folder (by listing, and by name where the name leads to the file) and a pull twice',
    async (_name, _label, family, id) => {
      family.arrange(id);
      printed.length = 0;
      expect(await family.pull()).toBe(true);
      // no name is longer than a file name can be, and nothing was refused for its length
      for (const file of filesBelow(tree)) {
        for (const part of file.split('/')) {
          expect(Buffer.byteLength(part)).toBeLessThanOrEqual(255);
        }
      }
      expect(printed.join('\n')).not.toMatch(
        /ENOENT|ENAMETOOLONG|longer than 255 bytes|leaves no room|does not name an object/
      );
      const contents = () =>
        Object.fromEntries(
          filesBelow(tree).map((file) => [
            file,
            fs.readFileSync(path.join(tree, file), 'utf8'),
          ])
        );
      const first = contents();
      expect(Object.keys(first).length).toBeGreaterThan(0);

      // the push of the folder carries the complete id, whatever the name of a file is
      expect(await family.push()).toBe(true);
      expect(printed.join('\n')).not.toMatch(
        /ENOENT|ENAMETOOLONG|longer than 255 bytes|leaves no room|does not name an object/
      );
      expect(carries(family, family.sent(), id)).toBe(true);
      // by name, where the name leads to the file (a lone surrogate is no name that a person types)
      if (family.byName !== false && id === id.toWellFormed()) {
        for (const stub of stubs) stub.mockClear();
        family.forget?.();
        expect(await family.push(id)).toBe(true);
        expect(carries(family, family.sent(), id)).toBe(true);
      }

      // a pull twice is the same tree (the tenant hands out new objects: a pull changes the ones it is given)
      family.arrange(id);
      expect(await family.pull()).toBe(true);
      expect(contents()).toEqual(first);
    }
  );

  // the families that a long id cannot reach, by the rules of the server or of the type
  test.todo(
    'secrets and variables: the name of an ESV is at most about 124 characters, so no id of 252 bytes exists'
  );
  test.todo(
    'remote proxies: the library accepts only names of 100 ASCII characters'
  );
  test.todo(
    'raw: a raw path is a path by design, and a name of more than 255 bytes in it fails that item'
  );
  test.todo(
    'realm folders, the type of a service object and the category of telemetry: a realm and a type are names of the server, not ids of objects (a realm folder is written as typed, so the password policy has the row of a realm of 252 bytes only; the organization privileges have no realm folder and have all three rows)'
  );
  test.todo(
    'push apps: the lookup of an owned mapping derives its folder with `.json` and misses a mapping whose name was shortened for a longer ending; the push of the other owned objects reads fixed names (the follow-up on the lookups by name)'
  );
});
