import { jest } from '@jest/globals';
import { withPollution } from '../utils/ObjectPrototypePollution.js';
import {
  baselineOf,
  GLOBAL_ROW_TYPES,
  REALM_ROW_TYPES,
  ROW_TYPES,
  rowOf,
} from '../utils/ResetRows.js';

/**
 * The reset phase of `frodo config delete --all --reset` (src/ops/ConfigDeleteResetRun.ts): which settings types a run
 * reaches, what is done with each, how the rows are found, and what a line says of the answer of a writer. Every input
 * that comes from outside (a row, an answer of a writer, a realm name, a type name) is hostile in one of the tests below.
 * Nothing here talks to a tenant, and the rows are made up.
 */
const printed = [];
const debugged = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error) => printed.push({ msg: String(error), type: 'error' }),
  debugMessage: (msg) => debugged.push(String(msg)),
}));

const {
  allResetItems,
  resetEntriesAt,
  resetItemsAt,
  resetOffered,
  rowsOf,
  runResetItems,
  typeResetByStep,
} = await import('../../src/ops/ConfigDeleteResetRun.ts');
const { deploymentMapReset } =
  await import('../../src/ops/ConfigDeleteReset.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');
const { OperationRun } = await import('../../src/utils/OperationRun.ts');

const TODAY = '2026-12-01';
const everything = scopeOf({});
const text = () => printed.map((entry) => entry.msg).join('\n');
const lines = () => printed.map((entry) => entry.msg);

beforeEach(() => {
  printed.length = 0;
  debugged.length = 0;
});

describe('which types a place reaches, and in which order', () => {
  const typesAt = (phase, when, scope = everything) =>
    resetEntriesAt('cloud', scope, phase, when).map((entry) => entry.type);

  test('the realm types: authn runs first, the others last, in the order of the table', () => {
    expect(typesAt('realm', 'first')).toEqual(['authn']);
    expect(typesAt('realm', 'last')).toEqual([
      'org-privileges',
      'password-policy',
    ]);
  });

  test('the tenant types run last, the safe ones before the guarded ones, each in the order of the table; cors is left to its step', () => {
    expect(typesAt('global', 'first')).toEqual([]);
    expect(typesAt('global', 'last')).toEqual([
      'kba',
      'ui-config',
      'config-metadata',
      'access-config',
      'audit',
      'cookie-domains',
      'csp',
      'email-provider',
      'idm-authentication',
    ]);
    expect(typesAt('global', 'last')).not.toContain('cors');
  });

  test('the settings types are static: a scope that leaves out the static configuration reaches none', () => {
    const dynamic = scopeOf({ dynamic: true });

    for (const phase of ['realm', 'global']) {
      for (const when of ['first', 'last']) {
        expect(typesAt(phase, when, dynamic)).toEqual([]);
      }
    }
  });

  test.each([
    ['--static', { static: true }],
    ['--static --dynamic', { static: true, dynamic: true }],
  ])('%s reaches what no scope word reaches', (_words, options) => {
    expect(typesAt('realm', 'last', scopeOf(options))).toEqual(
      typesAt('realm', 'last')
    );
    expect(typesAt('global', 'last', scopeOf(options))).toEqual(
      typesAt('global', 'last')
    );
  });

  test('--realm-only reaches the realm types and no tenant type, --global-only the tenant types and no realm type', () => {
    const realmOnly = scopeOf({ realmOnly: true });
    const globalOnly = scopeOf({ globalOnly: true });

    expect(typesAt('realm', 'first', realmOnly)).toEqual(['authn']);
    expect(typesAt('realm', 'last', realmOnly)).toHaveLength(2);
    expect(typesAt('global', 'last', realmOnly)).toEqual([]);
    expect(typesAt('realm', 'first', globalOnly)).toEqual([]);
    expect(typesAt('realm', 'last', globalOnly)).toEqual([]);
    expect(typesAt('global', 'last', globalOnly)).toHaveLength(9);
  });

  test.each([
    ['forgeops'],
    ['classic'],
    ['unknown'],
    ['__proto__'],
    ['constructor'],
    ['toString'],
    ['hasOwnProperty'],
  ])('the deployment type %s has no settings type to reset', (deployment) => {
    expect(resetEntriesAt(deployment, everything, 'global', 'last')).toEqual(
      []
    );
    expect(resetEntriesAt(deployment, everything, 'realm', 'first')).toEqual(
      []
    );
    expect(resetOffered(deployment)).toBe(false);
    expect(typeResetByStep(deployment, 'cors', new Set())).toBeUndefined();
  });

  test('Identity Cloud is the one deployment type where a reset is offered', () => {
    expect(resetOffered('cloud')).toBe(true);
  });

  test('a polluted Object.prototype adds no deployment type, no entry and no scope', () => {
    const answer = withPollution(
      {
        planted: { value: [{ type: 'planted' }], writable: true },
        includeStatic: { value: true, writable: true },
      },
      () => ({
        planted: resetEntriesAt('planted', everything, 'global', 'last'),
        forgeops: resetEntriesAt('forgeops', everything, 'global', 'last'),
      })
    );

    expect(answer.planted).toEqual([]);
    expect(answer.forgeops).toEqual([]);
  });
});

describe('the step that resets its own type', () => {
  test('the step cors resets the type cors, and no other step resets a type', () => {
    expect(typeResetByStep('cloud', 'cors', new Set())).toBe('cors');
    for (const step of [
      'journeys',
      'scripts',
      'variables',
      'secrets',
      'csp',
      'kba',
      '__proto__',
      'constructor',
    ]) {
      expect(typeResetByStep('cloud', step, new Set())).toBeUndefined();
    }
  });
});

describe('the rows of a baseline', () => {
  test('without a baseline, or without rows, no type has a row, and nothing is wrong', () => {
    for (const baseline of [undefined, baselineOf({ settings: [] })]) {
      const rows = rowsOf(baseline, TODAY);

      expect(rows.problems).toEqual([]);
      for (const type of ROW_TYPES)
        expect(rows.find(type, 'alpha')).toBeUndefined();
    }
    const withoutSettings = baselineOf();
    delete withoutSettings.settings;
    expect(rowsOf(withoutSettings, TODAY).problems).toEqual([]);
    expect(rowsOf(withoutSettings, TODAY).find('csp')).toBeUndefined();
  });

  test('a shared row answers for every realm, and a row of one realm for that realm only', () => {
    const rows = rowsOf(
      baselineOf({
        settings: [
          rowOf('authn'),
          rowOf('password-policy', 'alpha'),
          rowOf('csp'),
        ],
      }),
      TODAY
    );

    expect(rows.problems).toEqual([]);
    expect(rows.find('authn', 'alpha').type).toBe('authn');
    expect(rows.find('authn', 'bravo').type).toBe('authn');
    expect(rows.find('password-policy', 'alpha').realm).toBe('alpha');
    expect(rows.find('password-policy', 'bravo')).toBeUndefined();
    expect(rows.find('csp').type).toBe('csp');
    expect(rows.find('kba')).toBeUndefined();
  });

  test.each([
    ['__proto__'],
    ['constructor'],
    ['toString'],
    ['hasOwnProperty'],
    ['valueOf'],
    [''],
  ])(
    'the type or the realm %j finds no row: a name is never looked up in an object',
    (name) => {
      const rows = rowsOf(
        baselineOf({ settings: ROW_TYPES.map((type) => rowOf(type)) }),
        TODAY
      );

      expect(rows.find(name)).toBeUndefined();
      expect(rows.find(name, name)).toBeUndefined();
      expect(rows.find('authn', name)?.type).toBe('authn');
    }
  );

  test.each([
    ['a date in the future', baselineOf({ harvestedOn: '2026-12-02' })],
    ['a row of an unknown type', baselineOf({ settings: [rowOf('planted')] })],
    [
      'a row of a type that no row is for',
      baselineOf({
        settings: [
          { type: 'cors', scope: 'global', default: { a: 1 }, keep: [] },
        ],
      }),
    ],
    [
      'two rows for one type',
      baselineOf({ settings: [rowOf('csp'), rowOf('csp')] }),
    ],
    [
      'a row with a __proto__ key in the default',
      baselineOf({
        settings: [
          {
            type: 'csp',
            scope: 'global',
            default: JSON.parse('{"__proto__": {"a": 1}}'),
            keep: [],
          },
        ],
      }),
    ],
    ['rows that are not a list', { ...baselineOf(), settings: { csp: 1 } }],
    ['a baseline that is a list', []],
    ['a baseline that is text', 'baseline'],
    ['a baseline that is null', null],
  ])(
    '%s: no row can be found, and the problems are fixed texts',
    (_what, baseline) => {
      const rows = rowsOf(baseline, TODAY);

      expect(rows.problems.length).toBeGreaterThan(0);
      expect(rows.find('csp')).toBeUndefined();
      expect(rows.find('authn', 'alpha')).toBeUndefined();
      for (const problem of rows.problems) {
        expect(typeof problem).toBe('string');
        expect(problem).not.toContain('planted');
      }
    }
  );

  test('an accessor, a Proxy and a revoked Proxy are no baseline: the problems say so and nothing throws', () => {
    const accessor = baselineOf();
    Object.defineProperty(accessor, 'settings', {
      get() {
        throw new Error('PLANTED-GETTER');
      },
      enumerable: true,
    });
    const revoked = Proxy.revocable(baselineOf(), {});
    revoked.revoke();

    for (const baseline of [
      accessor,
      new Proxy(baselineOf(), {}),
      revoked.proxy,
    ]) {
      const rows = rowsOf(baseline, TODAY);
      expect(rows.problems.length).toBeGreaterThan(0);
      expect(rows.problems.join(' ')).not.toContain('PLANTED');
      expect(rows.find('csp')).toBeUndefined();
    }
  });

  test('a list of rows with a hole, and a row that is a getter, are refused', () => {
    // eslint-disable-next-line no-sparse-arrays
    const sparse = baselineOf({ settings: [rowOf('csp'), , rowOf('kba')] });
    const getter = baselineOf({ settings: [] });
    Object.defineProperty(getter.settings, '0', {
      get: () => rowOf('csp'),
      enumerable: true,
    });

    expect(rowsOf(sparse, TODAY).problems.length).toBeGreaterThan(0);
    expect(rowsOf(getter, TODAY).problems.length).toBeGreaterThan(0);
  });

  test('a polluted Object.prototype gives a baseline no row and no member', () => {
    const baseline = baselineOf();
    delete baseline.settings;
    const answer = withPollution(
      {
        settings: {
          value: [rowOf('csp')],
          writable: true,
          enumerable: true,
        },
        csp: { value: rowOf('csp'), writable: true },
        realm: { value: 'planted', writable: true },
      },
      () => {
        const rows = rowsOf(baseline, TODAY);
        const real = rowsOf(baselineOf({ settings: [rowOf('authn')] }), TODAY);
        return {
          problems: rows.problems,
          csp: rows.find('csp'),
          authn: real.find('authn', 'alpha'),
          kba: real.find('kba', 'alpha'),
          planted: real.find('csp', 'planted'),
        };
      }
    );

    expect(answer.problems).toEqual([]);
    expect(answer.csp).toBeUndefined();
    expect(answer.authn.type).toBe('authn');
    expect(answer.kba).toBeUndefined();
    expect(answer.planted).toBeUndefined();
  });

  test('the rows are the copies that were checked: changing the baseline afterwards changes nothing', () => {
    const baseline = baselineOf({ settings: [rowOf('csp')] });
    const rows = rowsOf(baseline, TODAY);

    baseline.settings[0].default.synthetic = 'changed';
    baseline.settings.push(rowOf('kba'));

    expect(rows.find('csp').default).toEqual({ synthetic: 'csp' });
    expect(rows.find('kba')).toBeUndefined();
  });
});

describe('what is done with each type', () => {
  const facts = (overrides = {}) => ({
    deployment: 'cloud',
    scope: everything,
    realms: ['alpha', 'bravo'],
    include: new Set(),
    ...overrides,
  });
  const rows = rowsOf(baselineOf(), TODAY);
  const actions = (items) =>
    Object.fromEntries(items.map((item) => [item.entry.type, item.action]));

  test('a safe type with a row is called, a guarded one that was not included is spared, a type without a row is kept', () => {
    const last = actions(resetItemsAt(facts(), rows, 'global', 'last'));

    expect(last).toMatchObject({
      csp: 'spared',
      kba: 'call',
      'ui-config': 'call',
      audit: 'spared',
      'access-config': 'spared',
      'config-metadata': 'kept',
    });
    const none = rowsOf(baselineOf({ settings: [] }), TODAY);
    expect(
      Object.values(actions(resetItemsAt(facts(), none, 'global', 'last')))
    ).toEqual(Array(9).fill('kept'));
  });

  test('a type that is not guarded is not spared, whatever was included, and a name that is no type does nothing', () => {
    const last = actions(
      resetItemsAt(
        facts({ include: new Set(['secrets', '__proto__', 'planted']) }),
        rows,
        'global',
        'last'
      )
    );

    expect(last.kba).toBe('call');
    expect(last.csp).toBe('spared');
    expect(last.audit).toBe('spared');
  });

  test('a realm type is one item for each realm, and carries its realm; a tenant type carries none', () => {
    const items = allResetItems(facts({ include: new Set(['authn']) }), rows);

    const authn = items.filter((item) => item.entry.type === 'authn');
    expect(authn.map((item) => [item.realm, item.action])).toEqual([
      ['alpha', 'call'],
      ['bravo', 'call'],
    ]);
    for (const item of items.filter((i) => i.entry.scope === 'global')) {
      expect(Object.hasOwn(item, 'realm')).toBe(false);
    }
    expect(items.find((item) => item.entry.type === 'authn').row.type).toBe(
      'authn'
    );
  });

  test('a row of one realm is the row of that realm only: another realm has no verified default', () => {
    const perRealm = rowsOf(
      baselineOf({
        settings: [
          rowOf('password-policy', 'alpha'),
          rowOf('authn', 'alpha'),
          rowOf('org-privileges'),
        ],
      }),
      TODAY
    );

    const items = allResetItems(
      facts({ include: new Set(['password-policy']) }),
      perRealm
    ).filter((item) => item.entry.type === 'password-policy');

    expect(items.map((item) => [item.realm, item.action])).toEqual([
      ['alpha', 'call'],
      ['bravo', 'kept'],
    ]);
  });

  test('every item of a run: for each realm the types that run first and last, then the tenant', () => {
    const items = allResetItems(facts(), rows);

    expect(
      items.map((item) => `${item.entry.type}@${item.realm ?? '-'}`)
    ).toEqual([
      'authn@alpha',
      'org-privileges@alpha',
      'password-policy@alpha',
      'authn@bravo',
      'org-privileges@bravo',
      'password-policy@bravo',
      'kba@-',
      'ui-config@-',
      'config-metadata@-',
      'access-config@-',
      'audit@-',
      'cookie-domains@-',
      'csp@-',
      'email-provider@-',
      'idm-authentication@-',
    ]);
  });

  test('the table is what is read: the 13 types are the 12 that this lists and cors, which its step resets', () => {
    const named = new Set(
      allResetItems(facts(), rows).map((item) => item.entry.type)
    );

    expect(named.size).toBe(12);
    expect([...named, 'cors'].sort()).toEqual(
      deploymentMapReset.cloud.map((entry) => entry.type).sort()
    );
    expect([...GLOBAL_ROW_TYPES, ...REALM_ROW_TYPES]).toHaveLength(11);
  });
});

describe('the lines of a run, from the answer of a writer', () => {
  const rows = rowsOf(baselineOf(), TODAY);
  const item = (type, overrides = {}) => ({
    ...resetItemsAt(
      {
        deployment: 'cloud',
        scope: everything,
        realms: ['alpha'],
        include: new Set(['audit', 'authn', 'csp', 'password-policy']),
      },
      rows,
      REALM_ROW_TYPES.includes(type) ? 'realm' : 'global',
      type === 'authn' ? 'first' : 'last',
      'alpha'
    ).find((candidate) => candidate.entry.type === type),
    ...overrides,
  });

  /** Runs the one item with this writer, and answers what the run counted. */
  async function runOne(
    type,
    writer,
    { dryRun = false, allowFailures = false } = {}
  ) {
    const run = new OperationRun({ unit: 'step', allowFailures: false });
    const realms = [];
    await runResetItems([item(type)], {
      dryRun,
      allowFailures,
      writers: Object.assign(
        Object.create(null),
        writer ? { [type]: writer } : {}
      ),
      run,
      setRealm: (realm) => realms.push(realm),
    });
    return { failed: run.hasFailures, realms };
  }

  test.each([
    [
      'a plan says would reset, with the paths',
      { outcome: 'reset', paths: ['a.b', 'c'] },
      true,
      'Settings csp: would reset: a.b, c',
    ],
    [
      'a run says reset, with the paths',
      { outcome: 'reset', paths: ['a.b', 'c'] },
      false,
      'Settings csp: reset: a.b, c',
    ],
    [
      'an object at its default',
      { outcome: 'already' },
      false,
      'Settings csp: already at the default',
    ],
    [
      'a type that does not apply',
      { outcome: 'not-applicable', reason: 'no such thing on this tenant' },
      false,
      'Settings csp: not applicable: no such thing on this tenant',
    ],
    [
      'an object that the tenant does not hold',
      { outcome: 'not-found' },
      false,
      'Settings csp: not found, nothing to reset',
    ],
  ])('%s: the line, and no failure', async (_what, answer, dryRun, line) => {
    const { failed } = await runOne('csp', async () => answer, { dryRun });

    expect(lines()).toEqual([line]);
    expect(failed).toBe(false);
  });

  test('a writer is handed the entry of the table, the row, and whether it is a plan; a tenant type gets no realm', async () => {
    const seen = [];

    await runOne('csp', async (context) => {
      seen.push(context);
      return { outcome: 'already' };
    });
    await runOne(
      'csp',
      async (context) => {
        seen.push(context);
        return { outcome: 'already' };
      },
      { dryRun: true }
    );

    expect(seen.map((context) => context.dryRun)).toEqual([false, true]);
    expect(seen[0].step).toBe(
      deploymentMapReset.cloud.find((entry) => entry.type === 'csp')
    );
    expect(seen[0].row.type).toBe('csp');
    expect(Object.hasOwn(seen[0], 'realm')).toBe(false);
  });

  test('a realm type is made the active realm before its writer is called, and its writer is told the realm and the row', async () => {
    const seen = [];
    let active;
    const run = new OperationRun({ unit: 'step' });

    await runResetItems([item('authn')], {
      dryRun: false,
      allowFailures: false,
      writers: Object.assign(Object.create(null), {
        authn: async (context) => {
          seen.push([context.realm, active, context.row.type]);
          return { outcome: 'already' };
        },
      }),
      run,
      setRealm: (realm) => {
        active = realm;
      },
    });

    expect(seen).toEqual([['alpha', 'alpha', 'authn']]);
    expect(lines()).toEqual([
      'Settings authn (realm alpha): already at the default',
    ]);
  });

  test('a type with a row and no writer is a failed item, never a silent one, and --allow-failures does not forgive it', async () => {
    for (const allowFailures of [false, true]) {
      printed.length = 0;
      const { failed } = await runOne('csp', undefined, { allowFailures });

      expect(failed).toBe(true);
      expect(lines()).toEqual([
        'Settings csp: failed: no writer for this type, so it was not reset',
      ]);
      expect(printed[0].type).toBe('error');
    }
  });

  test('a writer that throws is a failed item whose line says nothing of the error, and --allow-failures does not forgive it', async () => {
    for (const allowFailures of [false, true]) {
      printed.length = 0;
      const { failed } = await runOne(
        'csp',
        async () => {
          throw new Error('PLANTED-TENANT-TEXT secret-value');
        },
        { allowFailures }
      );

      expect(failed).toBe(true);
      expect(text()).toContain('the writer stopped with an error');
      expect(text()).not.toContain('PLANTED');
      expect(printed.at(-1).type).toBe('error');
    }
  });

  test('a writer that throws leaves its class under --debug and nothing it says: no message, and what is no object has a word of its own', async () => {
    class TenantDown extends Error {}
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const named = Object.defineProperty(class {}, 'name', {
      value: 'A\nB\u202eC',
    });

    for (const [thrown, expected] of [
      [new TenantDown('PLANTED-TENANT-TEXT'), 'TenantDown'],
      [new TypeError('PLANTED-TENANT-TEXT'), 'TypeError'],
      ['PLANTED-TENANT-TEXT', 'string'],
      [null, 'object'],
      [revoked.proxy, 'something unreadable'],
      [new named(), 'A\\u000aB\\u202eC'],
    ]) {
      debugged.length = 0;
      await runOne('csp', async () => {
        throw thrown;
      });

      expect(debugged).toEqual([
        `Settings csp: the writer stopped with ${expected}`,
      ]);
    }
  });

  test('the rows are frozen with their default and their keep list, and what is frozen is the copy: the baseline of the caller is not', async () => {
    const baseline = baselineOf();
    const row = rowsOf(baseline, TODAY).find('authn', 'alpha');

    expect(
      [row, row.default, row.keep].every((part) => Object.isFrozen(part))
    ).toBe(true);
    expect(Object.isFrozen(baseline.settings[0])).toBe(false);
    expect(Object.isFrozen(baseline.settings[0].default)).toBe(false);
  });

  test('a writer cannot change the row that the next call is handed: a realm type in two realms is one shared row', async () => {
    const seen = [];
    const run = new OperationRun({ unit: 'step' });
    const writer = async ({ row, realm }) => {
      seen.push({ realm, default: JSON.stringify(row.default) });
      try {
        row.default.added = realm;
      } catch {
        // frozen: the copy of the next call is the same as this one
      }
      return { outcome: 'already' };
    };

    await runResetItems([item('authn'), item('authn', { realm: 'bravo' })], {
      dryRun: false,
      allowFailures: false,
      writers: { authn: writer },
      run,
      setRealm: () => {},
    });

    expect(seen.map((entry) => entry.default)).toEqual([
      '{"synthetic":"authn"}',
      '{"synthetic":"authn"}',
    ]);
  });

  test('a failed item is named with its type and realm in the summary, and every type counts as a step: a kept one, a spared one and a forgiven failure too', async () => {
    const failed = { outcome: 'failed', message: 'the read answered 500' };
    const items = [
      item('authn'),
      item('csp'),
      item('kba', { action: 'kept' }),
      item('audit', { action: 'spared' }),
    ];

    for (const [allowFailures, others, expected] of [
      [
        false,
        { csp: async () => ({ outcome: 'already' }) },
        '1 of 4 steps failed',
      ],
      [
        true,
        {
          csp: async () => {
            throw new Error('x');
          },
        },
        '1 of 4 steps failed',
      ],
    ]) {
      printed.length = 0;
      const run = new OperationRun({ unit: 'step' });
      await runResetItems(items, {
        dryRun: false,
        allowFailures,
        writers: { authn: async () => failed, ...others },
        run,
        setRealm: () => {},
      });
      run.finish();

      expect(text()).toContain(expected);
      expect(text()).toContain(
        allowFailures ? 'settings csp' : 'settings authn (realm alpha)'
      );
    }
  });

  test('a writer that is not a function is no writer', async () => {
    for (const writer of ['csp', 1, null, {}, [], true]) {
      printed.length = 0;
      const run = new OperationRun({ unit: 'step' });
      await runResetItems([item('csp')], {
        dryRun: false,
        allowFailures: false,
        writers: { csp: writer },
        run,
        setRealm: () => {},
      });

      expect(run.hasFailures).toBe(true);
      expect(text()).toContain('no writer for this type');
    }
  });

  test('a writer that the registry only inherits is no writer: a polluted Object.prototype, a getter and a Proxy find none', async () => {
    const getter = {};
    Object.defineProperty(getter, 'csp', {
      get: () => async () => ({ outcome: 'already' }),
      enumerable: true,
    });
    const throwing = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('PLANTED');
        },
      }
    );
    const registries = [
      {},
      Object.create({ csp: async () => ({ outcome: 'already' }) }),
      throwing,
    ];

    for (const writers of registries) {
      printed.length = 0;
      const run = new OperationRun({ unit: 'step' });
      await runResetItems([item('csp')], {
        dryRun: false,
        allowFailures: false,
        writers,
        run,
        setRealm: () => {},
      });
      expect(run.hasFailures).toBe(true);
      expect(text()).toContain('no writer for this type');
    }
    const polluted = withPollution(
      { csp: { value: async () => ({ outcome: 'already' }), writable: true } },
      () => {
        const run = new OperationRun({ unit: 'step' });
        return runResetItems([item('csp')], {
          dryRun: false,
          allowFailures: false,
          writers: {},
          run,
          setRealm: () => {},
        }).then(() => run.hasFailures);
      }
    );
    expect(await polluted).toBe(true);
  });

  test('a writer is the value of an own data property: an accessor finds none, also when Object.prototype supplies a value', async () => {
    const planted = jest.fn(async () => ({
      outcome: 'reset',
      paths: ['PLANTED'],
    }));
    const behindGetter = jest.fn(async () => ({ outcome: 'already' }));
    const writers = {};
    Object.defineProperty(writers, 'csp', {
      get: () => behindGetter,
      enumerable: true,
    });
    const run = new OperationRun({ unit: 'step' });

    await withPollution({ value: { value: planted, writable: true } }, () =>
      runResetItems([item('csp')], {
        dryRun: false,
        allowFailures: false,
        writers,
        run,
        setRealm: () => {},
      })
    );

    expect(planted).not.toHaveBeenCalled();
    expect(behindGetter).not.toHaveBeenCalled();
    expect(run.hasFailures).toBe(true);
    expect(text()).toContain('no writer for this type');
    expect(text()).not.toContain('PLANTED');
  });
});

describe('what a writer answers is data from outside', () => {
  const rows = rowsOf(baselineOf(), TODAY);
  const csp = resetItemsAt(
    {
      deployment: 'cloud',
      scope: everything,
      realms: [],
      include: new Set(['csp']),
    },
    rows,
    'global',
    'last'
  ).find((candidate) => candidate.entry.type === 'csp');

  /** What a run of one item prints and counts when the writer answers this. */
  async function answered(answer, { allowFailures = false } = {}) {
    printed.length = 0;
    const run = new OperationRun({ unit: 'step' });
    await runResetItems([csp], {
      dryRun: false,
      allowFailures,
      writers: { csp: async () => answer },
      run,
      setRealm: () => {},
    });
    return {
      text: text(),
      failed: run.hasFailures,
      level: printed.at(-1)?.type,
    };
  }

  const NO_RESULT =
    'Settings csp: failed: the writer answered something that is no result';

  test.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'already'],
    ['a number', 1],
    ['a list', ['already']],
    ['an outcome that is none', { outcome: 'deleted' }],
    ['an outcome that is not text', { outcome: 1 }],
    ['an outcome with another case', { outcome: 'Already' }],
    ['no outcome', {}],
    ['reset without paths', { outcome: 'reset' }],
    ['reset with an empty list', { outcome: 'reset', paths: [] }],
    ['reset with paths that are text', { outcome: 'reset', paths: 'a.b' }],
    [
      'reset with a path that is not text',
      { outcome: 'reset', paths: ['a', 1] },
    ],
    ['reset with a path that is an object', { outcome: 'reset', paths: [{}] }],
    ['not-applicable without a reason', { outcome: 'not-applicable' }],
    [
      'not-applicable with a reason that is not text',
      { outcome: 'not-applicable', reason: 1 },
    ],
    ['failed without a message', { outcome: 'failed' }],
    [
      'failed with a message that is not text',
      { outcome: 'failed', message: {} },
    ],
  ])(
    '%s is no result: one failed item with a fixed line, and --allow-failures does not forgive it',
    async (_what, answer) => {
      for (const allowFailures of [false, true]) {
        const {
          text: out,
          failed,
          level,
        } = await answered(answer, { allowFailures });

        expect(out).toBe(NO_RESULT);
        expect(failed).toBe(true);
        expect(level).toBe('error');
      }
    }
  );

  test('a failed answer is an error line, and an answer that is no failure is not', async () => {
    const failed = await answered({
      outcome: 'failed',
      message: 'the read answered 500',
    });

    expect(failed.text).toBe('Settings csp: failed: the read answered 500');
    expect(failed.level).toBe('error');
    expect((await answered({ outcome: 'already' })).level).not.toBe('error');
  });

  test('a list with a hole, an accessor, a Proxy and a revoked Proxy as the paths is no result either, and nothing throws', async () => {
    // eslint-disable-next-line no-sparse-arrays
    const sparse = ['a', , 'b'];
    const accessor = ['a'];
    Object.defineProperty(accessor, '0', { get: () => 'a', enumerable: true });
    const revoked = Proxy.revocable(['a'], {});
    revoked.revoke();
    const huge = new Array(2 ** 32 - 1);

    for (const paths of [
      sparse,
      new Array(1),
      accessor,
      new Proxy(['a'], {}),
      revoked.proxy,
      huge,
    ]) {
      const { text: out, failed } = await answered({ outcome: 'reset', paths });

      expect(out).toBe(NO_RESULT);
      expect(failed).toBe(true);
    }
  });

  test('an answer that is an accessor or a Proxy is no result', async () => {
    const accessor = {};
    Object.defineProperty(accessor, 'outcome', {
      get: () => 'already',
      enumerable: true,
    });

    for (const answer of [accessor, new Proxy({ outcome: 'already' }, {})]) {
      const { text: out, failed } = await answered(answer);

      expect(out).toBe(NO_RESULT);
      expect(failed).toBe(true);
    }
  });

  test('an answer that cannot even be handed over (a revoked Proxy, a Proxy that throws) is one failed item with a fixed line: the promise of the writer is rejected before the engine reads it', async () => {
    const revoked = Proxy.revocable({ outcome: 'already' }, {});
    revoked.revoke();
    const throwing = new Proxy(
      { outcome: 'already' },
      {
        get() {
          throw new Error('PLANTED');
        },
        getOwnPropertyDescriptor() {
          throw new Error('PLANTED');
        },
      }
    );

    for (const answer of [revoked.proxy, throwing]) {
      const { text: out, failed, level } = await answered(answer);

      expect(out).toBe(
        'Settings csp: failed: the writer stopped with an error'
      );
      expect(failed).toBe(true);
      expect(level).toBe('error');
    }
  });

  test('an answer that holds no member of its own is not read from a polluted Object.prototype', async () => {
    for (const members of [
      { outcome: 'already' },
      { outcome: 'reset', paths: ['PLANTED'] },
      { outcome: 'failed', message: 'PLANTED' },
    ]) {
      const properties = Object.fromEntries(
        Object.entries(members).map(([key, value]) => [
          key,
          { value, writable: true },
        ])
      );
      const { text: out, failed } = await withPollution(properties, () =>
        answered({})
      );

      expect(out).toBe(NO_RESULT);
      expect(failed).toBe(true);
    }
  });

  test('a path is written out: a control character, a text direction control and a lone surrogate are never raw', async () => {
    const { text: out } = await answered({
      outcome: 'reset',
      paths: ['a\nb', 'x\u202ey', 'z\u001b[31m', 'p\ud800q', 'r\udc00s'],
    });

    expect(out).toBe(
      'Settings csp: reset: a\\u000ab, x\\u202ey, z\\u001b[31m, p\\ud800q, r\\udc00s'
    );
    for (const raw of ['\n', '\u202e', '\u001b', '\ud800', '\udc00']) {
      expect(out).not.toContain(raw);
    }
  });

  test('a pair of surrogates is one character and stays as it is', async () => {
    const { text: out } = await answered({
      outcome: 'reset',
      paths: ['a\ud83d\ude00b'],
    });

    expect(out).toBe('Settings csp: reset: a\ud83d\ude00b');
  });

  test('a list of paths is capped at twenty, and says how many more there are', async () => {
    const paths = Array.from({ length: 25 }, (_, index) => `k${index}`);

    const { text: out } = await answered({ outcome: 'reset', paths });

    expect(out).toBe(
      `Settings csp: reset: ${paths.slice(0, 20).join(', ')} (and 5 more)`
    );
    expect(out).not.toContain('k20');
    expect(
      (await answered({ outcome: 'reset', paths: paths.slice(0, 20) })).text
    ).not.toContain('more');
  });

  test('a very long path, reason and message are cut, and so is a long run of paths', async () => {
    const long = 'x'.repeat(100000);

    const reset = await answered({ outcome: 'reset', paths: [long] });
    const reason = await answered({ outcome: 'not-applicable', reason: long });
    const message = await answered({ outcome: 'failed', message: long });

    for (const { text: out } of [reset, reason, message]) {
      expect(out.length).toBeLessThan(400);
      expect(out).toContain('...');
    }
    const middle = 'm'.repeat(150);
    expect(
      (await answered({ outcome: 'failed', message: middle })).text
    ).toContain(`: ${middle}`);
    expect(
      (await answered({ outcome: 'not-applicable', reason: middle })).text
    ).toContain(`: ${middle}`);
  });

  test('the reason and the message of a writer are written out too', async () => {
    const reason = await answered({
      outcome: 'not-applicable',
      reason: 'a\u202eb\nc',
    });
    const message = await answered({
      outcome: 'failed',
      message: 'a\u202eb\nc',
    });

    expect(reason.text).toBe('Settings csp: not applicable: a\\u202eb\\u000ac');
    expect(message.text).toBe('Settings csp: failed: a\\u202eb\\u000ac');
  });

  test('the realm of a line is written out, and cut: a realm name is data from the tenant', async () => {
    const run = new OperationRun({ unit: 'step' });
    const authn = resetItemsAt(
      {
        deployment: 'cloud',
        scope: everything,
        realms: ['a\u202eb\nc'],
        include: new Set(['authn']),
      },
      rows,
      'realm',
      'first',
      'a\u202eb\nc'
    )[0];

    await runResetItems([authn], {
      dryRun: false,
      allowFailures: false,
      writers: { authn: async () => ({ outcome: 'already' }) },
      run,
      setRealm: () => {},
    });

    expect(text()).toBe(
      'Settings authn (realm a\\u202eb\\u000ac): already at the default'
    );
  });

  test('the line of an item names a table type: it never holds a word of the answer that is not a path, a reason or a message', async () => {
    const { text: out } = await answered({
      outcome: 'already',
      paths: ['PLANTED'],
      message: 'PLANTED',
      reason: 'PLANTED',
      value: 'PLANTED',
    });

    expect(out).toBe('Settings csp: already at the default');
  });
});
