import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { tenantData } from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo config delete` keeps the ESVs that something it leaves in place uses:
 * the real CLI against one fake Cloud tenant, with no terminal. What was kept
 * is what the fake tenant saw no delete for. The commands run `dist/`: build
 * with `npx tsdown` first.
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

/**
 * The scopes of the token of a real Cloud service account, the ones it is created with (the list of the library): there
 * is none of the admin federation, so the library refuses that read before it sends it.
 */
const SERVICE_ACCOUNT_SCOPES = [
  'fr:am:*',
  'fr:idc:analytics:*',
  'fr:idc:direct-configuration:session:*',
  'fr:autoaccess:*',
  'fr:idc:certificate:*',
  'fr:idc:content-security-policy:*',
  'fr:idc:cookie-domain:*',
  'fr:idc:custom-domain:*',
  'fr:idc:dataset:*',
  'fr:idc:esv:*',
  'fr:idc:feature:*',
  'fr:idm:*',
  'fr:iga:*',
  'fr:idc:promotion:*',
  'fr:idc:release:*',
  'fr:idc:sso-cookie:*',
  'fr:idc:proxy-connect:*',
  'fr:idc:ws:admin',
  'fr:idc:telemetry:*',
].join(' ');

/** The line that says that a place of the tenant is not looked at. */
const NOT_LOOKED_AT = 'Not looked at: the admin federation providers';

const base64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const variable = (_id, value = 'plain') => ({
  _id,
  expressionType: 'string',
  valueBase64: base64(value),
});

/**
 * The tenant of the delete, with ESVs: one that a default script names (it
 * stays), one that the e-mail provider names (a setting, it stays) whose value
 * names a third, one that only a script of the realm names (it is deleted), and
 * one that nothing names. The ESV secret store maps a secret, which the delete
 * of the secret store mappings frees.
 */
function esvTenant({ failRequests } = {}) {
  const data = tenantData();
  delete data.variables;
  return {
    ...data,
    variableStore: [
      variable('esv-by-script'),
      variable('esv-by-email', 'https://&{esv.by.value}/'),
      variable('esv-by-value'),
      variable('esv-by-deleted'),
      variable('esv-unused'),
    ],
    secrets: ['esv-mapped', 'esv-free'],
    secretStores: {
      stores: [{ _id: 'ESV', type: 'GoogleSecretManagerSecretStoreProvider' }],
      mappings: { ESV: [{ secretId: 'am.a', aliases: ['esv-mapped'] }] },
    },
    scriptStore: [
      {
        name: 'Mine',
        _id: 's-1',
        text: "systemEnv.getProperty('esv.by.deleted')",
      },
      {
        name: 'Built In',
        default: true,
        _id: 'd-1',
        text: "systemEnv.getProperty('esv.by.script')",
      },
    ],
    idmEntities: {
      ...data.idmEntities,
      'external.email': {
        _id: 'external.email',
        host: '&{esv.by.email}',
      },
    },
    ...(failRequests ? { failRequests } : {}),
  };
}

function useTenant(data, { env = {} } = {}) {
  const tenant = {};
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      tokenScope: SERVICE_ACCOUNT_SCOPES,
      ...data(),
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  tenant.run = (line) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...line.split(' ').filter(Boolean),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        '--type',
        'cloud',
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
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          FRODO_CREDENTIAL: '',
          ...env,
        },
      }
    );
    return { ...result, output: result.stdout + result.stderr };
  };
  tenant.deletedEsvs = () =>
    readRequests(tenant.record)
      .filter(
        (request) =>
          request.method === 'DELETE' &&
          /\/environment\/(variables|secrets)\//.test(request.url)
      )
      .map((request) => request.url.split('/').at(-1))
      .sort();
  tenant.changes = () =>
    readRequests(tenant.record).filter(
      (request) => !['GET', 'HEAD'].includes(request.method)
    );
  return tenant;
}

describe('the ESVs that something left in place uses', () => {
  const tenant = useTenant(() => esvTenant());

  test('a run deletes the others, keeps those, names each with what uses it, and exits 0', () => {
    const result = tenant.run('config delete --all --include secrets -y');

    // the mapping that named a secret was deleted before the secrets
    expect(tenant.deletedEsvs()).toEqual([
      'esv-by-deleted',
      'esv-free',
      'esv-mapped',
      'esv-unused',
    ]);
    expect(result.output).toContain(
      "Keeping variable 'esv-by-script': used by script 'Built In' in realm 'alpha'."
    );
    expect(result.output).toContain(
      "Keeping variable 'esv-by-email': used by the IDM configuration 'external.email'."
    );
    expect(result.output).toContain(
      "Keeping variable 'esv-by-value': used by the value of environment variable 'esv-by-email'."
    );
    expect(result.status).toBe(0);
  });

  test('a plan says the same and deletes nothing', () => {
    const result = tenant.run('config delete --all --include secrets -d');

    expect(result.output).toContain("Keeping variable 'esv-by-script'");
    expect(result.output).toContain("Keeping variable 'esv-by-email'");
    expect(result.output).toContain("Keeping variable 'esv-by-value'");
    for (const id of ['esv-unused', 'esv-by-deleted']) {
      expect(result.output).toContain(`Dry run: Deleting variable: ${id}`);
    }
    for (const id of ['esv-free', 'esv-mapped']) {
      expect(result.output).toContain(`Dry run: Deleting secret: ${id}`);
    }
    expect(result.output).not.toContain(
      'Dry run: Deleting variable: esv-by-email'
    );
    expect(tenant.deletedEsvs()).toEqual([]);
    expect(result.status).toBe(0);
  });

  test('a dynamic run leaves the secret mapping, a static one, so the secret it maps is kept', () => {
    const result = tenant.run(
      'config delete --all --dynamic --include secrets -y'
    );

    expect(tenant.deletedEsvs()).toContain('esv-free');
    expect(tenant.deletedEsvs()).not.toContain('esv-mapped');
    // the scripts, the settings and the mapping stay in a dynamic run
    expect(tenant.deletedEsvs()).not.toContain('esv-by-deleted');
    expect(result.output).toContain(
      "Keeping secret 'esv-mapped': used by the mapping 'am.a' of secret store 'ESV' in realm 'alpha'."
    );
    expect(result.status).toBe(0);
  });

  test('a run without --include secrets reads no secret and keeps the variables', () => {
    const result = tenant.run('config delete --all -y');

    expect(tenant.deletedEsvs()).toEqual(['esv-by-deleted', 'esv-unused']);
    expect(
      readRequests(tenant.record).filter((request) =>
        request.url.includes('/environment/secrets')
      )
    ).toEqual([]);
    expect(result.status).toBe(0);
  });

  test('a reset of the setting that named a variable frees it and what its value named', () => {
    const result = tenant.run(
      'config delete --all --reset --include email-provider -y'
    );

    expect(tenant.deletedEsvs()).toEqual([
      'esv-by-deleted',
      'esv-by-email',
      'esv-by-value',
      'esv-unused',
    ]);
    expect(result.output).toContain("Keeping variable 'esv-by-script'");
    expect(result.status).toBe(0);
  });

  test.each([
    ['a run with -y', 'config delete --all -y'],
    ['a plan', 'config delete --all -d'],
  ])(
    '%s of a service account says before the first step that admin federation is not looked at, reads nothing of it, and exits 0',
    (_what, line) => {
      const result = tenant.run(line);

      expect(result.output).toContain(NOT_LOOKED_AT);
      expect(result.output.indexOf(NOT_LOOKED_AT)).toBeLessThan(
        result.output.indexOf('Step 1/')
      );
      // said once, not again where the look-up runs
      expect(result.output.split(NOT_LOOKED_AT)).toHaveLength(2);
      expect(result.output).not.toContain('Not read:');
      expect(
        readRequests(tenant.record).filter((request) =>
          /\/realms\/root\/realm-config\/services\/SocialIdentityProviders/.test(
            request.url
          )
        )
      ).toEqual([]);
      expect(result.status).toBe(0);
    }
  );

  test('a static run, which deletes no ESV, reads nothing for them', () => {
    const result = tenant.run('config delete --all --static -y');

    expect(result.output).not.toContain('Looking up what uses');
    expect(result.output).not.toContain(NOT_LOOKED_AT);
    expect(tenant.deletedEsvs()).toEqual([]);
  });
});

describe('a connection that holds a user besides the service account', () => {
  const tenant = useTenant(() => esvTenant(), {
    env: { FRODO_USERNAME: 'admin', FRODO_PASSWORD: 'secret' },
  });

  test('the look-up does not log the user in for the scope that the service account lacks', () => {
    const result = tenant.run('config delete --all -y');

    expect(
      readRequests(tenant.record).filter((request) =>
        request.url.includes('/authenticate')
      )
    ).toEqual([]);
    expect(result.output).toContain(NOT_LOOKED_AT);
    expect(tenant.deletedEsvs()).toEqual(['esv-by-deleted', 'esv-unused']);
    expect(result.status).toBe(0);
  });
});

describe('something that uses an ESV cannot be read', () => {
  const tenant = useTenant(() =>
    esvTenant({
      failRequests: [{ method: 'POST', path: '/realm-config/agents/groups' }],
    })
  );

  test.each([
    ['a run', 'config delete --all -y'],
    ['with --allow-failures', 'config delete --all -y --allow-failures'],
    ['a plan', 'config delete --all -d'],
  ])(
    '%s keeps every variable, says why, deletes the rest, and exits 1',
    (_what, line) => {
      const result = tenant.run(line);

      expect(result.output).toContain(
        "Not read: the agent groups in realm 'alpha'"
      );
      expect(result.output).toContain(
        "Keeping variable 'esv-unused': it may be used by the agent groups in realm 'alpha'"
      );
      expect(tenant.deletedEsvs()).toEqual([]);
      expect(result.status).toBe(1);
    }
  );
});
