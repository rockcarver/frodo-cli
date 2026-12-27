import { jest } from '@jest/globals';

/**
 * What `config delete --all --reset` keeps for the defaults that it writes (src/ops/ConfigDeleteKeptByDefaults.ts): read
 * from the export of the journey that the authentication settings name, and from the name of the admin client of the UI
 * configuration. The library is a stub; the rows are the ones that ship. What the run does with it is in
 * ConfigDeleteKeptByDefaultsCli.test.js.
 */
const tenant = {
  realm: 'alpha',
  journeys: {},
  scripts: [],
  errors: {},
  reads: [],
};

const notFound = () => Object.assign(new Error('not found'), { httpStatus: 404 });
const forbidden = () => Object.assign(new Error('forbidden'), { httpStatus: 403 });

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: {
    getRealm: () => tenant.realm,
    setRealm: (realm) => {
      tenant.realm = realm;
    },
  },
  frodo: {
    authn: {
      journey: {
        readJourney: async (id) => {
          tenant.reads.push(`read:${tenant.realm}:${id}`);
          if (tenant.errors[`read:${tenant.realm}`]) {
            throw tenant.errors[`read:${tenant.realm}`];
          }
          if (!tenant.journeys[tenant.realm]) throw notFound();
          return { _id: id, ...(tenant.disabled ? { enabled: false } : {}) };
        },
        exportJourney: async (id, options) => {
          tenant.reads.push(
            `export:${tenant.realm}:${id}:${JSON.stringify(options)}`
          );
          if (tenant.errors.export) throw tenant.errors.export;
          return tenant.journeys[tenant.realm];
        },
      },
    },
    script: {
      readScripts: async () => tenant.scripts,
    },
  },
}));

const { SHIPPED_ROWS } =
  await import('../../src/ops/configDeleteBaseline/cloud.ts');
const { deploymentMapReset } =
  await import('../../src/ops/ConfigDeleteReset.ts');
const { readKeptByDefaults } =
  await import('../../src/ops/ConfigDeleteKeptByDefaults.ts');

const rowOf = (type) => SHIPPED_ROWS.settings.find((row) => row.type === type);
const item = (type, { realm, action = 'call' } = {}) => ({
  entry: deploymentMapReset.cloud.find((entry) => entry.type === type),
  ...(realm ? { realm } : {}),
  row: rowOf(type),
  action,
});
const b64 = (text) => Buffer.from(text).toString('base64');

/** The export of `Login`, with everything a journey can need, and an inner journey. */
const loginExport = () => ({
  trees: {
    ProgressiveProfile: {
      scripts: {
        's-inner': { _id: 's-inner', name: 'Inner', script: ['1'] },
      },
    },
    Login: {
      scripts: {
        's-login': {
          _id: 's-login',
          name: 'Decision',
          script: ["var a = require('lib-a');", 'x();'],
        },
      },
      nodeTypes: {
        n1: { _id: 'n1', displayName: 'My node', script: ["require('lib-n')"] },
      },
      emailTemplates: { welcome: {} },
      themes: [{ _id: 't1', name: 'Zion' }],
      socialIdentityProviders: { google: {} },
      saml2Entities: { x: { entityId: 'urn:sp' } },
      circlesOfTrust: { circle: {} },
    },
  },
});

beforeEach(() => {
  tenant.realm = 'bravo';
  tenant.journeys = { alpha: loginExport() };
  tenant.scripts = [
    { _id: 'lib-1', name: 'lib-a', script: b64("require('lib-b')") },
    { _id: 'lib-2', name: 'lib-b', script: b64('require("lib-a")') },
    { _id: 'lib-3', name: 'lib-n', script: b64('1') },
    { _id: 'lib-4', name: 'unused', script: b64('1') },
  ];
  tenant.errors = {};
  tenant.reads = [];
  tenant.disabled = false;
});

const read = async (items, realms = ['alpha', 'bravo']) => {
  const found = await readKeptByDefaults(items, realms);
  expect(found.refusal).toBeUndefined();
  return found;
};
const reasonOf = (found, step, realm, id, name) =>
  found.spareOf(step, realm)?.({ id, name })?.reason;

describe('what the sign-in journey of the authentication settings keeps', () => {
  test('is read once, in the realm of the settings, as the export with its dependencies', async () => {
    await read([item('authn', { realm: 'alpha' })]);

    expect(tenant.reads).toEqual([
      'read:alpha:Login',
      'export:alpha:Login:{"useStringArrays":true,"deps":true,"coords":false}',
    ]);
    expect(tenant.realm).toBe('bravo');
  });

  test('is the journey, its inner journeys, scripts and library scripts, custom nodes, email templates, themes, social providers and SAML', async () => {
    const found = await read([item('authn', { realm: 'alpha' })]);
    const need = 'the journey Login needs it';

    expect(reasonOf(found, 'journeys', 'alpha', 'Login')).toBe(
      'the authentication settings that --reset writes name it'
    );
    expect(reasonOf(found, 'journeys', 'alpha', 'ProgressiveProfile')).toBe(need);
    for (const id of ['s-login', 's-inner', 'lib-1', 'lib-2', 'lib-3']) {
      expect(reasonOf(found, 'scripts', 'alpha', id)).toBe(need);
    }
    expect(reasonOf(found, 'scripts', 'alpha', 'x', 'Decision')).toBe(need);
    expect(reasonOf(found, 'scripts', 'alpha', 'lib-4', 'unused')).toBeUndefined();
    expect(reasonOf(found, 'themes', 'alpha', 't1')).toBe(need);
    expect(reasonOf(found, 'services', 'alpha', 'SocialIdentityProviders')).toBe(
      need
    );
    expect(reasonOf(found, 'saml', 'alpha', 'urn:sp')).toBe(need);
    expect(reasonOf(found, 'saml', 'alpha', 'circle')).toBe(need);
    // custom nodes and email templates belong to the tenant
    expect(reasonOf(found, 'nodes', undefined, 'n1')).toBe(need);
    expect(reasonOf(found, 'nodes', 'bravo', 'x', 'My node')).toBe(need);
    expect(reasonOf(found, 'email-templates', undefined, 'welcome')).toBe(need);
    expect(found.spareOf('journeys', 'alpha')({ id: 'Checkout' })).toBeUndefined();
    expect(found.spareOf('scripts', 'bravo')).toBeUndefined();
    expect(found.spareOf('apps', 'alpha')).toBeUndefined();
    expect(found.spareOf('__proto__', 'alpha')).toBeUndefined();
  });

  test('is said in one line for each realm, with what it needs', async () => {
    const found = await read([item('authn', { realm: 'alpha' })]);

    expect(found.lines).toEqual([
      'Kept for what --reset writes (realm alpha): the sign-in journey Login, which the authentication settings name, with what it needs: 1 inner journey, 5 scripts, 1 custom node, 1 email template, 1 theme, 1 service, 2 SAML providers or circles of trust.',
    ]);
  });

  test('keeps nothing for settings that are not written', async () => {
    for (const action of ['spared', 'kept']) {
      const found = await read([item('authn', { realm: 'alpha', action })]);
      expect(found.lines).toEqual([]);
      expect(found.spareOf('journeys', 'alpha')).toBeUndefined();
    }
    expect(tenant.reads).toEqual([]);
  });

  test('keeps nothing for a journey that the realm does not have: the reset of the type refuses it', async () => {
    const found = await read([item('authn', { realm: 'bravo' })]);

    expect(found.lines).toEqual([]);
    expect(found.spareOf('journeys', 'bravo')).toBeUndefined();
    expect(tenant.reads).toEqual(['read:bravo:Login']);
  });

  test('keeps nothing for a journey that is disabled: the reset of the type refuses it', async () => {
    tenant.disabled = true;
    const found = await read([item('authn', { realm: 'alpha' })]);

    expect(found.lines).toEqual([]);
    expect(found.spareOf('journeys', 'alpha')).toBeUndefined();
    expect(tenant.reads).toEqual(['read:alpha:Login']);
  });

  test.each([
    [
      'the journey',
      'read:alpha',
      "The sign-in journey Login of realm 'alpha', which the authentication settings that --reset writes name, cannot be read (forbidden), so it cannot be kept.",
    ],
    [
      'what it needs',
      'export',
      "What the sign-in journey Login of realm 'alpha' needs, which the authentication settings that --reset writes name, cannot be read (forbidden), so it cannot be kept.",
    ],
  ])('refuses when %s cannot be read', async (_what, where, refusal) => {
    tenant.errors[where] = forbidden();

    expect(
      await readKeptByDefaults([item('authn', { realm: 'alpha' })], ['alpha'])
    ).toEqual({ refusal });
  });
});

describe('what the UI configuration keeps', () => {
  test('is the admin client, in every realm of the run, without a read', async () => {
    const found = await read([item('ui-config')]);

    for (const realm of ['alpha', 'bravo']) {
      expect(reasonOf(found, 'oauth-clients', realm, 'idmAdminClient')).toBe(
        'the UI configuration that --reset writes names it'
      );
      expect(
        reasonOf(found, 'oauth-clients', realm, 'other')
      ).toBeUndefined();
    }
    expect(found.spareOf('oauth-clients', 'other')).toBeUndefined();
    expect(found.lines).toEqual([
      'Kept for what --reset writes: the OAuth2 client idmAdminClient, which the UI configuration names.',
    ]);
    expect(tenant.reads).toEqual([]);
  });

  test('a settings type that names no stock object keeps nothing', async () => {
    const found = await read([item('kba'), item('audit')]);

    expect(found.lines).toEqual([]);
    expect(found.spareOf('journeys', 'alpha')).toBeUndefined();
  });
});
