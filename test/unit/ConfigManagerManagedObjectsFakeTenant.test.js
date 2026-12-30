import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull managed-objects` and `config push managed-objects`, driven as the real CLI of this checkout against a fake tenant
 * (the table runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds).
 * The managed objects of a tenant are the list `objects` of the one IDM configuration `managed`; a pull writes a folder for each
 * type (`managed-objects/<name>/<name>.json`, the scripts of the type in files next to it, and with `--custom-relationships` the
 * schema of each custom relationship in `schema/`), and a push of the whole folder replaces the configuration, which deletes
 * the types that the folder lacks.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of this type were used (the base
 * commit of the pull request that added this file), with the library 5.0.0-76. The commit that moves the type onto the library
 * re-records the rows that change, and says in its message why each changes; the difference between the snapshot of that commit
 * and the one before it is the differential of the move.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The realms of the tenant. */
const REALMS = ['alpha', 'bravo'];

/** A script as the tenant holds it in a managed type. */
const script = (source) => ({ type: 'text/javascript', source });

/** A relationship schema as a real read answers it. */
const schemaOf = (object, property, reverse) => ({
  _id: property,
  description: `The ${property} of ${object}`,
  id: property,
  notifySelf: true,
  properties: { _ref: { type: 'string' } },
  required: false,
  resourceCollection: [
    {
      path: `managed/${reverse}`,
      label: reverse,
      query: { queryFilter: 'true', fields: ['userName'], sortKeys: [] },
    },
  ],
  returnByDefault: false,
  reversePropertyName: `${property}Of${object}`,
  reverseRelationship: true,
  searchable: false,
  title: property,
  type: 'relationship',
  userEditable: false,
  validate: true,
  viewable: true,
});

/** A managed type as the tenant holds it. */
const managed = (name, extra = {}) => ({
  name,
  schema: {
    order: ['_id'],
    properties: { _id: { type: 'string', viewable: false } },
    required: [],
    type: 'object',
  },
  ...extra,
});

/** The type with scripts everywhere a pull puts them in a file: members, actions and the hooks of properties. */
const alphaUser = () =>
  managed('alpha_user', {
    onCreate: script('logger.info("create");\n'),
    onUpdate: script('logger.info("update");\n'),
    postCreate: script('logger.info("post create");'),
    note: 'a plain member',
    actions: {
      sendMail: script('logger.info("mail");\n'),
      plain: { flag: true },
    },
    schema: {
      order: ['_id', 'userName', 'manager', 'reports'],
      properties: {
        _id: { type: 'string', viewable: false },
        userName: {
          type: 'string',
          onStore: script('return value;\n'),
          onRetrieve: script('return value;\n'),
          onValidate: script('return true;\n'),
        },
        manager: { type: 'relationship', title: 'Manager' },
        reports: { type: 'relationship', title: 'Reports' },
      },
      required: ['userName'],
      type: 'object',
    },
  });

const alphaRole = () =>
  managed('alpha_role', { note: 'a role', onDelete: script('// none\n') });
const alphaGroup = () => managed('alpha_group');
const teamMember = () => managed('teammember', { note: 'a system type' });
const svcAcct = () => managed('svcacct', { note: 'another system type' });

/** The managed configuration of the tenant. */
const config = (objects) => ({ _id: 'managed', objects });

/** The configuration `repo.ds` that says which properties of `alpha_user` are custom relationships. */
const repoDs = () => ({
  _id: 'repo.ds',
  resourceMapping: {
    genericMapping: {
      'managed/alpha_user': {
        properties: {
          manager: {
            type: 'reference',
            ldapAttribute: 'fr-idm-reference-manager',
          },
          reports: {
            type: 'reference',
            ldapAttribute: 'fr-idm-reference-reports',
          },
          ordinary: { type: 'reference', ldapAttribute: 'manager' },
        },
      },
    },
  },
});

/** What the tenant holds by default. */
const defaultWorld = () => ({
  managed: config([alphaUser(), alphaRole(), alphaGroup(), teamMember()]),
  repoDs: repoDs(),
  schemas: {
    alpha_user: {
      manager: schemaOf('alpha_user', 'manager', 'alpha_user'),
      reports: schemaOf('alpha_user', 'reports', 'alpha_user'),
    },
  },
});

/** A world with other types than the default ones. */
const worldOf = (objects, more = {}) => ({
  ...defaultWorld(),
  managed: config(objects),
  ...more,
});

/**
 * The files of a type as a pull writes them: its JSON, in which each script is a reference to a file, and one file for each script.
 * @param {object} type the type as the tenant holds it
 * @param {{ folder?: string, schemas?: Record<string, object> }} [options] `folder` the name of the folder; `schemas` the custom relationship schemas by property
 * @returns {Record<string, string>} the files, by path
 */
function filesOf(type, { folder = type.name, schemas = {} } = {}) {
  const base = `managed-objects/${folder}`;
  const files = {};
  const data = structuredClone(type);
  const isScript = (value) =>
    value &&
    typeof value === 'object' &&
    value.type === 'text/javascript' &&
    value.source;
  for (const [key, value] of Object.entries(data)) {
    if (!isScript(value)) continue;
    files[`${base}/${folder}.${key}.js`] = value.source;
    data[key] = { type: value.type, file: `${folder}.${key}.js` };
  }
  for (const [key, value] of Object.entries(data.actions ?? {})) {
    if (!isScript(value)) continue;
    files[`${base}/${folder}.actions.${key}.js`] = value.source;
    data.actions[key] = {
      type: value.type,
      file: `${folder}.actions.${key}.js`,
    };
  }
  for (const [property, definition] of Object.entries(
    data.schema?.properties ?? {}
  )) {
    for (const hook of ['onStore', 'onRetrieve', 'onValidate']) {
      if (!isScript(definition[hook])) continue;
      files[`${base}/${folder}.${property}.${hook}.js`] =
        definition[hook].source;
      definition[hook] = {
        type: definition[hook].type,
        file: `${folder}.${property}.${hook}.js`,
      };
    }
  }
  files[`${base}/${folder}.json`] = json(data);
  for (const [property, schema] of Object.entries(schemas)) {
    files[`${base}/schema/${folder}.schema.${property}.json`] = json(schema);
  }
  return files;
}

/** The files of several types. */
const treeOf = (...types) => Object.assign({}, ...types.map((t) => filesOf(t)));

const userSchemas = {
  manager: schemaOf('alpha_user', 'manager', 'alpha_user'),
  reports: schemaOf('alpha_user', 'reports', 'alpha_user'),
};

/** A type whose name does not fit in a name of a file, and the folder that a pull gives it: the start of the name, `~` and a checksum. */
const LONG_NAME = `alpha_${'x'.repeat(300)}`;
const LONG_FOLDER = `alpha_${'x'.repeat(200)}~0123abcd`;
const longType = () =>
  managed(LONG_NAME, {
    onCreate: script('1;\n'),
    schema: { properties: { friend: { type: 'relationship' } } },
  });

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// ---------------------------------------------------------------------------------------------------------------------------
// pull: managed-objects/<name>/<name>.json, the files of its scripts, and with --custom-relationships schema/
// ---------------------------------------------------------------------------------------------------------------------------
add(
  { id: 'managed-objects pull: every type', args: ['pull', 'managed-objects'] },
  {
    id: 'managed-objects pull: one type by its name',
    args: ['pull', 'managed-objects', '-i', 'alpha_user'],
  },
  {
    id: 'managed-objects pull: one type by -n',
    args: ['pull', 'managed-objects', '-n', 'alpha_role'],
  },
  {
    id: 'managed-objects pull: a type that no type has',
    args: ['pull', 'managed-objects', '-i', 'nothing'],
  },
  {
    id: 'managed-objects pull: a type that no type has, with --allow-failures',
    args: ['pull', 'managed-objects', '-i', 'nothing', '--allow-failures'],
  },
  {
    id: 'managed-objects pull: a name that is the start of the name of a type',
    args: ['pull', 'managed-objects', '-i', 'alpha_'],
  },
  {
    id: 'managed-objects pull: every type on ForgeOps',
    args: ['pull', 'managed-objects'],
    deploy: 'forgeops',
  },
  {
    id: 'managed-objects pull: one type on ForgeOps',
    args: ['pull', 'managed-objects', '-i', 'alpha_role'],
    deploy: 'forgeops',
  },
  {
    id: 'managed-objects pull: the system types',
    args: ['pull', 'managed-objects'],
    world: worldOf([teamMember(), svcAcct()]),
  },
  {
    id: 'managed-objects pull: the tenant holds no type',
    args: ['pull', 'managed-objects'],
    world: worldOf([]),
  },
  {
    id: 'managed-objects pull: the configuration cannot be read',
    args: ['pull', 'managed-objects'],
    fake: {
      failRequests: [{ method: 'GET', path: '/openidm/config/managed' }],
    },
  },
  {
    id: 'managed-objects pull: the configuration holds no list of types',
    args: ['pull', 'managed-objects'],
    world: { ...defaultWorld(), managed: { _id: 'managed' } },
  },
  {
    id: 'managed-objects pull: the configuration holds members besides the types',
    args: ['pull', 'managed-objects'],
    world: {
      ...defaultWorld(),
      managed: {
        _id: 'managed',
        _rev: '7',
        objects: [alphaRole()],
        note: 'kept by the tenant',
      },
    },
  },
  {
    id: 'managed-objects pull: a type that holds no schema',
    args: ['pull', 'managed-objects'],
    world: worldOf([{ name: 'alpha_bare', note: 'no schema member' }]),
  },
  {
    id: 'managed-objects pull: a type that holds no name',
    args: ['pull', 'managed-objects'],
    world: worldOf([{ schema: { properties: {} } }, alphaRole()]),
  },
  {
    id: 'managed-objects pull: two types that hold one name',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('alpha_role', { note: 'first' }),
      managed('alpha_role', { note: 'second' }),
    ]),
  },
  {
    id: 'managed-objects pull: a name that holds a slash',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha/role'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that is two dots',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('..'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that holds a control character',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha\u001b[2Krole'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that holds a bidirectional control and a line separator',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha\u202erole\u2028x'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that holds a percent sign and a space',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha 100%'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that is longer than a name of a file may be',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed(`alpha_${'x'.repeat(300)}`, { onCreate: script('1;\n') }),
      alphaRole(),
    ]),
  },
  {
    id: 'managed-objects pull: the names of Object.prototype',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('__proto__'),
      managed('constructor'),
      managed('toString'),
    ]),
  },
  {
    id: 'managed-objects pull: a string that holds a placeholder and an escaped one',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('alpha_role', {
        note: 'https://${HOST}/x and https://\\${HOST}/y',
        onCreate: script('const url = `https://${HOST}`;\n'),
      }),
    ]),
  },
  {
    id: 'managed-objects pull: a string that holds an ESV placeholder',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('alpha_role', {
        note: '&{esv.role.note}',
        onCreate: script('const x = "&{esv.role.script}";\n'),
      }),
    ]),
  },
  {
    id: 'managed-objects pull: scripts that are empty or not text',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('alpha_role', {
        onCreate: { type: 'text/javascript', source: '' },
        onUpdate: { type: 'text/javascript', source: 5 },
        onDelete: { type: 'text/javascript', file: 'already.js' },
        postCreate: { type: 'groovy/script', source: 'x' },
      }),
    ]),
  },
  {
    id: 'managed-objects pull: an actions member that is not an object',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha_role', { actions: 'none' })]),
  },
  {
    id: 'managed-objects pull: a property whose name is not a name of a file holds a hook',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('alpha_role', {
        schema: {
          properties: { 'a/b': { type: 'string', onStore: script('1;\n') } },
        },
      }),
    ]),
  },
  {
    id: 'managed-objects pull: the folder of a type exists already with a file that is not the type',
    args: ['pull', 'managed-objects', '-i', 'alpha_role'],
    files: {
      'managed-objects/alpha_role/notes.txt': 'keep\n',
      'managed-objects/alpha_role/alpha_role.json': '{"old": true}\n',
    },
  },
  {
    id: 'managed-objects pull: the file of a type is read-only',
    args: ['pull', 'managed-objects'],
    world: worldOf([alphaRole(), alphaGroup()]),
    files: { 'managed-objects/alpha_role/alpha_role.json': '{"old": true}\n' },
    chmod: { 'managed-objects/alpha_role/alpha_role.json': 0o444 },
  },
  {
    id: 'managed-objects pull: the file of a type is read-only, with --allow-failures',
    args: ['pull', 'managed-objects', '--allow-failures'],
    world: worldOf([alphaRole(), alphaGroup()]),
    files: { 'managed-objects/alpha_role/alpha_role.json': '{"old": true}\n' },
    chmod: { 'managed-objects/alpha_role/alpha_role.json': 0o444 },
  },
  {
    id: 'managed-objects pull: the folder of a type is a link that leads out of the tree',
    args: ['pull', 'managed-objects', '-i', 'alpha_role'],
    outside: { 'outside-role/keep.txt': 'keep\n' },
    links: { 'managed-objects/alpha_role': 'outside-role' },
  },
  {
    id: 'managed-objects pull: a working directory is named',
    args: ['pull', 'managed-objects', '-D', 'out/tree', '-i', 'alpha_role'],
  },
  {
    id: 'managed-objects pull: a name that is empty',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed(''), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that is one dot',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('.'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that holds a backslash',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha\\role'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that holds a question mark',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha?role'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that holds a hash',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha#role'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that starts with a semicolon',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed(';alpha'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that holds a semicolon after other characters',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed('alpha;role'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: a name that starts with a blank',
    args: ['pull', 'managed-objects'],
    world: worldOf([managed(' alpha'), alphaRole()]),
  },
  {
    id: 'managed-objects pull: the longest ending of the files of a type decides where its name is shortened, a hook of a property',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('a'.repeat(246), {
        schema: { properties: { k: { onStore: script('x();') } } },
      }),
    ]),
  },
  {
    id: 'managed-objects pull: the longest ending of the files of a type decides where its name is shortened, an action',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('a'.repeat(246), { actions: { k: script('x();') } }),
    ]),
  },
  {
    id: 'managed-objects pull: the longest ending of the files of a type decides where its name is shortened, the key with more bytes and fewer characters',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('a'.repeat(246), {
        ééé: script('x();'),
        aaaa: script('x();'),
      }),
    ]),
  },
  {
    id: 'managed-objects pull: a script whose source is a list of lines',
    args: ['pull', 'managed-objects'],
    world: worldOf([
      managed('alpha_role', {
        onCreate: {
          type: 'text/javascript',
          source: ['logger.info("one");', 'logger.info("two");'],
        },
      }),
    ]),
  },
  {
    id: 'managed-objects pull: the file of a type is a link that leads out of the tree',
    args: ['pull', 'managed-objects', '-i', 'alpha_role'],
    outside: { 'outside-role.json': 'keep\n' },
    links: {
      'managed-objects/alpha_role/alpha_role.json': 'outside-role.json',
    },
  },
  {
    id: 'managed-objects pull: a name with an escape character is asked for',
    args: ['pull', 'managed-objects', '-i', 'alpha\u001b[31mrole'],
  },
  {
    id: 'managed-objects pull: a name with an escape character and a bell is asked for',
    args: ['pull', 'managed-objects', '-i', 'alpha\u001b[2Krole\u0007'],
  },
  // --custom-relationships
  {
    id: 'managed-objects pull: with custom relationships',
    args: ['pull', 'managed-objects', '--custom-relationships'],
  },
  {
    id: 'managed-objects pull: with custom relationships, one type',
    args: [
      'pull',
      'managed-objects',
      '--custom-relationships',
      '-i',
      'alpha_user',
    ],
  },
  {
    id: 'managed-objects pull: with custom relationships, a type that has none',
    args: [
      'pull',
      'managed-objects',
      '--custom-relationships',
      '-i',
      'alpha_role',
    ],
  },
  {
    id: 'managed-objects pull: with custom relationships, a type that no type has',
    args: [
      'pull',
      'managed-objects',
      '--custom-relationships',
      '-i',
      'nothing',
    ],
  },
  {
    id: 'managed-objects pull: with custom relationships on ForgeOps',
    args: ['pull', 'managed-objects', '--custom-relationships'],
    deploy: 'forgeops',
  },
  {
    id: 'managed-objects pull: with custom relationships, no property is mapped',
    args: ['pull', 'managed-objects', '--custom-relationships'],
    world: {
      ...defaultWorld(),
      repoDs: { _id: 'repo.ds', resourceMapping: { genericMapping: {} } },
    },
  },
  {
    id: 'managed-objects pull: with custom relationships, the mapping has no resource mapping',
    args: ['pull', 'managed-objects', '--custom-relationships'],
    world: { ...defaultWorld(), repoDs: { _id: 'repo.ds' } },
  },
  {
    id: 'managed-objects pull: with custom relationships, the repository configuration is not there',
    args: ['pull', 'managed-objects', '--custom-relationships'],
    world: { ...defaultWorld(), repoDs: null },
  },
  {
    id: 'managed-objects pull: with custom relationships, the repository configuration cannot be read',
    args: ['pull', 'managed-objects', '--custom-relationships'],
    fake: {
      failRequests: [{ method: 'GET', path: '/openidm/config/repo.ds' }],
    },
  },
  {
    id: 'managed-objects pull: with custom relationships, the schema of a property cannot be read',
    args: ['pull', 'managed-objects', '--custom-relationships'],
    fake: {
      failRequests: [
        {
          method: 'GET',
          path: '/openidm/schema/managed/alpha_user/properties/reports',
        },
      ],
    },
  },
  {
    id: 'managed-objects pull: with custom relationships, the schema of a property cannot be read, with --allow-failures',
    args: [
      'pull',
      'managed-objects',
      '--custom-relationships',
      '--allow-failures',
    ],
    fake: {
      failRequests: [
        {
          method: 'GET',
          path: '/openidm/schema/managed/alpha_user/properties/reports',
        },
      ],
    },
  },
  {
    id: 'managed-objects pull: with custom relationships, the tenant has no schema API',
    args: ['pull', 'managed-objects', '--custom-relationships'],
    world: { ...defaultWorld(), schemas: false },
  },
  {
    id: 'managed-objects pull: with custom relationships, a property whose name holds a slash',
    args: [
      'pull',
      'managed-objects',
      '--custom-relationships',
      '-i',
      'alpha_user',
    ],
    world: worldOf(
      [
        managed('alpha_user', {
          schema: { properties: { 'a/b': { type: 'relationship' } } },
        }),
      ],
      {
        repoDs: {
          _id: 'repo.ds',
          resourceMapping: {
            genericMapping: {
              'managed/alpha_user': {
                properties: {
                  'a/b': {
                    type: 'reference',
                    ldapAttribute: 'fr-idm-reference-ab',
                  },
                },
              },
            },
          },
        },
        schemas: { alpha_user: { 'a/b': schemaOf('alpha_user', 'a/b', 'x') } },
      }
    ),
  },
  {
    id: 'managed-objects pull: with custom relationships, a type with scripts and a long name',
    args: ['pull', 'managed-objects', '--custom-relationships'],
    world: worldOf(
      [
        managed(`alpha_${'y'.repeat(250)}`, {
          onCreate: script('1;\n'),
          schema: { properties: { friend: { type: 'relationship' } } },
        }),
      ],
      {
        repoDs: {
          _id: 'repo.ds',
          resourceMapping: {
            genericMapping: {
              [`managed/alpha_${'y'.repeat(250)}`]: {
                properties: {
                  friend: {
                    type: 'reference',
                    ldapAttribute: 'fr-idm-reference-friend',
                  },
                },
              },
            },
          },
        },
        schemas: {
          [`alpha_${'y'.repeat(250)}`]: {
            friend: schemaOf('alpha_long', 'friend', 'x'),
          },
        },
      }
    ),
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: the whole folder replaces the configuration, one type is merged into it
// ---------------------------------------------------------------------------------------------------------------------------
const everything = {
  ...treeOf(alphaUser(), alphaRole()),
};
const withSchemas = {
  ...filesOf(alphaUser(), { schemas: userSchemas }),
  ...filesOf(alphaRole()),
};

/** The files of `everything` and a type `alpha_group` whose script `onCreate` is the file `file`, and the other files given. */
const groupWithScript = (file, more = {}) => ({
  ...everything,
  'managed-objects/alpha_group/alpha_group.json': json(
    managed('alpha_group', {
      onCreate: { type: 'text/javascript', file },
    })
  ),
  ...more,
});

/** The same, with the file in the hook of a property and not in a member of the type. */
const groupWithHook = (file) => ({
  ...everything,
  'managed-objects/alpha_group/alpha_group.json': json(
    managed('alpha_group', {
      schema: {
        order: ['_id', 'userName'],
        properties: {
          _id: { type: 'string', viewable: false },
          userName: {
            type: 'string',
            onStore: { type: 'text/javascript', file },
          },
        },
        required: [],
        type: 'object',
      },
    })
  ),
});

/** A type whose folder is named `schema`, as the folder of the custom relationship schemas of a type is. */
const schemaType = () =>
  managed('schema', { onCreate: script('logger.info("schema");\n') });
const withSchemaType = { ...everything, ...filesOf(schemaType()) };
const withoutItsScript = Object.fromEntries(
  Object.entries(withSchemaType).filter(
    ([file]) => !file.endsWith('schema.onCreate.js')
  )
);
const withBrokenSchemaType = {
  ...withSchemaType,
  'managed-objects/schema/schema.json': '{ not json',
};
/** The folder of the types holds that one type and no other: nothing else fails with it when it fails. */
const onlySchemaType = filesOf(schemaType());
const onlySchemaTypeBroken = {
  ...onlySchemaType,
  'managed-objects/schema/schema.json': '{ not json',
};
const onlySchemaTypeWithoutItsScript = Object.fromEntries(
  Object.entries(onlySchemaType).filter(
    ([file]) => !file.endsWith('schema.onCreate.js')
  )
);

add(
  {
    id: 'managed-objects push: the whole folder, the tenant holds a type that the folder lacks',
    args: ['push', 'managed-objects', '-y'],
    files: everything,
  },
  {
    id: 'managed-objects push: the whole folder, the tenant holds just these types',
    args: ['push', 'managed-objects', '-y'],
    world: worldOf([alphaUser(), alphaRole()]),
    files: everything,
  },
  {
    id: 'managed-objects push: the whole folder, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: everything,
  },
  {
    id: 'managed-objects push: the whole folder on ForgeOps',
    args: ['push', 'managed-objects', '-y'],
    deploy: 'forgeops',
    files: everything,
  },
  {
    id: 'managed-objects push: the configuration of the tenant holds members besides the types',
    args: ['push', 'managed-objects', '-y'],
    world: {
      ...defaultWorld(),
      managed: {
        _id: 'managed',
        _rev: '7',
        objects: [alphaRole(), alphaGroup()],
        note: 'kept by the tenant',
      },
    },
    files: everything,
  },
  {
    id: 'managed-objects push: one type',
    args: ['push', 'managed-objects', '-i', 'alpha_user'],
    files: everything,
  },
  {
    id: 'managed-objects push: one type by -n',
    args: ['push', 'managed-objects', '-n', 'alpha_role'],
    files: everything,
  },
  {
    id: 'managed-objects push: one type that the tenant does not hold yet',
    args: ['push', 'managed-objects', '-i', 'alpha_user'],
    world: worldOf([alphaRole(), alphaGroup()]),
    files: everything,
  },
  {
    id: 'managed-objects push: one type on ForgeOps',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    deploy: 'forgeops',
    files: everything,
  },
  {
    id: 'managed-objects push: one type, the configuration holds members besides the types',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    world: {
      ...defaultWorld(),
      managed: {
        _id: 'managed',
        _rev: '7',
        objects: [alphaRole(), alphaGroup()],
        note: 'kept by the tenant',
      },
    },
    files: everything,
  },
  {
    id: 'managed-objects push: one type, the folder lacks it',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: everything,
  },
  {
    id: 'managed-objects push: one type, the folder of the types is not there',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
  },
  {
    id: 'managed-objects push: one type, the folder lacks it, with --allow-failures',
    args: ['push', 'managed-objects', '-i', 'alpha_group', '--allow-failures'],
    files: everything,
  },
  {
    id: 'managed-objects push: the folder of the types is not there',
    args: ['push', 'managed-objects', '-y'],
  },
  {
    id: 'managed-objects push: the folder of the types is empty',
    args: ['push', 'managed-objects', '-y'],
    dirs: ['managed-objects'],
  },
  {
    id: 'managed-objects push: one type, the folder of the types is empty',
    args: ['push', 'managed-objects', '-i', 'alpha_user'],
    dirs: ['managed-objects'],
  },
  {
    id: 'managed-objects push: the folder of the types holds a file only',
    args: ['push', 'managed-objects', '-y'],
    files: { 'managed-objects/notes.txt': 'keep\n' },
  },
  {
    id: 'managed-objects push: the folder of a type holds no file of the type',
    args: ['push', 'managed-objects', '-y'],
    files: { ...everything, 'managed-objects/alpha_empty/notes.txt': 'x\n' },
  },
  {
    id: 'managed-objects push: one type, another folder of the types holds no file of the type',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    files: { ...everything, 'managed-objects/alpha_empty/notes.txt': 'x\n' },
  },
  {
    id: 'managed-objects push: one type, another folder of the types holds no file of the type, with --allow-failures',
    args: ['push', 'managed-objects', '-i', 'alpha_role', '--allow-failures'],
    files: { ...everything, 'managed-objects/alpha_empty/notes.txt': 'x\n' },
  },
  {
    id: 'managed-objects push: one type, the file of another type cannot be read',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    files: everything,
    dirs: ['managed-objects/alpha_group/alpha_group.json'],
  },
  {
    id: 'managed-objects push: the whole folder, the file of a type cannot be read',
    args: ['push', 'managed-objects', '-y'],
    files: everything,
    dirs: ['managed-objects/alpha_group/alpha_group.json'],
  },
  {
    id: 'managed-objects push: one type that the folder lacks, another folder of the types holds no file of the type',
    args: ['push', 'managed-objects', '-i', 'alpha_nothing'],
    files: { ...everything, 'managed-objects/alpha_empty/notes.txt': 'x\n' },
  },
  {
    id: 'managed-objects push: one type, a folder of the types is empty',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    files: { ...everything },
    dirs: ['managed-objects/alpha_empty'],
  },
  {
    id: 'managed-objects push: a name with an escape character is named',
    args: ['push', 'managed-objects', '-i', 'alpha\u001b[2Krole\u0007'],
    files: everything,
  },
  {
    id: 'managed-objects push: a name with a right-to-left override is named',
    args: ['push', 'managed-objects', '-i', 'alpha\u202erole'],
    files: everything,
  },
  {
    id: 'managed-objects push: a file of a type is not JSON, the whole folder',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': '{ not json',
    },
  },
  {
    id: 'managed-objects push: a file of a type is not JSON, the whole folder, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': '{ not json',
    },
  },
  {
    id: 'managed-objects push: a file of a type is not JSON, one other type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': '{ not json',
    },
  },
  {
    id: 'managed-objects push: a file of a type is not JSON, that type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': '{ not json',
    },
  },
  {
    id: 'managed-objects push: a file of a type holds a list',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': '[]\n',
    },
  },
  {
    id: 'managed-objects push: a file of a type holds no name',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json({ schema: {} }),
    },
  },
  {
    id: 'managed-objects push: a file of a type holds a name that the folder does not have',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_other')
      ),
    },
  },
  {
    id: 'managed-objects push: one type, its file holds a name that its folder does not have',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_other')
      ),
    },
  },
  {
    id: 'managed-objects push: two folders hold one name',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_copy/alpha_copy.json': json(managed('alpha_role')),
    },
  },
  {
    id: 'managed-objects push: two folders hold one name, that name is named',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    files: {
      ...everything,
      'managed-objects/alpha_copy/alpha_copy.json': json(managed('alpha_role')),
    },
  },
  {
    id: 'managed-objects push: two folders hold one name, another name is named',
    args: ['push', 'managed-objects', '-i', 'alpha_user'],
    files: {
      ...everything,
      'managed-objects/alpha_copy/alpha_copy.json': json(managed('alpha_role')),
    },
  },
  {
    id: 'managed-objects push: a name that holds a slash',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_slash/alpha_slash.json': json(
        managed('alpha/slash')
      ),
    },
  },
  {
    id: 'managed-objects push: the names of Object.prototype',
    args: ['push', 'managed-objects', '-y'],
    files: {
      'managed-objects/__proto__/__proto__.json': json(managed('__proto__')),
      'managed-objects/constructor/constructor.json': json(
        managed('constructor')
      ),
      'managed-objects/toString/toString.json': json(managed('toString')),
    },
  },
  {
    id: 'managed-objects push: a folder whose name holds a control character',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha\u001b[2Kx/alpha\u001b[2Kx.json': json(
        managed('alpha_esc')
      ),
    },
  },
  {
    id: 'managed-objects push: a type whose name is longer than a name of a file may be, in a folder of a shortened name, the whole folder',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      ...filesOf(longType(), {
        folder: LONG_FOLDER,
        schemas: { friend: schemaOf('alpha_long', 'friend', 'x') },
      }),
    },
  },
  {
    id: 'managed-objects push: a type whose name is longer than a name of a file may be, one type by its whole name',
    args: ['push', 'managed-objects', '-i', LONG_NAME],
    files: {
      ...everything,
      ...filesOf(longType(), { folder: LONG_FOLDER }),
    },
  },
  {
    id: 'managed-objects push: a script that is a file of the folder, in a member, an action and a hook',
    args: ['push', 'managed-objects', '-i', 'alpha_user'],
    files: everything,
  },
  {
    id: 'managed-objects push: a script file that is not there',
    args: ['push', 'managed-objects', '-y'],
    files: Object.fromEntries(
      Object.entries(everything).filter(
        ([file]) => !file.endsWith('alpha_user.onCreate.js')
      )
    ),
  },
  {
    id: 'managed-objects push: a script file that is not there, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: Object.fromEntries(
      Object.entries(everything).filter(
        ([file]) => !file.endsWith('alpha_user.onCreate.js')
      )
    ),
  },
  {
    id: 'managed-objects push: a script that names a file with a path',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_group', {
          onCreate: { type: 'text/javascript', file: 'scripts/create.js' },
        })
      ),
      'managed-objects/alpha_group/scripts/create.js': 'return 1;\n',
    },
  },
  {
    id: 'managed-objects push: a script that names a file outside of the folder',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_group', {
          onCreate: { type: 'text/javascript', file: '../../outside.js' },
        })
      ),
    },
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script that names a file by an absolute path',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_group', {
          onCreate: { type: 'text/javascript', file: '/etc/hosts' },
        })
      ),
    },
  },
  {
    id: 'managed-objects push: a script that names a file outside of the folder, that type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: groupWithScript('../../outside.js'),
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script that names a file outside of the folder, another type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    files: groupWithScript('../../outside.js'),
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script that names a file outside of the folder, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: groupWithScript('../../outside.js'),
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script that names the file of another type by a path that goes up',
    args: ['push', 'managed-objects', '-y'],
    files: groupWithScript('../alpha_role/alpha_role.onDelete.js'),
  },
  {
    id: 'managed-objects push: a script that names a file outside of the folder by a backslash',
    args: ['push', 'managed-objects', '-y'],
    files: groupWithScript('..\\..\\outside.js'),
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script that names a file outside of the folder by a backslash, that type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: groupWithScript('..\\..\\outside.js'),
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script that names a file by a drive letter',
    args: ['push', 'managed-objects', '-y'],
    files: groupWithScript('C:\\outside.js'),
  },
  {
    id: 'managed-objects push: a script that names a file by a drive letter, that type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: groupWithScript('C:\\outside.js'),
  },
  {
    id: 'managed-objects push: a script that names a file by an absolute path, that type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: groupWithScript('/etc/hosts'),
  },
  {
    id: 'managed-objects push: a script that names a file that holds a control character',
    args: ['push', 'managed-objects', '-y'],
    files: groupWithScript('create\u001b[2K.js'),
  },
  {
    id: 'managed-objects push: the hook of a property names a file outside of the folder',
    args: ['push', 'managed-objects', '-y'],
    files: groupWithHook('../../../etc/passwd'),
  },
  {
    id: 'managed-objects push: the hook of a property names a file outside of the folder, that type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: groupWithHook('../../../etc/passwd'),
  },
  {
    id: 'managed-objects push: the script of an action names a file outside of the folder',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_group', {
          actions: {
            sendMail: { type: 'text/javascript', file: '../../outside.js' },
          },
        })
      ),
    },
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script in a list of the type names a file outside of the folder',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_group', {
          onCreate: [{ type: 'text/javascript', file: '../../outside.js' }],
        })
      ),
    },
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script in a list of the type names a file outside of the folder, that type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_group'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_group', {
          onCreate: [{ type: 'text/javascript', file: '../../outside.js' }],
        })
      ),
    },
    outside: { 'outside.js': 'return "outside";\n' },
  },
  {
    id: 'managed-objects push: a script that names a file of its own folder, with a dot and a slash',
    args: ['push', 'managed-objects', '-y'],
    files: groupWithScript('./scripts/create.js', {
      'managed-objects/alpha_group/scripts/create.js': 'return 1;\n',
    }),
  },
  {
    id: 'managed-objects push: a script that holds its source and a file',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_group/alpha_group.json': json(
        managed('alpha_group', {
          onCreate: {
            type: 'text/javascript',
            source: 'inline();',
            file: 'create.js',
          },
        })
      ),
      'managed-objects/alpha_group/create.js': 'fromfile();\n',
    },
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, the whole folder',
    args: ['push', 'managed-objects', '-y'],
    files: withSchemaType,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, that type is named',
    args: ['push', 'managed-objects', '-i', 'schema'],
    files: withSchemaType,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its file is not JSON, the whole folder',
    args: ['push', 'managed-objects', '-y'],
    files: withBrokenSchemaType,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its file is not JSON, the whole folder, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: withBrokenSchemaType,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its file is not JSON, that type is named',
    args: ['push', 'managed-objects', '-i', 'schema'],
    files: withBrokenSchemaType,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its file is not JSON, that type is named, with --allow-failures',
    exit: 1,
    args: ['push', 'managed-objects', '-i', 'schema', '--allow-failures'],
    files: withBrokenSchemaType,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its file is not JSON, another type is named',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    files: withBrokenSchemaType,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema is the only type, its file is not JSON, the whole folder',
    args: ['push', 'managed-objects', '-y'],
    files: onlySchemaTypeBroken,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema is the only type, its file is not JSON, the whole folder, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: onlySchemaTypeBroken,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema is the only type, its script file is not there, the whole folder',
    args: ['push', 'managed-objects', '-y'],
    files: onlySchemaTypeWithoutItsScript,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema is the only type, its script file is not there, the whole folder, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: onlySchemaTypeWithoutItsScript,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its script file is not there, the whole folder',
    args: ['push', 'managed-objects', '-y'],
    files: withoutItsScript,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its script file is not there, the whole folder, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: withoutItsScript,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its script file is not there, that type is named',
    args: ['push', 'managed-objects', '-i', 'schema'],
    files: withoutItsScript,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, its script file is not there, that type is named, with --allow-failures',
    exit: 1,
    args: ['push', 'managed-objects', '-i', 'schema', '--allow-failures'],
    files: withoutItsScript,
  },
  {
    id: 'managed-objects push: a type whose folder is named schema, a schema file of it is not JSON, that type is named, with --allow-failures',
    exit: 1,
    args: ['push', 'managed-objects', '-i', 'schema', '--allow-failures'],
    files: {
      ...withSchemaType,
      'managed-objects/schema/schema/schema.schema.manager.json': '{ not json',
    },
  },
  {
    id: 'managed-objects push: a type whose name ends in schema is the only type, its script file is not there, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: Object.fromEntries(
      Object.entries(
        filesOf(
          managed('alpha_schema', { onCreate: script('logger.info("x");\n') })
        )
      ).filter(([file]) => !file.endsWith('alpha_schema.onCreate.js'))
    ),
  },
  {
    id: 'managed-objects push: the custom relationship schemas of every type',
    args: ['push', 'managed-objects', '-y'],
    files: withSchemas,
  },
  {
    id: 'managed-objects push: the custom relationship schemas of one type',
    args: ['push', 'managed-objects', '-i', 'alpha_user'],
    files: withSchemas,
  },
  {
    id: 'managed-objects push: the custom relationship schemas of a type that is not named',
    args: ['push', 'managed-objects', '-i', 'alpha_role'],
    files: withSchemas,
  },
  {
    id: 'managed-objects push: a schema file is not JSON',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...withSchemas,
      'managed-objects/alpha_user/schema/alpha_user.schema.manager.json':
        '{ not json',
    },
  },
  {
    id: 'managed-objects push: a schema file is not JSON, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: {
      ...withSchemas,
      'managed-objects/alpha_user/schema/alpha_user.schema.manager.json':
        '{ not json',
    },
  },
  {
    id: 'managed-objects push: a schema file is not JSON, one type, with --allow-failures',
    exit: 1,
    args: ['push', 'managed-objects', '-i', 'alpha_user', '--allow-failures'],
    files: {
      ...withSchemas,
      'managed-objects/alpha_user/schema/alpha_user.schema.manager.json':
        '{ not json',
    },
  },
  {
    id: 'managed-objects push: a schema file holds a list',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...withSchemas,
      'managed-objects/alpha_user/schema/alpha_user.schema.manager.json':
        '[]\n',
    },
  },
  {
    id: 'managed-objects push: a schema file of a property whose name holds a slash',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...withSchemas,
      'managed-objects/alpha_user/schema/alpha_user.schema.a%2Fb.json': json(
        schemaOf('alpha_user', 'a/b', 'x')
      ),
    },
  },
  {
    id: 'managed-objects push: a schema file of a property that the type does not have',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...withSchemas,
      'managed-objects/alpha_user/schema/alpha_user.schema.unknown.json': json(
        schemaOf('alpha_user', 'unknown', 'x')
      ),
    },
  },
  {
    id: 'managed-objects push: files in the schema folder that are not schema files',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...withSchemas,
      'managed-objects/alpha_user/schema/notes.txt': 'x\n',
      'managed-objects/alpha_user/schema/alpha_user.schema.manager.json.bak':
        '{}\n',
      'managed-objects/alpha_user/schema/other.schema.manager.json': '{}\n',
      'managed-objects/alpha_user/schema/sub/alpha_user.schema.deep.json':
        '{}\n',
    },
  },
  {
    id: 'managed-objects push: a schema folder next to a type that holds no schema',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      'managed-objects/alpha_role/schema/notes.txt': 'x\n',
    },
  },
  {
    id: 'managed-objects push: the write of a schema cannot be done',
    args: ['push', 'managed-objects', '-y'],
    files: withSchemas,
    fake: {
      failRequests: [
        {
          method: 'PUT',
          path: '/openidm/schema/managed/alpha_user/properties/reports',
        },
      ],
    },
  },
  {
    id: 'managed-objects push: the write of a schema cannot be done, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: withSchemas,
    fake: {
      failRequests: [
        {
          method: 'PUT',
          path: '/openidm/schema/managed/alpha_user/properties/reports',
        },
      ],
    },
  },
  {
    // the first schema file in the order of the library is the one that fails: a count of the folders that is one too large misses it
    id: 'managed-objects push: the write of a schema cannot be done, with --allow-failures, a file lies next to the folders of the types',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: { ...withSchemas, 'managed-objects/notes.txt': 'keep\n' },
    fake: {
      failRequests: [
        {
          method: 'PUT',
          path: '/openidm/schema/managed/alpha_user/properties/manager',
        },
      ],
    },
  },
  {
    id: 'managed-objects push: the tenant has no schema API',
    args: ['push', 'managed-objects', '-y'],
    world: { ...defaultWorld(), schemas: false },
    files: withSchemas,
  },
  {
    id: 'managed-objects push: the write of the configuration cannot be done',
    args: ['push', 'managed-objects', '-y'],
    files: withSchemas,
    fake: {
      failRequests: [{ method: 'PUT', path: '/openidm/config/managed' }],
    },
  },
  {
    id: 'managed-objects push: the write of the configuration cannot be done, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: withSchemas,
    fake: {
      failRequests: [{ method: 'PUT', path: '/openidm/config/managed' }],
    },
  },
  {
    id: 'managed-objects push: the write of the configuration cannot be done, one type, with --allow-failures',
    exit: 1,
    args: ['push', 'managed-objects', '-i', 'alpha_user', '--allow-failures'],
    files: withSchemas,
    fake: {
      failRequests: [{ method: 'PUT', path: '/openidm/config/managed' }],
    },
  },
  {
    id: 'managed-objects push: the write of the configuration cannot be done, one type',
    args: ['push', 'managed-objects', '-i', 'alpha_user'],
    files: withSchemas,
    fake: {
      failRequests: [{ method: 'PUT', path: '/openidm/config/managed' }],
    },
  },
  {
    id: 'managed-objects push: the configuration cannot be read, one type',
    args: ['push', 'managed-objects', '-i', 'alpha_user'],
    files: withSchemas,
    fake: {
      failRequests: [{ method: 'GET', path: '/openidm/config/managed' }],
    },
  },
  {
    id: 'managed-objects push: the system types',
    args: ['push', 'managed-objects', '-y'],
    files: treeOf(alphaRole(), teamMember(), svcAcct()),
  },
  {
    id: 'managed-objects push: one system type',
    args: ['push', 'managed-objects', '-i', 'teammember'],
    files: treeOf(alphaRole(), teamMember(), svcAcct()),
  },
  {
    id: 'managed-objects push: a placeholder that a value fills',
    args: ['push', 'managed-objects', '-y', '-E', 'HOST=zion.example.com'],
    files: {
      ...everything,
      ...filesOf(
        managed('alpha_group', {
          note: 'https://${HOST}/x',
          onCreate: script('const url = "https://${HOST}";\n'),
        })
      ),
    },
  },
  {
    id: 'managed-objects push: a placeholder that no value fills',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      ...filesOf(managed('alpha_group', { note: 'https://${HOST}/x' })),
    },
  },
  {
    id: 'managed-objects push: an escaped placeholder',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      ...filesOf(managed('alpha_group', { note: 'https://\\\\${HOST}/x' })),
    },
  },
  {
    id: 'managed-objects push: an ESV placeholder that the tenant does not have',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      ...filesOf(managed('alpha_group', { note: '&{esv.group.note}' })),
    },
    fake: { variables: [], secrets: [] },
  },
  {
    id: 'managed-objects push: an ESV placeholder that the tenant does not have, with --allow-failures',
    args: ['push', 'managed-objects', '-y', '--allow-failures'],
    files: {
      ...everything,
      ...filesOf(managed('alpha_group', { note: '&{esv.group.note}' })),
    },
    fake: { variables: [], secrets: [] },
  },
  {
    id: 'managed-objects push: an ESV placeholder that the tenant does not have, the override is given',
    args: ['push', 'managed-objects', '-y', '--allow-unresolved-esv'],
    files: {
      ...everything,
      ...filesOf(managed('alpha_group', { note: '&{esv.group.note}' })),
    },
    fake: { variables: [], secrets: [] },
  },
  {
    id: 'managed-objects push: an ESV placeholder that the tenant has',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...everything,
      ...filesOf(managed('alpha_group', { note: '&{esv.group.note}' })),
    },
    fake: { variables: ['esv-group-note'], secrets: [] },
  },
  {
    id: 'managed-objects push: an ESV placeholder in the text of a script and in a schema file',
    args: ['push', 'managed-objects', '-y'],
    files: {
      ...filesOf(alphaUser(), {
        schemas: {
          manager: {
            ...schemaOf('alpha_user', 'manager', 'x'),
            description: '&{esv.schema.text}',
          },
        },
      }),
      ...filesOf(
        managed('alpha_group', { onCreate: script('"&{esv.group.script}";\n') })
      ),
    },
    fake: { variables: [], secrets: [] },
  },
  {
    id: 'managed-objects push: a folder of the types that is a link that leads out of the tree',
    args: ['push', 'managed-objects', '-y'],
    outside: {
      'outside-types/alpha_role/alpha_role.json': json(alphaRole()),
    },
    links: { 'managed-objects': 'outside-types' },
  },
  {
    id: 'managed-objects push: the folder of a type is a link that leads out of the tree',
    args: ['push', 'managed-objects', '-y'],
    files: { ...treeOf(alphaRole()) },
    outside: {
      'outside-group/alpha_group.json': json(alphaGroup()),
    },
    links: { 'managed-objects/alpha_group': 'outside-group' },
  },
  {
    id: 'managed-objects push: a working directory is named',
    args: ['push', 'managed-objects', '-D', 'in/tree', '-i', 'alpha_role'],
    files: Object.fromEntries(
      Object.entries(everything).map(([file, text]) => [
        `in/tree/${file}`,
        text,
      ])
    ),
  }
);

defineTypeTable(
  'config pull and push of the managed objects against a fake tenant',
  SCENARIOS,
  (scenario, forgeops) => {
    const world = scenario.world ?? defaultWorld();
    const realms = forgeops ? ['/', ...REALMS] : REALMS;
    return {
      realms,
      idmEntities: {
        managed: structuredClone(world.managed),
        ...(world.repoDs ? { 'repo.ds': structuredClone(world.repoDs) } : {}),
      },
      ...(world.schemas === false
        ? {}
        : { idmSchemaProperties: structuredClone(world.schemas ?? {}) }),
    };
  }
);
