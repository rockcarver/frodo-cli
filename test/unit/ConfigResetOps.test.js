import { jest } from '@jest/globals';
import { baselineOf, ROW_TYPES, rowOf } from '../utils/ResetRows.js';

/**
 * The runner of `frodo config reset --all` (src/ops/ConfigResetOps.ts): the reset of `config delete --all --reset` without
 * the delete. The rows are made up and the writers are injected, so nothing here can reach a tenant. What the real command
 * sends is in ConfigResetCli.test.js.
 */
const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error) => printed.push({ msg: String(error), type: 'error' }),
  debugMessage: () => {},
  verboseMessage: () => {},
}));
jest.unstable_mockModule('../../src/utils/interactive/NavigationMenu', () => ({
  renderFramedBox: ({ lines }) => lines.map((line) => line.plain).join('\n'),
}));
jest.unstable_mockModule('../../src/utils/interactive/TerminalWidth', () => ({
  terminalFrameWidth: () => 80,
}));
// the reset of the CORS filter is injected; its module reaches the library and the files
jest.unstable_mockModule('../../src/ops/configManager/FrConfigCorsOps', () => ({
  configManagerResetCorsFilterOutcome: async () => {
    throw new Error('the filter of a test is injected');
  },
}));
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {},
  state: {},
}));

const { resetConfirmationOf, runConfigReset, STEP_RESETS } =
  await import('../../src/ops/ConfigResetOps.ts');
const { rerunCommand } = await import('../../src/ops/ConfigDeleteOps.ts');
const { RESET_INCLUDE_NAMES, parseResetInclude } =
  await import('../../src/ops/ConfigDeleteInclude.ts');
const { deploymentMapReset } =
  await import('../../src/ops/ConfigDeleteReset.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');

const lines = () => printed.map((entry) => entry.msg);
const text = () => lines().join('\n');
const NOW = new Date('2026-12-01T00:00:00Z');
const ALL_GUARDED = new Set(RESET_INCLUDE_NAMES);

const request = (overrides = {}) => ({
  deployment: 'cloud',
  host: 'openam-matrix.example.com',
  scope: scopeOf({}),
  realms: ['alpha', 'bravo'],
  skippedRealms: [],
  self: [],
  dryRun: false,
  allowFailures: false,
  force: false,
  include: new Set(),
  reset: true,
  ...overrides,
});

/** The writers of one run, which record where they ran in one list. */
function world({ answers = {}, cors = 'reset' } = {}) {
  const calls = [];
  let realm = '/';
  const resets = Object.create(null);
  for (const type of ROW_TYPES) {
    resets[type] = async (context) => {
      calls.push(
        `reset ${type}@${context.realm ?? '-'}${context.dryRun ? ' (plan)' : ''}`
      );
      const answer = answers[type] ?? answers[`${type}@${context.realm}`];
      return answer ?? { outcome: 'reset', paths: [`${type}.key`] };
    };
  }
  return {
    calls,
    deps: {
      resets,
      stepResets: {
        cors: async (dryRun) => {
          calls.push(`cors${dryRun ? ' (plan)' : ''}`);
          return cors;
        },
      },
      baselines: { cloud: baselineOf() },
      shippedRows: {},
      setRealm: (name) => {
        realm = name;
      },
      getRealm: () => realm,
      now: () => NOW,
    },
  };
}

beforeEach(() => {
  printed.length = 0;
});

describe('what a run of config reset writes', () => {
  test('without --include the safe types of the tenant: the CORS filter first, then the rows, and no realm type', async () => {
    const { calls, deps } = world();

    const outcome = await runConfigReset(request(), deps);

    expect(outcome).toEqual({ ok: true, complete: true });
    expect(calls).toEqual(['cors', 'reset kba@-', 'reset ui-config@-']);
    for (const type of ['authn', 'org-privileges', 'password-policy']) {
      for (const realm of ['alpha', 'bravo']) {
        expect(text()).toContain(
          `Settings ${type} (realm ${realm}): spared: guarded, add --include ${type}`
        );
      }
    }
  });

  test('with every guarded type: each realm type once for each realm, then the tenant types, safe ones first', async () => {
    const { calls, deps } = world();

    await runConfigReset(request({ include: ALL_GUARDED }), deps);

    expect(calls).toEqual([
      'reset authn@alpha',
      'reset org-privileges@alpha',
      'reset password-policy@alpha',
      'reset authn@bravo',
      'reset org-privileges@bravo',
      'reset password-policy@bravo',
      'cors',
      'reset kba@-',
      'reset ui-config@-',
      'reset access-config@-',
      'reset audit@-',
      'reset cookie-domains@-',
      'reset csp@-',
      'reset email-provider@-',
      'reset idm-authentication@-',
    ]);
  });

  test('every type with a default is reached by one run that includes every guarded type', async () => {
    const { calls, deps } = world();

    await runConfigReset(request({ include: ALL_GUARDED }), deps);

    const reached = new Set(
      calls.map((call) => call.replace(/^reset /, '').replace(/@.*/, ''))
    );
    for (const entry of deploymentMapReset.cloud) {
      if (entry.source === 'none') {
        expect(text()).toContain(
          `Settings ${entry.type}: no verified default: kept`
        );
        continue;
      }
      expect(reached).toContain(entry.type);
    }
  });

  test('--global-only resets no realm type and no realm', async () => {
    const { calls, deps } = world();

    await runConfigReset(
      request({
        scope: scopeOf({ globalOnly: true }),
        realms: [],
        include: ALL_GUARDED,
      }),
      deps
    );

    expect(calls.some((call) => /@(alpha|bravo)/.test(call))).toBe(false);
    expect(calls).toContain('reset csp@-');
    expect(text()).toContain(
      '--include authn was given, but this run does not reach it'
    );
  });

  test('--realm-only resets the realm types of the one realm and nothing of the tenant', async () => {
    const { calls, deps } = world();

    await runConfigReset(
      request({
        scope: scopeOf({ realmOnly: true }),
        realms: ['bravo'],
        include: new Set(['authn']),
      }),
      deps
    );

    expect(calls).toEqual(['reset authn@bravo']);
  });

  test('a plan calls every writer and the filter as a dry run', async () => {
    const { calls, deps } = world();

    await runConfigReset(
      request({ dryRun: true, include: new Set(['authn']) }),
      deps
    );

    expect(calls.length).toBeGreaterThan(3);
    for (const call of calls) expect(call).toContain('(plan)');
    expect(text()).toContain('would reset: kba.key');
  });

  test('the active realm is put back', async () => {
    const { deps } = world();
    let realm = 'alpha';
    deps.setRealm = (name) => {
      realm = name;
    };
    deps.getRealm = () => realm;

    await runConfigReset(request({ include: ALL_GUARDED }), deps);

    expect(realm).toBe('alpha');
  });

  test('the head names the tenant, the realms and what is never touched, and nothing is said of a delete', async () => {
    const { deps } = world();

    await runConfigReset(
      request({ skippedRealms: ['the root realm (/) is never visited'] }),
      deps
    );

    expect(lines()[0]).toBe(
      'Settings reset: openam-matrix.example.com (cloud), realms alpha, bravo and the tenant settings'
    );
    expect(text()).toContain('Skipped: the root realm (/) is never visited.');
    expect(text()).toContain(
      'Nothing is deleted or created: only the settings are written. Never touched: custom domains (the custom domains of the tenant and the DNS aliases of a realm), admin federation, certificates, service accounts, log keys.'
    );
    expect(text()).toContain('and nothing is deleted or created.');
    // three settings of each of two realms, the nine row types of the tenant and the CORS filter
    expect(text()).toContain('Summary: 16 settings checked, nothing deleted.');
    expect(text()).not.toMatch(/Step \d|Whole-configuration|would delete/);
  });
});

describe('the exit code of a run and whether a plan is complete', () => {
  test.each([
    ['failed', { outcome: 'failed', message: 'cannot be read' }, false],
    [
      'refused as missing',
      { outcome: 'refused', message: 'x does not exist', unread: false },
      true,
    ],
    [
      'refused as unverified',
      { outcome: 'refused', message: 'x cannot be verified', unread: true },
      false,
    ],
    ['unreadable', { outcome: 'zz' }, false],
  ])(
    'a writer that answers %s is not ok, and the plan is complete: %s',
    async (_what, answer, complete) => {
      const { deps } = world({ answers: { kba: answer } });

      const outcome = await runConfigReset(request({ dryRun: true }), deps);

      expect(outcome).toEqual({ ok: false, complete });
    }
  );

  test('one type that fails does not stop the others, and the summary names it', async () => {
    const { calls, deps } = world({
      answers: { kba: { outcome: 'failed', message: 'the write failed' } },
    });

    const outcome = await runConfigReset(request(), deps);

    expect(outcome.ok).toBe(false);
    expect(calls).toContain('reset ui-config@-');
    expect(text()).toContain('Settings kba: failed: the write failed');
    expect(text()).toContain('settings kba: see the line above');
    expect(text()).toContain('The reset is partly done.');
  });

  test('--allow-failures forgives a failed read or write and not a refusal', async () => {
    const failed = world({
      answers: { kba: { outcome: 'failed', message: 'the write failed' } },
    });
    expect(
      await runConfigReset(request({ allowFailures: true }), failed.deps)
    ).toEqual({ ok: true, complete: false });

    const refused = world({
      answers: {
        kba: { outcome: 'refused', message: 'x', unread: false },
      },
    });
    expect(
      await runConfigReset(request({ allowFailures: true }), refused.deps)
    ).toEqual({ ok: false, complete: true });
  });

  test('a CORS filter that cannot be reset fails the run unless failures are allowed; one that is not there does not', async () => {
    const failed = await runConfigReset(
      request(),
      world({ cors: 'failed' }).deps
    );
    expect(failed).toEqual({ ok: false, complete: false });

    expect(
      await runConfigReset(
        request({ allowFailures: true }),
        world({ cors: 'failed' }).deps
      )
    ).toEqual({ ok: true, complete: false });

    for (const outcome of ['not-found', 'already', 'reset']) {
      expect(
        await runConfigReset(request(), world({ cors: outcome }).deps)
      ).toEqual({ ok: true, complete: true });
    }
  });

  test('a step of the table that resets and has no reset here fails, and nothing else is run in its place', async () => {
    const { calls, deps } = world();
    deps.stepResets = {};

    const outcome = await runConfigReset(request(), deps);

    expect(outcome.ok).toBe(false);
    expect(calls).not.toContain('cors');
    expect(text()).toContain('Settings cors: failed: no reset for this type');
  });

  test('every step of the table that resets a type has its reset', () => {
    const steps = deploymentMapReset.cloud
      .filter((entry) => entry.source === 'step')
      .map((entry) => entry.step);
    expect(Object.keys(STEP_RESETS).sort()).toEqual([...steps].sort());
  });

  test('rows that cannot be trusted refuse the whole run before anything is written', async () => {
    const { calls, deps } = world();
    deps.baselines = {
      cloud: baselineOf({
        settings: [{ ...rowOf('kba'), keep: ['z', 'a'] }],
      }),
    };

    const outcome = await runConfigReset(request(), deps);

    expect(outcome).toEqual({ ok: false, complete: false });
    expect(calls).toEqual([]);
    expect(text()).toContain('Nothing was changed.');
  });
});

describe('the question and the copyable line of config reset', () => {
  test('the question names the settings that are overwritten and the guarded types that are included', () => {
    const { deps } = world();
    const { what, warning } = resetConfirmationOf(
      request({ include: new Set(['audit']) }),
      NOW,
      {},
      deps.baselines.cloud
    );

    expect(what).toBe('the settings of openam-matrix.example.com');
    expect(warning).toContain(
      'This overwrites settings of openam-matrix.example.com (cloud) with their verified defaults'
    );
    expect(warning).toContain('Nothing is deleted.');
    expect(warning).toContain(
      'It overwrites these settings objects with their verified default, and what they hold now cannot be recovered from the tenant: cors, kba, ui-config, audit.'
    );
    expect(warning).toContain('The guarded types that were included: audit.');
    expect(warning).not.toContain('--reset');
  });

  test('the footer is the command that resets what the plan shows', () => {
    expect(
      rerunCommand({
        command: 'reset',
        host: 'openam-matrix.example.com',
        realm: 'alpha',
        realmOnly: true,
        globalOnly: true,
        allowFailures: true,
        include: ['authn', 'audit', 'authn', 'secrets', 'x; rm -rf'],
        reset: true,
        force: false,
      })
    ).toBe(
      // the values that --include refuses are in no line
      'frodo config reset --all --realm-only --global-only --allow-failures --yes openam-matrix.example.com alpha'
    );
    expect(
      rerunCommand({
        command: 'reset',
        host: 'h',
        include: ['authn', 'audit', 'authn'],
      })
    ).toBe('frodo config reset --all --include audit --include authn --yes h');
  });
});

describe('the question and the copyable line of a reset with a preset', () => {
  const preset = { builtIn: true, argument: 'sandbox', include: new Set() };

  test('the question says that the preset applies, and what of it was not found', () => {
    const { deps } = world();
    const { warning } = resetConfirmationOf(
      request({
        preset: {
          preset: {
            ...preset,
            exclude: new Set(),
            keep: { values: new Map() },
            realms: new Map(),
          },
          resolution: { kept: [], notFound: ['x'], notes: [] },
        },
      }),
      NOW,
      {},
      deps.baselines.cloud
    );

    expect(warning).toContain(
      'The preset sandbox is applied, as the plan above says. 1 entry of it was not found here: see the plan above.'
    );
  });

  test('the footer carries --preset, without which it would reset what the preset keeps', () => {
    expect(
      rerunCommand({ command: 'reset', host: 'h', preset: 'sandbox' })
    ).toBe('frodo config reset --all --preset sandbox --yes h');
  });
});

describe('the names that --include of config reset takes', () => {
  test('are the guarded types with a default, and no name of a step that deletes', () => {
    expect([...RESET_INCLUDE_NAMES].sort()).toEqual(
      deploymentMapReset.cloud
        .filter((entry) => entry.guarded && entry.source !== 'none')
        .map((entry) => entry.type)
        .sort()
    );
    for (const name of RESET_INCLUDE_NAMES) {
      expect(parseResetInclude([name])).toEqual({ include: new Set([name]) });
    }
  });

  test.each([
    ['secrets', 'config reset deletes nothing'],
    ['telemetry', 'config reset deletes nothing'],
    ['kba', 'config reset --all resets it without it'],
    ['ui-config', 'config reset --all resets it without it'],
    ['cors', 'config reset --all resets it without it'],
    ['config-metadata', 'no default is verified for it'],
    ['nonsense', '--include does not take that name'],
    ['', 'an empty value names nothing'],
  ])('refuses %j with a line that says why', (value, why) => {
    const parsed = parseResetInclude([value]);
    expect(parsed.refusal).toContain(why);
    expect(parsed.refusal).toContain('The names it takes: access-config');
    expect(parsed.refusal).not.toContain('secrets, telemetry');
  });

  test.each([
    ['a text', 'authn'],
    ['a number', 7],
    ['a sparse list', Object.assign(new Array(2), { 1: 'authn' })],
    ['a number in the list', [7]],
    ['a revoked Proxy', (() => { const { proxy, revoke } = Proxy.revocable([], {}); revoke(); return proxy; })()],
  ])('refuses %s', (_what, value) => {
    expect(parseResetInclude(value).refusal).toContain(
      'not a list of names'
    );
  });
});
