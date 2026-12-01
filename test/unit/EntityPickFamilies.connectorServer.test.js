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
 * The entity picker of `frodo connector server delete` (a picker from the framework: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md).
 * The group `connector server` has an entry of its own in the registry and sits
 * below `connector`, whose entry names another option (`connectorId`), so the
 * tree has to be checked as built: a command must get exactly one picker for
 * -i, and the connector commands must not get the other group's pick. The
 * connector servers are the entries of `remoteConnectorClients` in the one
 * configuration of the connector info provider.
 */

const picksNamed = (leaf, name) =>
  getEntityPicks(leaf).filter((pick) => pick.name === name);

let leaves = [];

beforeAll(async () => {
  leaves = (await loadLeafCommands()).filter((leaf) =>
    fullName(leaf).startsWith('frodo connector ')
  );
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('the pickers of the connector commands', () => {
  it('gives connector server delete exactly one picker, for -i, and no other connector server command a pick', () => {
    const withServerPick = leaves
      .filter((leaf) => picksNamed(leaf, 'serverId').length > 0)
      .map(fullName);
    expect(withServerPick).toEqual(['frodo connector server delete']);
    const [leaf] = leaves.filter(
      (candidate) => fullName(candidate) === 'frodo connector server delete'
    );
    expect(getEntityPicks(leaf).map((pick) => pick.name)).toEqual(['serverId']);
    expect(picksNamed(leaf, 'serverId')[0].kind).toBe('connector server');
  });

  it('keeps the picker of the connectors on the connector commands, and gives it to no connector server command', () => {
    for (const leaf of leaves) {
      const isServer = fullName(leaf).startsWith('frodo connector server ');
      expect(picksNamed(leaf, 'connectorId').length).toBeLessThanOrEqual(1);
      if (isServer) expect(picksNamed(leaf, 'connectorId')).toEqual([]);
    }
    const deleteConnector = leaves.find(
      (leaf) => fullName(leaf) === 'frodo connector delete'
    );
    expect(picksNamed(deleteConnector, 'connectorId')).toHaveLength(1);
  });
});

describe('the list the picker offers', () => {
  const pickOf = () =>
    picksNamed(
      leaves.find((leaf) => fullName(leaf) === 'frodo connector server delete'),
      'serverId'
    )[0];

  it('is the names of the connector servers, each once and sorted, without an entry that has no name', async () => {
    jest.spyOn(frodo.idm.config, 'readConfigEntity').mockResolvedValue({
      _id: 'provisioner.openicf.connectorinfoprovider',
      remoteConnectorClients: [
        { name: 'rcs-b' },
        { name: 'rcs-a' },
        { name: 'rcs-b' },
        { host: 'no-name' },
        { name: '' },
        null,
      ],
    });

    const entries = await pickOf().load();

    expect(entries.map((entry) => pickOf().label(entry))).toEqual([
      'rcs-a',
      'rcs-b',
    ]);
    expect(frodo.idm.config.readConfigEntity).toHaveBeenCalledWith(
      'provisioner.openicf.connectorinfoprovider'
    );
  });

  it('is empty when the configuration has no list', async () => {
    jest.spyOn(frodo.idm.config, 'readConfigEntity').mockResolvedValue({
      _id: 'provisioner.openicf.connectorinfoprovider',
    });

    expect(await pickOf().load()).toEqual([]);
  });
});
