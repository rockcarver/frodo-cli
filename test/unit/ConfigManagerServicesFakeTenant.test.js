import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull services` and `config push services`, driven as the real CLI of this checkout against a fake tenant (the table runner
 * is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). A realm holds a list of
 * services; a service of the list is read with its settings and its next descendents (`id-repositories` has the identity stores
 * below it), and a push writes each service with its own `PUT`, then each next descendent with its own `PUT`.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of this type were used (the base
 * commit of the pull request that added this file), with the library 5.0.0-73. The commit that moves the type onto the library
 * re-records the rows that change, and says in its message why each changes; the difference between the snapshot of that commit
 * and the one before it is the differential of the move.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The realms of the tenant. */
const REALMS = ['alpha', 'bravo'];

/** The type of a service as the tenant describes it. */
const typeOf = (id) => ({ _id: id, name: id, collection: true });

/** A next descendent: an identity store of `id-repositories`. */
const descendent = (id, type, extra = {}) => ({
  _id: id,
  _type: { _id: type, name: type, collection: true },
  ...extra,
});

/** A service as the fake tenant holds it. */
const service = (id, extra = {}) => ({ _id: id, ...extra });

/** The services of the realm alpha: one with next descendents and settings, one with settings, two without. */
const alphaServices = () => [
  service('id-repositories', {
    body: { sessionTimeout: 30, enabled: true },
    nextDescendents: [
      descendent('OpenDJ', 'LDAPv3ForOpenDS', {
        ldapsettings: { host: 'ds.example.com' },
      }),
      descendent('Embedded', 'LDAPv3ForOpenDS'),
    ],
  }),
  service('oauth-oidc', { body: { defaults: { issueRefreshToken: true } } }),
  service('email', { body: { port: 25 } }),
  service('DataStoreService', { body: { note: 'never pulled' } }),
];

/** The services of the realm bravo. */
const bravoServices = () => [
  service('validation', {
    body: { validGotoDestinations: ['https://zion.example.com/*'] },
  }),
  service('session'),
];

/** What the tenant holds, as `{ <realm>: [service] }`. */
const defaultWorld = () => ({ alpha: alphaServices(), bravo: bravoServices() });

/** The realm alpha with two services whose ids start alike (`email` and `email2`), each with a next descendent. */
const alikeWorld = () => ({
  alpha: [
    service('email', {
      body: { smtpPort: 1 },
      nextDescendents: [descendent('one', 'T', { a: 1 })],
    }),
    service('email2', {
      body: { smtpPort: 2 },
      nextDescendents: [descendent('two', 'T', { b: 1 })],
    }),
    service('session', { body: { t: 1 } }),
  ],
  bravo: [],
});

/** The files of a service as a pull writes them: its JSON and the JSON of each next descendent. */
function serviceFiles(realm, serviceData, { id = serviceData._id } = {}) {
  const base = `realms/${realm}/services`;
  const files = {
    [`${base}/${id}.json`]: json({
      _id: '',
      _rev: '1',
      _type: typeOf(id),
      ...(serviceData.body ?? {}),
    }),
  };
  for (const next of serviceData.nextDescendents ?? []) {
    files[`${base}/${id}/${next._id}.json`] = json(next);
  }
  return files;
}

/** The files of several services of one realm. */
const treeOf = (realm, services) =>
  Object.assign({}, ...services.map((s) => serviceFiles(realm, s)));

/**
 * The files of one realm of the tree that the end-to-end tests of `push services` push (written by fr-config-manager), read as they
 * are, so that a change of the fixtures is a change of the row. The file of `oauth-oidc` holds an empty `nextDescendents` member.
 */
const FIXTURE_REALMS = fileURLToPath(
  new URL('../e2e/exports/fr-config-manager/forgeops/realms', import.meta.url)
);
function fixtureRealm(realm) {
  const files = {};
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else
        files[path.posix.join('realms', path.relative(FIXTURE_REALMS, file))] =
          fs.readFileSync(file, 'utf8');
    }
  };
  walk(path.join(FIXTURE_REALMS, realm));
  return files;
}

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

const alpha = alphaServices();
const bravo = bravoServices();
const [idRepositories, oauth, email] = alpha;
const everything = { ...treeOf('alpha', alpha), ...treeOf('bravo', bravo) };
const oneRoot = () => service('root-service', { body: { rootSetting: 1 } });

// ---------------------------------------------------------------------------------------------------------------------------
// pull: realms/<realm>/services/<service id>.json and realms/<realm>/services/<service id>/<descendent id>.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  { id: 'services pull: every realm', args: ['pull', 'services'] },
  { id: 'services pull: one realm', args: ['pull', 'services', 'alpha'] },
  {
    id: 'services pull: one realm, files of an earlier pull and a file that is not a service are there',
    args: ['pull', 'services', 'alpha'],
    files: {
      'realms/alpha/services/email.json': '{"old":true}\n',
      'realms/alpha/services/notes.txt': 'keep\n',
      'realms/alpha/services/id-repositories/Gone.json': '{"gone":true}\n',
    },
  },
  {
    id: 'services pull: a service by its id',
    args: ['pull', 'services', 'alpha', '-i', 'oauth-oidc'],
  },
  {
    id: 'services pull: a service by its id, the option of the long form',
    args: ['pull', 'services', 'alpha', '--service-id', 'id-repositories'],
  },
  {
    id: 'services pull: a service by its name',
    args: ['pull', 'services', 'alpha', '-n', 'email'],
  },
  {
    id: 'services pull: a service by its id, the realm is not named',
    args: ['pull', 'services', '-i', 'session'],
  },
  {
    id: 'services pull: a service by its id that every realm has',
    args: ['pull', 'services', '-i', 'email'],
    world: {
      alpha: alphaServices(),
      bravo: [service('email', { body: { port: 587 } })],
    },
  },
  {
    id: 'services pull: a service by its id that the realm does not have',
    args: ['pull', 'services', 'alpha', '-i', 'session'],
  },
  {
    id: 'services pull: a service is named, the id of another one of the realm starts with it',
    args: ['pull', 'services', 'alpha', '-i', 'email'],
    world: alikeWorld(),
  },
  {
    id: 'services pull: a service is named, the id of another one of the realm starts with it and that one cannot be read',
    args: ['pull', 'services', 'alpha', '-i', 'email'],
    world: alikeWorld(),
    fake: { failRequests: [{ method: 'GET', path: '/services/email2' }] },
  },
  {
    id: 'services pull: a service by its id that no realm has',
    args: ['pull', 'services', '-i', 'nothing'],
  },
  {
    id: 'services pull: a service by its id that the realm does not have, with --allow-failures',
    exit: 1,
    args: ['pull', 'services', 'alpha', '-i', 'session', '--allow-failures'],
  },
  {
    id: 'services pull: the service that is named is DataStoreService',
    args: ['pull', 'services', 'alpha', '-i', 'DataStoreService'],
  },
  {
    id: 'services pull: the root realm of a Cloud tenant is named',
    args: ['pull', 'services', '/'],
  },
  {
    id: 'services pull: a service is named in the root realm of a Cloud tenant',
    args: ['pull', 'services', '/', '-i', 'email'],
  },
  {
    id: 'services pull: a realm that has no services',
    args: ['pull', 'services', 'alpha'],
    world: { alpha: [], bravo: bravoServices() },
  },
  {
    id: 'services pull: every realm, one of them has no services',
    args: ['pull', 'services'],
    world: { alpha: [], bravo: bravoServices() },
  },
  {
    id: 'services pull: a tenant that holds no services',
    args: ['pull', 'services'],
    world: { alpha: [], bravo: [] },
  },
  {
    id: 'services pull: a realm that the tenant does not list',
    args: ['pull', 'services', 'charlie'],
  },
  {
    id: 'services pull: the services of a realm that the fake does not know',
    args: ['pull', 'services', 'alpha'],
    world: { bravo: bravoServices() },
  },
  {
    id: 'services pull: the list of realms cannot be read',
    args: ['pull', 'services'],
    fake: { failRequests: [{ method: 'GET', path: 'global-config/realms' }] },
  },
  {
    id: 'services pull: the list of the services of a realm cannot be read',
    args: ['pull', 'services'],
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/realm-config/services?_action=nextdescendents',
          nth: 1,
        },
      ],
    },
  },
  {
    id: 'services pull: the list of the services of the first realm cannot be read, with --allow-failures',
    args: ['pull', 'services', '--allow-failures'],
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/realm-config/services?_action=nextdescendents',
          nth: 1,
        },
      ],
    },
  },
  {
    id: 'services pull: one service cannot be read',
    args: ['pull', 'services', 'alpha'],
    fake: { failRequests: [{ method: 'GET', path: '/services/oauth-oidc' }] },
  },
  {
    id: 'services pull: one service cannot be read, with --allow-failures',
    args: ['pull', 'services', 'alpha', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: '/services/oauth-oidc' }] },
  },
  {
    id: 'services pull: two services cannot be read',
    args: ['pull', 'services', 'alpha'],
    fake: {
      failRequests: [
        { method: 'GET', path: '/services/oauth-oidc' },
        { method: 'GET', path: '/services/email' },
      ],
    },
  },
  {
    id: 'services pull: one service cannot be read, another one is named',
    args: ['pull', 'services', 'alpha', '-i', 'email'],
    fake: { failRequests: [{ method: 'GET', path: '/services/oauth-oidc' }] },
  },
  {
    id: 'services pull: a service is named, the list of the services of the realm cannot be read',
    args: ['pull', 'services', 'alpha', '-i', 'email'],
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/realm-config/services?_action=nextdescendents',
          nth: 1,
        },
      ],
    },
  },
  // since frodo-lib 5.0.0-83 (https://github.com/rockcarver/frodo-lib/pull/1391) the library refuses a listed id that is not a
  // plain id before it sends a request. The entry with the empty `_id` is a service that could not be read (its finding has the
  // id `alpha/`), no request is sent for it, and the command, which narrows the findings to the service that was named, does
  // not report it: the named service is pulled and the exit is 0
  {
    id: 'services pull: a service is named, an entry of the answer has no id',
    args: ['pull', 'services', 'alpha', '-i', 'email'],
    world: { alpha: [service(''), service('email', { body: { port: 25 } })] },
  },
  {
    id: 'services pull: a service is named, a next descendent of another service has its type',
    args: ['pull', 'services', 'alpha', '-i', 'email'],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [descendent('Same', 'email')],
        }),
        service('email', { body: { port: 25 } }),
      ],
    },
  },
  {
    id: 'services pull: the next descendents of a service cannot be read',
    args: ['pull', 'services', 'alpha'],
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/services/id-repositories?_action=nextdescendents',
        },
      ],
    },
  },
  {
    id: 'services pull: a Cloud tenant does not offer the next descendents of a service',
    args: ['pull', 'services'],
    fake: {
      realmServices: {
        realms: defaultWorld(),
        unavailable: ['id-repositories', 'DataStoreService'],
      },
    },
  },
  {
    id: 'services pull: a Cloud tenant does not offer the service that is named',
    args: ['pull', 'services', 'alpha', '-i', 'id-repositories'],
    fake: {
      realmServices: {
        realms: defaultWorld(),
        unavailable: ['id-repositories'],
      },
    },
  },
  {
    id: 'services pull: the ForgeOps root realm',
    args: ['pull', 'services'],
    deploy: 'forgeops',
    world: { '/': [oneRoot()], ...defaultWorld() },
  },
  {
    id: 'services pull: the ForgeOps root realm, named',
    args: ['pull', 'services', '/'],
    deploy: 'forgeops',
    world: { '/': [oneRoot(), service('DataStoreService')], ...defaultWorld() },
  },
  {
    id: 'services pull: ForgeOps, DataStoreService in a realm',
    args: ['pull', 'services', 'alpha'],
    deploy: 'forgeops',
    world: { '/': [oneRoot()], ...defaultWorld() },
  },
  {
    id: 'services pull: ForgeOps, a service is named in the root realm',
    args: ['pull', 'services', '/', '-i', 'root-service'],
    deploy: 'forgeops',
    world: { '/': [oneRoot()], ...defaultWorld() },
  }
);

// what a pull makes of a service
add(
  {
    id: 'services pull: a service that holds a placeholder in its settings',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [
        service('placeholder', {
          body: { url: 'https://${HOST}/am', escaped: '\\${HOST}' },
        }),
      ],
    },
  },
  {
    id: 'services pull: a service that holds a placeholder in its settings is named',
    args: ['pull', 'services', 'alpha', '-i', 'placeholder'],
    world: {
      alpha: [
        service('placeholder', {
          body: { url: 'https://${HOST}/am', escaped: '\\${HOST}' },
        }),
        service('other', { body: { note: 'not named' } }),
      ],
    },
  },
  {
    id: 'services pull: a service that holds an ESV placeholder in its settings',
    args: ['pull', 'services', 'alpha'],
    world: { alpha: [service('esv', { body: { url: '&{esv.service.url}' } })] },
  },
  {
    id: 'services pull: a service that holds the properties that a tenant adds',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [
        service('extras', {
          body: {
            location: 'realm',
            lastModifiedDate: 1,
            lastModifiedBy: 'someone',
            createdBy: 'someone',
            creationDate: 1,
            _rev: '42',
            zeta: 1,
            alpha: 2,
          },
        }),
      ],
    },
  },
  // frodo-lib 5.0.0-83: `a/b` and `..` are refused before a request, in the order of the list, as services that could not be read
  {
    id: 'services pull: a service whose id is a path',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [service('a/b', { body: { a: 1 } }), service('..'), service('ok')],
    },
  },
  {
    id: 'services pull: a service whose id holds a percent sign and a colon',
    args: ['pull', 'services', 'alpha'],
    world: { alpha: [service('a%2Fb'), service('a:b'), service('a b')] },
  },
  {
    id: 'services pull: a service whose id is long',
    args: ['pull', 'services', 'alpha'],
    world: { alpha: [service('S'.repeat(300))] },
  },
  {
    id: 'services pull: two services whose ids differ only in case',
    args: ['pull', 'services', 'alpha'],
    world: { alpha: [service('same'), service('SAME')] },
  },
  {
    id: 'services pull: a next descendent whose id is a path',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [
            descendent('a/b', 'T'),
            descendent('..', 'T'),
            descendent('ok', 'T'),
          ],
        }),
      ],
    },
  },
  {
    id: 'services pull: two next descendents whose ids differ only in case',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [descendent('one', 'T'), descendent('ONE', 'T')],
        }),
      ],
    },
  },
  {
    id: 'services pull: two next descendents with one id and two types',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [descendent('one', 'T1'), descendent('one', 'T2')],
        }),
      ],
    },
  },
  {
    id: 'services pull: two next descendents with one id and two types, another service of the realm is named',
    args: ['pull', 'services', 'alpha', '-i', 'email'],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [descendent('one', 'T1'), descendent('one', 'T2')],
        }),
        service('email', { body: { port: 25 } }),
      ],
    },
  },
  {
    id: 'services pull: two next descendents with one id and two types, with --allow-failures',
    args: ['pull', 'services', 'alpha', '--allow-failures'],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [descendent('one', 'T1'), descendent('one', 'T2')],
        }),
        service('email', { body: { port: 25 } }),
      ],
    },
  },
  {
    id: 'services pull: a next descendent that holds a placeholder',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [descendent('one', 'T', { host: '${DS_HOST}' })],
        }),
      ],
    },
  },
  {
    id: 'services pull: a service that has a next descendent and is named',
    args: ['pull', 'services', 'alpha', '-i', 'id-repositories'],
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: realms/<realm>/services/<service id>.json and realms/<realm>/services/<service id>/<descendent id>.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'services push: every realm',
    args: ['push', 'services'],
    files: everything,
    unordered: true,
  },
  {
    id: 'services push: one realm',
    args: ['push', 'services', 'alpha'],
    files: everything,
    unordered: true,
  },
  {
    id: 'services push: a service by its id, every realm',
    args: ['push', 'services', '-i', 'email'],
    files: {
      ...everything,
      ...treeOf('bravo', [service('email', { body: { port: 587 } })]),
    },
    unordered: true,
  },
  {
    id: 'services push: a service by its id, one realm',
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc'],
    files: everything,
  },
  {
    id: 'services push: a service by its name',
    args: ['push', 'services', 'alpha', '-n', 'id-repositories'],
    files: everything,
    unordered: true,
  },
  {
    id: 'services push: a service by its id that no file holds',
    args: ['push', 'services', 'alpha', '-i', 'session'],
    files: everything,
  },
  {
    id: 'services push: a service by its id that no file holds, with --allow-failures',
    args: ['push', 'services', 'alpha', '-i', 'session', '--allow-failures'],
    files: everything,
  },
  {
    id: 'services push: a service by its id that no realm holds',
    args: ['push', 'services', '-i', 'nothing'],
    files: everything,
  },
  {
    id: 'services push: a service by its id, a file next to it cannot be read',
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc'],
    files: { ...everything, 'realms/alpha/services/broken.json': '{ not json' },
  },
  {
    id: 'services push: a service by its id that no file holds, a file cannot be read',
    args: ['push', 'services', 'alpha', '-i', 'session'],
    files: { ...everything, 'realms/alpha/services/broken.json': '{ not json' },
  },
  {
    id: 'services push: a service is named in other letters than the id of its file holds',
    args: ['push', 'services', 'alpha', '-i', 'EMAIL'],
    files: {
      'realms/alpha/services/email.json': json({
        _id: '',
        _type: typeOf('email'),
        smtpPort: 1,
      }),
    },
  },
  {
    id: 'services push: a service is named, a file next to it cannot be read and its name holds a control character',
    args: ['push', 'services', 'alpha', '-i', 'email'],
    files: {
      'realms/alpha/services/email.json': json({
        _id: '',
        _type: typeOf('email'),
        smtpPort: 25,
      }),
      'realms/alpha/services/Bro\u001b[31mken.json': '{ not json',
    },
  },
  {
    id: 'services push: a service is named by a number, a file holds a number for the id of its type',
    args: ['push', 'services', 'alpha', '-i', '5'],
    files: {
      'realms/alpha/services/five.json': json({
        _id: '',
        _type: { _id: 5 },
        smtpPort: 1,
      }),
    },
  },
  {
    id: 'services push: the file of a service is named by its id, not like the id of its content',
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc'],
    files: {
      'realms/alpha/services/whatever.json': json({
        _id: '',
        _type: typeOf('oauth-oidc'),
        defaults: { issueRefreshToken: true },
      }),
    },
  },
  {
    id: 'services push: the root realm of a Cloud tenant is named',
    args: ['push', 'services', '/'],
    files: { ...everything, ...treeOf('root', [oneRoot()]) },
  },
  {
    id: 'services push: the root realm of a Cloud tenant is named, and has no folder',
    args: ['push', 'services', '/'],
    files: treeOf('alpha', [oauth]),
  },
  {
    id: 'services push: every realm, the requests in the order of the folders',
    args: ['push', 'services'],
    files: everything,
  },
  {
    id: 'services push: a folder of the root realm among the realms of a Cloud tenant',
    args: ['push', 'services'],
    files: { ...treeOf('alpha', [oauth]), ...treeOf('root', [oneRoot()]) },
    unordered: true,
  },
  {
    id: 'services push: no folder of realms',
    args: ['push', 'services'],
  },
  {
    id: 'services push: no folder of realms, a realm is named',
    args: ['push', 'services', 'alpha'],
  },
  {
    id: 'services push: no folder of realms, a service is named',
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc'],
  },
  {
    id: 'services push: a realm that is named has no folder of services',
    args: ['push', 'services', 'bravo'],
    files: treeOf('alpha', alpha),
  },
  {
    id: 'services push: a realm that is named has no folder of services, a service is named',
    args: ['push', 'services', 'bravo', '-i', 'session'],
    files: treeOf('alpha', alpha),
  },
  {
    id: 'services push: a realm that is not named has no folder of services',
    args: ['push', 'services'],
    files: treeOf('alpha', [oauth]),
    dirs: ['realms/bravo'],
  },
  {
    id: 'services push: a folder of services that is empty',
    args: ['push', 'services', 'alpha'],
    dirs: ['realms/alpha/services'],
  },
  {
    id: 'services push: a realm that the tenant does not have',
    args: ['push', 'services'],
    files: {
      ...treeOf('alpha', [oauth]),
      ...treeOf('charlie', [service('email')]),
    },
    unordered: true,
  },
  {
    id: 'services push: every service of a realm, with its next descendents',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [idRepositories]),
  },
  {
    id: 'services push: the file of DataStoreService is in the tree',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [
      service('DataStoreService', { body: { note: 'x' } }),
    ]),
  },
  {
    id: 'services push: a service that the tenant does not have yet',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [service('brand-new', { body: { fresh: true } })]),
  },
  {
    id: 'services push: the settings of a service hold a placeholder that a value fills',
    args: ['push', 'services', 'alpha', '-E', 'HOST=zion.example.com'],
    files: treeOf('alpha', [
      service('placeholder', { body: { url: 'https://${HOST}/am' } }),
    ]),
  },
  {
    id: 'services push: the settings of a service hold a placeholder that no value fills',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [
      service('placeholder', { body: { url: 'https://${HOST}/am' } }),
    ]),
  },
  {
    id: 'services push: the settings of a service hold an escaped placeholder',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [
      service('placeholder', { body: { url: 'https://\\\\${HOST}/am' } }),
    ]),
  },
  {
    id: 'services push: the settings of a service hold an ESV placeholder that the tenant does not have',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [
      service('esv', { body: { url: '&{esv.service.url}' } }),
    ]),
  },
  {
    id: 'services push: a next descendent holds an ESV placeholder that the tenant does not have',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [
      service('id-repositories', {
        nextDescendents: [
          descendent('one', 'T', { host: '&{esv.service.host}' }),
        ],
      }),
    ]),
  },
  {
    id: 'services push: a service that is disabled in its file',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [
      service('CorsService', { body: { enabled: false } }),
    ]),
  },
  {
    id: 'services push: a service that is disabled in its file and that the tenant refuses',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [
      service('CorsService', { body: { enabled: false } }),
      oauth,
    ]),
    fake: { failRequests: [{ method: 'PUT', path: '/services/CorsService' }] },
    unordered: true,
  },
  {
    id: 'services push: the file of a service holds the revision of the tenant',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/email.json': json({
        _id: '',
        _rev: '99',
        _type: typeOf('email'),
        port: 25,
      }),
    },
  },
  {
    id: 'services push: a file that is not JSON',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/broken.json': '{ not json',
    },
    unordered: true,
  },
  {
    id: 'services push: a file that is not a service next to the files of the services',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/readme.txt': 'x\n',
    },
  },
  {
    id: 'services push: a file that holds no type',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/typeless.json': json({ _id: '', port: 25 }),
    },
    unordered: true,
  },
  {
    id: 'services push: a file that holds a list',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/list.json': '[1, 2]\n',
    },
    unordered: true,
  },
  {
    id: 'services push: two files that hold one service',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/oauth-copy.json': json({
        _id: '',
        _type: typeOf('oauth-oidc'),
        copy: true,
      }),
    },
    unordered: true,
  },
  {
    id: 'services push: two files that hold one service, the service is named',
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/oauth-copy.json': json({
        _id: '',
        _type: typeOf('oauth-oidc'),
        copy: true,
      }),
    },
    unordered: true,
  },
  {
    id: 'services push: the id of a service is a path',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/slash.json': json({
        _id: '',
        _type: typeOf('a/b'),
      }),
      'realms/alpha/services/dots.json': json({ _id: '', _type: typeOf('..') }),
      'realms/alpha/services/query.json': json({
        _id: '',
        _type: typeOf('a?b'),
      }),
      'realms/alpha/services/percent.json': json({
        _id: '',
        _type: typeOf('a%2Fb'),
      }),
    },
    unordered: true,
  },
  {
    id: 'services push: the id of a service that is a path is named',
    args: ['push', 'services', 'alpha', '-i', 'a/b'],
    files: {
      'realms/alpha/services/slash.json': json({
        _id: '',
        _type: typeOf('a/b'),
      }),
    },
  },
  {
    id: 'services push: the id of a service holds a space and a colon',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/space.json': json({
        _id: '',
        _type: typeOf('a b'),
      }),
      'realms/alpha/services/colon.json': json({
        _id: '',
        _type: typeOf('a:b'),
      }),
    },
    unordered: true,
  },
  {
    id: 'services push: the file of a service holds a member that holds its next descendents',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/id-repositories.json': json({
        _id: '',
        _type: typeOf('id-repositories'),
        nextDescendents: [descendent('inline', 'T')],
      }),
    },
  },
  {
    id: 'services push: the file of a service holds an empty member that lists its next descendents',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/id-repositories.json': json({
        _id: '',
        _type: typeOf('id-repositories'),
        nextDescendents: [],
      }),
    },
  },
  {
    id: 'services push: the files of the tree of the end-to-end tests, realm alpha (one holds an empty member)',
    args: ['push', 'services', 'alpha'],
    files: fixtureRealm('alpha'),
    unordered: true,
  },
  {
    id: 'services push: the files of the tree of the end-to-end tests, realm bravo (one holds an empty member)',
    args: ['push', 'services', 'bravo'],
    files: fixtureRealm('bravo'),
    unordered: true,
  },
  {
    id: 'services push: a folder of next descendents has no file of its service',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/orphans/one.json': json(descendent('one', 'T')),
    },
    unordered: true,
  },
  {
    id: 'services push: a folder of next descendents has no file of its service, the other service is named',
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/orphans/one.json': json(descendent('one', 'T')),
    },
  },
  {
    id: 'services push: a next descendent that is not JSON',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      ...treeOf('alpha', [idRepositories]),
      'realms/alpha/services/id-repositories/broken.json': '{ not json',
    },
    unordered: true,
  },
  {
    id: 'services push: a next descendent that holds no id',
    args: ['push', 'services', 'alpha'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/alpha/services/id-repositories.json': json({
        _id: '',
        _type: typeOf('id-repositories'),
      }),
      'realms/alpha/services/id-repositories/noid.json': json({
        _type: { _id: 'T' },
      }),
    },
    unordered: true,
  },
  {
    id: 'services push: a next descendent that holds no type',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/id-repositories.json': json({
        _id: '',
        _type: typeOf('id-repositories'),
      }),
      'realms/alpha/services/id-repositories/notype.json': json({ _id: 'one' }),
    },
  },
  {
    id: 'services push: a next descendent whose id is a path',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/id-repositories.json': json({
        _id: '',
        _type: typeOf('id-repositories'),
      }),
      'realms/alpha/services/id-repositories/slash.json': json(
        descendent('a/b', 'T')
      ),
      'realms/alpha/services/id-repositories/ok.json': json(
        descendent('ok', 'T')
      ),
    },
  },
  {
    id: 'services push: two next descendents that hold one id and one type',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/id-repositories.json': json({
        _id: '',
        _type: typeOf('id-repositories'),
      }),
      'realms/alpha/services/id-repositories/one.json': json(
        descendent('one', 'T')
      ),
      'realms/alpha/services/id-repositories/two.json': json(
        descendent('one', 'T')
      ),
    },
  },
  {
    id: 'services push: a service is refused by the tenant',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', alpha),
    fake: { failRequests: [{ method: 'PUT', path: '/services/oauth-oidc' }] },
    unordered: true,
  },
  {
    id: 'services push: a service is refused by the tenant, with --allow-failures',
    args: ['push', 'services', 'alpha', '--allow-failures'],
    files: treeOf('alpha', alpha),
    fake: { failRequests: [{ method: 'PUT', path: '/services/oauth-oidc' }] },
    unordered: true,
  },
  {
    id: 'services push: a service is refused by the tenant, in the first realm of two',
    args: ['push', 'services'],
    files: everything,
    fake: { failRequests: [{ method: 'PUT', path: '/services/oauth-oidc' }] },
    unordered: true,
  },
  {
    id: 'services push: a next descendent is refused by the tenant',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', alpha),
    fake: {
      failRequests: [
        {
          method: 'PUT',
          path: '/services/id-repositories/LDAPv3ForOpenDS/OpenDJ',
        },
      ],
    },
    unordered: true,
  },
  {
    id: 'services push: every write is refused by the tenant',
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [oauth, email]),
    fake: { failRequests: [{ method: 'PUT', path: '/services/' }] },
    unordered: true,
  },
  {
    id: 'services push: the ForgeOps root realm',
    args: ['push', 'services'],
    deploy: 'forgeops',
    files: { ...treeOf('alpha', [oauth]), ...treeOf('root', [oneRoot()]) },
    world: { '/': [], ...defaultWorld() },
    unordered: true,
  },
  {
    id: 'services push: the ForgeOps root realm, named',
    args: ['push', 'services', '/'],
    deploy: 'forgeops',
    files: { ...treeOf('alpha', [oauth]), ...treeOf('root', [oneRoot()]) },
    world: { '/': [], ...defaultWorld() },
  },
  {
    id: 'services push: the ForgeOps root realm, a service named',
    args: ['push', 'services', '/', '-i', 'root-service'],
    deploy: 'forgeops',
    files: treeOf('root', [oneRoot()]),
    world: { '/': [], ...defaultWorld() },
  },
  {
    id: 'services push: a link in the folder of a realm leads out of the tree',
    args: ['push', 'services'],
    files: treeOf('alpha', [oauth]),
    outside: {
      'outside-services/email.json': json({ _id: '', _type: typeOf('email') }),
    },
    links: { 'realms/bravo': 'outside-services' },
  },
  {
    id: 'services push: a link in the folder of the services of a realm leads out of the tree',
    args: ['push', 'services', 'alpha'],
    outside: {
      'outside-services/email.json': json({ _id: '', _type: typeOf('email') }),
    },
    links: { 'realms/alpha/services': 'outside-services' },
  },
  {
    id: 'services push: the file of a service is a link that leads out of the tree',
    args: ['push', 'services', 'alpha'],
    outside: {
      'outside-email.json': json({ _id: '', _type: typeOf('email') }),
    },
    links: { 'realms/alpha/services/email.json': 'outside-email.json' },
  },
  {
    id: 'services push: the folder of the next descendents is a link that leads out of the tree',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/id-repositories.json': json({
        _id: '',
        _type: typeOf('id-repositories'),
      }),
    },
    outside: { 'outside-next/one.json': json(descendent('one', 'T')) },
    links: { 'realms/alpha/services/id-repositories': 'outside-next' },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// names of every shape, and the shapes of a tree that the library reads (the rows that follow have no old-code recording: the
// mock tests that held them went with the code that they tested)
// ---------------------------------------------------------------------------------------------------------------------------
add(
  // frodo-lib 5.0.0-83: `a ` (a blank at the end) is refused before a request, so its read of the next descendents is not sent
  {
    id: 'services pull: ids that are device names, end with a dot or a blank, or start with dots',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [
        service('CON'),
        service('a.'),
        service('a '),
        service('..foo'),
        service('.hidden'),
      ],
    },
  },
  {
    id: 'services pull: ids that hold a backslash, a newline, a NUL or a drive letter',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [
        service('a\\b'),
        service('a\nb'),
        service('a\u0000b'),
        service('C:x'),
        service('ok'),
      ],
    },
  },
  // frodo-lib 5.0.0-83: the empty id is a service that could not be read (`alpha/`) and is no entry of the answer without an id
  {
    id: 'services pull: ids that are one dot, empty, or dots that are percent-encoded',
    args: ['pull', 'services', 'alpha'],
    world: {
      alpha: [service('.'), service(''), service('%2e%2e'), service('ok')],
    },
  },
  {
    id: 'services pull: an id of 255 bytes',
    args: ['pull', 'services', 'alpha'],
    world: { alpha: [service('s'.repeat(255)), service('ok')] },
  },
  {
    id: 'services pull: two ids that differ only in Unicode form',
    args: ['pull', 'services', 'alpha'],
    world: { alpha: [service('\u00e9'), service('e\u0301')] },
  },
  {
    id: 'services pull: realms whose names are paths',
    args: ['pull', 'services'],
    fake: { realms: ['alpha', '..', 'a/b', 'CON'] },
    world: { alpha: alphaServices() },
  },
  {
    id: 'services pull: a service that is named has a next descendent whose id is a path',
    args: ['pull', 'services', 'alpha', '-i', 'id-repositories'],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [
            descendent('a/b', 'T'),
            descendent('..', 'T'),
            descendent('ok', 'T'),
          ],
        }),
        service('email'),
      ],
    },
  },
  {
    id: 'services pull: the service that is named cannot be read',
    args: ['pull', 'services', 'alpha', '-i', 'oauth-oidc'],
    fake: { failRequests: [{ method: 'GET', path: '/services/oauth-oidc' }] },
  },
  {
    id: 'services pull: the service that is named cannot be read, with --allow-failures',
    exit: 1,
    args: ['pull', 'services', 'alpha', '-i', 'oauth-oidc', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: '/services/oauth-oidc' }] },
  },
  {
    id: 'services push: the file and the folder of a service are named otherwise than its id',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/neutral-1.json': json({
        _id: '',
        _type: typeOf('id-repositories'),
        enabled: true,
        sessionTimeout: 30,
      }),
      'realms/alpha/services/neutral-1/neutral-a.json': json(
        descendent('OpenDJ', 'LDAPv3ForOpenDS', {
          ldapsettings: { host: 'ds.example.com' },
        })
      ),
      'realms/alpha/services/neutral-1/neutral-b.json': json(
        descendent('Embedded', 'LDAPv3ForOpenDS')
      ),
    },
  },
  {
    id: 'services push: two files that hold one _id and two types',
    args: ['push', 'services', 'alpha'],
    files: {
      'realms/alpha/services/a.json': json({
        _id: 'same',
        _type: typeOf('email'),
        port: 1,
      }),
      'realms/alpha/services/b.json': json({
        _id: 'same',
        _type: typeOf('session'),
      }),
    },
  },
  {
    id: 'services push: a file among the realms',
    args: ['push', 'services'],
    files: { 'realms/notes.txt': 'keep\n', ...treeOf('alpha', [oauth]) },
  },
  {
    id: 'services push: the realm that is named is not a name',
    args: ['push', 'services', '..'],
    files: everything,
  },
  {
    id: 'services push: a service by its id, a file of another realm cannot be read',
    args: ['push', 'services', '-i', 'oauth-oidc'],
    files: { ...everything, 'realms/bravo/services/broken.json': '{ not json' },
    unordered: true,
  },
  {
    id: 'services push: a service by its id, the folder of the next descendents of another service is a link that leads out of the tree',
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc'],
    files: treeOf('alpha', [oauth, service('id-repositories')]),
    outside: { 'outside-next/one.json': json(descendent('one', 'T')) },
    links: { 'realms/alpha/services/id-repositories': 'outside-next' },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// named pulls and pushes next to what cannot be used (recorded before the pull and the push use the selector of the library)
// ---------------------------------------------------------------------------------------------------------------------------

/** Two realms that both have the service `email`. */
const emailInBoth = () => ({
  alpha: alphaServices(),
  bravo: [service('email', { body: { port: 587 } })],
});

/** The files of two services of the realm alpha. */
const fewFiles = treeOf('alpha', [oauth, email]);

/** A realm with two small services. */
const fewServices = () => ({
  alpha: [service('email', { body: { port: 25 } }), service('session')],
  bravo: [],
});

/** A file of a service whose JSON holds no id of a type. */
const noTypeFile = { _id: '', port: 1 };

add(
  {
    id: 'services pull: a service whose id is a path is named, with --allow-failures',
    exit: 1,
    args: ['pull', 'services', 'alpha', '-i', 'a/b', '--allow-failures'],
    world: { alpha: [service('a/b'), service('email')] },
  },
  {
    id: 'services pull: a service that is named has a next descendent whose id is a path, with --allow-failures',
    exit: 1,
    args: [
      'pull',
      'services',
      'alpha',
      '-i',
      'id-repositories',
      '--allow-failures',
    ],
    world: {
      alpha: [
        service('id-repositories', {
          nextDescendents: [descendent('a/b', 'T'), descendent('ok', 'T')],
        }),
      ],
    },
  },
  {
    id: 'services pull: a service is named whose file name another service keeps, with --allow-failures',
    exit: 1,
    args: ['pull', 'services', 'alpha', '-i', 'email', '--allow-failures'],
    world: { alpha: [service('Email'), service('email')] },
  },
  {
    id: 'services pull: a service is named that keeps the file name of another service',
    args: ['pull', 'services', 'alpha', '-i', 'Email'],
    world: { alpha: [service('Email'), service('email')] },
  },
  {
    id: 'services pull: a service by its id that no realm has, with --allow-failures',
    exit: 1,
    world: fewServices(),
    args: ['pull', 'services', '-i', 'nothing', '--allow-failures'],
  },
  {
    id: 'services pull: a named service, the list of the services of one realm of two cannot be read, with --allow-failures',
    exit: 1,
    world: fewServices(),
    args: ['pull', 'services', '-i', 'email', '--allow-failures'],
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/realms/bravo/realm-config/services?_action=nextdescendents',
        },
      ],
    },
  },
  {
    id: 'services pull: a named service that only the realm that cannot be listed may have, with --allow-failures',
    exit: 1,
    args: ['pull', 'services', '-i', 'session', '--allow-failures'],
    world: { alpha: [service('email')], bravo: [service('session')] },
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/realms/bravo/realm-config/services?_action=nextdescendents',
        },
      ],
    },
  },
  {
    id: 'services pull: a named service that cannot be read in one of two realms that have it, with --allow-failures',
    exit: 1,
    args: ['pull', 'services', '-i', 'email', '--allow-failures'],
    world: emailInBoth(),
    fake: {
      failRequests: [
        { method: 'GET', path: '/realms/bravo/realm-config/services/email' },
      ],
    },
  },
  {
    id: 'services pull: a service is named and its file cannot be written, with --allow-failures',
    exit: 1,
    world: fewServices(),
    args: ['pull', 'services', 'alpha', '-i', 'email', '--allow-failures'],
    dirs: ['realms/alpha/services/email.json'],
  },
  {
    id: 'services pull: a service is named, the list of realms cannot be read, with --allow-failures',
    args: ['pull', 'services', '-i', 'email', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: 'global-config/realms' }] },
  },
  {
    id: 'services push: a service by its id, a file next to it holds no id of a type',
    args: ['push', 'services', 'alpha', '-i', 'email'],
    files: {
      ...fewFiles,
      'realms/alpha/services/bad.json': json(noTypeFile),
    },
  },
  {
    id: 'services push: a service by its id that no file holds, a file holds no id of a type, with --allow-failures',
    exit: 1,
    args: ['push', 'services', 'alpha', '-i', 'nothing', '--allow-failures'],
    files: {
      ...fewFiles,
      'realms/alpha/services/bad.json': json(noTypeFile),
    },
  },
  {
    id: 'services push: a service by its id that no file holds, a file cannot be read, with --allow-failures',
    exit: 1,
    args: ['push', 'services', 'alpha', '-i', 'nothing', '--allow-failures'],
    files: {
      ...fewFiles,
      'realms/alpha/services/bad.json': '{ not json',
    },
  },
  {
    id: 'services push: a folder of next descendents is named like the service that is named and has no file',
    args: ['push', 'services', 'alpha', '-i', 'email'],
    files: {
      'realms/alpha/services/email/one.json': json(descendent('one', 'T')),
      ...treeOf('alpha', [oauth]),
    },
  },
  {
    id: 'services push: a service by its id, two other files hold one id of a type',
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc'],
    files: {
      ...treeOf('alpha', [oauth, email]),
      'realms/alpha/services/copy.json': json({
        _id: '',
        _type: typeOf('email'),
        port: 2,
      }),
    },
  },
  {
    id: 'services push: a service by its id, a next descendent of it leaves the tree, with --allow-failures',
    exit: 1,
    args: [
      'push',
      'services',
      'alpha',
      '-i',
      'id-repositories',
      '--allow-failures',
    ],
    files: treeOf('alpha', [idRepositories]),
    outside: { 'outside-next.json': json(descendent('Out', 'T')) },
    links: {
      'realms/alpha/services/id-repositories/Out.json': 'outside-next.json',
    },
  },
  {
    id: 'services push: the write of the service that is named is refused by the tenant, with --allow-failures',
    exit: 1,
    args: ['push', 'services', 'alpha', '-i', 'oauth-oidc', '--allow-failures'],
    files: fewFiles,
    fake: { failRequests: [{ method: 'PUT', path: '/services/oauth-oidc' }] },
  },
  {
    id: 'services push: a service by its id, every realm, one of them has no folder of services',
    args: ['push', 'services', '-i', 'oauth-oidc'],
    files: {
      ...treeOf('alpha', [oauth]),
      'realms/bravo/notes.txt': 'keep\n',
    },
  },
  {
    id: 'services push: a service named like a member of an object',
    args: ['push', 'services', 'alpha', '-i', '__proto__'],
    files: {
      'realms/alpha/services/p.json': json({
        _id: '',
        _type: typeOf('__proto__'),
      }),
      'realms/alpha/services/c.json': json({
        _id: '',
        _type: typeOf('constructor'),
      }),
    },
  },
  {
    id: 'services push: every realm, the folders of the realms in the order of their names with the root realm',
    args: ['push', 'services'],
    deploy: 'forgeops',
    files: {
      ...treeOf('zulu', [oauth]),
      ...treeOf('alpha', [email]),
      ...treeOf('root', [oneRoot()]),
    },
    fake: { failRequests: [{ method: 'PUT', path: '/services/' }] },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// a sub-realm: its folder is a path, realms/alpha/sub/services (frodo-cli#1812)
// ---------------------------------------------------------------------------------------------------------------------------
const subWorld = () => ({ 'alpha/sub': alphaServices() });
const subTree = treeOf('alpha/sub', [oauth, email]);
add(
  {
    id: 'services pull: a sub-realm',
    exit: 0,
    args: ['pull', 'services', 'alpha/sub'],
    deploy: 'forgeops',
    world: subWorld(),
    unordered: true,
  },
  {
    id: 'services pull: a service by its id in a sub-realm',
    exit: 0,
    args: ['pull', 'services', 'alpha/sub', '-i', 'oauth-oidc'],
    deploy: 'forgeops',
    world: subWorld(),
    unordered: true,
  },
  {
    id: 'services push: a sub-realm',
    exit: 0,
    args: ['push', 'services', 'alpha/sub'],
    deploy: 'forgeops',
    world: subWorld(),
    files: subTree,
  },
  {
    id: 'services push: a service by its id in a sub-realm',
    exit: 0,
    args: ['push', 'services', 'alpha/sub', '-i', 'oauth-oidc'],
    deploy: 'forgeops',
    world: subWorld(),
    files: subTree,
  },
  {
    id: 'services push: two files of a sub-realm hold one id',
    exit: 1,
    args: ['push', 'services', 'alpha/sub', '-i', 'email'],
    deploy: 'forgeops',
    world: subWorld(),
    files: {
      ...subTree,
      'realms/alpha/sub/services/copy.json':
        subTree['realms/alpha/sub/services/email.json'],
    },
  },
  {
    id: 'services push: a service with the name of its folder of services',
    exit: 0,
    args: ['push', 'services', 'alpha'],
    files: treeOf('alpha', [
      service('services', {
        nextDescendents: [descendent('services', 'T', { a: 1 })],
      }),
    ]),
  }
);

defineTypeTable(
  'config pull and push of services against a fake tenant',
  SCENARIOS,
  (scenario, forgeops) => {
    const world = scenario.world ?? defaultWorld();
    const named = Object.keys(world).filter(
      (realm) => realm !== '/' && realm.includes('/')
    );
    const realms = [...(forgeops ? ['/'] : []), ...REALMS, ...named];
    return {
      realms,
      realmServices: { realms: world },
      // a push is a `PUT` that the fake has no store for: it answers 200 with what it was sent
      acceptWrites: true,
    };
  }
);
