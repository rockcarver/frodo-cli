import { describe, expect, test } from '@jest/globals';

/**
 * What `frodo connector server delete` does about a connector server that
 * a server cluster or a connector still names (src/ops/
 * RemoteServerReferenceClearing.ts):
 *
 * - the table of what `--force` does for each source of the library lookup, and
 *   the plan that follows from it;
 * - the pure functions that read the configuration (the names of the connector
 *   servers) and say what it is without a connector server;
 * - the words of the plan of a delete of one connector server and of all of
 *   them.
 *
 * The delete itself is the library's (`deleteConnectorServer`).
 */

const {
  bulkPlanLines,
  clustersLeftEmpty,
  CONNECTOR_SERVER_CONFIG_ID,
  connectorServersOf,
  describeReference,
  HOLDER_RULES,
  namedPlanLines,
  planRemoteServerDelete,
  referenceLine,
  removeServerFromEntity,
} = await import('../../src/ops/RemoteServerReferenceClearing');

const cluster = (id) => ({
  source: 'server-cluster',
  dependency: 'soft',
  id,
  from: 'serversList',
});
const connector = (id) => ({
  source: 'connector',
  dependency: 'hard',
  id,
  from: 'connectorRef.connectorHostRef',
});

/** The configuration as IDM answers it: three connector servers and two server clusters. */
const entity = () => ({
  _id: CONNECTOR_SERVER_CONFIG_ID,
  connectorsLocation: 'connectors',
  remoteConnectorClients: [
    { clientId: 'c1', enabled: true, name: 'asdf', useSSL: true },
    { enabled: true, name: 'rcs', useSSL: true },
    { enabled: false, name: 'third', useSSL: false },
  ],
  remoteConnectorClientsGroups: [
    {
      algorithm: 'failover',
      name: 'cluster',
      serversList: [{ name: 'asdf' }, { name: 'rcs' }],
    },
    { algorithm: 'roundrobin', name: 'solo', serversList: [{ name: 'rcs' }] },
    { algorithm: 'failover', name: 'other', serversList: [{ name: 'third' }] },
  ],
  remoteConnectorServers: [{ name: 'platform-side' }],
  remoteConnectorServersGroups: [],
});

describe('the table of what --force does', () => {
  test('has one row for each source of the lookup, and the sources are the two that the library reports', () => {
    expect(Object.keys(HOLDER_RULES).sort()).toEqual([
      'connector',
      'server-cluster',
    ]);
  });

  test('a server cluster loses the name, a connector is left alone', () => {
    expect(HOLDER_RULES['server-cluster']).toEqual({
      action: 'remove-name',
      holder: 'server cluster',
    });
    expect(HOLDER_RULES.connector).toEqual({
      action: 'leave',
      holder: 'connector',
    });
  });
});

describe('planRemoteServerDelete', () => {
  const references = [cluster('cluster'), connector('zion'), cluster('solo')];

  test('removes the name from the server clusters and leaves the connectors', () => {
    expect(planRemoteServerDelete(references)).toEqual({
      clusters: [cluster('cluster'), cluster('solo')],
      keptClusters: [],
      left: [connector('zion')],
    });
  });

  test('--keep-links keeps the server clusters as they are, and still leaves the connectors', () => {
    expect(planRemoteServerDelete(references, { keepLinks: true })).toEqual({
      clusters: [],
      keptClusters: [cluster('cluster'), cluster('solo')],
      left: [connector('zion')],
    });
  });

  test('has nothing to do for nothing', () => {
    expect(planRemoteServerDelete([])).toEqual({
      clusters: [],
      keptClusters: [],
      left: [],
    });
  });
});

describe('the words for a holder', () => {
  test('say what it is, its id and the field, and the library flag', () => {
    expect(describeReference(cluster('cluster'))).toBe(
      "server cluster 'cluster' (serversList)"
    );
    expect(referenceLine(cluster('cluster'))).toBe(
      "server cluster 'cluster' (serversList), soft"
    );
    expect(referenceLine(connector('zion'))).toBe(
      "connector 'zion' (connectorRef.connectorHostRef), hard"
    );
  });
});

describe('connectorServersOf', () => {
  test('lists the names in the order of the list', () => {
    expect(connectorServersOf(entity())).toEqual({
      names: ['asdf', 'rcs', 'third'],
      nameless: 0,
    });
  });

  test('an absent list is an empty list, and so is null', () => {
    expect(connectorServersOf({ _id: 'x' })).toEqual({
      names: [],
      nameless: 0,
    });
    expect(
      connectorServersOf({ remoteConnectorClients: null }).names
    ).toEqual([]);
  });

  test('an entry that has no name that can be matched is counted and never selected', () => {
    expect(
      connectorServersOf({
        remoteConnectorClients: [
          { enabled: true },
          { name: '' },
          { name: 7 },
          null,
          'text',
          [],
          { name: 'rcs' },
        ],
      })
    ).toEqual({ names: ['rcs'], nameless: 6 });
  });

  test('a name that two entries have is one name', () => {
    expect(
      connectorServersOf({
        remoteConnectorClients: [{ name: 'dup' }, { name: 'x' }, { name: 'dup' }],
      })
    ).toEqual({ names: ['dup', 'x'], nameless: 0 });
  });

  test('a case or a blank that differs is another name', () => {
    expect(
      connectorServersOf({
        remoteConnectorClients: [{ name: 'RCS' }, { name: ' rcs' }, { name: 'rcs' }],
      }).names
    ).toEqual(['RCS', ' rcs', 'rcs']);
  });

  test.each([[{}], ['rcs'], [3], [true]])(
    'something that is not a list in the place of the list (%j) is an error, not an empty list',
    (value) => {
      expect(() =>
        connectorServersOf({ remoteConnectorClients: value })
      ).toThrow('is not a list');
    }
  );
});

describe('clustersLeftEmpty', () => {
  test('names the clusters whose every connector server is deleted', () => {
    expect(clustersLeftEmpty(entity(), ['rcs'])).toEqual(['solo']);
    expect(clustersLeftEmpty(entity(), ['asdf', 'rcs'])).toEqual([
      'cluster',
      'solo',
    ]);
    expect(clustersLeftEmpty(entity(), ['asdf', 'rcs', 'third'])).toEqual([
      'cluster',
      'solo',
      'other',
    ]);
  });

  test('a cluster that keeps one, and a cluster that was empty already, are not named', () => {
    expect(clustersLeftEmpty(entity(), ['asdf'])).toEqual([]);
    expect(
      clustersLeftEmpty(
        { remoteConnectorClientsGroups: [{ name: 'e', serversList: [] }] },
        ['rcs']
      )
    ).toEqual([]);
  });
});

describe('removeServerFromEntity', () => {
  test('removes the entry and the name in the named clusters, and nothing else', () => {
    const before = entity();
    const { entity: after, emptied } = removeServerFromEntity(before, 'rcs', [
      'cluster',
      'solo',
    ]);

    const expected = entity();
    expected.remoteConnectorClients.splice(1, 1);
    expected.remoteConnectorClientsGroups[0].serversList.splice(1, 1);
    expected.remoteConnectorClientsGroups[1].serversList = [];
    expect(after).toEqual(expected);
    expect(emptied).toEqual(['solo']);
  });

  test('leaves the input as it was', () => {
    const before = entity();
    removeServerFromEntity(before, 'rcs', ['cluster', 'solo']);

    expect(before).toEqual(entity());
  });

  test('keeps the order of the keys, the other lists and the other entries', () => {
    const { entity: after } = removeServerFromEntity(entity(), 'asdf', [
      'cluster',
    ]);

    expect(Object.keys(after)).toEqual(Object.keys(entity()));
    expect(after.remoteConnectorServers).toEqual([{ name: 'platform-side' }]);
    expect(after.remoteConnectorClients.map((entry) => entry.name)).toEqual([
      'rcs',
      'third',
    ]);
    expect(after.remoteConnectorClientsGroups[0]).toEqual({
      algorithm: 'failover',
      name: 'cluster',
      serversList: [{ name: 'rcs' }],
    });
  });

  test('a server cluster that is not named keeps its list, also when it lists the name', () => {
    const { entity: after, emptied } = removeServerFromEntity(entity(), 'rcs', [
      'cluster',
    ]);

    expect(after.remoteConnectorClientsGroups[1].serversList).toEqual([
      { name: 'rcs' },
    ]);
    expect(emptied).toEqual([]);
  });

  test('with no cluster named, only the connector server goes', () => {
    const { entity: after } = removeServerFromEntity(entity(), 'rcs', []);

    expect(after.remoteConnectorClients).toHaveLength(2);
    expect(after.remoteConnectorClientsGroups).toEqual(
      entity().remoteConnectorClientsGroups
    );
  });

  test('removes every entry of the name, and the name twice in one list', () => {
    const twice = {
      remoteConnectorClients: [{ name: 'dup' }, { name: 'x' }, { name: 'dup' }],
      remoteConnectorClientsGroups: [
        { name: 'c', serversList: [{ name: 'dup' }, { name: 'dup' }] },
      ],
    };
    const { entity: after, emptied } = removeServerFromEntity(twice, 'dup', [
      'c',
    ]);

    expect(after.remoteConnectorClients).toEqual([{ name: 'x' }]);
    expect(after.remoteConnectorClientsGroups[0].serversList).toEqual([]);
    expect(emptied).toEqual(['c']);
  });

  test('does not make a list that the configuration does not have', () => {
    const { entity: after } = removeServerFromEntity({ _id: 'x' }, 'rcs', [
      'c',
    ]);

    expect(after).toEqual({ _id: 'x' });
  });

  test('a name that is not in the configuration changes nothing', () => {
    const { entity: after, emptied } = removeServerFromEntity(
      entity(),
      'nobody',
      ['cluster']
    );

    expect(after).toEqual(entity());
    expect(emptied).toEqual([]);
  });
});

describe('namedPlanLines', () => {
  const plan = {
    clusters: [cluster('cluster')],
    keptClusters: [cluster('kept')],
    left: [connector('zion')],
  };

  test('says what would be deleted, which server clusters lose the name, which keep it and what is left alone', () => {
    expect(namedPlanLines('rcs', plan, { emptied: ['cluster'] })).toEqual([
      "Dry run: would delete connector server 'rcs'.",
      '  In the same write, remove the connector server from the list of connector servers of these server clusters (--keep-links leaves them):',
      "    - server cluster 'cluster' (serversList)",
      '  Keep the name in these server clusters (--keep-links):',
      "    - server cluster 'kept' (serversList)",
      '  Leave these alone, they would name a connector server that does not exist afterwards:',
      "    - connector 'zion' (connectorRef.connectorHostRef), hard",
      "  Server cluster 'cluster' would have no connector server left.",
    ]);
  });

  test('the plan before a question says plan, not dry run', () => {
    expect(
      namedPlanLines('rcs', { clusters: [], keptClusters: [], left: [] }, {
        asPlan: true,
      })
    ).toEqual([
      "Plan: connector server 'rcs' would be deleted.",
      '  Nothing else names the connector server: no other object is changed.',
    ]);
  });

  test('a dry run of a connector server that nothing names says so', () => {
    expect(
      namedPlanLines('rcs', { clusters: [], keptClusters: [], left: [] })
    ).toEqual([
      "Dry run: would delete connector server 'rcs'.",
      '  Nothing else names the connector server.',
    ]);
  });

  test('a lookup that could not be made is not an empty plan', () => {
    const lines = namedPlanLines(
      'rcs',
      { clusters: [], keptClusters: [], left: [] },
      { lookupFailed: true }
    );

    expect(lines[1]).toContain('What else names the connector server is not known');
    expect(lines.join('\n')).not.toContain('Nothing else names');
  });
});

describe('bulkPlanLines', () => {
  const names = ['asdf', 'rcs', 'third'];

  test('lists the connector servers, the objects that name them and the server clusters that are left empty', () => {
    expect(
      bulkPlanLines(names, {
        references: {
          asdf: [cluster('cluster')],
          rcs: [cluster('cluster'), connector('zion')],
          third: [],
        },
        emptied: ['other'],
      })
    ).toEqual([
      'Dry run: nothing is deleted. All 3 connector servers would be deleted: asdf, rcs, third.',
      '  2 of them are named by other objects. Those objects are not changed, and they would name connector servers that do not exist afterwards:',
      "    - asdf: server cluster 'cluster' (serversList), soft",
      "    - rcs: server cluster 'cluster' (serversList), soft",
      "    - rcs: connector 'zion' (connectorRef.connectorHostRef), hard",
      "  Server cluster 'other' would have no connector server left.",
    ]);
  });

  test('the plan before a question says plan, and a connector server that nothing names is not listed', () => {
    expect(
      bulkPlanLines(['asdf'], {
        asPlan: true,
        references: { asdf: [] },
      })
    ).toEqual(['Plan: all 1 connector server would be deleted: asdf.']);
  });

  test('one connector server that is named reads as one', () => {
    const lines = bulkPlanLines(['asdf'], {
      references: { asdf: [connector('zion')] },
    });

    expect(lines[1]).toContain('1 of them is named by other objects');
  });

  test('at most 20 holders for one connector server, then how many more', () => {
    const many = Array.from({ length: 23 }, (_, index) =>
      connector(`c${index}`)
    );
    const lines = bulkPlanLines(['asdf'], { references: { asdf: many } });

    const holders = lines.filter((line) => line.startsWith('    - asdf: '));
    expect(holders).toHaveLength(21);
    expect(holders[19]).toContain("connector 'c19'");
    expect(holders[20]).toBe('    - asdf: and 3 more');
  });

  test('a lookup that could not read a source says so, and the plan goes on', () => {
    const lines = bulkPlanLines(names, {
      references: { asdf: [], rcs: [], third: [] },
      unreadable: ['the connectors'],
    });

    expect(lines[0]).toContain('would be deleted: asdf, rcs, third.');
    expect(lines.slice(1)).toEqual([
      '  What names them is not fully known: these could not be read, so the list above may be incomplete:',
      '    - the connectors',
    ]);
  });

  test('without any lookup result it lists no holder', () => {
    expect(bulkPlanLines(names)).toEqual([
      'Dry run: nothing is deleted. All 3 connector servers would be deleted: asdf, rcs, third.',
    ]);
  });
});
