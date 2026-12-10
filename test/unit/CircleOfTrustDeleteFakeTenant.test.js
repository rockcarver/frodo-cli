import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import http from 'http';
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
const OTHER_REALM = circle('bravo-circle', []);
const ALL = [MATRIX, ZION, EMPTY];
/** Circles that list no provider: a delete of all of them deletes all of them. */
const FREE = [circle('alpha-circle', []), circle('beta-circle', []), EMPTY];
const STALE_ONLY = circle('stale-only', ['gone-sp|saml2']);
/** The SAML entity providers that the circles list: both exist. */
const PROVIDERS = [
  { location: 'hosted', entityId: 'matrix-idp', config: { identityProvider: {} } },
  { location: 'remote', entityId: 'zion-sp', config: { serviceProvider: {} } },
];
/** A circle whose providers the tenant does not say: nobody can tell whether it lists any. */
const UNREADABLE = { _id: 'bare-circle', status: 'active' };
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
  /** Every request that changed an entity provider: none is ever sent by the command. */
  tenant.providerRequests = () =>
    tenant
      .requests()
      .filter(
        (request) =>
          request.url.includes('/realm-config/saml2') && request.method !== 'GET'
      );
  /** The reads of the entity providers: one, when a circle that is selected lists anything. */
  tenant.providerReads = () =>
    tenant
      .requests()
      .filter(
        (request) =>
          request.url.includes('/realm-config/saml2') && request.method === 'GET'
      ).length;
  return tenant;
}

const lines = (output) => output.split('\n').map((line) => line.trim());
const sorted = (list) => [...list].sort();

/** What a plan, a dry run and a delete of a circle that lists providers say once about what that means. */
const NOTE =
  'Deleting a circle of trust does not delete the providers it lists. Without the circle there is no federation between them through it.';
const HINT =
  'A circle of trust that lists providers that exist is kept. --force deletes one of them, named with -i, and the providers stay.';
const MATRIX_LINE =
  'circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)';

describe('saml cot delete -a, in a realm where circles list providers', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held(), samlProviders: PROVIDERS }));

  test('-a -d: names what would be deleted and what would be kept with the providers each lists, says what --force would do, sends no write, exit 1 because circles would be kept', () => {
    const result = tenant.run('saml cot delete -a -d');
    expect(result.status).toBe(1);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Dry run: Keeping ' + MATRIX_LINE,
        'Dry run: Keeping circle of trust: zion-circle (trusted providers: zion-sp)',
        'Dry run: Deleting circle of trust: empty-circle',
        HINT,
      ])
    );
    expect(result.output).not.toContain('Dry run: Deleting ' + MATRIX_LINE);
    expect(tenant.writes()).toEqual([]);
    expect(tenant.providerRequests()).toEqual([]);
  });

  test('-a -y: deletes the circle that lists no provider, keeps and names the others, exit 1 at the end, and -y does not override the guard', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([url('empty-circle')]);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Keeping ' + MATRIX_LINE,
        'Keeping circle of trust: zion-circle (trusted providers: zion-sp)',
        'Deleting circle of trust: empty-circle',
        '2 circles of trust were kept because they list providers that exist: matrix-circle, zion-circle.',
        '--allow-failures does not apply to a circle that was kept.',
      ])
    );
    expect(tenant.providerRequests()).toEqual([]);
  });

  test('-a -y --allow-failures: the same, exit 1: --allow-failures does not forgive a circle that was kept', () => {
    const result = tenant.run('saml cot delete -a -y --allow-failures');
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([url('empty-circle')]);
  });

  test('-a -y leaves the circles of another realm alone, reads the circles once and the entity providers once (one request more)', () => {
    tenant.run('saml cot delete -a -y');
    expect(tenant.providerReads()).toBe(1);
    expect(tenant.requests().map((request) => request.url).join('\n')).not.toContain(
      'bravo'
    );
    expect(
      tenant.circleRequests().filter((request) => request.startsWith('GET'))
    ).toHaveLength(1);
  });

  test('no terminal and -a without -y or -d: refused before the login, exit 1, nothing requested, the question names what would be deleted', () => {
    const result = tenant.run('saml cot delete -a');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain('all circles of trust that list no existing provider');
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

  test('-a and --force together are refused while the command line is parsed', () => {
    const result = tenant.run('saml cot delete -a --force -y');
    expect(result.status).toBe(1);
    expect(tenant.requests()).toEqual([]);
  });
});

describe('saml cot delete -a, in a realm where no circle lists a provider', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held(FREE) }));

  test('-a -d lists every circle, sends no write, exit 0, and says nothing about providers', () => {
    const result = tenant.run('saml cot delete -a -d');
    expect(result.status).toBe(0);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Dry run: Deleting circle of trust: alpha-circle',
        'Dry run: Deleting circle of trust: beta-circle',
        'Dry run: Deleting circle of trust: empty-circle',
      ])
    );
    expect(result.output).not.toContain(NOTE);
    expect(tenant.writes()).toEqual([]);
  });

  test('-a -d with --allow-failures and -a --dry-run behave the same', () => {
    expect(tenant.run('saml cot delete -a --dry-run --allow-failures').status).toBe(0);
    expect(tenant.writes()).toEqual([]);
  });

  test('-a -y deletes exactly the circles of the realm, each by its id, exit 0', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(0);
    expect(sorted(tenant.writes())).toEqual(sorted(FREE.map((one) => url(one._id))));
    expect(result.output).not.toContain('kept');
    // nothing is listed, so the entity providers are not read: no request more
    expect(tenant.providerReads()).toBe(0);
  });

  test('the realm of the connection is the realm that is deleted from', () => {
    const result = tenant.run('saml cot delete -a -y', { FRODO_REALM: 'bravo' });
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url(OTHER_REALM._id, 'bravo')]);
  });
});

describe('saml cot delete -i', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held(), samlProviders: PROVIDERS }));

  test('a circle that lists no provider is deleted by the id it was listed with, without a bracket', () => {
    const result = tenant.run('saml cot delete -i empty-circle');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url('empty-circle')]);
    expect(lines(result.output)).toContain('Deleting circle of trust: empty-circle');
  });

  test('a circle that lists providers is refused: exit 1, nothing deleted, the providers named and --force named; the same with -y and with --allow-failures', () => {
    for (const extra of ['', ' -y', ' --allow-failures', ' -y --allow-failures']) {
      const result = tenant.run('saml cot delete -i matrix-circle' + extra);
      expect(result.status).toBe(1);
      expect(result.output).toContain(
        "Circle of trust 'matrix-circle' lists providers (matrix-idp, zion-sp), so it is not deleted. --force deletes it anyway"
      );
    }
    expect(tenant.writes()).toEqual([]);
    expect(tenant.providerRequests()).toEqual([]);
  });

  test('-i -d of a circle that lists providers: says that the delete would be refused and what --force would do, exit 1, no write', () => {
    const result = tenant.run('saml cot delete -i matrix-circle -d');
    expect(result.status).toBe(1);
    expect(result.output).toContain('Dry run: the delete would be refused.');
    expect(result.output).toContain('--force deletes it anyway');
    expect(tenant.writes()).toEqual([]);
  });

  test('-i --force -y: deletes that circle and no other, names the providers it lists, says once what that means; no provider is requested', () => {
    const result = tenant.run('saml cot delete -i matrix-circle --force -y');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url('matrix-circle')]);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining(['Deleting ' + MATRIX_LINE, NOTE])
    );
    expect(tenant.providerRequests()).toEqual([]);
  });

  test('-i --force -d: shows what --force would do (the circle deleted, the providers named, the note), sends no write, exit 0', () => {
    const result = tenant.run('saml cot delete -i matrix-circle --force -d');
    expect(result.status).toBe(0);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining(['Dry run: Deleting ' + MATRIX_LINE, NOTE])
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('--force without a terminal and without -y or -d is refused before the login: exit 1, nothing requested', () => {
    const result = tenant.run('saml cot delete -i matrix-circle --force');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain("circle of trust 'matrix-circle' although it may list providers that exist");
    expect(result.output).toContain('-y/--yes');
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });

  test('--force of a circle that lists no provider deletes it all the same', () => {
    const result = tenant.run('saml cot delete -i empty-circle --force -y');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url('empty-circle')]);
  });

  test('-i -d of a circle that lists no provider shows it as deleted, sends no write, exit 0', () => {
    const result = tenant.run('saml cot delete -i empty-circle -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting circle of trust: empty-circle');
    expect(tenant.writes()).toEqual([]);
  });

  test('a circle that is not there: exit 1, named, no write; also with -d, --allow-failures and --force', () => {
    for (const extra of [
      '',
      ' -d',
      ' --allow-failures',
      ' -d --allow-failures',
      ' --force -y',
    ]) {
      const result = tenant.run(`saml cot delete -i nope${extra}`);
      expect(result.status).toBe(1);
      expect(result.output).toContain("Circle of trust 'nope' not found.");
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('the id is matched exactly: another case or a part of an id deletes nothing', () => {
    for (const typed of ['MATRIX-CIRCLE', 'matrix', 'matrix-circle%2F']) {
      expect(tenant.run(['saml', 'cot', 'delete', '-i', typed, '--force', '-y']).status).toBe(1);
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('an empty id is refused while the command line is parsed: exit 1, nothing requested', () => {
    const result = tenant.run(['saml', 'cot', 'delete', '-i', '']);
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'The value must not be empty or blank: an empty value never selects all objects, so use -a to select all.'
    );
    expect(tenant.requests()).toEqual([]);
  });

  test('an id of blanks is refused the same way and never selects all: exit 1, nothing requested', () => {
    const result = tenant.run(['saml', 'cot', 'delete', '-i', '  ']);
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'The value must not be empty or blank: an empty value never selects all objects, so use -a to select all.'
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

describe('saml cot delete: only a provider that exists counts', () => {
  const STALE = circle('stale-circle', ['gone-sp|saml2']);
  const MIXED = circle('mixed-circle', ['matrix-idp|saml2', 'gone-sp|saml2']);
  const tenant = useTenant(() => ({
    circlesOfTrust: held([STALE, MIXED, EMPTY]),
    samlProviders: PROVIDERS,
  }));

  test('-a -y deletes the circle that lists only a provider that does not exist, and the empty one; keeps the one that also lists a provider that exists; exit 1', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(1);
    expect(sorted(tenant.writes())).toEqual(
      sorted([url('empty-circle'), url('stale-circle')])
    );
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Keeping circle of trust: mixed-circle (trusted providers: matrix-idp; trusted providers that do not exist: gone-sp)',
        'Deleting circle of trust: stale-circle (trusted providers that do not exist: gone-sp)',
        '1 circle of trust was kept because it lists providers that exist: mixed-circle.',
      ])
    );
    expect(result.output).not.toContain(NOTE);
    expect(tenant.providerReads()).toBe(1);
    expect(tenant.providerRequests()).toEqual([]);
  });

  test('-i of the dangling one is deleted without --force; -i of the mixed one is refused with the provider that exists named, and --force deletes it', () => {
    expect(tenant.run('saml cot delete -i stale-circle').status).toBe(0);
    expect(tenant.writes()).toEqual([url('stale-circle')]);
    const refused = tenant.run('saml cot delete -i mixed-circle');
    expect(refused.status).toBe(1);
    expect(refused.output).toContain(
      "Circle of trust 'mixed-circle' lists providers (matrix-idp), so it is not deleted."
    );
    expect(tenant.writes()).toEqual([url('stale-circle')]);
    const forced = tenant.run('saml cot delete -i mixed-circle --force -y');
    expect(forced.status).toBe(0);
    expect(tenant.writes()).toEqual([url('stale-circle'), url('mixed-circle')]);
    expect(forced.output).toContain(NOTE);
  });

  test('-a -d shows the dangling one as deleted and the mixed one as kept, sends no write, exit 1', () => {
    const result = tenant.run('saml cot delete -a -d');
    expect(result.status).toBe(1);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Dry run: Deleting circle of trust: stale-circle (trusted providers that do not exist: gone-sp)',
        'Dry run: Keeping circle of trust: mixed-circle (trusted providers: matrix-idp; trusted providers that do not exist: gone-sp)',
      ])
    );
    expect(tenant.writes()).toEqual([]);
  });
});

describe('saml cot delete when the entity providers cannot be read', () => {
  const tenant = useTenant(() => ({
    circlesOfTrust: held([STALE_ONLY, MATRIX, EMPTY]),
    samlProviders: PROVIDERS,
    failRequests: [{ method: 'GET', path: '/realm-config/saml2' }],
  }));

  test.each([
    ['saml cot delete -a -y'],
    ['saml cot delete -a -y --allow-failures'],
    ['saml cot delete -a -d'],
    ['saml cot delete -i matrix-circle'],
    ['saml cot delete -i matrix-circle --force -y'],
    ['saml cot delete -i stale-only -y'],
    ['saml cot delete -i stale-only --force -d'],
  ])('%s: exit 1, no circle is touched, with or without --force and --allow-failures', (line) => {
    const result = tenant.run(line);
    expect(result.status).toBe(1);
    expect(result.output).toContain('Error reading SAML entity providers');
    expect(result.output).toContain(
      'No circle of trust is deleted: it is not known which of the providers that the circles list exist.'
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('a circle that lists nothing is still deleted: nothing was needed from the entity providers', () => {
    const result = tenant.run('saml cot delete -i empty-circle');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url('empty-circle')]);
    expect(tenant.providerReads()).toBe(0);
  });
});

describe('saml cot delete when the realm lists no entity provider', () => {
  const EXISTS = circle('c-exist', ['matrix-idp|saml2', 'zion-sp|saml2']);
  const MIX = circle('c-mix', ['matrix-idp|saml2', 'gone-sp|saml2']);
  const DANGLING = circle('c-dangling', ['gone-sp|saml2']);
  const FREE_ONE = circle('c-free', []);
  const NOT_AVAILABLE = 'This operation is not available in PingOne Advanced Identity Cloud.';

  describe('and says so: there is no entity provider at all', () => {
    const tenant = useTenant(() => ({
      circlesOfTrust: held([EXISTS, MIX, DANGLING, FREE_ONE]),
      samlProviders: [],
    }));

    test('every entry is dangling, and the circles are deleted without --force', () => {
      const result = tenant.run('saml cot delete -a -y');
      expect(result.status).toBe(0);
      expect(sorted(tenant.writes())).toEqual(
        sorted(['c-exist', 'c-mix', 'c-dangling', 'c-free'].map((id) => url(id)))
      );
      // one read of the entity providers, and no other question about them
      expect(tenant.providerReads()).toBe(1);
      expect(lines(result.output)).toEqual(
        expect.arrayContaining([
          'Deleting circle of trust: c-exist (trusted providers that do not exist: matrix-idp, zion-sp)',
        ])
      );
    });
  });

  describe('and says that SAML is not available (403 with the text of the platform, which the library refuses with a code of its own)', () => {
    const tenant = useTenant(() => ({
      circlesOfTrust: held([EXISTS, MIX, DANGLING, FREE_ONE]),
      samlProviders: PROVIDERS,
      answerRequests: [
        {
          method: 'GET',
          path: '/realm-config/saml2',
          status: 403,
          body: { code: 403, reason: 'Forbidden', message: NOT_AVAILABLE },
        },
      ],
    }));

    test.each([
      ['saml cot delete -i c-exist'],
      ['saml cot delete -i c-exist -y'],
      ['saml cot delete -i c-exist -d'],
      ['saml cot delete -i c-exist --force -y'],
      ['saml cot delete -i c-exist --force -d'],
      ['saml cot delete -i c-dangling'],
      ['saml cot delete -i c-dangling --force -y'],
      ['saml cot delete -a -y'],
      ['saml cot delete -a -y --allow-failures'],
      ['saml cot delete -a -d'],
    ])('%s: exit 1, no circle that lists anything is touched, and the output says why', (line) => {
      const result = tenant.run(line);
      expect(result.status).toBe(1);
      expect(result.output).toContain('Error reading SAML entity providers');
      expect(result.output).toContain(NOT_AVAILABLE);
      expect(result.output).toContain(
        'No circle of trust is deleted: it is not known which of the providers that the circles list exist.'
      );
      expect(tenant.writes()).toEqual([]);
    });

    test('a circle that lists nothing is still deleted: nothing was needed from the entity providers', () => {
      const result = tenant.run('saml cot delete -i c-free');
      expect(result.status).toBe(0);
      expect(tenant.writes()).toEqual([url('c-free')]);
      expect(tenant.providerReads()).toBe(0);
    });
  });
});

describe('saml cot delete when the realm answers the read of the entity providers with something that is not a page of providers', () => {
  const EXISTS = circle('c-exist', ['matrix-idp|saml2', 'zion-sp|saml2']);
  const DANGLING = circle('c-dangling', ['gone-sp|saml2']);
  // the store holds the providers: only the answer to the read is changed
  const SHAPES = [
    ['an empty body', { status: 200, text: '' }],
    ['an HTML page', { status: 200, text: '<html><body>ok</body></html>' }],
    ['an empty object', { status: 200, body: {} }],
    ['an object that is not a page', { status: 200, body: { nope: true } }],
    ['a page whose result is null', { status: 200, body: { result: null, resultCount: 0 } }],
    ['a page that was cut', { status: 200, body: { result: [], resultCount: 0, pagedResultsCookie: 'more' } }],
    ['a 204 without a body', { status: 204, text: '' }],
    ['a 403 without the text of the platform', { status: 403, body: { code: 403, reason: 'Forbidden', message: 'Forbidden' } }],
    ['a 404', { status: 404, body: { code: 404, reason: 'Not Found', message: 'Not Found' } }],
    ['a 500', { status: 500, body: { code: 500, reason: 'Internal Server Error', message: 'boom' } }],
  ];

  describe.each(SHAPES)('%s', (_name, answer) => {
    const tenant = useTenant(() => ({
      circlesOfTrust: held([EXISTS, DANGLING, circle('c-free', [])]),
      samlProviders: PROVIDERS,
      answerRequests: [{ method: 'GET', path: 'saml2?_queryFilter=true', ...answer }],
    }));

    test.each([
      ['saml cot delete -i c-exist'],
      ['saml cot delete -i c-exist -d'],
      ['saml cot delete -i c-exist --force -y'],
      ['saml cot delete -i c-dangling'],
      ['saml cot delete -a -y'],
      ['saml cot delete -a -y --allow-failures'],
      ['saml cot delete -a -d'],
    ])('%s: exit 1, no circle is touched, and the realm is read once', (line) => {
      const result = tenant.run(line);
      expect(result.status).toBe(1);
      expect(result.output).toContain('Error reading SAML entity providers');
      expect(result.output).toContain(
        'No circle of trust is deleted: it is not known which of the providers that the circles list exist.'
      );
      expect(tenant.writes()).toEqual([]);
      expect(tenant.providerReads()).toBe(1);
    });
  });
});

describe('saml cot delete compares entity ids with their blanks', () => {
  const tenant = useTenant(() => ({
    circlesOfTrust: held([
      circle('a-circle', ['matrix-idp |saml2']),
      circle('b-circle', ['blank-id |saml2']),
    ]),
    samlProviders: [
      { location: 'hosted', entityId: 'matrix-idp', config: { identityProvider: {} } },
      { location: 'hosted', entityId: 'blank-id ', config: { identityProvider: {} } },
    ],
  }));

  test('an entry that differs from an entity provider by a blank is another provider that does not exist; one that equals it, blank included, exists', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([url('a-circle')]);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Deleting circle of trust: a-circle (trusted providers that do not exist: matrix-idp )',
      ])
    );
  });
});

describe('saml cot delete of a circle whose providers the tenant does not say', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held([UNREADABLE, EMPTY]) }));

  test.each([
    ['saml cot delete -i bare-circle'],
    ['saml cot delete -i bare-circle -y'],
    ['saml cot delete -i bare-circle --force -y'],
    ['saml cot delete -i bare-circle --force -d'],
    ['saml cot delete -i bare-circle -d'],
    ['saml cot delete -i bare-circle --force -y --allow-failures'],
  ])('%s: refused, exit 1, nothing deleted, and --force does not change that', (line) => {
    const result = tenant.run(line);
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "Circle of trust 'bare-circle' is not deleted: the providers it lists cannot be read, so it is not known whether it lists any. --force does not change that."
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('-a -y deletes the circle that lists no provider, keeps the one whose providers cannot be read, names it, exit 1', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([url('empty-circle')]);
    expect(lines(result.output)).toEqual(
      expect.arrayContaining([
        'Keeping circle of trust: bare-circle (its providers cannot be read)',
        '1 circle of trust was kept because the providers it lists cannot be read: bare-circle.',
      ])
    );
  });
});

describe('saml cot delete of a circle whose id has capital letters', () => {
  const MIXED = circle('Zion-Circle-Of-TRUST', []);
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
    circlesOfTrust: held(FREE),
    failRequests: [{ method: 'DELETE', path: `${CIRCLES}/beta-circle` }],
  }));

  test('-a: the other circles are deleted, the summary names the one that failed, exit 1', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(1);
    expect(sorted(tenant.writes())).toEqual(sorted(FREE.map((one) => url(one._id))));
    expect(result.output).toContain('1 of 3 circles of trust failed');
    expect(result.output).toContain('beta-circle');
    expect(result.output).toContain('Deleting circle of trust: alpha-circle');
    expect(result.output).toContain('Deleting circle of trust: empty-circle');
  });

  test('--allow-failures keeps the exit code at 0 and still names the failure', () => {
    const result = tenant.run('saml cot delete -a -y --allow-failures');
    expect(result.status).toBe(0);
    expect(result.output).toContain('1 of 3 circles of trust failed');
    expect(result.output).toContain('--allow-failures');
  });

  test('-i of the failing circle: exit 1, and 0 with --allow-failures', () => {
    expect(tenant.run('saml cot delete -i beta-circle').status).toBe(1);
    expect(tenant.run('saml cot delete -i beta-circle --allow-failures').status).toBe(0);
  });
});

describe('saml cot delete -a: a listed id that is not a plain name is a failed circle, and nothing outside the circles collection is requested for it', () => {
  // the circle `a` lists a provider that exists, so it is kept; the others list nothing, so they would be deleted
  const ODD = [
    circle('a', ['matrix-idp|saml2']),
    circle('a?b', []),
    circle('a%zz', []),
    circle(' x', []),
    circle('a/b', []),
    circle('plain', []),
  ];
  const REFUSALS = ['a?b', 'a%zz', ' x', 'a/b'].map(
    (id) => `Circle of trust '${id}' is listed with an id that is not a plain name`
  );
  const tenant = useTenant(() => ({ circlesOfTrust: held(ODD), samlProviders: PROVIDERS }));
  /** The requests that name a circle by its id, as `METHOD url`: the collection itself is not among them. */
  const byId = () =>
    tenant
      .requests()
      .filter((request) => request.url.includes(`${CIRCLES}/`))
      .map((request) => `${request.method} ${request.url}`);

  test('-a -y: only the plain name is deleted, the four others are refused and named, the circle that lists a provider that exists is kept and stays, exit 1', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(1);
    // not one request names a circle but the delete of the plain one: `a?b` was not sent as `a` with a query, `a/b` was not a path below another circle
    expect(byId()).toEqual([url('plain')]);
    expect(tenant.writes()).toEqual([url('plain')]);
    for (const refusal of REFUSALS) expect(result.output).toContain(refusal);
    expect(result.output).toContain('4 of 5 circles of trust failed');
    expect(result.output).toContain('its id is not a plain name');
    expect(result.output).toContain('Keeping circle of trust: a (trusted providers: matrix-idp)');
    expect(result.output).toContain('Deleting circle of trust: plain');
    expect(result.output).not.toContain('Deleting circle of trust: a?b');
    expect(tenant.providerRequests()).toEqual([]);
    // the circle `a` is still there: nothing that was sent reached it
    const again = tenant.run('saml cot delete -a -d');
    expect(again.output).toContain('Dry run: Keeping circle of trust: a (trusted providers: matrix-idp)');
    expect(again.output).not.toContain('Dry run: Deleting circle of trust: plain');
  });

  test('-a -y --allow-failures: the same, and exit 1 still, because a circle was kept', () => {
    const result = tenant.run('saml cot delete -a -y --allow-failures');
    expect(result.status).toBe(1);
    expect(byId()).toEqual([url('plain')]);
    expect(result.output).not.toContain('The exit code stays 0');
  });

  test('-a -d: says the same as the run, sends no write and not one request by id, exit 1', () => {
    const result = tenant.run('saml cot delete -a -d');
    expect(result.status).toBe(1);
    expect(byId()).toEqual([]);
    expect(tenant.writes()).toEqual([]);
    for (const refusal of REFUSALS) expect(result.output).toContain(refusal);
    expect(result.output).toContain('Dry run: Deleting circle of trust: plain');
    expect(result.output).not.toContain('Dry run: Deleting circle of trust: a?b');
    expect(result.output).toContain('4 of 5 circles of trust failed');
  });

  test('-i of such an id is refused while the command line is parsed: exit 1, nothing requested', () => {
    for (const id of ['a?b', 'a%zz', ' x', 'a/b']) {
      const result = tenant.run(['saml', 'cot', 'delete', '-i', id, '-y']);
      expect(result.status).toBe(1);
      expect(tenant.requests()).toEqual([]);
    }
  });
});

describe('saml cot delete -a: a circle that the tenant lists with an id that is no text', () => {
  const tenant = useTenant(() => ({
    circlesOfTrust: held([circle(7, []), circle(null, []), circle('plain', [])]),
  }));

  test('is a failed circle too: the run does not end, nothing is requested for it, the plain one is deleted, exit 1', () => {
    const result = tenant.run('saml cot delete -a -y');
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([url('plain')]);
    expect(result.output).toContain("Circle of trust '7' is listed with an id that is not a plain name");
    expect(result.output).toContain("Circle of trust 'null' is listed with an id that is not a plain name");
    expect(result.output).toContain('2 of 3 circles of trust failed');
    expect(result.output).not.toContain('TypeError');
  });
});

describe('saml cot delete -a: a failed circle that nothing else holds back', () => {
  const FREE_ODD = [circle('a?b', []), circle('plain', [])];
  const tenant = useTenant(() => ({ circlesOfTrust: held(FREE_ODD), samlProviders: PROVIDERS }));

  test('exit 1, and the plain name is deleted', () => {
    const failed = tenant.run('saml cot delete -a -y');
    expect(failed.status).toBe(1);
    expect(tenant.writes()).toEqual([url('plain')]);
    expect(failed.output).toContain('1 of 2 circles of trust failed');
  });

  test('--allow-failures: exit 0, the refused circle is still named, and no request names it', () => {
    const result = tenant.run('saml cot delete -a -y --allow-failures');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([url('plain')]);
    expect(result.output).toContain("Circle of trust 'a?b' is listed with an id that is not a plain name");
    expect(result.output).toContain('1 of 2 circles of trust failed');
    expect(result.output).toContain('The exit code stays 0 because --allow-failures was given.');
  });
});

describe('the fake tenant answers a circle id that cannot be decoded with 400 and goes on serving', () => {
  const tenant = useTenant(() => ({ circlesOfTrust: held([circle('a', [])]) }));
  /** A GET with the path exactly as given (no normalisation), answered with its status. */
  const get = (path) =>
    new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: tenant.fake.port, path }, (response) => {
          response.resume();
          response.on('end', () => resolve(response.statusCode));
        })
        .on('error', reject);
    });
  const base = '/am/json/realms/root/realms/alpha/realm-config/federation/circlesoftrust';

  test.each([['a%zz'], ['a%'], ['%'], ['%e0%a4%a']])('%s: 400, and the next request is answered', async (id) => {
    expect(await get(`${base}/${id}`)).toBe(400);
    expect(await get(`${base}/a`)).toBe(200);
    expect(await get(`${base}/b`)).toBe(404);
  });

  test('a realm that cannot be decoded is answered the same way', async () => {
    expect(await get('/am/json/realms/root/realms/al%zz/realm-config/federation/circlesoftrust/a')).toBe(400);
    expect(await get(`${base}/a`)).toBe(200);
  });
});

describe('saml cot delete when the circles cannot be read', () => {
  const tenant = useTenant(() => ({
    circlesOfTrust: held(),
    samlProviders: PROVIDERS,
    failRequests: [{ method: 'GET', path: CIRCLES }],
  }));

  test.each([
    [['saml', 'cot', 'delete', '-a', '-y']],
    [['saml', 'cot', 'delete', '-a', '-y', '--allow-failures']],
    [['saml', 'cot', 'delete', '-a', '-d']],
    [['saml', 'cot', 'delete', '-i', 'matrix-circle']],
    [['saml', 'cot', 'delete', '-i', 'matrix-circle', '--force', '-y']],
  ])('%j: exit 1, nothing deleted, whatever --allow-failures and --force say', (words) => {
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
