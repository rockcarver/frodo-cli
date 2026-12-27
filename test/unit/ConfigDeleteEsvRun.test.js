import { jest } from '@jest/globals';

import { baselineOf, ROW_TYPES } from '../utils/ResetRows.js';

/**
 * How the runner of `frodo config delete` asks what uses the ESVs
 * (src/ops/ConfigDeleteOps.ts): when it asks, what a plan counts, what each ESV
 * step is told, and what a kept ESV does to the answer. The steps and the
 * look-up are replaced.
 */
const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({ msg: `${message}: ${error.message}`, type: 'error' }),
  debugMessage: () => undefined,
}));
jest.unstable_mockModule('../../src/utils/interactive/NavigationMenu', () => ({
  renderFramedBox: () => '',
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
const { DELETE_STEPS, ESV_STEPS } = await import(
  '../../src/ops/ConfigDeleteSteps.ts'
);

const text = () => printed.map((entry) => entry.msg).join('\n');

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
  include: new Set(['secrets']),
  ...overrides,
});

const report = (overrides = {}) => ({
  keeps: new Map(),
  checked: new Set(['esv-a', 'esv-s']),
  unread: [],
  notes: [],
  ...overrides,
});

/** The steps and the look-up of one run, which record where they ran in one list. */
function world({ steps = {}, scan = async () => report(), resets } = {}) {
  const calls = [];
  const spares = {};
  const requests = [];
  let realm = '/';
  const runs = {};
  for (const step of DELETE_STEPS) {
    runs[step.name] = async (context) => {
      calls.push(`${step.name}@${realm}`);
      if (context.spare) spares[step.name] = context.spare;
      const answer = steps[step.name];
      return typeof answer === 'function' ? answer(context) : (answer ?? true);
    };
  }
  return {
    calls,
    spares,
    requests,
    deps: {
      runs,
      setRealm: (name) => {
        realm = name;
      },
      getRealm: () => realm,
      now: () => new Date('2026-12-01T00:00:00Z'),
      scanEsvUses: async (asked) => {
        calls.push('look up');
        requests.push({
          ...asked,
          // a copy of the sets as they are at this moment
          ...(asked.standing
            ? {
                standing: Object.fromEntries(
                  Object.entries(asked.standing).map(([key, set]) => [
                    key,
                    new Set(set),
                  ])
                ),
              }
            : {}),
        });
        return scan(asked);
      },
      ...(resets
        ? {
            resets: Object.fromEntries(
              ROW_TYPES.map((type) => [
                type,
                async () => {
                  calls.push(`reset ${type}`);
                  return { outcome: 'reset', paths: ['a'] };
                },
              ])
            ),
            baselines: { cloud: baselineOf() },
            shippedRows: {},
          }
        : {}),
    },
  };
}

beforeEach(() => {
  printed.length = 0;
});

describe('when what uses the ESVs is asked', () => {
  test('once, after every other step and before the steps that delete ESVs', async () => {
    const { calls, requests, deps } = world();

    await runConfigDelete(request(), deps);

    expect(requests).toHaveLength(1);
    expect(calls.slice(-3)).toEqual([
      'look up',
      'variables@bravo',
      'secrets@bravo',
    ]);
    expect(requests[0]).toMatchObject({ secrets: true, iga: true });
    expect(requests[0].self).toEqual(request().self);
  });

  test('a run asks about what it reads, and a plan about what it will leave', async () => {
    const run = world();
    const plan = world();

    await runConfigDelete(request(), run.deps);
    await runConfigDelete(request({ dryRun: true }), plan.deps);

    expect(Object.hasOwn(run.requests[0], 'standing')).toBe(false);
    const { emptied, stays, reset } = plan.requests[0].standing;
    expect([...emptied]).toEqual(
      expect.arrayContaining([
        'alpha/scripts',
        'bravo/scripts',
        '/schedules',
      ])
    );
    expect(emptied.has('/variables')).toBe(false);
    expect([...stays]).toEqual([]);
    expect([...reset]).toEqual([]);
    expect(text()).toContain(
      'This plan counts what the run will neither delete nor reset.'
    );
  });

  test('a plan counts a step that failed or left something as not emptied, and what a step keeps as there', async () => {
    const { requests, deps } = world({
      steps: {
        scripts: false,
        themes: { ok: true, kept: [], left: 1 },
        journeys: {
          ok: true,
          kept: ["journey 'J' in realm 'alpha'"],
          stays: ['J'],
        },
        agents: { ok: true, kept: [], spared: ['own'] },
      },
    });

    await runConfigDelete(request({ dryRun: true }), deps);

    const { emptied, stays } = requests[0].standing;
    expect(emptied.has('alpha/scripts')).toBe(false);
    expect(emptied.has('alpha/themes')).toBe(false);
    expect(emptied.has('alpha/journeys')).toBe(true);
    expect([...stays]).toEqual(
      expect.arrayContaining(['alpha/journeys:J', 'bravo/agents:own'])
    );
  });

  test('a plan counts the settings that the reset writes, the CORS filter of its step included', async () => {
    const { requests, deps } = world({ resets: true });

    await runConfigDelete(
      request({
        dryRun: true,
        reset: true,
        include: new Set(['email-provider', 'authn']),
      }),
      deps
    );

    const { reset } = requests[0].standing;
    expect([...reset]).toEqual(
      expect.arrayContaining([
        'alpha/authn',
        '/email-provider',
        '/kba',
        '/cors',
      ])
    );
    expect(reset.has('/audit')).toBe(false);
  });

  test('the settings of the tenant are reset before what uses the ESVs is asked', async () => {
    const { calls, deps } = world({ resets: true });

    await runConfigDelete(
      request({ reset: true, include: new Set(['email-provider']) }),
      deps
    );

    expect(calls.indexOf('reset email-provider')).toBeGreaterThan(-1);
    expect(calls.indexOf('reset email-provider')).toBeLessThan(
      calls.indexOf('look up')
    );
    expect(calls.indexOf('reset kba')).toBeLessThan(
      calls.indexOf('variables@bravo')
    );
  });

  test('a run that deletes no ESV asks nothing', async () => {
    const { requests, deps } = world();

    await runConfigDelete(
      request({ scope: scopeOf({ static: true }) }),
      deps
    );

    expect(requests).toEqual([]);
  });
});

describe('what the look-up will not see', () => {
  const NOTE = 'Not looked at: something.';
  const noted = (more = {}) => {
    const made = world(more);
    made.deps.esvNotesBeforeDelete = async () => {
      made.calls.push('notes');
      return [NOTE];
    };
    return made;
  };

  test.each([
    ['a run', false],
    ['a plan', true],
  ])(
    '%s says it before the first step, once, also when the look-up says it too',
    async (_what, dryRun) => {
      const { calls, deps } = noted({
        scan: async () => report({ notes: [NOTE, 'Another note.'] }),
      });

      await runConfigDelete(request({ dryRun }), deps);

      expect(calls[0]).toBe('notes');
      const lines = printed.map((entry) => entry.msg);
      expect(lines.filter((line) => line === NOTE)).toHaveLength(1);
      expect(lines.indexOf(NOTE)).toBeLessThan(
        lines.findIndex((line) => line.startsWith('Step 1/'))
      );
      expect(printed.find((entry) => entry.msg === NOTE).type).toBe('warn');
      // what was not said before is still said by the look-up
      expect(lines).toContain('Another note.');
    }
  );

  test('a run that deletes no ESV does not ask', async () => {
    const { calls, deps } = noted();

    await runConfigDelete(request({ scope: scopeOf({ static: true }) }), deps);

    expect(calls).not.toContain('notes');
  });
});

describe('what the steps are told', () => {
  test('only the steps that delete ESVs are told why to keep one', async () => {
    const { spares, deps } = world();

    await runConfigDelete(request(), deps);

    expect(Object.keys(spares).sort()).toEqual([...ESV_STEPS].sort());
  });

  test('an ESV is kept for what uses it, on doubt as a refusal, and when it was not looked at', async () => {
    const { spares, deps } = world({
      scan: async () =>
        report({
          keeps: new Map([
            ['esv-a', { reason: 'used by one', doubt: false }],
            ['esv-s', { reason: 'it may be used', doubt: true }],
          ]),
          checked: new Set(['esv-a', 'esv-s', 'esv-free']),
        }),
    });

    await runConfigDelete(request(), deps);

    const spare = spares.variables;
    expect(spare({ id: 'esv-a' })).toEqual({
      reason: 'used by one',
      refused: false,
    });
    expect(spare({ id: 'esv-s' })).toEqual({
      reason: 'it may be used',
      refused: true,
    });
    expect(spare({ id: 'esv-free' })).toBeUndefined();
    expect(spare({ id: 'esv-new' })).toEqual({
      reason: 'what uses it was not looked up',
      refused: true,
    });
  });

  test('what could not be read and what is not looked at is said once', async () => {
    const { deps } = world({
      scan: async () =>
        report({
          unread: [{ label: "the scripts in realm 'alpha'", why: 'HTTP 500' }],
          notes: ['Not looked at: something.'],
        }),
    });

    await runConfigDelete(request(), deps);

    expect(
      text().match(/Not read: the scripts in realm 'alpha' \(HTTP 500\)\./g)
    ).toHaveLength(1);
    expect(text().match(/Not looked at: something\./g)).toHaveLength(1);
  });

  test('a look-up that fails keeps every ESV', async () => {
    const { spares, deps } = world({
      scan: async () => {
        throw new Error('no variables');
      },
    });

    await runConfigDelete(request(), deps);

    expect(text()).toContain('Error looking up what uses the ESVs');
    expect(spares.variables({ id: 'esv-a' })).toEqual({
      reason: 'what uses it was not looked up',
      refused: true,
    });
  });

  test('without a look-up the steps are told nothing, and they delete nothing then', async () => {
    const { spares, deps } = world();
    delete deps.scanEsvUses;

    await runConfigDelete(request(), deps);

    expect(spares).toEqual({});
  });

  test.each([[false], [true]])(
    'an ESV step that kept one on doubt fails the run, also with --allow-failures %s',
    async (allowFailures) => {
      const { deps } = world({
        steps: {
          variables: {
            ok: true,
            kept: ['environment variables that may be used'],
          },
        },
      });

      const outcome = await runConfigDelete(
        request({ allowFailures }),
        deps
      );

      expect(outcome.ok).toBe(false);
    }
  );

  test('an ESV that is kept for what uses it is no failure', async () => {
    const { deps } = world({
      steps: { variables: { ok: true, kept: [], spared: ['esv-a'] } },
    });

    expect((await runConfigDelete(request(), deps)).ok).toBe(true);
  });
});
