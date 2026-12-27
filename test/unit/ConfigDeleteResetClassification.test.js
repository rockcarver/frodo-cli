import { jest } from '@jest/globals';
import { baselineOf, rowOf } from '../utils/ResetRows.js';

/**
 * (h) The classification of the table is what the engine reads. This file replaces the table of the reset with a copy in
 * which three entries have the other flag: `ui-config` (safe) is guarded, `audit` (guarded) is safe, and `cors` (safe, reset by
 * its step) is guarded. A fourth change is of the order: `kba` runs first. Every place that decides by the flag then decides the other way, without a line of code changed:
 * the names that `--include` takes, the line of a type, the call of a writer, the step that goes deep, the question. A
 * second table of the guarded types anywhere would leave one of these as it was.
 */
const printed = [];
const real = await import('../../src/ops/ConfigDeleteReset.ts');

const FLIPPED = { 'ui-config': true, audit: false, cors: true };
const RUNS_FIRST = { kba: 'first' };
const flippedTable = Object.assign(Object.create(null), {
  cloud: Object.freeze(
    real.deploymentMapReset.cloud.map((entry) =>
      Object.freeze({
        ...entry,
        ...(Object.hasOwn(FLIPPED, entry.type)
          ? { guarded: FLIPPED[entry.type] }
          : {}),
        ...(Object.hasOwn(RUNS_FIRST, entry.type)
          ? { runs: RUNS_FIRST[entry.type] }
          : {}),
      })
    )
  ),
  forgeops: Object.freeze([]),
  classic: Object.freeze([]),
});

jest.unstable_mockModule('../../src/ops/ConfigDeleteReset.ts', () => ({
  ...real,
  deploymentMapReset: flippedTable,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error) => printed.push({ msg: String(error), type: 'error' }),
  debugMessage: () => undefined,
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

const { INCLUDE_NAMES, parseInclude } =
  await import('../../src/ops/ConfigDeleteInclude.ts');
const { runConfigDelete, confirmationOf, rerunCommand } =
  await import('../../src/ops/ConfigDeleteOps.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');
const { DELETE_STEPS, stepsFor } =
  await import('../../src/ops/ConfigDeleteSteps.ts');

const lines = () => printed.map((entry) => entry.msg);
const NOW = new Date('2026-12-01T00:00:00Z');
const TYPES = [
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
];

beforeEach(() => {
  printed.length = 0;
});

/** The deps of a run on the flipped table: steps that do nothing, and a writer for every type that answers `reset`. */
function world() {
  const contexts = [];
  const calls = [];
  const order = [];
  let realm = '/';
  const runs = {};
  for (const step of DELETE_STEPS) {
    runs[step.name] = async (context) => {
      order.push(step.name);
      contexts.push({ name: step.name, ...context });
      return true;
    };
  }
  const resets = Object.create(null);
  for (const type of TYPES) {
    resets[type] = async () => {
      calls.push(type);
      order.push(`reset ${type}`);
      return { outcome: 'reset', paths: ['x'] };
    };
  }
  return {
    calls,
    contexts,
    order,
    deps: {
      runs,
      resets,
      baselines: {
        cloud: baselineOf({ settings: TYPES.map((type) => rowOf(type)) }),
      },
      setRealm: (name) => {
        realm = name;
      },
      getRealm: () => realm,
      now: () => NOW,
    },
  };
}

const request = (overrides = {}) => ({
  deployment: 'cloud',
  host: 'openam-matrix.example.com',
  scope: scopeOf({}),
  realms: ['alpha'],
  skippedRealms: [],
  self: [],
  dryRun: false,
  allowFailures: false,
  force: false,
  reset: true,
  include: new Set(),
  ...overrides,
});

test('the table copy is not the shipped table: the three flags are the other way round', () => {
  const by = (table) =>
    Object.fromEntries(
      table.cloud
        .filter((entry) => Object.hasOwn(FLIPPED, entry.type))
        .map((entry) => [entry.type, entry.guarded])
    );

  expect(by(real.deploymentMapReset)).toEqual({
    'ui-config': false,
    audit: true,
    cors: false,
  });
  expect(by(flippedTable)).toEqual(FLIPPED);
  const runsOfKba = (table) =>
    table.cloud.find((entry) => entry.type === 'kba').runs;
  expect(runsOfKba(real.deploymentMapReset)).toBe('last');
  expect(runsOfKba(flippedTable)).toBe('first');
});

describe('the names that --include takes follow the flags', () => {
  test('ui-config and cors are names now, audit is not', () => {
    expect(INCLUDE_NAMES).toContain('ui-config');
    expect(INCLUDE_NAMES).toContain('cors');
    expect(INCLUDE_NAMES).not.toContain('audit');
    expect(parseInclude(['ui-config', 'cors'], true)).toEqual({
      include: new Set(['cors', 'ui-config']),
    });
  });

  test('audit is refused as a safe type: --reset alone resets it', () => {
    const answer = parseInclude(['audit'], true);

    expect(answer.refusal).toContain('--include does not take audit');
    expect(answer.refusal).toContain('--reset alone resets it');
  });

  test('ui-config without --reset needs it', () => {
    expect(parseInclude(['ui-config'], false).refusal).toContain(
      '--include ui-config needs --reset'
    );
  });
});

describe('the line and the call of a type follow the flags', () => {
  test('ui-config is spared until it is named, audit is reset without a name', async () => {
    const { calls, deps } = world();

    await runConfigDelete(request(), deps);

    expect(lines()).toContain(
      'Settings ui-config: spared: guarded, add --include ui-config'
    );
    expect(lines()).toContain('Settings audit: reset: x');
    expect(calls).toContain('audit');
    expect(calls).not.toContain('ui-config');
  });

  test('ui-config is reset once it is named', async () => {
    const { calls, deps } = world();

    await runConfigDelete(request({ include: new Set(['ui-config']) }), deps);

    expect(calls).toContain('ui-config');
    expect(lines()).toContain('Settings ui-config: reset: x');
  });

  test('the order follows the flags: audit is among the safe types, ui-config among the guarded', async () => {
    const { calls, deps } = world();

    await runConfigDelete(
      request({ include: new Set(['ui-config', 'access-config']) }),
      deps
    );

    const global = calls.filter(
      (type) => !['authn', 'password-policy', 'org-privileges'].includes(type)
    );
    expect(global.indexOf('audit')).toBeLessThan(global.indexOf('ui-config'));
    expect(global.indexOf('kba')).toBeLessThan(global.indexOf('ui-config'));
    expect(global.indexOf('audit')).toBeLessThan(
      global.indexOf('access-config')
    );
  });
});

describe('the order follows the column runs', () => {
  test('a tenant type that runs first is reset once, before the steps of the tenant, and the others after them', async () => {
    const { order, deps } = world();
    const global = stepsFor('cloud', scopeOf({})).filter(
      (step) => step.phase === 'global'
    );

    await runConfigDelete(request({ realms: [] }), deps);

    const at = (name) => order.indexOf(name);
    expect(order.filter((name) => name === 'reset kba')).toHaveLength(1);
    expect(at('reset kba')).toBeGreaterThanOrEqual(0);
    expect(at('reset kba')).toBeLessThan(at(global[0].name));
    const others = global.filter((step) => step.name !== 'variables');
    expect(at('reset audit')).toBeGreaterThan(at(others.at(-1).name));
    // the ESVs go last, so that what a setting no longer names can be deleted
    expect(at('reset audit')).toBeLessThan(at('variables'));
  });
});

describe('the step that resets its own type follows the flag', () => {
  test('cors is guarded now: its step does not go deep until the name is given', async () => {
    const plain = world();
    const named = world();

    await runConfigDelete(request(), plain.deps);
    await runConfigDelete(request({ include: new Set(['cors']) }), named.deps);

    expect(
      plain.contexts.filter((context) => context.deep).map((c) => c.name)
    ).toEqual([]);
    expect(
      named.contexts.filter((context) => context.deep).map((c) => c.name)
    ).toEqual(['cors']);
  });
});

describe('the question and the footer follow the flags', () => {
  const steps = stepsFor('cloud', scopeOf({}));
  const baseline = baselineOf({ settings: TYPES.map((type) => rowOf(type)) });

  test('the question names the types that are written: audit with no name, ui-config only with its name', () => {
    const plain = confirmationOf(request(), steps, baseline, NOW).warning;
    const named = confirmationOf(
      request({ include: new Set(['ui-config']) }),
      steps,
      baseline,
      NOW
    ).warning;

    expect(plain).toContain('audit');
    // kba runs first now, and the question names it all the same
    expect(plain).toContain('kba');
    expect(plain).not.toContain('ui-config');
    expect(named).toContain('ui-config');
    expect(named).toContain('The guarded types that were included: ui-config.');
  });

  test('the footer takes ui-config as a name and drops audit', () => {
    expect(
      rerunCommand({ host: 'm', reset: true, include: ['ui-config'] })
    ).toBe('frodo config delete --all --reset --include ui-config --yes m');
    expect(rerunCommand({ host: 'm', reset: true, include: ['audit'] })).toBe(
      'frodo config delete --all --reset --yes m'
    );
  });
});
