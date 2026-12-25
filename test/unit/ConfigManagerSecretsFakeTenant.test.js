import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull secrets` and `config push secrets`, driven as the real CLI of this checkout against a fake tenant (the table
 * runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). A scenario is
 * one run of one command: its snapshot holds the exit code, the requests that reached the tenant in the order in which they
 * arrived (login left out), the bodies of the writes, the files that the run wrote, and what the command printed.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of this type were used, and the
 * rows that changed when the commands moved onto them were recorded again: the difference between the two snapshots is the
 * differential of the move. A comment `changed in the move` above a scenario gives the reason why its requests, its files or its
 * exit code changed. The other rows send the same requests and write the same files as the old code, byte for byte; what they
 * print moved where the library says a thing in its own words and, for a push, where the lines of a secret are printed after all
 * secrets are written.
 *
 * The tenant is a Cloud tenant whose environment secrets the fake holds as a store (`esvSecrets`): the list, a read of one, the
 * versions (the newest first, never a value), a `PUT` of a new secret, the create of a version and the delete of a version. All
 * names are sample data and every value is a made-up word: the values that the fake holds or that a push sends are in the request
 * bodies of the snapshot only. No file and no printed line holds one (`NEVER_SHOWN` below, which the runner asserts).
 */

const b64 = (text) => Buffer.from(text).toString('base64');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const envName = (id) => id.toUpperCase().replace(/-/g, '_');

/** A version as the tenant holds it: the number, the status, and the made-up value that the number stands for. */
const version = (number, status = 'ENABLED', extra = {}) => ({
  version: String(number),
  status,
  loaded: false,
  valueBase64: b64(`sample-value-${number}`),
  ...extra,
});

/** A secret as the tenant holds it: the versions newest first, the first one active unless it says another. */
const held = (id, extra = {}) => {
  const versions = extra.versions ?? [version(1)];
  return {
    _id: id,
    description: `the secret ${id}`,
    encoding: 'generic',
    useInPlaceholders: true,
    activeVersion: versions[0]?.version ?? '',
    loadedVersion: '',
    loaded: false,
    lastChangeDate: '2025-01-15T10:30:00.000Z',
    ...extra,
    versions,
  };
};

/** What the tenant holds by default: a secret with four versions, one of them loaded, and a PEM secret with one. */
const defaultWorld = () => [
  held('esv-zion-key', {
    loaded: true,
    loadedVersion: '3',
    versions: [
      version(4),
      version(3, 'ENABLED', { loaded: true }),
      version(2, 'DISABLED'),
      version(1, 'DESTROYED'),
    ],
  }),
  held('esv-matrix-pem', { encoding: 'pem', useInPlaceholders: false }),
];

/** The file of a secret in the tree of a push: `esvs/secrets/<name>.json`. */
const secretFile = (name, file) => ({
  [`esvs/secrets/${name}.json`]: json(file),
});

/** The content of a secret file with one value: the placeholder holds it. */
const fileOf = (id, extra = {}) => ({
  _id: id,
  description: `the secret ${id}`,
  encoding: 'generic',
  useInPlaceholders: true,
  valueBase64: `\${${envName(id)}}`,
  ...extra,
});

/** The content of a secret file with versions, numbered from 1 and written here in the order of `numbers`. */
const versionsFileOf = (id, numbers, extra = {}) => ({
  _id: id,
  description: `the secret ${id}`,
  encoding: 'generic',
  useInPlaceholders: true,
  versions: numbers.map((number) => ({
    version: String(number),
    status: 'ENABLED',
    valueBase64: `\${${envName(id)}_${number}}`,
  })),
  ...extra,
});

/** `-E NAME=value` for each version number of a secret: the value is the one that the fake holds for that number. */
const values = (id, ...numbers) =>
  numbers.flatMap((number) => [
    '-E',
    `${envName(id)}_${number}=sample-value-${number}`,
  ]);
const value = (id, text) => ['-E', `${envName(id)}=${text}`];

/** The id of 300 characters. */
const LONG_ID = `esv-${'n'.repeat(296)}`;

/** What the base64 of every text that starts with `text` starts with: the base64 of the whole groups of three bytes of `text`. */
const startOfBase64 = (text) => {
  const bytes = Buffer.from(text);
  return bytes
    .subarray(0, bytes.length - (bytes.length % 3))
    .toString('base64');
};

/**
 * Every made-up value, as text and as base64: none of them may be in a file that a run wrote or in a printed line. A request
 * carries the base64 of a whole value, so what is looked for is what that base64 starts with.
 */
const NEVER_SHOWN = [
  // every value of the table starts with one of these, the PEM value apart
  ...['sample-value', 'sample-new-value', 'sample-pem-value'].flatMap((text) => [
    text,
    startOfBase64(text),
  ]),
  // the PEM value is encoded as a whole, from its first line
  startOfBase64('-----BEGIN ZION-----\n'),
  // the value of the HMAC secret is base64 already and is encoded once more
  startOfBase64(b64('sample-new-value')),
];

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// ---------------------------------------------------------------------------------------------------------------------------
// pull: esvs/secrets/<id>.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    // changed in the move: the versions are numbered from the oldest, and the active one comes last
    id: 'secrets pull: two secrets are written, with one request for the versions of each',
    args: ['pull', 'secrets'],
  },
  {
    id: 'secrets pull: -a writes one placeholder for each secret and reads no versions',
    args: ['pull', 'secrets', '-a'],
  },
  {
    // changed in the move: the versions are numbered from the oldest, and the active one comes last
    id: 'secrets pull: a version that is not the newest is the active one',
    args: ['pull', 'secrets'],
    world: [
      held('esv-zion-key', {
        activeVersion: '2',
        versions: [version(3, 'DISABLED'), version(2), version(1)],
      }),
    ],
  },
  {
    id: 'secrets pull: a secret whose read names no active version',
    args: ['pull', 'secrets'],
    world: [
      held('esv-zion-key', {
        activeVersion: '',
        versions: [version(2), version(1)],
      }),
    ],
  },
  {
    // changed in the move: a secret without a version that can be written is a failure, and no file (before: a file with an empty list)
    id: 'secrets pull: a secret whose versions are all destroyed',
    args: ['pull', 'secrets'],
    world: [
      held('esv-matrix-gone', {
        activeVersion: '',
        versions: [version(1, 'DESTROYED')],
      }),
      held('esv-zion-key'),
    ],
  },
  {
    // changed in the move: a ${ of a description is written escaped, so that a push reads it as text
    id: 'secrets pull: a description that holds a placeholder is escaped, and no member that holds a value is written',
    args: ['pull', 'secrets'],
    world: [
      held('esv-zion-key', {
        description: 'uses ${HOST} and \\${KEEP} and a "quote"',
        activeValue: 'sample-value-active',
        versions: [version(1, 'ENABLED', { value: 'sample-value-extra' })],
      }),
    ],
  },
  {
    // changed in the move: the versions are numbered from the oldest, and the active one comes last
    id: 'secrets pull: -i writes the one secret, from the list and its versions',
    args: ['pull', 'secrets', '-i', 'esv-zion-key'],
  },
  {
    id: 'secrets pull: -i with -a writes the one secret from the one list',
    args: ['pull', 'secrets', '-a', '-i', 'esv-zion-key'],
  },
  {
    id: 'secrets pull: -i that no secret has fails and writes nothing, whatever --allow-failures says',
    args: ['pull', 'secrets', '--allow-failures', '-i', 'esv-nobody'],
  },
  {
    id: 'secrets pull: -i whose versions cannot be read fails although --allow-failures is given, not as an id that is not found',
    exit: 1,
    args: ['pull', 'secrets', '--allow-failures', '-i', 'esv-zion-key'],
    fake: {
      failRequests: [
        { method: 'GET', path: '/environment/secrets/esv-zion-key/versions' },
      ],
    },
  },
  {
    // changed in the move: an id whose placeholder is not made of letters, digits and underscores is a finding, and no version is read
    id: 'secrets pull: -i of an id whose placeholder cannot be filled',
    args: ['pull', 'secrets', '-i', 'esv-b.c'],
    world: [held('esv-b.c')],
  },
  {
    id: 'secrets pull: -r reports as CSV and writes no file',
    args: ['pull', 'secrets', '-r'],
    world: [
      held('esv-zion-key', { description: 'one, two and "three"' }),
      held('esv-matrix-pem', {
        description: 'two\nlines',
        encoding: 'pem',
        lastChangeDate: undefined,
      }),
    ],
  },
  {
    id: 'secrets pull: -r with -i reports the one secret',
    args: ['pull', 'secrets', '-r', '-i', 'esv-zion-key'],
  },
  {
    id: 'secrets pull: versions that cannot be read fail their secret and the others are written',
    args: ['pull', 'secrets'],
    fake: {
      failRequests: [
        { method: 'GET', path: '/environment/secrets/esv-zion-key/versions' },
      ],
    },
  },
  {
    id: 'secrets pull: --allow-failures names the secret whose versions cannot be read and succeeds',
    args: ['pull', 'secrets', '--allow-failures'],
    fake: {
      failRequests: [
        { method: 'GET', path: '/environment/secrets/esv-zion-key/versions' },
      ],
    },
  },
  {
    id: 'secrets pull: a list that cannot be read fails and writes nothing, whatever --allow-failures says',
    args: ['pull', 'secrets', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: '/environment/secrets' }] },
  },
  {
    id: 'secrets pull: an answer without a list',
    args: ['pull', 'secrets'],
    fake: {
      answerRequests: [
        { method: 'GET', path: '/environment/secrets', body: {} },
      ],
    },
  },
  {
    // changed in the move: a list that does not hold every secret is a failure (the secrets that it holds are written)
    id: 'secrets pull: a list that the tenant cuts',
    args: ['pull', 'secrets', '-a'],
    fake: {
      answerRequests: [
        {
          method: 'GET',
          path: '/environment/secrets',
          body: {
            result: [
              {
                _id: 'esv-zion-key',
                description: 'the secret esv-zion-key',
                encoding: 'generic',
                useInPlaceholders: true,
                activeVersion: '1',
              },
            ],
            remainingPagedResults: 3,
          },
        },
      ],
    },
  },
  {
    // changed in the move: the folder esvs/secrets is made also when the tenant holds no secret
    id: 'secrets pull: a tenant without secrets writes no file, only the folder',
    args: ['pull', 'secrets'],
    world: [],
  },
  {
    // changed in the move: an id that is not one name is a finding of the pull, and no request is sent for it
    id: 'secrets pull: ids that hold a path or leave no name',
    args: ['pull', 'secrets'],
    world: [
      held('../x'),
      held('a/b'),
      held('..'),
      held(''),
      held('esv-zion-key'),
    ],
  },
  {
    // changed in the move: two ids that make one placeholder are a collision, and the one that sorts first keeps it, whatever the
    // disk; an id whose placeholder cannot be filled is a finding and no file
    id: 'secrets pull: a long id, ids that differ in case, and an id whose placeholder cannot be filled',
    args: ['pull', 'secrets', '-a'],
    world: [held(LONG_ID), held('esv-a'), held('ESV-A'), held('esv-b.c')],
  },
  {
    // changed in the move: an id whose placeholder cannot be filled is a finding and no file (before: every one of these got a file)
    id: 'secrets pull: hostile spellings of an id are one name of a file each, or none',
    args: ['pull', 'secrets', '-a'],
    world: [
      'a\\b',
      'C:x',
      '/etc/x',
      'a\u0000b',
      'a\tb',
      'a\nb',
      'a\ud800',
      'CON',
      'nul.txt',
      'a.',
      'a ',
      '%2e%2e',
      '..foo',
      '-x',
      '.hidden',
      'a b',
      'a:b',
      '\u00e9',
      'alpha_user',
    ].map((id) => held(id)),
  },
  {
    id: 'secrets pull: a folder that cannot be written fails every secret',
    args: ['pull', 'secrets'],
    dirs: ['esvs/secrets'],
    chmod: { 'esvs/secrets': 0o555 },
  },
  {
    // changed in the move: the link is replaced by the file (before: the file that it leads to was overwritten)
    id: 'secrets pull: a link at the place of a file, and a file of another secret',
    args: ['pull', 'secrets', '-a'],
    files: { 'esvs/secrets/esv-old.json': json(fileOf('esv-old')) },
    links: { 'esvs/secrets/esv-zion-key.json': 'keep.json' },
    outside: { 'keep.json': 'kept\n' },
  },
  {
    // changed in the move: nothing is written through a link that leads out of the tree
    id: 'secrets pull: the folder esvs/secrets as a link out of the tree',
    args: ['pull', 'secrets', '-a', '-i', 'esv-zion-key'],
    links: { 'esvs/secrets': 'away' },
    outside: { 'away/keep.json': 'kept\n' },
  },
  {
    id: 'secrets pull: a tenant that is not a Cloud tenant is refused before any request',
    args: ['pull', 'secrets'],
    deploy: 'forgeops',
    world: [],
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: esvs/secrets/<name>.json
// ---------------------------------------------------------------------------------------------------------------------------
const NEW_VALUE = value('esv-zion-key', 'sample-new-value');
const PEM =
  '-----BEGIN ZION-----\nsample-pem-value-one\nsample-pem-value-two\n-----END ZION-----';
add(
  {
    id: 'secrets push: a new secret is created with its value',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [],
  },
  {
    id: 'secrets push: a new secret with three versions is created, and the others are written in the order of their numbers',
    args: ['push', 'secrets', ...values('esv-zion-key', 1, 2, 3)],
    files: secretFile(
      'esv-zion-key',
      versionsFileOf('esv-zion-key', [3, 1, 2])
    ),
    world: [],
  },
  {
    id: 'secrets push: a secret that the tenant holds gets a new version, a new one is created, in the order of the ids',
    args: [
      'push',
      'secrets',
      ...NEW_VALUE,
      ...value('esv-matrix-pem', 'sample-new-value'),
    ],
    files: {
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
      ...secretFile('esv-matrix-pem', fileOf('esv-matrix-pem')),
    },
    world: [held('esv-zion-key')],
  },
  {
    id: 'secrets push: a value that the newest version holds makes no new version',
    args: ['push', 'secrets', ...value('esv-zion-key', 'sample-value-1')],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [held('esv-zion-key')],
  },
  {
    id: 'secrets push: every version of a file is written again on every push',
    args: ['push', 'secrets', ...values('esv-zion-key', 1, 2)],
    files: secretFile('esv-zion-key', versionsFileOf('esv-zion-key', [1, 2])),
    world: [held('esv-zion-key', { versions: [version(2), version(1)] })],
  },
  {
    id: 'secrets push: -i pushes the one secret',
    args: ['push', 'secrets', '-i', 'esv-zion-key', ...NEW_VALUE],
    files: {
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
      ...secretFile('esv-matrix-pem', fileOf('esv-matrix-pem')),
    },
    world: [],
  },
  {
    // changed in the move: -i selects by the id that a file holds, never by the name of the file
    id: 'secrets push: -i and a file whose name is not the id',
    args: ['push', 'secrets', '-i', 'esv-zion-key', ...NEW_VALUE],
    files: secretFile('zion', fileOf('esv-zion-key')),
    world: [],
  },
  {
    id: 'secrets push: -i that no file has fails and sends nothing, whatever --allow-failures says',
    args: [
      'push',
      'secrets',
      '--allow-failures',
      '-i',
      'esv-nobody',
      ...NEW_VALUE,
    ],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [],
  },
  {
    id: 'secrets push: -i that no file has, beside a file whose value is not given',
    args: ['push', 'secrets', '-i', 'esv-nobody'],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [],
  },
  {
    // changed in the move: a secret that -i names and no usable file holds fails the command whatever the option says
    id: 'secrets push: -i with a file whose value is not given fails whatever --allow-failures says',
    args: ['push', 'secrets', '--allow-failures', '-i', 'esv-zion-key'],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [],
  },
  {
    id: 'secrets push: -i with a secret that cannot be written fails although --allow-failures is given',
    exit: 1,
    args: [
      'push',
      'secrets',
      '--allow-failures',
      '-i',
      'esv-zion-key',
      ...NEW_VALUE,
    ],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [],
    fake: {
      failRequests: [
        { method: 'PUT', path: '/environment/secrets/esv-zion-key' },
      ],
    },
  },
  {
    id: 'secrets push: -i that is a path names no file, and no file above the folder is read',
    args: ['push', 'secrets', '-i', '../x', ...NEW_VALUE],
    files: {
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
      'esvs/x.json': json(fileOf('esv-zion-key')),
    },
    world: [],
  },
  {
    // changed in the move: the loaded version is kept, also when it is not the active one (before: it was deleted)
    id: 'secrets push: --prune --yes deletes the old versions that are enabled and keeps the loaded one',
    args: ['push', 'secrets', '--prune', '--yes', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [
      held('esv-zion-key', {
        loaded: true,
        loadedVersion: '2',
        versions: [
          version(5),
          version(4, 'DISABLED'),
          version(3),
          version(2, 'ENABLED', { loaded: true }),
          version(1, 'DESTROYED'),
        ],
      }),
    ],
  },
  {
    id: 'secrets push: --prune --yes of a secret that the tenant does not hold deletes nothing',
    args: ['push', 'secrets', '--prune', '--yes', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [],
  },
  {
    // changed in the move: the plan keeps the loaded version (before: it was in the plan)
    id: 'secrets push: --prune --dry-run shows what would be deleted and writes nothing, also with --yes',
    args: ['push', 'secrets', '--prune', '--dry-run', '--yes', ...NEW_VALUE],
    files: {
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
      ...secretFile('esv-matrix-pem', fileOf('esv-matrix-pem')),
    },
    env: { ESV_MATRIX_PEM: 'sample-new-value' },
    world: [
      held('esv-zion-key', {
        loaded: true,
        loadedVersion: '2',
        versions: [version(3), version(2), version(1)],
      }),
    ],
  },
  {
    id: 'secrets push: -i with --prune --dry-run looks at the one secret, and a file whose value is not given is left alone',
    args: [
      'push',
      'secrets',
      '--prune',
      '--dry-run',
      '-i',
      'esv-zion-key',
      ...NEW_VALUE,
    ],
    files: {
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
      ...secretFile('esv-matrix-pem', fileOf('esv-matrix-pem')),
    },
    world: [
      held('esv-zion-key', { versions: [version(2), version(1)] }),
      held('esv-matrix-pem'),
    ],
  },
  {
    // the file of the named secret cannot be used: its error is printed before the last line, and the option does not keep
    // the exit code at 0, in a dry run as in a push
    id: 'secrets push: --prune --dry-run -i of a secret whose file cannot be used, with --allow-failures',
    args: [
      'push',
      'secrets',
      '--prune',
      '--dry-run',
      '--allow-failures',
      '-i',
      'esv-zion-key',
    ],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
  },
  {
    id: 'secrets push: --prune --dry-run -i that no file has',
    args: [
      'push',
      'secrets',
      '--prune',
      '--dry-run',
      '-i',
      'esv-nobody',
      ...NEW_VALUE,
    ],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
  },
  {
    id: 'secrets push: --prune --yes of a secret whose versions cannot be read writes nothing for it',
    args: ['push', 'secrets', '--prune', '--yes', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    fake: {
      failRequests: [
        { method: 'GET', path: '/environment/secrets/esv-zion-key/versions' },
      ],
    },
  },
  {
    id: 'secrets push: --prune --dry-run goes on after a secret whose versions cannot be read, and --allow-failures keeps the success',
    args: [
      'push',
      'secrets',
      '--prune',
      '--dry-run',
      '--allow-failures',
      ...NEW_VALUE,
      ...value('esv-matrix-pem', 'sample-new-value'),
    ],
    files: {
      ...secretFile('esv-matrix-pem', fileOf('esv-matrix-pem')),
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
    },
    world: [
      held('esv-zion-key', { versions: [version(2), version(1)] }),
      held('esv-matrix-pem', { versions: [version(2), version(1)] }),
    ],
    fake: {
      failRequests: [
        { method: 'GET', path: '/environment/secrets/esv-matrix-pem/versions' },
      ],
    },
  },
  {
    id: 'secrets push: --prune --dry-run with a file that is not JSON checks the others',
    args: ['push', 'secrets', '--prune', '--dry-run', ...NEW_VALUE],
    files: {
      'esvs/secrets/esv-a.json': '{ not json',
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
    },
    world: [held('esv-zion-key', { versions: [version(2), version(1)] })],
  },
  {
    id: 'secrets push: --prune --dry-run without the folder esvs/secrets',
    args: ['push', 'secrets', '--prune', '--dry-run'],
    world: [],
  },
  {
    id: 'secrets push: --prune --dry-run with a list of secrets that cannot be read',
    args: ['push', 'secrets', '--prune', '--dry-run', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    fake: { failRequests: [{ method: 'GET', path: '/environment/secrets' }] },
  },
  {
    // changed in the move: the tenant is asked nothing when there is no file (before: the list of the secrets was read)
    id: 'secrets push: --prune --dry-run of a folder without secret files',
    args: ['push', 'secrets', '--prune', '--dry-run'],
    files: { 'esvs/secrets/readme.txt': 'not a secret' },
  },
  {
    id: 'secrets push: --prune without a terminal and without --yes is refused before the login',
    args: ['push', 'secrets', '--prune'],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
  },
  {
    id: 'secrets push: --prune with a blank -i is refused',
    args: ['push', 'secrets', '--prune', '--yes', '-i', ' '],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
  },
  {
    id: 'secrets push: --dry-run without --prune is refused',
    args: ['push', 'secrets', '--dry-run'],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
  },
  {
    id: 'secrets push: --prune --dry-run of a secret whose versions cannot be read',
    args: ['push', 'secrets', '--prune', '--dry-run', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    fake: {
      failRequests: [
        { method: 'GET', path: '/environment/secrets/esv-zion-key/versions' },
      ],
    },
  },
  {
    // changed in the move: nothing is selected when the tenant does not say which version is active (before: every version)
    id: 'secrets push: --prune --dry-run of a secret whose read names no active version',
    args: ['push', 'secrets', '--prune', '--dry-run', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [
      held('esv-zion-key', {
        activeVersion: '',
        versions: [version(2), version(1)],
      }),
    ],
  },
  {
    id: 'secrets push: --prune --yes, a delete that fails',
    args: ['push', 'secrets', '--prune', '--yes', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [
      held('esv-zion-key', { versions: [version(3), version(2), version(1)] }),
    ],
    fake: {
      failRequests: [
        {
          method: 'DELETE',
          path: '/environment/secrets/esv-zion-key/versions/1',
        },
      ],
    },
  },
  {
    // changed in the move: a file that cannot be used is refused before any request (before: the versions were deleted first)
    id: 'secrets push: --prune --yes of a file that has no value is refused before any request',
    args: ['push', 'secrets', '--prune', '--yes'],
    files: secretFile(
      'esv-zion-key',
      fileOf('esv-zion-key', { valueBase64: undefined })
    ),
    world: [held('esv-zion-key', { versions: [version(2), version(1)] })],
  },
  {
    // changed in the move: nothing is deleted or written when the tenant does not say which version is active
    id: 'secrets push: --prune --yes of a secret whose read names no active version',
    args: ['push', 'secrets', '--prune', '--yes', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [
      held('esv-zion-key', {
        activeVersion: '',
        versions: [version(2), version(1)],
      }),
    ],
  },
  {
    // changed in the move: a secret is not created when a secret of the tenant has its placeholder
    id: 'secrets push: a new secret whose placeholder a secret of the tenant has',
    args: ['push', 'secrets', ...value('esv-a', 'sample-new-value')],
    files: secretFile('ESV-A', fileOf('ESV-A')),
    world: [held('esv-a')],
  },
  {
    id: 'secrets push: a placeholder without a value fails that file and the others are pushed',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: {
      ...secretFile('esv-matrix-pem', fileOf('esv-matrix-pem')),
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
    },
    world: [],
  },
  {
    // changed in the move: an empty value is refused (before: a secret with an empty value was created)
    id: 'secrets push: an empty value',
    args: ['push', 'secrets', ...value('esv-zion-key', '')],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [],
  },
  {
    // changed in the move: a file that a push cannot use is refused before any request (before: all but one were sent)
    id: 'secrets push: files that no secret can be made of',
    args: ['push', 'secrets', ...NEW_VALUE, ...values('esv-zion-key', 1, 2)],
    files: {
      ...secretFile(
        'esv-a',
        fileOf('esv-zion-key', { valueBase64: undefined })
      ),
      ...secretFile(
        'esv-b',
        versionsFileOf('esv-zion-key', [1, 2], {
          _id: 'esv-b',
          versions: [
            { version: '1', valueBase64: '${ESV_ZION_KEY_1}' },
            { version: '1', valueBase64: '${ESV_ZION_KEY_2}' },
          ],
        })
      ),
      ...secretFile(
        'esv-c',
        fileOf('esv-zion-key', { _id: 'esv-c', useInPlaceholders: 'yes' })
      ),
      ...secretFile(
        'esv-d',
        fileOf('esv-zion-key', { _id: undefined, description: 'no id' })
      ),
    },
    world: [],
  },
  {
    id: 'secrets push: no folder esvs/secrets fails, whatever --allow-failures says',
    args: ['push', 'secrets', '--allow-failures'],
    world: [],
  },
  {
    // changed in the move: the folder is asked of the reader, which takes a name in another case for another name on every
    // disk (before, a disk that ignores case read the folder)
    id: 'secrets push: a folder of the secrets that is spelled in another case is not the folder, and the push does not succeed',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: { 'esvs/Secrets/esv-zion-key.json': json(fileOf('esv-zion-key')) },
    world: [],
  },
  {
    id: 'secrets push: a folder without secret files succeeds',
    args: ['push', 'secrets'],
    files: { 'esvs/secrets/readme.txt': 'not a secret' },
    world: [],
  },
  {
    id: 'secrets push: a file that is not JSON fails alone',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: {
      'esvs/secrets/esv-a.json': '{ not json',
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
    },
    world: [],
  },
  {
    // changed in the move: only files that end with .json are read
    id: 'secrets push: a file whose name ends with .JSON',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: { 'esvs/secrets/esv-zion-key.JSON': json(fileOf('esv-zion-key')) },
    world: [],
  },
  {
    // changed in the move: the later of two files with one id is refused before any request
    id: 'secrets push: two files with one id',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: {
      ...secretFile('p1', fileOf('esv-zion-key', { description: 'first' })),
      ...secretFile('p2', fileOf('esv-zion-key', { description: 'second' })),
    },
    world: [],
  },
  {
    // changed in the move: a link that leads out of the tree is not followed, and a folder is passed over
    id: 'secrets push: a file that is a link out of the tree, and a folder with the name of a file',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    dirs: ['esvs/secrets/esv-b.json'],
    links: { 'esvs/secrets/esv-out.json': 'outside.json' },
    outside: {
      'outside.json': json(
        fileOf('esv-out', { valueBase64: '${ESV_ZION_KEY}' })
      ),
    },
    world: [],
  },
  {
    // changed in the move: a folder that is a link out of the tree is not followed (before: what it held was pushed)
    id: 'secrets push: the folder esvs/secrets as a link out of the tree',
    args: ['push', 'secrets', ...NEW_VALUE],
    outside: { 'away/esv-zion-key.json': json(fileOf('esv-zion-key')) },
    links: { 'esvs/secrets': 'away' },
    world: [],
  },
  {
    id: 'secrets push: a write that fails does not stop the others, and the command fails',
    args: [
      'push',
      'secrets',
      ...NEW_VALUE,
      ...value('esv-matrix-pem', 'sample-new-value'),
    ],
    files: {
      ...secretFile('esv-matrix-pem', fileOf('esv-matrix-pem')),
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
    },
    world: [],
    fake: {
      failRequests: [
        {
          method: 'PUT',
          path: '/environment/secrets/esv-matrix-pem',
          echo: { text: 'the request held a value' },
        },
      ],
    },
  },
  {
    id: 'secrets push: --allow-failures names the secret whose version could not be written and succeeds',
    args: [
      'push',
      'secrets',
      '--allow-failures',
      ...values('esv-zion-key', 1, 2),
    ],
    files: secretFile('esv-zion-key', versionsFileOf('esv-zion-key', [1, 2])),
    world: [],
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/environment/secrets/esv-zion-key/versions',
        },
      ],
    },
  },
  {
    id: 'secrets push: a list that cannot be read fails and writes nothing, whatever --allow-failures says',
    args: ['push', 'secrets', '--allow-failures', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    fake: { failRequests: [{ method: 'GET', path: '/environment/secrets' }] },
  },
  {
    // changed in the move: a secret is not created when the list does not hold every secret
    id: 'secrets push: a list that the tenant cuts, and a secret that it does not hold',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    fake: {
      answerRequests: [
        {
          method: 'GET',
          path: '/environment/secrets',
          body: { result: [], remainingPagedResults: 3 },
        },
      ],
    },
  },
  {
    // changed in the move: the guard of the placeholders of ESVs reads the description of a secret that is created, unless
    // --allow-unresolved-esv is given
    id: 'secrets push: a description that names an ESV that the tenant does not hold',
    args: ['push', 'secrets', ...NEW_VALUE],
    files: secretFile(
      'esv-zion-key',
      fileOf('esv-zion-key', { description: 'uses &{esv.notthere}' })
    ),
    world: [],
    fake: { variables: [] },
  },
  {
    id: 'secrets push: --allow-unresolved-esv writes a description that names an ESV that the tenant does not hold',
    args: ['push', 'secrets', '--allow-unresolved-esv', ...NEW_VALUE],
    files: secretFile(
      'esv-zion-key',
      fileOf('esv-zion-key', { description: 'uses &{esv.notthere}' })
    ),
    world: [],
    fake: { variables: [] },
  },
  {
    id: 'secrets push: a value that names an ESV is written',
    args: [
      'push',
      'secrets',
      ...value('esv-zion-key', 'sample-new-value &{esv.notthere}'),
    ],
    files: secretFile('esv-zion-key', fileOf('esv-zion-key')),
    world: [],
    fake: { variables: [] },
  },
  {
    // changed in the move: a value is filled as the text of its string (before: a quote or a line break broke the file)
    id: 'secrets push: values with quotes, a backslash and lines arrive as they are, and encoded values are kept',
    args: [
      'push',
      'secrets',
      ...value('esv-zion-key', 'sample-new-value "quoted" \\ $1'),
      ...value('esv-matrix-pem', PEM),
      ...value('esv-zion-hmac', b64('sample-new-value')),
    ],
    files: {
      ...secretFile('esv-zion-key', fileOf('esv-zion-key')),
      ...secretFile(
        'esv-matrix-pem',
        fileOf('esv-matrix-pem', { encoding: 'pem' })
      ),
      ...secretFile(
        'esv-zion-hmac',
        fileOf('esv-zion-hmac', {
          encoding: 'base64hmac',
          useInPlaceholders: false,
        })
      ),
    },
    world: [],
  },
  {
    id: 'secrets push: values come from -E, then --env-file, then the environment of the process, and fill the description too',
    args: [
      'push',
      'secrets',
      '--env-file',
      'values.env',
      '-E',
      'ESV_B_FLAG=sample-value-flag',
      '-E',
      'WHO=zion',
    ],
    files: {
      ...secretFile(
        'esv-a-file',
        fileOf('esv-a-file', { description: 'for ${WHO}' })
      ),
      ...secretFile('esv-b-flag', fileOf('esv-b-flag')),
      ...secretFile('esv-c-process', fileOf('esv-c-process')),
      'values.env':
        'ESV_A_FILE=sample-value-file\nESV_B_FLAG=sample-value-shadowed\n',
    },
    env: {
      ESV_A_FILE: 'sample-value-shadowed',
      ESV_C_PROCESS: 'sample-value-process',
    },
    world: [],
  },
  {
    id: 'secrets push: a tenant that is not a Cloud tenant is refused before any request',
    args: ['push', 'secrets'],
    deploy: 'forgeops',
    world: [],
  }
);

defineTypeTable(
  'config pull and push secrets against a fake tenant',
  SCENARIOS,
  (scenario) => ({ esvSecrets: scenario.world ?? defaultWorld() }),
  { neverShown: NEVER_SHOWN }
);
