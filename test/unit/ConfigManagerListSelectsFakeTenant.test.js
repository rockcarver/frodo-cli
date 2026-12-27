import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * What `-i` and `-n` name in `frodo config pull|push` of the custom nodes, endpoints, schedules, locales, internal roles and
 * email templates, where the selector of the library's file-set functions and the narrowing that the command line used to do
 * can differ: a neighbour that cannot be read, a placeholder that makes the id or the name, two files or two objects of one
 * id or name, a folder of the type that is a file. The other rows of these types are in
 * `ConfigManagerObjectFoldersFakeTenant.test.js`, `ConfigManagerLocalesFakeTenant.test.js` and
 * `ConfigManagerSmallTypesFakeTenant.test.js`. Recorded first on the code that narrowed the files itself; a row that changed
 * after is a difference that `MIGRATION.md` names.
 *
 * No tenant, no secrets, no master key, no terminal; a temporary HOME and working directory. Skipped on Windows.
 */

const json = (value) => `${JSON.stringify(value)}\n`;

/** The id of a custom node: `<name>-1`. */
const nodeId = (name) => `${name}-1`;

/** A custom node as the tenant holds it. */
const node = (name, extra = {}) => ({
  _id: nodeId(name),
  displayName: name,
  script: `// ${name}\n`,
  ...extra,
});

/** The folders of some custom nodes, endpoints or schedules of a push; `text` replaces the JSON of a folder. */
const folders = (word, names, texts = {}) =>
  Object.fromEntries(
    names.flatMap((name) => {
      const base = `${word === 'nodes' ? 'custom-nodes/nodes' : word}/${name}`;
      const object = {
        nodes: {
          _id: nodeId(name),
          displayName: name,
          script: { file: `${name}.js` },
        },
        endpoints: {
          _id: `endpoint/${name}`,
          type: 'text/javascript',
          file: `${name}.js`,
        },
        schedules: {
          _id: `schedule/${name}`,
          invokeService: 'script',
          invokeContext: {
            script: { type: 'text/javascript', file: `${name}.js` },
          },
        },
        'email-templates': {
          _id: `emailTemplate/${name}`,
          subject: { en: name },
        },
      }[word];
      return [
        [`${base}/${name}.json`, texts[name] ?? json(object)],
        ...(word === 'email-templates'
          ? []
          : [[`${base}/${name}.js`, `// ${name}\n`]]),
      ];
    })
  );

/** A JSON text that writes a member name twice: `JSON.parse` keeps the last one, the library refuses the file. */
const twice = (id) => `{ "_id": "${id}", "a": 1, "a": 2 }\n`;

/** The file of a locale of a push. */
const locale = (name, text) => ({
  [`locales/${name}.json`]: text ?? json({ _id: `uilocale/${name}` }),
});

/** The file of an internal role of a push; the file is named `file`. */
const role = (file, text) => ({ [`internal-roles/${file}.json`]: text });
const roleText = (id, name) => json({ _id: id, name, privileges: [] });
/** A role that the tenant holds, with a privilege. */
const held = (id, name) => ({
  _id: id,
  name,
  privileges: [{ path: 'managed/alpha_user', permissions: ['VIEW'] }],
});

const push = (id, type, args, files, more = {}) => ({
  id,
  args: ['push', type, ...args],
  files,
  ...more,
});
const pull = (id, type, args, world, more = {}) => ({
  id,
  args: ['pull', type, ...args],
  world,
  ...more,
});

const SCENARIOS = [
  // custom nodes
  pull(
    'nodes pull: -i of the node that keeps the folder name of another one',
    'nodes',
    ['-i', 'a-1'],
    [node('a', { displayName: 'Twin' }), node('b', { displayName: 'Twin' })]
  ),
  pull(
    'nodes pull: -n of a node that the library refuses, --allow-failures',
    'nodes',
    ['-n', 'Bad', '--allow-failures'],
    [node('${ZION}', { displayName: 'Bad' }), node('Good')]
  ),
  pull(
    'nodes pull: -i of a node that the library refuses, --allow-failures',
    'nodes',
    ['-i', '${ZION}-1', '--allow-failures'],
    [node('${ZION}', { displayName: 'Bad' }), node('Good')],
    { exit: 1 }
  ),
  push(
    'nodes push: -n beside a folder that writes a member name twice',
    'nodes',
    ['-n', 'zion'],
    folders('nodes', ['zion', 'oracle'], { oracle: twice('oracle-1') })
  ),
  push(
    'nodes push: -i, the named node writes a member name twice',
    'nodes',
    ['-i', 'zion-1'],
    folders('nodes', ['zion', 'oracle'], { zion: twice('zion-1') })
  ),
  // endpoints
  push(
    'endpoints push: -i beside a folder that writes a member name twice',
    'endpoints',
    ['-i', 'zion'],
    folders('endpoints', ['zion', 'oracle'], {
      oracle: twice('endpoint/oracle'),
    })
  ),
  push(
    'endpoints push: -i beside a folder with a placeholder in a member name',
    'endpoints',
    ['-i', 'zion', '-E', 'KEY=k'],
    folders('endpoints', ['zion', 'oracle'], {
      oracle: '{ "_id": "endpoint/oracle", "${KEY}": 1 }\n',
    })
  ),
  push(
    'endpoints push: -i that no folder holds, a broken file beside it, --allow-failures',
    'endpoints',
    ['-i', 'none', '--allow-failures'],
    folders('endpoints', ['zion'], { zion: 'not json\n' }),
    { exit: 1 }
  ),
  pull(
    'endpoints pull: -i, the folder of the type is a file',
    'endpoints',
    ['-i', 'zion'],
    [
      {
        _id: 'endpoint/zion',
        type: 'text/javascript',
        source: '1',
      },
    ],
    { files: { endpoints: 'in the way\n' } }
  ),
  // schedules
  push(
    'schedules push: -i, the named schedule writes a member name twice',
    'schedules',
    ['-i', 'zion'],
    folders('schedules', ['zion', 'oracle'], {
      zion: twice('schedule/zion'),
    })
  ),
  push(
    'schedules push: -i beside a folder that writes a member name twice',
    'schedules',
    ['-i', 'zion'],
    folders('schedules', ['zion', 'oracle'], {
      oracle: twice('schedule/oracle'),
    })
  ),
  push(
    'schedules push: -i that the filename filter leaves out, a broken file beside it',
    'schedules',
    ['-i', 'zion', '--filename-filter', '~nothing'],
    folders('schedules', ['zion', 'oracle'], { oracle: 'not json\n' })
  ),
  // email templates
  push(
    'email-templates push: -i, two folders that hold the named id',
    'email-templates',
    ['-i', 'zion'],
    folders('email-templates', ['zion', 'copy'], {
      copy: json({ _id: 'emailTemplate/zion' }),
    })
  ),
  push(
    'email-templates push: -i beside a folder that writes a member name twice',
    'email-templates',
    ['-i', 'zion'],
    folders('email-templates', ['zion', 'oracle'], {
      oracle: twice('emailTemplate/oracle'),
    })
  ),
  // locales
  push(
    'locales push: -n, the file of another locale is JSON only once -E has filled it',
    'locales',
    ['-n', 'fr', '-E', 'NUM=1'],
    {
      ...locale('fr'),
      ...locale('ko', '{ "_id": "uilocale/ko", "n": ${NUM} }\n'),
    }
  ),
  push(
    'locales push: -n, the named file is JSON only once -E has filled it',
    'locales',
    ['-n', 'fr', '-E', 'NUM=1'],
    locale('fr', '{ "_id": "uilocale/fr", "n": ${NUM} }\n')
  ),
  push(
    'locales push: -n, a file whose _id a placeholder fills to the named locale',
    'locales',
    ['-n', 'fr', '-E', 'LANG_NAME=fr'],
    locale('x', json({ _id: 'uilocale/${LANG_NAME}' }))
  ),
  push(
    'locales push: -n, the named file and a second file that a placeholder fills to the same locale',
    'locales',
    ['-n', 'fr', '-E', 'LANG_NAME=fr'],
    {
      ...locale('a', json({ _id: 'uilocale/${LANG_NAME}', from: 'a' })),
      ...locale('fr'),
    }
  ),
  push(
    'locales push: -n beside a file that writes a member name twice',
    'locales',
    ['-n', 'fr'],
    { ...locale('fr'), ...locale('ko', twice('uilocale/ko')) }
  ),
  pull(
    'locales pull: -n, the folder locales is a file',
    'locales',
    ['-n', 'fr'],
    [{ _id: 'uilocale/fr' }],
    { files: { locales: 'in the way\n' } }
  ),
  // internal roles
  push(
    'internal-roles push: -n, the file of another role is JSON only once -E has filled it',
    'internal-roles',
    ['-n', 'zion', '-E', 'NUM=1'],
    {
      ...role('zion', roleText('a1', 'zion')),
      ...role(
        'oracle',
        '{ "_id": "b2", "name": "oracle", "privileges": [], "n": ${NUM} }\n'
      ),
    }
  ),
  push(
    'internal-roles push: -i, the named file is JSON only once -E has filled it',
    'internal-roles',
    ['-i', 'a1', '-E', 'NUM=1'],
    role(
      'zion',
      '{ "_id": "a1", "name": "zion", "privileges": [], "n": ${NUM} }\n'
    )
  ),
  push(
    'internal-roles push: -n, a file whose name a placeholder fills to the named role',
    'internal-roles',
    ['-n', 'zion', '-E', 'ROLE=zion'],
    role('x', roleText('a1', '${ROLE}'))
  ),
  pull(
    'internal-roles pull: -i of the role that keeps the name of another one',
    'internal-roles',
    ['-i', 'a1'],
    [held('a1', 'zion'), held('b2', 'zion')]
  ),
  pull(
    'internal-roles pull: -n, a second role of that name that the library refuses',
    'internal-roles',
    ['-n', 'zion'],
    [held('a1', 'zion'), held('b/2', 'zion')]
  ),
  pull(
    'internal-roles pull: -n, two roles of that name without privileges',
    'internal-roles',
    ['-n', 'zion'],
    [
      { _id: 'a1', name: 'zion', privileges: [] },
      { _id: 'b2', name: 'zion' },
    ]
  ),
  pull(
    'internal-roles pull: -n, the folder internal-roles is a file',
    'internal-roles',
    ['-n', 'zion'],
    [held('a1', 'zion')],
    { files: { 'internal-roles': 'in the way\n' } }
  ),
];

/** The tenant of a scenario: the custom nodes, the internal roles, or the configuration objects of IDM. */
function fakeOf(scenario) {
  const [, type] = scenario.args;
  const world = scenario.world ?? [];
  if (type === 'internal-roles') return { internalRoles: world };
  if (type !== 'nodes') {
    return {
      acceptWrites: true,
      idmEntities: Object.fromEntries(
        world.map((object) => [object._id, object])
      ),
    };
  }
  return {
    acceptWrites: true,
    answerRequests: [
      {
        method: 'GET',
        path: '/json/node-designer/node-type',
        body: {
          result: world,
          resultCount: world.length,
          pagedResultsCookie: null,
          totalPagedResultsPolicy: 'EXACT',
          totalPagedResults: world.length,
          remainingPagedResults: -1,
        },
      },
    ],
  };
}

defineTypeTable(
  'what -i and -n name in config pull and push of the list types, against a fake tenant',
  SCENARIOS,
  fakeOf
);
