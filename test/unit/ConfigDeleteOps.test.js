import { jest } from '@jest/globals';

/**
 * The runner of `frodo config delete` (src/ops/ConfigDeleteOps.ts) with the
 * step functions replaced: which steps run in which realms and in which order,
 * what a failed step and a kept object do to the answer, what the plan says
 * about the baseline of platform defaults. The steps themselves, and what they
 * send to a tenant, are in ConfigDeleteFakeTenant.test.js.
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
  baselineAgeDays,
  baselineHeadLines,
  headingLine,
  neverTouchedLine,
  confirmationOf,
  rerunCommand,
  BASELINE_OLD_AFTER_DAYS,
} = await import('../../src/ops/ConfigDeleteOps.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');
const { baselineKeys, stepsFor, DELETE_STEPS } =
  await import('../../src/ops/ConfigDeleteSteps.ts');

const text = () => printed.map((entry) => entry.msg).join('\n');

/** The names of `--include` with the ESV secrets in them: the plan has the step `secrets` only with them. */
const SECRETS = new Set(['secrets']);
/** Both names that add a step: with them a Cloud run has all 29. */
const BOTH = new Set(['secrets', 'telemetry']);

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

/** Step functions that record where they ran: a call is `<step>@<realm or ->`. */
function recorder(answers = {}) {
  const calls = [];
  const contexts = [];
  let realm = '/';
  const runs = {};
  for (const step of DELETE_STEPS) {
    runs[step.name] = async (context) => {
      calls.push(`${step.name}@${realm}`);
      contexts.push({ name: step.name, realm, ...context });
      const answer = answers[step.name] ?? answers[`${step.name}@${realm}`];
      return typeof answer === 'function' ? answer(context) : (answer ?? true);
    };
  }
  return {
    calls,
    contexts,
    deps: {
      runs,
      setRealm: (name) => {
        realm = name;
      },
      getRealm: () => realm,
      now: () => new Date('2026-12-01T00:00:00Z'),
    },
  };
}

beforeEach(() => {
  printed.length = 0;
});

describe('the order of a run', () => {
  test('every realm gets the realm steps in order, then the tenant steps run once', async () => {
    const { calls, deps } = recorder();

    const outcome = await runConfigDelete(request(), deps);

    expect(outcome.ok).toBe(true);
    const realmSteps = stepsFor('cloud', scopeOf({}))
      .filter((step) => step.phase === 'realm')
      .map((step) => step.name);
    const globalSteps = stepsFor('cloud', scopeOf({}))
      .filter((step) => step.phase === 'global')
      .map((step) => step.name);
    expect(calls).toEqual([
      ...realmSteps.map((name) => `${name}@alpha`),
      ...realmSteps.map((name) => `${name}@bravo`),
      ...globalSteps.map((name) => `${name}@bravo`),
    ]);
  });

  test('the active realm is put back at the end, whatever happened', async () => {
    const { deps } = recorder({
      journeys: async () => {
        throw new Error('boom');
      },
    });
    let realm = '/';
    const sets = [];
    deps.setRealm = (name) => {
      realm = name;
      sets.push(name);
    };
    deps.getRealm = () => realm;

    await runConfigDelete(request(), deps);

    expect(sets.at(-1)).toBe('/');
    expect(realm).toBe('/');
  });

  test('the plan numbers the steps by their place in the order, and names the realm', async () => {
    const { deps } = recorder();

    await runConfigDelete(request({ dryRun: true, include: SECRETS }), deps);

    const total = stepsFor('cloud', scopeOf({}), SECRETS).length;
    expect(text()).toContain(`Step 1/${total} applications (realm alpha)`);
    expect(text()).toContain(`Step ${total}/${total} environment secrets`);
    expect(text()).toContain(`Summary: ${total} steps planned`);
  });

  test('a step is told whether it is a plan, whether failures are forgiven, and what ran before it in the realm', async () => {
    const { contexts, deps } = recorder();

    await runConfigDelete(
      request({ dryRun: true, allowFailures: true, force: true }),
      deps
    );

    const journeys = contexts.find(
      (c) => c.name === 'journeys' && c.realm === 'bravo'
    );
    expect([journeys.dryRun, journeys.allowFailures, journeys.force]).toEqual([
      true,
      true,
      true,
    ]);
    expect([...journeys.before]).toEqual(
      expect.arrayContaining(['apps', 'themes', 'services'])
    );
    // what ran in another realm is not what ran before in this one
    const first = contexts.find(
      (c) => c.name === 'authz-policies' && c.realm === 'bravo'
    );
    expect([...first.before]).toEqual(['apps']);
    const cimd = contexts.find(
      (c) => c.name === 'oauth-cimd-profiles' && c.realm === 'bravo'
    );
    expect([...cimd.before]).toEqual([
      'apps',
      'authz-policies',
      'oauth-clients',
      'agents',
      'saml',
    ]);
  });

  test('a step that failed has not deleted what it names: it is not among the steps before', async () => {
    const { contexts, deps } = recorder({ 'oauth-cimd-profiles@alpha': false });

    await runConfigDelete(request({ realms: ['alpha'] }), deps);

    const journeys = contexts.find((c) => c.name === 'journeys');
    expect(journeys.before.has('oauth-cimd-profiles')).toBe(false);
    expect(journeys.before.has('apps')).toBe(true);
  });
});

describe('a failed step and a kept object', () => {
  test('every step runs after one failed, one summary names it, and the answer is no', async () => {
    const { calls, deps } = recorder({ 'themes@alpha': false });

    const outcome = await runConfigDelete(request({ include: SECRETS }), deps);

    expect(outcome.ok).toBe(false);
    expect(calls).toContain('secrets@bravo');
    expect(text()).toContain('1 of ');
    expect(text()).toContain('themes (realm alpha)');
    expect(text()).toContain('partly deleted');
  });

  test('a partly deleted run that left the values of the ESV secrets in place does not say that an import cannot restore them', async () => {
    const { deps } = recorder({ 'themes@alpha': false });

    await runConfigDelete(request(), deps);

    const warning = printed.find((entry) =>
      entry.msg.includes('partly deleted')
    );
    expect(warning.type).toBe('warn');
    expect(warning.msg).toContain(
      'but not the secrets of OAuth2 clients and agents, which an export never holds in the clear.'
    );
    expect(warning.msg).not.toContain('ESV');
  });

  test('a partly deleted run that deleted the values of the ESV secrets says that an import does not restore them', async () => {
    const { deps } = recorder({ 'themes@alpha': false });

    await runConfigDelete(request({ include: SECRETS }), deps);

    const warning = printed.find((entry) =>
      entry.msg.includes('partly deleted')
    );
    expect(warning.type).toBe('warn');
    expect(warning.msg).toContain(
      'but not the values of ESV secrets and the secrets of OAuth2 clients and agents, which an export never holds in the clear.'
    );
  });

  test('a step that throws is a failed step and the others still run', async () => {
    const { calls, deps } = recorder({
      journeys: async () => {
        throw new Error('listing failed');
      },
    });

    const outcome = await runConfigDelete(request({ realms: ['alpha'] }), deps);

    expect(outcome.ok).toBe(false);
    expect(calls).toContain('scripts@alpha');
    expect(text()).toContain('listing failed');
  });

  test('a kept object makes the answer no, and --allow-failures does not change that', async () => {
    const kept = { ok: true, kept: ["journey 'Login' in realm 'alpha'"] };
    for (const allowFailures of [false, true]) {
      printed.length = 0;
      const { deps } = recorder({ 'journeys@alpha': kept });

      const outcome = await runConfigDelete(
        request({ realms: ['alpha'], allowFailures }),
        deps
      );

      expect(outcome.ok).toBe(false);
      expect(text()).toContain("kept journey 'Login' in realm 'alpha'");
    }
  });

  test('a kept object is not counted as what the realm deleted before: the steps after it know', async () => {
    const { contexts, deps } = recorder({
      'oauth-cimd-profiles@alpha': { ok: true, kept: ['a profile'] },
    });

    await runConfigDelete(request({ realms: ['alpha'] }), deps);

    expect(
      contexts
        .find((c) => c.name === 'journeys')
        .before.has('oauth-cimd-profiles')
    ).toBe(false);
  });

  test('a step that left an object behind, with its failure forgiven, is not counted as what the realm deleted before: the steps after it know', async () => {
    // the step went well (--allow-failures forgave the failed delete), and one object is still there
    const { contexts, deps } = recorder({
      'oauth-clients@alpha': { ok: true, kept: [], left: 1 },
      'agents@alpha': { ok: true, kept: [], left: 2 },
      'saml@alpha': { ok: true, kept: [], left: 0 },
      // an answer that counts nothing (the heritage steps answer a boolean, a few an object without it) left none that it knows
      'oauth-cimd-profiles@alpha': { ok: true, kept: [] },
    });

    const outcome = await runConfigDelete(
      request({ realms: ['alpha'], allowFailures: true }),
      deps
    );

    const journeys = contexts.find((c) => c.name === 'journeys');
    expect(journeys.before.has('oauth-clients')).toBe(false);
    expect(journeys.before.has('agents')).toBe(false);
    // a step that left none, and a step that answers no count at all, are counted
    expect(journeys.before.has('saml')).toBe(true);
    expect(journeys.before.has('oauth-cimd-profiles')).toBe(true);
    expect(journeys.before.has('apps')).toBe(true);
    // the forgiven failure is no failure of the run: the journey step is what keeps the journey and fails the run
    expect(outcome.ok).toBe(true);
  });

  test('a step that spared an object still counts as having run, and the later steps are told which object is still there', async () => {
    const { contexts, deps } = recorder({
      'oauth-clients@alpha': { ok: true, kept: [], left: 0, spared: ['idm'] },
      'agents@alpha': { ok: true, kept: [], left: 0, spared: ['bot', 'bot2'] },
    });

    await runConfigDelete(request({ realms: ['alpha', 'bravo'] }), deps);

    const alpha = contexts.find(
      (c) => c.name === 'journeys' && c.realm === 'alpha'
    );
    expect(alpha.before.has('oauth-clients')).toBe(true);
    expect(alpha.before.has('agents')).toBe(true);
    expect([...alpha.stillThere].sort()).toEqual([
      'agents:bot',
      'agents:bot2',
      'oauth-clients:idm',
    ]);
    // what one realm spared is not what the next realm still has
    const bravo = contexts.find(
      (c) => c.name === 'journeys' && c.realm === 'bravo'
    );
    expect(bravo.stillThere.size).toBe(0);
    expect(
      contexts
        .filter((c) => c.name === 'oauth-clients')
        .every((c) => c.stillThere.size === 0)
    ).toBe(true);
  });

  test('a step that spared an object and also left one is not counted as having run, and its spared objects are not named (the run reads the tenant as it is)', async () => {
    const { contexts, deps } = recorder({
      'oauth-clients@alpha': { ok: true, kept: [], left: 1, spared: ['idm'] },
    });

    await runConfigDelete(request({ realms: ['alpha'] }), deps);

    const journeys = contexts.find((c) => c.name === 'journeys');
    expect(journeys.before.has('oauth-clients')).toBe(false);
    expect(journeys.stillThere.size).toBe(0);
  });

  test('a step that answers an explicit undefined for what it spared and left is a step that spared and left none: it counts as having run, and the run goes on', async () => {
    const { contexts, deps } = recorder({
      'oauth-clients@alpha': {
        ok: true,
        kept: [],
        left: undefined,
        spared: undefined,
      },
    });

    const outcome = await runConfigDelete(request({ realms: ['alpha'] }), deps);

    const journeys = contexts.find((c) => c.name === 'journeys');
    expect(journeys.before.has('oauth-clients')).toBe(true);
    expect(journeys.stillThere.size).toBe(0);
    expect(text()).not.toContain('is not iterable');
    expect(text()).not.toContain('steps failed');
    expect(outcome.ok).toBe(true);
  });

  test('a step that kept an object that names nothing (a circle of trust) fails the run, and still counts as having deleted what it found: the objects that it deleted no longer name anything', async () => {
    const answer = (extra) => ({
      'saml@alpha': {
        ok: true,
        kept: ["circle of trust 'c' in realm 'alpha'"],
        left: 0,
        spared: [],
        ...extra,
      },
    });
    const named = recorder(answer({ keptNameNothing: true }));
    const other = recorder(answer({}));

    const outcome = await runConfigDelete(
      request({ realms: ['alpha'] }),
      named.deps
    );
    await runConfigDelete(request({ realms: ['alpha'] }), other.deps);

    expect(outcome.ok).toBe(false);
    expect(text()).toContain("kept circle of trust 'c' in realm 'alpha'");
    expect(
      named.contexts.find((c) => c.name === 'journeys').before.has('saml')
    ).toBe(true);
    // a step that kept something that may name another object still holds that back
    expect(
      other.contexts.find((c) => c.name === 'journeys').before.has('saml')
    ).toBe(false);
  });

  test('what a step spares does not make it fail', async () => {
    const { deps } = recorder({
      'oauth-clients@alpha': { ok: true, kept: [], left: 0, spared: ['idm'] },
    });

    expect(
      (await runConfigDelete(request({ realms: ['alpha'] }), deps)).ok
    ).toBe(true);
  });

  test('a left object does not make the step a failure, and a kept object still does', async () => {
    const { deps } = recorder({
      'agents@alpha': { ok: true, kept: [], left: 1 },
    });

    expect(
      (await runConfigDelete(request({ realms: ['alpha'] }), deps)).ok
    ).toBe(true);
    printed.length = 0;
    const kept = recorder({
      'agents@alpha': { ok: true, kept: ['an AI agent'], left: 1 },
    });
    expect(
      (await runConfigDelete(request({ realms: ['alpha'] }), kept.deps)).ok
    ).toBe(false);
  });

  test('a dry run has the answer of a real run', async () => {
    const { deps } = recorder({ 'themes@alpha': false });

    const outcome = await runConfigDelete(
      request({ dryRun: true, realms: ['alpha'] }),
      deps
    );

    expect(outcome.ok).toBe(false);
    expect(text()).not.toContain('partly deleted');
  });
});

describe('the baseline of platform defaults', () => {
  const baseline = {
    cloud: {
      manifest: { harvestedOn: '2026-10-01' },
      lists: {
        scripts: { realm: ['Default Script'] },
        themes: { realm: ['Starter Theme'] },
      },
    },
  };

  test('without a baseline the plan says in a frame that the list of what is spared is incomplete', async () => {
    const { deps } = recorder();

    await runConfigDelete(request({ dryRun: true }), deps);

    const warning = printed.find((entry) => entry.msg.includes('INCOMPLETE'));
    expect(warning.type).toBe('warn');
    expect(warning.msg).toContain('[Warning]');
    expect(warning.msg).toContain(
      'no baseline of platform defaults for a cloud deployment'
    );
  });

  test.each([
    [
      'cloud',
      [
        'the default theme',
        'the platform schedules',
        'the platform email templates',
        'the locale en',
      ],
    ],
    [
      'forgeops',
      ['The objects that the product and the deployment ship', 'IDM', 'run'],
    ],
    [
      'classic',
      ['The objects that the installation ships', 'log in and to run'],
    ],
  ])(
    'without a baseline the warning of a %s deployment says that the objects that the platform ships WILL be deleted, and what is true on that deployment',
    (deployment, words) => {
      const lines = baselineHeadLines(
        deployment,
        undefined,
        new Date('2026-12-01T00:00:00Z')
      ).lines;
      const said = lines.join('\n');

      expect(said).toContain(`a ${deployment} deployment`);
      expect(said).toContain('INCOMPLETE');
      expect(said).toContain('WILL be deleted together with yours');
      expect(said).not.toContain('may be deleted');
      for (const word of words) expect(said).toContain(word);
    }
  );

  test('the three deployment types do not get the same warning', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const texts = ['cloud', 'forgeops', 'classic'].map((deployment) =>
      baselineHeadLines(deployment, undefined, now).lines.slice(2).join('\n')
    );

    expect(new Set(texts).size).toBe(3);
  });

  test('a deployment type that is none of the three still gets the plain warning', () => {
    const lines = baselineHeadLines(
      'idm',
      undefined,
      new Date('2026-12-01T00:00:00Z')
    ).lines;

    expect(lines.join('\n')).toContain('WILL be deleted together with yours');
  });

  test('the text of the question says the same: the platform objects will be deleted, except what the regular commands spare', () => {
    const { warning } = confirmationOf(
      request(),
      stepsFor('cloud', scopeOf({})),
      undefined
    );

    expect(warning).toContain('will be deleted together with yours');
    expect(warning).toContain('except what the regular delete commands spare');
    expect(warning).not.toContain('may be deleted');
  });

  test('with a baseline the plan names its date and age, and does not warn while it is young', async () => {
    const { deps } = recorder();
    deps.baselines = baseline;
    deps.runs.themes = async () => true;

    await runConfigDelete(request({ dryRun: true }), {
      ...deps,
      baselines: {
        cloud: {
          ...baseline.cloud,
          lists: { scripts: baseline.cloud.lists.scripts },
        },
      },
    });

    expect(text()).toContain(
      'Baseline of platform defaults: 2026-10-01 (61 days old).'
    );
    expect(text()).not.toContain('INCOMPLETE');
    expect(
      printed.find((entry) => entry.msg.includes('Baseline of'))?.type
    ).toBe('info');
  });

  test('a baseline older than 180 days is warned about', () => {
    const lines = baselineHeadLines(
      'cloud',
      { manifest: { harvestedOn: '2026-01-01' }, lists: {} },
      new Date('2026-12-01T00:00:00Z')
    );
    expect(lines.warn).toBe(true);
    expect(lines.lines.join(' ')).toContain('more than 180 days old');
    expect(lines.lines.join(' ')).toContain('NOT protected');
    const young = baselineHeadLines(
      'cloud',
      { manifest: { harvestedOn: '2026-06-10' }, lists: {} },
      new Date('2026-12-01T00:00:00Z')
    );
    expect(young.warn).toBe(false);
  });

  test.each([
    ['2026-11-30', '2026-12-01', 1],
    ['2026-12-01', '2026-12-01', 0],
    ['2026-12-02', '2026-12-01', 0],
    ['not a date', '2026-12-01', 0],
    ['2026-06-04', '2026-12-01', 180],
    ['2026-06-03', '2026-12-01', 181],
  ])('the age of %s on %s is %i days', (day, today, days) => {
    expect(baselineAgeDays(day, new Date(`${today}T00:00:00Z`))).toBe(days);
    expect(BASELINE_OLD_AFTER_DAYS).toBe(180);
  });

  test('a step that cannot spare the platform defaults is not run once the baseline names objects of its type', async () => {
    const { calls, deps } = recorder();
    deps.baselines = baseline;

    const outcome = await runConfigDelete(request({ realms: ['alpha'] }), deps);

    // `scripts` spares them itself (the platform flags its scripts); `themes` cannot
    expect(calls).toContain('scripts@alpha');
    expect(calls).not.toContain('themes@alpha');
    expect(outcome.ok).toBe(false);
    expect(text()).toContain('this step cannot spare yet');
    expect(text()).toContain('1 themes');
  });

  test('objects that the baseline does not know are counted in the plan, and said to be deleted as yours', async () => {
    const { deps } = recorder();
    deps.baselines = {
      cloud: {
        manifest: { harvestedOn: '2026-10-01' },
        lists: { scripts: { realm: ['Default Script'] } },
      },
    };
    deps.listKeys = async (step) =>
      step.name === 'scripts' ? ['Default Script', 'mine', 'mine too'] : [];

    await runConfigDelete(request({ dryRun: true, realms: ['alpha'] }), deps);

    expect(text()).toContain(
      '2 scripts are not in the baseline of 2026-10-01: they are deleted as yours.'
    );
  });

  test('baselineKeys: a known step, an unknown step, a deployment without a baseline', () => {
    const data = baseline;
    expect([...baselineKeys('cloud', 'scripts', 'realm', data)]).toEqual([
      'Default Script',
    ]);
    expect([...baselineKeys('cloud', 'scripts', 'global', data)]).toEqual([]);
    expect([...baselineKeys('cloud', 'nodes', 'global', data)]).toEqual([]);
    expect(baselineKeys('forgeops', 'scripts', 'realm', data)).toBeUndefined();
    expect(baselineKeys('cloud', 'scripts', 'realm')).toBeUndefined();
  });
});

describe('what a run says before its first step', () => {
  /** What had been printed when each step started. */
  function sayings() {
    const said = {};
    const { deps } = recorder();
    for (const step of DELETE_STEPS) {
      const original = deps.runs[step.name];
      deps.runs[step.name] = async (context) => {
        said[step.name] ??= text();
        return original(context);
      };
    }
    return { said, deps };
  }

  test('a real run names the identity it logs in as, and what it never touches, before the first step starts', async () => {
    const { said, deps } = sayings();

    await runConfigDelete(request(), deps);

    const first = said[stepsFor('cloud', scopeOf({}))[0].name];
    expect(first).toContain('Never touched:');
    expect(first).toContain(
      'the identity this run uses (service account sa-1)'
    );
    expect(first).not.toContain('Step 2/');
  });

  test('every step starts after the line, not only the first', async () => {
    const { said, deps } = sayings();

    await runConfigDelete(request(), deps);

    const started = Object.values(said);
    expect(started.length).toBeGreaterThan(10);
    for (const before of started) {
      expect(before).toContain('the identity this run uses');
    }
  });

  test('the order of the lines is the heading, the warning, the identity, the steps, the summary', async () => {
    const { deps } = recorder();

    await runConfigDelete(request(), deps);

    const out = text();
    const places = [
      out.indexOf('Whole-configuration delete:'),
      out.indexOf('INCOMPLETE'),
      out.indexOf('the identity this run uses'),
      out.indexOf('Step 1/'),
      out.indexOf('Summary:'),
    ];
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  test('the line is said once, also in the plan and in a run with two realms', async () => {
    const { deps } = recorder();

    await runConfigDelete(request({ dryRun: true }), deps);

    expect(text().match(/Never touched:/g)).toHaveLength(1);
  });
});

describe('the root realm in the lines of the plan', () => {
  const steps = stepsFor('cloud', scopeOf({}));

  test('a run that does not visit it says that it is visited only when it is named, and never on Identity Cloud', () => {
    const line = neverTouchedLine(request(), steps);
    expect(line).toContain(
      'the root realm (it is visited only when it is named, and never on Identity Cloud)'
    );
    expect(line).not.toContain('the root realm itself');
  });

  test('a run that visits it does not say that it is never touched: the realm itself is, its configuration is not', () => {
    const line = neverTouchedLine(request({ realms: ['/'] }), steps);
    expect(line).toContain(
      'the root realm itself (only its configuration is deleted, because it was named)'
    );
    expect(line).not.toContain('it is visited only when it is named');
    expect(headingLine(request({ realms: ['/'] }), steps)).toContain(
      'realms /'
    );
  });

  test('the same holds with other realms next to it', () => {
    expect(
      neverTouchedLine(request({ realms: ['alpha', '/'] }), steps)
    ).toContain('the root realm itself');
  });
});

describe('the heading and the command line of the question', () => {
  const steps = stepsFor('cloud', scopeOf({}));

  test('the heading says safe mode, or forced with --force, which clears holders before it deletes', () => {
    expect(headingLine(request(), steps)).toMatch(/, safe mode$/);
    expect(headingLine(request({ force: true }), steps)).toMatch(/, forced$/);
    expect(headingLine(request({ force: true }), steps)).not.toContain(
      'safe mode'
    );
  });

  test('the command line of the footer has the scope of the run: two scopes, two command lines', () => {
    const all = rerunCommand({ host: 'matrix' });
    const scoped = rerunCommand({
      host: 'matrix',
      realm: 'alpha',
      static: true,
      realmOnly: true,
    });
    expect(all).toBe('frodo config delete --all --yes matrix');
    expect(scoped).toBe(
      'frodo config delete --all --static --realm-only --yes matrix alpha'
    );
    expect(scoped).not.toBe(all);
  });

  test.each([
    [{ dynamic: true }, '--dynamic'],
    [{ globalOnly: true }, '--global-only'],
    [{ force: true }, '--force'],
    [{ allowFailures: true }, '--allow-failures'],
  ])(
    '%j puts %s into the command line, and a word that is not given is not in it',
    (options, word) => {
      const line = rerunCommand({ host: 'matrix', ...options });
      expect(line).toContain(word);
      for (const other of [
        '--static',
        '--realm-only',
        '--dynamic',
        '--global-only',
        '--force',
        '--allow-failures',
      ].filter((w) => w !== word)) {
        expect(line).not.toContain(other);
      }
      // the question is answered with --yes, and nothing secret is in the line
      expect(line).toContain('--yes matrix');
    }
  );
});

describe('the lines of the plan and of the question', () => {
  test('the heading names the host, the deployment, the realms and the scope', () => {
    const steps = stepsFor('cloud', scopeOf({}));
    expect(headingLine(request(), steps)).toBe(
      'Whole-configuration delete: openam-matrix.example.com (cloud), realms alpha, bravo and the tenant configuration, static and dynamic, safe mode'
    );
    const only = request({
      scope: scopeOf({ static: true, globalOnly: true }),
      realms: [],
    });
    expect(headingLine(only, stepsFor('cloud', only.scope))).toContain(
      'no realm and the tenant configuration, static only'
    );
  });

  test('the line of what is never touched names the root realm, the identity of the run and what the steps spare', () => {
    const steps = stepsFor('cloud', scopeOf({}));
    const line = neverTouchedLine(request(), steps);
    expect(line).toContain('the root realm');
    expect(line).toContain('the identity this run uses (service account sa-1)');
    expect(line).toContain('DataStoreService');
    expect(line).toContain('default scripts');
    expect(line).toContain('settings objects');
  });

  test('the question warns that secret values cannot be recovered when the secrets are in the scope, and that the list is incomplete without a baseline', () => {
    const all = confirmationOf(
      request({ include: SECRETS }),
      stepsFor('cloud', scopeOf({}), SECRETS),
      undefined
    );
    expect(all.warning).toContain(
      'values of ESV secrets and variables cannot be recovered'
    );
    expect(all.warning).toContain('INCOMPLETE');
    expect(all.what).toContain('openam-matrix.example.com');
    const statics = scopeOf({ static: true });
    const withoutSecrets = confirmationOf(
      request({ scope: statics }),
      stepsFor('cloud', statics),
      { manifest: { harvestedOn: '2026-10-01' }, lists: {} }
    );
    expect(withoutSecrets.warning).not.toContain('cannot be recovered');
    expect(withoutSecrets.warning).not.toContain('INCOMPLETE');
  });

  test('every type has a step now: the plan does not say that a type is left alone for want of one', async () => {
    const { deps } = recorder();
    await runConfigDelete(request({ dryRun: true, include: BOTH }), deps);
    expect(text()).not.toContain('no step yet');
    expect(text()).toContain('Step 29/29 environment secrets');
  });

  test('every step is told who the run is, so that a step that lists clients and agents can leave them alone', async () => {
    const { contexts, deps } = recorder();
    const self = [
      { category: 'service account', id: 'sa-1' },
      { category: 'admin client', id: 'service-account' },
    ];

    await runConfigDelete(request({ self }), deps);

    expect(contexts.length).toBeGreaterThan(29);
    for (const context of contexts) {
      expect([context.name, context.self]).toEqual([context.name, self]);
    }
  });
});

/**
 * Runs the body with these own properties on `Object.prototype`, and takes them off again whatever happens,
 * after the answer of an asynchronous body as well.
 */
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
  const restore = () => {
    for (const [key, descriptor] of before) {
      if (descriptor) Object.defineProperty(Object.prototype, key, descriptor);
      else delete Object.prototype[key];
    }
  };
  let answer;
  try {
    answer = body();
  } catch (error) {
    restore();
    throw error;
  }
  if (answer instanceof Promise) return answer.finally(restore);
  restore();
  return answer;
}

describe('--include secrets: the plan and the run', () => {
  const ADDS_THEM = 'the values of ESV secrets (--include secrets adds them)';

  test.each([
    ['a plan', { dryRun: true }],
    ['a run', { dryRun: false }],
  ])(
    'without the name %s has no step for the secrets, and says once, in the line of what is never touched, that they are left and what adds them',
    async (_what, options) => {
      const { calls, deps } = recorder();

      const outcome = await runConfigDelete(request(options), deps);

      expect(outcome).toEqual({ ok: true, steps: 27 });
      expect(calls.some((call) => call.startsWith('secrets@'))).toBe(false);
      expect(text()).toContain('Step 27/27 environment variables');
      expect(text()).not.toContain('environment secrets');
      expect(text().match(/Never touched:/g)).toHaveLength(1);
      expect(text().match(/--include secrets/g)).toHaveLength(1);
      expect(text()).toContain(ADDS_THEM);
      // each step that was not named is counted as a step that this run does not do, as every step that the scope
      // leaves out is
      expect(text()).toMatch(
        /Summary: 27 steps (planned|run), 2 skipped \(not offered here, outside the scope or not included\)\./
      );
    }
  );

  test('with the name the run has the step, last, after the variables, and does not say that the secrets are left', async () => {
    const { calls, deps } = recorder();

    const outcome = await runConfigDelete(request({ include: BOTH }), deps);

    expect(outcome).toEqual({ ok: true, steps: 29 });
    expect(calls.at(-2)).toBe('variables@bravo');
    expect(calls.at(-1)).toBe('secrets@bravo');
    expect(text()).toContain('Step 29/29 environment secrets');
    expect(text()).not.toContain('--include secrets');
    expect(text()).not.toContain('ESV secrets');
    expect(text()).toMatch(/Summary: 29 steps run, 0 skipped/);
  });

  test('the 27 other steps run as before, with and without the name', async () => {
    const without = recorder();
    const included = recorder();

    await runConfigDelete(request(), without.deps);
    await runConfigDelete(request({ include: SECRETS }), included.deps);

    expect(included.calls.slice(0, -1)).toEqual(without.calls);
  });

  test('a dry run with the name plans the secrets and deletes nothing: the step is told that it is a plan', async () => {
    const { contexts, deps } = recorder();

    await runConfigDelete(request({ dryRun: true, include: SECRETS }), deps);

    const secrets = contexts.filter((context) => context.name === 'secrets');
    expect(secrets).toHaveLength(1);
    expect(secrets[0].dryRun).toBe(true);
  });

  test.each([
    ['--static', { static: true }, 'the scope is static only'],
    [
      '--realm-only',
      { realmOnly: true },
      'the scope leaves out the tenant configuration',
    ],
    [
      '--static --realm-only',
      { static: true, realmOnly: true },
      'the scope is static only and the scope leaves out the tenant configuration',
    ],
  ])(
    'the name with %s reaches nothing: one line says so, nothing of the secrets is planned, and the exit is 0',
    async (_scope, options, reason) => {
      const scope = scopeOf(options);
      const { calls, deps } = recorder();

      const outcome = await runConfigDelete(
        request({ scope, include: SECRETS, dryRun: true }),
        deps
      );

      expect(outcome.ok).toBe(true);
      expect(calls.some((call) => call.startsWith('secrets@'))).toBe(false);
      expect(text()).toContain(
        `--include secrets was given, but ${reason}, so no ESV secret is deleted.`
      );
      expect(text().match(/--include secrets was given/g)).toHaveLength(1);
      // the secrets are not "left" by this run: it never reached them
      expect(text()).not.toContain(ADDS_THEM);
    }
  );

  test.each([['forgeops'], ['classic']])(
    'the name on a %s deployment, which has no ESV secrets, says so in one line, and the exit is 0',
    async (deployment) => {
      const { deps } = recorder();

      const outcome = await runConfigDelete(
        request({ deployment, include: SECRETS, dryRun: true }),
        deps
      );

      expect(outcome.ok).toBe(true);
      expect(text()).toContain(
        `--include secrets was given, but a ${deployment} deployment has no ESV secrets, so no ESV secret is deleted.`
      );
      expect(text().match(/--include secrets was given/g)).toHaveLength(1);
    }
  );

  test.each([['forgeops'], ['classic'], ['static']])(
    'without the name a run that cannot reach the secrets (%s) says nothing about them',
    async (what) => {
      const { deps } = recorder();
      const options =
        what === 'static'
          ? { scope: scopeOf({ static: true }) }
          : { deployment: what };

      await runConfigDelete(request({ ...options, dryRun: true }), deps);

      expect(text()).not.toContain('ESV secret');
      expect(text()).not.toContain('--include');
    }
  );

  test('a polluted Object.prototype includes nothing: the secrets stay out of a plan that did not name them', async () => {
    const { calls, deps } = recorder();

    await polluted(
      { include: new Set(['secrets']), has: () => true, secrets: true },
      () => runConfigDelete(request(), deps)
    );

    expect(calls.some((call) => call.startsWith('secrets@'))).toBe(false);
  });
});

describe('--include telemetry: the plan and the run', () => {
  const ADDS_THEM = 'the log exporters (--include telemetry adds them)';

  test.each([
    ['a plan', { dryRun: true }],
    ['a run', { dryRun: false }],
  ])(
    'without the name %s has no step for the log exporters, and says once, in the line of what is never touched, that they are kept and what adds them',
    async (_what, options) => {
      const { calls, deps } = recorder();

      await runConfigDelete(request(options), deps);

      expect(calls.some((call) => call.startsWith('telemetry@'))).toBe(false);
      expect(text()).not.toMatch(/Step \d+\/\d+ log exporters/);
      expect(text().match(/Never touched:/g)).toHaveLength(1);
      expect(text().match(/--include telemetry/g)).toHaveLength(1);
      expect(text()).toContain(ADDS_THEM);
    }
  );

  test('with the name the run has the step, and does not say that the log exporters are kept', async () => {
    const without = recorder();
    await runConfigDelete(request(), without.deps);
    printed.length = 0;
    const { calls, deps } = recorder();

    const outcome = await runConfigDelete(
      request({ include: new Set(['telemetry']) }),
      deps
    );

    expect(outcome).toEqual({ ok: true, steps: 28 });
    expect(calls.filter((call) => call.startsWith('telemetry@'))).toHaveLength(
      1
    );
    expect(calls.filter((call) => !call.startsWith('telemetry@'))).toEqual(
      without.calls
    );
    expect(text()).toMatch(/Step \d+\/28 log exporters/);
    expect(text()).not.toContain(ADDS_THEM);
    expect(text()).not.toContain('--include telemetry');
  });

  test.each([
    ['--static', { static: true }, 'cloud', 'the scope is static only'],
    [
      '--realm-only',
      { realmOnly: true },
      'cloud',
      'the scope leaves out the tenant configuration',
    ],
    [
      'ForgeOps',
      {},
      'forgeops',
      'a forgeops deployment has no log exporters',
    ],
    ['classic', {}, 'classic', 'a classic deployment has no log exporters'],
  ])(
    'the name with %s reaches nothing: one line says so, and the exit is 0',
    async (_what, options, deployment, reason) => {
      const { calls, deps } = recorder();

      const outcome = await runConfigDelete(
        request({
          deployment,
          scope: scopeOf(options),
          include: new Set(['telemetry']),
          dryRun: true,
        }),
        deps
      );

      expect(outcome.ok).toBe(true);
      expect(calls.some((call) => call.startsWith('telemetry@'))).toBe(false);
      expect(text()).toContain(
        `--include telemetry was given, but ${reason}, so no log exporter is deleted.`
      );
      expect(text().match(/--include telemetry was given/g)).toHaveLength(1);
      expect(text()).not.toContain(ADDS_THEM);
    }
  );

  test('both names that reach nothing give a line each', async () => {
    const { deps } = recorder();

    await runConfigDelete(
      request({
        scope: scopeOf({ static: true }),
        include: BOTH,
        dryRun: true,
      }),
      deps
    );

    expect(text()).toContain('so no ESV secret is deleted.');
    expect(text()).toContain('so no log exporter is deleted.');
  });
});

describe('--include secrets: the question', () => {
  const baseline = { manifest: { harvestedOn: '2026-10-01' }, lists: {} };
  const ask = (options = {}, include) =>
    confirmationOf(
      request({ ...options, ...(include ? { include } : {}) }),
      stepsFor('cloud', options.scope ?? scopeOf({}), include ?? new Set()),
      baseline
    ).warning;

  test('with the secrets in the plan it says that the values of secrets and variables cannot be recovered, and that an export never holds secrets', () => {
    expect(ask({}, SECRETS)).toContain(
      'The values of ESV secrets and variables cannot be recovered, and an export never holds the values of secrets.'
    );
  });

  test('with the variables only it says what the plan deletes: the variables, and names no secret and no export', () => {
    const warning = ask();

    expect(warning).toContain(
      'The values of ESV variables cannot be recovered from the tenant once they are deleted.'
    );
    expect(warning).not.toMatch(/secret/i);
    expect(warning).not.toContain('export never');
  });

  test.each([
    ['--static', { static: true }],
    ['--realm-only', { realmOnly: true }],
  ])(
    'with neither in the plan (%s) it has no sentence about them',
    (_scope, scopeOptions) => {
      for (const include of [undefined, SECRETS]) {
        const warning = ask({ scope: scopeOf(scopeOptions) }, include);

        expect(warning).not.toMatch(/ESV|secret|variable|cannot be recovered/i);
        // what is always said is still said
        expect(warning).toContain('It cannot be undone');
      }
    }
  );

  test('a polluted Object.prototype changes neither sentence: the text is the text of the plan, with the name and without it', () => {
    for (const include of [undefined, SECRETS]) {
      const clean = ask({}, include);
      const dirty = polluted(
        {
          include: SECRETS,
          has: () => true,
          name: 'secrets',
          secrets: true,
          variables: true,
          warning: 'a sentence of the prototype',
        },
        () => ask({}, include)
      );

      expect(dirty).toBe(clean);
      expect(dirty).not.toContain('a sentence of the prototype');
    }
    // and the two texts are still the two texts
    expect(
      polluted({ include: SECRETS, name: 'secrets' }, () => ask())
    ).not.toMatch(/secret/i);
    expect(polluted({ include: undefined }, () => ask({}, SECRETS))).toContain(
      'ESV secrets and variables'
    );
  });

  test('a plan of the secrets without the variables is not made by this command, but if it were, the question would say secrets and variables only for the secrets', () => {
    const onlySecrets = stepsFor('cloud', scopeOf({}), SECRETS).filter(
      (step) => step.name === 'secrets'
    );

    const { warning } = confirmationOf(
      request({ include: SECRETS }),
      onlySecrets,
      baseline
    );

    expect(warning).toContain(
      'The values of ESV secrets and variables cannot be recovered'
    );
  });
});

describe('--include secrets: the line that is copied from the footer', () => {
  test('--include secrets is in the line, before --yes, and the line without it has none', () => {
    expect(rerunCommand({ host: 'matrix', include: ['secrets'] })).toBe(
      'frodo config delete --all --include secrets --yes matrix'
    );
    expect(rerunCommand({ host: 'matrix' })).toBe(
      'frodo config delete --all --yes matrix'
    );
    expect(rerunCommand({ host: 'matrix', include: [] })).toBe(
      'frodo config delete --all --yes matrix'
    );
  });

  test('it comes with the scope words and the other options of the run, in one order', () => {
    expect(
      rerunCommand({
        host: 'matrix',
        realm: 'alpha',
        dynamic: true,
        realmOnly: true,
        force: true,
        allowFailures: true,
        include: ['secrets'],
      })
    ).toBe(
      'frodo config delete --all --dynamic --realm-only --force --allow-failures --include secrets --yes matrix alpha'
    );
  });

  test('a name that was typed twice is in the line once', () => {
    expect(
      rerunCommand({ host: 'matrix', include: ['secrets', 'secrets'] })
    ).toBe('frodo config delete --all --include secrets --yes matrix');
    expect(
      rerunCommand({ host: 'matrix', include: ['telemetry', 'secrets'] })
    ).toBe(
      'frodo config delete --all --include secrets --include telemetry --yes matrix'
    );
  });

  test.each([
    ['text with a second command', ['secrets conn']],
    ['a word of the command line', ['--yes']],
    ['a name that is not taken', ['reset']],
    ['an empty name', ['']],
    ['a name that is not text', [1]],
    ['a hostile key', ['__proto__']],
    ['a text instead of a list', 'secrets'],
    ['a sparse list', new Array(1)],
    ['null', null],
  ])(
    '%s writes no --include and no word of the caller: what is copied deletes what the plan shows or less, and the host stays the host',
    (_what, include) => {
      const line = rerunCommand({ host: 'matrix', include });

      expect(line).toBe('frodo config delete --all --yes matrix');
    }
  );

  test('a revoked proxy and a getter that throws write no --include, and do not throw', () => {
    const { proxy, revoke } = Proxy.revocable(['secrets'], {});
    revoke();
    const list = ['secrets'];
    Object.defineProperty(list, 0, {
      get() {
        throw new Error('boom');
      },
    });

    for (const include of [proxy, list]) {
      expect(rerunCommand({ host: 'matrix', include })).toBe(
        'frodo config delete --all --yes matrix'
      );
    }
  });

  test('a polluted Object.prototype adds no word to the line', () => {
    const line = polluted(
      {
        include: ['secrets'],
        force: true,
        static: true,
        allowFailures: true,
        realm: 'bravo',
      },
      () => rerunCommand({ host: 'matrix' })
    );

    expect(line).toBe('frodo config delete --all --yes matrix');
  });
});

describe('--include secrets: the line of what is never touched', () => {
  test('without the name it says that the values of ESV secrets are not touched, and that --include secrets adds them', () => {
    const steps = stepsFor('cloud', scopeOf({}));

    const line = neverTouchedLine(request(), steps);

    expect(line).toContain(
      'the values of ESV secrets (--include secrets adds them)'
    );
    expect(line).toMatch(/^Never touched: .*\.$/);
    // what it said before is still said
    expect(line).toContain('DataStoreService');
    expect(line).toContain('the identity this run uses (service account sa-1)');
  });

  test('with the name it does not say that they are left alone: they are in the plan', () => {
    const steps = stepsFor('cloud', scopeOf({}), BOTH);

    const line = neverTouchedLine(request({ include: BOTH }), steps);

    expect(line).not.toContain('ESV secrets');
    expect(line).not.toContain('--include');
  });

  test('a polluted Object.prototype changes nothing in the line: the text is the text of the plan, with the name and without it', () => {
    const lineOf = (include) =>
      neverTouchedLine(
        request(include ? { include } : {}),
        stepsFor('cloud', scopeOf({}), include)
      );
    for (const include of [undefined, SECRETS]) {
      const clean = lineOf(include);
      const dirty = polluted(
        {
          include: SECRETS,
          has: () => true,
          name: 'secrets',
          never: ['a thing of the prototype'],
          secrets: true,
        },
        () => lineOf(include)
      );

      expect(dirty).toBe(clean);
      expect(dirty).not.toContain('a thing of the prototype');
    }
    expect(polluted({ include: SECRETS }, () => lineOf(undefined))).toContain(
      'the values of ESV secrets (--include secrets adds them)'
    );
    expect(
      polluted({ include: undefined }, () => lineOf(SECRETS))
    ).not.toContain('ESV secrets');
  });

  test.each([
    ['--static', { static: true }, 'cloud'],
    ['--realm-only', { realmOnly: true }, 'cloud'],
    ['a ForgeOps deployment', {}, 'forgeops'],
    ['a classic deployment', {}, 'classic'],
  ])(
    'with %s, which does not reach the secrets, it does not name them: they are not part of what this run would have deleted',
    (_what, options, deployment) => {
      const scope = scopeOf(options);
      const line = neverTouchedLine(
        request({ scope, deployment }),
        stepsFor(deployment, scope)
      );

      expect(line).not.toContain('ESV secrets');
    }
  );
});
