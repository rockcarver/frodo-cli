import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull saml` and `config push saml`, driven as the real CLI of this checkout against a fake tenant (the table runner is
 * `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds, and the head of
 * `test/utils/FakeAmSaml.mjs` for the SAML configuration that a scenario gives the tenant in `world`). A scenario is one run of one
 * command: its snapshot holds the exit code, the requests that reached the tenant in the order in which they arrived (login left
 * out), the bodies of the writes, the files that the run wrote, and what the command printed.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of the SAML providers and the
 * circles of trust were used (the base commit of the pull request that added this file). The pull request that moves `saml` onto
 * the library re-records the rows that change, and says in its message why each changes; the difference between the snapshot of
 * that commit and the one before it is the differential of the move. A comment `changes in the rewire` (or `may change in the
 * rewire`) above a scenario names the rows that are expected to change, with the reason; a comment `stays in the rewire` names
 * what looks as if it should change and does not. The requests, the bodies and the files of the other rows must stay as they
 * are, byte for byte; their printed text moves only where the library says a thing in its own words.
 *
 * The tenant is a Cloud tenant (a ForgeOps one where the row says so: only it has a root realm with SAML) with realm alpha unless
 * a row names its realms. All names and values are sample data; a value in angle brackets stands for a secret.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const id64 = (entityId) => Buffer.from(entityId).toString('base64url');
const metadataOf = (entityId) => `<EntityDescriptor entityID="${entityId}"/>`;

/** A hosted or remote provider as the tenant holds it. */
const hosted = (entityId, config = { identityProvider: {} }, more = {}) => ({
  location: 'hosted',
  entityId,
  config,
  ...more,
});
const remote = (entityId, config = { serviceProvider: {} }, more = {}) => ({
  location: 'remote',
  entityId,
  config,
  ...more,
});

/** A circle of trust with the given providers as its members. */
const cot = (_id, members, more = {}) => ({
  _id,
  status: 'active',
  trustedProviders: members.map((entityId) => `${entityId}|saml2`),
  ...more,
});

/**
 * The file of a provider in the tree of a push (`config` as `pull saml` writes it, plus what a row adds or takes away: a member
 * that is `undefined` is left out), and the metadata, one element with the entity id unless the row says otherwise. `top` adds
 * members beside the two, which a pull does not write.
 */
const providerFile = (
  realm,
  location,
  name,
  entityId,
  { config = {}, metadata = metadataOf(entityId), top = {} } = {}
) => ({
  [`realms/${realm}/realm-config/saml/${location}/${name}.json`]: json({
    ...top,
    config: {
      _id: id64(entityId),
      entityId,
      ...(location === 'hosted'
        ? { identityProvider: {} }
        : { serviceProvider: {} }),
      ...config,
    },
    metadata: metadata ?? undefined,
  }),
});
const cotFile = (realm, name, content) => ({
  [`realms/${realm}/realm-config/saml/COT/${name}.json`]:
    typeof content === 'string' ? content : json(content),
});

/** The marker of a tree that keeps one folder per application, and the record of one application of a realm of such a tree. */
const FOLDERS = {
  'frodo-config-manager.json': json({
    applications: 'folders',
    formatVersion: 1,
  }),
};
const APPLICATION = {
  _id: 'zion-portal-app',
  name: 'Zion Portal',
  ssoEntities: { idpPrivateId: id64('urn:zion:idp') },
};

/** A tenant of realm alpha with one hosted provider, one remote provider and one circle of trust of both. */
const small = () => ({
  alpha: {
    providers: [hosted('urn:zion:idp'), remote('urn:zion:sp')],
    circles: [cot('zion-cot', ['urn:zion:idp', 'urn:zion:sp'])],
  },
});

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// ---------------------------------------------------------------------------------------------------------------------------
// pull: realms/<realm>/realm-config/saml/{hosted,remote}/<name>.json and realms/<realm>/realm-config/saml/COT/<id>.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    // changes in the rewire: one list per realm and no query for each provider by its entity id, no read of each circle, the providers of every realm before the circles of any; the pull may also make the empty folders of bravo, which the library says it owns
    id: 'saml pull: every provider and circle of every realm is written, a file name from the entity id, the root realm of a Cloud tenant is left out',
    args: ['pull', 'saml'],
    realms: ['/', 'alpha', 'bravo'],
    world: {
      '/': { providers: [hosted('urn:zion:root')] },
      alpha: {
        providers: [
          hosted('urn:zion:idp'),
          hosted('urn:zion:sp'),
          remote('https://sp.matrix.example.com/saml/metadata'),
          remote('urn:federation:MicrosoftOnline'),
        ],
        circles: [
          cot('zion-cot', ['urn:zion:idp', 'urn:zion:sp']),
          cot('matrix-cot', ['urn:federation:MicrosoftOnline']),
        ],
      },
      bravo: { providers: [hosted('urn:zion:bravo')] },
    },
  },
  {
    // changes in the rewire: as the row before (the requests)
    id: 'saml pull: on ForgeOps the root realm is written into realms/root',
    args: ['pull', 'saml'],
    deploy: 'forgeops',
    realms: ['/', 'alpha'],
    world: {
      '/': {
        providers: [hosted('urn:zion:root')],
        circles: [cot('root-cot', ['urn:zion:root'])],
      },
      alpha: { providers: [remote('urn:zion:sp')] },
    },
  },
  {
    // changes in the rewire: no query for each provider, no read of each circle
    id: 'saml pull: the realm argument pulls that realm only',
    args: ['pull', 'saml', 'bravo'],
    realms: ['alpha', 'bravo'],
    world: {
      alpha: { providers: [hosted('urn:zion:idp')] },
      bravo: {
        providers: [remote('urn:zion:bravo')],
        circles: [cot('bravo-cot', ['urn:zion:bravo'])],
      },
    },
  },
  {
    // changes in the rewire: the list of the providers is not read (the named ids are given to the library)
    id: 'saml pull: -i with a realm writes that provider and no circle',
    args: ['pull', 'saml', 'alpha', '-i', 'urn:zion:sp'],
    world: small(),
  },
  {
    // changes in the rewire: no list is read; the query for the entity id finds nothing
    id: 'saml pull: --entity-id of an id that the realm does not hold fails and writes nothing',
    args: ['pull', 'saml', 'alpha', '--entity-id', 'urn:zion:nobody'],
    world: small(),
  },
  {
    id: 'saml pull: -i without a realm fails before any SAML request when the tenant has two realms',
    args: ['pull', 'saml', '-i', 'urn:zion:sp'],
    realms: ['alpha', 'bravo'],
    world: small(),
  },
  {
    // changes in the rewire: the list of the circles is not read, and ${ in a text of a circle is written escaped (today it is written as it is, and a push then tries to fill it)
    id: 'saml pull: --cot-id with a realm writes that circle of trust and no provider',
    args: ['pull', 'saml', 'alpha', '--cot-id', 'zion-cot'],
    world: {
      alpha: {
        circles: [cot('zion-cot', [], { description: '${not-a-placeholder}' })],
      },
    },
  },
  {
    // changes in the rewire: no list is read, the read of the circle finds nothing
    id: 'saml pull: --cot-id of a circle that the realm does not hold fails and writes nothing',
    args: ['pull', 'saml', 'alpha', '--cot-id', 'nobody-cot'],
    world: small(),
  },
  {
    id: 'saml pull: --cot-id without a realm fails before any SAML request when the tenant has two realms',
    args: ['pull', 'saml', '--cot-id', 'zion-cot'],
    realms: ['alpha', 'bravo'],
    world: small(),
  },
  {
    // changes in the rewire: no list is read, and the library refuses such an id before any request, in its own words
    id: 'saml pull: --cot-id of an id that is not one name fails',
    args: ['pull', 'saml', 'alpha', '--cot-id', 'zion/cot'],
    world: { alpha: { circles: [cot('zion/cot', [])] } },
  },
  {
    // changes in the rewire: no read of each circle; an id with a slash, a dot segment or ? is a refused finding, which fails the run unless the command keeps it a warning; an id with C: is written under an encoded name
    id: 'saml pull: a circle id with a slash, a dot segment or C: is skipped with a warning; one with ? is requested unencoded and fails the run',
    args: ['pull', 'saml', 'alpha'],
    world: {
      alpha: {
        circles: [
          cot('zion/cot', []),
          cot('..', []),
          cot('ABC:cot', []),
          cot('zion?cot', []),
          cot('zion-cot', []),
        ],
      },
    },
  },
  {
    // changes in the rewire: the order of the requests only (the providers of every realm, then the circles; today realm by realm). The files stay: fileName and replacements are applied by the command to what the library answers
    id: 'saml pull: --config-file picks providers and circles, names files and replaces values; the realm argument is not used',
    args: ['pull', 'saml', 'bravo', '--config-file', 'saml.json'],
    realms: ['alpha', 'bravo'],
    files: {
      'saml.json': json({
        alpha: {
          samlProviders: [
            {
              entityId: 'urn:zion:idp',
              fileName: 'zionIdp',
              replacements: [
                {
                  search: 'https://openam-matrix.example.com/am',
                  replacement: '${ZION_URL}',
                },
              ],
            },
            {
              entityId: 'urn:zion:sp',
              replacements: [
                {
                  search: 'https://openam-matrix.example.com/am',
                  replacement: '${ZION_URL}',
                },
              ],
            },
          ],
          circlesOfTrust: ['zion-cot'],
        },
        bravo: { samlProviders: [{ entityId: 'urn:zion:bravo' }] },
      }),
    },
    world: {
      alpha: {
        providers: [
          hosted('urn:zion:idp', {
            identityProvider: {
              url: 'https://openam-matrix.example.com/am/idp',
            },
          }),
          remote('urn:zion:sp', {
            serviceProvider: {
              url: 'https://openam-matrix.example.com/am/sp',
              text: '${literal}',
            },
          }),
        ],
        circles: [cot('zion-cot', ['urn:zion:idp', 'urn:zion:sp'])],
      },
      bravo: { providers: [hosted('urn:zion:bravo')] },
    },
  },
  {
    // stays in the rewire: the file names of saml.json are the command's, and a config file is read provider by provider as today
    id: 'saml pull: a fileName of the config file that is a path is one encoded name, one that leaves no name fails that provider alone',
    args: ['pull', 'saml', '--config-file', 'saml.json'],
    files: {
      'saml.json': json({
        alpha: {
          samlProviders: [
            { entityId: 'urn:zion:idp', fileName: '../x' },
            { entityId: 'urn:zion:sp', fileName: '..' },
          ],
        },
      }),
    },
    world: small(),
  },
  {
    // changes in the rewire: the words of the two failures come from the library
    id: 'saml pull: a provider of the config file that the tenant lacks fails alone, the others and the circles are written',
    args: ['pull', 'saml', '--config-file', 'saml.json'],
    files: {
      'saml.json': json({
        alpha: {
          samlProviders: [
            { entityId: 'urn:zion:nobody' },
            { entityId: 'urn:zion:idp' },
          ],
          circlesOfTrust: ['zion-cot', 'nobody-cot'],
        },
      }),
    },
    world: small(),
  },
  {
    id: 'saml pull: a config file that does not exist fails before any request',
    args: ['pull', 'saml', '--config-file', 'nothing.json'],
    world: small(),
  },
  {
    id: 'saml pull: a config file that is not JSON fails before any SAML request',
    args: ['pull', 'saml', '--config-file', 'saml.json'],
    files: { 'saml.json': '{ not json' },
    world: small(),
  },
  {
    // may change in the rewire: a realm that the library does not read is reported by it, if the command hands it over (the root realm and the path here)
    id: 'saml pull: a config file that names the root realm of a Cloud tenant skips it, a realm that is a path fails',
    args: ['pull', 'saml', '--config-file', 'saml.json'],
    files: {
      'saml.json': json({
        '/': { samlProviders: [{ entityId: 'urn:zion:idp' }] },
        '../x': { samlProviders: [{ entityId: 'urn:zion:idp' }] },
        alpha: { circlesOfTrust: ['zion-cot'] },
      }),
    },
    world: small(),
  },
  {
    // changes in the rewire: the requests (one list), and an entity id with ${, a control character or a lone surrogate is refused by the library before any request for it (today the first two are written). The other names stay
    id: 'saml pull: a hostile entity id becomes one file name that stays in the folder, a lone surrogate gets no file and fails',
    args: ['pull', 'saml', 'alpha'],
    world: {
      alpha: {
        providers: [
          hosted('..'),
          hosted('urn:zion:100%'),
          hosted('urn:zion:a/b'),
          hosted('urn:zion:a\\c'),
          hosted("urn:zion:o'brien"),
          hosted('urn:zion:ü'),
          hosted('urn:zion:${x}'),
          hosted('urn:zion:\u0007bell'),
          hosted('urn:zion:\udc00lone'),
        ],
      },
    },
  },
  {
    // changes in the rewire: the requests (one list); the library reports each pair as a collision finding in its own words; which file is written stays
    id: 'saml pull: entity ids that differ only in case, or that make one file name, keep the first and fail the later',
    args: ['pull', 'saml', 'alpha'],
    world: {
      alpha: {
        providers: [
          hosted('urn:zion:SP'),
          hosted('urn:zion:sp'),
          hosted('urn:zion:x'),
          hosted('urn_zion_x'),
        ],
      },
    },
  },
  {
    // changes in the rewire: a name that does not fit ends with a checksum of the whole entity id (every long name is new at the next pull), so each id has its own file (today the checksum is of the cut name, so the two names are one and the second is not written)
    id: 'saml pull: two long entity ids that agree on their first 255 bytes get one file name',
    args: ['pull', 'saml', 'alpha'],
    world: {
      alpha: {
        providers: [
          hosted(`urn:zion:${'n'.repeat(260)}-a`),
          hosted(`urn:zion:${'n'.repeat(260)}-b`),
        ],
      },
    },
  },
  {
    // changes in the rewire: a secret of a provider is never written: a reference to an ESV that names the realm, the entity id, the place and a checksum, with a notice; and no list is read
    id: 'saml pull: a secret of a provider is written as the tenant gives it',
    args: ['pull', 'saml', 'alpha', '-i', 'urn:zion:idp'],
    world: {
      alpha: {
        providers: [
          hosted('urn:zion:idp', {
            identityProvider: {
              advanced: {
                saeConfiguration: {
                  applicationSecurityConfiguration: [
                    { key: 'zion-app', secret: '<sae-secret>' },
                  ],
                },
                basicAuth: { username: 'zion', password: '<password>' },
              },
            },
          }),
        ],
      },
    },
  },
  {
    // changes in the rewire: no list is read; the file stays
    id: 'saml pull: the metadata is one text without blank lines between markup and with tabs as spaces; ${ is escaped, _rev stays, modified members go',
    args: ['pull', 'saml', 'alpha', '-i', 'urn:zion:sp'],
    world: {
      alpha: {
        providers: [
          remote(
            'urn:zion:sp',
            {
              serviceProvider: { note: '${not-a-placeholder}' },
              lastModifiedBy: 'someone',
              lastModifiedDate: '2026-01-01T00:00:00Z',
            },
            {
              metadata:
                '<EntityDescriptor entityID="urn:zion:sp">\n\n\t<SPSSODescriptor/>\n \n</EntityDescriptor>\n',
            }
          ),
        ],
      },
    },
  },
  {
    // changes in the rewire: the requests (as the first row), and the failure is a finding of the pull in the words of the library
    id: 'saml pull: a provider that cannot be read fails alone, the other provider and the circle are written',
    args: ['pull', 'saml', 'alpha'],
    world: small(),
    fake: {
      failRequests: [
        { method: 'GET', path: `/saml2/hosted/${id64('urn:zion:idp')}` },
      ],
    },
  },
  {
    // changes in the rewire: as the row before
    id: 'saml pull: --allow-failures succeeds although a provider cannot be read',
    args: ['pull', 'saml', 'alpha', '--allow-failures'],
    world: { alpha: { providers: [hosted('urn:zion:idp')] } },
    fake: {
      failRequests: [{ method: 'GET', path: '/saml2/jsp/exportmetadata.jsp' }],
    },
  },
  {
    // changes in the rewire: the circles are pulled on their own, so those of alpha are written although its providers fail; the words are the library's
    id: 'saml pull: a realm whose list of providers fails is one failed operation and the other realm is pulled',
    args: ['pull', 'saml'],
    realms: ['alpha', 'bravo'],
    world: {
      alpha: {
        providers: [hosted('urn:zion:idp')],
        circles: [cot('zion-cot', ['urn:zion:idp'])],
      },
      bravo: { providers: [hosted('urn:zion:bravo')] },
    },
    fake: {
      failRequests: [
        { method: 'GET', path: '/realms/alpha/realm-config/saml2?' },
      ],
    },
  },
  {
    // changes in the rewire: the query for the entity id fails instead of the list, with the words of the library
    id: 'saml pull: -i fails the command when the providers cannot be read, also with --allow-failures',
    args: ['pull', 'saml', 'alpha', '-i', 'urn:zion:idp', '--allow-failures'],
    world: small(),
    fake: {
      failRequests: [{ method: 'GET', path: '/realm-config/saml2?' }],
    },
  },
  {
    // changes in the rewire: the requests (as the first row), and the words of the failure come from the library
    id: 'saml pull: a provider whose metadata is an empty answer fails',
    args: ['pull', 'saml', 'alpha'],
    world: {
      alpha: {
        providers: [
          hosted('urn:zion:idp', { identityProvider: {} }, { metadata: '' }),
        ],
      },
    },
  },
  {
    // may change in the rewire: the library owns the folders of each realm that it read, so the pull may make them empty
    id: 'saml pull: a realm without providers and circles is a success that writes nothing',
    args: ['pull', 'saml', 'alpha'],
    world: {},
  },
  {
    // changes in the rewire: the requests only (one list, no query for each provider). Nothing is removed by a pull, the old file stays
    id: 'saml pull: a file of a provider that the tenant no longer holds stays',
    args: ['pull', 'saml', 'alpha'],
    files: providerFile('alpha', 'hosted', 'old', 'urn:zion:old'),
    world: { alpha: { providers: [hosted('urn:zion:idp')] } },
  },
  {
    // changes in the rewire: no read of each circle (the providers are listed by the command, the owned ones left out, the others named to the library)
    id: 'saml pull: in a tree with application folders a provider that an application owns is not pulled',
    args: ['pull', 'saml', 'alpha'],
    files: FOLDERS,
    world: small(),
    fake: { managedObjects: { alpha_application: [APPLICATION] } },
  },
  {
    // may change in the rewire: who owns the named provider is known without the list of the providers
    id: 'saml pull: -i of a provider that an application owns is named, not pulled, and no failure',
    args: ['pull', 'saml', 'alpha', '-i', 'urn:zion:idp'],
    files: FOLDERS,
    world: small(),
    fake: { managedObjects: { alpha_application: [APPLICATION] } },
  },
  {
    // changes in the rewire: no read of each circle
    id: 'saml pull: applications that cannot be read fail the realm, its providers are not pulled and its circles are',
    args: ['pull', 'saml', 'alpha'],
    files: FOLDERS,
    world: small(),
    fake: {
      failRequests: [
        { method: 'GET', path: '/openidm/managed/alpha_application' },
      ],
    },
  },
  {
    // changes in the rewire: the words of the finding come from the library
    id: 'saml pull: a realm that the tenant names as a path fails alone, nothing is written for it',
    args: ['pull', 'saml'],
    realms: ['../x', 'alpha'],
    world: { alpha: { circles: [cot('zion-cot', [])] } },
  },
  {
    id: 'saml pull: a login that fails fails the command before any request',
    args: ['pull', 'saml'],
    world: small(),
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: the same tree
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    // may change in the rewire: if the providers of every realm are pushed before the circles of any, the requests of root move before the circles of alpha. The order of the realms stays (folder names)
    id: 'saml push: realm by realm in folder-name order: hosted providers, remote providers, then circles of trust (ForgeOps)',
    args: ['push', 'saml'],
    deploy: 'forgeops',
    realms: ['/', 'alpha'],
    world: {},
    files: {
      ...providerFile('alpha', 'remote', 'sp', 'urn:zion:sp'),
      ...providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp'),
      ...cotFile(
        'alpha',
        'zion-cot',
        cot('zion-cot', ['urn:zion:idp', 'urn:zion:sp'])
      ),
      ...providerFile('root', 'hosted', 'root', 'urn:zion:root'),
      ...cotFile('root', 'root-cot', cot('root-cot', ['urn:zion:root'])),
    },
  },
  {
    id: 'saml push: on a Cloud tenant the root folder of the tree is not pushed',
    args: ['push', 'saml'],
    world: {},
    files: {
      ...providerFile('root', 'hosted', 'root', 'urn:zion:root'),
      ...providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp'),
    },
  },
  {
    id: 'saml push: a provider that exists is updated after its create fails; a circle that exists gets the members it lacks, never loses one and is not written when it lacks none',
    args: ['push', 'saml', 'alpha'],
    world: {
      alpha: {
        providers: [hosted('urn:zion:idp'), remote('urn:zion:sp')],
        circles: [
          cot('grow-cot', ['urn:zion:old', 'urn:zion:idp'], {
            description: 'as the tenant has it',
          }),
          cot('same-cot', ['urn:zion:idp']),
        ],
      },
    },
    files: {
      ...providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp', {
        config: { identityProvider: { note: 'new' } },
      }),
      ...providerFile('alpha', 'remote', 'sp', 'urn:zion:sp'),
      ...cotFile(
        'alpha',
        'grow-cot',
        cot('grow-cot', ['urn:zion:idp', 'urn:zion:sp'], {
          description: 'as the file has it',
        })
      ),
      ...cotFile('alpha', 'same-cot', cot('same-cot', ['urn:zion:idp'])),
    },
  },
  {
    id: 'saml push: the members of a circle of trust that are not providers of the realm are not sent',
    args: ['push', 'saml', 'alpha'],
    world: { alpha: { providers: [hosted('urn:zion:idp')] } },
    files: cotFile(
      'alpha',
      'zion-cot',
      cot('zion-cot', ['urn:zion:nobody', 'urn:zion:idp'], { _rev: '7' })
    ),
  },
  {
    // stays in the rewire: -i pushes the named provider and every circle of trust of the realm (https://github.com/rockcarver/frodo-cli/issues/1776)
    id: 'saml push: -i pushes the named provider and every circle of trust of the realm, the unrelated one too',
    args: ['push', 'saml', 'alpha', '-i', 'urn:zion:sp'],
    world: { alpha: { providers: [hosted('urn:zion:idp')] } },
    files: {
      ...providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp'),
      ...providerFile('alpha', 'remote', 'sp', 'urn:zion:sp'),
      ...cotFile('alpha', 'sp-cot', cot('sp-cot', ['urn:zion:sp'])),
      ...cotFile(
        'alpha',
        'unrelated-cot',
        cot('unrelated-cot', ['urn:zion:idp'])
      ),
    },
  },
  {
    // may change in the rewire: the library selects by entity id only, so the command has to match the top-level _id itself
    id: 'saml push: --name is -i and also names a file by its top-level _id',
    args: ['push', 'saml', 'alpha', '--name', 'zion-sp-file'],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp'),
      ...providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp', {
        top: { _id: 'zion-sp-file' },
      }),
    },
  },
  {
    // may change in the rewire: the command keeps -i as the id of the file or the entity id, and the library selects by entity id only
    id: 'saml push: -i with the base64 id of a provider finds nothing and every circle of trust is pushed all the same',
    args: ['push', 'saml', 'alpha', '-i', id64('urn:zion:sp')],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp'),
      ...cotFile('alpha', 'zion-cot', cot('zion-cot', [])),
    },
  },
  {
    // stays in the rewire: the circles of trust are not selected by -i
    id: 'saml push: -i that no file holds fails after the circles of trust were pushed',
    args: ['push', 'saml', 'alpha', '-i', 'urn:zion:nobody'],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp'),
      ...cotFile('alpha', 'zion-cot', cot('zion-cot', [])),
    },
  },
  {
    id: 'saml push: -i without a realm fails before any SAML request when the tree has two realm folders, the root one too',
    args: ['push', 'saml', '-i', 'urn:zion:sp'],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp'),
      ...providerFile('root', 'hosted', 'root', 'urn:zion:root'),
    },
  },
  {
    id: 'saml push: -i without a realm pushes when the tree has one realm folder',
    args: ['push', 'saml', '-i', 'urn:zion:sp'],
    world: {},
    files: providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp'),
  },
  {
    id: 'saml push: the realm argument pushes that realm only',
    args: ['push', 'saml', 'bravo'],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp'),
      ...providerFile('bravo', 'hosted', 'bravo', 'urn:zion:bravo'),
    },
  },
  {
    id: 'saml push: a named realm that has no saml folder fails',
    args: ['push', 'saml', 'bravo'],
    world: {},
    files: providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp'),
  },
  {
    id: 'saml push: a tree without a realms folder fails',
    args: ['push', 'saml'],
    world: {},
  },
  {
    // changes in the rewire: the providers of a folder are written in the order of their entity ids, not of their file names
    id: 'saml push: the id of a provider is config.entityId and never the name of the file; only .json files are read',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'a', 'urn:zion:z'),
      ...providerFile('alpha', 'hosted', 'b', 'urn:zion:a'),
      'realms/alpha/realm-config/saml/hosted/C.JSON': '{ not read',
      'realms/alpha/realm-config/saml/hosted/notes.txt': '{ not read',
    },
  },
  {
    // changes in the rewire: a config._id that is not the base64url of the entity id is refused (today the update goes to the provider of that id)
    id: 'saml push: a file whose config._id is the id of another provider writes that other provider',
    args: ['push', 'saml', 'alpha'],
    world: {
      alpha: { providers: [hosted('urn:zion:a'), hosted('urn:zion:b')] },
    },
    files: providerFile('alpha', 'hosted', 'a', 'urn:zion:a', {
      config: { _id: id64('urn:zion:b') },
    }),
  },
  {
    // changes in the rewire: a file without config._id is written for its entity id
    id: 'saml push: a file without config._id of a provider that exists fails',
    args: ['push', 'saml', 'alpha'],
    world: { alpha: { providers: [hosted('urn:zion:idp')] } },
    files: providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp', {
      config: { _id: undefined },
    }),
  },
  {
    // changes in the rewire: __proto__ is no special name to the library, which sends it (today the command keys its import data by the entity id, so nothing is sent for it and it counts as pushed)
    id: 'saml push: a provider with the entity id __proto__ is not sent, and the push succeeds',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: providerFile('alpha', 'hosted', 'proto', '__proto__'),
  },
  {
    // changes in the rewire: an entity id that is not text is refused before any request
    id: 'saml push: an entity id that is a number is sent as it is; the fake tenant refuses it and the command fails',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: providerFile('alpha', 'hosted', 'number', 'urn:zion:five', {
      config: { entityId: 5 },
    }),
  },
  {
    // changes in the rewire: a config._id that is not the base64url of the entity id is refused before any request for the provider
    id: 'saml push: a config._id that is a path goes into the path of the update, where the guard of the request path refuses it',
    args: ['push', 'saml', 'alpha'],
    world: { alpha: { providers: [hosted('urn:zion:a')] } },
    files: providerFile('alpha', 'hosted', 'a', 'urn:zion:a', {
      config: { _id: '../../x' },
    }),
  },
  {
    // changes in the rewire: a remote provider without metadata is refused
    id: 'saml push: a remote provider without metadata is updated with its configuration alone',
    args: ['push', 'saml', 'alpha'],
    world: { alpha: { providers: [remote('urn:zion:sp')] } },
    files: providerFile('alpha', 'remote', 'sp', 'urn:zion:sp', {
      metadata: null,
    }),
  },
  {
    // stays in the rewire: the entity id of the metadata is not compared (https://github.com/rockcarver/frodo-lib/issues/1418)
    id: 'saml push: a remote provider whose metadata names another entity id creates that one and fails',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: providerFile('alpha', 'remote', 'sp', 'urn:zion:sp', {
      metadata: metadataOf('urn:zion:other'),
    }),
  },
  {
    // changes in the rewire: the later file fails before any request for it (today its create is refused and its update finds nothing), in the words of the library
    id: 'saml push: a hosted and a remote file with one entity id: the hosted one is written, the remote one fails',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'x', 'urn:zion:x'),
      ...providerFile('alpha', 'remote', 'x', 'urn:zion:x'),
    },
  },
  {
    // changes in the rewire: the second file of one id fails (the first is written), and the circles are written in the order of their ids, not of their files
    id: 'saml push: circles are written in the order of their files, and of two files with one id the one that is read last',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      ...cotFile(
        'alpha',
        'a',
        cot('zion-cot', [], { description: 'the first' })
      ),
      ...cotFile('alpha', 'b', cot('matrix-cot', [])),
      ...cotFile(
        'alpha',
        'c',
        cot('zion-cot', [], { description: 'the second' })
      ),
    },
  },
  {
    // changes in the rewire: a circle file without _id is refused
    id: 'saml push: a circle file without _id writes a circle named undefined',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: cotFile('alpha', 'zion-cot', cot(undefined, [])),
  },
  {
    // changes in the rewire: a circle without the list of its members is written without members
    id: 'saml push: a circle file without trustedProviders fails when the realm holds a provider',
    args: ['push', 'saml', 'alpha'],
    world: { alpha: { providers: [hosted('urn:zion:idp')] } },
    files: cotFile('alpha', 'zion-cot', { _id: 'zion-cot', status: 'active' }),
  },
  {
    // changes in the rewire: trustedProviders that is not a list of texts is refused
    id: 'saml push: trustedProviders that is one text sends the providers of the realm that the text holds',
    args: ['push', 'saml', 'alpha'],
    world: { alpha: { providers: [hosted('urn:zion:idp')] } },
    files: cotFile('alpha', 'zion-cot', {
      _id: 'zion-cot',
      trustedProviders: 'not urn:zion:idp|saml2 alone',
    }),
  },
  {
    // changes in the rewire: the words of the failure come from the library
    id: 'saml push: a circle that the tenant refuses does not stop the others',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      ...cotFile('alpha', 'a-cot', cot('a-cot', [])),
      ...cotFile('alpha', 'b-cot', cot('b-cot', [])),
    },
    fake: {
      failRequests: [
        { method: 'POST', path: '/federation/circlesoftrust/', nth: 1 },
      ],
    },
  },
  {
    // changes in the rewire: a file that cannot be used is one outcome of the push, in the words of the library
    id: 'saml push: a file that is not JSON, or has no config, fails alone and the others are pushed',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      'realms/alpha/realm-config/saml/hosted/bad.json': '{ not json',
      'realms/alpha/realm-config/saml/hosted/noconfig.json': json({
        metadata: '',
      }),
      ...providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp'),
      ...cotFile('alpha', 'bad', '{ not json'),
      ...cotFile('alpha', 'zion-cot', cot('zion-cot', [])),
    },
  },
  {
    // changes in the rewire: the words of the failure come from the library
    id: 'saml push: a provider that the tenant refuses does not stop the others and the command fails',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'a', 'urn:zion:a'),
      ...providerFile('alpha', 'hosted', 'b', 'urn:zion:b'),
    },
    fake: {
      failRequests: [{ method: 'POST', path: '/saml2/hosted/', nth: 1 }],
    },
  },
  {
    // changes in the rewire: as the row before
    id: 'saml push: --allow-failures succeeds although a provider is refused',
    args: ['push', 'saml', 'alpha', '--allow-failures'],
    world: {},
    files: providerFile('alpha', 'hosted', 'a', 'urn:zion:a'),
    fake: { failRequests: [{ method: 'POST', path: '/saml2/hosted/' }] },
  },
  {
    id: 'saml push: placeholders are filled from -E, then --env-file, then the process, and an escaped one is sent as text',
    args: [
      'push',
      'saml',
      'alpha',
      '--env-file',
      'values.env',
      '-E',
      'ZION_ONE=from-flag',
    ],
    env: { ZION_THREE: 'from-process', ZION_ONE: 'from-process' },
    world: {},
    files: {
      'values.env': 'ZION_ONE=from-file\nZION_TWO=from-file\n',
      ...providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp', {
        config: {
          identityProvider: {
            one: '${ZION_ONE}',
            two: '${ZION_TWO}',
            three: '${ZION_THREE}',
            text: '\\${ZION_ONE}',
          },
        },
      }),
    },
  },
  {
    // changes in the rewire: a file that is not JSON until its placeholders are filled (one stands for a whole value) is refused; the words of the failure come from the library
    id: 'saml push: a placeholder without a value fails that file, one that stands for a whole value is filled',
    args: ['push', 'saml', 'alpha', '-E', 'ZION_FLAG=true'],
    world: {},
    files: {
      ...providerFile('alpha', 'hosted', 'a', 'urn:zion:a', {
        config: { identityProvider: { note: '${ZION_NOBODY}' } },
      }),
      'realms/alpha/realm-config/saml/hosted/b.json':
        '{ "config": { "entityId": "urn:zion:b", "enabled": ${ZION_FLAG} } }',
    },
  },
  {
    // changes in the rewire: the value of a placeholder inside a string is taken as text (https://github.com/rockcarver/frodo-lib/pull/1412), so it can no longer add a member
    id: 'saml push: a value with quotes is filled into the text of the file and adds a member to the provider',
    args: ['push', 'saml', 'alpha', '-E', 'ZION_NOTE=x", "injected": "added'],
    world: {},
    files: providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp', {
      config: { identityProvider: { note: '${ZION_NOTE}' } },
    }),
  },
  {
    // changes in the rewire: the config._id of a file whose entity id is a placeholder is not sent; the request is for the base64url of the filled id, so the provider that exists is updated
    id: 'saml push: an entity id made by a placeholder is filled, but the update goes to the config._id of the file',
    args: ['push', 'saml', 'alpha', '-E', 'ZION_SP=urn:zion:sp-prod'],
    world: { alpha: { providers: [hosted('urn:zion:sp-prod')] } },
    files: providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp-dev', {
      config: { entityId: '${ZION_SP}' },
    }),
  },
  {
    // changes in the rewire: the library refuses a provider that names an ESV that the tenant does not hold, after it has read the variables, unless --allow-unresolved-esv is given (the option is new on this command); a secret in the clear stays as the file holds it
    id: 'saml push: a reference to an ESV that the tenant does not hold and a secret in the clear are sent as they are',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp', {
      config: {
        identityProvider: {
          note: '&{esv.zion-sae-secret}',
          basicAuth: { password: '<password>' },
        },
      },
    }),
  },
  {
    id: 'saml push: in a tree with application folders a provider that an application owns is not pushed, the circles are',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      ...FOLDERS,
      'realms/alpha/applications/Zion Portal/application.json':
        json(APPLICATION),
      ...providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp'),
      ...providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp'),
      ...cotFile('alpha', 'zion-cot', cot('zion-cot', [])),
    },
  },
  {
    id: 'saml push: -i of a provider that an application owns is named, counts as found and is not pushed',
    args: ['push', 'saml', 'alpha', '-i', 'urn:zion:idp'],
    world: {},
    files: {
      ...FOLDERS,
      'realms/alpha/applications/Zion Portal/application.json':
        json(APPLICATION),
      ...providerFile('alpha', 'hosted', 'idp', 'urn:zion:idp'),
    },
  },
  {
    id: 'saml push: an application folder that cannot be read fails, the providers of the realm are not pushed, the circles are',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      ...FOLDERS,
      'realms/alpha/applications/broken/application.json': '{ not json',
      ...providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp'),
      ...cotFile('alpha', 'zion-cot', cot('zion-cot', [])),
    },
  },
  {
    // changes in the rewire: the failed read is the failure of each circle, in the words of the library (the count of the summary changes)
    id: 'saml push: the providers of the realm cannot be listed: no circle of trust is written',
    args: ['push', 'saml', 'alpha'],
    world: {},
    files: {
      ...cotFile('alpha', 'a-cot', cot('a-cot', [])),
      ...cotFile('alpha', 'b-cot', cot('b-cot', [])),
    },
    fake: {
      failRequests: [{ method: 'GET', path: '/realm-config/saml2?' }],
    },
  },
  {
    // may change in the rewire: the words of the refusal
    id: 'saml push: a realm folder that holds a path as %2f is refused by the guard of the request path, nothing is sent',
    args: ['push', 'saml'],
    world: {},
    files: providerFile('a%2fb', 'hosted', 'sp', 'urn:zion:sp'),
  },
  {
    id: 'saml push: a login that fails fails the command before any request',
    args: ['push', 'saml'],
    world: {},
    files: providerFile('alpha', 'hosted', 'sp', 'urn:zion:sp'),
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

defineTypeTable(
  'config pull and push of the SAML providers and circles of trust against a fake tenant',
  SCENARIOS,
  (scenario) => {
    // the SAML configuration of the tenant goes to the fake in its environment (see test/utils/FakeAmSaml.mjs)
    process.env.FAKE_AM_SAML_TENANT = JSON.stringify(scenario.world);
    return { realms: scenario.realms ?? ['alpha'] };
  },
  { controls: true }
);
