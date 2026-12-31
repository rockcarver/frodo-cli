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
 * Five types of the static configuration of a tenant: `config pull|push` of `authn` (the authentication settings of the realms),
 * `password-policy`, `org-privileges`, `secretstore-mappings` and `email-templates`, driven as the real CLI of this checkout
 * against a fake tenant (test/utils/FakeAm.mjs, in a separate process) through the real library. Every scenario is one run of one
 * command. What a run did is pinned as a snapshot in two parts: the exit code, the requests that reached the tenant (login left
 * out; method, path with its query, and a hash of the body of a write), the bodies of the writes, and the files below the
 * working directory; and, apart, what the command printed, on the standard output and on the standard error. The first part is
 * the proof that a move of a type onto the library's file-set functions changes nothing that the tenant or the tree can see: a
 * row of it that changes in a commit is a change of behaviour, and the commit says why. The second part moves where the library
 * says a thing in its own words.
 *
 * The requests are in the order in which the command sent them, except in the rows that write more than one object
 * (`unordered`): the order in which a push reads the files of a folder was the order of the file system (`readdirSync`), which
 * no file system promises, so those rows are sorted.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of these types were used (the
 * base commit of the pull request that added this file), with the library 5.0.0-71. The commit that moves a type onto the
 * library re-records the rows of that type that change, and says in its message why each changes; the difference between the
 * snapshot of that commit and the one before it is the differential of the move. No tenant, no secret, no master key, no
 * terminal; the values that look like secrets are made up. A temporary HOME and working directory keep it away from real
 * profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 *
 * A scenario may also say: `deploy: 'forgeops'` (a ForgeOps login with a user and a password, and the root realm among the realms of
 * the tenant), `names` (what the tenant holds), `links` (a link made in the working directory to a file or a folder of `outside`, files next
 * to the working directory whose content after the run is in the snapshot), `chmod` (the mode of a file of the scenario) and
 * `never` (patterns of requests that must not be among the requests, whatever the snapshot says).
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** The requests that are the login and not the command. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/oauth2\/authorize|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The realms of the tenant. */
const REALMS = ['alpha', 'bravo'];

/** What a Cloud tenant answers to a request for something that it does not offer. */
const NOT_AVAILABLE = {
  code: 403,
  message:
    'This operation is not available in PingOne Advanced Identity Cloud.',
};

/** The type of the secret store that holds the mappings of the secrets and variables of a Cloud tenant, and its id. */
const SECRET_STORE = {
  _id: 'ESV',
  type: 'GoogleSecretManagerSecretStoreProvider',
};

/** The path of the mappings of the secret store of a realm. */
const mappingsPath = (realm) =>
  `/am/json/realms/root/realms/${realm}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings`;

/**
 * What differs between the five types. For each: `word` (the name of the command), `names` (three objects), `tenant(name, extra)`
 * the object as the tenant holds it, `disk(name, extra)` its JSON file as a pull writes it, `fileOf(name)` where that file
 * is, `files(names, options)` the files of a push, and `fake(objects, more)` the options of the fake tenant that hold the
 * objects. A realm is named on the command line as a positional argument.
 */
const SPECS = {
  authn: {
    word: 'authn',
    names: REALMS,
    tenant: (realm, extra = {}) => ({
      _id: '',
      _rev: '1',
      _type: { _id: 'EMPTY', name: 'Core', collection: false },
      core: { orgConfig: `${realm}Login`, adminAuthModule: 'ldapService' },
      security: { addClearSiteDataHeader: true, moduleBasedAuthEnabled: false },
      postauthprocess: { loginSuccessUrl: ['/console'] },
      ...extra,
    }),
    disk(realm, extra = {}) {
      return this.tenant(realm, extra);
    },
    fileOf: (realm) =>
      `realms/${realm === '/' ? 'root' : realm}/realm-config/authentication.json`,
    files(names, { extra = {} } = {}) {
      return Object.fromEntries(
        names.map((name) => [
          this.fileOf(name),
          json(this.disk(name, extra[name])),
        ])
      );
    },
    fake: (names, more = {}) => ({
      realms: REALMS,
      authnSettings: Object.fromEntries(
        names.map((name) => [name, SPECS.authn.tenant(name)])
      ),
      ...more,
    }),
  },
  'password-policy': {
    word: 'password-policy',
    names: REALMS,
    idOf: (realm) =>
      realm === '/' ? 'fieldPolicy/user' : `fieldPolicy/${realm}_user`,
    tenant(realm, extra = {}) {
      return {
        _id: this.idOf(realm),
        _rev: '3',
        type: 'object',
        properties: {
          password: {
            policies: [
              { policyId: 'minimum-length', params: { minLength: 8 } },
              { policyId: 'at-least-X-capitals', params: { numCaps: 1 } },
            ],
          },
        },
        ...extra,
      };
    },
    disk(realm, extra = {}) {
      return this.tenant(realm, extra);
    },
    fileOf: (realm) =>
      `realms/${realm === '/' ? 'root' : realm}/password-policy/${realm === '/' ? '' : `${realm}_`}user-password-policy.json`,
    files(names, { extra = {} } = {}) {
      return Object.fromEntries(
        names.map((name) => [
          this.fileOf(name),
          json(this.disk(name, extra[name])),
        ])
      );
    },
    fake: (names, more = {}) => ({
      realms: REALMS,
      idmEntities: Object.fromEntries(
        names.map((name) => [
          SPECS['password-policy'].idOf(name),
          SPECS['password-policy'].tenant(name),
        ])
      ),
      ...more,
    }),
  },
  'org-privileges': {
    word: 'org-privileges',
    names: ['privilegeAssignments', 'alphaOrgPrivileges', 'bravoOrgPrivileges'],
    // the end and the start of the name of the second object, which are not the name of any object
    suffix: 'OrgPrivileges',
    prefix: 'alpha',
    tenant: (name, extra = {}) => ({
      _id: name,
      ...(name === 'privilegeAssignments'
        ? { privileges: [{ name: 'manage', path: 'managed/alpha_user' }] }
        : {
            _rev: '2',
            privilegeAssignments: [
              {
                name: 'org-admin',
                privileges: [
                  {
                    accessFlags: [],
                    actions: [],
                    path: `managed/${name}`,
                    permissions: ['VIEW'],
                  },
                ],
              },
            ],
          }),
      ...extra,
    }),
    disk(name, extra = {}) {
      return this.tenant(name, extra);
    },
    fileOf: (name) => `org-privileges/${name}.json`,
    files(names, { extra = {} } = {}) {
      return Object.fromEntries(
        names.map((name) => [
          this.fileOf(name),
          json(this.disk(name, extra[name])),
        ])
      );
    },
    fake: (names, more = {}) => ({
      realms: REALMS,
      idmEntities: Object.fromEntries(
        names.map((name) => [name, SPECS['org-privileges'].tenant(name)])
      ),
      ...more,
    }),
  },
  'secretstore-mappings': {
    word: 'secretstore-mappings',
    names: ['esv-zion', 'esv-matrix', 'esv-oracle'],
    suffix: 'matrix',
    prefix: 'esv-z',
    tenant: (name, extra = {}) => ({
      secretId: name,
      aliases: [name.replace('esv-', '')],
      ...extra,
    }),
    disk: (name, extra = {}) => ({
      _id: name,
      _rev: '1',
      aliases: [name.replace('esv-', '')],
      secretId: name,
      ...extra,
    }),
    fileOf: (name, realm = 'alpha') =>
      `realms/${realm}/secret-mappings/${name}.json`,
    files(names, { realms = ['alpha'], extra = {} } = {}) {
      const files = {};
      for (const realm of realms) {
        for (const name of names) {
          files[this.fileOf(name, realm)] = json(this.disk(name, extra[name]));
        }
      }
      return files;
    },
    fake: (names, more = {}) => ({
      realms: REALMS,
      secretStores: {
        stores: [SECRET_STORE],
        mappings: {
          ESV: names.map((name) => SPECS['secretstore-mappings'].tenant(name)),
        },
      },
      ...more,
    }),
  },
  'email-templates': {
    word: 'email-templates',
    names: ['welcome', 'reset', 'verify'],
    idOf: (name) => `emailTemplate/${name}`,
    tenant(name, extra = {}) {
      return {
        _id: this.idOf(name),
        _rev: '1',
        defaultLocale: 'en',
        displayName: `The ${name} mail`,
        enabled: true,
        from: `The ${name} sender`,
        subject: { en: `The ${name} subject` },
        html: { en: `<p>The ${name} page</p>`, fr: `<p>La page ${name}</p>` },
        message: { en: `The ${name} message` },
        styles: `p { color: red; } /* ${name} */`,
        ...extra,
      };
    },
    /** The JSON of a template as a pull writes it: the texts are files next to it. */
    disk(name, extra = {}) {
      return {
        _id: this.idOf(name),
        _rev: '1',
        defaultLocale: 'en',
        displayName: `The ${name} mail`,
        enabled: true,
        from: `The ${name} sender`,
        html: {
          en: { file: `${name}.en.html` },
          fr: { file: `${name}.fr.html` },
        },
        message: { en: { file: `${name}.en.md` } },
        styles: { file: `${name}.css` },
        subject: { en: `The ${name} subject` },
        ...extra,
      };
    },
    fileOf: (name) => `email-templates/${name}/${name}.json`,
    files(names, { extra = {}, texts = {} } = {}) {
      const files = {};
      for (const name of names) {
        files[this.fileOf(name)] = json(this.disk(name, extra[name]));
        files[`email-templates/${name}/${name}.en.html`] =
          texts[name]?.html ?? `<p>The ${name} page</p>\n`;
        files[`email-templates/${name}/${name}.fr.html`] =
          `<p>La page ${name}</p>\n`;
        files[`email-templates/${name}/${name}.en.md`] =
          `The ${name} message\n`;
        files[`email-templates/${name}/${name}.css`] =
          `p { color: red; } /* ${name} */\n`;
      }
      return files;
    },
    fake: (names, more = {}) => ({
      idmEntities: Object.fromEntries(
        names.map((name) => [
          SPECS['email-templates'].idOf(name),
          SPECS['email-templates'].tenant(name),
        ])
      ),
      ...more,
    }),
  },
};

/** The fake tenant of a scenario: what the type holds, or what the scenario says it holds, and what the scenario adds. */
const worldOf = (spec, names = spec.names, more = {}) => spec.fake(names, more);

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// ---------------------------------------------------------------------------------------------------------------------------
// authn: realms/<realm>/realm-config/authentication.json, one file for each realm; a realm is named as a positional argument
// ---------------------------------------------------------------------------------------------------------------------------
{
  const k = 'authn';
  const spec = SPECS.authn;
  const [alpha, bravo] = spec.names;
  const authnPath = (realm) =>
    `/am/json/realms/root/realms/${realm}/realm-config/authentication`;
  add(
    { id: `${k} pull: every realm`, args: ['pull', k] },
    {
      id: `${k} pull: every realm and --allow-failures`,
      args: ['pull', k, '--allow-failures'],
    },
    { id: `${k} pull: one realm`, args: ['pull', k, alpha] },
    {
      id: `${k} pull: a realm that the tenant does not have`,
      args: ['pull', k, 'nosuch'],
    },
    {
      id: `${k} pull: the root realm is named (a Cloud tenant has no settings of its own for it)`,
      args: ['pull', k, '/'],
    },
    {
      id: `${k} pull: the realms cannot be listed`,
      args: ['pull', k],
      fake: {
        failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
      },
    },
    {
      id: `${k} pull: the settings of one realm cannot be read`,
      args: ['pull', k],
      fake: { failRequests: [{ method: 'GET', path: authnPath(alpha) }] },
    },
    {
      id: `${k} pull: the settings of one realm cannot be read and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      fake: { failRequests: [{ method: 'GET', path: authnPath(alpha) }] },
    },
    {
      id: `${k} pull: a realm answers that the settings are not available on this deployment`,
      args: ['pull', k],
      fake: {
        answerRequests: [
          {
            method: 'GET',
            path: authnPath(bravo),
            status: 403,
            body: NOT_AVAILABLE,
          },
        ],
      },
    },
    {
      id: `${k} pull: a realm that holds no settings (the tenant answers 404)`,
      args: ['pull', k],
      fake: spec.fake([alpha]),
    },
    {
      id: `${k} pull: a realm whose name holds a slash`,
      args: ['pull', k],
      fake: {
        realms: [alpha, 'a/b'],
        authnSettings: {
          [alpha]: spec.tenant(alpha),
          'a/b': spec.tenant('a/b'),
        },
      },
    },
    {
      id: `${k} pull: a realm named ..`,
      args: ['pull', k],
      fake: {
        realms: [alpha, '..'],
        authnSettings: { [alpha]: spec.tenant(alpha), '..': spec.tenant('..') },
      },
    },
    {
      id: `${k} pull: two realms whose names differ only in case`,
      args: ['pull', k],
      fake: {
        realms: [alpha, 'Collide', 'collide'],
        authnSettings: {
          [alpha]: spec.tenant(alpha),
          Collide: spec.tenant('Collide'),
          collide: spec.tenant('collide'),
        },
      },
    },
    {
      id: `${k} pull: a realm with a very long name`,
      args: ['pull', k],
      fake: {
        realms: [alpha, 'x'.repeat(260)],
        authnSettings: {
          [alpha]: spec.tenant(alpha),
          ['x'.repeat(260)]: spec.tenant('long'),
        },
      },
    },
    {
      id: `${k} pull: text with a placeholder and with an escaped one`,
      args: ['pull', k, alpha],
      fake: spec.fake([alpha], {
        authnSettings: {
          [alpha]: spec.tenant(alpha, {
            core: { orgConfig: 'uses ${ZION_A} and \\${ZION_B}' },
          }),
        },
      }),
    },
    {
      id: `${k} pull: the shared secret of the realm is in the clear`,
      args: ['pull', k, alpha],
      fake: spec.fake([alpha], {
        authnSettings: {
          [alpha]: spec.tenant(alpha, {
            security: { sharedSecret: 'clear-zion-secret' },
          }),
        },
      }),
    },
    {
      id: `${k} pull: the shared secret of the realm is a reference to a secret`,
      args: ['pull', k, alpha],
      fake: spec.fake([alpha], {
        authnSettings: {
          [alpha]: spec.tenant(alpha, {
            security: { sharedSecret: '&{esv.zion.shared.secret}' },
          }),
        },
      }),
    },
    {
      id: `${k} pull: the shared secret of the defaults is in the clear`,
      args: ['pull', k, alpha],
      fake: spec.fake([alpha], {
        authnSettings: {
          [alpha]: spec.tenant(alpha, {
            defaults: { security: { sharedSecret: 'clear-default-secret' } },
          }),
        },
      }),
    },
    {
      id: `${k} pull: the folder of the realm already holds a stray file`,
      args: ['pull', k],
      files: { 'realms/alpha/realm-config/stray.txt': 'stray\n' },
    },
    {
      id: `${k} pull: the file of a realm is replaced and the file of another is left as it is`,
      args: ['pull', k, alpha],
      files: {
        [spec.fileOf(alpha)]: '{ "old": true }\n',
        [spec.fileOf(bravo)]: '{ "keep": true }\n',
      },
    },
    {
      id: `${k} pull: the file of a realm is a folder`,
      args: ['pull', k],
      dirs: [spec.fileOf(bravo)],
    },
    {
      id: `${k} pull: the file of a realm is a folder and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      dirs: [spec.fileOf(bravo)],
    }
  );
  add(
    {
      id: `${k} push: every realm`,
      args: ['push', k],
      files: spec.files([alpha, bravo, '/']),
      unordered: true,
    },
    {
      id: `${k} push: one realm`,
      args: ['push', k, alpha],
      files: spec.files([alpha, bravo]),
    },
    {
      id: `${k} push: one realm that has no file`,
      args: ['push', k, bravo],
      files: spec.files([alpha]),
    },
    {
      id: `${k} push: one realm that has no file and failures are allowed`,
      args: ['push', k, bravo, '--allow-failures'],
      files: spec.files([alpha]),
    },
    {
      id: `${k} push: the root realm is named`,
      args: ['push', k, '/'],
      files: spec.files([alpha, '/']),
    },
    {
      id: `${k} push: a realm folder that holds other configuration and no settings`,
      args: ['push', k],
      files: {
        ...spec.files([alpha]),
        'realms/bravo/password-policy/bravo_user-password-policy.json':
          '{ "other": true }\n',
      },
    },
    { id: `${k} push: the folder of the realms is missing`, args: ['push', k] },
    {
      id: `${k} push: the folder of the realms holds nothing`,
      args: ['push', k],
      dirs: ['realms'],
    },
    {
      id: `${k} push: a file that is not JSON next to a good one`,
      args: ['push', k],
      files: { ...spec.files([alpha]), [spec.fileOf(bravo)]: '{ not json\n' },
      unordered: true,
    },
    {
      id: `${k} push: a file that is not JSON next to a good one and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: { ...spec.files([alpha]), [spec.fileOf(bravo)]: '{ not json\n' },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds a list and not an object`,
      args: ['push', k, alpha],
      files: { [spec.fileOf(alpha)]: '[1, 2]\n' },
    },
    {
      id: `${k} push: a file that holds a revision`,
      args: ['push', k, alpha],
      files: spec.files([alpha]),
    },
    {
      id: `${k} push: the tenant refuses the write of one realm`,
      args: ['push', k],
      files: spec.files([alpha, bravo]),
      fake: { failRequests: [{ method: 'PUT', path: authnPath(alpha) }] },
      unordered: true,
    },
    {
      id: `${k} push: the tenant refuses the write of one realm and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: spec.files([alpha, bravo]),
      fake: { failRequests: [{ method: 'PUT', path: authnPath(alpha) }] },
      unordered: true,
    },
    {
      id: `${k} push: the tenant answers that the settings are not available on this deployment`,
      args: ['push', k],
      files: spec.files([alpha, bravo]),
      fake: {
        answerRequests: [
          {
            method: 'PUT',
            path: authnPath(alpha),
            status: 403,
            body: NOT_AVAILABLE,
          },
        ],
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds a placeholder that -E fills`,
      args: ['push', k, alpha, '-E', 'ZION_A=filled'],
      files: spec.files([alpha], {
        extra: { [alpha]: { core: { orgConfig: 'uses ${ZION_A}' } } },
      }),
    },
    {
      id: `${k} push: a file that holds a placeholder that nothing fills`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { core: { orgConfig: 'uses ${ZION_NOT_SET}' } } },
      }),
    },
    {
      id: `${k} push: a file that holds an escaped placeholder`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { core: { orgConfig: 'uses \\${ZION_A}' } } },
      }),
    },
    {
      id: `${k} push: the shared secret of the realm is in the clear`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { security: { sharedSecret: 'clear-zion-secret' } } },
      }),
    },
    {
      id: `${k} push: the shared secret of the realm is a reference to a secret`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: {
          [alpha]: { security: { sharedSecret: '&{esv.zion.shared.secret}' } },
        },
      }),
    },
    {
      id: `${k} push: the shared secret of the realm is a reference and the tenant holds that secret`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: {
          [alpha]: { security: { sharedSecret: '&{esv.zion.shared.secret}' } },
        },
      }),
      fake: { secrets: ['esv-zion-shared-secret'], variables: [] },
    },
    {
      id: `${k} push: the shared secret of the realm is a reference and the tenant holds no secret`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: {
          [alpha]: { security: { sharedSecret: '&{esv.zion.shared.secret}' } },
        },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: the shared secret of the realm is a string that holds a reference`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: {
          [alpha]: {
            security: {
              sharedSecret: { $string: '&{esv.zion.shared.secret}' },
            },
          },
        },
      }),
    },
    {
      id: `${k} push: the shared secret of the defaults is in the clear`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: {
          [alpha]: {
            defaults: { security: { sharedSecret: 'clear-default-secret' } },
          },
        },
      }),
    },
    {
      id: `${k} push: a file that names an ESV and --allow-unresolved-esv is given`,
      args: ['push', k, alpha, '--allow-unresolved-esv'],
      files: spec.files([alpha], {
        extra: {
          [alpha]: { security: { sharedSecret: '&{esv.zion.shared.secret}' } },
        },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a stray file next to the settings of a realm`,
      args: ['push', k, alpha],
      files: {
        ...spec.files([alpha]),
        'realms/alpha/realm-config/stray.json': '{ "stray": true }\n',
      },
    }
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
// password-policy: realms/<realm>/password-policy/<realm>_user-password-policy.json, one file for each realm
// ---------------------------------------------------------------------------------------------------------------------------
{
  const k = 'password-policy';
  const spec = SPECS[k];
  const [alpha, bravo] = spec.names;
  const entityPath = (realm) => `/openidm/config/${spec.idOf(realm)}`;
  add(
    { id: `${k} pull: every realm`, args: ['pull', k] },
    {
      id: `${k} pull: every realm and --allow-failures`,
      args: ['pull', k, '--allow-failures'],
    },
    { id: `${k} pull: one realm`, args: ['pull', k, alpha] },
    {
      id: `${k} pull: a realm that the tenant does not have`,
      args: ['pull', k, 'nosuch'],
    },
    {
      id: `${k} pull: the root realm is named (a Cloud tenant has no password policy for it)`,
      args: ['pull', k, '/'],
    },
    {
      id: `${k} pull: the realms cannot be listed`,
      args: ['pull', k],
      fake: {
        failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
      },
    },
    {
      id: `${k} pull: the policy of one realm cannot be read`,
      args: ['pull', k],
      fake: { failRequests: [{ method: 'GET', path: entityPath(alpha) }] },
    },
    {
      id: `${k} pull: the policy of one realm cannot be read and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      fake: { failRequests: [{ method: 'GET', path: entityPath(alpha) }] },
    },
    {
      id: `${k} pull: a realm that holds no policy (the tenant answers 404)`,
      args: ['pull', k],
      fake: spec.fake([alpha]),
    },
    {
      id: `${k} pull: a policy that holds the id of another entity`,
      args: ['pull', k, alpha],
      fake: spec.fake([alpha], {
        idmEntities: {
          [spec.idOf(alpha)]: {
            ...spec.tenant(alpha),
            _id: 'fieldPolicy/zion_user',
          },
        },
      }),
    },
    {
      id: `${k} pull: a realm whose name holds a slash`,
      args: ['pull', k],
      fake: {
        realms: [alpha, 'a/b'],
        idmEntities: {
          [spec.idOf(alpha)]: spec.tenant(alpha),
          'fieldPolicy/a/b_user': spec.tenant('a/b'),
        },
      },
    },
    {
      id: `${k} pull: two realms whose names differ only in case`,
      args: ['pull', k],
      fake: {
        realms: [alpha, 'Collide', 'collide'],
        idmEntities: {
          [spec.idOf(alpha)]: spec.tenant(alpha),
          'fieldPolicy/Collide_user': spec.tenant('Collide'),
          'fieldPolicy/collide_user': spec.tenant('collide'),
        },
      },
    },
    {
      id: `${k} pull: a realm with a very long name`,
      args: ['pull', k],
      fake: {
        realms: [alpha, 'x'.repeat(260)],
        idmEntities: {
          [spec.idOf(alpha)]: spec.tenant(alpha),
          [`fieldPolicy/${'x'.repeat(260)}_user`]: spec.tenant('x'.repeat(260)),
        },
      },
    },
    {
      id: `${k} pull: text with a placeholder and with an escaped one`,
      args: ['pull', k, alpha],
      fake: spec.fake([alpha], {
        idmEntities: {
          [spec.idOf(alpha)]: spec.tenant(alpha, {
            description: 'uses ${ZION_A} and \\${ZION_B}',
          }),
        },
      }),
    },
    {
      id: `${k} pull: a policy that holds a password in the clear`,
      args: ['pull', k, alpha],
      fake: spec.fake([alpha], {
        idmEntities: {
          [spec.idOf(alpha)]: spec.tenant(alpha, {
            password: 'clear-zion-value',
          }),
        },
      }),
    },
    {
      id: `${k} pull: the folder of the realm already holds a stray file`,
      args: ['pull', k],
      files: { 'realms/alpha/password-policy/stray.txt': 'stray\n' },
    },
    {
      id: `${k} pull: the file of a realm is replaced and the file of another is left as it is`,
      args: ['pull', k, alpha],
      files: {
        [spec.fileOf(alpha)]: '{ "old": true }\n',
        [spec.fileOf(bravo)]: '{ "keep": true }\n',
      },
    },
    {
      id: `${k} pull: the file of a realm is a folder`,
      args: ['pull', k],
      dirs: [spec.fileOf(bravo)],
    },
    {
      id: `${k} pull: the file of a realm is a folder and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      dirs: [spec.fileOf(bravo)],
    }
  );
  add(
    {
      id: `${k} push: every realm`,
      args: ['push', k],
      files: spec.files([alpha, bravo, '/']),
      unordered: true,
    },
    {
      id: `${k} push: one realm`,
      args: ['push', k, alpha],
      files: spec.files([alpha, bravo]),
    },
    {
      id: `${k} push: one realm that has no file`,
      args: ['push', k, bravo],
      files: spec.files([alpha]),
    },
    {
      id: `${k} push: one realm that has no file and failures are allowed`,
      args: ['push', k, bravo, '--allow-failures'],
      files: spec.files([alpha]),
    },
    {
      id: `${k} push: a realm folder that holds other configuration and no policy`,
      args: ['push', k],
      files: {
        ...spec.files([alpha]),
        'realms/bravo/realm-config/authentication.json': '{ "other": true }\n',
      },
    },
    { id: `${k} push: the folder of the realms is missing`, args: ['push', k] },
    {
      id: `${k} push: the folder of the realms holds nothing`,
      args: ['push', k],
      dirs: ['realms'],
    },
    {
      id: `${k} push: a file that is not JSON next to a good one`,
      args: ['push', k],
      files: { ...spec.files([alpha]), [spec.fileOf(bravo)]: '{ not json\n' },
      unordered: true,
    },
    {
      id: `${k} push: a file that is not JSON next to a good one and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: { ...spec.files([alpha]), [spec.fileOf(bravo)]: '{ not json\n' },
      unordered: true,
    },
    {
      id: `${k} push: a file that wraps the policy in the format of the other tool`,
      args: ['push', k, alpha],
      files: {
        [spec.fileOf(alpha)]: json({
          idm: { [spec.idOf(alpha)]: spec.disk(alpha) },
          meta: { source: 'zion' },
        }),
      },
    },
    {
      id: `${k} push: a file that wraps the policy and another entity`,
      args: ['push', k, alpha],
      files: {
        [spec.fileOf(alpha)]: json({
          idm: {
            [spec.idOf(alpha)]: spec.disk(alpha),
            sync: { _id: 'sync', mappings: [] },
          },
        }),
      },
    },
    {
      id: `${k} push: a file that holds the id of another entity`,
      args: ['push', k, alpha],
      files: { [spec.fileOf(alpha)]: json({ _id: 'sync', mappings: [] }) },
    },
    {
      id: `${k} push: a file that holds the policy of another realm`,
      args: ['push', k, alpha],
      files: { [spec.fileOf(alpha)]: json(spec.disk(bravo)) },
    },
    {
      id: `${k} push: a file that holds no id`,
      args: ['push', k, alpha],
      files: { [spec.fileOf(alpha)]: json({ type: 'object' }) },
    },
    {
      id: `${k} push: a file that holds a list and not an object`,
      args: ['push', k, alpha],
      files: { [spec.fileOf(alpha)]: '[1, 2]\n' },
    },
    {
      id: `${k} push: the tenant refuses the write of one realm`,
      args: ['push', k],
      files: spec.files([alpha, bravo]),
      fake: { failRequests: [{ method: 'PUT', path: entityPath(alpha) }] },
      unordered: true,
    },
    {
      id: `${k} push: the tenant refuses the write of one realm and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: spec.files([alpha, bravo]),
      fake: { failRequests: [{ method: 'PUT', path: entityPath(alpha) }] },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds a placeholder that -E fills`,
      args: ['push', k, alpha, '-E', 'ZION_A=filled'],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses ${ZION_A}' } },
      }),
    },
    {
      id: `${k} push: a file that holds a placeholder that nothing fills`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses ${ZION_NOT_SET}' } },
      }),
    },
    {
      id: `${k} push: a file that holds an escaped placeholder`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses \\${ZION_A}' } },
      }),
    },
    {
      id: `${k} push: a file that names an ESV that the tenant does not hold`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses &{esv.zion.description}' } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that names an ESV that the tenant holds`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses &{esv.zion.description}' } },
      }),
      fake: { secrets: [], variables: ['esv-zion-description'] },
    },
    {
      id: `${k} push: a file that names an ESV and --allow-unresolved-esv is given`,
      args: ['push', k, alpha, '--allow-unresolved-esv'],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses &{esv.zion.description}' } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that holds a password in the clear`,
      args: ['push', k, alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { password: 'clear-zion-value' } },
      }),
    },
    {
      id: `${k} push: a stray file next to the policy of a realm`,
      args: ['push', k, alpha],
      files: {
        ...spec.files([alpha]),
        'realms/alpha/password-policy/stray.json': '{ "stray": true }\n',
      },
    }
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
// org-privileges: org-privileges/<id>.json, one file for each configuration (the privilege assignments and one for each realm)
// ---------------------------------------------------------------------------------------------------------------------------
{
  const k = 'org-privileges';
  const spec = SPECS[k];
  const [assignments, alpha, bravo] = spec.names;
  const entityPath = (id) => `/openidm/config/${id}`;
  add(
    { id: `${k} pull: every configuration`, args: ['pull', k] },
    {
      id: `${k} pull: every configuration and --allow-failures`,
      args: ['pull', k, '--allow-failures'],
    },
    { id: `${k} pull: one realm`, args: ['pull', k, 'alpha'] },
    {
      id: `${k} pull: a realm that the tenant does not have`,
      args: ['pull', k, 'nosuch'],
    },
    {
      id: `${k} pull: one configuration by id (-i)`,
      args: ['pull', k, '-i', alpha],
    },
    {
      id: `${k} pull: one configuration by name (-n)`,
      args: ['pull', k, '-n', alpha],
    },
    {
      id: `${k} pull: the privilege assignments by id (-i)`,
      args: ['pull', k, '-i', assignments],
    },
    {
      id: `${k} pull: a configuration that does not exist (-i)`,
      args: ['pull', k, '-i', 'zionOrgPrivileges'],
    },
    {
      id: `${k} pull: a name that is only the end of the id of a configuration (-i)`,
      args: ['pull', k, '-i', spec.suffix],
    },
    {
      id: `${k} pull: a name that is only the start of the id of a configuration (-i)`,
      args: ['pull', k, '-i', spec.prefix],
    },
    {
      id: `${k} pull: a configuration of another realm than the one that is given (-i)`,
      args: ['pull', k, 'bravo', '-i', alpha],
    },
    {
      id: `${k} pull: the configuration of the realm that is given (-i)`,
      args: ['pull', k, 'alpha', '-i', alpha],
    },
    {
      id: `${k} pull: the realms cannot be listed`,
      args: ['pull', k],
      fake: {
        failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
      },
    },
    {
      id: `${k} pull: one configuration cannot be read`,
      args: ['pull', k],
      fake: { failRequests: [{ method: 'GET', path: entityPath(alpha) }] },
    },
    {
      id: `${k} pull: one configuration cannot be read and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      fake: { failRequests: [{ method: 'GET', path: entityPath(alpha) }] },
    },
    {
      id: `${k} pull: the privilege assignments cannot be read`,
      args: ['pull', k],
      fake: {
        failRequests: [{ method: 'GET', path: entityPath(assignments) }],
      },
    },
    {
      id: `${k} pull: a realm that holds no configuration (the tenant answers 404)`,
      args: ['pull', k],
      fake: spec.fake([assignments, alpha]),
    },
    {
      id: `${k} pull: a realm that is named and holds no configuration`,
      args: ['pull', k, 'bravo'],
      fake: spec.fake([assignments, alpha]),
    },
    {
      id: `${k} pull: a tenant that holds no privilege assignments`,
      args: ['pull', k],
      fake: spec.fake([alpha, bravo]),
    },
    {
      id: `${k} pull: an answer that holds the id of another configuration`,
      args: ['pull', k, 'alpha'],
      fake: spec.fake(spec.names, {
        idmEntities: {
          [assignments]: spec.tenant(assignments),
          [alpha]: { ...spec.tenant(alpha), _id: 'bravoOrgPrivileges' },
        },
      }),
    },
    {
      id: `${k} pull: a realm whose name holds a slash`,
      args: ['pull', k],
      fake: {
        realms: ['alpha', 'a/b'],
        idmEntities: {
          [assignments]: spec.tenant(assignments),
          [alpha]: spec.tenant(alpha),
          'a/bOrgPrivileges': spec.tenant('a/bOrgPrivileges'),
        },
      },
    },
    {
      id: `${k} pull: two realms whose names differ only in case`,
      args: ['pull', k],
      fake: {
        realms: ['alpha', 'Collide', 'collide'],
        idmEntities: {
          [assignments]: spec.tenant(assignments),
          [alpha]: spec.tenant(alpha),
          CollideOrgPrivileges: spec.tenant('CollideOrgPrivileges'),
          collideOrgPrivileges: spec.tenant('collideOrgPrivileges'),
        },
      },
    },
    {
      id: `${k} pull: a realm with a very long name`,
      args: ['pull', k],
      fake: {
        realms: ['alpha', 'x'.repeat(260)],
        idmEntities: {
          [assignments]: spec.tenant(assignments),
          [alpha]: spec.tenant(alpha),
          [`${'x'.repeat(260)}OrgPrivileges`]: spec.tenant(
            `${'x'.repeat(260)}OrgPrivileges`
          ),
        },
      },
    },
    {
      id: `${k} pull: text with a placeholder and with an escaped one`,
      args: ['pull', k, '-i', alpha],
      fake: spec.fake([assignments, alpha], {
        idmEntities: {
          [alpha]: spec.tenant(alpha, {
            description: 'uses ${ZION_A} and \\${ZION_B}',
          }),
        },
      }),
    },
    {
      id: `${k} pull: a configuration that holds a password in the clear`,
      args: ['pull', k, '-i', alpha],
      fake: spec.fake([assignments, alpha], {
        idmEntities: {
          [alpha]: spec.tenant(alpha, { password: 'clear-zion-value' }),
        },
      }),
    },
    {
      id: `${k} pull: the folder already holds a stray file`,
      args: ['pull', k],
      files: { 'org-privileges/stray.txt': 'stray\n' },
    },
    {
      id: `${k} pull: the file of a configuration is replaced and the file of another is left as it is`,
      args: ['pull', k, '-i', alpha],
      files: {
        [spec.fileOf(alpha)]: '{ "old": true }\n',
        [spec.fileOf(bravo)]: '{ "keep": true }\n',
      },
    },
    {
      id: `${k} pull: the file of a configuration is a folder`,
      args: ['pull', k],
      dirs: [spec.fileOf(bravo)],
    },
    {
      id: `${k} pull: the file of a configuration is a folder and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      dirs: [spec.fileOf(bravo)],
    }
  );
  add(
    {
      id: `${k} push: every configuration`,
      args: ['push', k],
      files: spec.files(spec.names),
      unordered: true,
    },
    {
      id: `${k} push: one configuration by id (-i)`,
      args: ['push', k, '-i', alpha],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: one configuration by name (-n)`,
      args: ['push', k, '-n', alpha],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a configuration that is not in the folder (-i)`,
      args: ['push', k, '-i', 'zionOrgPrivileges'],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is only the end of the id of a configuration (-i)`,
      args: ['push', k, '-i', spec.suffix],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is only the start of the id of a configuration (-i)`,
      args: ['push', k, '-i', spec.prefix],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that holds a slash (-i)`,
      args: ['push', k, '-i', '../other'],
      files: spec.files(spec.names),
    },
    { id: `${k} push: the folder is missing`, args: ['push', k] },
    {
      id: `${k} push: the folder is missing, one configuration named`,
      args: ['push', k, '-i', alpha],
    },
    {
      id: `${k} push: the folder holds nothing`,
      args: ['push', k],
      dirs: ['org-privileges'],
    },
    {
      id: `${k} push: the folder holds the configurations of the realms and no privilege assignments`,
      args: ['push', k],
      files: spec.files([alpha, bravo]),
      unordered: true,
    },
    {
      id: `${k} push: the realms cannot be listed`,
      args: ['push', k],
      files: spec.files(spec.names),
      fake: {
        failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
      },
      unordered: true,
    },
    {
      id: `${k} push: a file for a realm that the tenant does not have`,
      args: ['push', k],
      files: {
        ...spec.files([assignments, alpha]),
        ...spec.files(['zionOrgPrivileges']),
      },
      unordered: true,
      // an IDM PUT creates the entity that is not there: no configuration of a realm that the tenant lacks may be made
      never: ['zionOrgPrivileges'],
    },
    {
      id: `${k} push: a file for a realm that the tenant does not have is named (-i)`,
      args: ['push', k, '-i', 'zionOrgPrivileges'],
      files: {
        ...spec.files([assignments, alpha]),
        ...spec.files(['zionOrgPrivileges']),
      },
    },
    {
      id: `${k} push: a file that is not JSON next to good ones`,
      args: ['push', k],
      files: {
        ...spec.files([assignments, bravo]),
        [spec.fileOf(alpha)]: '{ not json\n',
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that is not JSON next to good ones and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: {
        ...spec.files([assignments, bravo]),
        [spec.fileOf(alpha)]: '{ not json\n',
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that is not JSON, one other configuration named`,
      args: ['push', k, '-i', assignments],
      files: {
        ...spec.files([assignments]),
        [spec.fileOf(alpha)]: '{ not json\n',
      },
    },
    {
      id: `${k} push: the file of the configuration that is named is not JSON`,
      args: ['push', k, '-i', alpha],
      files: {
        ...spec.files([assignments]),
        [spec.fileOf(alpha)]: '{ not json\n',
      },
    },
    {
      id: `${k} push: a file that holds the id of another configuration than the one of its name`,
      args: ['push', k],
      files: {
        ...spec.files([assignments, bravo]),
        [spec.fileOf(alpha)]: json(spec.disk(bravo)),
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds the id of another entity`,
      args: ['push', k],
      files: {
        ...spec.files([assignments, bravo]),
        [spec.fileOf(alpha)]: json({ _id: 'sync', mappings: [] }),
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds no id`,
      args: ['push', k],
      files: {
        ...spec.files([assignments, bravo]),
        [spec.fileOf(alpha)]: json({ privilegeAssignments: [] }),
      },
      unordered: true,
    },
    {
      id: `${k} push: two files that hold one id`,
      args: ['push', k],
      files: {
        ...spec.files([assignments, alpha]),
        'org-privileges/alpha-old.json': json(spec.disk(alpha, { _rev: '1' })),
      },
      unordered: true,
    },
    {
      id: `${k} push: two files that hold one id and the id is named`,
      args: ['push', k, '-i', alpha],
      files: {
        ...spec.files([assignments, alpha]),
        'org-privileges/alpha-old.json': json(spec.disk(alpha, { _rev: '1' })),
      },
    },
    {
      id: `${k} push: the name given is the name of a file and not the id that the file holds`,
      args: ['push', k, '-i', bravo],
      files: { [spec.fileOf(bravo)]: json(spec.disk(alpha)) },
    },
    {
      id: `${k} push: the tenant refuses the write of one configuration`,
      args: ['push', k],
      files: spec.files(spec.names),
      fake: { failRequests: [{ method: 'PUT', path: entityPath(alpha) }] },
      unordered: true,
    },
    {
      id: `${k} push: the tenant refuses the write of one configuration and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: spec.files(spec.names),
      fake: { failRequests: [{ method: 'PUT', path: entityPath(alpha) }] },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds a placeholder that -E fills`,
      args: ['push', k, '-i', alpha, '-E', 'ZION_A=filled'],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses ${ZION_A}' } },
      }),
    },
    {
      id: `${k} push: a file that holds a placeholder that nothing fills`,
      args: ['push', k, '-i', alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses ${ZION_NOT_SET}' } },
      }),
    },
    {
      id: `${k} push: a file that holds an escaped placeholder`,
      args: ['push', k, '-i', alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses \\${ZION_A}' } },
      }),
    },
    {
      id: `${k} push: a file that names an ESV that the tenant does not hold`,
      args: ['push', k, '-i', alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses &{esv.zion.description}' } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that names an ESV that the tenant holds`,
      args: ['push', k, '-i', alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses &{esv.zion.description}' } },
      }),
      fake: { secrets: [], variables: ['esv-zion-description'] },
    },
    {
      id: `${k} push: a file that names an ESV and --allow-unresolved-esv is given`,
      args: ['push', k, '-i', alpha, '--allow-unresolved-esv'],
      files: spec.files([alpha], {
        extra: { [alpha]: { description: 'uses &{esv.zion.description}' } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that holds a password in the clear`,
      args: ['push', k, '-i', alpha],
      files: spec.files([alpha], {
        extra: { [alpha]: { password: 'clear-zion-value' } },
      }),
    },
    {
      id: `${k} push: a stray file that is not JSON next to the files`,
      args: ['push', k],
      files: {
        ...spec.files([assignments]),
        'org-privileges/notes.txt': 'notes\n',
      },
    }
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
// secretstore-mappings: realms/<realm>/secret-mappings/<id>.json, one file for each mapping of the ESV secret store of a realm
// ---------------------------------------------------------------------------------------------------------------------------
{
  const k = 'secretstore-mappings';
  const spec = SPECS[k];
  const [zion, matrix, oracle] = spec.names;
  const putPath = (realm, id) => `${mappingsPath(realm)}/${id}`;
  add(
    { id: `${k} pull: every realm`, args: ['pull', k] },
    {
      id: `${k} pull: every realm and --allow-failures`,
      args: ['pull', k, '--allow-failures'],
    },
    { id: `${k} pull: one realm`, args: ['pull', k, 'alpha'] },
    {
      id: `${k} pull: a realm that the tenant does not have`,
      args: ['pull', k, 'nosuch'],
    },
    { id: `${k} pull: the root realm is named`, args: ['pull', k, '/'] },
    {
      id: `${k} pull: one mapping by id (-i)`,
      args: ['pull', k, '-i', matrix],
    },
    {
      id: `${k} pull: one mapping by name (-n)`,
      args: ['pull', k, '-n', matrix],
    },
    {
      id: `${k} pull: one mapping of one realm (-i)`,
      args: ['pull', k, 'alpha', '-i', matrix],
    },
    {
      id: `${k} pull: a mapping that does not exist (-i)`,
      args: ['pull', k, '-i', 'esv-nosuch'],
    },
    {
      id: `${k} pull: a name that is only the end of the id of a mapping (-i)`,
      args: ['pull', k, '-i', spec.suffix],
    },
    {
      id: `${k} pull: a name that is only the start of the id of a mapping (-i)`,
      args: ['pull', k, '-i', spec.prefix],
    },
    {
      id: `${k} pull: the realms cannot be listed`,
      args: ['pull', k],
      fake: {
        failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
      },
    },
    {
      id: `${k} pull: the mappings of one realm cannot be read`,
      args: ['pull', k],
      fake: { failRequests: [{ method: 'GET', path: mappingsPath('alpha') }] },
    },
    {
      id: `${k} pull: the mappings of one realm cannot be read and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      fake: { failRequests: [{ method: 'GET', path: mappingsPath('alpha') }] },
    },
    {
      id: `${k} pull: the mappings of one realm cannot be read, one mapping named`,
      args: ['pull', k, '-i', matrix],
      fake: { failRequests: [{ method: 'GET', path: mappingsPath('alpha') }] },
    },
    {
      id: `${k} pull: a tenant that holds no mapping`,
      args: ['pull', k],
      fake: spec.fake([]),
    },
    {
      id: `${k} pull: a mapping whose id holds a slash`,
      args: ['pull', k, 'alpha'],
      fake: spec.fake([zion], {
        secretStores: {
          stores: [SECRET_STORE],
          mappings: {
            ESV: [spec.tenant(zion), { secretId: 'esv-a/b', aliases: ['x'] }],
          },
        },
      }),
    },
    {
      id: `${k} pull: one mapping is named and another mapping has an id that holds a slash`,
      args: ['pull', k, 'alpha', '-i', zion],
      fake: spec.fake([zion], {
        secretStores: {
          stores: [SECRET_STORE],
          mappings: {
            ESV: [spec.tenant(zion), { secretId: 'esv-a/b', aliases: ['x'] }],
          },
        },
      }),
    },
    {
      id: `${k} pull: a mapping named ..`,
      args: ['pull', k, 'alpha'],
      fake: spec.fake([zion], {
        secretStores: {
          stores: [SECRET_STORE],
          mappings: {
            ESV: [spec.tenant(zion), { secretId: '..', aliases: ['x'] }],
          },
        },
      }),
    },
    {
      id: `${k} pull: two mappings whose ids differ only in case`,
      args: ['pull', k, 'alpha'],
      fake: spec.fake([zion], {
        secretStores: {
          stores: [SECRET_STORE],
          mappings: {
            ESV: [
              spec.tenant(zion),
              { secretId: 'Collide', aliases: ['x'] },
              { secretId: 'collide', aliases: ['y'] },
            ],
          },
        },
      }),
    },
    {
      id: `${k} pull: a mapping with a very long id`,
      args: ['pull', k, 'alpha'],
      fake: spec.fake([zion], {
        secretStores: {
          stores: [SECRET_STORE],
          mappings: {
            ESV: [
              spec.tenant(zion),
              { secretId: 'x'.repeat(260), aliases: ['x'] },
            ],
          },
        },
      }),
    },
    {
      id: `${k} pull: a mapping with a placeholder and an escaped one`,
      args: ['pull', k, 'alpha'],
      fake: spec.fake([zion], {
        secretStores: {
          stores: [SECRET_STORE],
          mappings: {
            ESV: [
              spec.tenant(zion, {
                aliases: ['uses ${ZION_A} and \\${ZION_B}'],
              }),
            ],
          },
        },
      }),
    },
    {
      id: `${k} pull: a mapping that holds a password in the clear`,
      args: ['pull', k, 'alpha'],
      fake: spec.fake([zion], {
        secretStores: {
          stores: [SECRET_STORE],
          mappings: {
            ESV: [spec.tenant(zion, { password: 'clear-zion-value' })],
          },
        },
      }),
    },
    {
      id: `${k} pull: the folder of the realm already holds a stray file`,
      args: ['pull', k, 'alpha'],
      files: { 'realms/alpha/secret-mappings/stray.txt': 'stray\n' },
    },
    {
      id: `${k} pull: the file of a mapping is replaced and the file of another is left as it is`,
      args: ['pull', k, 'alpha', '-i', zion],
      files: {
        [spec.fileOf(zion)]: '{ "old": true }\n',
        [spec.fileOf(matrix)]: '{ "keep": true }\n',
      },
    },
    {
      id: `${k} pull: the file of a mapping is a folder`,
      args: ['pull', k, 'alpha'],
      dirs: [spec.fileOf(matrix)],
    },
    {
      id: `${k} pull: the file of a mapping is a folder and failures are allowed`,
      args: ['pull', k, 'alpha', '--allow-failures'],
      dirs: [spec.fileOf(matrix)],
    }
  );
  add(
    {
      id: `${k} push: every realm`,
      args: ['push', k],
      files: spec.files(spec.names, { realms: ['alpha', 'bravo'] }),
      unordered: true,
    },
    {
      id: `${k} push: one realm`,
      args: ['push', k, 'alpha'],
      files: spec.files(spec.names, { realms: ['alpha', 'bravo'] }),
      unordered: true,
    },
    {
      id: `${k} push: one mapping of one realm (-i)`,
      args: ['push', k, 'alpha', '-i', matrix],
      files: spec.files(spec.names, { realms: ['alpha', 'bravo'] }),
    },
    {
      id: `${k} push: one mapping by name (-n) of one realm`,
      args: ['push', k, 'alpha', '-n', matrix],
      files: spec.files(spec.names, { realms: ['alpha', 'bravo'] }),
    },
    {
      id: `${k} push: one mapping and no realm (-i)`,
      args: ['push', k, '-i', matrix],
      files: spec.files(spec.names, { realms: ['alpha', 'bravo'] }),
    },
    {
      id: `${k} push: a mapping that is not in the folder (-i)`,
      args: ['push', k, 'alpha', '-i', 'esv-nosuch'],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is only the end of the id of a mapping (-i)`,
      args: ['push', k, 'alpha', '-i', spec.suffix],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is only the start of the id of a mapping (-i)`,
      args: ['push', k, 'alpha', '-i', spec.prefix],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: one realm whose folder is missing`,
      args: ['push', k, 'bravo'],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a realm folder without the folder of the mappings`,
      args: ['push', k],
      files: {
        ...spec.files(spec.names),
        'realms/bravo/realm-config/authentication.json': '{ "other": true }\n',
      },
      unordered: true,
    },
    { id: `${k} push: nothing in the tree`, args: ['push', k] },
    {
      id: `${k} push: the folder of the mappings holds nothing`,
      args: ['push', k, 'alpha'],
      dirs: ['realms/alpha/secret-mappings'],
    },
    {
      id: `${k} push: the realms cannot be listed`,
      args: ['push', k],
      files: spec.files(spec.names),
      fake: {
        failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
      },
      unordered: true,
    },
    {
      id: `${k} push: a file for a realm that the tenant does not have`,
      args: ['push', k],
      files: {
        ...spec.files([zion]),
        ...spec.files([zion], { realms: ['zionrealm'] }),
      },
      unordered: true,
      never: ['zionrealm'],
    },
    {
      id: `${k} push: a file for the root realm of a Cloud tenant`,
      args: ['push', k],
      files: {
        ...spec.files([zion]),
        ...spec.files([zion], { realms: ['root'] }),
      },
      // the tenant lists its root realm, as an AM does: it has no mappings on Cloud, and nothing is sent for it
      fake: { realms: ['/', ...REALMS] },
      unordered: true,
      never: ['/json/realms/root/realm-config/secrets'],
    },
    {
      id: `${k} push: a file that is not JSON next to good ones`,
      args: ['push', k, 'alpha'],
      files: {
        ...spec.files([zion, oracle]),
        [spec.fileOf(matrix)]: '{ not json\n',
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that is not JSON next to good ones and failures are allowed`,
      args: ['push', k, 'alpha', '--allow-failures'],
      files: {
        ...spec.files([zion, oracle]),
        [spec.fileOf(matrix)]: '{ not json\n',
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that is not JSON, one other mapping named`,
      args: ['push', k, 'alpha', '-i', zion],
      files: { ...spec.files([zion]), [spec.fileOf(matrix)]: '{ not json\n' },
    },
    {
      id: `${k} push: the file of the mapping that is named is not JSON`,
      args: ['push', k, 'alpha', '-i', matrix],
      files: { ...spec.files([zion]), [spec.fileOf(matrix)]: '{ not json\n' },
    },
    {
      id: `${k} push: a file whose secret id is not its id`,
      args: ['push', k, 'alpha'],
      files: spec.files([zion], {
        extra: { [zion]: { secretId: 'esv-other' } },
      }),
    },
    {
      id: `${k} push: a file that holds no id`,
      args: ['push', k, 'alpha'],
      files: spec.files([zion], { extra: { [zion]: { _id: undefined } } }),
    },
    {
      id: `${k} push: a file whose id is not one name`,
      args: ['push', k, 'alpha'],
      files: spec.files([zion], {
        extra: { [zion]: { _id: 'esv-a/b', secretId: 'esv-a/b' } },
      }),
    },
    {
      id: `${k} push: two files that hold one id`,
      args: ['push', k, 'alpha'],
      files: {
        ...spec.files([zion, matrix]),
        'realms/alpha/secret-mappings/esv-zion-old.json': json(
          spec.disk(zion, { _rev: '0' })
        ),
      },
      unordered: true,
    },
    {
      id: `${k} push: two files that hold one id and the id is named`,
      args: ['push', k, 'alpha', '-i', zion],
      files: {
        ...spec.files([zion, matrix]),
        'realms/alpha/secret-mappings/esv-zion-old.json': json(
          spec.disk(zion, { _rev: '0' })
        ),
      },
    },
    {
      id: `${k} push: the name given is the name of a file and not the id that the file holds`,
      args: ['push', k, 'alpha', '-i', matrix],
      files: { [spec.fileOf(matrix)]: json(spec.disk(zion)) },
    },
    {
      id: `${k} push: the tenant refuses the write of one mapping`,
      args: ['push', k, 'alpha'],
      files: spec.files(spec.names),
      fake: {
        failRequests: [{ method: 'PUT', path: putPath('alpha', matrix) }],
      },
      unordered: true,
    },
    {
      id: `${k} push: the tenant refuses the write of one mapping and failures are allowed`,
      args: ['push', k, 'alpha', '--allow-failures'],
      files: spec.files(spec.names),
      fake: {
        failRequests: [{ method: 'PUT', path: putPath('alpha', matrix) }],
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds a placeholder that -E fills`,
      args: ['push', k, 'alpha', '-E', 'ZION_A=filled'],
      files: spec.files([zion], {
        extra: { [zion]: { aliases: ['uses ${ZION_A}'] } },
      }),
    },
    {
      id: `${k} push: a file that holds a placeholder that nothing fills`,
      args: ['push', k, 'alpha'],
      files: spec.files([zion], {
        extra: { [zion]: { aliases: ['uses ${ZION_NOT_SET}'] } },
      }),
    },
    {
      id: `${k} push: a file that holds an escaped placeholder`,
      args: ['push', k, 'alpha'],
      files: spec.files([zion], {
        extra: { [zion]: { aliases: ['uses \\${ZION_A}'] } },
      }),
    },
    {
      id: `${k} push: a file that names an ESV that the tenant does not hold`,
      args: ['push', k, 'alpha'],
      files: spec.files([zion], {
        extra: { [zion]: { aliases: ['uses &{esv.zion.alias}'] } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that names an ESV that the tenant holds`,
      args: ['push', k, 'alpha'],
      files: spec.files([zion], {
        extra: { [zion]: { aliases: ['uses &{esv.zion.alias}'] } },
      }),
      fake: { secrets: [], variables: ['esv-zion-alias'] },
    },
    {
      id: `${k} push: a file that names an ESV and --allow-unresolved-esv is given`,
      args: ['push', k, 'alpha', '--allow-unresolved-esv'],
      files: spec.files([zion], {
        extra: { [zion]: { aliases: ['uses &{esv.zion.alias}'] } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that holds a password in the clear`,
      args: ['push', k, 'alpha'],
      files: spec.files([zion], {
        extra: { [zion]: { password: 'clear-zion-value' } },
      }),
    },
    {
      id: `${k} push: a stray file that is not JSON next to the files`,
      args: ['push', k, 'alpha'],
      files: {
        ...spec.files([zion]),
        'realms/alpha/secret-mappings/notes.txt': 'notes\n',
      },
    }
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
// email-templates: email-templates/<name>/<name>.json and the files that it refers to, one folder for each template
// ---------------------------------------------------------------------------------------------------------------------------
{
  const k = 'email-templates';
  const spec = SPECS[k];
  const [welcome, reset, verify] = spec.names;
  const entityPath = (name) => `/openidm/config/emailTemplate/${name}`;
  add(
    { id: `${k} pull: every template`, args: ['pull', k] },
    {
      id: `${k} pull: every template and --allow-failures`,
      args: ['pull', k, '--allow-failures'],
    },
    {
      id: `${k} pull: a tenant that holds none`,
      args: ['pull', k],
      fake: spec.fake([]),
    },
    {
      id: `${k} pull: one template by id (-i)`,
      args: ['pull', k, '-i', reset],
    },
    {
      id: `${k} pull: one template by name (-n)`,
      args: ['pull', k, '-n', reset],
    },
    {
      id: `${k} pull: a template that does not exist (-i)`,
      args: ['pull', k, '-i', 'nosuch'],
    },
    {
      id: `${k} pull: a template that does not exist (-i) and failures are allowed`,
      args: ['pull', k, '-i', 'nosuch', '--allow-failures'],
    },
    {
      id: `${k} pull: a name that is only the end of the name of a template (-i)`,
      args: ['pull', k, '-i', 'set'],
    },
    {
      id: `${k} pull: a name that is only the start of the name of a template (-i)`,
      args: ['pull', k, '-i', 'wel'],
    },
    {
      id: `${k} pull: a name that holds a slash (-i)`,
      args: ['pull', k, '-i', '../other'],
    },
    { id: `${k} pull: a name that is .. (-i)`, args: ['pull', k, '-i', '..'] },
    {
      id: `${k} pull: the tenant cannot be read`,
      args: ['pull', k],
      fake: { failRequests: [{ method: 'GET', path: '/openidm/config?' }] },
    },
    {
      id: `${k} pull: the one template that is named cannot be read`,
      args: ['pull', k, '-i', reset],
      fake: { failRequests: [{ method: 'GET', path: entityPath(reset) }] },
    },
    {
      id: `${k} pull: the tenant holds an entity whose id only starts like the id of a template`,
      args: ['pull', k],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome),
          emailTemplateSettings: {
            _id: 'emailTemplateSettings',
            enabled: true,
          },
        },
      }),
    },
    {
      id: `${k} pull: a template whose name holds a slash`,
      args: ['pull', k],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome),
          'emailTemplate/a/b': spec.tenant('a/b', { _id: 'emailTemplate/a/b' }),
        },
      }),
    },
    {
      id: `${k} pull: a template named ..`,
      args: ['pull', k],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome),
          'emailTemplate/..': spec.tenant('..', { _id: 'emailTemplate/..' }),
        },
      }),
    },
    {
      id: `${k} pull: a template whose name holds a placeholder`,
      args: ['pull', k],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome),
          'emailTemplate/${ZION_ID}': spec.tenant('x', {
            _id: 'emailTemplate/${ZION_ID}',
          }),
        },
      }),
    },
    {
      id: `${k} pull: two templates whose names differ only in case`,
      args: ['pull', k],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome),
          'emailTemplate/Collide': spec.tenant('Collide'),
          'emailTemplate/collide': spec.tenant('collide'),
        },
      }),
    },
    {
      id: `${k} pull: a template with a very long name`,
      args: ['pull', k],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome),
          [`emailTemplate/${'x'.repeat(260)}`]: spec.tenant('long', {
            _id: `emailTemplate/${'x'.repeat(260)}`,
          }),
        },
      }),
    },
    {
      id: `${k} pull: a template with a page in a language whose name holds a slash`,
      args: ['pull', k, '-i', welcome],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome, {
            html: { 'en/x': '<p>x</p>' },
          }),
        },
      }),
    },
    {
      id: `${k} pull: a template that has only a page`,
      args: ['pull', k, '-i', welcome],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: {
            _id: spec.idOf(welcome),
            enabled: true,
            html: { en: '<p>Only a page</p>' },
          },
        },
      }),
    },
    {
      id: `${k} pull: text with a placeholder and with an escaped one`,
      args: ['pull', k, '-i', welcome],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome, {
            displayName: 'uses ${ZION_A} and \\${ZION_B}',
            html: { en: '<p>${user} \\${keep}</p>' },
          }),
        },
      }),
    },
    {
      id: `${k} pull: a page that holds no line break at its end`,
      args: ['pull', k, '-i', welcome],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome, {
            html: { en: '<p>no end</p>' },
            message: { en: 'one\ntwo\n' },
          }),
        },
      }),
    },
    {
      id: `${k} pull: a template that holds a password in the clear`,
      args: ['pull', k, '-i', welcome],
      fake: spec.fake([welcome], {
        idmEntities: {
          [spec.idOf(welcome)]: spec.tenant(welcome, {
            password: 'clear-zion-value',
          }),
        },
      }),
    },
    {
      id: `${k} pull: the folder of the type already holds a stray file`,
      args: ['pull', k],
      files: { 'email-templates/stray.txt': 'stray\n' },
    },
    {
      id: `${k} pull: the files of a template are replaced and the files of another are left as they are`,
      args: ['pull', k, '-i', welcome],
      files: {
        [spec.fileOf(welcome)]: '{ "old": true }\n',
        [`email-templates/${welcome}/${welcome}.en.html`]: 'old page\n',
        [spec.fileOf(reset)]: '{ "keep": true }\n',
      },
    },
    {
      id: `${k} pull: the folder of a template is a file`,
      args: ['pull', k],
      files: { [`email-templates/${reset}`]: 'a file\n' },
    },
    {
      id: `${k} pull: the folder of a template is a file and failures are allowed`,
      args: ['pull', k, '--allow-failures'],
      files: { [`email-templates/${reset}`]: 'a file\n' },
    },
    {
      id: `${k} pull: the file of a template is a folder`,
      args: ['pull', k],
      dirs: [spec.fileOf(reset)],
    }
  );
  add(
    {
      id: `${k} push: every template`,
      args: ['push', k],
      files: spec.files(spec.names),
      unordered: true,
    },
    {
      id: `${k} push: one template by id (-i)`,
      args: ['push', k, '-i', reset],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: one template by name (-n)`,
      args: ['push', k, '-n', reset],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a template that is not in the folder (-i)`,
      args: ['push', k, '-i', 'nosuch'],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is only the end of the name of a template (-i)`,
      args: ['push', k, '-i', 'set'],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is only the start of the name of a template (-i)`,
      args: ['push', k, '-i', 'wel'],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that holds a slash (-i)`,
      args: ['push', k, '-i', '../other'],
      files: spec.files(spec.names),
    },
    {
      id: `${k} push: a name that is .. (-i)`,
      args: ['push', k, '-i', '..'],
      files: spec.files(spec.names),
    },
    { id: `${k} push: the folder is missing`, args: ['push', k] },
    {
      id: `${k} push: the folder is missing, one template named`,
      args: ['push', k, '-i', welcome],
    },
    {
      id: `${k} push: the folder holds nothing`,
      args: ['push', k],
      dirs: ['email-templates'],
    },
    {
      id: `${k} push: a folder of a template without its JSON`,
      args: ['push', k],
      files: spec.files([welcome]),
      dirs: ['email-templates/empty'],
      unordered: true,
    },
    {
      id: `${k} push: a template whose JSON is not JSON, next to good ones`,
      args: ['push', k],
      files: {
        ...spec.files([welcome, verify]),
        [spec.fileOf(reset)]: '{ not json\n',
      },
      unordered: true,
    },
    {
      id: `${k} push: a template whose JSON is not JSON, next to good ones, and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: {
        ...spec.files([welcome, verify]),
        [spec.fileOf(reset)]: '{ not json\n',
      },
      unordered: true,
    },
    {
      id: `${k} push: a template whose JSON is not JSON, one other template named`,
      args: ['push', k, '-i', welcome],
      files: { ...spec.files([welcome]), [spec.fileOf(reset)]: '{ not json\n' },
    },
    {
      id: `${k} push: the template that is named has a JSON that is not JSON`,
      args: ['push', k, '-i', reset],
      files: { ...spec.files([welcome]), [spec.fileOf(reset)]: '{ not json\n' },
    },
    {
      id: `${k} push: a page that a template refers to is not there`,
      args: ['push', k],
      files: (() => {
        const files = spec.files([welcome, verify]);
        delete files[`email-templates/${welcome}/${welcome}.fr.html`];
        return files;
      })(),
      unordered: true,
    },
    {
      id: `${k} push: a reference that leaves the folder of the template`,
      args: ['push', k, '-i', welcome],
      files: {
        ...spec.files([welcome], {
          extra: { [welcome]: { html: { en: { file: '../outside.html' } } } },
        }),
        'email-templates/outside.html': '<p>outside</p>\n',
      },
    },
    {
      id: `${k} push: a reference with a backslash that goes up`,
      args: ['push', k, '-i', welcome],
      files: {
        ...spec.files([welcome], {
          extra: { [welcome]: { styles: { file: '..\\outside.css' } } },
        }),
      },
    },
    {
      id: `${k} push: a reference to a file in a folder below the template`,
      args: ['push', k, '-i', welcome],
      files: {
        ...spec.files([welcome], {
          extra: { [welcome]: { styles: { file: 'css/main.css' } } },
        }),
        [`email-templates/${welcome}/css/main.css`]: 'p { color: blue; }\n',
      },
    },
    {
      id: `${k} push: a page that is given as a text and not as a reference`,
      args: ['push', k, '-i', welcome],
      files: spec.files([welcome], {
        extra: { [welcome]: { html: { en: '<p>text</p>' } } },
      }),
    },
    {
      id: `${k} push: a file that holds the id of another template than the one of its folder`,
      args: ['push', k],
      files: {
        ...spec.files([welcome, verify]),
        [spec.fileOf(reset)]: json(spec.disk(verify)),
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds the id of another entity`,
      args: ['push', k],
      files: {
        ...spec.files([welcome]),
        [spec.fileOf(reset)]: json(spec.disk(reset, { _id: 'managed' })),
        [`email-templates/${reset}/${reset}.en.html`]: '<p>x</p>\n',
        [`email-templates/${reset}/${reset}.fr.html`]: '<p>x</p>\n',
        [`email-templates/${reset}/${reset}.en.md`]: 'x\n',
        [`email-templates/${reset}/${reset}.css`]: 'p {}\n',
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds no id`,
      args: ['push', k],
      files: {
        ...spec.files([welcome]),
        ...spec.files([reset], { extra: { [reset]: { _id: undefined } } }),
      },
      unordered: true,
    },
    {
      id: `${k} push: two folders that hold one id`,
      args: ['push', k],
      files: {
        ...spec.files([welcome, reset]),
        [`email-templates/${welcome}-old/${welcome}-old.json`]: json(
          spec.disk(welcome, {
            _rev: '0',
            html: { en: { file: 'old.html' } },
            message: undefined,
            styles: undefined,
          })
        ),
        [`email-templates/${welcome}-old/old.html`]: '<p>old</p>\n',
      },
      unordered: true,
    },
    {
      id: `${k} push: two folders that hold one id and the id is named`,
      args: ['push', k, '-i', welcome],
      files: {
        ...spec.files([welcome, reset]),
        [`email-templates/${welcome}-old/${welcome}-old.json`]: json(
          spec.disk(welcome, {
            _rev: '0',
            html: { en: { file: 'old.html' } },
            message: undefined,
            styles: undefined,
          })
        ),
        [`email-templates/${welcome}-old/old.html`]: '<p>old</p>\n',
      },
    },
    {
      id: `${k} push: the name given is the name of a folder and not the id that the file holds`,
      args: ['push', k, '-i', reset],
      files: {
        ...spec.files([welcome]),
        [`email-templates/${reset}/${reset}.json`]: json(
          spec.disk(welcome, {
            html: { en: { file: 'w.html' } },
            message: undefined,
            styles: undefined,
          })
        ),
        [`email-templates/${reset}/w.html`]: '<p>w</p>\n',
      },
    },
    {
      id: `${k} push: the tenant refuses the write of one template`,
      args: ['push', k],
      files: spec.files(spec.names),
      fake: { failRequests: [{ method: 'PUT', path: entityPath(reset) }] },
      unordered: true,
    },
    {
      id: `${k} push: the tenant refuses the write of one template and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      files: spec.files(spec.names),
      fake: { failRequests: [{ method: 'PUT', path: entityPath(reset) }] },
      unordered: true,
    },
    {
      id: `${k} push: the tenant protects a template and refuses its update`,
      args: ['push', k],
      files: spec.files([welcome, reset]),
      fake: {
        answerRequests: [
          {
            method: 'PUT',
            path: entityPath(reset),
            status: 403,
            body: NOT_AVAILABLE,
          },
        ],
      },
      unordered: true,
    },
    {
      id: `${k} push: a file that holds a placeholder that -E fills`,
      args: ['push', k, '-i', welcome, '-E', 'ZION_A=filled'],
      files: spec.files([welcome], {
        extra: { [welcome]: { displayName: 'uses ${ZION_A}' } },
      }),
    },
    {
      id: `${k} push: a file that holds a placeholder that nothing fills`,
      args: ['push', k, '-i', welcome],
      files: spec.files([welcome], {
        extra: { [welcome]: { displayName: 'uses ${ZION_NOT_SET}' } },
      }),
    },
    {
      id: `${k} push: a page that holds a placeholder`,
      args: ['push', k, '-i', welcome, '-E', 'user=filled'],
      files: spec.files([welcome], {
        texts: { [welcome]: { html: '<p>Hi ${user}</p>\n' } },
      }),
    },
    {
      id: `${k} push: a file that holds an escaped placeholder`,
      args: ['push', k, '-i', welcome],
      files: spec.files([welcome], {
        extra: { [welcome]: { displayName: 'uses \\${ZION_A}' } },
      }),
    },
    {
      id: `${k} push: a file that names an ESV that the tenant does not hold`,
      args: ['push', k, '-i', welcome],
      files: spec.files([welcome], {
        extra: { [welcome]: { displayName: 'uses &{esv.zion.name}' } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that names an ESV that the tenant holds`,
      args: ['push', k, '-i', welcome],
      files: spec.files([welcome], {
        extra: { [welcome]: { displayName: 'uses &{esv.zion.name}' } },
      }),
      fake: { secrets: [], variables: ['esv-zion-name'] },
    },
    {
      id: `${k} push: a page that names an ESV that the tenant does not hold`,
      args: ['push', k, '-i', welcome],
      files: spec.files([welcome], {
        texts: { [welcome]: { html: '<p>&{esv.zion.name}</p>\n' } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that names an ESV and --allow-unresolved-esv is given`,
      args: ['push', k, '-i', welcome, '--allow-unresolved-esv'],
      files: spec.files([welcome], {
        extra: { [welcome]: { displayName: 'uses &{esv.zion.name}' } },
      }),
      fake: { secrets: [], variables: [] },
    },
    {
      id: `${k} push: a file that holds a password in the clear`,
      args: ['push', k, '-i', welcome],
      files: spec.files([welcome], {
        extra: { [welcome]: { password: 'clear-zion-value' } },
      }),
    },
    {
      id: `${k} push: a stray file in the folder of the type`,
      args: ['push', k],
      files: {
        ...spec.files([welcome]),
        'email-templates/notes.txt': 'notes\n',
      },
    },
    {
      id: `${k} push: a stray file in the folder of a template`,
      args: ['push', k, '-i', welcome],
      files: {
        ...spec.files([welcome]),
        [`email-templates/${welcome}/notes.txt`]: 'notes\n',
      },
    }
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
// hostile spellings: a name that the tenant gives (a realm, an id) and a name that the command line gives (-i) that are not
// one name of a file: whatever happens, nothing is written outside the working directory and nothing outside the type
// ---------------------------------------------------------------------------------------------------------------------------
{
  /** What a name can be that is not one name of a file (a NUL cannot be the value of an environment variable of the fake). */
  const HOSTILE_NAMES = [
    '..',
    '.',
    '../x',
    'a\\b',
    'C:\\x',
    'a\nb',
    '%2e%2e',
    'CON',
    'nul.txt',
    'a.',
    'a ',
    '/etc/x',
    '\u00e9\u00e9',
  ];
  const shown = (name) => JSON.stringify(name);
  const alpha = 'alpha';
  const authn = SPECS.authn;
  const policy = SPECS['password-policy'];
  const privileges = SPECS['org-privileges'];
  const mappings = SPECS['secretstore-mappings'];
  const templates = SPECS['email-templates'];
  for (const name of HOSTILE_NAMES) {
    add(
      {
        id: `authn pull: the realm ${shown(name)}`,
        args: ['pull', 'authn'],
        fake: {
          realms: [alpha, name],
          authnSettings: {
            [alpha]: authn.tenant(alpha),
            [name]: authn.tenant(name),
          },
        },
      },
      {
        id: `password-policy pull: the realm ${shown(name)}`,
        args: ['pull', 'password-policy'],
        fake: {
          realms: [alpha, name],
          idmEntities: {
            [policy.idOf(alpha)]: policy.tenant(alpha),
            [policy.idOf(name)]: policy.tenant(name),
          },
        },
      },
      {
        id: `org-privileges pull: the realm ${shown(name)}`,
        args: ['pull', 'org-privileges'],
        fake: {
          realms: [alpha, name],
          idmEntities: {
            privilegeAssignments: privileges.tenant('privilegeAssignments'),
            alphaOrgPrivileges: privileges.tenant('alphaOrgPrivileges'),
            [`${name}OrgPrivileges`]: privileges.tenant(`${name}OrgPrivileges`),
          },
        },
      },
      {
        id: `secretstore-mappings pull: the realm ${shown(name)}`,
        args: ['pull', 'secretstore-mappings'],
        fake: mappings.fake(['esv-zion'], { realms: [alpha, name] }),
      },
      {
        id: `secretstore-mappings pull: the mapping ${shown(name)}`,
        args: ['pull', 'secretstore-mappings', alpha],
        fake: {
          secretStores: {
            stores: [SECRET_STORE],
            mappings: {
              ESV: [
                mappings.tenant('esv-zion'),
                { secretId: name, aliases: ['x'] },
              ],
            },
          },
        },
      },
      {
        id: `email-templates pull: the template ${shown(name)}`,
        args: ['pull', 'email-templates'],
        fake: {
          idmEntities: {
            [templates.idOf('welcome')]: templates.tenant('welcome'),
            [templates.idOf(name)]: templates.tenant(name, {
              _id: templates.idOf(name),
            }),
          },
        },
      },
      {
        id: `org-privileges push: the name ${shown(name)} (-i)`,
        args: ['push', 'org-privileges', '-i', name],
        files: privileges.files(privileges.names),
      },
      {
        id: `secretstore-mappings push: the name ${shown(name)} (-i)`,
        args: ['push', 'secretstore-mappings', alpha, '-i', name],
        files: mappings.files(mappings.names),
      },
      {
        id: `secretstore-mappings push: the realm ${shown(name)}`,
        args: ['push', 'secretstore-mappings', name],
        files: mappings.files(mappings.names),
      },
      {
        id: `authn push: the realm ${shown(name)}`,
        args: ['push', 'authn', name],
        files: authn.files([alpha]),
      },
      {
        id: `password-policy push: the realm ${shown(name)}`,
        args: ['push', 'password-policy', name],
        files: policy.files([alpha]),
      },
      {
        id: `email-templates push: the name ${shown(name)} (-i)`,
        args: ['push', 'email-templates', '-i', name],
        files: templates.files(templates.names),
      }
    );
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// rows that the first review of the pull request asked for: a push of the whole folder never writes where the tenant has no realm,
// what `--allow-failures` does not forgive, the root realm, a ForgeOps tenant, the order of the writes, and what the file system
// does to a link, a folder and a read-only file
// ---------------------------------------------------------------------------------------------------------------------------
{
  const authn = SPECS.authn;
  const policy = SPECS['password-policy'];
  const privileges = SPECS['org-privileges'];
  const mappings = SPECS['secretstore-mappings'];
  const templates = SPECS['email-templates'];
  const [assignments, alphaPrivileges, bravoPrivileges] = privileges.names;
  const [zion, matrix, oracle] = mappings.names;
  const OUTSIDE = 'outside.json';

  // the same five rows for every type: the file of one object is a link out of the tree, is read-only, is a folder
  const templateTexts = Object.fromEntries(
    Object.entries(templates.files(['welcome'])).filter(
      ([file]) => file !== templates.fileOf('welcome')
    )
  );
  const FILE_SYSTEM = [
    {
      k: 'authn',
      spec: authn,
      object: 'alpha',
      pushArgs: [],
      others: authn.files(['bravo']),
      valid: json(authn.disk('alpha')),
      missingFolder: [],
    },
    {
      k: 'password-policy',
      spec: policy,
      object: 'alpha',
      pushArgs: [],
      others: policy.files(['bravo']),
      valid: json(policy.disk('alpha')),
      missingFolder: [],
    },
    {
      k: 'org-privileges',
      spec: privileges,
      object: alphaPrivileges,
      pushArgs: [],
      others: privileges.files([assignments, bravoPrivileges]),
      valid: json(privileges.disk(alphaPrivileges)),
      missingFolder: [],
    },
    {
      k: 'secretstore-mappings',
      spec: mappings,
      object: zion,
      pushArgs: ['alpha'],
      others: mappings.files([matrix, oracle]),
      valid: json(mappings.disk(zion)),
      missingFolder: ['alpha'],
    },
    {
      k: 'email-templates',
      spec: templates,
      object: 'welcome',
      pushArgs: [],
      others: { ...templates.files(['reset']), ...templateTexts },
      valid: json(templates.disk('welcome')),
      missingFolder: [],
    },
  ];
  for (const {
    k,
    spec,
    object,
    pushArgs,
    others,
    valid,
    missingFolder,
  } of FILE_SYSTEM) {
    add(
      {
        id: `${k} pull: the file of an object is a link to a file outside the tree`,
        args: ['pull', k],
        links: { [spec.fileOf(object)]: OUTSIDE },
        outside: { [OUTSIDE]: 'outside\n' },
      },
      {
        id: `${k} pull: the file of an object is read-only`,
        args: ['pull', k],
        files: { [spec.fileOf(object)]: '{ "old": true }\n' },
        chmod: { [spec.fileOf(object)]: 0o444 },
      },
      {
        id: `${k} push: the file of an object is a link to a file outside the tree`,
        args: ['push', k, ...pushArgs],
        files: others,
        links: { [spec.fileOf(object)]: OUTSIDE },
        outside: { [OUTSIDE]: valid },
        unordered: true,
      },
      {
        id: `${k} push: the file of an object is a folder`,
        args: ['push', k, ...pushArgs],
        files: others,
        dirs: [spec.fileOf(object)],
        unordered: true,
      },
      {
        id: `${k} push: the folder is missing and failures are allowed`,
        args: ['push', k, ...missingFolder, '--allow-failures'],
      }
    );
  }

  // org-privileges
  {
    const k = 'org-privileges';
    const spec = privileges;
    add(
      {
        id: `${k} pull: a configuration of a realm that has none (-i)`,
        args: ['pull', k, '-i', bravoPrivileges],
        fake: spec.fake([assignments, alphaPrivileges]),
      },
      {
        id: `${k} pull: a configuration of a realm that has none (-i) and failures are allowed`,
        args: ['pull', k, '-i', bravoPrivileges, '--allow-failures'],
        fake: spec.fake([assignments, alphaPrivileges]),
      },
      {
        id: `${k} pull: a configuration that does not exist (-i) and failures are allowed`,
        args: ['pull', k, '-i', 'zionOrgPrivileges', '--allow-failures'],
      },
      {
        id: `${k} push: the file of the root realm of a ForgeOps tree is pushed to a Cloud tenant`,
        args: ['push', k],
        files: {
          ...spec.files([assignments, alphaPrivileges]),
          ...spec.files(['privileges']),
        },
        // the tenant lists its root realm, as an AM does: it has no organization privileges on Cloud, and nothing is created for it
        fake: { realms: ['/', ...REALMS] },
        unordered: true,
        never: ['/config/privileges( |$)'],
      },
      {
        id: `${k} push: the file of the root realm is named (-i) on a Cloud tenant`,
        args: ['push', k, '-i', 'privileges'],
        files: spec.files([assignments, alphaPrivileges, 'privileges']),
      },
      {
        id: `${k} push: every configuration, in the order of the writes`,
        args: ['push', k],
        files: spec.files(spec.names),
      },
      {
        id: `${k} push: the file of another object is a folder, one configuration named`,
        args: ['push', k, '-i', bravoPrivileges],
        files: spec.files([bravoPrivileges]),
        dirs: [spec.fileOf(alphaPrivileges)],
      }
    );
  }

  // secretstore-mappings
  {
    const k = 'secretstore-mappings';
    const spec = mappings;
    add(
      {
        id: `${k} pull: a mapping that does not exist (-i) and failures are allowed`,
        args: ['pull', k, '-i', 'esv-nosuch', '--allow-failures'],
      },
      {
        id: `${k} push: a realm that the tenant does not have is named`,
        args: ['push', k, 'zionrealm'],
        files: spec.files([zion], { realms: ['zionrealm'] }),
      },
      {
        id: `${k} push: the file of another mapping is a folder, one mapping named`,
        args: ['push', k, 'alpha', '-i', oracle],
        files: spec.files([oracle]),
        dirs: [spec.fileOf(matrix)],
      }
    );
  }

  // the root realm of a Cloud tenant, named on a push: a Cloud tenant has none, with a file for it or without
  for (const [k, spec] of [
    ['authn', authn],
    ['password-policy', policy],
  ]) {
    add(
      {
        id: `${k} push: the root realm is named and the tree holds no file for it`,
        args: ['push', k, '/'],
        files: spec.files(['alpha']),
      },
      {
        id: `${k} push: the root realm is named and the tree holds its file`,
        args: ['push', k, '/'],
        files: spec.files(['alpha', '/']),
      }
    );
  }

  // a ForgeOps tenant, whose root realm has an authentication file, a password policy (`fieldPolicy/user`) and the organization
  // privileges `privileges`
  {
    const forgeops = { deploy: 'forgeops' };
    const realms = ['/', 'alpha', 'bravo'];
    add(
      {
        id: `authn pull: every realm of a ForgeOps tenant`,
        ...forgeops,
        names: realms,
        args: ['pull', 'authn'],
      },
      {
        id: `authn push: every realm of a ForgeOps tenant, in the order of the writes`,
        ...forgeops,
        names: realms,
        args: ['push', 'authn'],
        files: authn.files(realms),
      },
      {
        id: `authn push: the root realm is named on a ForgeOps tenant`,
        ...forgeops,
        names: realms,
        args: ['push', 'authn', '/'],
        files: authn.files(realms),
      },
      {
        id: `authn push: the root realm is named on a ForgeOps tenant and the tree holds no file for it`,
        ...forgeops,
        names: realms,
        args: ['push', 'authn', '/'],
        files: authn.files(['alpha']),
      },
      {
        id: `password-policy pull: every realm of a ForgeOps tenant`,
        ...forgeops,
        names: realms,
        args: ['pull', 'password-policy'],
      },
      {
        id: `password-policy pull: the root realm is named on a ForgeOps tenant`,
        ...forgeops,
        names: realms,
        args: ['pull', 'password-policy', '/'],
      },
      {
        id: `password-policy push: every realm of a ForgeOps tenant`,
        ...forgeops,
        names: realms,
        args: ['push', 'password-policy'],
        files: policy.files(realms),
        unordered: true,
      },
      {
        id: `password-policy push: the root realm is named on a ForgeOps tenant`,
        ...forgeops,
        names: realms,
        args: ['push', 'password-policy', '/'],
        files: policy.files(realms),
      },
      {
        id: `password-policy push: the root realm is named on a ForgeOps tenant and the tree holds no file for it`,
        ...forgeops,
        names: realms,
        args: ['push', 'password-policy', '/'],
        files: policy.files(['alpha']),
      },
      // the library does not handle the password policy of a sub-realm and says so: no file of another name is asked for
      // (https://github.com/rockcarver/frodo-cli/issues/1501), and the option does not forgive a named realm
      ...['', '--allow-failures'].map((option) => ({
        id: `password-policy push: a sub-realm is named on a ForgeOps tenant ${option}`,
        ...forgeops,
        names: realms,
        args: [
          'push',
          'password-policy',
          'alpha/sub',
          ...(option ? [option] : []),
        ],
        files: policy.files(['alpha']),
        never: ['fieldPolicy'],
      })),
      {
        id: `org-privileges pull: every configuration of a ForgeOps tenant`,
        ...forgeops,
        names: [assignments, 'privileges', alphaPrivileges, bravoPrivileges],
        args: ['pull', 'org-privileges'],
      },
      {
        id: `org-privileges push: every configuration of a ForgeOps tenant`,
        ...forgeops,
        names: [assignments, 'privileges', alphaPrivileges, bravoPrivileges],
        args: ['push', 'org-privileges'],
        files: privileges.files([
          assignments,
          'privileges',
          alphaPrivileges,
          bravoPrivileges,
        ]),
        unordered: true,
      },
      {
        id: `org-privileges push: a file for a realm that a ForgeOps tenant does not have`,
        ...forgeops,
        names: [assignments, 'privileges', alphaPrivileges],
        args: ['push', 'org-privileges'],
        files: privileges.files([
          assignments,
          'privileges',
          alphaPrivileges,
          'zionOrgPrivileges',
        ]),
        unordered: true,
        never: ['zionOrgPrivileges'],
      },
      {
        id: `org-privileges push: the root configuration is named (-i) on a ForgeOps tenant`,
        ...forgeops,
        names: [assignments, 'privileges', alphaPrivileges],
        args: ['push', 'org-privileges', '-i', 'privileges'],
        files: privileges.files([assignments, 'privileges', alphaPrivileges]),
      }
    );
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// rows that the second review of the pull request asked for: the root realm of a Cloud tenant named on a push of the secret
// mappings, the realm `root` named on a push of the authentication settings, a folder of a realm that is a link out of the tree,
// and the line that says which file a push of the whole folder skipped (`--verbose`)
// ---------------------------------------------------------------------------------------------------------------------------
{
  const authn = SPECS.authn;
  const policy = SPECS['password-policy'];
  const privileges = SPECS['org-privileges'];
  const mappings = SPECS['secretstore-mappings'];
  const [assignments, alphaPrivileges] = privileges.names;
  const [zion, matrix] = mappings.names;
  const forgeops = { deploy: 'forgeops' };

  add(
    // a Cloud tenant has no root realm of its own, so a push that names it has nothing to find and nothing to send
    {
      id: `secretstore-mappings push: the root realm is named and the tree holds no folder for it`,
      args: ['push', 'secretstore-mappings', '/'],
      files: mappings.files([zion]),
      never: ['/json/realms/root/realm-config/secrets'],
    },
    {
      id: `secretstore-mappings push: the root realm is named and the tree holds its folder`,
      args: ['push', 'secretstore-mappings', '/'],
      files: {
        ...mappings.files([zion]),
        ...mappings.files([zion], { realms: ['root'] }),
      },
      never: ['/json/realms/root/realm-config/secrets'],
    },
    {
      id: `secretstore-mappings push: a mapping is named (-i) in the root realm and the tree holds no folder for it`,
      args: ['push', 'secretstore-mappings', '/', '-i', zion],
      files: mappings.files([zion]),
      never: ['/json/realms/root/realm-config/secrets'],
    },
    {
      id: `secretstore-mappings push: a mapping is named (-i) in the root realm and the tree holds its folder`,
      args: ['push', 'secretstore-mappings', '/', '-i', zion],
      files: mappings.files([zion], { realms: ['root'] }),
      never: ['/json/realms/root/realm-config/secrets'],
    },
    // the realm `root` is the root realm for a push of the authentication settings (it is a realm of that name for the others)
    {
      id: `authn push: the realm is named root and the tree holds no file for it`,
      args: ['push', 'authn', 'root'],
      files: authn.files(['alpha']),
    },
    {
      id: `authn push: the realm is named root and the tree holds its file`,
      args: ['push', 'authn', 'root'],
      files: authn.files(['alpha', '/']),
      never: ['/realms/root/realms/root/'],
    },
    {
      id: `authn push: the realm is named root on a ForgeOps tenant`,
      ...forgeops,
      names: ['/', 'alpha', 'bravo'],
      args: ['push', 'authn', 'root'],
      files: authn.files(['/', 'alpha', 'bravo']),
      never: ['/realms/root/realms/root/'],
    },
    {
      id: `authn push: the realm is named root on a ForgeOps tenant and the tree holds no file for it`,
      ...forgeops,
      names: ['/', 'alpha', 'bravo'],
      args: ['push', 'authn', 'root'],
      files: authn.files(['alpha']),
    },
    // the folder of a realm is a link that leaves the tree: that realm fails (the others are pushed), where it was followed
    // (authn, secret mappings) or left alone without a word (password policy)
    {
      id: `authn push: the folder of a realm is a link out of the tree`,
      args: ['push', 'authn'],
      files: authn.files(['bravo']),
      links: { 'realms/alpha': 'outside-realm' },
      outside: {
        'outside-realm/realm-config/authentication.json': json(
          authn.disk('alpha')
        ),
      },
      never: ['/realms/root/realms/alpha/'],
    },
    {
      id: `password-policy push: the folder of a realm is a link out of the tree`,
      args: ['push', 'password-policy'],
      files: policy.files(['bravo']),
      links: { 'realms/alpha': 'outside-realm' },
      outside: {
        'outside-realm/password-policy/alpha_user-password-policy.json': json(
          policy.disk('alpha')
        ),
      },
      never: ['alpha_user'],
    },
    {
      id: `secretstore-mappings push: the folder of a realm is a link out of the tree`,
      args: ['push', 'secretstore-mappings'],
      files: mappings.files([matrix], { realms: ['bravo'] }),
      links: { 'realms/alpha': 'outside-realm' },
      outside: {
        'outside-realm/secret-mappings/esv-zion.json': json(
          mappings.disk(zion)
        ),
      },
      never: ['/realms/root/realms/alpha/'],
    },
    // what the push says about a file that it skipped for a realm that the tenant does not have, with --verbose
    {
      id: `org-privileges push: a file for a realm that the tenant does not have, with --verbose`,
      args: ['push', 'org-privileges', '--verbose'],
      files: privileges.files([
        assignments,
        alphaPrivileges,
        'zionOrgPrivileges',
      ]),
      unordered: true,
      never: ['zionOrgPrivileges'],
    },
    {
      id: `secretstore-mappings push: a file for a realm that the tenant does not have, with --verbose`,
      args: ['push', 'secretstore-mappings', '--verbose'],
      files: {
        ...mappings.files([zion]),
        ...mappings.files([zion], { realms: ['zionrealm'] }),
        'realms/stray.txt': 'stray\n',
      },
      unordered: true,
      never: ['zionrealm'],
    }
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
// rows that the third review of the pull request asked for: what `--allow-failures` does with the folder of a realm that is a
// link out of the tree, the link at a realm that is not the first of the listing, the realm named `root` on the pushes and the
// pulls that read it as a realm of that name, and a folder (`realms`, or the folder of a type) that is a link out of the tree, in
// a push and in a pull. They pin what the commands do today, so that a later change of it is deliberate.
// ---------------------------------------------------------------------------------------------------------------------------
{
  const authn = SPECS.authn;
  const policy = SPECS['password-policy'];
  const privileges = SPECS['org-privileges'];
  const mappings = SPECS['secretstore-mappings'];
  const templates = SPECS['email-templates'];
  const [, alphaPrivileges] = privileges.names;
  const [zion, matrix] = mappings.names;

  /** The folder of a realm that is a link out of the tree, with the files that a push finds behind it, for each type. */
  const LINKED_REALM = {
    authn: {
      link: (realm) => ({ [`realms/${realm}`]: `outside-${realm}` }),
      outside: (realm) => ({
        [`outside-${realm}/realm-config/authentication.json`]: json(
          authn.disk(realm)
        ),
      }),
      others: (realm) => authn.files([realm]),
    },
    'password-policy': {
      link: (realm) => ({ [`realms/${realm}`]: `outside-${realm}` }),
      outside: (realm) => ({
        [`outside-${realm}/password-policy/${realm}_user-password-policy.json`]:
          json(policy.disk(realm)),
      }),
      others: (realm) => policy.files([realm]),
    },
    'secretstore-mappings': {
      link: (realm) => ({ [`realms/${realm}`]: `outside-${realm}` }),
      outside: (realm) => ({
        [`outside-${realm}/secret-mappings/esv-zion.json`]: json(
          mappings.disk(zion)
        ),
      }),
      others: (realm) => mappings.files([matrix], { realms: [realm] }),
    },
  };
  const never = {
    authn: (realm) => [`/realms/root/realms/${realm}/`],
    'password-policy': (realm) => [`${realm}_user`],
    'secretstore-mappings': (realm) => [`/realms/root/realms/${realm}/`],
  };

  for (const k of Object.keys(LINKED_REALM)) {
    const linked = LINKED_REALM[k];
    add(
      // the whole folder: the realm that is a link fails, the other is pushed; `--allow-failures` forgives the failure
      {
        id: `${k} push: the folder of a realm is a link out of the tree, and failures are allowed`,
        args: ['push', k, '--allow-failures'],
        files: linked.others('bravo'),
        links: linked.link('alpha'),
        outside: linked.outside('alpha'),
        never: never[k]('alpha'),
      },
      // the realm is named: nothing is sent for it; `--allow-failures` forgives the failure of authn and password-policy, and not
      // that of the secret mappings (the folder of the realm is listed before the run starts there)
      {
        id: `${k} push: the realm is named and its folder is a link out of the tree`,
        args: ['push', k, 'alpha'],
        files: linked.others('bravo'),
        links: linked.link('alpha'),
        outside: linked.outside('alpha'),
        never: never[k]('alpha'),
      },
      {
        id: `${k} push: the realm is named and its folder is a link out of the tree, and failures are allowed`,
        args: ['push', k, 'alpha', '--allow-failures'],
        files: linked.others('bravo'),
        links: linked.link('alpha'),
        outside: linked.outside('alpha'),
        never: never[k]('alpha'),
      },
      // the link is at a realm that is not the first of the listing: it fails all the same, and the first is pushed
      {
        id: `${k} push: the folder of a realm that is not the first is a link out of the tree`,
        args: ['push', k],
        files: linked.others('alpha'),
        links: linked.link('bravo'),
        outside: linked.outside('bravo'),
        never: never[k]('bravo'),
      }
    );
  }

  add(
    // the realm named `root` is a realm of that name for the push of the secret mappings, as it is for the password policy
    {
      id: `secretstore-mappings push: the realm is named root and the tree holds its folder`,
      args: ['push', 'secretstore-mappings', 'root'],
      files: {
        ...mappings.files([zion]),
        ...mappings.files([zion], { realms: ['root'] }),
      },
    },
    {
      id: `secretstore-mappings push: the realm is named root and the tree holds no folder for it`,
      args: ['push', 'secretstore-mappings', 'root'],
      files: mappings.files([zion]),
    },
    {
      id: `password-policy push: the realm is named root and the tree holds its file`,
      args: ['push', 'password-policy', 'root'],
      files: {
        ...policy.files(['alpha']),
        ...policy.files(['root']),
      },
    },
    {
      id: `password-policy push: the realm is named root and the tree holds no file for it`,
      args: ['push', 'password-policy', 'root'],
      files: policy.files(['alpha']),
    }
  );
  // and the pulls read it as a realm of that name too
  for (const k of [
    'authn',
    'password-policy',
    'org-privileges',
    'secretstore-mappings',
  ]) {
    add({
      id: `${k} pull: the realm is named root`,
      args: ['pull', k, 'root'],
    });
  }

  // a FOLDER that is a link out of the tree is refused wherever it stands, where the old commands followed it: in a push the
  // folder `realms` or the folder of a type (a hard failure, also with `--allow-failures`), in a pull the realm folder or the
  // folder of a type (that realm, or that type, is not written, and the command fails)
  for (const [k, folder, outside] of [
    [
      'authn',
      'realms',
      {
        'outside-realms/alpha/realm-config/authentication.json': json(
          authn.disk('alpha')
        ),
      },
    ],
    [
      'password-policy',
      'realms',
      {
        'outside-realms/alpha/password-policy/alpha_user-password-policy.json':
          json(policy.disk('alpha')),
      },
    ],
    [
      'secretstore-mappings',
      'realms',
      {
        'outside-realms/alpha/secret-mappings/esv-matrix.json': json(
          mappings.disk(matrix)
        ),
      },
    ],
    [
      'org-privileges',
      'org-privileges',
      {
        'outside-org-privileges/alphaOrgPrivileges.json': json(
          privileges.disk(alphaPrivileges)
        ),
      },
    ],
    [
      'email-templates',
      'email-templates',
      Object.fromEntries(
        Object.entries(templates.files(['welcome'])).map(([file, text]) => [
          file.replace('email-templates/', 'outside-email-templates/'),
          text,
        ])
      ),
    ],
  ]) {
    add({
      id: `${k} push: the folder ${folder} is a link out of the tree, and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      links: { [folder]: `outside-${folder}` },
      outside,
      never: ['^PUT '],
    });
  }
  // the file that the old pull wrote through the link is there with its text, and is still what it was after the run
  for (const [k, folder, behind] of [
    ['authn', 'realms/alpha', 'outside-realm/realm-config/authentication.json'],
    [
      'password-policy',
      'realms/alpha',
      'outside-realm/password-policy/alpha_user-password-policy.json',
    ],
    [
      'secretstore-mappings',
      'realms/alpha',
      'outside-realm/secret-mappings/esv-zion.json',
    ],
    [
      'org-privileges',
      'org-privileges',
      'outside-org-privileges/alphaOrgPrivileges.json',
    ],
    [
      'email-templates',
      'email-templates',
      'outside-email-templates/welcome/welcome.json',
    ],
  ]) {
    add({
      id: `${k} pull: the folder ${folder} is a link out of the tree`,
      args: ['pull', k],
      links: { [folder]: behind.split('/')[0] },
      outside: { [behind]: 'keep\n' },
    });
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

suite(
  'the config types authn, password-policy, org-privileges, secretstore-mappings and email-templates against a fake tenant',
  () => {
    let home;
    let work;
    let fakeAm;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-static-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-static-work-'));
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
      const forgeops = scenario.deploy === 'forgeops';
      fakeAm = await startFakeAm({
        journey: forgeops ? 'password' : 'service-account',
        ...(forgeops ? { logApiKeys: [] } : {}),
        recordPath: record,
        ...worldOf(
          spec,
          scenario.names ?? spec.names,
          forgeops ? { realms: ['/', ...REALMS] } : {}
        ),
        ...(scenario.fake ?? {}),
      });
      for (const [file, text] of Object.entries(scenario.files ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
        fs.writeFileSync(path.join(work, file), text);
      }
      for (const dir of scenario.dirs ?? []) {
        fs.mkdirSync(path.join(work, dir), { recursive: true });
      }
      for (const [file, text] of Object.entries(scenario.outside ?? {})) {
        fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
        fs.writeFileSync(path.join(home, file), text);
      }
      for (const [link, target] of Object.entries(scenario.links ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, link)), { recursive: true });
        fs.symlinkSync(path.join(home, target), path.join(work, link));
      }
      for (const [file, mode] of Object.entries(scenario.chmod ?? {})) {
        fs.chmodSync(path.join(work, file), mode);
      }
      const before = treeOf(work);
      const foldersBefore = emptyFoldersOf(work);
      const host = `http://127.0.0.1:${fakeAm.port}/am`;
      const args = [
        'config',
        scenario.args[0],
        scenario.args[1],
        host,
        ...(forgeops ? ['-m', 'forgeops'] : ['--type', 'cloud']),
        ...scenario.args.slice(2),
        // -y for the push that asks before it deletes: what these scenarios pin is the push (the question and what it reads
        // are ListReplacementGuardFakeTenant.test.js)
        ...(scenario.args[0] === 'push' && scenario.args[1] === 'org-privileges'
          ? ['-y']
          : []),
      ];
      const result = await new Promise((resolve, reject) => {
        const child = cp.spawn(binaryPath, args, {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: forgeops ? '' : '1',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            ...(forgeops
              ? { FRODO_USERNAME: 'admin', FRODO_PASSWORD: 'secret' }
              : {}),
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
        untouched: Object.keys(before).filter(
          (file) => after[file] === before[file]
        ),
        // what a run left of the files that a scenario put next to the working directory
        ...(scenario.outside
          ? {
              outside: Object.fromEntries(
                Object.keys(scenario.outside).map((file) => [
                  file,
                  fs.readFileSync(path.join(home, file), 'utf8'),
                ])
              ),
            }
          : {}),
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
          bodies: done.bodies,
          written: done.files,
          emptyFolders: done.emptyFolders,
          untouched: done.untouched,
          ...(done.outside ? { outside: done.outside } : {}),
        }).toMatchSnapshot('what the tenant and the tree saw');
        expect({ stdout: done.stdout, stderr: done.stderr }).toMatchSnapshot(
          'what the command printed'
        );
        // what the snapshot cannot be bent to say: a request that is never sent
        for (const pattern of scenario.never ?? []) {
          expect(
            done.requests.filter((line) => new RegExp(pattern).test(line))
          ).toEqual([]);
        }
      },
      TIMEOUT
    );
  }
);
