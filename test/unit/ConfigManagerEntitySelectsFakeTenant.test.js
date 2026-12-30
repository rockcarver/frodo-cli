import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * What `-i` and `-n` name in `frodo config pull|push` of the organization privileges, secret mappings, remote proxies,
 * connector definitions, connector mappings and managed objects, where the selector of the library's file-set functions and the
 * narrowing that the command line used to do can differ: a neighbour that cannot be read, two files or folders of one id, a
 * folder of the type that is a file, an object that an application owns. The other rows of these types are in
 * `ConfigManagerStaticTypesFakeTenant.test.js`, `ConfigManagerConnectorSideFakeTenant.test.js`,
 * `ConfigManagerManagedObjectsFakeTenant.test.js` and `ConfigManagerPushCustomRelationshipsFakeTenant.test.js`. Recorded first
 * on the code that narrowed the files itself; a row that changed after is a difference that `MIGRATION.md` names.
 *
 * No tenant, no secrets, no master key, no terminal; a temporary HOME and working directory. Skipped on Windows.
 */

const json = (value) => `${JSON.stringify(value)}\n`;

/** A JSON text that writes a member name twice: `JSON.parse` keeps the last one, the library refuses the file. */
const twice = (member) => `{ ${member}, "a": 1, "a": 2 }\n`;

// -y for the push that asks before it deletes: what these scenarios pin is the selection (the question and what it reads are
// ListReplacementGuardFakeTenant.test.js)
const push = (id, type, args, files, more = {}) => ({
  id,
  args: ['push', type, ...args, ...(type === 'org-privileges' ? ['-y'] : [])],
  files,
  ...more,
});
const pull = (id, type, args, world, more = {}) => ({
  id,
  args: ['pull', type, ...args],
  world,
  ...more,
});

// organization privileges: org-privileges/<id>.json
const privilege = (id) => ({ _id: id, privilegeAssignments: [] });
const privileges = (texts) =>
  Object.fromEntries(
    Object.entries(texts).map(([file, text]) => [
      `org-privileges/${file}.json`,
      text,
    ])
  );

// secret mappings: realms/<realm>/secret-mappings/<file>.json
const SECRET_STORE = {
  _id: 'ESV',
  type: 'GoogleSecretManagerSecretStoreProvider',
};
const mapping = (id) => ({ _id: id, secretId: id, aliases: ['one'] });
const mappingFiles = (texts, realm = 'alpha') =>
  Object.fromEntries(
    Object.entries(texts).map(([file, text]) => [
      `realms/${realm}/secret-mappings/${file}.json`,
      text,
    ])
  );
const BRAVO_MAPPINGS =
  '/realms/bravo/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings';

// remote proxies: remote-proxies/<name>.json
const proxy = (name) => ({
  _id: `external.idm/${name}`,
  authType: 'basic',
  enabled: true,
  instanceUrl: `https://${name}.example.com/`,
  userName: 'proxy-user',
  password: '&{esv.proxy.password|none}',
});
const proxies = (texts) =>
  Object.fromEntries(
    Object.entries(texts).map(([file, text]) => [
      `remote-proxies/${file}.json`,
      text,
    ])
  );

// connector definitions: sync/connectors/<name>.json
const connector = (name) => ({
  _id: `provisioner.openicf/${name}`,
  connectorRef: { connectorName: 'org.zion.Connector' },
  configurationProperties: { csvFile: `/data/${name}.csv` },
});
const connectors = (texts) =>
  Object.fromEntries(
    Object.entries(texts).map(([file, text]) => [
      `sync/connectors/${file}.json`,
      text,
    ])
  );

// connector mappings: sync/mappings/<name>/<name>.json
const syncMapping = (name, extra = {}) => ({
  name,
  source: 'managed/alpha_user',
  target: `system/${name}/account`,
  ...extra,
});
const mappingFolders = (texts) =>
  Object.fromEntries(
    Object.entries(texts).map(([folder, text]) => [
      `sync/mappings/${folder}/${folder}.json`,
      text,
    ])
  );
const sync = (mappings) => [{ _id: 'sync', mappings }];

/** The marker of a tree that keeps an application with what it owns in one folder, and one such application. */
const applicationTree = (record) => ({
  'frodo-config-manager.json': json({
    applications: 'folders',
    formatVersion: 1,
  }),
  'realms/alpha/applications/zion-app/application.json': json({
    name: 'zion-app',
    ...record,
  }),
});

// managed objects: managed-objects/<name>/<name>.json
const managed = (name, extra = {}) => ({
  name,
  schema: { type: 'object', properties: {} },
  ...extra,
});
const managedFolders = (texts) =>
  Object.fromEntries(
    Object.entries(texts).map(([folder, text]) => [
      `managed-objects/${folder}/${folder}.json`,
      text,
    ])
  );
const managedWorld = (names) => [
  { _id: 'managed', objects: names.map((name) => managed(name)) },
];
const SCHEMA_FILE =
  'managed-objects/alpha_user/schema/alpha_user.schema.boss.json';

const SCENARIOS = [
  // organization privileges
  push(
    'org-privileges push: -i beside a file that writes a member name twice',
    'org-privileges',
    ['-i', 'alphaOrgPrivileges'],
    privileges({
      alphaOrgPrivileges: json(privilege('alphaOrgPrivileges')),
      bravoOrgPrivileges: twice('"_id": "bravoOrgPrivileges"'),
    })
  ),
  push(
    'org-privileges push: -i, the named file writes a member name twice, a broken file beside it',
    'org-privileges',
    ['-i', 'alphaOrgPrivileges'],
    privileges({
      alphaOrgPrivileges: twice('"_id": "alphaOrgPrivileges"'),
      bravoOrgPrivileges: 'not json\n',
    })
  ),
  push(
    'org-privileges push: -i, two files of the named id, one writes a member name twice',
    'org-privileges',
    ['-i', 'alphaOrgPrivileges'],
    privileges({
      alphaOrgPrivileges: json(privilege('alphaOrgPrivileges')),
      copy: twice('"_id": "alphaOrgPrivileges"'),
    })
  ),
  push(
    'org-privileges push: -i that no file holds, beside a file that writes a member name twice, --allow-failures',
    'org-privileges',
    ['-i', 'bravoOrgPrivileges', '--allow-failures'],
    privileges({
      alphaOrgPrivileges: twice('"_id": "alphaOrgPrivileges"'),
    })
  ),
  push(
    'org-privileges push: -i beside a folder that is named like a file',
    'org-privileges',
    ['-i', 'alphaOrgPrivileges'],
    privileges({
      alphaOrgPrivileges: json(privilege('alphaOrgPrivileges')),
    }),
    { dirs: ['org-privileges/bravoOrgPrivileges.json'] }
  ),
  pull(
    'org-privileges pull: -i, the folder of the type is a file',
    'org-privileges',
    ['-i', 'alphaOrgPrivileges'],
    [privilege('privilegeAssignments'), privilege('alphaOrgPrivileges')],
    { files: { 'org-privileges': 'in the way\n' } }
  ),
  // secret mappings
  push(
    'secretstore-mappings push: -i beside a file that writes a member name twice',
    'secretstore-mappings',
    ['alpha', '-i', 'esv-zion'],
    mappingFiles({
      'esv-zion': json(mapping('esv-zion')),
      'esv-matrix': twice('"_id": "esv-matrix", "secretId": "esv-matrix"'),
    })
  ),
  push(
    'secretstore-mappings push: -i, two files of the named id, one writes a member name twice',
    'secretstore-mappings',
    ['alpha', '-i', 'esv-zion'],
    mappingFiles({
      'esv-zion': json(mapping('esv-zion')),
      copy: twice('"_id": "esv-zion", "secretId": "esv-zion"'),
    })
  ),
  push(
    'secretstore-mappings push: -i, the named file writes a member name twice, a broken file beside it',
    'secretstore-mappings',
    ['alpha', '-i', 'esv-zion'],
    mappingFiles({
      'esv-zion': twice('"_id": "esv-zion", "secretId": "esv-zion"'),
      'esv-matrix': 'not json\n',
    })
  ),
  push(
    'secretstore-mappings push: -i that no file holds, beside a file that writes a member name twice, --allow-failures',
    'secretstore-mappings',
    ['alpha', '-i', 'esv-oracle', '--allow-failures'],
    mappingFiles({
      'esv-zion': twice('"_id": "esv-zion", "secretId": "esv-zion"'),
    })
  ),
  pull(
    'secretstore-mappings pull: -i of a mapping that one realm holds and another does not',
    'secretstore-mappings',
    ['-i', 'esv-zion'],
    [{ secretId: 'esv-zion', aliases: ['one'] }],
    {
      fake: {
        answerRequests: [
          { method: 'GET', path: BRAVO_MAPPINGS, body: { result: [] } },
        ],
      },
    }
  ),
  pull(
    'secretstore-mappings pull: -i beside an entry of the tenant without an id',
    'secretstore-mappings',
    ['-i', 'esv-zion'],
    [],
    {
      fake: {
        answerRequests: [
          {
            method: 'GET',
            path: '/ESV/mappings',
            body: {
              result: [
                { _id: 'esv-zion', secretId: 'esv-zion', aliases: ['one'] },
                { aliases: ['two'] },
              ],
            },
          },
        ],
      },
    }
  ),
  pull(
    'secretstore-mappings pull: -i, the folder of the mappings of a realm is a file',
    'secretstore-mappings',
    ['-i', 'esv-zion'],
    [{ secretId: 'esv-zion', aliases: ['one'] }],
    { files: { 'realms/alpha/secret-mappings': 'in the way\n' } }
  ),
  // remote proxies
  push(
    'remote-proxies push: -i beside a file that writes a member name twice',
    'remote-proxies',
    ['-i', 'zion'],
    proxies({
      zion: json(proxy('zion')),
      matrix: twice('"_id": "external.idm/matrix"'),
    })
  ),
  push(
    'remote-proxies push: -i, two files of the named id, one writes a member name twice',
    'remote-proxies',
    ['-i', 'zion'],
    proxies({
      zion: json(proxy('zion')),
      copy: twice('"_id": "external.idm/zion"'),
    })
  ),
  push(
    'remote-proxies push: -i, the named file writes a member name twice, a broken file beside it',
    'remote-proxies',
    ['-i', 'zion'],
    proxies({
      zion: twice('"_id": "external.idm/zion"'),
      matrix: 'not json\n',
    })
  ),
  push(
    'remote-proxies push: -i that no file holds, beside a file that writes a member name twice, --allow-failures',
    'remote-proxies',
    ['-i', 'oracle', '--allow-failures'],
    proxies({ zion: twice('"_id": "external.idm/zion"') })
  ),
  pull(
    'remote-proxies pull: -i, the folder of the type is a file',
    'remote-proxies',
    ['-i', 'zion'],
    [proxy('zion'), proxy('matrix')],
    { files: { 'remote-proxies': 'in the way\n' } }
  ),
  // connector definitions
  push(
    'connectors push: -i beside a file that writes a member name twice',
    'connectors',
    ['-i', 'zion'],
    connectors({
      zion: json(connector('zion')),
      matrix: twice('"_id": "provisioner.openicf/matrix"'),
    })
  ),
  push(
    'connectors push: -i, two files of the named id, one writes a member name twice',
    'connectors',
    ['-i', 'zion'],
    connectors({
      zion: json(connector('zion')),
      copy: twice('"_id": "provisioner.openicf/zion"'),
    })
  ),
  push(
    'connectors push: -i of a connector that an application owns, a broken file beside it',
    'connectors',
    ['-i', 'zion'],
    {
      ...connectors({
        zion: json(connector('zion')),
        matrix: 'not json\n',
      }),
      ...applicationTree({ connectorId: 'zion' }),
    }
  ),
  push(
    'connectors push: -i of a connector that no application owns, in a tree with applications, a broken file beside it',
    'connectors',
    ['-i', 'matrix'],
    {
      ...connectors({
        matrix: json(connector('matrix')),
        oracle: 'not json\n',
      }),
      ...applicationTree({ connectorId: 'zion' }),
    }
  ),
  push(
    'connectors push: -i, the named file writes a member name twice, a broken file beside it',
    'connectors',
    ['-i', 'zion'],
    connectors({
      zion: twice('"_id": "provisioner.openicf/zion"'),
      matrix: 'not json\n',
    })
  ),
  pull(
    'connectors pull: -i, the folder of the type is a file',
    'connectors',
    ['-i', 'zion'],
    [connector('zion'), connector('matrix')],
    { files: { 'sync/connectors': 'in the way\n' } }
  ),
  // connector mappings
  push(
    'connector-mappings push: -i beside a folder that writes a member name twice',
    'connector-mappings',
    ['-i', 'zion'],
    mappingFolders({
      zion: json(syncMapping('zion')),
      matrix: twice('"name": "matrix"'),
    }),
    { world: sync([]) }
  ),
  push(
    'connector-mappings push: -i, a script of the mapping refers to a file outside its folder',
    'connector-mappings',
    ['-i', 'zion'],
    mappingFolders({
      zion: json(
        syncMapping('zion', {
          onCreate: { type: 'text/javascript', file: '../zion.js' },
        })
      ),
    }),
    { world: sync([]) }
  ),
  push(
    'connector-mappings push: -i, two folders of the named mapping',
    'connector-mappings',
    ['-i', 'zion'],
    mappingFolders({
      zion: json(syncMapping('zion')),
      copy: json(syncMapping('zion')),
    }),
    { world: sync([]) }
  ),
  push(
    'connector-mappings push: -i, a folder without its JSON beside it',
    'connector-mappings',
    ['-i', 'zion'],
    {
      ...mappingFolders({ zion: json(syncMapping('zion')) }),
      'sync/mappings/matrix/notes.txt': 'notes\n',
    },
    { world: sync([]) }
  ),
  push(
    'connector-mappings push: -i of a mapping that an application owns, a broken folder beside it',
    'connector-mappings',
    ['-i', 'zion'],
    {
      ...mappingFolders({
        zion: json(syncMapping('zion')),
        matrix: 'not json\n',
      }),
      ...applicationTree({ mappingNames: ['zion'] }),
    },
    { world: sync([]) }
  ),
  push(
    'connector-mappings push: -i, the named folder writes a member name twice, a broken folder beside it',
    'connector-mappings',
    ['-i', 'zion'],
    mappingFolders({
      zion: twice('"name": "zion"'),
      matrix: 'not json\n',
    }),
    { world: sync([]) }
  ),
  pull(
    'connector-mappings pull: -i, the folder of the type is a file',
    'connector-mappings',
    ['-i', 'zion'],
    sync([syncMapping('zion'), syncMapping('matrix')]),
    { files: { 'sync/mappings': 'in the way\n' } }
  ),
  // managed objects
  push(
    'managed-objects push: -i beside a folder that writes a member name twice',
    'managed-objects',
    ['-i', 'alpha_user'],
    managedFolders({
      alpha_user: json(managed('alpha_user')),
      alpha_role: twice('"name": "alpha_role"'),
    }),
    { world: managedWorld(['alpha_user']) }
  ),
  push(
    'managed-objects push: -i, the named folder writes a member name twice, a broken folder beside it',
    'managed-objects',
    ['-i', 'alpha_user'],
    managedFolders({
      alpha_user: twice('"name": "alpha_user"'),
      alpha_role: 'not json\n',
    }),
    { world: managedWorld(['alpha_user']) }
  ),
  push(
    'managed-objects push: -i beside a folder without its JSON',
    'managed-objects',
    ['-i', 'alpha_user'],
    {
      ...managedFolders({ alpha_user: json(managed('alpha_user')) }),
      'managed-objects/alpha_role/notes.txt': 'notes\n',
    },
    { world: managedWorld(['alpha_user']) }
  ),
  push(
    'managed-objects push: -i that no folder holds, beside a folder without its JSON',
    'managed-objects',
    ['-i', 'alpha_group'],
    {
      ...managedFolders({ alpha_user: json(managed('alpha_user')) }),
      'managed-objects/alpha_role/notes.txt': 'notes\n',
    },
    { world: managedWorld(['alpha_user']) }
  ),
  push(
    'managed-objects push: -i, a script of the type refers to a file outside its folder',
    'managed-objects',
    ['-i', 'alpha_user'],
    managedFolders({
      alpha_user: json(
        managed('alpha_user', {
          onCreate: { type: 'text/javascript', file: '../alpha_user.js' },
        })
      ),
    }),
    { world: managedWorld(['alpha_user']) }
  ),
  push(
    'managed-objects push: -i, two folders of the named type',
    'managed-objects',
    ['-i', 'alpha_user'],
    managedFolders({
      alpha_user: json(managed('alpha_user')),
      copy: json(managed('alpha_user')),
    }),
    { world: managedWorld(['alpha_user']) }
  ),
  push(
    'managed-objects push: -i, a schema file that the tenant refuses, --allow-failures',
    'managed-objects',
    ['-i', 'alpha_user', '--allow-failures'],
    {
      ...managedFolders({
        alpha_user: json(managed('alpha_user')),
        alpha_role: json(managed('alpha_role')),
      }),
      [SCHEMA_FILE]: json({ type: 'relationship' }),
    },
    {
      exit: 1,
      world: managedWorld(['alpha_user']),
      fake: {
        idmSchemaProperties: {},
        failRequests: [
          { method: 'PUT', path: '/schema/managed/alpha_user/properties/' },
        ],
      },
    }
  ),
  push(
    'managed-objects push: -i, the type cannot be written, a schema file beside it, --allow-failures',
    'managed-objects',
    ['-i', 'alpha_user', '--allow-failures'],
    {
      ...managedFolders({ alpha_user: json(managed('alpha_user')) }),
      [SCHEMA_FILE]: json({ type: 'relationship' }),
    },
    {
      exit: 1,
      world: managedWorld(['alpha_user']),
      fake: {
        idmSchemaProperties: {},
        failRequests: [{ method: 'PUT', path: '/openidm/config/managed' }],
      },
    }
  ),
  push(
    'managed-objects push: -i of a type in a folder named schema that cannot be written, --allow-failures',
    'managed-objects',
    ['-i', 'alpha_user', '--allow-failures'],
    managedFolders({ schema: json(managed('alpha_user')) }),
    {
      exit: 1,
      world: managedWorld(['alpha_user']),
      fake: {
        failRequests: [{ method: 'PUT', path: '/openidm/config/managed' }],
      },
    }
  ),
  // a placeholder name may hold slashes, so the outcome of a type can spell `/schema/`
  ...[
    ['-i of a type', ['-i', 'alpha_user']],
    // -y: the push of every type asks before it deletes a type and reads the tenant for that; these rows are about names
    ['every type, one', ['-y']],
  ].map(([which, args]) =>
    push(
      `managed-objects push: ${which} whose name is a placeholder that holds /schema/ cannot be written, --allow-failures`,
      'managed-objects',
      [...args, '--allow-failures', '-E', 'QA/schema/NAME=alpha_user'],
      managedFolders({ alpha_user: json(managed('${QA/schema/NAME}')) }),
      {
        exit: 1,
        world: managedWorld(['alpha_user']),
        fake: {
          failRequests: [{ method: 'PUT', path: '/openidm/config/managed' }],
        },
      }
    )
  ),
  pull(
    'managed-objects pull: -i, the folder of the type is a file',
    'managed-objects',
    ['-i', 'alpha_user'],
    managedWorld(['alpha_user', 'alpha_role']),
    { files: { 'managed-objects': 'in the way\n' } }
  ),
];

/** The tenant of a scenario: the secret mappings of the realms, or the configuration objects of IDM. */
function fakeOf(scenario) {
  const [, type] = scenario.args;
  const world = scenario.world ?? [];
  const realms = ['alpha', 'bravo'];
  if (type === 'secretstore-mappings') {
    return {
      realms,
      secretStores: { stores: [SECRET_STORE], mappings: { ESV: world } },
    };
  }
  return {
    realms,
    acceptWrites: true,
    idmEntities: Object.fromEntries(
      world.map((object) => [object._id, object])
    ),
  };
}

defineTypeTable(
  'what -i and -n name in config pull and push of the entity types, against a fake tenant',
  SCENARIOS,
  fakeOf
);
