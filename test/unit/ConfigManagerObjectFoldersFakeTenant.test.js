import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The types of the configuration whose objects each have a folder of their own, driven as the real CLI of this checkout
 * against a fake tenant (test/utils/FakeAm.mjs, in a separate process) through the real library: `config pull|push` of
 * `nodes` (the custom nodes), `endpoints`, `schedules` and `email-templates`. Every scenario is one run of one command. What a
 * run did is pinned as a snapshot in two parts: the exit code, the requests that reached the tenant (login left out, sorted,
 * with the body of a write) and the files below the working directory; and, apart, what the command printed, on the standard
 * output and on the standard error. The first part is the proof that a move of a type onto the library's file-set functions
 * changes nothing that the tenant or the tree can see: a row of it that changes in a commit is a change of behaviour, and the
 * commit says why. The second part moves where the library says a thing in its own words.
 *
 * The requests are sorted because the order in which a push reads the folders of a type was the order of the file system
 * (`readdirSync`), which no file system promises; and the lines of a row that fails for more than one object are sorted for the
 * same reason (`sortOutput`). Nothing else is normalised.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of these types were used
 * (the base commit of the pull request that added this file), with the library 5.0.0-70. The rows of `email-templates` were
 * recorded again when that type moved onto the file-set functions (https://github.com/rockcarver/frodo-cli/pull/1670): 25 of
 * its 49 rows differ, 6 of them in what the tenant or the tree saw and 19 in the words only, each with its cause in the
 * description of that pull request. No tenant, no secret, no master key,
 * no terminal; a temporary HOME and working directory keep it away from real profiles and files. Skipped on Windows: the
 * CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** The requests that are the login and not the command. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** An id of a custom node as the node designer makes one: a made-up uuid and `-1`. */
const nodeIdOf = (name) =>
  `${Buffer.from(name).toString('hex').padEnd(32, '0').slice(0, 32)}-1`;

/**
 * What differs between the four types: the folder, the names of the objects of the tenant, an object as the tenant holds it
 * and as a folder holds it, the place of the reference to the script, and how the type is named in a command.
 * `tenant(name, extra)` is the object of the tenant, `disk(name, extra, reference)` its JSON file with a reference to the
 * text file, `texts(name, text)` the text files of the folder, and `select(name)` the arguments that name one object.
 */
const SCRIPT_TEXT = (name) => `// ${name}\nreturn { name: '${name}' };\n`;

const SPECS = {
  nodes: {
    word: 'nodes',
    folder: 'custom-nodes/nodes',
    names: ['Zion Check', 'Matrix Check', 'Oracle Check'],
    idOf: nodeIdOf,
    tenant: (name, extra = {}) => ({
      _id: nodeIdOf(name),
      displayName: name,
      serviceName: nodeIdOf(name).replace(/-1$/, ''),
      _rev: '00000000-0000-0000-0000-000000000001',
      description: `the node ${name}`,
      outcomes: ['yes', 'no'],
      script: SCRIPT_TEXT(name),
      ...extra,
    }),
    disk: (name, extra = {}, reference = `${name}.js`) => ({
      _id: nodeIdOf(name),
      description: `the node ${name}`,
      displayName: name,
      outcomes: ['yes', 'no'],
      script: { file: reference },
      serviceName: nodeIdOf(name).replace(/-1$/, ''),
      ...extra,
    }),
    // the script of a custom node is the file that is named like its folder
    texts: (name, text = SCRIPT_TEXT(name), folder = name) => ({
      [`${folder}.js`]: text,
    }),
    select: (name) => ['-n', name],
    reference: (object) => object.script?.file,
    tenantId: nodeIdOf,
  },
  endpoints: {
    word: 'endpoints',
    folder: 'endpoints',
    names: ['zion-ping', 'zion-echo', 'matrix-groovy'],
    idOf: (name) => `endpoint/${name}`,
    tenant: (name, extra = {}) => ({
      _id: `endpoint/${name}`,
      _rev: '00000000-0000-0000-0000-000000000001',
      context: `endpoint/${name}`,
      type: name.endsWith('groovy') ? 'groovy' : 'text/javascript',
      source: SCRIPT_TEXT(name),
      ...extra,
    }),
    disk: (name, extra = {}, reference) => ({
      _id: `endpoint/${name}`,
      context: `endpoint/${name}`,
      file:
        reference ?? `${name}.${name.endsWith('groovy') ? 'groovy' : 'js'}`,
      type: name.endsWith('groovy') ? 'groovy' : 'text/javascript',
      ...extra,
    }),
    texts: (name, text = SCRIPT_TEXT(name)) => ({
      [`${name}.${name.endsWith('groovy') ? 'groovy' : 'js'}`]: text,
    }),
    select: (name) => ['-i', name],
    reference: (object) => object.file,
    tenantId: (name) => `endpoint/${name}`,
  },
  schedules: {
    word: 'schedules',
    folder: 'schedules',
    names: ['zion-run', 'zion-scan', 'zion-plain'],
    idOf: (name) => `schedule/${name}`,
    tenant: (name, extra = {}) => ({
      _id: `schedule/${name}`,
      _rev: '00000000-0000-0000-0000-000000000001',
      enabled: true,
      persisted: true,
      type: 'cron',
      schedule: '0 0 2 * * ?',
      ...(name === 'zion-scan'
        ? {
            invokeService: 'taskscanner',
            invokeContext: {
              waitForCompletion: false,
              scan: { object: 'managed/user', _queryFilter: 'true' },
              task: { script: { type: 'text/javascript', source: SCRIPT_TEXT(name) } },
            },
          }
        : name === 'zion-plain'
          ? {
              invokeService: 'sync',
              invokeContext: { action: 'reconcile', mapping: 'zion' },
            }
          : {
              invokeService: 'script',
              invokeContext: {
                script: { type: 'text/javascript', source: SCRIPT_TEXT(name) },
              },
            }),
      ...extra,
    }),
    disk: (name, extra = {}, reference = `${name}.js`) => ({
      _id: `schedule/${name}`,
      enabled: true,
      persisted: true,
      type: 'cron',
      schedule: '0 0 2 * * ?',
      ...(name === 'zion-scan'
        ? {
            invokeService: 'taskscanner',
            invokeContext: {
              waitForCompletion: false,
              scan: { object: 'managed/user', _queryFilter: 'true' },
              task: { script: { type: 'text/javascript', file: reference } },
            },
          }
        : name === 'zion-plain'
          ? {
              invokeService: 'sync',
              invokeContext: { action: 'reconcile', mapping: 'zion' },
            }
          : {
              invokeService: 'script',
              invokeContext: {
                script: { type: 'text/javascript', file: reference },
              },
            }),
      ...extra,
    }),
    texts: (name, text = SCRIPT_TEXT(name)) =>
      name === 'zion-plain' ? {} : { [`${name}.js`]: text },
    select: (name) => ['-i', name],
    reference: (object) =>
      object.invokeContext?.script?.file ??
      object.invokeContext?.task?.script?.file,
    tenantId: (name) => `schedule/${name}`,
  },
  'email-templates': {
    word: 'email-templates',
    folder: 'email-templates',
    names: ['welcome', 'reset', 'invite'],
    idOf: (name) => `emailTemplate/${name}`,
    tenant: (name, extra = {}) => ({
      _id: `emailTemplate/${name}`,
      _rev: '00000000-0000-0000-0000-000000000001',
      enabled: true,
      displayName: name,
      defaultLocale: 'en',
      mimeType: 'text/html',
      subject: { en: `The ${name} mail` },
      html: { en: `<p>${name}</p>` },
      message: { en: `${name}` },
      styles: 'p { color: red; }',
      ...extra,
    }),
    disk: (name, extra = {}, reference = `${name}.en.html`) => ({
      _id: `emailTemplate/${name}`,
      defaultLocale: 'en',
      displayName: name,
      enabled: true,
      html: { en: { file: reference } },
      message: { en: { file: `${name}.en.md` } },
      mimeType: 'text/html',
      styles: { file: `${name}.css` },
      subject: { en: `The ${name} mail` },
      ...extra,
    }),
    texts: (name, text = `<p>${name}</p>\n`) => ({
      [`${name}.en.html`]: text,
      [`${name}.en.md`]: `${name}\n`,
      [`${name}.css`]: 'p { color: red; }\n',
    }),
    select: (name) => ['-i', name],
    reference: (object) => object.html?.en?.file,
    tenantId: (name) => `emailTemplate/${name}`,
  },
};

/** The files of a push for some objects of one type: `{ path: text }`. */
function filesOf(spec, names, { extra = {}, text, reference = {} } = {}) {
  const files = {};
  for (const name of names) {
    const folder = `${spec.folder}/${name}`;
    files[`${folder}/${name}.json`] = json(
      spec.disk(name, extra[name] ?? {}, reference[name])
    );
    for (const [file, content] of Object.entries(
      spec.texts(name, text?.[name])
    )) {
      files[`${folder}/${file}`] = content;
    }
  }
  return files;
}

/** The files of the folder `folder` that holds the object `name` (a folder that is not named like its object). */
function filesInFolder(spec, folder, name, extra = {}) {
  const files = {
    [`${spec.folder}/${folder}/${folder}.json`]: json(spec.disk(name, extra)),
  };
  for (const [file, content] of Object.entries(
    spec.texts(name, undefined, folder)
  )) {
    files[`${spec.folder}/${folder}/${file}`] = content;
  }
  return files;
}

/** The answer of the tenant to a list of custom nodes, as the node designer gives it. */
const nodeList = (nodes) => ({
  result: nodes,
  resultCount: nodes.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'EXACT',
  totalPagedResults: nodes.length,
  remainingPagedResults: -1,
});

/** The tenant of a scenario: the objects that it holds, for the type. */
function worldOf(spec, names = spec.names, extra = {}) {
  return names.map((name) => spec.tenant(name, extra[name] ?? {}));
}

/**
 * The scenarios. Each is `{ id, args, files?, dirs?, outside?, links?, world?, fake?, env?, sortOutput? }`: `args` follow
 * `frodo config`, the host is added. `files` is a tree that exists in the working directory before the run, `dirs` empty
 * folders that exist, `outside` a tree in a folder beside the working directory (what a link may lead to; the snapshot shows
 * what it holds after the run), `links` the links in the working directory (`{ path: target below outside }`), `world` the objects that the
 * tenant holds (a list of objects, as `worldOf` makes it; the default is the three objects of the type).
 */
const SCENARIOS = [];

for (const spec of Object.values(SPECS)) {
  const k = spec.word;
  const [first, second, third] = spec.names;
  const select = spec.select;
  const isNodes = k === 'nodes';
  const isEndpoints = k === 'endpoints';
  const isSchedules = k === 'schedules';
  const isEmail = k === 'email-templates';
  const folderOf = (name) => `${spec.folder}/${name}`;
  /** a reference that leads out of the working directory by one name: the file is in the working directory itself */
  const leaving = `${'../'.repeat(spec.folder.split('/').length + 1)}outside.js`;
  const jsonOf = (name) => `${folderOf(name)}/${name}.json`;
  /** the id of a failing write: the config entity, or the custom node (one POST for all) */
  const writePath = (name) =>
    isNodes ? '/json/node-designer/node-type' : `/openidm/config/${spec.idOf(name)}`;
  const writeMethod = (name) => (isNodes ? 'POST' : 'PUT');

  if (isEndpoints) {
    // in an environment with Identity Governance (the fake tenant that holds workflows is one) its endpoints are built in
    // and are not pulled (frodo-lib 5.0.0-93)
    const governed = {
      world: worldOf(spec, [first]).concat(spec.tenant('iga-api')),
      fake: { igaWorkflows: [] },
    };
    SCENARIOS.push(
      {
        id: `${k} pull: an endpoint of Identity Governance is left out`,
        args: ['pull', k],
        ...governed,
      },
      {
        id: `${k} pull: an endpoint of Identity Governance that is named`,
        args: ['pull', k, '-i', 'iga-api'],
        ...governed,
      }
    );
  }
  // the pull
  SCENARIOS.push(
    { id: `${k} pull: every object`, args: ['pull', k] },
    {
      id: `${k} pull: every object and --allow-failures`,
      args: ['pull', k, '--allow-failures'],
    },
    { id: `${k} pull: a tenant that holds none`, args: ['pull', k], world: [] },
    {
      id: `${k} pull: one object by name (-n)`,
      args: ['pull', k, '-n', second],
    },
    {
      id: `${k} pull: an object that does not exist`,
      args: ['pull', k, '-n', 'no-such-object'],
    },
    {
      id: `${k} pull: the folder of the type already holds a stray file and the folder of an object that the tenant lacks`,
      args: ['pull', k],
      files: {
        [`${spec.folder}/stray.txt`]: 'stray\n',
        [`${spec.folder}/gone/gone.json`]: '{ "gone": true }\n',
      },
    },
    {
      id: `${k} pull: the files of an object are replaced and the file of another is left as it is`,
      args: ['pull', k, '-n', first],
      files: {
        [jsonOf(first)]: '{ "old": true }\n',
        [jsonOf(second)]: '{ "keep": true }\n',
      },
    },
    {
      id: `${k} pull: an object whose id holds a slash`,
      args: ['pull', k],
      world: isNodes
        ? worldOf(spec, [first]).concat(
            spec.tenant('a/b', { _id: nodeIdOf('a/b') })
          )
        : worldOf(spec, [first]).concat(
            spec.tenant('a/b', { _id: spec.idOf('a/b') })
          ),
    },
    {
      id: `${k} pull: an object named ..`,
      args: ['pull', k],
      world: worldOf(spec, [first]).concat(
        spec.tenant('..', {
          _id: spec.idOf('..'),
          ...(isNodes ? { _id: nodeIdOf('..') } : {}),
        })
      ),
    },
    {
      id: `${k} pull: an id that holds a placeholder`,
      args: ['pull', k],
      world: worldOf(spec, [first]).concat(
        spec.tenant('x', {
          _id: isNodes ? '${ZION_ID}-1' : spec.idOf('${ZION_ID}'),
        })
      ),
    },
    {
      id: `${k} pull: two objects whose names differ only in case`,
      args: ['pull', k],
      world: worldOf(spec, [first]).concat(
        isNodes
          ? [
              spec.tenant('Collide', { _id: nodeIdOf('Collide') }),
              spec.tenant('collide', { _id: nodeIdOf('collide') }),
            ]
          : [spec.tenant('Collide'), spec.tenant('collide')]
      ),
    },
    {
      id: `${k} pull: a name too long for a file name`,
      args: ['pull', k],
      world: worldOf(spec, [first]).concat(
        spec.tenant('x'.repeat(260), isNodes ? { _id: nodeIdOf('long') } : {})
      ),
    },
    {
      id: `${k} pull: text with a placeholder and with an escaped one, in the object and in the text file`,
      args: ['pull', k],
      world: worldOf(spec, [first], {
        [first]: {
          description: 'uses ${ZION_A} and \\${ZION_B}',
          ...(isNodes || isEndpoints
            ? {
                [isNodes ? 'script' : 'source']:
                  '// ${ZION_A} \\${ZION_B}\nreturn `${1}`;\n',
              }
            : {}),
          ...(isEmail ? { html: { en: '<p>${ZION_A} \\${ZION_B}</p>' } } : {}),
        },
      }),
    },
    {
      id: `${k} pull: the tenant cannot be read`,
      args: ['pull', k],
      fake: {
        failRequests: [
          isNodes
            ? { method: 'GET', path: '/json/node-designer/node-type' }
            : { method: 'GET', path: '/openidm/config?' },
        ],
      },
    },
    {
      id: `${k} pull: the folder of the type is a file`,
      args: ['pull', k],
      files: { [spec.folder.split('/')[0]]: 'in the way\n' },
    },
    {
      id: `${k} pull: the folder of one object is a file`,
      args: ['pull', k],
      files: { [folderOf(second)]: 'in the way\n' },
    },
    {
      id: `${k} pull: the folder of one object is a file and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      files: { [folderOf(second)]: 'in the way\n' },
    }
  );
  if (!isEmail) {
    SCENARIOS.push(
    {
      id: `${k} push: a filename filter that names one file`,
      args: [
        'push',
        k,
        '--filename-filter',
        Object.keys(spec.texts(first))[0],
      ],
      files: filesOf(spec, spec.names),
    },
    {
      id: `${k} push: a filename filter that matches a part of the names (~)`,
      args: ['push', k, '--filename-filter', `~${second}`],
      files: filesOf(spec, spec.names),
    },
    {
      id: `${k} push: a filename filter that matches nothing`,
      args: ['push', k, '--filename-filter', 'nothing-has-this-name'],
      files: filesOf(spec, spec.names),
    },
    {
      id: `${k} push: a filename filter that leaves out the named object`,
      args: ['push', k, '-n', second, '--filename-filter', '~nothing'],
      files: filesOf(spec, spec.names),
    }
    );
  }
  if (!isNodes) {
    SCENARIOS.push(
      {
        id: `${k} pull: one object by name (-i)`,
        args: ['pull', k, '-i', first],
      },
      {
        id: `${k} push: one object by name (-i)`,
        args: ['push', k, '-i', first],
        files: filesOf(spec, spec.names),
      }
    );
  }
  if (isNodes) {
    SCENARIOS.push(
      {
        id: `${k} pull: one object by its id (-i)`,
        args: ['pull', k, '-i', nodeIdOf(first)],
      },
      {
        id: `${k} pull: an id that no object has (-i)`,
        args: ['pull', k, '-i', 'no-such-id'],
      },
      {
        id: `${k} pull: an object that has no script`,
        args: ['pull', k],
        world: worldOf(spec, [first]).concat(
          spec.tenant('Bare', { _id: nodeIdOf('Bare'), script: undefined })
        ),
      },
      {
        id: `${k} pull: an object that has no script, named`,
        args: ['pull', k, '-n', 'Bare'],
        world: worldOf(spec, [first]).concat(
          spec.tenant('Bare', { _id: nodeIdOf('Bare'), script: undefined })
        ),
      },
      {
        id: `${k} pull: two objects with one display name`,
        args: ['pull', k],
        world: [
          spec.tenant('Twin', { _id: nodeIdOf('twin-a') }),
          spec.tenant('Twin', { _id: nodeIdOf('twin-b') }),
        ],
      },
      {
        id: `${k} pull: two objects with one display name, named`,
        args: ['pull', k, '-n', 'Twin'],
        world: [
          spec.tenant('Twin', { _id: nodeIdOf('twin-a') }),
          spec.tenant('Twin', { _id: nodeIdOf('twin-b') }),
        ],
      }
    );
  }
  if (isEndpoints) {
    SCENARIOS.push(
      {
        id: `${k} pull: entries that are not custom endpoints (a file on the server, a util context, linkedView, an id without a slash)`,
        args: ['pull', k],
        world: worldOf(spec, [first]).concat([
          spec.tenant('onserver', { source: undefined, file: 'a.js' }),
          spec.tenant('helper', { context: 'util/helper' }),
          spec.tenant('linkedView'),
          { _id: 'endpointX', type: 'text/javascript', source: 'x' },
        ]),
      },
      {
        id: `${k} pull: an endpoint without a script`,
        args: ['pull', k],
        world: worldOf(spec, [first]).concat(
          spec.tenant('bare', { source: undefined })
        ),
      },
      {
        id: `${k} pull: an object named by a name that is also the start of another`,
        args: ['pull', k, '-n', 'zion'],
        world: worldOf(spec, ['zion', 'zion-ping']),
      }
    );
  }
  if (isSchedules) {
    SCENARIOS.push(
      {
        id: `${k} pull: the settings of the scheduler are in the list`,
        args: ['pull', k],
        world: worldOf(spec, [first]).concat([
          { _id: 'scheduler', threadPool: { threadCount: 10 } },
        ]),
      },
      {
        id: `${k} pull: only the settings of the scheduler`,
        args: ['pull', k],
        world: [{ _id: 'scheduler', threadPool: { threadCount: 10 } }],
      },
      {
        id: `${k} pull: a schedule that runs a script that is empty`,
        args: ['pull', k],
        world: worldOf(spec, [first], {
          [first]: {
            invokeContext: { script: { type: 'text/javascript', source: '' } },
          },
        }),
      },
      {
        id: `${k} pull: the id of a task scanner schedule written with a placeholder in the scan`,
        args: ['pull', k],
        world: worldOf(spec, ['zion-scan'], {
          'zion-scan': {
            invokeContext: {
              scan: {
                _queryFilter: '(/activeDate le "${Time.nowWithOffset}")',
                object: 'managed/user',
              },
              task: { script: { type: 'text/javascript', source: 'x' } },
            },
          },
        }),
      }
    );
  }
  if (isEmail) {
    SCENARIOS.push(
      {
        id: `${k} pull: a template with no styles and one language`,
        args: ['pull', k],
        world: worldOf(spec, [first], {
          [first]: { styles: undefined, message: undefined },
        }),
      },
      {
        id: `${k} pull: a template in two languages`,
        args: ['pull', k],
        world: worldOf(spec, [first], {
          [first]: {
            html: { en: '<p>Hello</p>', fr: '<p>Bonjour</p>' },
            message: { en: 'Hello', fr: 'Bonjour' },
          },
        }),
      },
      {
        id: `${k} pull: a language that is not a name that a file can have`,
        args: ['pull', k],
        world: worldOf(spec, [first], {
          [first]: { html: { '../x': '<p>x</p>' } },
        }),
      }
    );
  }

  // the push
  const some = [first, second];
  SCENARIOS.push(
    {
      id: `${k} push: every object (the tenant holds one of them)`,
      args: ['push', k],
      files: filesOf(spec, spec.names),
      world: worldOf(spec, [second]),
    },
    {
      id: `${k} push: every object and --allow-failures`,
      args: ['push', k, '--allow-failures'],
      files: filesOf(spec, some),
      world: [],
    },
    {
      id: `${k} push: one object by name (-n)`,
      args: ['push', k, '-n', second],
      files: filesOf(spec, spec.names),
    },
    {
      id: `${k} push: an object that no folder holds`,
      args: ['push', k, '-n', 'no-such-object'],
      files: filesOf(spec, spec.names),
    },
    {
      id: `${k} push: the folder of the type is not there`,
      args: ['push', k],
    },
    {
      id: `${k} push: the folder of the type is empty`,
      args: ['push', k],
      dirs: [spec.folder],
    },
    {
      id: `${k} push: a name that is .. is refused`,
      args: ['push', k, '-n', '..'],
      files: filesOf(spec, spec.names),
    },
    {
      id: `${k} push: a file that is not JSON next to the named object`,
      args: ['push', k, '-n', first],
      files: {
        ...filesOf(spec, [first]),
        [jsonOf('broken')]: '{ broken',
      },
    },
    {
      id: `${k} push: a file that is not JSON, all objects`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first, second]),
        [jsonOf('broken')]: '{ broken',
      },
    },
    {
      id: `${k} push: a file that is not JSON, and the named object is not there`,
      args: ['push', k, '-n', 'no-such-object'],
      files: {
        ...filesOf(spec, [first]),
        [jsonOf('broken')]: '{ broken',
      },
    },
    {
      id: `${k} push: a folder with no JSON file`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first]),
        [`${folderOf('nojson')}/notes.txt`]: 'no json here\n',
      },
    },
    {
      id: `${k} push: a file that lies in the folder of the type`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first]),
        [`${spec.folder}/stray.txt`]: 'stray\n',
      },
    },
    {
      id: `${k} push: a file that holds another id than the folder name`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first]),
        ...filesInFolder(spec, 'renamed', second),
      },
    },
    {
      id: `${k} push: two folders that hold one id`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first]),
        ...filesInFolder(spec, 'twin', first),
      },
    },
    {
      id: `${k} push: a file whose _id is not an id of the type`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first]),
        ...filesOf(spec, [second], {
          extra: { [second]: { _id: 'other/zion' } },
        }),
      },
    },
    {
      id: `${k} push: a file that holds no _id`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first]),
        ...filesOf(spec, [second], { extra: { [second]: { _id: undefined } } }),
      },
    },
    {
      id: `${k} push: a reference that leaves the folder`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first]),
        ...filesOf(spec, [second], { reference: { [second]: leaving } }),
        'outside.js': 'outside\n',
      },
    },
    {
      id: `${k} push: a reference to a file that is not there`,
      args: ['push', k],
      files: {
        ...filesOf(spec, [first]),
        ...filesOf(spec, [second], { reference: { [second]: 'missing.js' } }),
      },
    },
    {
      id: `${k} push: a write is refused by the tenant`,
      args: ['push', k],
      files: filesOf(spec, some),
      world: worldOf(spec, some),
      fake: {
        failRequests: [{ method: writeMethod(first), path: writePath(first), nth: 1 }],
      },
    },
    {
      id: `${k} push: a write is refused by the tenant (403)`,
      args: ['push', k],
      files: filesOf(spec, [first]),
      world: worldOf(spec, [first]),
      fake: {
        answerRequests: [
          {
            method: writeMethod(first),
            path: writePath(first),
            status: 403,
            body: { code: 403, reason: 'Forbidden', message: 'refused' },
          },
        ],
      },
    },
    {
      id: `${k} push: a write is refused by the tenant and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: filesOf(spec, some),
      world: worldOf(spec, some),
      fake: {
        failRequests: [{ method: writeMethod(first), path: writePath(first), nth: 1 }],
      },
    },
    {
      id: `${k} push: a placeholder in the object is filled from -E`,
      args: ['push', k, '-E', 'ZION_NAME=filled'],
      files: filesOf(spec, [first], {
        extra: { [first]: { description: 'is ${ZION_NAME}' } },
      }),
    },
    {
      id: `${k} push: a placeholder in the object has no value`,
      args: ['push', k],
      files: filesOf(spec, [first], {
        extra: { [first]: { description: 'is ${ZION_MISSING}' } },
      }),
    },
    {
      id: `${k} push: an escaped placeholder in the object and a placeholder in the text file`,
      args: ['push', k, '-E', 'ZION_NAME=filled'],
      files: filesOf(spec, [first], {
        extra: { [first]: { description: 'is \\${ZION_NAME}' } },
        text: { [first]: '// ${ZION_NAME} \\${ZION_NAME}\nreturn `${1}`;\n' },
      }),
    },
    {
      id: `${k} push: an id that holds a placeholder`,
      args: ['push', k, '-E', 'ZION_ID=filled'],
      files: {
        ...filesOf(spec, [first]),
        ...filesInFolder(spec, 'byplaceholder', second, {
          _id: isNodes ? '${ZION_ID}-1' : spec.idOf('${ZION_ID}'),
        }),
      },
    }
  );
  if (isNodes) {
    SCENARIOS.push(
      {
        id: `${k} push: one object by its id (-i)`,
        args: ['push', k, '-i', nodeIdOf(second)],
        files: filesOf(spec, spec.names),
      },
      {
        id: `${k} push: an id that no folder holds (-i)`,
        args: ['push', k, '-i', 'no-such-id'],
        files: filesOf(spec, spec.names),
      },
      {
        id: `${k} push: an object that the tenant holds is updated`,
        args: ['push', k],
        files: filesOf(spec, some),
        world: worldOf(spec, some),
        fake: {
          answerRequests: [
            {
              method: 'POST',
              path: '/json/node-designer/node-type',
              status: 409,
              body: { code: 409, reason: 'Conflict', message: 'exists' },
              nth: 1,
            },
          ],
        },
      },
      {
        id: `${k} push: a script that names an ESV that the tenant lacks is refused`,
        args: ['push', k],
        files: filesOf(spec, [first, second], {
          text: { [first]: '// uses &{esv.zion.name}\nreturn 1;\n' },
        }),
        world: [],
        fake: { variables: [], secrets: [] },
      },
      {
        id: `${k} push: a script that names an ESV that the tenant lacks, with --allow-unresolved-esv`,
        args: ['push', k, '--allow-unresolved-esv'],
        files: filesOf(spec, [first, second], {
          text: { [first]: '// uses &{esv.zion.name}\nreturn 1;\n' },
        }),
        world: [],
        fake: { variables: [], secrets: [] },
      },
      {
        id: `${k} push: a reference to another file than the script of the folder (the reference is not read)`,
        args: ['push', k],
        files: {
          ...filesOf(spec, [first]),
          ...filesOf(spec, [second], { reference: { [second]: 'other.js' } }),
        },
      }
    );
  }
  if (isEndpoints || isSchedules) {
    SCENARIOS.push({
      id: `${k} push: a file that holds the script itself and no reference`,
      args: ['push', k],
      files: {
        [jsonOf(first)]: json(
          isEndpoints
            ? {
                _id: spec.idOf(first),
                context: `endpoint/${first}`,
                source: '// inline\nreturn 1;\n',
                type: 'text/javascript',
              }
            : {
                _id: spec.idOf(first),
                enabled: true,
                invokeContext: {
                  script: { type: 'text/javascript', source: '// inline' },
                },
                invokeService: 'script',
                type: 'cron',
              }
        ),
      },
    });
  }
  if (isSchedules) {
    SCENARIOS.push(
      {
        id: `${k} push: a schedule folder that holds no JSON next to one that does`,
        args: ['push', k],
        files: {
          ...filesOf(spec, [first]),
          [`${folderOf('empty')}/readme.txt`]: 'none\n',
        },
      },
      {
        id: `${k} push: a schedule of the task scanner`,
        args: ['push', k],
        files: filesOf(spec, ['zion-scan']),
      },
      {
        id: `${k} push: a schedule that runs no script`,
        args: ['push', k],
        files: filesOf(spec, ['zion-plain']),
      },
      {
        id: `${k} push: a schedule that runs no script, a filename filter and its name`,
        args: ['push', k, '-n', 'zion-plain', '--filename-filter', '~nothing'],
        files: filesOf(spec, spec.names),
      },
      {
        id: `${k} push: a schedule whose scan holds an escaped placeholder`,
        args: ['push', k],
        files: {
          ...filesOf(spec, ['zion-scan'], {
            extra: {
              'zion-scan': {
                invokeContext: {
                  scan: {
                    _queryFilter: '(/activeDate le "\\${Time.nowWithOffset}")',
                    object: 'managed/user',
                  },
                  task: {
                    script: { type: 'text/javascript', file: 'zion-scan.js' },
                  },
                },
              },
            },
          }),
        },
      }
    );
  }
  if (isEndpoints) {
    SCENARIOS.push({
      id: `${k} push: an endpoint written in Groovy`,
      args: ['push', k],
      files: filesOf(spec, ['matrix-groovy']),
    });
  }
  if (!isEmail) {
    // what a failed pull counts and says when the object that it fails for is refused, named, or one of many files
    const refusedId = isNodes ? '${ZION_ID}-1' : spec.idOf('${ZION_ID}');
    const refused = spec.tenant('x', { _id: refusedId });
    const slashed = spec.tenant('a/b', { _id: spec.idOf('a/b') });
    SCENARIOS.push(
      {
        id: `${k} pull: the folder of one object is a file next to an id that is refused`,
        args: ['pull', k],
        files: { [folderOf(second)]: 'in the way\n' },
        world: worldOf(spec).concat(refused),
      },
      {
        id: `${k} pull: the folder of the type is a file next to an id that is refused`,
        args: ['pull', k],
        files: { [spec.folder.split('/')[0]]: 'in the way\n' },
        world: worldOf(spec).concat(refused),
      },
      {
        id: `${k} pull: the folder of the one object that is named is a file`,
        args: ['pull', k, ...select(second)],
        files: { [folderOf(second)]: 'in the way\n' },
      },
      {
        id: `${k} pull: three objects whose names differ only in case`,
        args: ['pull', k],
        world: worldOf(spec, [first]).concat(
          ['Collide', 'collide', 'COLLIDE'].map((name) =>
            spec.tenant(name, { _id: isNodes ? nodeIdOf(name) : spec.idOf(name) })
          )
        ),
      },
      {
        id: `${k} pull: the only object is refused`,
        args: ['pull', k],
        world: [refused],
      },
      {
        id: isNodes
          ? `${k} pull: a named object whose id holds a placeholder (-i)`
          : `${k} pull: a named object whose id holds a slash (-i)`,
        args: ['pull', k, '-i', isNodes ? refusedId : 'a/b'],
        world: worldOf(spec, [first]).concat(isNodes ? refused : slashed),
      }
    );
    // names that a file system or a terminal treats in a way of its own
    const HOSTILE = [
      ['the reserved name CON', 'CON'],
      ['a name that ends in a dot', 'trail.'],
      ['a name with a zero width character', 'zero​width'],
      ['a name with a right-to-left override', 'a‮b'],
      ['a name of 100 emoji', '\u{1F600}'.repeat(100)],
    ];
    for (const [what, name] of HOSTILE) {
      SCENARIOS.push({
        id: `${k} pull: ${what}`,
        args: ['pull', k],
        world: worldOf(spec, [first]).concat(
          spec.tenant(name, { _id: isNodes ? nodeIdOf(name) : spec.idOf(name) })
        ),
      });
      // a folder cannot have 400 bytes of name
      if (name.length < 100) {
        SCENARIOS.push({
          id: `${k} push: ${what}`,
          args: ['push', k],
          files: { ...filesOf(spec, [first]), ...filesOf(spec, [name]) },
        });
      }
    }
  }
  if (!isEmail) {
    // a file that is JSON only once a value has filled a placeholder that stands where a number does: the push decides which
    // object a folder holds on the text as the library will parse it, filled. Changed with frodo-lib 5.0.0-90: an endpoint or
    // a schedule with such a file is sent, as a custom node was before (from the move to that version the library refused it)
    const unquoted = (text) =>
      text.replace(/\n}\n$/, ',\n  "zz": ${ZION_NUM}\n}\n');
    const filledFiles = (...names) => {
      const files = filesOf(spec, spec.names);
      for (const name of names) files[jsonOf(name)] = unquoted(files[jsonOf(name)]);
      return files;
    };
    SCENARIOS.push(
      {
        id: `${k} push: a neighbour that is JSON only once -E has filled it, one object named`,
        args: ['push', k, '-E', 'ZION_NUM=1', ...select(first)],
        files: filledFiles(second),
      },
      {
        id: `${k} push: a neighbour that is JSON only once the environment of the process has filled it, one object named`,
        args: ['push', k, ...select(first)],
        files: filledFiles(second),
        env: { ZION_NUM: '1' },
      },
      {
        id: `${k} push: a neighbour that is JSON only once -E has filled it, a name that no folder holds`,
        args: ['push', k, '-E', 'ZION_NUM=1', ...select('no-such-object')],
        files: filledFiles(second),
      },
      {
        id: `${k} push: the named object is JSON only once -E has filled it`,
        args: ['push', k, '-E', 'ZION_NUM=1', ...select(first)],
        files: filledFiles(first),
      },
      {
        id: `${k} push: a neighbour that is JSON only once -E has filled it, every object`,
        args: ['push', k, '-E', 'ZION_NUM=1'],
        files: filledFiles(second),
      },
      {
        id: `${k} push: a neighbour that is JSON only once filled but has no value for it, one object named`,
        args: ['push', k, ...select(first)],
        files: filledFiles(second),
      },
      {
        id: `${k} push: a neighbour that is no JSON even when filled, one object named`,
        args: ['push', k, '-E', 'ZION_NUM=1', ...select(first)],
        files: {
          ...filesOf(spec, [first]),
          [jsonOf(second)]: '{ "zz": ${ZION_NUM}, \n',
        },
      },
      {
        // -E fills the neighbour in, so that it is left out; the value of the process environment, which is no number, does not
        id: `${k} push: a neighbour that is JSON only once -E has filled it, the environment of the process holds another value for it, a name that no folder holds`,
        args: ['push', k, '-E', 'ZION_NUM=1', ...select('no-such-object')],
        files: filledFiles(second),
        env: { ZION_NUM: 'nonsense' },
      },
      {
        // a file that is JSON but holds no object: the library fails it, as it fails a file that is no JSON
        id: `${k} push: a neighbour whose JSON is no object, one object named`,
        args: ['push', k, ...select(first)],
        files: { ...filesOf(spec, [first]), [jsonOf(second)]: '5\n' },
      },
      {
        // the name of one object ends the way the name that was given ends: only the object of that name is the named one
        id: `${k} push: a name that is only the end of the name of an object`,
        args: ['push', k, ...select(first.split(/[- ]/).pop())],
        files: filesOf(spec, spec.names),
      }
    );
    // what the tenant may answer to the list that a pull reads
    SCENARIOS.push({
      id: `${k} pull: the tenant answers with something that is no list`,
      args: ['pull', k],
      fake: {
        answerRequests: [
          {
            method: 'GET',
            path: isNodes ? '/json/node-designer/node-type' : '/openidm/config?',
            body: isNodes ? { result: 'x' } : {},
          },
        ],
      },
    });
    // links: a link at the place of a file is replaced, never followed; the folder of an object that is a link out is one failed object
    const elsewhere = Object.fromEntries(
      Object.entries(filesOf(spec, [second])).map(([file, text]) => [
        file.slice(spec.folder.length + 1),
        text,
      ])
    );
    SCENARIOS.push(
      {
        id: `${k} pull: a link at the place of the JSON file of an object`,
        args: ['pull', k],
        outside: { 'victim.txt': 'not to be written\n' },
        links: { [jsonOf(first)]: 'victim.txt' },
      },
      {
        id: `${k} pull: the folder of an object is a link that leaves the working folder`,
        args: ['pull', k],
        outside: { 'kept.txt': 'kept\n' },
        links: { [folderOf(second)]: '.' },
      },
      {
        id: `${k} push: the folder of an object is a link that leaves the working folder`,
        args: ['push', k],
        files: filesOf(spec, [first]),
        outside: elsewhere,
        links: { [folderOf(second)]: second },
      },
      {
        id: `${k} push: one object is named and the folder of another is a link that leaves the working folder`,
        args: ['push', k, ...select(first)],
        files: filesOf(spec, [first]),
        outside: elsewhere,
        links: { [folderOf(second)]: second },
      }
    );
  }
  if (isNodes) {
    // the display name of a custom node narrows a command, and the text on disk holds `${` as `\\${`
    const placeholderName = 'Zion ${X}';
    SCENARIOS.push(
      {
        id: `${k} pull: a display name that holds a placeholder, named (-n)`,
        args: ['pull', k, '-n', 'a${X}b'],
        world: worldOf(spec, [first]).concat(
          spec.tenant('a${X}b', { _id: nodeIdOf('a-x-b') })
        ),
      },
      {
        id: `${k} push: a display name that a pull wrote with an escaped placeholder, named (-n)`,
        args: ['push', k, '-n', placeholderName],
        // as a pull writes it: every `${` of the text is `\\${`, the reference to the script as well
        files: filesOf(spec, [first, placeholderName], {
          extra: {
            [placeholderName]: {
              description: 'the node Zion \\${X}',
              displayName: 'Zion \\${X}',
            },
          },
          reference: { [placeholderName]: 'Zion \\${X}.js' },
        }),
      },
      {
        id: `${k} push: a display name that holds a placeholder that -E fills, named by the filled name (-n)`,
        args: ['push', k, '-E', 'X=filled', '-n', 'Zion filled'],
        files: filesOf(spec, [first, placeholderName]),
      },
      {
        id: `${k} push: a display name that holds a placeholder that -E fills, named by the text of the file (-n)`,
        args: ['push', k, '-E', 'X=filled', '-n', placeholderName],
        files: filesOf(spec, [first, placeholderName]),
      }
    );
  }
  if (isEmail) {
    SCENARIOS.push(
      {
        id: `${k} push: the folder of the type holds a folder and nothing else is a template`,
        args: ['push', k],
        files: { [`${folderOf('empty')}/readme.txt`]: 'none\n' },
      },
      {
        id: `${k} push: a template in two languages`,
        args: ['push', k],
        files: {
          [jsonOf(first)]: json(
            spec.disk(first, {
              html: { en: { file: `${first}.en.html` }, fr: { file: `${first}.fr.html` } },
              message: { en: { file: `${first}.en.md` } },
            })
          ),
          [`${folderOf(first)}/${first}.en.html`]: '<p>Hello</p>\n',
          [`${folderOf(first)}/${first}.fr.html`]: '<p>Bonjour</p>\n',
          [`${folderOf(first)}/${first}.en.md`]: 'Hello\n',
          [`${folderOf(first)}/${first}.css`]: 'p {}\n',
        },
      }
    );
  }
}

/** Every file under a folder, relative to it, with its content. */
function treeOf(root) {
  const result = {};
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) result[path.relative(root, full)] = '<link>';
      else if (entry.isDirectory()) walk(full);
      else result[path.relative(root, full)] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(root);
  return Object.fromEntries(Object.entries(result).sort());
}

/** Every folder under a folder that has nothing in it, relative to it. */
function emptyFoldersOf(root) {
  const result = [];
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    if (entries.length === 0 && current !== root) {
      result.push(path.relative(root, current));
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.join(current, entry.name));
    }
  };
  walk(root);
  return result.sort();
}

suite('the types with a folder for each object against a fake tenant', () => {
  let home;
  let work;
  let outsideDir;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-folders-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-folders-work-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
    if (outsideDir) fs.rmSync(outsideDir, { recursive: true, force: true });
    outsideDir = undefined;
  });

  /** Runs one scenario and answers what it did, in a form that does not depend on the machine. */
  async function run(scenario) {
    const spec = SPECS[scenario.args[1]];
    const record = path.join(home, 'requests.jsonl');
    const world = scenario.world ?? worldOf(spec);
    const isNodes = spec.word === 'nodes';
    const fake = scenario.fake ?? {};
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      ...(isNodes
        ? {
            acceptWrites: true,
            answerRequests: [
              ...(fake.answerRequests ?? []),
              {
                method: 'GET',
                path: '/json/node-designer/node-type',
                body: nodeList(world),
              },
            ],
          }
        : {
            idmEntities: Object.fromEntries(
              world.map((object) => [object._id, object])
            ),
            ...(fake.answerRequests
              ? { answerRequests: fake.answerRequests }
              : {}),
          }),
      ...Object.fromEntries(
        Object.entries(fake).filter(([key]) => key !== 'answerRequests')
      ),
    });
    for (const [file, text] of Object.entries(scenario.files ?? {})) {
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.writeFileSync(path.join(work, file), text);
    }
    for (const dir of scenario.dirs ?? []) {
      fs.mkdirSync(path.join(work, dir), { recursive: true });
    }
    if (scenario.outside || scenario.links) {
      // a folder beside the working directory: what a link may lead out to
      outsideDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'frodo-folders-outside-')
      );
      for (const [file, text] of Object.entries(scenario.outside ?? {})) {
        fs.mkdirSync(path.dirname(path.join(outsideDir, file)), {
          recursive: true,
        });
        fs.writeFileSync(path.join(outsideDir, file), text);
      }
      for (const [link, target] of Object.entries(scenario.links ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, link)), { recursive: true });
        fs.symlinkSync(path.join(outsideDir, target), path.join(work, link));
      }
    }
    const before = treeOf(work);
    const foldersBefore = emptyFoldersOf(work);
    const host = `http://127.0.0.1:${fakeAm.port}/am`;
    const args = [
      'config',
      scenario.args[0],
      scenario.args[1],
      host,
      '--type',
      'cloud',
      ...scenario.args.slice(2),
    ];
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, args, {
        cwd: work,
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          FRODO_REALM: '',
          FRODO_TEST: '1',
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: serviceAccountJwk,
          NODE_OPTIONS: '',
          NO_COLOR: '1',
          ...scenario.env,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
    const requests = readRequests(record)
      .filter(({ url }) => !LOGIN.test(url))
      .map(
        ({ method, url, body }) =>
          `${method} ${decodeURIComponent(url).replace(/^.*\/(json|openidm)\//, '/$1/')}${body ? ` ${body}` : ''}`
      )
      .sort();
    const after = treeOf(work);
    const emptyFolders = emptyFoldersOf(work).filter(
      (folder) => !foldersBefore.includes(folder)
    );
    // what the run wrote or changed, not what the scenario put there
    const files = Object.fromEntries(
      Object.entries(after).filter(([file, text]) => before[file] !== text)
    );
    const scrub = (text) =>
      (outsideDir
        ? text
            .split(fs.realpathSync(outsideDir))
            .join('<outside>')
            .split(outsideDir)
            .join('<outside>')
        : text
      )
        .split(fs.realpathSync(work))
        .join('<work>')
        .split(work)
        .join('<work>')
        .split(String(fakeAm.port))
        .join('<port>')
        .split(fs.realpathSync(os.tmpdir()))
        .join('<tmp>')
        .split(os.tmpdir())
        .join('<tmp>');
    const lines = (text) => {
      const kept = scrub(text)
        .split('\n')
        .filter(
          (line) =>
            !/^$|ExperimentalWarning|trace-warnings|^Connected to|^Running frodo|^Logging in|^Warning:.*API version/.test(
              line
            )
        );
      return (scenario.sortOutput ? kept.sort() : kept).join('\n');
    };
    return {
      code: result.code,
      requests,
      files,
      emptyFolders,
      untouched: Object.keys(before).filter((file) => after[file] === before[file]),
      outside: scenario.outside ? treeOf(outsideDir) : undefined,
      stdout: lines(result.stdout),
      stderr: lines(result.stderr),
    };
  }

  it('has one scenario per title', () => {
    const titles = SCENARIOS.map(({ id }) => id);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it.each(SCENARIOS.map((scenario) => [scenario.id, scenario]))(
    '%s',
    async (_title, scenario) => {
      const done = await run(scenario);
      expect({
        code: done.code,
        requests: done.requests,
        written: done.files,
        emptyFolders: done.emptyFolders,
        untouched: done.untouched,
        // what a link led out to, for the scenarios that have one
        ...(done.outside ? { outside: done.outside } : {}),
      }).toMatchSnapshot('what the tenant and the tree saw');
      expect({ stdout: done.stdout, stderr: done.stderr }).toMatchSnapshot(
        'what the command printed'
      );
    },
    TIMEOUT
  );
});
