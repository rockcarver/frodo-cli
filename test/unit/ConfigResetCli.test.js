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
 * `frodo config reset --all`, the real CLI against the fake Cloud tenant, with no terminal: it writes the settings and
 * deletes nothing. What the fake holds of each settings object is not the default of any type, so a run would have a
 * reason to write each. The commands run `dist/`: build with `npx tsdown` first.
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

/** A fake tenant for one test and `run(words)` for the real CLI against it. `data` is what the tenant holds. */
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
  tenant.start = async (data = tenantData()) => {
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...data,
    });
  };
  tenant.run = (words, { realm, type = 'cloud' } = {}) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...words.split(' ').filter(Boolean),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        ...(realm ? [realm] : []),
        '--type',
        type,
      ],
      {
        cwd: tenant.home,
        encoding: 'utf8',
        timeout: 90000,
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
  /** The requests that change the tenant, as `METHOD path` without the query. */
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url.split('?')[0]}`);
  return tenant;
}

/** What a run of the safe types writes, sorted: the CORS filter of IDM, the KBA questions and the UI configuration. */
const SAFE = ['selfservice.kba', 'servletfilter/cors', 'ui/configuration'];

/** The last part of each path that was written, sorted: the object of a settings type. */
const written = (tenant) =>
  tenant
    .writes()
    .map((write) => write.replace(/^.*\/(config|environment|realm-config)\//, ''))
    .sort();

describe('a run of frodo config reset --all', () => {
  const tenant = useTenant();

  test('-d says what each settings type would change and sends nothing that changes the tenant', async () => {
    await tenant.start();

    const result = tenant.run('config reset --all -d');

    expect(result.output).toContain('Settings reset: 127.0.0.1 (cloud), realms alpha and the tenant settings');
    expect(result.output).toMatch(/^Settings kba: would reset: /m);
    expect(result.output).toMatch(/^Settings ui-config: would reset: /m);
    expect(result.output).toContain(
      'Settings authn (realm alpha): spared: guarded, add --include authn'
    );
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
  });

  test('-y writes the safe settings types only, with PUT, and deletes nothing', async () => {
    await tenant.start();

    const result = tenant.run('config reset --all -y');

    expect(result.status).toBe(0);
    expect(written(tenant)).toEqual(SAFE);
    expect(tenant.writes().every((write) => write.startsWith('PUT '))).toBe(
      true
    );
    expect(result.output).not.toMatch(/Deleted|would delete/);
    // a second run finds them at the default
    const again = tenant.run('config reset --all -y');
    expect(again.output).toContain('Settings kba: already at the default');
    expect(written(tenant)).toEqual(SAFE);
  });

  test('--include writes the guarded types that are named, and no other', async () => {
    await tenant.start();

    const result = tenant.run('config reset --all -y --include authn --include audit');

    expect(result.status).toBe(0);
    expect(written(tenant)).toEqual(['audit', 'authentication', ...SAFE]);
  });

  test('--realm-only with a guarded realm type writes that type of that realm only', async () => {
    await tenant.start(tenantData({ realms: ['/', 'alpha', 'bravo'] }));

    const result = tenant.run(
      'config reset --all -y --realm-only --include password-policy',
      { realm: 'bravo' }
    );

    expect(result.status).toBe(0);
    expect(written(tenant)).toEqual(['fieldPolicy/bravo_user']);
    expect(result.output).toContain('Settings reset: 127.0.0.1 (cloud), realms bravo');
  });

  test('--global-only writes no settings of a realm', async () => {
    await tenant.start(tenantData({ realms: ['/', 'alpha', 'bravo'] }));

    const result = tenant.run('config reset --all -y --global-only --include authn');

    expect(result.status).toBe(0);
    expect(written(tenant)).toEqual(SAFE);
    expect(result.output).toContain(
      '--include authn was given, but this run does not reach it, so it is not reset.'
    );
  });

  test('a realm without the sign-in journey refuses authn, names it, and still resets the other types: exit 1', async () => {
    const data = tenantData();
    data.journeys = { Checkout: { n2: 'ScriptedDecisionNode' } };
    await tenant.start(data);

    const result = tenant.run(
      'config reset --all -y --include authn --include audit'
    );

    expect(result.output).toContain(
      'Settings authn (realm alpha): refused, nothing was written: its default names the sign-in journey Login, which does not exist'
    );
    expect(result.status).toBe(1);
    expect(written(tenant)).toEqual(['audit', ...SAFE]);
    // a plan says the same and gives the same exit code, also where failures are allowed
    const plan = tenant.run('config reset --all -d --include authn --allow-failures');
    expect(plan.output).toContain('refused, nothing would be written');
    expect(plan.status).toBe(1);
  });

  test.each(['-y', '-d'])(
    'a disabled sign-in journey refuses authn and says that it is disabled: exit 1 (%s)',
    async (flag) => {
      const data = tenantData();
      data.journeyStore = {
        alpha: {
          trees: [{ _id: 'Login', enabled: false, nodes: {} }],
          nodes: [],
        },
      };
      await tenant.start(data);

      const result = tenant.run(`config reset --all ${flag} --include authn`);

      expect(result.output).toMatch(
        /Settings authn \(realm alpha\): refused, nothing (was|would be) written: its default names the sign-in journey Login, which is disabled/
      );
      expect(result.status).toBe(1);
      expect(written(tenant)).not.toContain('authentication');
    }
  );

  test.each([
    ['', 'Reset: no settings type is in the scope of this run'],
    [' --include authn', '--include authn was given, but this run does not reach it'],
  ])(
    '--realm-only with the root realm resets nothing on Cloud, and says why (%s)',
    async (extra, line) => {
      await tenant.start();

      const result = tenant.run(`config reset --all --realm-only -y${extra}`, {
        realm: '/',
      });

      expect(result.output).toContain('Settings reset: 127.0.0.1 (cloud), no realm');
      expect(result.output).toContain(
        'Skipped: the root realm (/) is skipped on a Cloud tenant.'
      );
      expect(result.output).toContain(line);
      expect(result.output).not.toMatch(/^Settings (?!reset)/m);
      expect(tenant.writes()).toEqual([]);
      expect(result.status).toBe(0);
    }
  );

  test('a root realm without the admin client refuses ui-config only', async () => {
    const data = tenantData();
    data.agents['/'] = { OAuth2Client: [] };
    await tenant.start(data);

    const result = tenant.run('config reset --all -y');

    expect(result.output).toContain(
      'Settings ui-config: refused, nothing was written: its default names the OAuth2 client idmAdminClient of the root realm, which does not exist'
    );
    expect(result.status).toBe(1);
    expect(written(tenant)).toEqual(['selfservice.kba', 'servletfilter/cors']);
  });
});

describe('what config reset refuses before it logs in: nothing is sent', () => {
  const tenant = useTenant();

  const refused = async (words, message, options) => {
    await tenant.start();
    const result = tenant.run(words, options);
    expect(result.output).toContain(message);
    expect(result.status).toBe(1);
    expect(tenant.requests()).toEqual([]);
  };

  test('without --all', () =>
    refused('config reset -y', "one of '-a, --all' is required to choose what to reset"));

  test('without -y and without a terminal', () =>
    refused(
      'config reset --all',
      'Refusing to reset the settings of the tenant without confirmation'
    ));

  test.each(['secrets', 'telemetry', 'kba', 'nonsense'])(
    'with --include %s',
    (name) =>
      refused(
        `config reset --all -y --include ${name}`,
        'Nothing was changed.'
      )
  );

  test('with a realm that --realm-only does not limit the run to', () =>
    refused(
      'config reset --all -y',
      "The realm 'alpha' limits nothing without --realm-only",
      { realm: 'alpha' }
    ));
});

describe('a deployment where a reset is not offered', () => {
  const tenant = useTenant();

  test.each(['forgeops', 'classic'])(
    'on %s the run is refused and nothing is changed',
    async (type) => {
      await tenant.start();

      const result = tenant.run('config reset --all -y', { type });

      expect(result.status).toBe(1);
      expect(tenant.writes()).toEqual([]);
    }
  );
});

describe('the command and its old group word', () => {
  const tenant = useTenant();

  test('-a is --all', async () => {
    await tenant.start();

    const result = tenant.run('config reset -a -d');

    expect(result.status).toBe(0);
    expect(result.output).toContain('Settings reset: ');
    expect(tenant.writes()).toEqual([]);
  });

  test('config-manager reset is the same command', async () => {
    await tenant.start();

    const result = tenant.run('config-manager reset --all -d');

    expect(result.status).toBe(0);
    expect(result.output).toContain('Settings reset: ');
    expect(tenant.writes()).toEqual([]);
  });
});
