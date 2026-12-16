import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull cors` and `config push cors`, driven as the real CLI of this checkout against a fake tenant (the table runner is
 * `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). The global CORS
 * configuration of a tenant has two parts: the global AM service `CorsService`, with its entry and the configurations that it
 * holds (`corsServiceGlobal` and `corsServices` of the file `cors/cors-config.json`), and, on a deployment that has IDM, the IDM
 * configuration `servletfilter/cors` (`idmCorsConfig`). A Classic deployment has no IDM, so its file holds `{}` for the second.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of this type were used (the base
 * commit of the pull request that added this file), with the library 5.0.0-76. The commit that moves the type onto the library
 * re-records the rows that change, and says in its message why each changes; the difference between the snapshot of that commit
 * and the one before it is the differential of the move.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The realms of the tenant. */
const REALMS = ['alpha', 'bravo'];

/** What a Cloud tenant answers to a request for something that it does not offer. */
const CLOUD_NOT_AVAILABLE = {
  code: 403,
  message:
    'This operation is not available in PingOne Advanced Identity Cloud.',
};

/** A configuration of the global CORS service as the tenant holds it. */
const configuration = (id, extra = {}) => ({
  _id: id,
  _type: { _id: 'configuration', name: 'Cors Configuration', collection: true },
  acceptedHeaders: ['authorization', 'content-type', 'accept-api-version'],
  acceptedMethods: ['GET', 'POST', 'PUT'],
  acceptedOrigins: ['https://app.example.com', 'https://zion.example.com'],
  allowCredentials: true,
  enabled: true,
  exposedHeaders: ['WWW-Authenticate'],
  maxAge: 600,
  ...extra,
});

/** The IDM configuration `servletfilter/cors` as the tenant holds it. */
const filter = (extra = {}) => ({
  _id: 'servletfilter/cors',
  filterClass: 'org.eclipse.jetty.ee10.servlets.CrossOriginFilter',
  initParams: {
    allowCredentials: false,
    allowedHeaders:
      'authorization,accept,content-type,origin,x-requested-with,cache-control,accept-api-version,if-match,if-none-match',
    allowedMethods: 'GET,POST,PUT,DELETE,PATCH',
    allowedOrigins: '*',
    chainPreflight: false,
    exposedHeaders: 'WWW-Authenticate',
  },
  urlPatterns: ['/*'],
  ...extra,
});

/** What the tenant holds by default: the service with two configurations, another global service, and the IDM filter. */
const defaultWorld = () => ({
  service: {
    body: { enabled: true },
    nextDescendents: [
      configuration('cors'),
      configuration('zion', { acceptedOrigins: ['https://zion.example.com'] }),
    ],
  },
  others: ['dashboard', 'validation'],
  filter: filter(),
});

/** The file that a pull writes for the default world, as an object. */
const corsFile = (extra = {}) => ({
  corsServiceGlobal: {
    _id: '',
    _rev: '1',
    _type: { _id: 'CorsService', name: 'CorsService', collection: true },
    enabled: true,
  },
  corsServices: [
    configuration('cors'),
    configuration('zion', { acceptedOrigins: ['https://zion.example.com'] }),
  ],
  idmCorsConfig: filter(),
  ...extra,
});

/** The tree of a push: the file `cors/cors-config.json`. */
const treeOf = (file) => ({ 'cors/cors-config.json': json(file) });

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// ---------------------------------------------------------------------------------------------------------------------------
// pull: cors/cors-config.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  { id: 'cors pull: a Cloud tenant', args: ['pull', 'cors'] },
  {
    id: 'cors pull: a ForgeOps tenant',
    args: ['pull', 'cors'],
    deploy: 'forgeops',
  },
  {
    id: 'cors pull: a Classic tenant has no IDM part',
    args: ['pull', 'cors'],
    deploy: 'classic',
    world: { ...defaultWorld(), filter: null },
  },
  {
    id: 'cors pull: no other global service is listed',
    args: ['pull', 'cors'],
    world: { ...defaultWorld(), others: [] },
  },
  {
    id: 'cors pull: the service holds no configuration',
    args: ['pull', 'cors'],
    world: {
      ...defaultWorld(),
      service: { body: { enabled: true }, nextDescendents: [] },
    },
  },
  {
    id: 'cors pull: the service is disabled and holds members of its own',
    args: ['pull', 'cors'],
    world: {
      ...defaultWorld(),
      service: {
        body: {
          enabled: false,
          location: 'global',
          zeta: 1,
          alpha: 2,
        },
        nextDescendents: [configuration('cors')],
      },
    },
  },
  {
    id: 'cors pull: the configurations hold a placeholder and an escaped one',
    args: ['pull', 'cors'],
    world: {
      ...defaultWorld(),
      service: {
        body: { enabled: true },
        nextDescendents: [
          configuration('cors', {
            acceptedOrigins: ['https://${HOST}/app', 'https://\\${HOST}/app'],
          }),
        ],
      },
      filter: filter({ note: 'https://${HOST}/idm' }),
    },
  },
  {
    id: 'cors pull: the configurations hold an ESV placeholder',
    args: ['pull', 'cors'],
    world: {
      ...defaultWorld(),
      service: {
        body: { enabled: true },
        nextDescendents: [
          configuration('cors', {
            acceptedOrigins: ['&{esv.cors.origin}'],
          }),
        ],
      },
    },
  },
  {
    id: 'cors pull: the global service is not there',
    args: ['pull', 'cors'],
    world: { ...defaultWorld(), service: null },
  },
  {
    id: 'cors pull: no global service at all and no IDM filter',
    args: ['pull', 'cors'],
    world: { service: null, others: [], filter: null },
  },
  {
    id: 'cors pull: the global service is not available in Cloud',
    args: ['pull', 'cors'],
    world: {
      ...defaultWorld(),
      service: { ...defaultWorld().service, unavailable: true },
    },
  },
  {
    id: 'cors pull: the IDM filter cannot be read',
    args: ['pull', 'cors'],
    fake: {
      failRequests: [{ method: 'GET', path: '/openidm/config/servletfilter' }],
    },
  },
  {
    id: 'cors pull: the IDM filter is not there',
    args: ['pull', 'cors'],
    world: { ...defaultWorld(), filter: null },
  },
  {
    id: 'cors pull: the service cannot be read',
    args: ['pull', 'cors'],
    fake: {
      failRequests: [
        { method: 'GET', path: '/global-config/services/CorsService' },
      ],
    },
  },
  {
    id: 'cors pull: the configurations of the service cannot be read',
    args: ['pull', 'cors'],
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/global-config/services/CorsService?_action=nextdescendents',
        },
      ],
    },
  },
  {
    id: 'cors pull: the list of the global services cannot be read',
    args: ['pull', 'cors'],
    fake: {
      failRequests: [
        {
          method: 'POST',
          path: '/global-config/services?_action=nextdescendents',
        },
      ],
    },
  },
  {
    id: 'cors pull: another global service cannot be read',
    args: ['pull', 'cors'],
    fake: {
      failRequests: [
        { method: 'GET', path: '/global-config/services/dashboard' },
      ],
    },
  },
  {
    id: 'cors pull: the file exists already and is replaced',
    args: ['pull', 'cors'],
    files: { 'cors/cors-config.json': '{"old": true}\n' },
  },
  {
    id: 'cors pull: a file next to the file stays',
    args: ['pull', 'cors'],
    files: { 'cors/notes.txt': 'keep\n' },
  },
  {
    id: 'cors pull: the file is read-only',
    args: ['pull', 'cors'],
    files: { 'cors/cors-config.json': '{"old": true}\n' },
    chmod: { 'cors/cors-config.json': 0o444 },
  },
  {
    id: 'cors pull: the folder is a link that leads out of the tree',
    args: ['pull', 'cors'],
    outside: { 'outside-cors/keep.txt': 'keep\n' },
    links: { cors: 'outside-cors' },
  },
  {
    id: 'cors pull: the id of a configuration is not a name of a file',
    args: ['pull', 'cors'],
    world: {
      ...defaultWorld(),
      service: {
        body: { enabled: true },
        nextDescendents: [configuration('a/b'), configuration('..')],
      },
    },
  },
  {
    id: 'cors pull: a working directory is named',
    args: ['pull', 'cors', '-D', 'out/tree'],
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: cors/cors-config.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'cors push: a Cloud tenant',
    args: ['push', 'cors'],
    files: treeOf(corsFile()),
  },
  {
    id: 'cors push: a ForgeOps tenant',
    args: ['push', 'cors'],
    deploy: 'forgeops',
    files: treeOf(corsFile()),
  },
  {
    id: 'cors push: a Classic tenant, the file holds an IDM filter',
    args: ['push', 'cors'],
    deploy: 'classic',
    files: treeOf(corsFile()),
  },
  {
    id: 'cors push: a Classic tenant, the file holds no IDM part',
    args: ['push', 'cors'],
    deploy: 'classic',
    files: treeOf(corsFile({ idmCorsConfig: {} })),
  },
  {
    id: 'cors push: the file is not there',
    args: ['push', 'cors'],
  },
  {
    id: 'cors push: the file is not there, a folder next to it is',
    args: ['push', 'cors'],
    files: { 'cors/notes.txt': 'keep\n' },
  },
  {
    id: 'cors push: the file is not JSON',
    args: ['push', 'cors'],
    files: { 'cors/cors-config.json': '{ not json' },
  },
  {
    id: 'cors push: the file holds a list',
    args: ['push', 'cors'],
    files: { 'cors/cors-config.json': '[]\n' },
  },
  {
    id: 'cors push: the file holds an empty object',
    args: ['push', 'cors'],
    files: { 'cors/cors-config.json': '{}\n' },
  },
  {
    id: 'cors push: the file is a folder',
    args: ['push', 'cors'],
    dirs: ['cors/cors-config.json'],
  },
  {
    id: 'cors push: the folder is a link that leads out of the tree',
    args: ['push', 'cors'],
    outside: { 'outside-cors/cors-config.json': json(corsFile()) },
    links: { cors: 'outside-cors' },
  },
  {
    id: 'cors push: the IDM part cannot be written',
    args: ['push', 'cors'],
    files: treeOf(corsFile()),
    fake: {
      failRequests: [{ method: 'PUT', path: '/openidm/config/servletfilter' }],
    },
  },
  {
    id: 'cors push: the entry of the service cannot be written',
    args: ['push', 'cors'],
    files: treeOf(corsFile()),
    fake: {
      failRequests: [
        { method: 'PUT', path: '/global-config/services/CorsService' },
      ],
    },
  },
  {
    id: 'cors push: a configuration cannot be written',
    args: ['push', 'cors'],
    files: treeOf(corsFile()),
    fake: {
      failRequests: [
        {
          method: 'PUT',
          path: '/global-config/services/CorsService/configuration/zion',
        },
      ],
    },
  },
  {
    id: 'cors push: the service is disabled and the tenant refuses it',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServiceGlobal: {
          _id: '',
          _type: { _id: 'CorsService', name: 'CorsService', collection: true },
          enabled: false,
        },
      })
    ),
    fake: {
      failRequests: [
        { method: 'PUT', path: '/global-config/services/CorsService' },
      ],
    },
  },
  {
    id: 'cors push: the service is disabled',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServiceGlobal: {
          _id: '',
          _type: { _id: 'CorsService', name: 'CorsService', collection: true },
          enabled: false,
        },
      })
    ),
  },
  {
    id: 'cors push: the entry holds no enabled switch',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServiceGlobal: {
          _id: '',
          _type: { _id: 'CorsService', name: 'CorsService', collection: true },
        },
      })
    ),
  },
  {
    id: 'cors push: the file holds no configuration of the service',
    args: ['push', 'cors'],
    files: treeOf(corsFile({ corsServices: [] })),
  },
  {
    id: 'cors push: the file holds no list of configurations',
    args: ['push', 'cors'],
    files: treeOf(corsFile({ corsServices: null })),
  },
  {
    id: 'cors push: the file holds no entry of the service',
    args: ['push', 'cors'],
    files: treeOf(corsFile({ corsServiceGlobal: undefined })),
  },
  {
    id: 'cors push: the file holds no IDM part',
    args: ['push', 'cors'],
    files: treeOf(corsFile({ idmCorsConfig: undefined })),
  },
  {
    id: 'cors push: the IDM part is empty on a Cloud tenant',
    args: ['push', 'cors'],
    files: treeOf(corsFile({ idmCorsConfig: {} })),
  },
  {
    id: 'cors push: the IDM part holds the id of another configuration',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({ idmCorsConfig: filter({ _id: 'servletfilter/x' }) })
    ),
  },
  {
    id: 'cors push: a configuration holds no id',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServices: [{ ...configuration('cors'), _id: undefined }],
      })
    ),
  },
  {
    id: 'cors push: two configurations hold one id',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({ corsServices: [configuration('cors'), configuration('cors')] })
    ),
  },
  {
    id: 'cors push: the id of a configuration is not a name',
    args: ['push', 'cors'],
    files: treeOf(corsFile({ corsServices: [configuration('a/b')] })),
  },
  {
    id: 'cors push: the entry holds the next descendents itself',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServiceGlobal: {
          ...corsFile().corsServiceGlobal,
          nextDescendents: [configuration('inner')],
        },
      })
    ),
  },
  {
    id: 'cors push: the file holds a member that no part names',
    args: ['push', 'cors'],
    files: treeOf(corsFile({ extra: { note: 'kept out' } })),
  },
  {
    id: 'cors push: the file holds the names of Object.prototype',
    args: ['push', 'cors'],
    files: {
      'cors/cors-config.json': `{"__proto__": {"x": 1}, "constructor": 1, "toString": 2, "corsServiceGlobal": ${JSON.stringify(corsFile().corsServiceGlobal)}, "corsServices": [], "idmCorsConfig": {}}\n`,
    },
  },
  {
    id: 'cors push: a placeholder that a value fills',
    args: ['push', 'cors', '-E', 'HOST=zion.example.com'],
    files: treeOf(
      corsFile({
        corsServices: [
          configuration('cors', { acceptedOrigins: ['https://${HOST}/app'] }),
        ],
        idmCorsConfig: filter({ note: 'https://${HOST}/idm' }),
      })
    ),
  },
  {
    id: 'cors push: a placeholder that no value fills',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServices: [
          configuration('cors', { acceptedOrigins: ['https://${HOST}/app'] }),
        ],
      })
    ),
  },
  {
    id: 'cors push: an escaped placeholder in both parts',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServices: [
          configuration('cors', {
            acceptedOrigins: ['https://\\\\${HOST}/app'],
          }),
        ],
        idmCorsConfig: filter({ note: 'https://\\\\${HOST}/idm' }),
      })
    ),
  },
  {
    id: 'cors push: an ESV placeholder that the tenant does not have',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServices: [
          configuration('cors', { acceptedOrigins: ['&{esv.cors.origin}'] }),
        ],
        idmCorsConfig: filter({ note: '&{esv.cors.note}' }),
      })
    ),
    fake: { variables: [], secrets: [] },
  },
  {
    id: 'cors push: an ESV placeholder that the tenant does not have, the override is given',
    args: ['push', 'cors', '--allow-unresolved-esv'],
    files: treeOf(
      corsFile({
        corsServices: [
          configuration('cors', { acceptedOrigins: ['&{esv.cors.origin}'] }),
        ],
      })
    ),
    fake: { variables: [], secrets: [] },
  },
  {
    id: 'cors push: an ESV placeholder that the tenant has',
    args: ['push', 'cors'],
    files: treeOf(
      corsFile({
        corsServices: [
          configuration('cors', { acceptedOrigins: ['&{esv.cors.origin}'] }),
        ],
      })
    ),
    fake: { variables: ['esv-cors-origin'], secrets: [] },
  },
  {
    id: 'cors push: --allow-failures is not an option of the command',
    args: ['push', 'cors', '--allow-failures'],
    files: treeOf(corsFile()),
    fake: {
      failRequests: [{ method: 'PUT', path: '/openidm/config/servletfilter' }],
    },
  },
  {
    id: 'cors push: a working directory is named',
    args: ['push', 'cors', '-D', 'in/tree'],
    files: { 'in/tree/cors/cors-config.json': json(corsFile()) },
  }
);

defineTypeTable(
  'config pull and push of the global CORS configuration against a fake tenant',
  SCENARIOS,
  (scenario, forgeops) => {
    const world = scenario.world ?? defaultWorld();
    const realms = forgeops ? ['/', ...REALMS] : REALMS;
    const global = [
      ...(world.service
        ? [
            {
              _id: 'CorsService',
              singleton: true,
              body: world.service.body,
              nextDescendents: world.service.nextDescendents,
            },
          ]
        : []),
      ...world.others.map((id) => ({ _id: id })),
    ];
    return {
      realms,
      realmServices: {
        realms: {},
        global,
        ...(world.service?.unavailable ? { unavailable: ['CorsService'] } : {}),
      },
      idmEntities: world.filter ? { 'servletfilter/cors': world.filter } : {},
      // a push is a `PUT` of a service that the fake has no store for: it answers 200 with what it was sent
      acceptWrites: true,
    };
  }
);
