import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';

/**
 * `frodo config delete --preset` in the runner (src/ops/ConfigDeleteOps.ts) with the step functions and the writers
 * replaced: the steps that are left out, what the plan says before the first step, what the question and the copied
 * command say, the values that a reset keeps and the checks before a run. What the steps send to a tenant is in
 * ConfigDeletePresetFakeTenant.test.js.
 */
const printed = [];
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

const {
  runConfigDelete,
  preparePreset,
  confirmationOf,
  neverTouchedLine,
  plannedSteps,
  rerunCommand,
} = await import('../../src/ops/ConfigDeleteOps.ts');
const { loadPreset } = await import('../../src/ops/ConfigDeletePreset.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');
const { DELETE_STEPS } = await import('../../src/ops/ConfigDeleteSteps.ts');
const { settingsWriter } =
  await import('../../src/ops/ConfigDeleteResetWriter.ts');
const { keptValuesOf } = await import('../../src/ops/ConfigDeleteResetCore.ts');
const { quoteForCommandLine } =
  await import('../../src/utils/terminal/CommandLineQuote.ts');

let directory;
beforeAll(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-presetx-'));
});
afterAll(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});
beforeEach(() => {
  printed.length = 0;
});

const text = () => printed.map((entry) => entry.msg).join('\n');
const lines = () => printed.map((entry) => entry.msg);

let files = 0;
function fromFile(members) {
  const file = path.join(directory, `${++files}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify({ kind: 'preset', schema: 1, ...members })
  );
  return loadPreset(file).preset;
}
const builtIn = (name) => loadPreset(name).preset;
const nothingFound = { kept: [], notFound: [], notes: [] };
const withPreset = (preset, resolution = nothingFound) => ({
  preset,
  resolution,
});

function request(overrides = {}) {
  return {
    deployment: 'cloud',
    host: 'openam-matrix.example.com',
    scope: scopeOf({}),
    realms: ['alpha', 'bravo'],
    skippedRealms: [],
    self: [{ category: 'service account', id: 'sa-1' }],
    dryRun: false,
    allowFailures: false,
    force: false,
    ...overrides,
  };
}

/** Step functions that record what they were given, and writers that record their context. */
function recorder({ resetAnswer = { outcome: 'already' } } = {}) {
  const calls = [];
  const contexts = [];
  const resets = [];
  let realm = '/';
  const runs = {};
  for (const step of DELETE_STEPS) {
    runs[step.name] = async (context) => {
      calls.push(step.name);
      contexts.push({ name: step.name, ...context });
      return true;
    };
  }
  const writers = new Proxy(
    {},
    {
      getOwnPropertyDescriptor: (_, type) => ({
        configurable: true,
        value: async (context) => {
          resets.push({ type, ...context });
          return typeof resetAnswer === 'function'
            ? resetAnswer(type, context)
            : resetAnswer;
        },
      }),
    }
  );
  return {
    calls,
    contexts,
    resets,
    deps: {
      runs,
      resets: writers,
      setRealm: (name) => {
        realm = name;
      },
      getRealm: () => realm,
      now: () => new Date('2026-12-30T00:00:00Z'),
    },
  };
}

describe('the steps of a preset', () => {
  test('a type that is left alone has no step, and the steps that run are told so', async () => {
    const { calls, contexts, deps } = recorder();

    const outcome = await runConfigDelete(
      request({
        preset: withPreset(fromFile({ exclude: ['oauth-clients', 'themes'] })),
      }),
      deps
    );

    expect(outcome.ok).toBe(true);
    expect(calls).not.toContain('oauth-clients');
    expect(calls).not.toContain('themes');
    expect(calls).toContain('journeys');
    const journeys = contexts.find((c) => c.name === 'journeys');
    expect([...journeys.leftAlone].sort()).toEqual(['oauth-clients', 'themes']);
  });

  test('sandbox leaves out cors and keeps the baseurl service, and its spare answers for it only', async () => {
    const { calls, contexts, deps } = recorder();

    await runConfigDelete(
      request({ preset: withPreset(builtIn('sandbox')) }),
      deps
    );

    expect(calls).not.toContain('cors');
    expect(calls).not.toContain('telemetry');
    const services = contexts.find((c) => c.name === 'services');
    expect(services.spare({ id: 'baseurl' })).toEqual({
      reason: 'kept by the preset',
      refused: false,
    });
    expect(services.spare({ id: 'email' })).toBeUndefined();
    const scripts = contexts.find((c) => c.name === 'scripts');
    expect(scripts.spare({ id: 'baseurl' })).toBeUndefined();
  });

  test('without a preset nothing is left alone or spared', async () => {
    const { calls, contexts, deps } = recorder();

    await runConfigDelete(request(), deps);

    expect(calls).toContain('cors');
    const services = contexts.find((c) => c.name === 'services');
    expect([...services.leftAlone]).toEqual([]);
    expect(services.spare).toBeUndefined();
    expect(services.filterKeeps).toEqual([]);
    expect(text()).not.toContain('Preset:');
    expect(text()).not.toContain('The preset');
  });

  test('what a preset includes adds the step, as --include does', () => {
    const steps = plannedSteps(
      request({
        preset: withPreset(fromFile({ include: ['telemetry'] })),
      })
    );
    expect(steps.map((step) => step.name)).toContain('telemetry');
    expect(steps.map((step) => step.name)).not.toContain('secrets');
  });

  test('a name of the preset that the run does not reach is said with its own words', async () => {
    const { deps } = recorder();

    await runConfigDelete(
      request({
        dryRun: true,
        scope: scopeOf({ static: true }),
        preset: withPreset(fromFile({ include: ['telemetry'] })),
      }),
      deps
    );

    expect(text()).toContain(
      'The preset includes telemetry, but the scope is static only, so no log exporter is deleted.'
    );
    expect(text()).not.toContain('--include telemetry was given');
  });
});

describe('what the plan says about a preset', () => {
  const resolution = {
    kept: [
      {
        type: 'services',
        realm: 'alpha',
        one: 'service',
        many: 'services',
        names: ['baseurl', 'validation'],
        ids: ['baseurl', 'validation'],
        patterns: ['val*'],
      },
      {
        type: 'services',
        realm: 'bravo',
        one: 'service',
        many: 'services',
        names: ['baseurl'],
        ids: ['baseurl'],
        patterns: [],
      },
      {
        type: 'schedules',
        one: 'schedule',
        many: 'schedules',
        names: ['night\u001bly'],
        ids: ['night\u001bly'],
        patterns: [],
      },
    ],
    notFound: ["'x' (keep.objects.services)"],
    notes: ['Preset: a note.'],
  };

  test('before the first step: the preset, what it keeps, what is not found and the notes', async () => {
    const { deps } = recorder();

    await runConfigDelete(
      request({
        dryRun: true,
        preset: withPreset(builtIn('sandbox'), resolution),
      }),
      deps
    );

    const all = lines();
    const at = all.indexOf(
      'Preset: sandbox, built in, extends standard: Sandbox: empty the tenant, keep the plumbing'
    );
    expect(at).toBeGreaterThan(0);
    expect(all.slice(at, at + 12)).toEqual([
      'Preset: sandbox, built in, extends standard: Sandbox: empty the tenant, keep the plumbing',
      'Kept by the preset:',
      '  types left alone: cookie-domains, cors, email-provider, telemetry',
      '  realm alpha:',
      "    services 'baseurl', 'validation' (val*)",
      '  realm bravo:',
      "    service 'baseurl'",
      "  schedule 'night\\u001bly'",
      'Not found here (the run goes on):',
      "  'x' (keep.objects.services)",
      'Preset: a note.',
      expect.stringMatching(/^Step 1\//),
    ]);
    expect(all.at(-1)).toContain(
      'The preset kept 4 objects and left 4 types alone.'
    );
    expect(all.at(-1)).toContain('not included or left alone by the preset');
  });

  test('the file of a preset is named with its digest', async () => {
    const { deps } = recorder();
    const preset = fromFile({ title: 'Ours', extends: 'sandbox' });

    await runConfigDelete(
      request({ dryRun: true, preset: withPreset(preset) }),
      deps
    );

    expect(text()).toContain(
      `Preset: ${preset.argument}, extends sandbox (sha256 ${preset.digest}): Ours`
    );
  });

  test('the types that are left alone are not listed as added by --include', () => {
    const subject = request({ preset: withPreset(builtIn('sandbox')) });
    const line = neverTouchedLine(subject, plannedSteps(subject));
    expect(line).not.toContain('--include telemetry');
    expect(line).toContain('--include secrets adds them');
  });

  test('the question names the preset and counts what it keeps and what is not found', () => {
    const subject = request({
      preset: withPreset(builtIn('sandbox'), resolution),
    });
    const { warning } = confirmationOf(
      subject,
      plannedSteps(subject),
      undefined
    );
    expect(warning).toContain(
      'The preset sandbox keeps 4 objects and leaves 4 types alone, as the plan above says. 1 entry of it was not found here: see the plan above.'
    );
  });

  test('without --reset, one line says that what it says about settings has no effect', async () => {
    const preset = fromFile({
      include: ['authn'],
      keep: { values: { 'ui-config': ['configuration.x'] } },
    });
    const { deps } = recorder();
    await runConfigDelete(
      request({ dryRun: true, preset: withPreset(preset) }),
      deps
    );
    expect(text()).toContain(
      'Preset: without --reset nothing is reset, so what it says about settings has no effect.'
    );
  });
});

describe('a reset with a preset', () => {
  test('a settings type that is left alone is not written, and its line says so', async () => {
    const { resets, deps } = recorder();

    await runConfigDelete(
      request({
        reset: true,
        preset: withPreset(
          fromFile({ exclude: ['kba', 'authn'], include: ['audit'] })
        ),
      }),
      deps
    );

    expect(resets.map((r) => r.type)).not.toContain('kba');
    expect(resets.map((r) => r.type)).not.toContain('authn');
    expect(resets.map((r) => r.type)).toContain('audit');
    expect(resets.map((r) => r.type)).toContain('ui-config');
    expect(text()).toContain('Settings kba: left alone by the preset');
    expect(text()).toContain(
      'Settings authn (realm alpha): left alone by the preset'
    );
  });

  test('a writer is given the paths to keep, for its realm, and the plan lists them', async () => {
    const { resets, contexts, deps } = recorder();
    const preset = fromFile({
      include: ['authn'],
      keep: {
        values: {
          'ui-config': ['configuration.b', 'configuration.a'],
          cors: ['initParams.allowedOrigins'],
        },
        realms: { bravo: { values: { authn: ['general.url'] } } },
      },
    });

    await runConfigDelete(
      request({ reset: true, dryRun: true, preset: withPreset(preset) }),
      deps
    );

    const given = (type, realm) =>
      resets.find((r) => r.type === type && r.realm === realm).keep;
    expect(given('ui-config', undefined)).toEqual([
      ['configuration', 'b'],
      ['configuration', 'a'],
    ]);
    expect(given('authn', 'alpha')).toBeUndefined();
    expect(given('authn', 'bravo')).toEqual([['general', 'url']]);
    expect(given('kba', undefined)).toBeUndefined();
    expect(contexts.find((c) => c.name === 'cors').filterKeeps).toEqual([
      ['initParams', 'allowedOrigins'],
    ]);
    expect(text()).toContain(
      '  values kept on reset: authn (realm bravo) general.url; cors initParams.allowedOrigins; ui-config configuration.a, configuration.b'
    );
  });

  test('the answer of a writer says what was kept', async () => {
    const { deps } = recorder({
      resetAnswer: (type) =>
        type === 'ui-config'
          ? { outcome: 'reset', paths: ['a'], kept: ['b'] }
          : type === 'kba'
            ? { outcome: 'already', kept: ['c'] }
            : { outcome: 'already' },
    });

    await runConfigDelete(request({ reset: true, dryRun: true }), deps);

    expect(text()).toContain('Settings ui-config: would reset: a (kept: b)');
    expect(text()).toContain(
      'Settings kba: already at the default, apart from what is kept (kept: c)'
    );
  });
});

describe('the checks before a run', () => {
  const listers = (ids) => ({
    services: {
      one: 'service',
      many: 'services',
      list: async () => ids.map((id) => ({ names: [id], shown: id })),
    },
  });

  test('add what neither the tenant nor the default holds to what is not found, and put the realm back', async () => {
    const { deps } = recorder({
      resetAnswer: (type) =>
        type === 'ui-config'
          ? { outcome: 'already', missing: [{ path: 'nothing' }] }
          : { outcome: 'already' },
    });
    const preset = fromFile({
      keep: {
        objects: { services: ['gone'] },
        values: { 'ui-config': ['nothing'] },
      },
    });

    const prepared = await preparePreset(
      request({ reset: true }),
      preset,
      ['/', 'alpha', 'bravo'],
      { ...deps, listers: listers(['baseurl']) }
    );

    expect(prepared.resolution.notFound).toEqual([
      "'gone' (keep.objects.services)",
      'value nothing of ui-config',
    ]);
    expect(deps.getRealm()).toBe('/');
  });

  test('a required object that is missing refuses', async () => {
    const { deps } = recorder();
    const prepared = await preparePreset(
      request(),
      fromFile({ require: { services: ['gone'] } }),
      ['/', 'alpha', 'bravo'],
      { ...deps, listers: listers(['baseurl']) }
    );
    expect(prepared.refusal).toContain(
      'requires what this tenant does not have'
    );
    expect(deps.getRealm()).toBe('/');
  });
});

describe('the copied command', () => {
  test('carries --preset, quoted where the shell needs it', () => {
    expect(rerunCommand({ host: 'matrix', preset: 'sandbox' })).toBe(
      'frodo config delete --all --preset sandbox --yes matrix'
    );
    const line = rerunCommand({
      host: 'matrix',
      reset: true,
      preset: "./my presets/it's.json",
    });
    expect(line).toBe(
      `frodo config delete --all --reset --preset ${quoteForCommandLine("./my presets/it's.json")} --yes matrix`
    );
    expect(quoteForCommandLine("./my presets/it's.json", false)).toBe(
      `'./my presets/it'\\''s.json'`
    );
  });

  test('without a preset nothing changes', () => {
    expect(rerunCommand({ host: 'matrix' })).toBe(
      'frodo config delete --all --yes matrix'
    );
  });
});

describe('the ESVs with a preset', () => {
  const report = {
    checked: new Set(['esv-used', 'esv-free', 'esv-kept']),
    keeps: new Map([['esv-used', { reason: 'used by x', doubt: false }]]),
    unread: [],
    notes: [],
  };
  const scanOf = (calls) => async (given) => {
    calls.push(given);
    return report;
  };

  test('a variable that the preset keeps is kept by the preset, one that is used by what uses it', async () => {
    const calls = [];
    const { contexts, deps } = recorder();
    await runConfigDelete(
      request({
        preset: withPreset(
          fromFile({ keep: { objects: { variables: ['esv-kept'] } } })
        ),
      }),
      { ...deps, scanEsvUses: scanOf(calls) }
    );
    const { spare } = contexts.find((c) => c.name === 'variables');
    expect(spare({ id: 'esv-kept' })).toEqual({
      reason: 'kept by the preset',
      refused: false,
    });
    expect(spare({ id: 'esv-used' })).toEqual({
      reason: 'used by x',
      refused: false,
    });
    expect(spare({ id: 'esv-free' })).toBeUndefined();
  });

  test('without the look-up the steps of the ESVs have no spare, also with a preset, so they delete none', async () => {
    const { contexts, deps } = recorder();
    await runConfigDelete(
      request({ preset: withPreset(builtIn('sandbox')) }),
      deps
    );
    expect(contexts.find((c) => c.name === 'variables').spare).toBeUndefined();
    expect(contexts.find((c) => c.name === 'services').spare).toBeDefined();
  });

  test('a plan counts what the preset keeps, and the values that a reset keeps, as left', async () => {
    const calls = [];
    const { deps } = recorder();
    const preset = fromFile({
      exclude: ['connectors'],
      keep: { values: { 'ui-config': ['configuration.a'] } },
    });
    await runConfigDelete(
      request({
        dryRun: true,
        reset: true,
        preset: withPreset(preset, {
          kept: [
            {
              type: 'services',
              realm: 'alpha',
              one: 'service',
              many: 'services',
              names: ['baseurl'],
              ids: ['baseurl'],
              patterns: [],
            },
          ],
          notFound: [],
          notes: [],
        }),
      }),
      { ...deps, scanEsvUses: scanOf(calls) }
    );
    const { standing } = calls[0];
    expect([...standing.stays]).toEqual(
      expect.arrayContaining([
        'alpha/services:baseurl',
        'alpha/apps:connector',
        'bravo/apps:connector',
      ])
    );
    expect(standing.stays.has('alpha/apps:mapping')).toBe(false);
    expect(standing.reset.has('/ui-config')).toBe(true);
    expect(standing.kept.get('/ui-config')).toEqual([['configuration', 'a']]);
  });
});

describe('the values that a reset keeps', () => {
  const target = () => ({
    configuration: { a: 'default', list: ['d'] },
    top: 'default',
  });
  const current = () => ({
    configuration: { a: 'mine', list: ['m', 'n'], extra: { deep: 1 } },
    top: 'default',
  });
  const keep = (...paths) =>
    keptValuesOf({
      current: current(),
      target: target(),
      keep: paths.map((p) => p.split('.')),
    });

  test('the tenant value goes into the target, also where the default holds another one', () => {
    const result = keep('configuration.a', 'configuration.list', 'top');
    expect(result.target.configuration.a).toBe('mine');
    expect(result.target.configuration.list).toEqual(['m', 'n']);
    // the same value as the default is not said as kept
    expect(result.kept).toEqual(['configuration.a', 'configuration.list']);
    expect(result.missing).toEqual([]);
  });

  test('a path that the tenant lacks is absent in the target', () => {
    const result = keptValuesOf({
      current: { other: 1 },
      target: target(),
      keep: [['top']],
    });
    expect('top' in result.target).toBe(false);
    expect(result.kept).toEqual(['top']);
  });

  test('a part of the tenant that the default has no member for is made', () => {
    const result = keep('configuration.extra.deep');
    expect(result.target.configuration.extra).toEqual({ deep: 1 });
    expect(result.kept).toEqual(['configuration.extra.deep']);
  });

  test('a path that neither holds changes nothing, and a near path is named', () => {
    const result = keep('configuration.A', 'nothing.here');
    expect(result.target).toEqual(target());
    expect(result.missing).toEqual([
      { path: 'configuration.A', near: 'configuration.a' },
      { path: 'nothing.here', near: undefined },
    ]);
  });

  test('a path through a list is a path of nothing', () => {
    const result = keep('configuration.list.x');
    expect(result.missing.map((m) => m.path)).toEqual(['configuration.list.x']);
  });

  test('a kept value with no place in the target is refused', () => {
    expect(() =>
      keptValuesOf({
        current: { a: { b: 1 } },
        target: { a: 'text' },
        keep: [['a', 'b']],
      })
    ).toThrow('a kept value cannot be put back into the default');
  });

  test('the inputs are not changed', () => {
    const before = target();
    const tenant = current();
    keptValuesOf({
      current: tenant,
      target: before,
      keep: [['configuration', 'a']],
    });
    expect(before).toEqual(target());
    expect(tenant).toEqual(current());
  });

  test('a writer keeps them, writes the whole object and reads it back', async () => {
    let held = current();
    const write = jest.fn(async (written) => {
      held = written;
    });
    const writer = settingsWriter(() => ({
      read: async () => held,
      write,
    }));
    const row = {
      type: 'ui-config',
      scope: 'global',
      default: target(),
      keep: [],
    };

    const answer = await writer({
      step: { type: 'ui-config' },
      row,
      dryRun: false,
      keep: [['configuration', 'a'], ['gone']],
    });

    expect(answer).toEqual({
      outcome: 'reset',
      paths: ['configuration.extra', 'configuration.list'],
      kept: ['configuration.a'],
      missing: [{ path: 'gone', near: undefined }],
    });
    expect(write.mock.calls[0][0].configuration.a).toBe('mine');
  });
});
