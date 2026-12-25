import cp from 'child_process';
import { createHash, generateKeyPairSync } from 'crypto';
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
 * The connector side of the IDM configuration: `config pull|push` of `connectors` (the connector definitions),
 * `connector-mappings` and `remote-proxies`, driven as the real CLI of this checkout against a fake tenant
 * (test/utils/FakeAm.mjs, in a separate process) through the real library. Every scenario is one run of one command. What a
 * run did is pinned as a snapshot in two parts: the exit code, the requests that reached the tenant (login left out; method,
 * path with its query, and a hash of the body of a write), the bodies of the writes, and the files below the working
 * directory; and, apart, what the command printed, on the standard output and on the standard error. The first part is the
 * proof that a move of a type onto the library's file-set functions changes nothing that the tenant or the tree can see: a
 * row of it that changes in a commit is a change of behaviour, and the commit says why. The second part moves where the
 * library says a thing in its own words.
 *
 * The requests are in the order in which the command sent them, except in the rows that write more than one object
 * (`unordered`): the order in which a push reads the files of a folder was the order of the file system (`readdirSync`),
 * which no file system promises, so those rows are sorted.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of these types were used
 * (the base commit of the pull request that added this file), with the library 5.0.0-71. The commit that moves a type onto
 * the library re-records the rows of that type that change, and says in its message why each changes; the difference between
 * the snapshot of that commit and the one before it is the differential of the move. No tenant, no secret, no master
 * key, no terminal; the values that look like secrets are made up. A temporary HOME and working directory keep it away from
 * real profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** The requests that are the login and not the command. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** A value that IDM has encrypted: the made-up member `$crypto` and made-up bytes. */
const encrypted = (what) => ({
  $crypto: {
    type: 'x-simple-encryption',
    value: {
      cipher: 'AES/CBC/PKCS5Padding',
      stableId: 'openidm-sym-default',
      salt: Buffer.from(`salt-${what}`).toString('base64'),
      data: Buffer.from(`data-${what}`).toString('base64'),
      keySize: 16,
      purpose: 'idm.config.encryption',
      iv: Buffer.from(`iv-${what}`).toString('base64'),
      mac: Buffer.from(`mac-${what}`).toString('base64'),
    },
  },
});

const SCRIPT_TEXT = (name) => `// ${name}\nreturn { name: '${name}' };\n`;

/**
 * What differs between the three types: where the objects are, an object as the tenant holds it and as the tree holds it, the
 * files of a push, and how one object is named on the command line. `tenant(name, extra)` is the object of the tenant,
 * `disk(name, extra)` its JSON file, `files(names, options)` the files of a push, `world(objects)` the entities of the tenant.
 */
const SPECS = {
  connectors: {
    word: 'connectors',
    folder: 'sync/connectors',
    names: ['zion-csv', 'matrix-ldap', 'oracle-db'],
    // the end and the start of the name of the first object, which are not the name of any object
    suffix: 'csv',
    prefix: 'zion',
    pullSelect: (name) => ['-i', name],
    pushSelect: (name) => ['-i', name],
    idOf: (name) => `provisioner.openicf/${name}`,
    fileOf: (name) => `sync/connectors/${name}.json`,
    tenant: (name, extra = {}) => ({
      _id: `provisioner.openicf/${name}`,
      name: `provisioner.openicf/${name}`,
      connectorRef: {
        bundleName: 'org.forgerock.openicf.connectors.csvfile-connector',
        bundleVersion: '[1.5.20.0,1.5.20.0]',
        connectorName: 'org.forgerock.openicf.connectors.csvfile.CSVFileConnector',
        displayName: `The ${name} connector`,
      },
      enabled: true,
      configurationProperties: {
        csvFile: `/data/${name}.csv`,
        headerUid: 'uid',
        password: encrypted(`password-${name}`),
      },
      objectTypes: {
        account: {
          $schema: 'http://json-schema.org/draft-03/schema',
          id: '__ACCOUNT__',
          type: 'object',
          nativeType: '__ACCOUNT__',
          properties: { uid: { type: 'string', nativeName: '__NAME__' } },
        },
      },
      ...extra,
    }),
    disk(name, extra = {}) {
      return this.tenant(name, extra);
    },
    files(names, { extra = {} } = {}) {
      return Object.fromEntries(
        names.map((name) => [this.fileOf(name), json(this.disk(name, extra[name]))])
      );
    },
    /** The file of the object `name` again, as the file `as` (a stale copy that nobody removed). */
    copyOf(name, as) {
      return { [`${this.folder}/${as}.json`]: json(this.disk(name)) };
    },
    world: (objects) =>
      Object.fromEntries(objects.map((object) => [object._id, object])),
  },
  'connector-mappings': {
    word: 'connector-mappings',
    folder: 'sync/mappings',
    names: ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
    suffix: 'ToMatrix',
    prefix: 'zion',
    pullSelect: (name) => ['-i', name],
    pushSelect: (name) => ['-i', name],
    idOf: (name) => name,
    fileOf: (name) => `sync/mappings/${name}/${name}.json`,
    tenant: (name, extra = {}) => ({
      name,
      source: 'managed/alpha_user',
      target: `system/${name}/account`,
      properties: [
        { source: 'userName', target: 'uid' },
        { source: 'mail', target: 'email' },
      ],
      policies: [{ action: 'ASYNC', situation: 'ABSENT' }],
      onCreate: { type: 'text/javascript', source: SCRIPT_TEXT(name) },
      ...extra,
    }),
    disk: (name, extra = {}) => ({
      name,
      source: 'managed/alpha_user',
      target: `system/${name}/account`,
      properties: [
        { source: 'userName', target: 'uid' },
        { source: 'mail', target: 'email' },
      ],
      policies: [{ action: 'ASYNC', situation: 'ABSENT' }],
      onCreate: { type: 'text/javascript', file: `${name}.onCreate.js` },
      ...extra,
    }),
    files(names, { extra = {}, text = {} } = {}) {
      const files = {};
      for (const name of names) {
        files[this.fileOf(name)] = json(this.disk(name, extra[name]));
        files[`sync/mappings/${name}/${name}.onCreate.js`] =
          text[name] ?? SCRIPT_TEXT(name);
      }
      return files;
    },
    /** The files of the mapping `name` again, as the folder `as` (a stale copy that nobody removed). */
    copyOf(name, as) {
      return {
        [`sync/mappings/${as}/${as}.json`]: json(this.disk(name)),
        [`sync/mappings/${as}/${name}.onCreate.js`]: SCRIPT_TEXT(name),
      };
    },
    // the mappings are the list of the entity `sync`
    world: (objects) => ({
      ...(objects.length > 0
        ? { sync: { _id: 'sync', mappings: objects } }
        : {}),
    }),
  },
  'remote-proxies': {
    word: 'remote-proxies',
    folder: 'remote-proxies',
    names: ['zion-proxy', 'matrix-proxy', 'oracle-proxy'],
    suffix: 'proxy',
    prefix: 'zion',
    pullSelect: (name) => ['-i', name],
    pushSelect: (name) => ['-i', name],
    idOf: (name) => `external.idm/${name}`,
    fileOf: (name) => `remote-proxies/${name}.json`,
    tenant: (name, extra = {}) => ({
      _id: `external.idm/${name}`,
      authType: 'basic',
      enabled: true,
      instanceUrl: `https://${name}.example.com/`,
      userName: 'proxy-user',
      password: encrypted(`password-${name}`),
      ...extra,
    }),
    disk(name, extra = {}) {
      return this.tenant(name, extra);
    },
    files(names, { extra = {} } = {}) {
      return Object.fromEntries(
        names.map((name) => [this.fileOf(name), json(this.disk(name, extra[name]))])
      );
    },
    /** The file of the object `name` again, as the file `as` (a stale copy that nobody removed). */
    copyOf(name, as) {
      return { [`${this.folder}/${as}.json`]: json(this.disk(name)) };
    },
    world: (objects) =>
      Object.fromEntries(objects.map((object) => [object._id, object])),
  },
};

/** The tenant of a scenario: the objects that it holds, for the type. */
function objectsOf(spec, names = spec.names, extra = {}) {
  return names.map((name) => spec.tenant(name, extra[name] ?? {}));
}

/** The marker of a tree that keeps an application with what it owns in one folder, and the record of one such application. */
const APPLICATION_TREE = (record) => ({
  'frodo-config-manager.json': json({ applications: 'folders', formatVersion: 1 }),
  'realms/alpha/applications/zion-app/application.json': json(record),
});

/**
 * The scenarios. Each is `{ id, args, files?, dirs?, world?, fake?, env?, unordered? }`: `args` follow `frodo config`, the
 * host is added. `files` is a tree that exists in the working directory before the run, `dirs` empty folders that exist, `links`
 * links in it to folders outside it (the link, and the files that the folder holds),
 * `world` the entities that the tenant holds (a map of config id to object, as `spec.world` makes it; the default is the
 * three objects of the type), `unordered` says that the requests are sorted.
 */
const SCENARIOS = [];

for (const spec of Object.values(SPECS)) {
  const k = spec.word;
  const [first, second, third] = spec.names;
  const isConnectors = k === 'connectors';
  const isMappings = k === 'connector-mappings';
  const isProxies = k === 'remote-proxies';
  const writePath = (name) =>
    isMappings ? '/openidm/config/sync' : `/openidm/config/${spec.idOf(name)}`;
  const listFails = {
    method: 'GET',
    path: isMappings ? '/openidm/config/sync' : '/openidm/config?',
  };

  // the pull
  SCENARIOS.push(
    { id: `${k} pull: every object`, args: ['pull', k] },
    {
      id: `${k} pull: every object and --allow-failures`,
      args: ['pull', k, '--allow-failures'],
    },
    {
      id: `${k} pull: a tenant that holds none`,
      args: ['pull', k],
      world: spec.world([]),
    },
    {
      id: `${k} pull: one object by name (-i)`,
      args: ['pull', k, ...spec.pullSelect(second)],
    },
    {
      id: `${k} pull: an object that does not exist (-i)`,
      args: ['pull', k, ...spec.pullSelect('no-such-object')],
    },
    {
      id: `${k} pull: a name that is only the end of the name of an object (-i)`,
      args: ['pull', k, ...spec.pullSelect(spec.suffix)],
    },
    {
      id: `${k} pull: a name that is only the start of the name of an object (-i)`,
      args: ['pull', k, ...spec.pullSelect(spec.prefix)],
    },
    {
      id: `${k} pull: the tenant cannot be read`,
      args: ['pull', k],
      fake: { failRequests: [listFails] },
    },
    {
      id: `${k} pull: the folder of the type already holds a stray file`,
      args: ['pull', k],
      files: { [`${spec.folder}/stray.txt`]: 'stray\n' },
    },
    {
      id: `${k} pull: the files of an object are replaced and the file of another is left as it is`,
      args: ['pull', k, ...spec.pullSelect(first)],
      files: {
        [spec.fileOf(first)]: '{ "old": true }\n',
        [spec.fileOf(second)]: '{ "keep": true }\n',
      },
    },
    {
      id: `${k} pull: an object whose name holds a slash`,
      args: ['pull', k],
      world: spec.world(
        objectsOf(spec, [first]).concat(
          isMappings
            ? [spec.tenant('a/b')]
            : [spec.tenant('a/b', { _id: spec.idOf('a/b') })]
        )
      ),
    },
    {
      id: `${k} pull: an object named ..`,
      args: ['pull', k],
      world: spec.world(
        objectsOf(spec, [first]).concat(
          isMappings
            ? [spec.tenant('..')]
            : [spec.tenant('..', { _id: spec.idOf('..') })]
        )
      ),
    },
    {
      id: `${k} pull: a name that holds a placeholder`,
      args: ['pull', k],
      world: spec.world(
        objectsOf(spec, [first]).concat(
          isMappings
            ? [spec.tenant('${ZION_ID}')]
            : [spec.tenant('x', { _id: spec.idOf('${ZION_ID}') })]
        )
      ),
    },
    {
      id: `${k} pull: two objects whose names differ only in case`,
      args: ['pull', k],
      world: spec.world(
        objectsOf(spec, [first]).concat(
          isMappings
            ? [spec.tenant('Collide'), spec.tenant('collide')]
            : [
                spec.tenant('Collide', { _id: spec.idOf('Collide') }),
                spec.tenant('collide', { _id: spec.idOf('collide') }),
              ]
        )
      ),
    },
    {
      id: `${k} pull: a name too long for a file name`,
      args: ['pull', k],
      world: spec.world(
        objectsOf(spec, [first]).concat(
          isMappings
            ? [spec.tenant('x'.repeat(260))]
            : [spec.tenant('x', { _id: spec.idOf('x'.repeat(260)) })]
        )
      ),
    },
    {
      id: `${k} pull: text with a placeholder and with an escaped one`,
      args: ['pull', k],
      world: spec.world(
        objectsOf(spec, [first], {
          [first]: isMappings
            ? {
                description: 'uses ${ZION_A} and \\${ZION_B}',
                onCreate: {
                  type: 'text/javascript',
                  source: '// ${ZION_A} \\${ZION_B}\nreturn `${1}`;\n',
                },
              }
            : { description: 'uses ${ZION_A} and \\${ZION_B}' },
        })
      ),
    },
    {
      id: `${k} pull: the file of an object is a folder`,
      args: ['pull', k],
      dirs: [spec.fileOf(second)],
    },
    {
      id: `${k} pull: the file of an object is a folder and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      dirs: [spec.fileOf(second)],
    },
    {
      id: `${k} pull: a secret that the tenant has encrypted, and one in the clear`,
      args: ['pull', k],
      world: spec.world(
        objectsOf(spec, [first], {
          [first]: isConnectors
            ? {
                configurationProperties: {
                  csvFile: '/data/zion.csv',
                  password: encrypted('zion'),
                  clientSecret: 'clear-zion-value',
                  sharedKey: { nested: 'clear-nested-value' },
                  token: 'clear-token-value',
                },
              }
            : isProxies
              ? { authType: 'bearer', clientId: 'zion', clientSecret: 'clear-zion-value', password: undefined, userName: undefined }
              : { description: 'no secret in a mapping', password: 'clear-zion-value' },
        })
      ),
    }
  );
  if (isConnectors) {
    SCENARIOS.push(
      {
        id: `${k} pull: the connector servers are listed among the connectors`,
        args: ['pull', k],
        world: {
          ...spec.world(objectsOf(spec, [first])),
          'provisioner.openicf.connectorinfoprovider': {
            _id: 'provisioner.openicf.connectorinfoprovider',
            connectorsLocation: { directory: 'connectors' },
            remoteConnectorServers: [],
          },
        },
      },
      {
        id: `${k} pull: one object by name (-n)`,
        args: ['pull', k, '-n', second],
      },
      {
        // the ownership of the applications is read from the tenant before anything else, and the fake serves none
        id: `${k} pull: the tree uses the application layout and the tenant cannot tell what applications own`,
        args: ['pull', k],
        files: APPLICATION_TREE({ name: 'zion-app', connectorId: first }),
      }
    );
  }
  if (isMappings) {
    SCENARIOS.push({
      // the ownership of the applications is read from the tenant before anything else, and the fake serves none
      id: `${k} pull: the tree uses the application layout and the tenant cannot tell what applications own`,
      args: ['pull', k],
      files: APPLICATION_TREE({ name: 'zion-app', mappingNames: [first] }),
    });
    SCENARIOS.push({
      id: `${k} pull: a mapping with two scripts and a script that is a reference`,
      args: ['pull', k],
      world: spec.world(
        objectsOf(spec, [first], {
          [first]: {
            onUpdate: { type: 'text/javascript', source: 'a\nb\n' },
            onLink: { type: 'text/javascript', file: 'on-the-server.js' },
            validSource: { type: 'groovy', source: 'ignored' },
          },
        })
      ),
    });
  }
  if (isProxies) {
    SCENARIOS.push(
      {
        id: `${k} pull: a proxy that holds an address with a fixed host`,
        args: ['pull', k],
        world: spec.world(
          objectsOf(spec, [first], {
            [first]: {
              instanceUrl: 'https://openam-zion.example.com/',
              tokenEndpoint: 'https://openam-zion.example.com/oauth2/token',
            },
          })
        ),
      },
      {
        id: `${k} pull: a proxy that holds a name that IDM cannot read back`,
        args: ['pull', k],
        world: spec.world(
          objectsOf(spec, [first]).concat([
            spec.tenant('bad name', { _id: 'external.idm/bad name' }),
          ])
        ),
      },
      {
        id: `${k} pull: a name that is .. (-i)`,
        args: ['pull', k, ...spec.pullSelect('..')],
      },
      {
        id: `${k} pull: a name that holds a slash (-i)`,
        args: ['pull', k, ...spec.pullSelect('a/b')],
      },
      {
        // the name is compared as it is typed with the ids of the tenant, and no placeholder of it is filled in
        id: `${k} pull: a name that holds a placeholder is named (-i)`,
        args: ['pull', k, ...spec.pullSelect('${ZION_ID}')],
        world: spec.world(
          objectsOf(spec, [first]).concat([
            spec.tenant('x', { _id: spec.idOf('${ZION_ID}') }),
          ])
        ),
      },
      {
        id: `${k} pull: a name of 300 characters (-i)`,
        args: ['pull', k, ...spec.pullSelect('x'.repeat(300))],
      },
      {
        // the proxy that is named is there and cannot be written: the answer is its finding, not "not found"
        id: `${k} pull: a name that IDM cannot read back is named (-i)`,
        args: ['pull', k, ...spec.pullSelect('bad name')],
        world: spec.world(
          objectsOf(spec, [first]).concat([
            spec.tenant('bad name', { _id: 'external.idm/bad name' }),
          ])
        ),
      },
      {
        // the finding of the proxy that is named is a failure that the option does not forgive
        id: `${k} pull: a name that IDM cannot read back is named and fails although failures are allowed (-i)`,
        exit: 1,
        args: ['pull', k, ...spec.pullSelect('bad name'), '--allow-failures'],
        world: spec.world(
          objectsOf(spec, [first]).concat([
            spec.tenant('bad name', { _id: 'external.idm/bad name' }),
          ])
        ),
      },
      {
        // `Collide` is first by id and keeps the file name: naming the other one writes nothing
        id: `${k} pull: the second of two names that differ only in case is named (-i)`,
        args: ['pull', k, ...spec.pullSelect('collide')],
        world: spec.world(
          objectsOf(spec, [first]).concat([
            spec.tenant('Collide'),
            spec.tenant('collide'),
          ])
        ),
      },
      {
        // the id that is named is compared as it is typed, its case included
        id: `${k} pull: a name in another case than the name of an object (-i)`,
        args: ['pull', k, ...spec.pullSelect('Matrix-proxy')],
      }
    );
  }

  // the push
  const hasAllowFailures = !isMappings;
  SCENARIOS.push(
    {
      id: `${k} push: every object`,
      args: ['push', k],
      files: spec.files(spec.names),
      unordered: !isMappings,
    },
    {
      id: `${k} push: one object by name (-i)`,
      args: ['push', k, ...spec.pushSelect(second)],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: an object that is not in the folder (-i)`,
      args: ['push', k, ...spec.pushSelect('no-such-object')],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: the folder of the type is missing`,
      args: ['push', k],
    },
    {
      id: `${k} push: the folder of the type is missing, one object named`,
      args: ['push', k, ...spec.pushSelect(first)],
    },
    {
      id: `${k} push: the folder of the type holds nothing`,
      args: ['push', k],
      dirs: [spec.folder],
    },
    {
      id: `${k} push: a file that is not JSON next to good ones`,
      args: ['push', k],
      files: {
        ...spec.files([first, third]),
        [spec.fileOf(second)]: '{ not json\n',
      },
      unordered: !isMappings,
    },
    {
      id: `${k} push: a file that is not JSON, one other object named`,
      args: ['push', k, ...spec.pushSelect(first)],
      files: {
        ...spec.files([first]),
        [spec.fileOf(second)]: '{ not json\n',
      },
    },
    {
      id: `${k} push: the tenant refuses a write`,
      args: ['push', k],
      files: spec.files(spec.names),
      fake: {
        failRequests: [
          isMappings
            ? { method: 'PUT', path: '/openidm/config/sync' }
            : { method: 'PUT', path: writePath(second) },
        ],
      },
      unordered: !isMappings,
    },
    {
      id: `${k} push: a file that holds a placeholder that -E fills`,
      args: ['push', k, '-E', 'ZION_A=filled'],
      files: spec.files([first], {
        extra: { [first]: { description: 'uses ${ZION_A}' } },
      }),
    },
    {
      id: `${k} push: a file that holds a placeholder that nothing fills`,
      args: ['push', k],
      files: spec.files([first], {
        extra: { [first]: { description: 'uses ${ZION_NOT_SET}' } },
      }),
    },
    {
      id: `${k} push: a file that holds an escaped placeholder`,
      args: ['push', k],
      files: spec.files([first], {
        extra: { [first]: { description: 'uses \\${ZION_A}' } },
      }),
    },
    {
      id: `${k} push: a file that holds a reference to an ESV`,
      args: ['push', k],
      files: spec.files([first], {
        extra: {
          [first]: isConnectors
            ? {
                configurationProperties: {
                  csvFile: '/data/zion.csv',
                  password: '&{esv.connector.zion-csv.password}',
                },
              }
            : isProxies
              ? { password: '&{esv.remote.proxy.zion-proxy.password}' }
              : { description: 'uses &{esv.zion.description}' },
        },
      }),
    },
    {
      id: `${k} push: a file that holds a secret in the clear`,
      args: ['push', k],
      files: spec.files([first], {
        extra: {
          [first]: isConnectors
            ? {
                configurationProperties: {
                  csvFile: '/data/zion.csv',
                  password: 'clear-zion-value',
                },
              }
            : isProxies
              ? { password: 'clear-zion-value' }
              : { description: 'no secret in a mapping', password: 'clear-zion-value' },
        },
      }),
    },
    {
      id: `${k} push: a file whose id is not an id of the type`,
      args: ['push', k],
      files: isMappings
        ? {
            [spec.fileOf(first)]: json(spec.disk(first, { name: undefined })),
          }
        : spec.files([first], {
            extra: { [first]: { _id: 'managed/user' } },
          }),
    },
    {
      id: `${k} push: a file that holds no id`,
      args: ['push', k],
      files: isMappings
        ? {
            [spec.fileOf(first)]: json(spec.disk(first, { name: second })),
          }
        : spec.files([first], { extra: { [first]: { _id: undefined } } }),
    },
    {
      id: `${k} push: two files that hold one id`,
      args: ['push', k],
      files: isMappings
        ? {
            ...spec.files([first]),
            [`sync/mappings/${second}/${second}.json`]: json(spec.disk(first)),
          }
        : {
            ...spec.files([first]),
            [spec.fileOf(second)]: json(spec.disk(first)),
          },
      unordered: !isMappings,
    },
    {
      id: `${k} push: two files that hold one id and the id is named`,
      args: ['push', k, ...spec.pushSelect(first)],
      files: {
        ...spec.files([first, third]),
        ...spec.copyOf(first, `${first}-old`),
      },
    },
    {
      id: `${k} push: a stale copy of a file next to it, and another object`,
      args: ['push', k],
      files: {
        ...spec.files([first, third]),
        ...spec.copyOf(first, `${first}-old`),
      },
      unordered: !isMappings,
    },
    {
      id: `${k} push: a stale copy of a file next to it, and the other object is named`,
      args: ['push', k, ...spec.pushSelect(third)],
      files: {
        ...spec.files([first, third]),
        ...spec.copyOf(first, `${first}-old`),
      },
    },
    {
      id: `${k} push: a file that is not JSON, and the object that is named is not in the folder`,
      args: ['push', k, ...spec.pushSelect('no-such-object')],
      files: {
        ...spec.files([first]),
        [spec.fileOf(second)]: '{ not json\n',
      },
    },
    {
      id: `${k} push: the file of the object that is named is not JSON`,
      args: ['push', k, ...spec.pushSelect(first)],
      files: {
        ...spec.files([second]),
        [spec.fileOf(first)]: '{ not json\n',
      },
    },
    {
      id: `${k} push: the name given is the name of a file and not the id that the file holds`,
      args: ['push', k, ...spec.pushSelect(second)],
      files: isMappings
        ? spec.files([first])
        : {
            [spec.fileOf(second)]: json(spec.disk(first)),
          },
    },
    {
      id: `${k} push: a name that is only the end of the name of an object`,
      args: ['push', k, ...spec.pushSelect(spec.suffix)],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is only the start of the name of an object`,
      args: ['push', k, ...spec.pushSelect(spec.prefix)],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that holds a slash`,
      args: ['push', k, ...spec.pushSelect('../other')],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is ..`,
      args: ['push', k, ...spec.pushSelect('..')],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: the tree uses the application layout and an application owns one object`,
      args: ['push', k],
      files: {
        ...spec.files(spec.names),
        ...APPLICATION_TREE(
          isMappings
            ? { name: 'zion-app', mappingNames: [first] }
            : isConnectors
              ? { name: 'zion-app', connectorId: first }
              : { name: 'zion-app' }
        ),
      },
      unordered: !isMappings,
    },
    {
      id: `${k} push: the tree uses the application layout and the one object that is named is owned`,
      args: ['push', k, ...spec.pushSelect(first)],
      files: {
        ...spec.files(spec.names),
        ...APPLICATION_TREE(
          isMappings
            ? { name: 'zion-app', mappingNames: [first] }
            : isConnectors
              ? { name: 'zion-app', connectorId: first }
              : { name: 'zion-app' }
        ),
      },
    }
  );
  if (isConnectors || isMappings) {
    // a push of ALL the objects names none: a file that cannot be read fails the run although another file holds an object that was
    // written, also in a tree that keeps the objects that an application owns out of the push
    SCENARIOS.push({
      id: `${k} push: the tree uses the application layout, an application owns one object, and a file next to the others is not JSON`,
      args: ['push', k],
      files: {
        ...spec.files([second, third]),
        [spec.fileOf('broken')]: '{ not json\n',
        ...APPLICATION_TREE(
          isMappings
            ? { name: 'zion-app', mappingNames: [first] }
            : { name: 'zion-app', connectorId: first }
        ),
      },
      unordered: !isMappings,
    });
  }
  if (hasAllowFailures) {
    SCENARIOS.push(
      {
        id: `${k} push: the tenant refuses a write and failures are allowed`,
        args: ['push', k, '--allow-failures'],
        files: spec.files(spec.names),
        fake: { failRequests: [{ method: 'PUT', path: writePath(second) }] },
        unordered: true,
      },
      {
        id: `${k} push: a file that is not JSON and failures are allowed`,
        args: ['push', k, '--allow-failures'],
        files: {
          ...spec.files([first, third]),
          [spec.fileOf(second)]: '{ not json\n',
        },
        unordered: true,
      }
    );
  }
  if (!isMappings) {
    SCENARIOS.push({
      // a folder whose name ends in .json is a folder: nothing reads it as the file of an object
      id: `${k} push: a folder next to the files whose name ends in .json`,
      args: ['push', k],
      files: spec.files(spec.names),
      dirs: [`${spec.folder}/stale.json`],
      unordered: true,
    });
    SCENARIOS.push({
      // and it is not counted as a file either: a folder that holds nothing else holds no file
      id: `${k} push: the folder of the type holds nothing but a folder whose name ends in .json`,
      args: ['push', k],
      dirs: [`${spec.folder}/stale.json`],
    });
  }
  if (isMappings) {
    // files that a reference that leaves the folder of the mapping would reach, two and three levels up (one level up is a stray
    // file in the folder of the mappings, which the old push took for a mapping and failed on: the row of `../outside.js` below has it)
    const DECOYS = {
      'sync/outside.js': 'return 1;\n',
      'outside.js': 'return 1;\n',
    };
    const hostile = (id, reference, extra = {}) => ({
      id: `${k} push: ${id}`,
      args: ['push', k, ...(extra.args ?? [])],
      files: {
        [spec.fileOf(first)]: json(
          spec.disk(first, {
            onCreate: { type: 'text/javascript', file: reference },
          })
        ),
        ...DECOYS,
        ...(extra.files ?? {}),
      },
    });
    SCENARIOS.push(
      hostile('a script of a mapping that is an absolute path', '/etc/hosts'),
      hostile('a script of a mapping that starts with ~/', '~/x.js'),
      hostile(
        'a script of a mapping that goes up with a backslash',
        '..\\outside.js'
      ),
      hostile(
        'a script of a mapping that goes up three levels',
        '../../../outside.js'
      ),
      hostile(
        'a script of a mapping that starts with a drive letter',
        'C:\\x.js'
      ),
      hostile(
        'a script of a mapping that is a file of the IDM server (script/x.js)',
        'script/x.js'
      ),
      // a path that stays inside the folder is a path of the server for the library, and is not read, although the file is there
      hostile(
        'a script of a mapping that is a path inside its folder, and the file is there (scripts/x.js)',
        'scripts/x.js',
        { files: { [`sync/mappings/${first}/scripts/x.js`]: SCRIPT_TEXT('x') } }
      ),
      hostile(
        'a script of a mapping that starts with ./, and the file is there',
        `./${first}.onCreate.js`,
        { files: { [`sync/mappings/${first}/${first}.onCreate.js`]: SCRIPT_TEXT(first) } }
      ),
      hostile(
        'a script of a mapping that leaves the folder, and the mapping is named',
        '../outside.js',
        { args: ['-i', first] }
      ),
      hostile(
        'a script of a mapping that leaves the folder, and another mapping is named',
        '../outside.js',
        { args: ['-i', second], files: spec.files([second]) }
      ),
      {
        // the walk of the references goes below the top level of the mapping, as the old push did
        id: `${k} push: a script of a mapping that leaves the folder, nested in a property`,
        args: ['push', k],
        files: {
          [spec.fileOf(first)]: json(
            spec.disk(first, {
              properties: [
                {
                  target: 'x',
                  transform: { type: 'text/javascript', file: '../outside.js' },
                },
              ],
            })
          ),
          ...DECOYS,
        },
      },
      {
        id: `${k} push: the file of a mapping itself leaves the folder`,
        args: ['push', k],
        files: {
          [spec.fileOf(first)]: json(spec.disk(first, { file: '../../outside.js' })),
          [`sync/mappings/${first}/${first}.onCreate.js`]: SCRIPT_TEXT(first),
          ...DECOYS,
        },
      },
      {
        id: `${k} push: the file of a mapping itself leaves the folder, and the mapping is named`,
        args: ['push', k, '-i', first],
        files: {
          [spec.fileOf(first)]: json(spec.disk(first, { file: '../../outside.js' })),
          [`sync/mappings/${first}/${first}.onCreate.js`]: SCRIPT_TEXT(first),
          ...DECOYS,
        },
      },
      {
        id: `${k} push: the mappings that the tenant holds are replaced, and -y is given`,
        args: ['push', k, '-y'],
        files: spec.files([first]),
        world: spec.world(objectsOf(spec, [second, third])),
      },
      {
        id: `${k} push: the mappings that the tenant holds are replaced, and --dry-run is given`,
        args: ['push', k, '--dry-run'],
        files: spec.files([first, second]),
        world: spec.world(objectsOf(spec, [second, third])),
      },
      {
        id: `${k} push: the mappings that the tenant holds are replaced, and -y and -d are given`,
        args: ['push', k, '-y', '-d'],
        files: spec.files([first, second]),
        world: spec.world(objectsOf(spec, [second, third])),
      },
      {
        id: `${k} push: the folder holds every mapping that the tenant holds and one more`,
        args: ['push', k],
        files: spec.files([first, second]),
        world: spec.world(objectsOf(spec, [second])),
      },
      {
        id: `${k} push: a mapping is named and the tenant holds others that the folder lacks`,
        args: ['push', k, '-i', first],
        files: spec.files([first]),
        world: spec.world(objectsOf(spec, [second, third])),
      },
      {
        id: `${k} push: the tenant holds no sync configuration`,
        args: ['push', k],
        files: spec.files([first]),
        world: spec.world([]),
      },
      {
        id: `${k} push: a mapping is named and the tenant holds no sync configuration`,
        args: ['push', k, '-i', first],
        files: spec.files([first]),
        world: spec.world([]),
      },
      {
        // a mapping that carries the id of a mapping configuration of its own is written there, not into the sync configuration
        id: `${k} push: a mapping whose file holds the id of a mapping configuration, and the mapping is named`,
        args: ['push', k, '-i', first],
        files: spec.files([first], {
          extra: { [first]: { _id: `mapping/${first}` } },
        }),
      },
      {
        id: `${k} push: the sync configuration of the tenant cannot be read`,
        args: ['push', k],
        files: spec.files([first]),
        world: spec.world(objectsOf(spec, [second, third])),
        fake: { failRequests: [{ method: 'GET', path: '/openidm/config/sync' }] },
      },
      {
        id: `${k} push: --dry-run and a file of the folder that is not JSON`,
        args: ['push', k, '--dry-run'],
        files: {
          ...spec.files([first]),
          [spec.fileOf(second)]: '{ not json\n',
        },
        world: spec.world(objectsOf(spec, [second, third])),
      },
      {
        id: `${k} push: the tenant holds mappings that the folder lacks, and a file of the folder is not JSON`,
        args: ['push', k],
        files: {
          ...spec.files([first]),
          [spec.fileOf(second)]: '{ not json\n',
        },
        world: spec.world(objectsOf(spec, [second, third])),
      },
      {
        id: `${k} push: --dry-run and a mapping that is named`,
        args: ['push', k, '-i', first, '--dry-run'],
        files: spec.files([first]),
      },
      {
        id: `${k} push: --dry-run in a tree that uses the application layout`,
        args: ['push', k, '--dry-run'],
        files: {
          ...spec.files(spec.names),
          ...APPLICATION_TREE({ name: 'zion-app', mappingNames: [first] }),
        },
        world: spec.world(objectsOf(spec, [second, third])),
      }
   ,
      {
        // a configuration without a list of mappings holds none that a replacement could delete: the push is the first set
        id: `${k} push: the sync configuration of the tenant holds no list of mappings`,
        args: ['push', k],
        files: spec.files([first]),
        world: { sync: { _id: 'sync' } },
      },
      {
        id: `${k} push: the sync configuration of the tenant holds no list of mappings, and -y is given`,
        args: ['push', k, '-y'],
        files: spec.files([first]),
        world: { sync: { _id: 'sync' } },
      },
      {
        id: `${k} push: the sync configuration of the tenant holds no list of mappings, and --dry-run is given`,
        args: ['push', k, '--dry-run'],
        files: spec.files([first]),
        world: { sync: { _id: 'sync' } },
      },
      {
        id: `${k} push: the sync configuration of the tenant holds a list of mappings that is a text`,
        args: ['push', k],
        files: spec.files([first]),
        world: { sync: { _id: 'sync', mappings: 'none' } },
      },
      {
        // the replacement deletes a mapping that has no name too: the question counts it, and the plan names the count
        id: `${k} push: the tenant holds a mapping that has no name`,
        args: ['push', k],
        files: spec.files([first]),
        world: {
          sync: {
            _id: 'sync',
            mappings: [{ source: 'a', target: 'b' }, ...objectsOf(spec, [first])],
          },
        },
      },
      {
        id: `${k} push: the tenant holds a mapping that has no name, and --dry-run is given`,
        args: ['push', k, '--dry-run'],
        files: spec.files([first]),
        world: {
          sync: {
            _id: 'sync',
            mappings: [{ source: 'a', target: 'b' }, ...objectsOf(spec, [first])],
          },
        },
      },
      {
        // the tenant holds a mapping that the folder lacks and two that have no name that is a text (one has none, one an empty one):
        // the question counts the three, and the words give the name and the count of the others, in the plural
        id: `${k} push: the tenant holds a mapping that the folder lacks and two that have no name`,
        args: ['push', k],
        files: spec.files([first]),
        world: {
          sync: {
            _id: 'sync',
            mappings: [
              { source: 'a', target: 'b' },
              { name: '', source: 'c', target: 'd' },
              ...objectsOf(spec, [first, second]),
            ],
          },
        },
      },
      {
        id: `${k} push: the tenant holds a mapping that the folder lacks and two that have no name, and --dry-run is given`,
        args: ['push', k, '--dry-run'],
        files: spec.files([first]),
        world: {
          sync: {
            _id: 'sync',
            mappings: [
              { source: 'a', target: 'b' },
              { name: '', source: 'c', target: 'd' },
              ...objectsOf(spec, [first, second]),
            ],
          },
        },
      }
    );
    // the folder of the mappings that holds no mapping folder: the library refuses the replacement of the sync configuration with an
    // empty list before it reads anything, and the dry run says so too (and that nothing was replaced) instead of finding no fault
    for (const [what, row] of Object.entries({
      'holds a file and no mapping folder': {
        files: { [`${spec.folder}/notes.txt`]: 'notes\n' },
      },
      'holds nothing': { dirs: [spec.folder] },
    })) {
      for (const flag of ['--dry-run', '-y']) {
        SCENARIOS.push({
          id: `${k} push: the folder of the mappings ${what}, and ${flag} is given`,
          args: ['push', k, flag],
          ...row,
          world: spec.world(objectsOf(spec, [first, second])),
        });
      }
    }
    // a mapping folder that has the name of the folder that the dry run adds to the listing for its check: the added one takes another name,
    // and the folder of the user is checked and pushed as any other (a broken one fails the dry run and the push, a good one passes both)
    const DRY_RUN_NAME = 'frodo-dry-run';
    for (const [what, files] of Object.entries({
      'that is not JSON': {
        ...spec.files([first]),
        [spec.fileOf(DRY_RUN_NAME)]: '{ not json\n',
      },
      'that holds a mapping': spec.files([first, DRY_RUN_NAME]),
    })) {
      for (const flag of ['--dry-run', '-y']) {
        SCENARIOS.push({
          id: `${k} push: a mapping folder named like the folder of the dry run ${what}, and ${flag} is given`,
          args: ['push', k, flag],
          files,
          world: spec.world(objectsOf(spec, [first, DRY_RUN_NAME])),
        });
      }
    }
    // the dry run checks the folder as the push does: a folder that the push refuses is refused by --dry-run too, with the same words
    // and exit code 1, and neither sends a write. The ESV placeholders are the one check that the dry run cannot make (the library asks the
    // tenant for the ESVs only when it is about to write), so the dry run says so.
    const REFUSED_FOLDERS = {
      'two folders that hold one name': {
        files: { ...spec.files([first]), ...spec.copyOf(first, 'zzz') },
      },
      'a script that leaves the folder': {
        files: {
          [spec.fileOf(first)]: json(
            spec.disk(first, {
              onCreate: { type: 'text/javascript', file: '../outside.js' },
            })
          ),
          'sync/mappings/outside.js': 'return 1;\n',
        },
      },
      'a script file that is not there': {
        files: { [spec.fileOf(first)]: json(spec.disk(first)) },
      },
      'a file that holds the id of a mapping configuration': {
        files: spec.files([first], {
          extra: { [first]: { _id: `mapping/${first}` } },
        }),
      },
      'a mapping folder that is a link out of the tree': {
        files: spec.files([first]),
        links: {
          [`sync/mappings/${second}`]: {
            [`${second}.json`]: json(spec.disk(second)),
            [`${second}.onCreate.js`]: SCRIPT_TEXT(second),
          },
        },
      },
      'a file that names an ESV that the tenant does not hold': {
        files: spec.files([first], {
          extra: { [first]: { description: 'uses &{esv.zion.description}' } },
        }),
      },
    };
    for (const [what, row] of Object.entries(REFUSED_FOLDERS)) {
      for (const flag of ['--dry-run', '-y']) {
        SCENARIOS.push({
          id: `${k} push: ${what}, and ${flag} is given`,
          args: ['push', k, flag],
          files: row.files,
          links: row.links,
          world: spec.world(objectsOf(spec, [first, second, third])),
        });
      }
    }
    SCENARIOS.push(
      {
        id: `${k} push: a script file that is missing`,
        args: ['push', k],
        files: {
          [spec.fileOf(first)]: json(spec.disk(first)),
        },
      },
      {
        id: `${k} push: a script of a mapping that leaves the folder`,
        args: ['push', k],
        files: {
          [spec.fileOf(first)]: json(
            spec.disk(first, {
              onCreate: { type: 'text/javascript', file: '../outside.js' },
            })
          ),
          'sync/mappings/outside.js': 'return 1;\n',
        },
      },
      {
        id: `${k} push: the mappings that the tenant holds are replaced`,
        args: ['push', k],
        files: spec.files([first]),
        world: spec.world(objectsOf(spec, [second, third])),
      }
    );
  }
}

/**
 * The tenant of a push of all the mappings, unless the scenario says what the tenant holds: a push of all the mappings of a
 * tree that does not use the application layout replaces the `sync` configuration, and asks first when the tenant holds a
 * mapping that the folder lacks (and refuses without a terminal). So that a row is about what its title says and not about that
 * question, the tenant holds the mappings that the files of the row give, and the question has nothing to ask. The rows of the
 * question name what the tenant holds.
 */
function worldOfFolder(spec, files = {}) {
  const names = new Set();
  for (const [file, text] of Object.entries(files)) {
    if (!/^sync\/mappings\/[^/]+\/[^/]+\.json$/.test(file)) continue;
    try {
      const name = JSON.parse(text).name;
      if (typeof name === 'string') names.add(name);
    } catch {
      // a file that is not JSON gives no mapping
    }
  }
  return spec.world([...names].map((name) => spec.tenant(name)));
}

/** Whether the scenario pushes all the mappings of a tree that does not use the application layout, without saying so with -y or -d. */
function replacesAllWithoutAnswer(scenario) {
  return (
    scenario.args[0] === 'push' &&
    scenario.args[1] === 'connector-mappings' &&
    !scenario.args.some((arg) =>
      ['-i', '-n', '--name', '-y', '--yes', '-d', '--dry-run'].includes(arg)
    ) &&
    !('frodo-config-manager.json' in (scenario.files ?? {}))
  );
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

suite('the connector side of the IDM configuration against a fake tenant', () => {
  let home;
  let work;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-connector-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-connector-work-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Runs one scenario and answers what it did, in a form that does not depend on the machine. */
  async function run(scenario) {
    const spec = SPECS[scenario.args[1]];
    const record = path.join(home, 'requests.jsonl');
    const world =
      scenario.world ??
      (replacesAllWithoutAnswer(scenario)
        ? worldOfFolder(spec, scenario.files)
        : spec.world(objectsOf(spec)));
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      idmEntities: world,
      ...(scenario.fake ?? {}),
    });
    for (const [file, text] of Object.entries(scenario.files ?? {})) {
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.writeFileSync(path.join(work, file), text);
    }
    for (const dir of scenario.dirs ?? []) {
      fs.mkdirSync(path.join(work, dir), { recursive: true });
    }
    // a link in the working directory to a folder that is outside it: `links` says where the link is and what the folder holds
    for (const [link, held] of Object.entries(scenario.links ?? {})) {
      const outside = path.join(home, 'outside', link);
      for (const [file, text] of Object.entries(held)) {
        fs.mkdirSync(path.dirname(path.join(outside, file)), { recursive: true });
        fs.writeFileSync(path.join(outside, file), text);
      }
      fs.mkdirSync(path.dirname(path.join(work, link)), { recursive: true });
      fs.symlinkSync(outside, path.join(work, link));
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
    const sent = readRequests(record)
      .filter(({ url }) => !LOGIN.test(url))
      .map(({ method, url, body }) => ({
        line: `${method} ${decodeURIComponent(url).replace(/^.*\/(json|openidm)\//, '/$1/')}${
          body
            ? ` #${createHash('sha256').update(body).digest('hex').slice(0, 10)}`
            : ''
        }`,
        body: body ? JSON.parse(body) : undefined,
      }));
    if (scenario.unordered) sent.sort((a, b) => a.line.localeCompare(b.line));
    const after = treeOf(work);
    const emptyFolders = emptyFoldersOf(work).filter(
      (folder) => !foldersBefore.includes(folder)
    );
    // what the run wrote or changed, not what the scenario put there
    const files = Object.fromEntries(
      Object.entries(after).filter(([file, text]) => before[file] !== text)
    );
    const scrub = (text) =>
      text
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
    const lines = (text) =>
      scrub(text)
        .split('\n')
        .filter(
          (line) =>
            !/^$|ExperimentalWarning|trace-warnings|^Connected to|^Running frodo|^Logging in|^Warning:.*API version/.test(
              line
            )
        )
        .join('\n');
    return {
      code: result.code,
      requests: sent.map(({ line }) => line),
      bodies: sent
        .filter(({ body }) => body !== undefined)
        .map(({ line, body }) => ({ [line]: body })),
      files,
      emptyFolders,
      untouched: Object.keys(before).filter((file) => after[file] === before[file]),
      stdout: lines(result.stdout),
      stderr: lines(result.stderr),
    };
  }

  it('has one scenario per title', () => {
    const titles = SCENARIOS.map(({ id }) => id);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it.each([
    ['without a flag', []],
    ['--dry-run', ['--dry-run']],
    ['--yes', ['--yes']],
    ['--dry-run --yes', ['--dry-run', '--yes']],
  ])(
    'issue #1671: push connector-mappings with sync/mappings as a file (%s)',
    async (_mode, flags) => {
      const done = await run({
        args: ['push', 'connector-mappings', ...flags],
        files: { 'sync/mappings': 'not a directory\n' },
      });
      expect(done.code).toBe(1);
      const output = [done.stdout, done.stderr]
        .filter(Boolean)
        .join('\n')
        .split('\n')
        .filter((line) => !line.startsWith('Experimental feature in use:'))
        .join('\n');
      expect({ requests: done.requests, bodies: done.bodies, output }).toEqual({
        requests: [],
        bodies: [],
        output: [
          'Error importing connector mappings',
          'Error listing the folder sync/mappings',
          "  The path 'sync/mappings' is a file, not a directory.",
        ].join('\n'),
      });
    },
    TIMEOUT
  );

  it.each(SCENARIOS.map((scenario) => [scenario.id, scenario]))(
    '%s',
    async (_title, scenario) => {
      const done = await run(scenario);
      expect({
        code: done.code,
        requests: done.requests,
        bodies: done.bodies,
        written: done.files,
        emptyFolders: done.emptyFolders,
        untouched: done.untouched,
      }).toMatchSnapshot('what the tenant and the tree saw');
      expect({ stdout: done.stdout, stderr: done.stderr }).toMatchSnapshot(
        'what the command printed'
      );
    },
    TIMEOUT
  );
});
