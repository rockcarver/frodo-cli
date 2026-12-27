import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { SETTINGS_ADDRESSES, tenantData } from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo config delete --all --reset`, the real CLI against the fake Cloud tenant, with no terminal. The defaults of the
 * settings types ship with the CLI, so a run returns the safe types and spares the guarded ones; the IDM CORS filter
 * (`servletfilter/cors`) is reset by the CORS step. A tenant that holds none of the objects is told so for each. The
 * commands run `dist/`: build with `npx tsdown` first.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const { IDM_CORS_FILTER_DEFAULTS } =
  await import('../../src/ops/configManager/FrConfigCorsOps.ts');

let jwk;
beforeAll(() => {
  ensureFrodoArtifact();
  jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
});

/** A fake tenant for one test (Cloud, or classic), and `run(line)` for the real CLI against it. */
function useTenant(data, { classic = false } = {}) {
  const tenant = {};
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: classic ? 'password' : 'service-account',
      ...data(),
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  tenant.run = (line, { realm } = {}) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...(Array.isArray(line) ? line : line.split(' ').filter(Boolean)),
        ...(classic ? ['-m', 'classic'] : []),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        ...(realm ? [realm] : []),
        ...(classic ? [] : ['--type', 'cloud']),
      ],
      {
        cwd: tenant.home,
        encoding: 'utf8',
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
          FRODO_USERNAME: classic ? 'admin' : '',
          FRODO_PASSWORD: classic ? 'secret' : '',
          FRODO_SA_ID: classic ? '' : 'test-account',
          FRODO_SA_JWK: classic ? '' : jwk,
          FRODO_CREDENTIAL: '',
        },
      }
    );
    return { ...result, output: result.stdout + result.stderr };
  };
  tenant.requests = () => readRequests(tenant.record);
  /** The requests that change the tenant (a POST is an action that reads: the login and the listings are POSTs). */
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => ({
        method: request.method,
        url: request.url,
        body: request.body,
      }));
  return tenant;
}

/** The IDM CORS filter as the tenant holds it: `changed` (a header list of its own), or at the defaults, with the class of the filter. */
const FILTER_CLASS = 'org.example.synthetic.CorsFilter';
const filterWith =
  (initParams, urlPatterns = ['/*']) =>
  () => {
    const data = tenantData();
    data.idmEntities['servletfilter/cors'] = {
      _id: 'servletfilter/cors',
      filterClass: FILTER_CLASS,
      initParams,
      urlPatterns,
    };
    return data;
  };
const isFilter = (write) =>
  write.url.endsWith('/openidm/config/servletfilter/cors');
/** The types whose line matches, once each, in the order of the alphabet. */
const typesOfLine = (output, line) =>
  [
    ...new Set(
      [
        ...output.matchAll(
          new RegExp(`^Settings (\\S+)(?: \\(realm \\S+\\))?: ${line}`, 'gm')
        ),
      ].map((match) => match[1])
    ),
  ].sort();
const GUARDED = [
  'access-config',
  'audit',
  'authn',
  'cookie-domains',
  'csp',
  'email-provider',
  'idm-authentication',
  'org-privileges',
  'password-policy',
];
/** The safe types that are written from a row; the CORS filter is written by its step. */
const SAFE = ['kba', 'ui-config'];

describe('--reset on a Cloud tenant whose CORS filter is not at its default', () => {
  const tenant = useTenant(
    filterWith({ allowedOrigins: 'https://synthetic.example.test' })
  );
  /** The paths of the settings objects that the run wrote, in the order of the alphabet. */
  const settingsWrites = () =>
    tenant
      .writes()
      .filter((write) =>
        SETTINGS_ADDRESSES.some((address) => address.test(write.url))
      )
      .map((write) => write.url.replace(/^.*?\/(?=openidm|environment)/, ''))
      .sort();

  test('-y writes the filter once with the defaults and keeps its class, writes the safe types once each, spares the guarded ones; exit 0', () => {
    const result = tenant.run('config delete --all -y --reset');

    expect(result.status).toBe(0);
    const puts = tenant.writes().filter(isFilter);
    expect(puts).toHaveLength(1);
    expect(puts[0].method).toBe('PUT');
    expect(JSON.parse(puts[0].body)).toEqual({
      _id: 'servletfilter/cors',
      filterClass: FILTER_CLASS,
      initParams: IDM_CORS_FILTER_DEFAULTS.initParams,
      urlPatterns: IDM_CORS_FILTER_DEFAULTS.urlPatterns,
    });
    expect(typesOfLine(result.output, 'reset: ')).toEqual(SAFE);
    expect(typesOfLine(result.output, 'spared: guarded')).toEqual(GUARDED);
    expect(typesOfLine(result.output, 'no verified default')).toEqual([
      'config-metadata',
    ]);
    // one write for each safe object of the tenant: the CSP and the password policy are guarded
    expect(settingsWrites()).toEqual([
      'openidm/config/selfservice.kba',
      'openidm/config/ui/configuration',
    ]);
    expect(result.output).toContain('Reset IDM CORS filter');
  });

  test('--include csp and --include password-policy write those too: two policies of the CSP, and the policy of the realm', () => {
    const result = tenant.run(
      'config delete --all -y --reset --include csp --include password-policy'
    );

    expect(result.status).toBe(0);
    expect(settingsWrites()).toEqual([
      'environment/content-security-policy/enforced',
      'environment/content-security-policy/report-only',
      'openidm/config/fieldPolicy/alpha_user',
      'openidm/config/selfservice.kba',
      'openidm/config/ui/configuration',
    ]);
  });

  test('-d reads the filter, says what would be reset, and sends no request that changes the tenant', () => {
    const result = tenant.run('config delete --all -d --reset');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).toMatch(
      /Resetting IDM CORS filter: initParams \(.*allowedOrigins.*\) would be set to the default values, the filter class is kept/
    );
    expect(typesOfLine(result.output, 'would reset: ')).toEqual(SAFE);
    expect(typesOfLine(result.output, 'spared: guarded')).toEqual(GUARDED);
  });

  test('without --reset the filter is not touched: the run is the run of before', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(0);
    expect(tenant.writes().filter(isFilter)).toEqual([]);
    expect(result.output).not.toContain('Settings ');
    expect(result.output).not.toMatch(
      /IDM CORS filter:|Resetting IDM|Reset IDM/
    );
  });

  test('--reset --force is accepted and resets the filter', () => {
    const result = tenant.run('config delete --all -y --reset --force');

    expect(result.status).toBe(0);
    expect(tenant.writes().filter(isFilter)).toHaveLength(1);
  });

  test('--reset with -hhh is not needed: the question names the settings objects that it overwrites (the plan)', () => {
    const plan = tenant.run('config delete --all -d --reset');

    expect(plan.output).toContain('Never touched:');
    expect(plan.output).toContain('custom domains');
    expect(plan.output).not.toContain('settings objects (');
    expect(plan.output).toMatch(
      /There is no baseline of platform defaults for a cloud deployment/
    );
  });
});

describe('--reset on a Cloud tenant whose CORS filter is at its default', () => {
  const tenant = useTenant(
    filterWith({ ...IDM_CORS_FILTER_DEFAULTS.initParams }, [
      ...IDM_CORS_FILTER_DEFAULTS.urlPatterns,
    ])
  );

  test('no write: the filter says that it is at the default, in the run and the second run; exit 0', () => {
    for (let round = 0; round < 2; round += 1) {
      const result = tenant.run('config delete --all -y --reset');

      expect(result.status).toBe(0);
      expect(result.output).toContain(
        'IDM CORS filter: already at the default values'
      );
    }
    expect(tenant.writes().filter(isFilter)).toEqual([]);
  });
});

describe('--reset on a Cloud tenant that holds no CORS filter', () => {
  const tenant = useTenant(() => {
    const data = tenantData();
    delete data.idmEntities['servletfilter/cors'];
    return data;
  });

  test('says that there is nothing to reset, writes nothing and exits 0', () => {
    const result = tenant.run('config delete --all -y --reset');

    expect(result.status).toBe(0);
    expect(result.output).toContain(
      'IDM CORS filter: not found, nothing to reset'
    );
    expect(tenant.writes().filter(isFilter)).toEqual([]);
  });
});

describe('--reset on a classic deployment', () => {
  const tenant = useTenant(() => tenantData(), { classic: true });

  test.each([['-y'], ['-d']])(
    '%s is refused after the login, before anything is written, with exit 1',
    (flag) => {
      const result = tenant.run(`config delete --all ${flag} --reset`);

      expect(result.status).toBe(1);
      expect(result.output).toContain(
        '--reset is offered on Identity Cloud only for now, and this is a classic deployment. Nothing was deleted.'
      );
      expect(tenant.writes()).toEqual([]);
      // the login happened (the refusal is after it), and nothing of the configuration was read
      expect(tenant.requests().length).toBeGreaterThan(0);
      expect(
        tenant
          .requests()
          .some((request) => request.url.includes('realm-config'))
      ).toBe(false);
    }
  );

  test('--allow-failures does not forgive it', () => {
    const result = tenant.run(
      'config delete --all -y --reset --allow-failures'
    );

    expect(result.status).toBe(1);
  });
});

describe('--include is refused before the login: zero requests', () => {
  const tenant = useTenant(() => tenantData());

  test.each([
    ['an unknown name', '--reset --include bogus', 'does not take that name'],
    [
      'the name of a safe type',
      '--reset --include ui-config',
      '--reset alone resets it',
    ],
    [
      'the content security policy without --reset',
      '--include csp',
      '--include csp needs --reset',
    ],
    [
      'the name of a safe type without --reset',
      '--include kba',
      '--reset alone resets it',
    ],
    [
      'a guarded type without --reset',
      '--include audit',
      '--include audit needs --reset',
    ],
    [
      'a guarded type, in a plan, without --reset',
      '-d --include authn',
      '--include authn needs --reset',
    ],
    [
      'the type that has no default',
      '--reset --include config-metadata',
      'no default is verified for it',
    ],
  ])('%s', (_what, words, message) => {
    const result = tenant.run(`config delete --all -y ${words}`);

    expect(result.status).toBe(1);
    expect(result.output).toContain(message);
    expect(result.output).toContain('Nothing was deleted.');
    expect(tenant.requests()).toEqual([]);
  });

  test('a guarded type with --reset is accepted: the login happens, and its line says what the reset would do', () => {
    const result = tenant.run(
      'config delete --all -d --reset --include audit --include secrets'
    );

    expect(result.status).toBe(0);
    expect(tenant.requests().length).toBeGreaterThan(0);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).toContain('Settings audit: would reset: ');
  });
});

describe('--dynamic --reset', () => {
  const tenant = useTenant(
    filterWith({ allowedOrigins: 'https://synthetic.example.test' })
  );

  test('says in one line that the settings types are static, and resets nothing', () => {
    const result = tenant.run('config delete --all -y --reset --dynamic');

    expect(result.status).toBe(0);
    expect(result.output).toContain(
      'Reset: the settings types are static configuration, and the scope leaves it out (--dynamic), so no settings type is reset.'
    );
    expect(tenant.writes().filter(isFilter)).toEqual([]);
    expect(result.output).not.toContain('Settings ');
  });
});
