import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from '@jest/globals';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { tenantData } from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo config delete --all --reset` keeps what a default that it writes names, the real CLI against a fake Cloud tenant
 * with no terminal: the sign-in journey `Login` with what it needs, when `--include authn` writes the authentication
 * settings, and the admin client of the UI configuration. The commands run `dist/`: build with `npx tsdown` first.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');

let jwk;
beforeAll(() => {
  ensureFrodoArtifact();
  jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
});

/** The journeys of realm alpha, each with its nodes: `Login` uses `ProgressiveProfile`, `Checkout` is used by nothing. */
const JOURNEYS = {
  Login: {
    page: { type: 'PageNode', nodes: [], stage: 'themeId=t-stage' },
    decide: { type: 'ScriptedDecisionNode', script: 's-login' },
    inner: { type: 'InnerTreeEvaluatorNode', tree: 'ProgressiveProfile' },
    mail: { type: 'EmailSuspendNode', emailTemplateName: 'welcome' },
  },
  ProgressiveProfile: {
    profile: { type: 'ScriptedDecisionNode', script: 's-inner' },
  },
  Checkout: { pay: { type: 'ScriptedDecisionNode', script: 's-other' } },
};

/** A tenant whose journey `Login` needs an inner journey, scripts (two of them libraries), themes and an email template. */
function loginTenant({ clients = [{ _id: 'rp-a' }] } = {}) {
  const data = tenantData({
    clients: [...clients, { _id: 'idmAdminClient' }],
  });
  data.journeys = Object.fromEntries(
    Object.entries(JOURNEYS).map(([name, nodes]) => [
      name,
      Object.fromEntries(
        Object.entries(nodes).map(([id, node]) => [id, node.type])
      ),
    ])
  );
  data.journeyStore = {
    alpha: {
      trees: Object.entries(JOURNEYS).map(([name, nodes]) => ({
        _id: name,
        entryNodeId: Object.keys(nodes)[0],
        nodes: Object.fromEntries(
          Object.entries(nodes).map(([id, node]) => [
            id,
            {
              nodeType: node.type,
              displayName: id,
              x: 0,
              y: 0,
              connections: {},
            },
          ])
        ),
      })),
      nodes: Object.values(JOURNEYS).flatMap((nodes) =>
        Object.entries(nodes).map(([_id, { type, ...rest }]) => ({
          _id,
          _type: { _id: type, name: type, collection: true },
          ...rest,
        }))
      ),
    },
  };
  data.scriptStore = [
    { _id: 's-login', name: 'Login decision', text: "require('lib-a');" },
    { _id: 's-lib-a', name: 'lib-a', context: 'LIBRARY', text: "require('lib-b');" },
    { _id: 's-lib-b', name: 'lib-b', context: 'LIBRARY', text: 'exports.x = 1;' },
    { _id: 's-inner', name: 'Progressive decision', text: 'outcome = 1;' },
    { _id: 's-other', name: 'Checkout decision', text: 'outcome = 2;' },
    { _id: 'd-1', name: 'Built In', default: true },
  ];
  data.idmEntities['emailTemplate/other'] = { _id: 'emailTemplate/other' };
  data.idmEntities['ui/themerealm'].realm.alpha = [
    { _id: 't-stage', name: 'Stage theme', isDefault: false },
    { _id: 't-linked', name: 'Linked theme', linkedTrees: ['Login'] },
    { _id: 't-unused', name: 'Unused theme', isDefault: false },
  ];
  return data;
}

function useTenant() {
  const tenant = {};
  beforeEach(() => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
  });
  afterEach(() => {
    tenant.fake?.stop();
    tenant.fake = undefined;
    removeShellTestHome(tenant.home);
  });
  tenant.start = async (data) => {
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...data,
    });
  };
  tenant.run = (words) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...words.split(' ').filter(Boolean),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        '--type',
        'cloud',
      ],
      {
        cwd: tenant.home,
        encoding: 'utf8',
        timeout: 150000,
        env: {
          ...process.env,
          HOME: tenant.home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(
            tenant.home,
            'Connections.json'
          ),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          FRODO_CREDENTIAL: '',
        },
      }
    );
    return { ...result, output: result.stdout + result.stderr };
  };
  tenant.requests = () => readRequests(tenant.record);
  /** The ids that a delete was sent for, under an address. */
  tenant.deleted = (address) =>
    tenant
      .requests()
      .filter((request) => request.method === 'DELETE')
      .map((request) => request.url.split('?')[0].match(address)?.[1])
      .filter(Boolean)
      .map(decodeURIComponent)
      .sort();
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method));
  return tenant;
}

const TREES = /\/authenticationtrees\/trees\/([^/]+)$/;
const SCRIPTS = /\/scripts\/([^/]+)$/;
const TEMPLATES = /\/openidm\/config\/emailTemplate\/([^/]+)$/;
const CLIENTS = /\/agents\/OAuth2Client\/([^/]+)$/;
const VARIABLES = /\/environment\/variables\/([^/]+)$/;

/** The themes of realm alpha that the theme configuration holds after the run. */
const themesLeft = (tenant) => {
  const writes = tenant
    .writes()
    .filter((request) => request.url.endsWith('/openidm/config/ui/themerealm'));
  return writes.length === 0
    ? undefined
    : JSON.parse(writes.at(-1).body)
        .realm.alpha.map((theme) => theme._id)
        .sort();
};

const HEAD =
  'Kept for what --reset writes (realm alpha): the sign-in journey Login, which the authentication settings name, with what it needs: 1 inner journey, 4 scripts, 1 email template, 2 themes.';

describe('config delete --all --reset --include authn keeps what the journey Login needs', () => {
  const tenant = useTenant();

  test('the run deletes none of it, says each thing that it keeps, and exits 0', async () => {
    await tenant.start(loginTenant());

    const result = tenant.run('config delete --all --reset --include authn -y');

    expect(result.output).toContain(HEAD);
    expect(result.output).toContain(
      "Keeping journey 'Login' in realm 'alpha': the authentication settings that --reset writes name it."
    );
    expect(result.output).toContain(
      "Keeping journey 'ProgressiveProfile' in realm 'alpha': the journey Login needs it."
    );
    for (const name of ['Login decision', 'lib-a', 'lib-b', 'Progressive decision']) {
      expect(result.output).toContain(
        `Keeping script '${name}' in realm 'alpha': the journey Login needs it.`
      );
    }
    expect(tenant.deleted(TREES)).toEqual(['Checkout']);
    expect(tenant.deleted(SCRIPTS)).toEqual(['s-other']);
    expect(tenant.deleted(TEMPLATES)).toEqual(['other']);
    expect(themesLeft(tenant)).toEqual(['t-linked', 't-stage']);
    expect(result.output).not.toMatch(/^Kept: journey/m);
    expect(result.status).toBe(0);
  });

  test('a plan says the same and writes nothing', async () => {
    await tenant.start(loginTenant());

    const result = tenant.run('config delete --all --reset --include authn -d');

    expect(result.output).toContain(HEAD);
    expect(result.output).toContain("Keeping journey 'Login' in realm 'alpha'");
    expect(result.output).toContain("Dry run: would delete journey 'Checkout'");
    expect(result.output).not.toContain("would delete journey 'Login'");
    expect(result.output).not.toContain("would delete journey 'ProgressiveProfile'");
    expect(tenant.writes()).toEqual([]);
    expect(result.status).toBe(0);
  });

  test('the admin client of the UI configuration is said to be kept, and the other clients are deleted', async () => {
    await tenant.start(loginTenant());

    const result = tenant.run('config delete --all --reset -y');

    expect(result.output).toContain(
      'Kept for what --reset writes: the OAuth2 client idmAdminClient, which the UI configuration names.'
    );
    // a service account login spares that client as its own too, so that is the reason on its line
    expect(result.output).toContain(
      "Keeping OAuth2 client 'idmAdminClient' in realm 'alpha': it is the identity this run uses."
    );
    expect(tenant.deleted(CLIENTS)).toEqual(['rp-a']);
    expect(result.status).toBe(0);
  });

  test('without --include authn the settings are not written, so nothing is kept for them', async () => {
    await tenant.start(loginTenant());

    const result = tenant.run('config delete --all --reset -y');

    expect(result.output).not.toContain('the sign-in journey Login');
    expect(tenant.deleted(TREES)).toEqual([
      'Checkout',
      'Login',
      'ProgressiveProfile',
    ]);
  });

  test('a realm without the journey keeps nothing for it and refuses the settings: exit 1', async () => {
    const data = loginTenant();
    delete data.journeys.Login;
    data.journeyStore.alpha.trees = data.journeyStore.alpha.trees.filter(
      (tree) => tree._id !== 'Login'
    );
    await tenant.start(data);

    const result = tenant.run('config delete --all --reset --include authn -y');

    expect(result.output).toContain(
      'Settings authn (realm alpha): refused, nothing was written: its default names the sign-in journey Login, which does not exist'
    );
    expect(result.output).not.toContain('which the authentication settings name');
    expect(tenant.deleted(TREES)).toEqual(['Checkout', 'ProgressiveProfile']);
    expect(result.status).toBe(1);
  });

  test('a disabled Login is not written as the sign-in journey and is kept for nothing: exit 1', async () => {
    const data = loginTenant();
    data.journeyStore.alpha.trees.find((tree) => tree._id === 'Login').enabled =
      false;
    await tenant.start(data);

    const result = tenant.run('config delete --all --reset --include authn -y');

    expect(result.output).toContain(
      'Settings authn (realm alpha): refused, nothing was written: its default names the sign-in journey Login, which is disabled'
    );
    expect(result.output).not.toContain('which the authentication settings name');
    expect(
      tenant
        .writes()
        .filter((request) => request.url.endsWith('/realm-config/authentication'))
    ).toEqual([]);
    expect(tenant.deleted(TREES)).toEqual([
      'Checkout',
      'Login',
      'ProgressiveProfile',
    ]);
    expect(result.status).toBe(1);
  });

  test.each(['-y', '-d'])(
    'what the journey needs cannot be read: nothing is deleted and nothing is written, exit 1 (%s)',
    async (flag) => {
      await tenant.start({
        ...loginTenant(),
        failRequests: [{ method: 'GET', path: '/scripts/s-inner' }],
      });

      const result = tenant.run(
        `config delete --all --reset --include authn ${flag}`
      );

      expect(result.output).toContain(
        "What the sign-in journey Login of realm 'alpha' needs, which the authentication settings that --reset writes name, cannot be read"
      );
      expect(result.output).toContain('Nothing was deleted.');
      expect(tenant.writes()).toEqual([]);
      expect(result.status).toBe(1);
    }
  );
});

/**
 * The same tenant with environment variables that only what `Login` needs uses (a library that a library requires, the
 * inner journey's script, its email template) and two that nothing kept uses.
 */
function esvTenant() {
  const data = loginTenant();
  delete data.variables;
  const uses = (name) => `systemEnv.getProperty('${name}');`;
  data.scriptStore = data.scriptStore.map((script) =>
    script._id === 's-lib-b'
      ? { ...script, text: uses('esv.by.library') }
      : script._id === 's-inner'
        ? { ...script, text: uses('esv.by.inner') }
        : script._id === 's-other'
          ? { ...script, text: uses('esv.by.checkout') }
          : script
  );
  data.idmEntities['emailTemplate/welcome'] = {
    _id: 'emailTemplate/welcome',
    subject: { en: '&{esv.by.mail}' },
  };
  data.variableStore = [
    'esv-by-library',
    'esv-by-inner',
    'esv-by-mail',
    'esv-by-checkout',
    'esv-unused',
  ].map((_id) => ({
    _id,
    expressionType: 'string',
    valueBase64: Buffer.from('plain').toString('base64'),
  }));
  return data;
}

describe('the ESV steps run after the resets and count what the kept journey uses', () => {
  const tenant = useTenant();
  const KEPT = ['esv-by-inner', 'esv-by-library', 'esv-by-mail'];

  test('a run keeps the variables that the kept scripts and email template use, and deletes the others', async () => {
    await tenant.start(esvTenant());

    const result = tenant.run('config delete --all --reset --include authn -y');

    expect(tenant.deleted(VARIABLES)).toEqual([
      'esv-by-checkout',
      'esv-unused',
    ]);
    expect(result.output).toContain(
      "Keeping variable 'esv-by-library': used by script 'lib-b' in realm 'alpha'."
    );
    expect(result.output).toContain("Keeping variable 'esv-by-mail'");
    // the variables go after the reset of the settings
    expect(result.output.indexOf('Settings ui-config:')).toBeLessThan(
      result.output.indexOf("Keeping variable 'esv-by-library'")
    );
  });

  test('a plan says the same: it counts what is kept for the default as staying', async () => {
    await tenant.start(esvTenant());

    const result = tenant.run('config delete --all --reset --include authn -d');

    for (const id of KEPT) {
      expect(result.output).toContain(`Keeping variable '${id}'`);
      expect(result.output).not.toContain(`Dry run: Deleting variable: ${id}`);
    }
    for (const id of ['esv-by-checkout', 'esv-unused']) {
      expect(result.output).toContain(`Dry run: Deleting variable: ${id}`);
    }
    expect(tenant.writes()).toEqual([]);
  });
});
