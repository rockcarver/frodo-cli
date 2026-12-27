/**
 * `--include <type>` of `frodo config delete`: the check of the names that were
 * typed (src/ops/ConfigDeleteInclude.ts) and the steps that a run plans with and
 * without them (stepsFor of src/ops/ConfigDeleteSteps.ts). The check holds up
 * against what a command line parser can hand it and against a polluted
 * `Object.prototype`: a refusal is a fixed text that never repeats what was typed.
 * The command, the question and the footer are in ConfigDeleteCommand.test.js and
 * ConfigDeleteOps.test.js, what a run sends to a tenant in ConfigDeleteFakeTenant.test.js.
 */
const { INCLUDE_NAMES, parseInclude } =
  await import('../../src/ops/ConfigDeleteInclude.ts');
const { deploymentMapReset } =
  await import('../../src/ops/ConfigDeleteReset.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');
const { deploymentMapDelete, stepsFor } =
  await import('../../src/ops/ConfigDeleteSteps.ts');

/** The sentence that every refusal that names the choices ends with: the names, in the order of the list. */
const TAKES = `The names it takes: ${INCLUDE_NAMES.join(', ')}.`;
const refused = (result) => Object.hasOwn(result, 'refusal');
const names = (steps) => steps.map((step) => step.name);

/** Runs `body` with these own properties on `Object.prototype`, and takes them off again whatever happens. */
function polluted(properties, body) {
  const before = new Map();
  for (const key of Object.keys(properties)) {
    before.set(key, Object.getOwnPropertyDescriptor(Object.prototype, key));
    Object.defineProperty(Object.prototype, key, {
      value: properties[key],
      configurable: true,
      writable: true,
      enumerable: false,
    });
  }
  try {
    return body();
  } finally {
    for (const [key, descriptor] of before) {
      if (descriptor) Object.defineProperty(Object.prototype, key, descriptor);
      else delete Object.prototype[key];
    }
  }
}

describe('the names that --include takes are one list of data', () => {
  test('it holds the ESV secrets, the log exporters and the nine guarded settings types of the table, in the order of the table, and nobody can change it', () => {
    expect(INCLUDE_NAMES).toEqual([
      'secrets',
      'telemetry',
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
    expect(Object.isFrozen(INCLUDE_NAMES)).toBe(true);
  });

  test('the guarded types are the ones that the table says are guarded: the list is made from the table and is not a second list', () => {
    const guarded = deploymentMapReset.cloud
      .filter((entry) => entry.guarded && entry.source !== 'none')
      .map((entry) => entry.type);

    expect(INCLUDE_NAMES.slice(2)).toEqual(guarded);
    expect(guarded).toHaveLength(9);
  });

  test('no safe type and no type without a default is a name', () => {
    for (const type of ['cors', 'kba', 'ui-config', 'config-metadata']) {
      expect(INCLUDE_NAMES).not.toContain(type);
    }
  });
});

describe('parseInclude: what was typed', () => {
  test.each([
    ['the option was not given', undefined, []],
    ['it was given no value', [], []],
    ['secrets', ['secrets'], ['secrets']],
    ['telemetry', ['telemetry'], ['telemetry']],
    ['secrets twice counts once', ['secrets', 'secrets'], ['secrets']],
    [
      'secrets three times counts once',
      ['secrets', 'secrets', 'secrets'],
      ['secrets'],
    ],
  ])('%s is accepted', (_what, values, expected) => {
    const result = parseInclude(values);

    expect(refused(result)).toBe(false);
    expect([...result.include]).toEqual(expected);
  });

  test('a value is read as it is: a name with a blank, another case or a line end is another name, and refused', () => {
    for (const value of [
      ' secrets',
      'secrets ',
      'Secrets',
      'SECRETS',
      'secrets\n',
      'secrets\u0000',
      'secret',
      'secrets,variables',
      'secrets variables',
    ]) {
      expect([value, refused(parseInclude([value]))]).toEqual([value, true]);
    }
  });

  test.each([
    ['unknown', ['reset'], 'does not take that name'],
    ['a name among good ones', ['secrets', 'bogus'], 'does not take'],
    ['a name before a good one', ['bogus', 'secrets'], 'does not take'],
    ['empty', [''], 'needs a name'],
    ['empty after a good name', ['secrets', ''], 'needs a name'],
  ])('%s is refused with the names it takes', (_what, values, words) => {
    const result = parseInclude(values);

    expect(refused(result)).toBe(true);
    expect(result.refusal).toContain(words);
    expect(result.refusal).toContain(TAKES);
    expect(Object.hasOwn(result, 'include')).toBe(false);
  });

  test.each([
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    'valueOf',
    'prototype',
  ])(
    '%s is no name: it is looked up in a list, never in an object',
    (value) => {
      expect(refused(parseInclude([value]))).toBe(true);
      expect(refused(parseInclude(['secrets', value]))).toBe(true);
    }
  );

  test('a value of 100,000 characters is refused, and the refusal does not repeat it', () => {
    const long = 'x'.repeat(100000);

    const result = parseInclude([long]);

    expect(refused(result)).toBe(true);
    expect(result.refusal.length).toBeLessThan(200);
    expect(result.refusal).not.toContain('xxxx');
    // a name that is only too long to be one, and one that starts like a name
    expect(refused(parseInclude([`secrets${long}`]))).toBe(true);
  });

  test('a refusal never repeats what was typed, whatever it holds', () => {
    for (const value of [
      'bogus-name',
      'a\u202eb',
      'line\nbreak',
      '\u001b[31mred',
      'conn --yes',
    ]) {
      const result = parseInclude([value]);
      expect(result.refusal).not.toContain(value);
      expect(result.refusal).toContain(TAKES);
    }
  });

  test.each([
    ['a number', [1]],
    ['null', [null]],
    ['undefined', [undefined]],
    ['an object', [{}]],
    ['a list', [['secrets']]],
    ['a symbol', [Symbol('secrets')]],
    ['a big integer', [1n]],
    ['a function', [() => 'secrets']],
    [
      'an object that reads as the name',
      [{ toString: () => 'secrets', valueOf: () => 'secrets' }],
    ],
    ['a boxed string', [new String('secrets')]],
    ['a boolean', [true]],
  ])(
    '%s as a value is not text: refused with a fixed text',
    (_what, values) => {
      const result = parseInclude(values);

      expect(refused(result)).toBe(true);
      expect(result.refusal).toContain(TAKES);
    }
  );

  test.each([
    ['a text', 'secrets'],
    ['null', null],
    ['a number', 1],
    ['an object that looks like a list', { 0: 'secrets', length: 1 }],
    ['a set', new Set(['secrets'])],
    [
      'an iterable that is not a list',
      { [Symbol.iterator]: () => [][Symbol.iterator]() },
    ],
    ['a boolean', true],
  ])('%s instead of a list is refused', (_what, values) => {
    const result = parseInclude(values);

    expect(refused(result)).toBe(true);
    expect(result.refusal).toContain(TAKES);
  });

  test('a list nested 100,000 levels deep is refused as the value that it is: nothing walks into it', () => {
    let deep = ['secrets'];
    for (let level = 0; level < 100000; level += 1) deep = [deep];

    const result = parseInclude(deep);

    expect(refused(result)).toBe(true);
  });
});

describe('parseInclude: a list that is not what an option holds', () => {
  test.each([
    ['one hole', () => new Array(1)],
    ['a hole among names', () => ['secrets', , 'secrets']],
    ['a hole at the end', () => Object.assign(['secrets'], { length: 2 })],
  ])(
    'a sparse list with %s is refused, and no hole counts as a name',
    (_what, make) => {
      expect(refused(parseInclude(make()))).toBe(true);
    }
  );

  test('a sparse list is refused although Object.prototype has an entry that would fill the hole', () => {
    // the answers are taken inside, and judged outside: the matchers read objects too
    const answers = polluted({ 0: 'secrets', 1: 'secrets' }, () => [
      refused(parseInclude(new Array(1))),
      refused(parseInclude(['secrets', , 'secrets'])),
      refused(parseInclude(Object.assign(['secrets'], { length: 2 }))),
    ]);

    expect(answers).toEqual([true, true, true]);
  });

  test('a getter is never called: the entry is no data, so the list is refused', () => {
    let calls = 0;
    const list = ['secrets'];
    Object.defineProperty(list, 0, {
      get() {
        calls += 1;
        return 'secrets';
      },
      enumerable: true,
    });

    expect(refused(parseInclude(list))).toBe(true);
    expect(calls).toBe(0);
  });

  test('a getter that throws gives the fixed refusal, never a TypeError', () => {
    const list = ['secrets'];
    Object.defineProperty(list, 0, {
      get() {
        throw new Error('boom');
      },
      enumerable: true,
    });

    expect(() => parseInclude(list)).not.toThrow();
    expect(parseInclude(list).refusal).toContain(TAKES);
  });

  test('a revoked proxy gives the fixed refusal, never a TypeError', () => {
    const { proxy, revoke } = Proxy.revocable(['secrets'], {});
    revoke();

    expect(() => parseInclude(proxy)).not.toThrow();
    expect(parseInclude(proxy).refusal).toContain(TAKES);
  });

  test.each([['get'], ['getOwnPropertyDescriptor']])(
    'a proxy that throws on the trap %s gives the fixed refusal',
    (trap) => {
      const proxy = new Proxy(['secrets'], {
        [trap]() {
          throw new Error(`boom in ${trap}`);
        },
      });

      expect(() => parseInclude(proxy)).not.toThrow();
      expect(parseInclude(proxy).refusal).toContain(TAKES);
    }
  );

  /** A list whose length is whatever the test says; its entries are the real ones. */
  const withLength = (length) =>
    new Proxy(['secrets'], {
      get: (target, key, receiver) =>
        key === 'length' ? length : Reflect.get(target, key, receiver),
    });

  test.each([
    ['negative', -1],
    ['a fraction', 1.5],
    ['not a number', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
    ['beyond the safe integers', 2 ** 53],
    ['text', '1'],
    ['nothing', undefined],
  ])(
    'a list whose length is %s is refused with the fixed sentence, as no list',
    (_what, length) => {
      const result = parseInclude(withLength(length));

      expect(refused(result)).toBe(true);
      expect(result.refusal).toContain(TAKES);
      expect(Object.hasOwn(result, 'include')).toBe(false);
    }
  );

  test('a list whose length is zero, negative zero included, includes nothing', () => {
    for (const length of [0, -0]) {
      const result = parseInclude(withLength(length));

      expect(refused(result)).toBe(false);
      expect([...result.include]).toEqual([]);
    }
  });

  test('a list is read once: the length is asked once, and a second answer changes nothing', () => {
    let lengthReads = 0;
    const proxy = new Proxy(['secrets', 'secrets'], {
      get(target, key, receiver) {
        if (key === 'length') {
          lengthReads += 1;
          return lengthReads === 1 ? 1 : 2;
        }
        return Reflect.get(target, key, receiver);
      },
    });

    const result = parseInclude(proxy);

    expect(lengthReads).toBe(1);
    expect([...result.include]).toEqual(['secrets']);
  });

  test('a list that answers differently the second time is used as it was the first time', () => {
    let reads = 0;
    const proxy = new Proxy(['secrets'], {
      getOwnPropertyDescriptor(target, key) {
        if (key === '0') {
          reads += 1;
          return {
            value: reads === 1 ? 'secrets' : 'bogus',
            writable: true,
            enumerable: true,
            configurable: true,
          };
        }
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });

    const result = parseInclude(proxy);

    expect(reads).toBe(1);
    expect([...result.include]).toEqual(['secrets']);
  });

  test('a list of 4,294,967,295 holes is refused at once, and one of 1,001 names is refused too', () => {
    const started = Date.now();
    expect(refused(parseInclude(new Array(2 ** 32 - 1)))).toBe(true);
    expect(refused(parseInclude(new Array(1001).fill('secrets')))).toBe(true);
    expect(Date.now() - started).toBeLessThan(1000);
    // the limit is far above what a person types
    expect([...parseInclude(new Array(1000).fill('secrets')).include]).toEqual([
      'secrets',
    ]);
  });

  test('a polluted Object.prototype changes nothing about the answer', () => {
    const answers = polluted(
      { include: new Set(['secrets']), refusal: 'polluted', secrets: true },
      () => ({
        none: parseInclude(undefined),
        empty: parseInclude([]),
        bad: parseInclude(['bogus']),
        good: parseInclude(['secrets']),
      })
    );

    // nothing given: nothing is included, and nothing is refused
    expect(Object.hasOwn(answers.none, 'include')).toBe(true);
    expect([...answers.none.include]).toEqual([]);
    expect([...answers.empty.include]).toEqual([]);
    // a refusal is the fixed text, not the polluted one, and it has no `include`
    expect(Object.hasOwn(answers.bad, 'include')).toBe(false);
    expect(answers.bad.refusal).toContain(TAKES);
    expect(answers.bad.refusal).not.toContain('polluted');
    // a name is still a name
    expect([...answers.good.include]).toEqual(['secrets']);
  });

  test('the answer is a set of the list order, so that the same names give the same answer', () => {
    expect([...parseInclude(['secrets', 'secrets']).include]).toEqual([
      ...parseInclude(['secrets']).include,
    ]);
  });
});

describe('stepsFor: the secrets and the log exporters are in the plan only when they are included', () => {
  const everything = scopeOf({});
  const withSecrets = new Set(['secrets']);
  const withBoth = new Set(['secrets', 'telemetry']);
  const NAMED = ['secrets', 'telemetry'];

  test('without a name a Cloud run plans 27 steps, and the variables are the last', () => {
    const steps = names(stepsFor('cloud', everything));

    expect(steps).toHaveLength(27);
    for (const name of NAMED) expect(steps).not.toContain(name);
    expect(steps.at(-1)).toBe('variables');
    // an empty set says the same as no set
    expect(names(stepsFor('cloud', everything, new Set()))).toEqual(steps);
  });

  test('with both names it plans 29, the secrets are the last, and the other 27 are the same, in the same order', () => {
    const without = names(stepsFor('cloud', everything));
    const included = names(stepsFor('cloud', everything, withBoth));

    expect(included).toHaveLength(29);
    expect(included.at(-1)).toBe('secrets');
    expect(included.filter((name) => !NAMED.includes(name))).toEqual(without);
    expect(included).toEqual(names(deploymentMapDelete.cloud));
  });

  test.each(NAMED.map((name) => [name]))(
    'the name %s adds its own step and no other',
    (name) => {
      const included = names(stepsFor('cloud', everything, new Set([name])));

      expect(included).toHaveLength(28);
      expect(included.filter((step) => step !== name)).toEqual(
        names(stepsFor('cloud', everything))
      );
    }
  );

  test.each([
    ['--static', { static: true }],
    ['--realm-only', { realmOnly: true }],
    ['--static --global-only', { static: true, globalOnly: true }],
  ])(
    '%s does not reach the secrets or the log exporters, included or not',
    (_scope, options) => {
      const scope = scopeOf(options);

      for (const name of NAMED) {
        expect(names(stepsFor('cloud', scope, withBoth))).not.toContain(name);
      }
      expect(names(stepsFor('cloud', scope, withBoth))).toEqual(
        names(stepsFor('cloud', scope))
      );
    }
  );

  test.each([
    ['--dynamic'],
    ['--global-only'],
    ['--dynamic --global-only'],
    ['--realm-only --global-only'],
  ])('%s reaches both when they are included', (words) => {
    const options = Object.fromEntries(
      words
        .split(' ')
        .map((word) => [
          word.slice(2).replace(/-(\w)/g, (_m, c) => c.toUpperCase()),
          true,
        ])
    );

    for (const name of NAMED) {
      expect(names(stepsFor('cloud', scopeOf(options), withBoth))).toContain(
        name
      );
      expect(names(stepsFor('cloud', scopeOf(options)))).not.toContain(name);
    }
  });

  test.each([['forgeops'], ['classic']])(
    '%s has no secrets and no log exporters to include: the plan is the same with the names',
    (deployment) => {
      expect(names(stepsFor(deployment, everything, withBoth))).toEqual(
        names(stepsFor(deployment, everything))
      );
      for (const name of NAMED) {
        expect(
          names(stepsFor(deployment, everything, withBoth))
        ).not.toContain(name);
      }
    }
  );

  test('a name that no step needs adds nothing, and a hostile name is no name', () => {
    for (const name of ['variables', '__proto__', 'constructor', 'toString']) {
      expect(names(stepsFor('cloud', everything, new Set([name])))).toEqual(
        names(stepsFor('cloud', everything))
      );
    }
  });

  test('a deployment type that is not one of the three has no steps, whatever its name', () => {
    for (const deployment of [
      'unknown',
      '__proto__',
      'constructor',
      'toString',
      'hasOwnProperty',
    ]) {
      expect(stepsFor(deployment, everything, withSecrets)).toEqual([]);
    }
  });

  test('a polluted Object.prototype adds no step and no name', () => {
    const answers = polluted(
      { secrets: true, include: true, has: () => true },
      () => ({
        byDefault: names(stepsFor('cloud', everything)),
        empty: names(stepsFor('cloud', everything, new Set())),
        unknown: stepsFor('polluted', everything),
      })
    );

    for (const name of NAMED) expect(answers.byDefault).not.toContain(name);
    expect(answers.byDefault).toHaveLength(27);
    expect(answers.empty).toHaveLength(27);
    expect(answers.unknown).toEqual([]);
  });
});

describe('parseInclude: the guarded settings types need --reset', () => {
  const GUARDED = INCLUDE_NAMES.slice(2);
  const SAFE = ['cors', 'kba', 'ui-config'];

  test.each(GUARDED.map((name) => [name]))(
    '%s is a name with --reset, and is included',
    (name) => {
      const result = parseInclude([name], true);

      expect(refused(result)).toBe(false);
      expect([...result.include]).toEqual([name]);
    }
  );

  test.each(GUARDED.map((name) => [name]))(
    '%s without --reset is refused before the login: it says what is needed, and does not echo what was typed',
    (name) => {
      for (const reset of [undefined, false, 'true', 1, {}, null]) {
        const result = parseInclude([name], reset);

        expect(refused(result)).toBe(true);
        expect(result.refusal).toContain(`--include ${name} needs --reset`);
        expect(Object.hasOwn(result, 'include')).toBe(false);
      }
      expect(refused(parseInclude([name]))).toBe(true);
    }
  );

  test.each([['secrets'], ['telemetry']])(
    '%s needs nothing: with and without --reset',
    (name) => {
      expect([...parseInclude([name], true).include]).toEqual([name]);
      expect([...parseInclude([name], false).include]).toEqual([name]);
      expect([...parseInclude([name]).include]).toEqual([name]);
    }
  );

  test('the names are kept in the order of the list, whatever order they were typed in, and a name that is typed twice counts once', () => {
    const typed = [
      'org-privileges',
      'audit',
      'telemetry',
      'secrets',
      'audit',
      'access-config',
      'authn',
    ];

    expect([...parseInclude(typed, true).include]).toEqual([
      'secrets',
      'telemetry',
      'access-config',
      'audit',
      'authn',
      'org-privileges',
    ]);
    expect([...parseInclude([...typed].reverse(), true).include]).toEqual([
      ...parseInclude(typed, true).include,
    ]);
  });

  test('all nine, the secrets and the log exporters together are one answer', () => {
    expect([...parseInclude(INCLUDE_NAMES, true).include]).toEqual([
      ...INCLUDE_NAMES,
    ]);
  });

  test.each(SAFE.map((name) => [name]))(
    '%s is reset by --reset alone: the name is refused, with and without --reset, and the refusal says so',
    (name) => {
      for (const reset of [true, false]) {
        const result = parseInclude([name], reset);

        expect(refused(result)).toBe(true);
        expect(result.refusal).toContain(
          `--include does not take ${name}: --reset alone resets it.`
        );
        expect(result.refusal).toContain(TAKES);
      }
    }
  );

  test('config-metadata has no verified default: the name is refused and the refusal says that nothing resets it', () => {
    for (const reset of [true, false]) {
      const result = parseInclude(['config-metadata'], reset);

      expect(refused(result)).toBe(true);
      expect(result.refusal).toContain('no default is verified for it');
      expect(result.refusal).toContain(TAKES);
    }
  });

  test('a good name and a safe one, in either order, is refused as a whole', () => {
    expect(refused(parseInclude(['audit', 'kba'], true))).toBe(true);
    expect(refused(parseInclude(['kba', 'audit'], true))).toBe(true);
  });

  test.each([
    '__proto__',
    'constructor',
    'toString',
    'hasOwnProperty',
    'valueOf',
  ])('%s is no name, with --reset either', (value) => {
    expect(refused(parseInclude([value], true))).toBe(true);
    expect(refused(parseInclude(['audit', value], true))).toBe(true);
  });

  test('a name that is not one of the table is refused without being repeated: only the names of the table are ever written', () => {
    for (const value of ['audit --yes', 'Audit', 'audit\n', 'csp\u202e']) {
      const result = parseInclude([value], true);

      expect(refused(result)).toBe(true);
      expect(result.refusal).not.toContain(value);
      expect(result.refusal).toContain('does not take that name');
    }
  });

  test('a polluted Object.prototype makes no type a name and gives no --reset', () => {
    const answers = polluted(
      { reset: true, audit: true, 'access-config': true },
      () => ({
        withoutReset: parseInclude(['audit']),
        none: parseInclude(undefined),
      })
    );

    expect(refused(answers.withoutReset)).toBe(true);
    expect([...answers.none.include]).toEqual([]);
  });
});
