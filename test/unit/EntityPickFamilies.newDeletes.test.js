import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { fullName, loadLeafCommands } from '../utils/CommandExamples.js';

const { getEntityPicks } =
  await import('../../src/utils/interactive/EntityPickers.ts');
const { frodo } = await import('@rockcarver/frodo-lib');

/**
 * The entity pickers of the delete commands that never had a per-type
 * `frodo config` command of their own, nor have any now (an entity named by -i or -n gets its picker from
 * the framework: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md). Every group has an entry
 * of its own in the registry and several sit below a group whose entry names
 * other options (`idm`, `service`), so the tree has to be checked as built: a
 * command gets exactly one picker for its `-i`, and a command of the sibling
 * family never gets it. The lists are what the library reads, narrowed to what
 * the delete of the command would select.
 */

const picksNamed = (leaf, name) =>
  getEntityPicks(leaf).filter((pick) => pick.name === name);

let leaves = [];
const leafNamed = (name) => leaves.find((leaf) => fullName(leaf) === name);

beforeAll(async () => {
  leaves = await loadLeafCommands();
});

afterEach(() => {
  jest.restoreAllMocks();
});

/** One row per command: the group, the option that names an object, and what the picker is for. */
const ROWS = [
  {
    command: 'frodo idm locale delete',
    option: 'localeId',
    kind: 'locale',
    // the groups below the same parent whose options must not get this pick
    siblings: ['frodo idm delete', 'frodo idm export'],
  },
  {
    command: 'frodo idm schedule delete',
    option: 'scheduleId',
    kind: 'schedule',
    siblings: ['frodo idm delete', 'frodo idm locale delete'],
  },
  {
    command: 'frodo idm endpoint delete',
    option: 'endpointId',
    kind: 'endpoint',
    siblings: ['frodo idm delete', 'frodo idm schedule delete'],
  },
  {
    command: 'frodo idm terms-and-conditions delete',
    option: 'versionId',
    kind: 'terms and conditions version',
    siblings: ['frodo idm delete', 'frodo idm endpoint delete'],
  },
  {
    command: 'frodo service cors delete',
    option: 'corsId',
    kind: 'CORS configuration',
    // the family of the group above has picks of its own for -i
    siblings: ['frodo service delete', 'frodo service export'],
  },
  {
    command: 'frodo log exporter delete',
    option: 'exporterId',
    kind: 'log exporter',
    siblings: ['frodo log key delete'],
  },
  {
    command: 'frodo oauth publisher delete',
    option: 'softwarePublisherId',
    kind: 'software publisher',
    siblings: ['frodo oauth issuer delete', 'frodo oauth cimd delete'],
  },
];

describe.each(ROWS)('the picker of $command', (row) => {
  it('is the only command that has a pick for the option', () => {
    const withPick = leaves
      .filter((leaf) => picksNamed(leaf, row.option).length > 0)
      .map(fullName);
    expect(withPick).toEqual([row.command]);
    expect(
      getEntityPicks(leafNamed(row.command)).map((pick) => pick.name)
    ).toEqual([row.option]);
    expect(picksNamed(leafNamed(row.command), row.option)[0].kind).toBe(
      row.kind
    );
  });

  it('gives a command of the sibling family nothing of it, and keeps the picks of the parent group', () => {
    for (const sibling of row.siblings) {
      const picks = getEntityPicks(leafNamed(sibling)).map((pick) => pick.name);
      expect(picks).not.toContain(row.option);
      expect(picks.length).toBeGreaterThan(0);
    }
  });
});

describe('the list of idm schedule delete', () => {
  const pickOf = () =>
    picksNamed(leafNamed('frodo idm schedule delete'), 'scheduleId')[0];

  it('is the schedules by name without the prefix, sorted, without the settings of the scheduler', async () => {
    jest
      .spyOn(frodo.idm.config, 'readConfigEntitiesByType')
      .mockResolvedValue([
        { _id: 'schedule/zion-sync' },
        { _id: 'schedule/zion-cleanup' },
        { _id: 'scheduler' },
      ]);

    const entries = await pickOf().load();

    expect(entries.map((entry) => pickOf().label(entry))).toEqual([
      'zion-cleanup',
      'zion-sync',
    ]);
    expect(frodo.idm.config.readConfigEntitiesByType).toHaveBeenCalledWith(
      'schedule/'
    );
  });

  it('is empty when the tenant has none', async () => {
    jest
      .spyOn(frodo.idm.config, 'readConfigEntitiesByType')
      .mockResolvedValue([]);

    expect(await pickOf().load()).toEqual([]);
  });
});

describe('the list of idm endpoint delete', () => {
  const pickOf = () =>
    picksNamed(leafNamed('frodo idm endpoint delete'), 'endpointId')[0];

  it('is the endpoints the delete selects, by name without the prefix and sorted, and nothing it spares', async () => {
    jest
      .spyOn(frodo.idm.config, 'readConfigEntitiesByType')
      .mockResolvedValue([
        { _id: 'endpoint/zion-report', context: 'endpoint/zion-report' },
        { _id: 'endpoint/zion-health' },
        { _id: 'endpoint/zion-file', file: 'zion.js' },
        { _id: 'endpoint/zion-util', context: 'util/zion' },
        { _id: 'endpoint/linkedView' },
        { _id: 'endpointX' },
        {},
      ]);

    const entries = await pickOf().load();

    expect(entries.map((entry) => pickOf().label(entry))).toEqual([
      'zion-health',
      'zion-report',
    ]);
    expect(frodo.idm.config.readConfigEntitiesByType).toHaveBeenCalledWith(
      'endpoint'
    );
  });

  it('is empty when the tenant has none', async () => {
    jest
      .spyOn(frodo.idm.config, 'readConfigEntitiesByType')
      .mockResolvedValue([]);

    expect(await pickOf().load()).toEqual([]);
  });
});

describe('the list of idm terms-and-conditions delete', () => {
  const pickOf = () =>
    picksNamed(
      leafNamed('frodo idm terms-and-conditions delete'),
      'versionId'
    )[0];

  it('is the versions in the order the configuration holds them, each once, without an entry that has none', async () => {
    jest.spyOn(frodo.idm.config, 'readConfigEntity').mockResolvedValue({
      _id: 'selfservice.terms',
      versions: [
        { version: '0.2' },
        { version: '0.1' },
        { version: '0.2' },
        { version: '' },
        {},
        null,
      ],
    });

    const entries = await pickOf().load();

    expect(entries.map((entry) => pickOf().label(entry))).toEqual([
      '0.2',
      '0.1',
    ]);
    expect(frodo.idm.config.readConfigEntity).toHaveBeenCalledWith(
      'selfservice.terms'
    );
  });

  it('is empty when the tenant has no terms and conditions (the read answers 404) or no list', async () => {
    jest
      .spyOn(frodo.idm.config, 'readConfigEntity')
      .mockRejectedValueOnce(
        Object.assign(new Error('Not Found'), { httpStatus: 404 })
      )
      .mockResolvedValueOnce({ _id: 'selfservice.terms' });

    expect(await pickOf().load()).toEqual([]);
    expect(await pickOf().load()).toEqual([]);
  });

  it('lets any other failure of the read through', async () => {
    jest
      .spyOn(frodo.idm.config, 'readConfigEntity')
      .mockRejectedValue(
        Object.assign(new Error('Forbidden'), { httpStatus: 403 })
      );

    await expect(pickOf().load()).rejects.toThrow('Forbidden');
  });
});

describe('the list of service cors delete', () => {
  const pickOf = () =>
    picksNamed(leafNamed('frodo service cors delete'), 'corsId')[0];
  const listed = (id, type = 'configuration') => ({
    _id: id,
    _type: { _id: type },
  });

  it('is the named configurations that the service lists, sorted, without one that the delete would refuse', async () => {
    jest.spyOn(frodo.service, 'exportService').mockResolvedValue({
      service: {
        CorsService: {
          nextDescendents: [
            listed('test'),
            listed('cors'),
            listed('a#b'),
            listed('../realms/root'),
            listed('odd', 'a/b'),
            { _type: { _id: 'configuration' } },
          ],
        },
      },
    });

    const entries = await pickOf().load();

    expect(entries.map((entry) => pickOf().label(entry))).toEqual([
      'cors',
      'test',
    ]);
    expect(frodo.service.exportService).toHaveBeenCalledWith(
      'CorsService',
      true
    );
  });

  it('is empty when the service lists none', async () => {
    jest.spyOn(frodo.service, 'exportService').mockResolvedValue({
      service: { CorsService: {} },
    });

    expect(await pickOf().load()).toEqual([]);
  });
});

describe('the list of log exporter delete', () => {
  const pickOf = () =>
    picksNamed(leafNamed('frodo log exporter delete'), 'exporterId')[0];
  const telemetry = () => ({
    otlp: [
      { id: 'zion-otlp' },
      { id: 'shared' },
      { id: 'shared' },
      {},
      { id: '' },
    ],
    splunk: [{ id: 'zion-splunk' }, { id: 'shared' }, null],
  });
  /** The command that runs the pick, with the option the loader reads. */
  const commandWith = (category) => ({ getOptionValue: () => category });

  it('without -c is the exporters whose id exists in one category, sorted by category and id, with the category as the description: every row can be deleted', async () => {
    jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockResolvedValue(telemetry());

    const entries = await pickOf().loadFor(commandWith(undefined));

    // `shared` exists in both categories: it is named with -c, never offered
    expect(
      entries.map((entry) => [
        pickOf().label(entry),
        pickOf().description(entry),
      ])
    ).toEqual([
      ['zion-otlp', 'otlp'],
      ['zion-splunk', 'splunk'],
    ]);
  });

  it('with -c is every exporter of that category, an id that exists in both included', async () => {
    jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockResolvedValue(telemetry());

    const entries = await pickOf().loadFor(commandWith('otlp'));

    expect(entries.map((entry) => pickOf().label(entry))).toEqual([
      'shared',
      'zion-otlp',
    ]);
  });

  it('asks the plain question of every picker: what it offers does not depend on a hint that -c would make untrue', () => {
    expect(pickOf().message).toBeUndefined();
  });

  it('is the exporters of the category that -c names, and only those', async () => {
    jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockResolvedValue(telemetry());

    const entries = await pickOf().loadFor(commandWith('splunk'));

    expect(entries.map((entry) => pickOf().label(entry))).toEqual([
      'shared',
      'zion-splunk',
    ]);
  });

  it('is the exporters of both categories without a command, and empty when the tenant has none', async () => {
    jest
      .spyOn(frodo.cloud.telemetry, 'readTelemetry')
      .mockResolvedValueOnce(telemetry())
      .mockResolvedValueOnce({ otlp: [], splunk: [] });

    // `shared` is in both categories
    expect(await pickOf().load()).toHaveLength(2);
    expect(await pickOf().load()).toEqual([]);
  });
});

describe('the list of oauth publisher delete', () => {
  const pickOf = () =>
    picksNamed(
      leafNamed('frodo oauth publisher delete'),
      'softwarePublisherId'
    )[0];
  const agent = (id, type) => ({ _id: id, _type: { _id: type } });

  it('is the software publishers of the realm, sorted, and no agent of another type', async () => {
    jest
      .spyOn(frodo.agent, 'readAgents')
      .mockResolvedValue([
        agent('zion-web', 'WebAgent'),
        agent('zion-publisher', 'SoftwarePublisher'),
        agent('zion-partner', 'SoftwarePublisher'),
        { _type: { _id: 'SoftwarePublisher' } },
        { _id: 'no-type' },
      ]);

    const entries = await pickOf().load();

    expect(entries.map((entry) => pickOf().label(entry))).toEqual([
      'zion-partner',
      'zion-publisher',
    ]);
    expect(frodo.agent.readAgents).toHaveBeenCalledWith(false);
  });

  it('is empty when the realm has none', async () => {
    jest
      .spyOn(frodo.agent, 'readAgents')
      .mockResolvedValue([agent('zion-web', 'WebAgent')]);

    expect(await pickOf().load()).toEqual([]);
  });
});

describe('the list of idm locale delete', () => {
  const pickOf = () =>
    picksNamed(leafNamed('frodo idm locale delete'), 'localeId')[0];

  it('is the locales by name without the prefix, sorted, without what is not a locale', async () => {
    jest
      .spyOn(frodo.idm.config, 'readConfigEntitiesByType')
      .mockResolvedValue([
        { _id: 'uilocale/fr' },
        { _id: 'uilocale/en' },
        { _id: 'uilocale' },
        { _id: 'uilocaleX/de' },
      ]);

    const entries = await pickOf().load();

    expect(entries.map((entry) => pickOf().label(entry))).toEqual(['en', 'fr']);
    expect(frodo.idm.config.readConfigEntitiesByType).toHaveBeenCalledWith(
      'uilocale'
    );
  });

  it('is empty when the tenant has none', async () => {
    jest
      .spyOn(frodo.idm.config, 'readConfigEntitiesByType')
      .mockResolvedValue([]);

    expect(await pickOf().load()).toEqual([]);
  });
});
