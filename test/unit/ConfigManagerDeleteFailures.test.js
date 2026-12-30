import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

/**
 * The bulk deletes of part 2a, under the record that a command that runs many
 * operations runs them all, then fails if any failed
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)
 * and the record on the plain form that an unattended pipeline needs
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md):
 * the operations behind `node delete`, `email template delete`, `idm endpoint
 * delete`, `script delete`, `log exporter delete` and `theme delete`, and
 * `script delete -a` (with and without filters). When one delete fails, the
 * others still run, one summary names the failed one, and the command fails,
 * unless --allow-failures was given. A failure to read what there is to delete
 * fails the command whatever the flag says. Nothing to delete, when nothing was
 * named, is a success; a named item that is not there is a failure.
 *
 * Same technique as BulkDeleteFailures.test.js: the library is a deep stub and
 * every relative import of the modules under test is a set of spies, while
 * OperationRun, ErrorCause and the modules themselves stay real.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

/** A function that is a spy and, for any property read, another such function. */
function deepStub() {
  const children = new Map();
  return new Proxy(jest.fn(), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (!children.has(prop)) children.set(prop, deepStub());
      return children.get(prop);
    },
  });
}

class FrodoError extends Error {
  constructor(message, originalErrors) {
    super(message);
    this.name = 'FrodoError';
    this.originalErrors = Array.isArray(originalErrors)
      ? originalErrors
      : originalErrors
        ? [originalErrors]
        : [];
  }
}
const frodo = deepStub();
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo,
  state: deepStub(),
  FrodoError,
}));

const IDS = ['a', 'b', 'c'];
const nameOf = (id) => id;

/**
 * Every case arranges the stubs so that the items `a`, `b` and `c` exist and
 * the ones in `failing` cannot be deleted. `attempted` collects what was tried.
 * `run(module, allowFailures)` calls the function under test for all items.
 */
const CASES = [
  {
    name: 'the operation behind node delete',
    file: 'src/ops/configManager/FrConfigCustomNodesOps.ts',
    summaryName: nameOf,
    unit: 'custom node',
    arrange({ failing, attempted }) {
      frodo.authn.node.deleteCustomNodes
        .mockReset()
        .mockImplementation(async (callback) => {
          const deleted = [];
          for (const id of IDS) {
            attempted.push(id);
            if (failing.has(id)) {
              callback(
                new FrodoError(
                  `Error deleting custom node ${id}`,
                  new Error(`could not delete ${id}`)
                ),
                undefined
              );
            } else {
              callback(undefined, { displayName: id });
              deleted.push({ displayName: id });
            }
          }
          return deleted;
        });
    },
    empty: () =>
      frodo.authn.node.deleteCustomNodes.mockReset().mockResolvedValue([]),
    emptyMessage: /Deleted 0 custom nodes\./,
    failToRead: () =>
      frodo.authn.node.deleteCustomNodes
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteCustomNodes(undefined, false, allowFailures),
    fn: 'configManagerDeleteCustomNodes',
  },
  {
    name: 'the operation behind email template delete',
    file: 'src/ops/configManager/FrConfigEmailTemplatesOps.ts',
    summaryName: nameOf,
    unit: 'email template',
    arrange({ failing, attempted }) {
      frodo.email.template.readEmailTemplates
        .mockReset()
        .mockResolvedValue(IDS.map((id) => ({ _id: `emailTemplate/${id}` })));
      frodo.email.template.deleteEmailTemplate
        .mockReset()
        .mockImplementation(async (id) => {
          attempted.push(id);
          if (failing.has(id)) throw new Error(`could not delete ${id}`);
        });
    },
    empty: () =>
      frodo.email.template.readEmailTemplates.mockReset().mockResolvedValue([]),
    emptyMessage: /No email templates found to delete\./,
    notFound: (m) => m.configManagerDeleteEmailTemplates('zzz', false, false),
    failToRead: () =>
      frodo.email.template.readEmailTemplates
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteEmailTemplates(undefined, false, allowFailures),
    fn: 'configManagerDeleteEmailTemplates',
  },
  {
    name: 'the operation behind idm endpoint delete',
    file: 'src/ops/configManager/FrConfigEndpointsOps.ts',
    summaryName: nameOf,
    unit: 'endpoint',
    arrange({ failing, attempted }) {
      frodo.idm.config.readConfigEntitiesByType
        .mockReset()
        .mockResolvedValue(IDS.map((id) => ({ _id: `endpoint/${id}` })));
      frodo.idm.config.deleteConfigEntity
        .mockReset()
        .mockImplementation(async (id) => {
          const name = id.split('/')[1];
          attempted.push(name);
          if (failing.has(name)) throw new Error(`could not delete ${name}`);
        });
    },
    empty: () =>
      frodo.idm.config.readConfigEntitiesByType
        .mockReset()
        .mockResolvedValue([]),
    emptyMessage: /No endpoints found to delete\./,
    notFound: (m) => m.configManagerDeleteEndpoints('zzz', false, false),
    failToRead: () =>
      frodo.idm.config.readConfigEntitiesByType
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteEndpoints(undefined, false, allowFailures),
    fn: 'configManagerDeleteEndpoints',
  },
  {
    name: 'the operation behind connector delete',
    file: 'src/ops/configManager/FrConfigConnectorDefinitionsOps.ts',
    summaryName: nameOf,
    unit: 'connector',
    arrange({ failing, attempted }) {
      frodo.idm.connector.readConnectors
        .mockReset()
        .mockResolvedValue(IDS.map((id) => ({ _id: `provisioner.openicf/${id}` })));
      frodo.idm.connector.deleteConnector
        .mockReset()
        .mockImplementation(async (id) => {
          attempted.push(id);
          if (failing.has(id)) throw new Error(`could not delete ${id}`);
        });
    },
    empty: () =>
      frodo.idm.connector.readConnectors.mockReset().mockResolvedValue([]),
    emptyMessage: /No connector definitions found to delete\./,
    notFound: (m) =>
      m.configManagerDeleteConnectorDefinitions('zzz', false, false),
    failToRead: () =>
      frodo.idm.connector.readConnectors
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteConnectorDefinitions(
        undefined,
        false,
        allowFailures
      ),
    fn: 'configManagerDeleteConnectorDefinitions',
  },
  {
    name: 'the operation behind mapping delete',
    file: 'src/ops/configManager/FrConfigConnectorMappingOps.ts',
    summaryName: nameOf,
    unit: 'mapping',
    arrange({ failing, attempted }) {
      frodo.idm.mapping.readSyncMappings
        .mockReset()
        .mockResolvedValue(IDS.map((id) => ({ _id: `sync/${id}`, name: id })));
      frodo.idm.mapping.deleteMapping
        .mockReset()
        .mockImplementation(async (id) => {
          const name = id.replace(/^sync\//, '');
          attempted.push(name);
          if (failing.has(name)) throw new Error(`could not delete ${name}`);
        });
    },
    empty: () =>
      frodo.idm.mapping.readSyncMappings.mockReset().mockResolvedValue([]),
    emptyMessage: /No connector mappings found to delete\./,
    notFound: (m) => m.configManagerDeleteMappings('zzz', false, false),
    failToRead: () =>
      frodo.idm.mapping.readSyncMappings
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteMappings(undefined, false, allowFailures),
    fn: 'configManagerDeleteMappings',
  },
  {
    name: 'the operation behind service cors delete',
    file: 'src/ops/configManager/FrConfigCorsOps.ts',
    summaryName: (id) => `CORS configuration ${id}`,
    unit: 'CORS operation',
    arrange({ failing, attempted }) {
      // the library lists the named configurations of the global CORS service and deletes each by its listed id
      frodo.service.exportService.mockReset().mockResolvedValue({
        service: {
          CorsService: {
            nextDescendents: IDS.map((id) => ({
              _id: id,
              _type: { _id: 'configuration' },
            })),
          },
        },
      });
      frodo.service.deleteServiceNextDescendent
        .mockReset()
        .mockImplementation(async (service, id) => {
          attempted.push(id);
          if (failing.has(id)) throw new Error(`could not delete ${id}`);
          return { _id: id };
        });
    },
    empty: () =>
      frodo.service.exportService.mockReset().mockResolvedValue({
        service: { CorsService: { nextDescendents: [] } },
      }),
    emptyMessage: /No CORS configurations found to delete\./,
    notFound: (m) => m.configManagerDeleteCors('zzz', false, false),
    failToRead: () =>
      frodo.service.exportService
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteCors(undefined, false, allowFailures),
    fn: 'configManagerDeleteCors',
  },
  {
    name: 'the operation behind script delete',
    file: 'src/ops/configManager/FrConfigScriptOps.ts',
    summaryName: (id) => `${id} in realm /alpha`,
    unit: 'script',
    arrange({ failing, attempted, spy }) {
      spy('src/utils/configtree/FrConfig').realmList.mockReset().mockResolvedValue([]);
      frodo.script.readScripts.mockReset().mockResolvedValue(
        IDS.map((id) => ({
          _id: `id-${id}`,
          name: id,
          language: 'JAVASCRIPT',
          context: 'AUTHENTICATION_TREE_DECISION_NODE',
          default: false,
        }))
      );
      frodo.script.deleteScript
        .mockReset()
        .mockImplementation(async (scriptId) => {
          const name = scriptId.replace(/^id-/, '');
          attempted.push(name);
          if (failing.has(name)) throw new Error(`could not delete ${name}`);
        });
    },
    empty: () => frodo.script.readScripts.mockReset().mockResolvedValue([]),
    emptyMessage: /No scripts found to delete\./,
    notFound: (m) =>
      m.configManagerDeleteScripts([], '/alpha', 'zzz', false, false),
    failToRead: () =>
      frodo.script.readScripts
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteScripts(
        [],
        '/alpha',
        undefined,
        false,
        allowFailures
      ),
    fn: 'configManagerDeleteScripts',
  },
  {
    name: 'the operation behind connector server delete',
    file: 'src/ops/configManager/FrConfigRemoteServersOps.ts',
    summaryName: nameOf,
    unit: 'connector server',
    arrange({ failing, attempted, spy }) {
      // the helpers of the module are spies: they answer what the real ones answer for this configuration
      const helpers = spy('src/ops/RemoteServerReferenceClearing');
      helpers.connectorServersOf
        .mockReset()
        .mockReturnValue({ names: IDS, nameless: 0 });
      helpers.clustersLeftEmpty.mockReset().mockReturnValue([]);
      frodo.idm.config.readConfigEntity
        .mockReset()
        .mockResolvedValue({
          remoteConnectorClients: IDS.map((name) => ({ name })),
        });
      // one write for each connector server: the one that is gone from the list is the one that is tried
      let present = [...IDS];
      frodo.idm.config.updateConfigEntity
        .mockReset()
        .mockImplementation(async (_id, body) => {
          const names = body.remoteConnectorClients.map((entry) => entry.name);
          const tried = present.find((name) => !names.includes(name));
          attempted.push(tried);
          if (failing.has(tried)) throw new Error(`could not delete ${tried}`);
          present = names;
        });
    },
    empty: ({ spy }) => {
      spy('src/ops/RemoteServerReferenceClearing')
        .connectorServersOf.mockReset()
        .mockReturnValue({ names: [], nameless: 0 });
      frodo.idm.config.readConfigEntity
        .mockReset()
        .mockResolvedValue({ remoteConnectorClients: [] });
    },
    emptyMessage: /No connector servers found to delete\./,
    notFound: (m) => m.configManagerDeleteRemoteServers('zzz', false, false),
    failToRead: () =>
      frodo.idm.config.readConfigEntity
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteRemoteServers(undefined, false, allowFailures),
    fn: 'configManagerDeleteRemoteServers',
  },
  {
    name: 'the operation behind journey delete',
    file: 'src/ops/configManager/FrConfigJourneysOps.ts',
    summaryName: (id) => `journey '${id}' in realm 'alpha'`,
    unit: 'deletion',
    arrange({ failing, attempted, spy }) {
      spy('src/utils/configtree/FrConfig')
        .realmList.mockReset()
        .mockResolvedValue(['alpha']);
      frodo.authn.journey.readJourneys
        .mockReset()
        .mockResolvedValue(IDS.map((id) => ({ _id: id })));
      frodo.authn.node.findOrphanedNodes.mockReset().mockResolvedValue([]);
      // the library tries every journey and answers with the status of each: a
      // journey that could not be deleted has the status error and carries the error
      frodo.authn.journey.deleteJourneys
        .mockReset()
        .mockImplementation(async () => {
          const status = {};
          for (const id of IDS) {
            attempted.push(id);
            status[id] = failing.has(id)
              ? {
                  status: 'error',
                  nodes: {},
                  error: new FrodoError(
                    `Error deleting alpha realm journey ${id}`,
                    new Error(`could not delete ${id}`)
                  ),
                }
              : { status: 'success', nodes: {} };
          }
          return status;
        });
    },
    empty: () =>
      frodo.authn.journey.deleteJourneys.mockReset().mockResolvedValue({}),
    emptyMessage: /No journeys found to delete in realm 'alpha'\./,
    notFound: (m) =>
      m.configManagerDeleteJourneys('zzz', 'alpha', false, false),
    failToRead: ({ spy }) =>
      spy('src/utils/configtree/FrConfig')
        .realmList.mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteJourneys(undefined, undefined, false, allowFailures),
    fn: 'configManagerDeleteJourneys',
  },
  {
    name: 'the operation behind service delete',
    file: 'src/ops/configManager/FrConfigServiceOps.ts',
    summaryName: (id) => `alpha/${id}`,
    unit: 'service',
    arrange({ failing, attempted, spy }) {
      spy('src/utils/configtree/FrConfig')
        .realmList.mockReset()
        .mockResolvedValue(['alpha']);
      // the library reads the services of the realm, and the delete of each is one operation
      frodo.service.getFullServices
        .mockReset()
        .mockResolvedValue(
          IDS.map((id) => ({
            _id: '',
            _type: { _id: id },
            nextDescendents: [],
          }))
        );
      frodo.service.deleteFullService
        .mockReset()
        .mockImplementation(async (id) => {
          attempted.push(id);
          if (failing.has(id)) throw new Error(`could not delete ${id}`);
          return { _id: id };
        });
    },
    empty: () =>
      frodo.service.getFullServices.mockReset().mockResolvedValue([]),
    emptyMessage: /No services found to delete in realm 'alpha'\./,
    notFound: (m) =>
      m.configManagerDeleteServices('zzz', 'alpha', false, false),
    failToRead: ({ spy }) =>
      spy('src/utils/configtree/FrConfig')
        .realmList.mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteServices(undefined, undefined, false, allowFailures),
    fn: 'configManagerDeleteServices',
  },
  {
    name: 'the operation behind theme delete',
    file: 'src/ops/configManager/FrConfigThemeOps.ts',
    summaryName: (id) => `/${id}`,
    unit: 'realm',
    arrange({ failing, attempted, spy }) {
      spy('src/utils/configtree/FrConfig')
        .realmList.mockReset()
        .mockResolvedValue(IDS.map((id) => `/${id}`));
      frodo.theme.deleteThemes.mockReset().mockImplementation(async (realm) => {
        const id = realm.replace(/^\//, '');
        attempted.push(id);
        if (failing.has(id)) throw new Error(`could not delete ${id}`);
        return [{ name: `theme of ${id}` }];
      });
    },
    empty: () => frodo.theme.deleteThemes.mockReset().mockResolvedValue([]),
    emptyMessage: /No themes found to delete in realm '\/a'\./,
    failToRead: ({ spy }) =>
      spy('src/utils/configtree/FrConfig')
        .realmList.mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteThemes(undefined, undefined, false, allowFailures),
    fn: 'configManagerDeleteThemes',
  },
  {
    name: 'the operation behind log exporter delete',
    file: 'src/ops/configManager/FrConfigTelemetryOps.ts',
    summaryName: (id) => `otlp/${id}`,
    unit: 'telemetry exporter',
    arrange({ failing, attempted }) {
      frodo.cloud.telemetry.readTelemetry
        .mockReset()
        .mockResolvedValue({ otlp: IDS.map((id) => ({ id })), splunk: [] });
      frodo.cloud.telemetry.deleteTelemetry
        .mockReset()
        .mockImplementation(async (id) => {
          attempted.push(id);
          if (failing.has(id)) throw new Error(`could not delete ${id}`);
          return [{ id }];
        });
    },
    empty: () =>
      frodo.cloud.telemetry.readTelemetry
        .mockReset()
        .mockResolvedValue({ otlp: [], splunk: [] }),
    emptyMessage: /No telemetry exporters found to delete\./,
    notFound: (m) =>
      m.configManagerDeleteTelemetry('otlp', 'zzz', false, false),
    failToRead: () =>
      frodo.cloud.telemetry.readTelemetry
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.configManagerDeleteTelemetry(undefined, undefined, false, allowFailures),
    fn: 'configManagerDeleteTelemetry',
  },
  {
    name: 'script delete -a',
    file: 'src/ops/ScriptOps.ts',
    summaryName: nameOf,
    unit: 'script',
    arrange({ failing, attempted, spy }) {
      const filters = spy('src/ops/utils/ScriptFilters');
      filters.hasScriptFilters.mockReset().mockReturnValue(false);
      filters.filterScripts
        .mockReset()
        .mockImplementation((scripts) => scripts);
      // the scripts are read and deleted one by one (an id that is not a plain name is refused before a request is sent)
      frodo.script.readScripts
        .mockReset()
        .mockResolvedValue(
          IDS.map((id) => ({ _id: `id-${id}`, name: id, default: false }))
        );
      frodo.script.deleteScript
        .mockReset()
        .mockImplementation(async (scriptId) => {
          const name = scriptId.replace(/^id-/, '');
          attempted.push(name);
          if (failing.has(name)) throw new Error(`could not delete ${name}`);
        });
    },
    empty: () => frodo.script.readScripts.mockReset().mockResolvedValue([]),
    failToRead: () =>
      frodo.script.readScripts
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) => m.deleteAllScripts({}, allowFailures),
    fn: 'deleteAllScripts',
  },
  {
    name: 'script delete -a --language javascript',
    file: 'src/ops/ScriptOps.ts',
    summaryName: nameOf,
    unit: 'script',
    arrange({ failing, attempted, spy }) {
      const filters = spy('src/ops/utils/ScriptFilters');
      filters.hasScriptFilters.mockReset().mockReturnValue(true);
      // the module filters what the library read; here everything matches
      filters.filterScripts
        .mockReset()
        .mockImplementation((scripts) => scripts);
      frodo.script.readScripts
        .mockReset()
        .mockResolvedValue(
          IDS.map((id) => ({ _id: `id-${id}`, name: id, default: false }))
        );
      frodo.script.deleteScript
        .mockReset()
        .mockImplementation(async (scriptId) => {
          const name = scriptId.replace(/^id-/, '');
          attempted.push(name);
          if (failing.has(name)) throw new Error(`could not delete ${name}`);
        });
    },
    empty: () => frodo.script.readScripts.mockReset().mockResolvedValue([]),
    failToRead: () =>
      frodo.script.readScripts
        .mockReset()
        .mockRejectedValue(new Error('read failed')),
    run: (m, allowFailures) =>
      m.deleteAllScripts({ language: 'javascript' }, allowFailures),
    fn: 'deleteAllScripts',
  },
];

// every relative import of the modules under test becomes spies, except the
// run tracker, the cause helper, the plain-name rule, the path helper (the folder of a
// realm: delete services asks it for every realm it lists) and the modules under test
// themselves
const modulesUnderTest = new Set(
  CASES.map((c) => path.resolve(root, c.file).replace(/\.ts$/, ''))
);
const mocked = new Map();
for (const file of new Set(CASES.map((c) => c.file))) {
  const source = fs.readFileSync(path.resolve(root, file), 'utf8');
  const importer = path.dirname(path.resolve(root, file));
  for (const [, clause, from] of source.matchAll(
    /^import (?!type )([^;]*?) from '(\.[^']+)';/gms
  )) {
    const target = path.resolve(importer, from).replace(/\.(js|ts)$/, '');
    if (
      modulesUnderTest.has(target) ||
      target.endsWith('/utils/OperationRun') ||
      target.endsWith('/utils/advice/ErrorCause') ||
      target.endsWith('/utils/PlainName') ||
      // the filter of what a delete keeps (pure): the real one, so that a delete without a keep takes every item
      target.endsWith('/utils/operation/KeptItems') ||
      target.endsWith('/utils/ConfigTreePath') ||
      // what a delete of all leaves: it asks the (stubbed) library, which says that nothing is built in
      target.endsWith('/ops/BuiltInConfig')
    ) {
      continue;
    }
    const names = mocked.get(target) ?? new Set();
    const named = clause.match(/\{([^}]*)\}/s)?.[1] ?? '';
    for (const part of named.split(',')) {
      const name = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0];
      if (name && !part.trim().startsWith('type ')) names.add(name);
    }
    if (/^[A-Za-z_$][\w$]*\s*(,|$)/.test(clause.trim())) names.add('default');
    mocked.set(target, names);
  }
}
// the real OperationRun prints through these
const consoleTarget = path.resolve(root, 'src/utils/terminal/Console');
mocked.set(
  consoleTarget,
  new Set([...(mocked.get(consoleTarget) ?? []), 'printError', 'printMessage'])
);
const spies = new Map();
for (const [target, names] of mocked) {
  const exports = {};
  for (const name of names) exports[name] = jest.fn();
  spies.set(target, exports);
  jest.unstable_mockModule(target, () => exports);
}
const { printError, printMessage } = spies.get(consoleTarget);
const spy = (file) => spies.get(path.resolve(root, file));

const modules = {};
for (const { file } of CASES) {
  modules[file] ??= await import(path.resolve(root, file));
}

// the summary is the one message of the shape "N of M <units> failed"
const SUMMARY = /^\d+ of \d+ [\w ]+ failed/;
const summaries = () =>
  printMessage.mock.calls.filter(([text]) => SUMMARY.test(String(text)));
const summary = () =>
  summaries()
    .map(([text]) => text)
    .join('\n');
const level = () => summaries()[0]?.[1];

describe.each(CASES)('$name', (c) => {
  let attempted;
  let failing;
  const ctx = () => ({ failing, attempted, spy });

  beforeEach(() => {
    jest.clearAllMocks();
    attempted = [];
    failing = new Set(['b']);
    c.arrange(ctx());
  });

  const run = (allowFailures) => c.run(modules[c.file], allowFailures);

  test('runs every delete after one failed, names it in one summary and fails', async () => {
    expect(await run()).toBe(false);

    expect(attempted).toEqual(IDS);
    // the failure itself is shown too, not only counted
    expect(printError).toHaveBeenCalled();
    expect(summaries()).toHaveLength(1);
    expect(level()).toBe('error');
    expect(summary()).toMatch(
      new RegExp(
        `^1 of 3 ${c.unit}s failed:\\n {2}- ${c.summaryName('b').replace(/[/]/g, '\\/')}: could not delete b`
      )
    );
  });

  test('--allow-failures keeps the command successful, still printing the summary as a warning', async () => {
    expect(await run(true)).toBe(true);

    expect(attempted).toEqual(IDS);
    expect(level()).toBe('warn');
    expect(summary()).toContain(c.summaryName('b'));
    expect(summary()).toContain(
      'The exit code stays 0 because --allow-failures was given.'
    );
  });

  test('prints no summary when every delete succeeds', async () => {
    failing = new Set();
    c.arrange(ctx());

    expect(await run()).toBe(true);
    expect(attempted).toEqual(IDS);
    expect(summaries()).toHaveLength(0);
  });

  test('fails whatever --allow-failures says when it cannot read what there is to delete', async () => {
    c.failToRead(ctx());

    expect(await run(true)).toBe(false);
    expect(printError).toHaveBeenCalled();
    expect(summaries()).toHaveLength(0); // the error is shown once, no summary
  });

  if (c.empty) {
    test('nothing to delete is a success', async () => {
      c.empty(ctx());

      expect(await run()).toBe(true);
      expect(printError).not.toHaveBeenCalled();
      expect(summaries()).toHaveLength(0);
      if (c.emptyMessage) {
        expect(
          printMessage.mock.calls.map(([text]) => String(text)).join('\n')
        ).toMatch(c.emptyMessage);
      }
    });
  }

  if (c.notFound) {
    test('a named item that is not there fails the command', async () => {
      expect(await c.notFound(modules[c.file])).toBe(false);
      expect(attempted).toEqual([]);
    });
  }
});
