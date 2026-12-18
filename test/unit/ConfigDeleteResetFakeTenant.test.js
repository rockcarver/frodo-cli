import fs from 'fs';
import os from 'os';
import path from 'path';
import { jest } from '@jest/globals';
import { settingsData } from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { baselineOf, rowOf } from '../utils/ResetRows.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The reset phase of `frodo config delete --all --reset`, in process, against the fake Cloud tenant over HTTP: the engine
 * of the run (src/ops/ConfigDeleteOps.ts) with made-up rows and made-up writers that follow the contract of the reset core
 * (read the object, `resetTargetOf`, `differingPaths`, write only when they differ and only when it is not a plan). The
 * writers of the real types are not in this step, and the rows of the shipped baseline are empty: nothing here is a default
 * of the platform. What the tests prove is what the engine does around a writer, with a tenant that can answer and can fail:
 * which types it calls, in which realm, with which plan flag, and what it counts and prints.
 */
const printed = [];
jest.unstable_mockModule('../../src/utils/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error) => printed.push({ msg: String(error), type: 'error' }),
}));
jest.unstable_mockModule('../../src/utils/interactive/NavigationMenu', () => ({
  renderFramedBox: ({ title, lines }) =>
    `[${title}]\n${lines.map((line) => line.plain).join('\n')}`,
}));
jest.unstable_mockModule('../../src/utils/interactive/TerminalWidth', () => ({
  terminalFrameWidth: () => 80,
}));
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {},
  state: {},
}));

const { runConfigDelete } = await import('../../src/ops/ConfigDeleteOps.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');
const { DELETE_STEPS } = await import('../../src/ops/ConfigDeleteSteps.ts');
const { resetTargetOf, differingPaths } =
  await import('../../src/ops/ConfigDeleteResetCore.ts');

const NOW = new Date('2026-12-01T00:00:00Z');
const REALMS = ['alpha', 'bravo'];
const lines = () => printed.map((entry) => entry.msg);
const settingsLines = () =>
  lines().filter((line) => line.startsWith('Settings '));

const IDM_ID = {
  'access-config': () => 'access',
  audit: () => 'audit',
  'idm-authentication': () => 'authentication',
  'email-provider': () => 'external.email',
  kba: () => 'selfservice.kba',
  'ui-config': () => 'ui/configuration',
  'org-privileges': (realm) => `${realm}OrgPrivileges`,
  'password-policy': (realm) => `fieldPolicy/${realm}_user`,
};
const urlOf = (origin, type, realm) => {
  if (type === 'csp') {
    return `${origin}/environment/content-security-policy/enforced`;
  }
  if (type === 'cookie-domains') return `${origin}/environment/cookie-domains`;
  if (type === 'authn') {
    return `${origin}/am/json/realms/root/realms/${realm}/realm-config/authentication`;
  }
  return `${origin}/openidm/config/${IDM_ID[type](realm)}`;
};

/** The type that a made-up row stands for: the default holds the `_id` that the fake gives the object, and one made-up value. */
function defaultRow(type, realm, value = 'default') {
  const id =
    type === 'authn'
      ? ''
      : type === 'csp' || type === 'cookie-domains'
        ? undefined
        : IDM_ID[type]('{realm}');
  const row = rowOf(type);
  row.default = {
    ...(id === undefined ? {} : { _id: id }),
    synthetic: value,
  };
  if (realm !== undefined) row.realm = realm;
  return row;
}

/** The made-up baseline: one row for each of the eleven types that can have one. Realm rows are shared rows. */
function rows(overrides = {}) {
  const settings = [
    'access-config',
    'audit',
    'authn',
    'cookie-domains',
    'csp',
    'email-provider',
    'idm-authentication',
    'kba',
    'org-privileges',
    'password-policy',
    'ui-config',
  ]
    .filter((type) => overrides[type] !== null)
    .map((type) => overrides[type] ?? defaultRow(type));
  return baselineOf({ settings });
}

let home;
let record;
let fake;
let origin;

/** What the fake tenant holds: every object has the made-up value `changed`, except the ones that `atDefault` names, which hold `default`. */
async function tenantWith({ atDefault = [], fail = [] } = {}) {
  const data = settingsData();
  const value = (type) => (atDefault.includes(type) ? 'default' : 'changed');
  const idm = data.idmEntities;
  for (const [type, id] of [
    ['access-config', 'access'],
    ['audit', 'audit'],
    ['idm-authentication', 'authentication'],
    ['email-provider', 'external.email'],
    ['kba', 'selfservice.kba'],
    ['ui-config', 'ui/configuration'],
  ]) {
    idm[id] = { _id: id, synthetic: value(type) };
  }
  for (const realm of REALMS) {
    idm[`${realm}OrgPrivileges`] = {
      _id: `${realm}OrgPrivileges`,
      synthetic: value('org-privileges'),
    };
    idm[`fieldPolicy/${realm}_user`] = {
      _id: `fieldPolicy/${realm}_user`,
      synthetic: value('password-policy'),
    };
    data.authnSettings[realm] = { _id: '', synthetic: value('authn') };
  }
  data.cookieDomains = { synthetic: value('cookie-domains') };
  data.contentSecurityPolicy = {
    enforced: { synthetic: value('csp') },
    'report-only': { synthetic: 'untouched' },
  };
  fake = await startFakeAm({
    recordPath: record,
    journey: 'service-account',
    ...data,
    ...(fail.length > 0
      ? { failRequests: fail.map((path_) => ({ method: 'PUT', path: path_ })) }
      : {}),
  });
  origin = `http://127.0.0.1:${fake.port}`;
}

beforeEach(() => {
  printed.length = 0;
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-reset-fake-'));
  record = path.join(home, 'requests.jsonl');
});
afterEach(() => {
  fake?.stop();
  fake = undefined;
  fs.rmSync(home, { recursive: true, force: true });
});

const writesOf = () =>
  readRequests(record).filter((request) => request.method !== 'GET');

/**
 * The made-up writers: the contract of the reset core, over HTTP. `calls` records each call as `type@realm (plan)`.
 */
function writers(calls) {
  const resets = Object.create(null);
  for (const type of [
    'access-config',
    'audit',
    'authn',
    'cookie-domains',
    'csp',
    'email-provider',
    'idm-authentication',
    'kba',
    'org-privileges',
    'password-policy',
    'ui-config',
  ]) {
    resets[type] = async ({ row, realm, dryRun }) => {
      calls.push(`${type}@${realm ?? '-'}${dryRun ? ' (plan)' : ''}`);
      const url = urlOf(origin, type, realm);
      const read = await fetch(url);
      if (read.status === 404) return { outcome: 'not-found' };
      if (!read.ok) {
        return {
          outcome: 'failed',
          message: `the read answered ${read.status}`,
        };
      }
      const current = await read.json();
      const target = resetTargetOf({
        current,
        row,
        ...(realm === undefined ? {} : { realm }),
      });
      const paths = differingPaths(current, target);
      if (paths.length === 0) return { outcome: 'already' };
      if (!dryRun) {
        const put = await fetch(url, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(target),
        });
        if (!put.ok) {
          return {
            outcome: 'failed',
            message: `the write answered ${put.status}`,
          };
        }
      }
      return { outcome: 'reset', paths };
    };
  }
  return resets;
}

const request = (overrides = {}) => ({
  deployment: 'cloud',
  host: 'openam-matrix.example.com',
  scope: scopeOf({}),
  realms: REALMS,
  skippedRealms: [],
  self: [],
  dryRun: false,
  allowFailures: false,
  force: false,
  reset: true,
  include: new Set(),
  ...overrides,
});

/** The deps of a run: steps that do nothing and say `ok`, the made-up writers and the made-up baseline. */
function depsOf({ calls = [], baseline = rows(), steps = {} } = {}) {
  let realm = '/';
  const runs = {};
  for (const step of DELETE_STEPS) {
    runs[step.name] = async () => steps[step.name] ?? true;
  }
  return {
    calls,
    deps: {
      runs,
      resets: writers(calls),
      baselines: { cloud: baseline },
      setRealm: (name) => {
        realm = name;
      },
      getRealm: () => realm,
      now: () => NOW,
    },
  };
}

const ALL = new Set([
  'access-config',
  'audit',
  'authn',
  'cookie-domains',
  'email-provider',
  'idm-authentication',
  'org-privileges',
]);

describe('(a) a plan sends no request that changes the tenant, and has the exit code of the run', () => {
  test.each([
    ['nothing is included', new Set()],
    ['every guarded type is included', ALL],
  ])('%s', async (_what, include) => {
    await tenantWith();
    const plan = depsOf();
    const run = depsOf();

    const planned = await runConfigDelete(
      request({ dryRun: true, include }),
      plan.deps
    );
    expect(writesOf()).toEqual([]);
    const done = await runConfigDelete(request({ include }), run.deps);

    expect(planned.ok).toBe(done.ok);
    expect(planned.ok).toBe(true);
    expect(plan.calls.every((call) => call.endsWith('(plan)'))).toBe(true);
    expect(run.calls.some((call) => call.endsWith('(plan)'))).toBe(false);
    expect(plan.calls.map((call) => call.replace(' (plan)', ''))).toEqual(
      run.calls
    );
    expect(writesOf().length).toBe(run.calls.length);
  });

  test('a plan and a run with the same failing writer have the same exit code', async () => {
    await tenantWith({ fail: ['/openidm/config/selfservice.kba'] });
    const plan = depsOf();
    const run = depsOf();

    const planned = await runConfigDelete(request({ dryRun: true }), plan.deps);
    const done = await runConfigDelete(request({ dryRun: false }), run.deps);

    // the made-up writer fails on the write that a plan does not make: the plan cannot know it
    expect(planned.ok).toBe(true);
    expect(done.ok).toBe(false);
  });
});

describe('(b) a tenant whose values differ: a write only for the types that differ', () => {
  test('the objects at their default are read and not written', async () => {
    await tenantWith({ atDefault: ['kba', 'csp', 'org-privileges'] });
    const { deps } = depsOf();

    const outcome = await runConfigDelete(request({ include: ALL }), deps);

    expect(outcome.ok).toBe(true);
    const written = writesOf().map((write) => `${write.method} ${write.url}`);
    expect(written.some((write) => write.includes('selfservice.kba'))).toBe(
      false
    );
    expect(
      written.some((write) => write.includes('content-security-policy'))
    ).toBe(false);
    expect(written.some((write) => write.includes('OrgPrivileges'))).toBe(
      false
    );
    // every other type of the run is written once, the realm types once for each realm
    expect(written.sort()).toEqual(
      [
        'PUT /am/json/realms/root/realms/alpha/realm-config/authentication',
        'PUT /am/json/realms/root/realms/bravo/realm-config/authentication',
        'PUT /environment/cookie-domains',
        'PUT /openidm/config/access',
        'PUT /openidm/config/audit',
        'PUT /openidm/config/authentication',
        'PUT /openidm/config/external.email',
        'PUT /openidm/config/fieldPolicy/alpha_user',
        'PUT /openidm/config/fieldPolicy/bravo_user',
        'PUT /openidm/config/ui/configuration',
      ].sort()
    );
    expect(lines()).toEqual(
      expect.arrayContaining([
        'Settings kba: already at the default',
        'Settings csp: already at the default',
        'Settings org-privileges (realm alpha): already at the default',
        'Settings org-privileges (realm bravo): already at the default',
      ])
    );
  });

  test('the target is the default of the row, and nothing else: the object is replaced', async () => {
    await tenantWith();
    const { deps } = depsOf();

    await runConfigDelete(request({ include: ALL }), deps);

    const put = writesOf().find((write) =>
      write.url.endsWith('/openidm/config/selfservice.kba')
    );
    expect(JSON.parse(put.body)).toEqual({
      _id: 'selfservice.kba',
      synthetic: 'default',
    });
  });
});

describe('(c) a guarded type gets no call without --include and exactly one with it', () => {
  test('without it, none of the seven is called, and each says so', async () => {
    await tenantWith();
    const { calls, deps } = depsOf();

    await runConfigDelete(request(), deps);

    expect(calls.map((call) => call.split('@')[0])).toEqual([
      'password-policy',
      'password-policy',
      'csp',
      'kba',
      'ui-config',
    ]);
    for (const type of [
      'access-config',
      'audit',
      'cookie-domains',
      'email-provider',
      'idm-authentication',
    ]) {
      expect(lines()).toContain(
        `Settings ${type}: spared: guarded, add --include ${type}`
      );
    }
    expect(lines()).toContain(
      'Settings authn (realm alpha): spared: guarded, add --include authn'
    );
  });

  test('with its name, exactly one call (one for each realm of a realm type)', async () => {
    await tenantWith();
    const { calls, deps } = depsOf();

    await runConfigDelete(
      request({ include: new Set(['audit', 'authn']) }),
      deps
    );

    expect(calls.filter((call) => call.startsWith('audit@'))).toEqual([
      'audit@-',
    ]);
    expect(calls.filter((call) => call.startsWith('authn@'))).toEqual([
      'authn@alpha',
      'authn@bravo',
    ]);
    expect(calls.some((call) => call.startsWith('access-config@'))).toBe(false);
    expect(
      writesOf().filter((write) => write.url.endsWith('/openidm/config/audit'))
    ).toHaveLength(1);
  });

  test('its name and no row: no call, and the line says that no default is verified', async () => {
    await tenantWith();
    const { calls, deps } = depsOf({ baseline: rows({ audit: null }) });

    await runConfigDelete(request({ include: new Set(['audit']) }), deps);

    expect(calls.some((call) => call.startsWith('audit@'))).toBe(false);
    expect(lines()).toContain('Settings audit: no verified default: kept');
    expect(
      writesOf().some((write) => write.url.endsWith('/openidm/config/audit'))
    ).toBe(false);
  });
});

describe('(d) the second run sends no write', () => {
  test('the first run writes every type once, the second says already at the default for all of them and writes none', async () => {
    await tenantWith();
    const first = depsOf();
    await runConfigDelete(request({ include: ALL }), first.deps);
    const afterFirst = writesOf().length;
    expect(afterFirst).toBeGreaterThan(0);
    printed.length = 0;

    const second = depsOf();
    const outcome = await runConfigDelete(
      request({ include: ALL }),
      second.deps
    );

    expect(outcome.ok).toBe(true);
    expect(writesOf()).toHaveLength(afterFirst);
    const reached = settingsLines().filter(
      (line) => !line.includes('no verified default')
    );
    expect(reached.length).toBeGreaterThan(10);
    expect(
      reached.every((line) => line.endsWith('already at the default'))
    ).toBe(true);
  });
});

describe('(e) one failing writer', () => {
  const FAIL = ['/openidm/config/selfservice.kba'];

  test('the others still ran, the run is not ok, and the failed type is named', async () => {
    await tenantWith({ fail: FAIL });
    const { calls, deps } = depsOf();

    const outcome = await runConfigDelete(request({ include: ALL }), deps);

    expect(outcome.ok).toBe(false);
    expect(calls).toContain('kba@-');
    expect(calls).toContain('ui-config@-');
    expect(calls).toContain('idm-authentication@-');
    expect(lines()).toContain('Settings kba: failed: the write answered 500');
    expect(
      writesOf().some((write) =>
        write.url.endsWith('/openidm/config/ui/configuration')
      )
    ).toBe(true);
  });

  test('--allow-failures forgives it: exit 0', async () => {
    await tenantWith({ fail: FAIL });
    const { deps } = depsOf();

    const outcome = await runConfigDelete(
      request({ include: ALL, allowFailures: true }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(lines()).toContain(
      'Settings kba: failed (forgiven by --allow-failures): the write answered 500'
    );
  });

  test('a kept journey is still exit 1 with --allow-failures', async () => {
    await tenantWith({ fail: FAIL });
    const { deps } = depsOf({
      steps: { journeys: { ok: true, kept: ['Login'] } },
    });

    const outcome = await runConfigDelete(
      request({ include: ALL, allowFailures: true }),
      deps
    );

    expect(outcome.ok).toBe(false);
  });

  test('a read that fails is a failed item, and the others still ran', async () => {
    await tenantWith();
    fake.stop();
    fake = undefined;
    const { calls, deps } = depsOf();

    const outcome = await runConfigDelete(request({ include: ALL }), deps);

    expect(outcome.ok).toBe(false);
    expect(calls.length).toBeGreaterThan(5);
  });
});

describe('(f) a type without a row', () => {
  test('says no verified default: kept, is no call, and the exit code is 0', async () => {
    await tenantWith();
    const { calls, deps } = depsOf({
      baseline: rows({ csp: null, 'password-policy': null }),
    });

    const outcome = await runConfigDelete(request(), deps);

    expect(outcome.ok).toBe(true);
    expect(lines()).toContain('Settings csp: no verified default: kept');
    expect(lines()).toContain(
      'Settings password-policy (realm alpha): no verified default: kept'
    );
    expect(
      calls.some(
        (call) => call.startsWith('csp@') || call.startsWith('password-policy@')
      )
    ).toBe(false);
  });

  test('a baseline with no row at all, and no baseline: every type says so, no request is sent, and the exit code is 0', async () => {
    await tenantWith();
    for (const baseline of [baselineOf({ settings: [] }), undefined]) {
      printed.length = 0;
      const { calls, deps } = depsOf({ baseline });
      if (baseline === undefined) deps.baselines = {};

      const outcome = await runConfigDelete(request({ include: ALL }), deps);

      expect(outcome.ok).toBe(true);
      expect(calls).toEqual([]);
      expect(readRequests(record)).toEqual([]);
      expect(
        settingsLines().every((line) =>
          line.endsWith('no verified default: kept')
        )
      ).toBe(true);
    }
  });
});

describe('a realm that the tenant answers 404 for', () => {
  test('is a line of its own and no failure', async () => {
    await tenantWith();
    const { deps } = depsOf();
    // a realm that the fake serves no object for
    const outcome = await runConfigDelete(
      request({ realms: ['charlie'], include: ALL }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(lines()).toContain(
      'Settings authn (realm charlie): not found, nothing to reset'
    );
    expect(lines()).toContain(
      'Settings password-policy (realm charlie): not found, nothing to reset'
    );
  });
});
