import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo saml cot delete`, the real CLI against a fake tenant that records every
 * request, with no terminal (a command that can delete more than the one object
 * it names asks first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md; a command that runs many operations runs them all,
 * then fails if any failed: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; code sets the exit code and returns instead of
 * exiting: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md). The command has no recording: nothing here ran on a tenant, so
 * what a command line reached is what the fake saw.
 *
 * The fake tenant serves and deletes every circle of trust of a realm alike,
 * whatever providers it lists, and does not touch the SAML entity providers: a
 * DELETE in the request log is what the CLI sent, and the tests assert that
 * the CLI sent one for the circles it was asked to delete, in the realm it was
 * asked about, and for no provider.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const REFUSED = 'Refusing to delete';
const CIRCLES = '/realm-config/federation/circlesoftrust';

const circle = (_id, trustedProviders, status = 'active') => ({
  _id,
  status,
  trustedProviders,
});
const MATRIX = circle('matrix-circle', ['matrix-idp|saml2', 'zion-sp|saml2']);
const ZION = circle('zion-circle', ['zion-sp|saml2']);
const EMPTY = circle('empty-circle', [], 'inactive');
const OTHER_REALM = circle('bravo-circle', ['bravo-idp|saml2']);
const ALL = [MATRIX, ZION, EMPTY];
/** What a tenant holds: realm alpha, which the command works in, and realm bravo, which it must leave alone. */
const held = (alpha = ALL) => ({
  alpha: alpha.map((one) => ({ ...one })),
  bravo: [{ ...OTHER_REALM }],
});

/** The DELETE of a circle of realm alpha, as the request log shows it. */
const url = (id, realm = 'alpha') =>
  `DELETE /am/json/realms/root/realms/${realm}${CIRCLES}/${id}`;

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
 * A fake tenant for a group of tests; `tenant.run('saml cot delete -a -d')` runs
 * the built CLI against it with a service account and no terminal (a list of
 * words instead of a line says an empty word too).
 * @param {() => object} options what the fake tenant holds (`startFakeAm`), called for every test, because a delete changes it
 */
function useTenant(options) {
  const tenant = {};
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...options(),
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  tenant.run = (line, env = {}) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...(Array.isArray(line) ? line : line.split(' ').filter(Boolean)),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        '--type',
        'cloud',
      ],
      {
        cwd: tenant.home,
        input: '',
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
  tenant.requests = () => readRequests(tenant.record);
  /** The requests that change the tenant, as `METHOD url`. */
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH', 'POST'].includes(request.method))
      .filter((request) => request.url.includes('/realm-config/'))
      .map((request) => `${request.method} ${request.url}`);
  /** The requests of the circles of trust, as `METHOD url`. */
  tenant.circleRequests = () =>
    tenant
      .requests()
      .filter((request) => request.url.includes(CIRCLES))
      .map((request) => `${request.method} ${request.url.split('?')[0]}`);
  /** Every request that touched an entity provider. */
  tenant.providerRequests = () =>
    tenant.requests().filter((request) => request.url.includes('/realm-config/saml2'));
  return tenant;
}

const lines = (output) => output.split('\n').map((line) => line.trim());
const sorted = (list) => [...list].sort();

describe('saml cot delete -a', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held() }));

  test('-a -d: names every circle and the providers it lists, says what that means, and sends no write', () => {
    const result = tenant.run('saml cot delete -a -d');
    expect(result.status).toBe(0);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Dry run: Deleting circle of trust: empty-circle',
        'Dry run: Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
        'Dry run: Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
        'Deleting a circle of trust does not delete the providers it lists. Without the circle there is no federation between them through it.',
      ])
    );
    expect(tenant.writes()).toEqual([]);
    expect(tenant.providerRequests()).toEqual([]);
  });

  test('-a -y: deletes exactly the circles of the realm, each by its id, and no provider', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(0);
    expect(sorted(tenant.writes())).toEqual(
      sorted(ALL.map((one) => url(one._id)))
    );
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Deleting circle of trust: empty-circle',
        'Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
        'Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
      ])
    );
    expect(tenant.providerRequests()).toEqual([]);
  });

  test('-a -y leaves the circles of another realm alone and reads the circles once', () => {
    tenant.run('saml cot delete -a -y');
    expect(tenant.requests().map((request) => request.url).join('\n')).not.toContain(
      'bravo'
    );
    expect(
      tenant.circleRequests().filter((request) => request.startsWith('GET'))
    ).toHaveLength(1);
  });

  test('-a -d with --allow-failures and -a --dry-run behave the same', () => {
    expect(tenant.run('saml cot delete -a --dry-run --allow-failures').status).toBe(0);
    expect(tenant.writes()).toEqual([]);
  });

  test('no terminal and -a without -y or -d: refused before the login, exit 1, nothing requested', () => {
    const result = tenant.run('saml cot delete -a');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain('-y/--yes');
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });

  test('-a with --allow-failures and no -y is refused as well', () => {
    const result = tenant.run('saml cot delete -a --allow-failures');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(tenant.requests()).toEqual([]);
  });

  test('the realm of the connection is the realm that is deleted from', () => {
    const result = tenant.run('saml cot delete -a -y', { FRODO_REALM: 'bravo' });
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url(OTHER_REALM._id, 'bravo')]);
  });
});

describe('saml cot delete -i', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held() }));

  test('deletes that circle and no other, by the id it was listed with, and says which providers it lists', () => {
    const result = tenant.run('saml cot delete -i matrix-circle');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url('matrix-circle')]);
    expect(result.output).toContain(
      'Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)'
    );
    expect(tenant.providerRequests()).toEqual([]);
  });

  test('a circle that lists no provider is deleted without a bracket', () => {
    const result = tenant.run('saml cot delete -i empty-circle');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url('empty-circle')]);
    expect(lines(result.output)).toContain('Deleting circle of trust: empty-circle');
  });

  test('-i -d: shows the circle and the providers, sends no write, exit 0', () => {
    const result = tenant.run('saml cot delete -i matrix-circle -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain(
      'Dry run: Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)'
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('a circle that is not there: exit 1, named, no write; also with -d and with --allow-failures', () => {
    for (const extra of ['', ' -d', ' --allow-failures', ' -d --allow-failures']) {
      const result = tenant.run(`saml cot delete -i nope${extra}`);
      expect(result.status).toBe(1);
      expect(result.output).toContain("Circle of trust 'nope' not found.");
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('the id is matched exactly: another case or a part of an id deletes nothing', () => {
    for (const typed of ['MATRIX-CIRCLE', 'matrix', 'matrix-circle%2F']) {
      expect(tenant.run(['saml', 'cot', 'delete', '-i', typed]).status).toBe(1);
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('an empty id is refused while the command line is parsed: exit 1, nothing requested', () => {
    const result = tenant.run(['saml', 'cot', 'delete', '-i', '']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('An empty value never selects all objects');
    expect(tenant.requests()).toEqual([]);
  });

  test('an id of blanks never selects all: exit 1, nothing requested', () => {
    const result = tenant.run(['saml', 'cot', 'delete', '-i', '  ']);
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'The circle of trust id (-i) must not be empty. To delete all circles of trust, use -a.'
    );
    expect(tenant.requests()).toEqual([]);
  });

  test('-i and -a together are refused', () => {
    const result = tenant.run('saml cot delete -i matrix-circle -a -y');
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });

  test('neither -i nor -a without a terminal: exit 1, nothing deleted', () => {
    const result = tenant.run('saml cot delete');
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });
});

describe('saml cot delete of a circle whose id has capital letters', () => {
  const MIXED = circle('Zion-Circle-Of-TRUST', ['zion-sp|saml2']);
  const tenant = useTenant(() => ({ circlesOfTrust: held([MIXED]) }));

  test('-i deletes it by the id the tenant listed, in its letter case', () => {
    expect(tenant.run('saml cot delete -i Zion-Circle-Of-TRUST').status).toBe(0);
    expect(tenant.writes()).toEqual([url('Zion-Circle-Of-TRUST')]);
  });

  test('-a -y deletes it by the id the tenant listed, in its letter case', () => {
    expect(tenant.run('saml cot delete -a -y').status).toBe(0);
    expect(tenant.writes()).toEqual([url('Zion-Circle-Of-TRUST')]);
  });
});

describe('saml cot delete when a delete fails', () => {
  const tenant = useTenant(() => ({
    circlesOfTrust: held(),
    failRequests: [{ method: 'DELETE', path: `${CIRCLES}/matrix-circle` }],
  }));

  test('-a: the other circles are deleted, the summary names the one that failed, exit 1', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(1);
    expect(sorted(tenant.writes())).toEqual(
      sorted(ALL.map((one) => url(one._id)))
    );
    expect(result.output).toContain('1 of 3 circles of trust failed');
    expect(result.output).toContain('matrix-circle');
    expect(result.output).toContain('Deleting circle of trust: zion-circle');
    expect(result.output).toContain('Deleting circle of trust: empty-circle');
  });

  test('--allow-failures keeps the exit code at 0 and still names the failure', () => {
    const result = tenant.run('saml cot delete -a -y --allow-failures');
    expect(result.status).toBe(0);
    expect(result.output).toContain('1 of 3 circles of trust failed');
    expect(result.output).toContain('--allow-failures');
  });

  test('-i of the failing circle: exit 1, and 0 with --allow-failures', () => {
    expect(tenant.run('saml cot delete -i matrix-circle').status).toBe(1);
    expect(tenant.run('saml cot delete -i matrix-circle --allow-failures').status).toBe(0);
  });
});

describe('saml cot delete when the circles cannot be read', () => {
  const tenant = useTenant(() => ({
    circlesOfTrust: held(),
    failRequests: [{ method: 'GET', path: CIRCLES }],
  }));

  test.each([
    [['saml', 'cot', 'delete', '-a', '-y']],
    [['saml', 'cot', 'delete', '-a', '-y', '--allow-failures']],
    [['saml', 'cot', 'delete', '-a', '-d']],
    [['saml', 'cot', 'delete', '-i', 'matrix-circle']],
  ])('%j: exit 1, nothing deleted, whatever --allow-failures says', (words) => {
    const result = tenant.run(words);
    expect(result.status).toBe(1);
    expect(result.output).toContain('Error reading circles of trust');
    expect(tenant.writes()).toEqual([]);
  });
});

describe('saml cot delete -a on a realm without circles of trust', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held([]) }));

  test('exit 0 with the message, nothing deleted; also as a dry run', () => {
    for (const extra of ['-y', '-d']) {
      const result = tenant.run(`saml cot delete -a ${extra}`);
      expect(result.status).toBe(0);
      expect(result.output).toContain('No circles of trust found to delete.');
    }
    expect(tenant.writes()).toEqual([]);
  });
});

describe('the usage examples of saml cot delete', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held() }));

  test('the dry run of -a, as the help writes it, runs and deletes nothing', () => {
    const result = tenant.run('saml cot delete -a -d');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
  });
});
