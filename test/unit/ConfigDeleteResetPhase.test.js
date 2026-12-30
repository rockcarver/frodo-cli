import { jest } from '@jest/globals';
import { withPollution } from '../utils/ObjectPrototypePollution.js';
import {
  baselineOf,
  REALM_ROW_TYPES,
  ROW_TYPES,
  rowOf,
} from '../utils/ResetRows.js';

/**
 * The reset phase inside the runner of `frodo config delete --all --reset` (src/ops/ConfigDeleteOps.ts): the order of the
 * delete steps and the resets, which types the scope words reach, what a plan and a run say, the exit codes, the
 * question and the footer. The rows are made up and the writers are injected through the deps, the rows that ship are
 * left out (one block says what they do), and nothing here can reach a tenant. What the real command sends is in ConfigDeleteFakeTenant.test.js and in
 * ConfigDeleteResetFakeTenant.test.js.
 */
const printed = [];
const debugged = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error) => printed.push({ msg: String(error), type: 'error' }),
  debugMessage: (msg) => debugged.push(String(msg)),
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

const { runConfigDelete, confirmationOf, neverTouchedLine, rerunCommand } =
  await import('../../src/ops/ConfigDeleteOps.ts');
const { parseInclude } = await import('../../src/ops/ConfigDeleteInclude.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');
const {
  baselineKeys,
  baselineOf: baselineLookup,
  stepsFor,
  DELETE_STEPS,
} = await import('../../src/ops/ConfigDeleteSteps.ts');

const text = () => printed.map((entry) => entry.msg).join('\n');
const lines = () => printed.map((entry) => entry.msg);
const settingsLines = () =>
  lines().filter((line) => line.startsWith('Settings '));
const NOW = new Date('2026-12-01T00:00:00Z');
const ALL_GUARDED = new Set([
  'access-config',
  'audit',
  'authn',
  'cookie-domains',
  'csp',
  'email-provider',
  'idm-authentication',
  'org-privileges',
  'password-policy',
]);
/** The two guarded types that a reset can loosen the tenant with: a test that wants their writers to run names them. */
const LOOSENING = new Set(['csp', 'password-policy']);

const request = (overrides = {}) => ({
  deployment: 'cloud',
  host: 'openam-matrix.example.com',
  scope: scopeOf({}),
  realms: ['alpha', 'bravo'],
  skippedRealms: [],
  self: [{ category: 'service account', id: 'sa-1' }],
  dryRun: false,
  allowFailures: false,
  force: false,
  reset: true,
  ...overrides,
});

/**
 * The steps and the writers of one run, which record where they ran in ONE list, so that the order of the steps
 * and the resets is the order of that list. A call of a step is `<step>@<realm>`, a call of a writer `reset <type>@<realm or ->`.
 */
function world({ answers = {}, steps = {}, baselines } = {}) {
  const calls = [];
  const contexts = [];
  const written = [];
  let realm = '/';
  const runs = {};
  for (const step of DELETE_STEPS) {
    runs[step.name] = async (context) => {
      calls.push(`${step.name}@${realm}`);
      contexts.push({ name: step.name, realm, ...context });
      const answer = steps[step.name] ?? steps[`${step.name}@${realm}`];
      return typeof answer === 'function' ? answer(context) : (answer ?? true);
    };
  }
  const resets = Object.create(null);
  for (const type of ROW_TYPES) {
    resets[type] = async (context) => {
      calls.push(
        `reset ${type}@${context.realm ?? '-'}${context.dryRun ? ' (plan)' : ''}`
      );
      written.push({ type, active: realm, context });
      const answer = answers[type] ?? answers[`${type}@${context.realm}`];
      return typeof answer === 'function'
        ? answer(context)
        : (answer ?? { outcome: 'reset', paths: [`${type}.key`] });
    };
  }
  return {
    calls,
    contexts,
    written,
    deps: {
      runs,
      resets,
      baselines: baselines ?? { cloud: baselineOf() },
      shippedRows: {},
      setRealm: (name) => {
        realm = name;
      },
      getRealm: () => realm,
      now: () => NOW,
    },
  };
}

const stepNames = (phase) =>
  stepsFor('cloud', scopeOf({}))
    .filter((step) => step.phase === phase)
    .map((step) => step.name);

beforeEach(() => {
  printed.length = 0;
  debugged.length = 0;
});

describe('the order: authn first, the other types after the steps of their place, the safe ones before the guarded ones', () => {
  test('every realm: authn, the 13 steps, then org-privileges and password-policy; then the tenant: its steps, then the tenant types, and last the ESVs', async () => {
    const { calls, deps } = world();

    const outcome = await runConfigDelete(
      request({ include: ALL_GUARDED }),
      deps
    );

    expect(outcome.ok).toBe(true);
    const realmSteps = stepNames('realm');
    const perRealm = (realm) => [
      `reset authn@${realm}`,
      ...realmSteps.map((name) => `${name}@${realm}`),
      `reset org-privileges@${realm}`,
      `reset password-policy@${realm}`,
    ];
    expect(calls).toEqual([
      ...perRealm('alpha'),
      ...perRealm('bravo'),
      ...stepNames('global')
        .filter((name) => name !== 'variables')
        .map((name) => `${name}@bravo`),
      'reset kba@-',
      'reset ui-config@-',
      'reset access-config@-',
      'reset audit@-',
      'reset cookie-domains@-',
      'reset csp@-',
      'reset email-provider@-',
      'reset idm-authentication@-',
      // what a setting no longer names after its reset can be deleted
      'variables@bravo',
    ]);
    expect(realmSteps).toHaveLength(13);
  });

  test.each([[false], [true]])(
    'a writer for a realm type is called with the realm made the active one, and a writer for a tenant type is not given one (plan: %s)',
    async (dryRun) => {
      const { written, deps } = world();

      await runConfigDelete(request({ include: ALL_GUARDED, dryRun }), deps);

      expect(written.length).toBeGreaterThan(10);
      for (const entry of written) {
        if (REALM_ROW_TYPES.includes(entry.type)) {
          expect(entry.active).toBe(entry.context.realm);
        } else {
          expect(Object.hasOwn(entry.context, 'realm')).toBe(false);
        }
      }
    }
  );

  test('the active realm is put back at the end', async () => {
    const { deps } = world();
    let realm = '/';
    deps.setRealm = (name) => {
      realm = name;
    };
    deps.getRealm = () => realm;

    await runConfigDelete(request({ include: ALL_GUARDED }), deps);

    expect(realm).toBe('/');
  });

  test('a plan hands every writer the plan flag, and a run does not', async () => {
    const plan = world();
    const run = world();

    await runConfigDelete(request({ dryRun: true }), plan.deps);
    await runConfigDelete(request(), run.deps);

    expect(plan.written.every((entry) => entry.context.dryRun === true)).toBe(
      true
    );
    expect(run.written.every((entry) => entry.context.dryRun === false)).toBe(
      true
    );
    expect(plan.written).toHaveLength(run.written.length);
  });

  test('without --reset no writer is called and no line says Settings, whatever the baseline holds: the run is the run of before', async () => {
    const off = world();
    const absent = world();
    const { reset: _reset, ...withoutMember } = request();

    await runConfigDelete(request({ reset: false }), off.deps);
    const offText = lines();
    printed.length = 0;
    await runConfigDelete(withoutMember, absent.deps);

    expect(off.written).toEqual([]);
    expect(absent.written).toEqual([]);
    expect(offText.filter((line) => line.startsWith('Settings '))).toEqual([]);
    expect(offText.join('\n')).not.toContain('Reset');
    expect(lines()).toEqual(offText);
  });
});

describe('which types the scope words reach', () => {
  const settingsOf = (calls) =>
    calls.filter((call) => call.startsWith('reset '));

  test('--static and no word reach every type; --static --dynamic too', async () => {
    const reference = world();
    await runConfigDelete(request(), reference.deps);

    for (const options of [{ static: true }, { static: true, dynamic: true }]) {
      const other = world();
      await runConfigDelete(request({ scope: scopeOf(options) }), other.deps);

      expect(settingsOf(other.calls)).toEqual(settingsOf(reference.calls));
    }
    // kba and ui-config: the guarded types, the two realm types among them, are spared
    expect(settingsOf(reference.calls)).toHaveLength(2);
  });

  test('--dynamic alone resets none: one line says that the settings types are static and nothing is reset', async () => {
    const { calls, deps } = world();

    const outcome = await runConfigDelete(
      request({ scope: scopeOf({ dynamic: true }) }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(settingsOf(calls)).toEqual([]);
    expect(settingsLines()).toEqual([]);
    expect(
      lines().filter((line) =>
        line.startsWith('Reset: the settings types are static')
      )
    ).toEqual([
      'Reset: the settings types are static configuration, and the scope leaves it out (--dynamic), so no settings type is reset.',
    ]);
  });

  test('--realm-only with no realm to visit (the root realm of Identity Cloud is skipped) resets no realm type, and says that no type is in scope', async () => {
    const { calls, deps } = world();

    await runConfigDelete(
      request({ scope: scopeOf({ realmOnly: true }), realms: [] }),
      deps
    );

    expect(settingsOf(calls)).toEqual([]);
    expect(text()).toContain(
      'Reset: no settings type is in the scope of this run, so none is reset.'
    );
  });

  test('a realm type runs once for each realm of the run and never in the root realm of Identity Cloud', async () => {
    const { written, deps } = world();

    await runConfigDelete(
      request({
        realms: ['alpha', 'bravo', 'charlie'],
        include: new Set(['password-policy']),
      }),
      deps
    );

    const policy = written.filter((entry) => entry.type === 'password-policy');
    expect(policy.map((entry) => entry.context.realm)).toEqual([
      'alpha',
      'bravo',
      'charlie',
    ]);
    expect(written.some((entry) => entry.context.realm === '/')).toBe(false);
  });
});

describe('what is done with a type, and what the line says', () => {
  test('a safe type with a row is reset, a guarded type is spared until its name is included, a type without a row or a default is kept', async () => {
    const { written, deps } = world();

    await runConfigDelete(request({ realms: ['alpha'] }), deps);

    expect(written.map((entry) => entry.type)).toEqual(['kba', 'ui-config']);
    expect(settingsLines()).toEqual([
      'Settings authn (realm alpha): spared: guarded, add --include authn',
      'Settings org-privileges (realm alpha): spared: guarded, add --include org-privileges',
      'Settings password-policy (realm alpha): spared: guarded, add --include password-policy',
      'Settings kba: reset: kba.key',
      'Settings ui-config: reset: ui-config.key',
      'Settings config-metadata: no verified default: kept',
      'Settings access-config: spared: guarded, add --include access-config',
      'Settings audit: spared: guarded, add --include audit',
      'Settings cookie-domains: spared: guarded, add --include cookie-domains',
      'Settings csp: spared: guarded, add --include csp',
      'Settings email-provider: spared: guarded, add --include email-provider',
      'Settings idm-authentication: spared: guarded, add --include idm-authentication',
    ]);
  });

  test('a guarded type that is included gets exactly one call (one for each realm for a realm type), and no other guarded type gets one', async () => {
    const { written, deps } = world();

    await runConfigDelete(
      request({ include: new Set(['audit', 'authn']) }),
      deps
    );

    expect(written.filter((entry) => entry.type === 'audit')).toHaveLength(1);
    expect(written.filter((entry) => entry.type === 'authn')).toHaveLength(2);
    expect(written.filter((entry) => entry.type === 'access-config')).toEqual(
      []
    );
    expect(written.filter((entry) => entry.type === 'org-privileges')).toEqual(
      []
    );
  });

  test('--include of a type without a row is no call: the line says that no default is verified', async () => {
    const without = baselineOf({
      settings: ROW_TYPES.filter((type) => type !== 'audit').map((type) =>
        rowOf(type)
      ),
    });
    const { written, deps } = world({ baselines: { cloud: without } });

    await runConfigDelete(request({ include: new Set(['audit']) }), deps);

    expect(written.map((entry) => entry.type)).not.toContain('audit');
    expect(lines()).toContain('Settings audit: no verified default: kept');
  });

  test('a type that the table gives no default is never called, and says so, even when a writer for it is injected', async () => {
    const { calls, deps } = world();
    deps.resets['config-metadata'] = async () => {
      calls.push('reset config-metadata@-');
      return { outcome: 'reset', paths: ['x'] };
    };

    await runConfigDelete(request({ include: new Set(['secrets']) }), deps);

    expect(calls).not.toContain('reset config-metadata@-');
    expect(lines()).toContain(
      'Settings config-metadata: no verified default: kept'
    );
  });

  test('with no baseline at all no type is called: every type says that no default is verified, and the framed warning of the baseline is there', async () => {
    const { written, deps } = world({ baselines: {} });

    const outcome = await runConfigDelete(
      request({ realms: ['alpha'], include: ALL_GUARDED }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(written).toEqual([]);
    expect(settingsLines()).toHaveLength(12);
    expect(
      settingsLines().every((line) =>
        line.endsWith('no verified default: kept')
      )
    ).toBe(true);
    expect(text()).toContain('[Warning]');
    expect(text()).toContain(
      'There is no baseline of platform defaults for a cloud deployment.'
    );
    // the block of the baseline is the framed warning: no other head
    expect(lines().filter((line) => line.startsWith('Reset ('))).toEqual([]);
  });

  test('with a baseline the head of the block says its date, its age and the deployment type, once', async () => {
    const { deps } = world();

    await runConfigDelete(request(), deps);

    const heads = lines().filter((line) => line.startsWith('Reset ('));
    expect(heads).toHaveLength(1);
    expect(heads[0]).toMatch(
      /^Reset \(baseline 2026-11-20, 11 days old, cloud\): .*nothing that was deleted is recreated\.$/
    );
    // it comes after the line of what is never touched and before the first step
    expect(text().indexOf('Never touched:')).toBeLessThan(
      text().indexOf(heads[0])
    );
    expect(text().indexOf(heads[0])).toBeLessThan(
      text().indexOf('Settings authn')
    );
    expect(text().indexOf('Settings authn')).toBeLessThan(
      text().indexOf('Step 1/')
    );
  });

  test('a plan says would reset, a run says reset: the same lines but for the verb, and nothing but key paths', async () => {
    const plan = world();
    const run = world();

    await runConfigDelete(
      request({ dryRun: true, include: LOOSENING }),
      plan.deps
    );
    const planned = settingsLines();
    printed.length = 0;
    await runConfigDelete(request({ include: LOOSENING }), run.deps);
    const done = settingsLines();

    expect(
      planned.filter((line) => line.includes('would reset: '))
    ).toHaveLength(5);
    expect(done.filter((line) => line.includes(' reset: '))).toHaveLength(5);
    expect(
      planned.map((line) => line.replace('would reset: ', 'reset: '))
    ).toEqual(done);
  });

  test('already at the default, not applicable and not found are lines, and none of them is a failure', async () => {
    const { deps } = world({
      answers: {
        csp: { outcome: 'already' },
        kba: {
          outcome: 'not-applicable',
          reason: 'this tenant has no such object',
        },
        'ui-config': { outcome: 'not-found' },
      },
    });

    const outcome = await runConfigDelete(
      request({ realms: [], include: new Set(['csp']) }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(lines()).toEqual(
      expect.arrayContaining([
        'Settings csp: already at the default',
        'Settings kba: not applicable: this tenant has no such object',
        'Settings ui-config: not found, nothing to reset',
      ])
    );
  });

  test('a baseline that is more than 180 days old and a tenant that is unlike it are lines and warnings: the exit code stays 0', async () => {
    const old = baselineOf({ harvestedOn: '2026-01-01' });
    const { deps } = world({ baselines: { cloud: old } });

    const outcome = await runConfigDelete(request(), deps);

    expect(outcome.ok).toBe(true);
    expect(text()).toContain('more than 180 days old');
  });

  test('the second run says already at the default and sends no write: a writer that follows its contract keeps its answer', async () => {
    const held = new Map();
    const { deps } = world();
    const writes = [];
    for (const type of ROW_TYPES) {
      deps.resets[type] = async (context) => {
        const key = `${type}@${context.realm ?? '-'}`;
        if (held.get(key) === 'default') return { outcome: 'already' };
        if (!context.dryRun) {
          writes.push(key);
          held.set(key, 'default');
        }
        return { outcome: 'reset', paths: ['a'] };
      };
    }

    await runConfigDelete(request({ include: LOOSENING }), deps);
    const first = writes.length;
    printed.length = 0;
    await runConfigDelete(request({ include: LOOSENING }), deps);

    expect(first).toBe(2 * 1 + 3);
    expect(writes).toHaveLength(first);
    expect(
      settingsLines().filter((line) => line.endsWith('already at the default'))
    ).toHaveLength(first);
    expect(settingsLines().some((line) => line.includes('reset:'))).toBe(false);
  });
});

describe('the exit code', () => {
  test('a failed writer is one failed item: the others still ran, one summary names it, and the run is not ok', async () => {
    const { calls, deps } = world({
      answers: {
        kba: { outcome: 'failed', message: 'the write answered 500' },
      },
    });

    const outcome = await runConfigDelete(
      request({ include: ALL_GUARDED }),
      deps
    );

    expect(outcome.ok).toBe(false);
    expect(calls).toContain('reset ui-config@-');
    expect(calls).toContain('reset idm-authentication@-');
    expect(calls.filter((call) => call.startsWith('reset '))).toHaveLength(
      2 * 3 + 8
    );
    expect(lines()).toContain('Settings kba: failed: the write answered 500');
    expect(text()).toMatch(/1 of \d+ steps failed/);
    expect(text()).toContain('settings kba');
  });

  test('--allow-failures forgives it: exit 0, and the line says so', async () => {
    const { deps } = world({
      answers: {
        kba: { outcome: 'failed', message: 'the write answered 500' },
      },
    });

    const outcome = await runConfigDelete(
      request({ allowFailures: true }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(lines()).toContain(
      'Settings kba: failed (forgiven by --allow-failures): the write answered 500'
    );
  });

  test('a kept journey is still exit 1 with --allow-failures, next to a forgiven failed reset', async () => {
    const { deps } = world({
      answers: {
        kba: { outcome: 'failed', message: 'the write answered 500' },
      },
      steps: { journeys: { ok: true, kept: ['Login'] } },
    });

    const outcome = await runConfigDelete(
      request({ allowFailures: true }),
      deps
    );

    expect(outcome.ok).toBe(false);
    expect(text()).toContain('kept Login');
  });

  test.each([
    [
      'only a reset failed',
      {},
      { kba: { outcome: 'failed', message: 'the write answered 500' } },
      'The reset is partly done.',
    ],
    [
      'a delete step failed',
      { journeys: false },
      {},
      'The configuration is partly deleted.',
    ],
    [
      'a delete step kept an object and a reset failed',
      { journeys: { ok: true, kept: ['Login'] } },
      { kba: { outcome: 'failed', message: 'the write answered 500' } },
      'The configuration is partly deleted.',
    ],
  ])(
    '%s: the closing sentence says what is partly done, once',
    async (_what, steps, answers, sentence) => {
      const { deps } = world({ steps, answers });

      const outcome = await runConfigDelete(request(), deps);

      const closing = lines().filter((line) => line.includes('partly'));
      expect(outcome.ok).toBe(false);
      expect(closing).toHaveLength(1);
      expect(closing[0]).toContain(
        `${sentence} Run the same command again: it continues where this run stopped.`
      );
    }
  );

  test('a type with a row and no writer is a failed item that --allow-failures does not forgive', async () => {
    for (const allowFailures of [false, true]) {
      printed.length = 0;
      const { deps } = world();
      delete deps.resets.csp;

      const outcome = await runConfigDelete(
        request({ allowFailures, include: new Set(['csp']) }),
        deps
      );

      expect(outcome.ok).toBe(false);
      expect(lines()).toContain(
        'Settings csp: failed: no writer for this type, so it was not reset'
      );
      // the other types were reset all the same
      expect(lines()).toContain('Settings kba: reset: kba.key');
    }
  });

  test('the shipped writers are the default: with no injected writer each type with a row that the run reaches is handed to its own, which fails here because there is no tenant', async () => {
    const { deps } = world();
    delete deps.resets;

    const outcome = await runConfigDelete(
      request({ realms: ['alpha'], include: LOOSENING }),
      deps
    );

    expect(outcome.ok).toBe(false);
    expect(
      lines().filter((line) =>
        line.includes('failed: the current settings cannot be read')
      )
    ).toHaveLength(4);
    expect(text()).not.toContain('no writer for this type');
  });

  test('a plan has the exit code of the run it previews: the same answers, the same ok', async () => {
    const answers = {
      kba: { outcome: 'failed', message: 'the read answered 500' },
    };
    for (const allowFailures of [false, true]) {
      const plan = await runConfigDelete(
        request({ dryRun: true, allowFailures }),
        world({ answers }).deps
      );
      const run = await runConfigDelete(
        request({ allowFailures }),
        world({ answers }).deps
      );

      expect(plan.ok).toBe(run.ok);
    }
  });

  test('every outcome that is a decision or a fact is exit 0: kept, spared, already, not applicable, not found', async () => {
    const { deps } = world({
      answers: {
        csp: { outcome: 'already' },
        kba: { outcome: 'not-applicable', reason: 'none here' },
        'ui-config': { outcome: 'not-found' },
      },
    });

    const outcome = await runConfigDelete(
      request({ realms: ['alpha'], include: new Set(['csp']) }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(text()).not.toMatch(/steps failed/);
  });
});

describe('what a request that is not --reset, or does not reach a name, says', () => {
  test.each([['yes'], [1], [{}], [[true]], ['true']])(
    'a --reset that is %j is no --reset in the runner: no writer, no line of the settings, no deep step',
    async (reset) => {
      const { contexts, written, deps } = world();

      await runConfigDelete(request({ reset }), deps);

      expect(written).toEqual([]);
      expect(settingsLines()).toEqual([]);
      expect(contexts.some((context) => context.deep)).toBe(false);
    }
  );

  test('--include secrets that the run does not reach is said once, by the line of the secrets, and not again by the head of the reset', async () => {
    const { deps } = world();

    await runConfigDelete(
      request({
        scope: scopeOf({ static: true }),
        include: new Set(['secrets']),
      }),
      deps
    );

    expect(
      lines().filter((line) => line.includes('--include secrets was given'))
    ).toEqual([
      '--include secrets was given, but the scope is static only, so no ESV secret is deleted.',
    ]);
  });
});

describe('a baseline that cannot be trusted is refused before anything is written', () => {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const throwing = (target, key) =>
    Object.defineProperty(target, key, {
      get() {
        throw new Error('PLANTED-GETTER');
      },
      enumerable: true,
    });

  test.each([
    ['an empty object', {}],
    ['a list', []],
    ['text', 'x'],
    ['a number', 5],
    ['a revoked Proxy', revoked.proxy],
    ['no manifest', { lists: {}, settings: [] }],
    ['a manifest that is null', { ...baselineOf(), manifest: null }],
    [
      'a date that is a getter that throws',
      { ...baselineOf(), manifest: throwing({}, 'harvestedOn') },
    ],
    [
      'a manifest that is a getter that throws',
      throwing({ lists: {}, settings: [] }, 'manifest'),
    ],
    ['a date in the future', baselineOf({ harvestedOn: '2026-12-02' })],
    ['a row of an unknown type', baselineOf({ settings: [rowOf('planted')] })],
    [
      'two rows for one type',
      baselineOf({ settings: [rowOf('csp'), rowOf('csp')] }),
    ],
  ])(
    '%s: no step runs, no writer runs, the run is not ok, and the line says why in a fixed text, in a run and in a plan',
    async (_what, baseline) => {
      for (const dryRun of [false, true]) {
        printed.length = 0;
        const { calls, deps } = world({ baselines: { cloud: baseline } });

        const outcome = await runConfigDelete(request({ dryRun }), deps);

        expect(outcome).toEqual({ ok: false, steps: 0 });
        expect(calls).toEqual([]);
        expect(text()).toContain(
          'The baseline of platform defaults cannot be used for --reset: '
        );
        expect(text()).toContain('Nothing was deleted.');
        expect(text()).not.toMatch(/planted|PLANTED/);
      }
    }
  );

  test('more than one problem is said once, with how many more there are, and one problem says no such thing', async () => {
    const two = world({
      baselines: {
        cloud: baselineOf({
          harvestedOn: '2026-12-02',
          settings: [rowOf('planted')],
        }),
      },
    });
    const one = world({
      baselines: { cloud: baselineOf({ harvestedOn: '2026-12-02' }) },
    });

    await runConfigDelete(request(), two.deps);
    expect(text()).toMatch(
      /\(and \d+ more problems?\)\. Nothing was deleted\./
    );
    printed.length = 0;
    await runConfigDelete(request(), one.deps);

    expect(text()).not.toContain('more problem');
  });

  test('one more problem is said in the singular, two or more in the plural', async () => {
    const said = async (settings) => {
      printed.length = 0;
      await runConfigDelete(
        request(),
        world({
          baselines: {
            cloud: baselineOf({ harvestedOn: '2026-12-02', settings }),
          },
        }).deps
      );
      return text().match(/\(and \d+ more problems?\)/)?.[0];
    };

    expect(await said([rowOf('planted')])).toBe('(and 1 more problem)');
    expect(await said([rowOf('planted'), rowOf('csp'), rowOf('csp')])).toBe(
      '(and 2 more problems)'
    );
  });

  test('a baseline harvested on the day of the run is used: it is not a date in the future', async () => {
    const { written, deps } = world({
      baselines: { cloud: baselineOf({ harvestedOn: '2026-12-01' }) },
    });

    const outcome = await runConfigDelete(request(), deps);

    expect(outcome.ok).toBe(true);
    expect(written.length).toBeGreaterThan(0);
  });

  test('without --reset the same baseline is not looked at: the run is the run of before', async () => {
    const { calls, deps } = world({
      baselines: { cloud: baselineOf({ harvestedOn: '2026-12-02' }) },
    });

    const outcome = await runConfigDelete(request({ reset: false }), deps);

    expect(outcome.ok).toBe(true);
    expect(calls.length).toBeGreaterThan(20);
  });
});

describe('what a run says that it leaves alone', () => {
  const steps = stepsFor('cloud', scopeOf({}));

  test('the items of Identity Governance are named once, and only where the tenant has or may have it', () => {
    const words =
      'the endpoints, schedules and email templates of Identity Governance';

    expect(
      neverTouchedLine(request({ iga: true }), steps).split(words)
    ).toHaveLength(2);
    expect(neverTouchedLine(request({ iga: false }), steps)).not.toContain(
      words
    );
    expect(neverTouchedLine(request(), steps)).not.toContain(words);
  });

  test('with --reset the line names what no reset touches and no longer lists the settings objects as untouched', () => {
    const line = neverTouchedLine(request(), steps);

    for (const word of [
      'custom domains',
      'admin federation',
      'certificates',
      'service accounts',
      'log keys',
      'the identity this run uses (service account sa-1)',
      'DataStoreService',
    ]) {
      expect(line).toContain(word);
    }
    expect(line).not.toContain('settings objects');
  });

  test('without --reset the line is the line of before: the settings objects are untouched', () => {
    const line = neverTouchedLine(request({ reset: false }), steps);

    expect(line).toContain(
      'settings objects (access, audit, authentication, email provider, UI, ...)'
    );
    expect(line).not.toContain('custom domains');
  });

  test('the IDM CORS filter is untouched without --reset and is reset with it, so the line lists it only without: the CORS service entry is never reset', () => {
    const without = neverTouchedLine(request({ reset: false }), steps);
    const withReset = neverTouchedLine(request(), steps);

    expect(without).toContain('the CORS service entry, the IDM CORS filter');
    expect(withReset).toContain('the CORS service entry');
    expect(withReset).not.toContain('IDM CORS filter');
  });

  test('the IDM CORS filter stays listed where no reset reaches it: a scope without the step cors, and a deployment that has no reset', () => {
    const classic = stepsFor('classic', scopeOf({}));

    expect(
      neverTouchedLine(request({ deployment: 'classic' }), classic)
    ).toContain('the CORS service entry, the IDM CORS filter');
    expect(
      neverTouchedLine(
        request({ scope: scopeOf({ dynamic: true }) }),
        stepsFor('cloud', scopeOf({ dynamic: true }))
      )
    ).not.toContain('CORS');
  });

  test('a polluted Object.prototype is no --reset', () => {
    const { reset: _reset, ...bare } = request();

    const line = withPollution({ reset: { value: true, writable: true } }, () =>
      neverTouchedLine(bare, steps)
    );

    expect(line).toContain('settings objects');
  });

  test('--include of a guarded type that the run does not reach says so in one line, and resets nothing', async () => {
    const { written, deps } = world();

    await runConfigDelete(
      request({
        scope: scopeOf({ globalOnly: true }),
        realms: [],
        include: new Set(['authn', 'audit']),
      }),
      deps
    );

    expect(lines()).toContain(
      '--include authn was given, but this run does not reach it, so it is not reset.'
    );
    expect(
      lines().filter((line) => line.includes('--include audit was given'))
    ).toEqual([]);
    expect(written.map((entry) => entry.type)).toEqual([
      'kba',
      'ui-config',
      'audit',
    ]);
  });
});

describe('the step that resets its own type: deep', () => {
  test('the step cors is told to go deep with --reset, and no other step is', async () => {
    const { contexts, deps } = world();

    await runConfigDelete(request({ realms: ['alpha'] }), deps);

    const deepSteps = contexts.filter((context) => context.deep === true);
    expect(deepSteps.map((context) => context.name)).toEqual(['cors']);
    expect(contexts.every((context) => typeof context.deep === 'boolean')).toBe(
      true
    );
  });

  test('without --reset no step goes deep, and a plan goes deep as the run does', async () => {
    const off = world();
    const plan = world();

    await runConfigDelete(request({ reset: false }), off.deps);
    await runConfigDelete(request({ dryRun: true }), plan.deps);

    expect(off.contexts.some((context) => context.deep)).toBe(false);
    expect(
      plan.contexts.filter((context) => context.deep).map((c) => c.name)
    ).toEqual(['cors']);
  });

  test('a scope that does not run the step cors goes deep nowhere: --dynamic and --realm-only', async () => {
    for (const options of [{ dynamic: true }, { realmOnly: true }]) {
      const { contexts, deps } = world();

      await runConfigDelete(
        request({ scope: scopeOf(options), realms: ['alpha'] }),
        deps
      );

      expect(contexts.some((context) => context.name === 'cors')).toBe(false);
      expect(contexts.some((context) => context.deep === true)).toBe(false);
    }
  });

  test('the type cors is not called by the reset phase: its step is its reset, and no line of the settings says cors', async () => {
    const { calls, deps } = world();
    deps.resets.cors = async () => {
      calls.push('reset cors@-');
      return { outcome: 'reset', paths: ['x'] };
    };

    await runConfigDelete(request(), deps);

    expect(calls).not.toContain('reset cors@-');
    expect(
      settingsLines().some((line) => line.startsWith('Settings cors'))
    ).toBe(false);
  });
});

describe('the question', () => {
  const steps = stepsFor('cloud', scopeOf({}));
  const ask = (overrides, baseline = baselineOf()) =>
    confirmationOf(request(overrides), steps, baseline, NOW).warning;

  test('without --reset it says nothing of settings objects', () => {
    expect(ask({ reset: false })).not.toContain('--reset');
    expect(ask({ reset: false, include: new Set(['audit']) })).not.toContain(
      'guarded'
    );
  });

  test('with --reset it names the settings objects that it overwrites: cors with its step, the safe types that have a row, and no guarded type that was not included', () => {
    const warning = ask({});

    expect(warning).toContain(
      '--reset overwrites these settings objects with their verified default, and what they hold now cannot be recovered from the tenant: cors, kba, ui-config.'
    );
    expect(warning).not.toContain('The guarded types that were included');
    expect(warning).not.toMatch(/audit|authn|access-config/);
  });

  test('it names the guarded types that are included and reset, and says so of one that has no row', () => {
    const withoutAudit = baselineOf({
      settings: ROW_TYPES.filter((type) => type !== 'audit').map((type) =>
        rowOf(type)
      ),
    });

    const warning = ask({ include: new Set(['authn', 'audit']) }, withoutAudit);

    expect(warning).toContain(
      'The guarded types that were included: authn, audit (no verified default: kept).'
    );
    expect(warning).toContain('authn');
    expect(warning.split(': cors, ')[1].split('.')[0]).not.toContain('audit');
  });

  test('a guarded realm type with a row for one realm only is written there: the question does not say that it is kept', () => {
    const oneRealm = baselineOf({ settings: [rowOf('authn', 'bravo')] });

    expect(ask({ include: new Set(['authn']) }, oneRealm)).toContain(
      'The guarded types that were included: authn.'
    );
  });

  test('with no baseline only cors is named: a type without a verified default is not overwritten', () => {
    const warning = confirmationOf(
      request({ include: new Set(['audit']) }),
      steps,
      undefined,
      NOW
    ).warning;

    expect(warning).toContain(
      'verified default, and what they hold now cannot be recovered from the tenant: cors.'
    );
    expect(warning).toContain('audit (no verified default: kept)');
    expect(warning).not.toContain('password-policy');
  });

  test('a scope that does not reach the types names none of them: --dynamic', () => {
    const dynamicSteps = stepsFor('cloud', scopeOf({ dynamic: true }));

    const warning = confirmationOf(
      request({
        scope: scopeOf({ dynamic: true }),
        include: new Set(['audit']),
      }),
      dynamicSteps,
      baselineOf(),
      NOW
    ).warning;

    expect(warning).not.toContain('--reset overwrites');
    expect(warning).not.toContain('The guarded types');
  });

  test('the secrets are named as before, with and without --reset, and --reset does not take them back', () => {
    const withSecrets = confirmationOf(
      request({ include: new Set(['secrets']) }),
      stepsFor('cloud', scopeOf({}), new Set(['secrets'])),
      baselineOf(),
      NOW
    ).warning;

    expect(withSecrets).toContain(
      'The values of ESV secrets and variables cannot be recovered'
    );
    expect(withSecrets).toContain('--reset overwrites');
  });
});

describe('the footer is what the plan shows: eight combinations', () => {
  /**
   * What a command line of the footer asks for, read the way the command reads it: the words of the scope, `--force`,
   * `--allow-failures`, `--reset`, and every `--include`.
   */
  function optionsOf(command) {
    const words = command.split(' ');
    const options = { include: [] };
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      if (word === '--include') options.include.push(words[(index += 1)]);
      else if (word.startsWith('--') && word !== '--yes') {
        options[word.slice(2).replace(/-(\w)/g, (_m, c) => c.toUpperCase())] =
          true;
      }
    }
    return { options, words };
  }

  /** The request that the command makes of the options (the same lines as src/cli/config/config-delete.ts). */
  function requestOf(options) {
    const parsed = parseInclude(options.include, options.reset === true);
    return {
      scope: scopeOf(options),
      reset: options.reset === true,
      force: options.force === true,
      allowFailures: options.allowFailures === true,
      include: [...parsed.include],
    };
  }

  const COMBINATIONS = [
    ['nothing', {}],
    ['--reset', { reset: true }],
    ['--reset --include audit', { reset: true, include: ['audit'] }],
    [
      '--reset --include secrets --include authn',
      { reset: true, include: ['secrets', 'authn'] },
    ],
    ['--reset --force', { reset: true, force: true }],
    [
      '--static --reset --include audit twice',
      { static: true, reset: true, include: ['audit', 'audit'] },
    ],
    [
      '--realm-only --reset --allow-failures',
      { realmOnly: true, reset: true, allowFailures: true },
    ],
    [
      '--global-only --reset --force --allow-failures --include secrets --include telemetry --include csp',
      {
        globalOnly: true,
        reset: true,
        force: true,
        allowFailures: true,
        include: ['csp', 'telemetry', 'secrets'],
      },
    ],
  ];

  test.each(COMBINATIONS)(
    '%s: the footer asks for what the request of the plan is',
    (_what, typed) => {
      const options = { include: [], ...typed };
      const planned = requestOf(options);

      const footer = rerunCommand({
        host: 'matrix',
        realm: options.realmOnly ? 'alpha' : undefined,
        ...options,
      });

      const { options: copied, words } = optionsOf(footer);
      expect(requestOf(copied)).toEqual(planned);
      // it ends as it always did: --yes, then the host, then the realm
      expect(words.slice(-3 + (options.realmOnly ? 0 : 1))).toEqual(
        options.realmOnly ? ['--yes', 'matrix', 'alpha'] : ['--yes', 'matrix']
      );
      expect(footer.startsWith('frodo config delete --all')).toBe(true);
    }
  );

  test('--reset and every --include are in the footer once, a name that was typed twice counts once, and the names are in the order of the table', () => {
    const footer = rerunCommand({
      host: 'matrix',
      reset: true,
      include: ['org-privileges', 'audit', 'secrets', 'audit', 'authn'],
    });

    expect(footer).toBe(
      'frodo config delete --all --reset --include secrets --include audit --include authn --include org-privileges --yes matrix'
    );
  });

  test('a guarded name without --reset is no word of the footer, and what the command would refuse is dropped as a whole: the footer never asks for what the command refuses', () => {
    expect(
      rerunCommand({ host: 'matrix', include: ['audit', 'secrets'] })
    ).toBe('frodo config delete --all --yes matrix');
    expect(rerunCommand({ host: 'matrix', include: ['secrets'] })).toBe(
      'frodo config delete --all --include secrets --yes matrix'
    );
  });

  test('--reset that is not true is no word, and a polluted Object.prototype adds none', () => {
    for (const reset of [false, undefined, 'true', 1, {}]) {
      expect(rerunCommand({ host: 'matrix', reset })).toBe(
        'frodo config delete --all --yes matrix'
      );
    }
    const footer = withPollution(
      {
        reset: { value: true, writable: true },
        include: { value: ['audit'], writable: true },
      },
      () => rerunCommand({ host: 'matrix' })
    );
    expect(footer).toBe('frodo config delete --all --yes matrix');
  });
});

describe('what comes from outside is data', () => {
  test('a realm that the tenant calls __proto__, constructor or toString is a realm: its lines are written, its writers run, and nothing is looked up by it', async () => {
    const { written, deps } = world();
    const hostile = ['__proto__', 'constructor', 'toString'];

    const outcome = await runConfigDelete(
      request({ realms: hostile, include: new Set(['authn']) }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(
      written
        .filter((entry) => entry.type === 'authn')
        .map((entry) => entry.context.realm)
    ).toEqual(hostile);
    expect(lines()).toContain(
      'Settings authn (realm __proto__): reset: authn.key'
    );
  });

  test('a realm with a control character or a text direction control is written out in the lines of its types', async () => {
    const { deps } = world();

    await runConfigDelete(request({ realms: ['a\u202eb\nc'] }), deps);

    expect(text()).toContain(
      'Settings password-policy (realm a\\u202eb\\u000ac)'
    );
    // the lines of the settings types: the head and the steps name a realm as they did before this step
    for (const line of settingsLines()) {
      expect(line).not.toMatch(/[\u202e\n]/);
    }
  });

  test('a polluted Object.prototype changes nothing: no reset, no writer, no baseline, no row, no member of the request or the deps', async () => {
    const { reset: _reset, ...bare } = request();
    const { deps } = world();
    delete deps.resets;
    delete deps.baselines;
    const planted = async () => ({ outcome: 'reset', paths: ['PLANTED'] });
    const baseline = baselineOf({ settings: [rowOf('csp')] });

    const answer = await withPollution(
      {
        reset: { value: true, writable: true },
        include: { value: new Set(['audit', 'authn']), writable: true },
        resets: { value: { csp: planted }, writable: true },
        baselines: { value: { cloud: baseline }, writable: true },
        cloud: { value: baseline, writable: true },
        settings: { value: [rowOf('csp')], writable: true },
        csp: { value: planted, writable: true },
      },
      async () => {
        const outcome = await runConfigDelete(bare, deps);
        return { outcome, text: text(), lookup: baselineLookup('cloud', {}) };
      }
    );

    expect(answer.outcome.ok).toBe(true);
    expect(answer.text).not.toContain('Settings');
    expect(answer.text).not.toContain('PLANTED');
    expect(answer.lookup).toBeUndefined();
  });

  test('the writers that a run uses are the deps own: a polluted Object.prototype with writers gives a reset run none', async () => {
    const { deps } = world();
    delete deps.resets;
    const planted = async () => ({ outcome: 'reset', paths: ['PLANTED'] });

    const outcome = await withPollution(
      { resets: { value: { csp: planted }, writable: true } },
      () =>
        runConfigDelete(
          request({ realms: [], include: new Set(['csp']) }),
          deps
        )
    );

    expect(outcome.ok).toBe(false);
    expect(text()).toContain(
      'Settings csp: failed: the current settings cannot be read'
    );
    expect(text()).not.toContain('PLANTED');
  });

  test('the members that the deps may leave out are their own: a polluted Object.prototype supplies no baselines, no clock, no key list and no writers, and a getter is no member', async () => {
    const planted = async () => ({ outcome: 'reset', paths: ['PLANTED'] });
    const listed = jest.fn(async () => []);
    const bare = world().deps;
    delete bare.baselines;

    await withPollution(
      { baselines: { value: { cloud: baselineOf() }, writable: true } },
      () => runConfigDelete(request(), bare)
    );

    expect(text()).toContain('There is no baseline of platform defaults');
    expect(text()).not.toContain('Reset (baseline');

    printed.length = 0;
    const { deps } = world();
    delete deps.now;
    delete deps.resets;
    Object.defineProperty(deps, 'listKeys', {
      get() {
        throw new Error('PLANTED-GETTER');
      },
      enumerable: true,
    });
    Object.defineProperty(deps, 'resets', {
      get() {
        throw new Error('PLANTED-GETTER');
      },
      enumerable: true,
    });
    const outcome = await withPollution(
      {
        now: { value: () => new Date('2000-01-01T00:00:00Z'), writable: true },
        listKeys: { value: listed, writable: true },
        resets: { value: { csp: planted }, writable: true },
      },
      () => runConfigDelete(request({ include: new Set(['csp']) }), deps)
    );

    // the real clock: a baseline of 2026 is not a date in the future; the shipped writers, which have no tenant here
    expect(text()).not.toContain('cannot be used for --reset');
    expect(text()).toContain(
      'Settings csp: failed: the current settings cannot be read'
    );
    expect(text()).not.toContain('PLANTED');
    expect(outcome.ok).toBe(false);
    expect(listed).not.toHaveBeenCalled();
  });

  test('a member of the deps that is an accessor is no member, also when Object.prototype supplies a value', async () => {
    const getter = jest.fn(() => ({ cloud: baselineOf() }));
    const { deps } = world();
    delete deps.baselines;
    Object.defineProperty(deps, 'baselines', { get: getter, enumerable: true });

    await withPollution(
      { value: { value: { cloud: baselineOf() }, writable: true } },
      () => runConfigDelete(request(), deps)
    );

    expect(getter).not.toHaveBeenCalled();
    expect(text()).toContain('There is no baseline of platform defaults');
    expect(text()).not.toContain('Reset (baseline');
  });

  test('a baseline is an own member of the baselines of the deps: the baselines that the platform ships are looked up the same way', () => {
    expect(baselineLookup('cloud', {})).toBeUndefined();
    expect(baselineLookup('__proto__', {})).toBeUndefined();
    expect(baselineLookup('constructor', {})).toBeUndefined();
    const baselines = { cloud: baselineOf() };
    expect(baselineLookup('cloud', baselines)).toBe(baselines.cloud);
  });

  test('the keys of a baseline are an own member too: a polluted Object.prototype, and a deployment type named constructor, give none', () => {
    const baseline = baselineOf();
    baseline.lists = { journeys: { realm: ['Login'] } };

    expect(baselineKeys('cloud', 'journeys', 'realm', {})).toBeUndefined();
    expect(
      baselineKeys('constructor', 'journeys', 'realm', {})
    ).toBeUndefined();
    expect(
      withPollution({ cloud: { value: baseline, writable: true } }, () =>
        baselineKeys('cloud', 'journeys', 'realm', {})
      )
    ).toBeUndefined();
    expect([
      ...baselineKeys('cloud', 'journeys', 'realm', { cloud: baseline }),
    ]).toEqual(['Login']);
  });
});

describe('the rows that ship', () => {
  const shipped = () =>
    baselineOf({ harvestedOn: '2026-11-25', settings: [rowOf('csp')] });
  const settingsWritten = (written) => written.map((entry) => entry.type);

  test('are used where the baseline of the objects holds none, and the head says that they are the defaults', async () => {
    const { written, deps } = world({ baselines: {} });
    deps.shippedRows = { cloud: shipped() };

    const outcome = await runConfigDelete(
      request({ realms: [], include: new Set(['csp']) }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(settingsWritten(written)).toEqual(['csp']);
    expect(lines().filter((line) => line.startsWith('Reset ('))).toEqual([
      'Reset (defaults of 2026-11-25, 6 days old, cloud): a settings type goes back to its verified default where its line says so, and nothing that was deleted is recreated.',
    ]);
    // there is still no baseline of the objects, and the run says so
    expect(text()).toContain('There is no baseline of platform defaults');
  });

  test('are passed over where the baseline of the objects holds rows of its own, also none', async () => {
    for (const settings of [[rowOf('kba')], []]) {
      printed.length = 0;
      const { written, deps } = world({
        baselines: { cloud: baselineOf({ settings }) },
      });
      deps.shippedRows = { cloud: shipped() };

      await runConfigDelete(request({ realms: [] }), deps);

      expect(settingsWritten(written)).toEqual(settings.map((r) => r.type));
      expect(text()).toContain('Reset (baseline ');
    }
  });

  test('are said to be old after 180 days, and the run goes on', async () => {
    const { written, deps } = world({ baselines: {} });
    deps.shippedRows = {
      cloud: baselineOf({
        harvestedOn: '2026-06-03',
        settings: [rowOf('csp')],
      }),
    };

    const outcome = await runConfigDelete(
      request({ realms: [], include: new Set(['csp']) }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(settingsWritten(written)).toEqual(['csp']);
    expect(text()).toContain('The defaults are more than 180 days old');
  });

  test('are the ones of this version where the deps name none, and the question names what they overwrite', () => {
    const warning = confirmationOf(
      request({ include: new Set(['audit']) }),
      stepsFor('cloud', scopeOf({})),
      undefined,
      new Date('2026-12-26T00:00:00Z')
    ).warning;

    expect(warning).toContain(
      'what they hold now cannot be recovered from the tenant: cors, kba, ui-config, audit.'
    );
  });

  test('a polluted Object.prototype supplies no rows: the run takes its own', async () => {
    const { written, deps } = world({ baselines: {} });
    delete deps.shippedRows;

    await withPollution(
      { shippedRows: { value: { cloud: shipped() }, writable: true } },
      () => runConfigDelete(request({ realms: [] }), deps)
    );

    // the rows that ship are dated after the clock of this test, so they are refused, and the planted ones are not read
    expect(written).toEqual([]);
    expect(text()).toContain('the date of the harvest is in the future');
  });
});

describe('what the defaults that the run writes name is kept by the steps', () => {
  /** A keeper that records what it was asked, and keeps the journeys of alpha and the email templates. */
  function keeper(answer) {
    const asked = [];
    return {
      asked,
      keptByDefaults: async (items, realms) => {
        asked.push({
          types: [
            ...new Set(
              items
                .filter((item) => item.action === 'call')
                .map((item) => item.entry.type)
            ),
          ],
          realms,
        });
        return (
          answer ?? {
            lines: ['Kept: the line of the keeper.'],
            namesOf: () => [],
            spareOf: (step, realm) =>
              (step === 'journeys' && realm === 'alpha') ||
              step === 'email-templates'
                ? () => ({ reason: 'named', refused: false })
                : undefined,
          }
        );
      },
    };
  }

  test.each([false, true])(
    'it is read once, before the first step and the first write, and each step that has it is given its spare (plan: %s)',
    async (dryRun) => {
      const { calls, contexts, deps } = world();
      const { asked, keptByDefaults } = keeper();
      let seenBefore;
      deps.keptByDefaults = async (...args) => {
        seenBefore = calls.length;
        return keptByDefaults(...args);
      };

      const outcome = await runConfigDelete(
        request({ include: new Set(['authn']), dryRun }),
        deps
      );

      expect(outcome.ok).toBe(true);
      expect(seenBefore).toBe(0);
      expect(asked).toHaveLength(1);
      expect(asked[0].types).toEqual(
        expect.arrayContaining(['authn', 'kba', 'ui-config'])
      );
      expect(asked[0].realms).toEqual(['alpha', 'bravo']);
      expect(text()).toContain('Kept: the line of the keeper.');
      const spared = contexts
        .filter((context) => context.spare !== undefined)
        .map((context) => `${context.name}@${context.realm}`);
      expect(spared).toEqual([
        'journeys@alpha',
        // a step of the tenant has no realm
        'email-templates@undefined',
      ]);
      expect(
        Object.hasOwn(
          contexts.find((context) => context.name === 'scripts'),
          'spare'
        )
      ).toBe(false);
    }
  );

  test('a run that cannot tell what it has to keep runs no step and writes nothing', async () => {
    const { calls, deps } = world();
    deps.keptByDefaults = keeper({
      refusal: 'What the journey needs cannot be read.',
    }).keptByDefaults;

    const outcome = await runConfigDelete(
      request({ include: new Set(['authn']) }),
      deps
    );

    expect(outcome).toEqual({ ok: false, steps: 0, refused: true });
    expect(calls).toEqual([]);
    expect(lines()).toEqual([
      'What the journey needs cannot be read. Nothing was deleted.',
    ]);
  });

  test('a run without --reset asks for nothing to keep', async () => {
    const { contexts, deps } = world();
    const { asked, keptByDefaults } = keeper();
    deps.keptByDefaults = keptByDefaults;

    await runConfigDelete(request({ reset: false }), deps);

    expect(asked).toEqual([]);
    expect(contexts.every((context) => context.spare === undefined)).toBe(true);
  });
});
