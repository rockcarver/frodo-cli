import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';

/**
 * How the steps of `frodo config delete` are wired (src/ops/ConfigDeleteStepRuns.ts):
 * every step of the table has a function, and the seven that select what to
 * delete are called with what the runner hands them, a plan as a plan, the realm
 * of a realm step, the identity of the run. Every module the file imports is
 * replaced by spies, because the real ones pull in all of frodo-lib: what a test
 * reads is the wiring, not what the steps do (that is in the tests of the steps).
 */
const sourceFile = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/ops/ConfigDeleteStepRuns.ts'
);
const spies = {};
for (const [, names, from] of fs
  .readFileSync(sourceFile, 'utf8')
  .matchAll(/import \{([^}]+)\} from '(\.[^']+)';/g)) {
  const exports = {};
  for (const name of names.split(',').map((n) => n.trim())) {
    exports[name] = jest.fn(async () => true);
    spies[name] = exports[name];
  }
  jest.unstable_mockModule(
    path.resolve(path.dirname(sourceFile), from),
    () => exports
  );
}
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {},
  state: {},
}));

const { STEP_RUNS } = await import('../../src/ops/ConfigDeleteStepRuns.ts');
const { DELETE_STEPS } = await import('../../src/ops/ConfigDeleteSteps.ts');

const self = [{ category: 'service account', id: 'sa-1' }];
const context = (overrides = {}) => ({
  realm: 'alpha',
  dryRun: false,
  allowFailures: false,
  force: false,
  before: new Set(),
  self,
  ...overrides,
});

beforeEach(() => {
  for (const spy of Object.values(spies)) spy.mockClear();
});

describe('every step has a function', () => {
  test('the functions are the steps of the table, no more and no fewer', () => {
    expect(Object.keys(STEP_RUNS).sort()).toEqual(
      DELETE_STEPS.map((step) => step.name).sort()
    );
  });
});

describe.each([
  ['authz-policies', 'deleteAuthzOfRealm'],
  ['oauth-clients', 'deleteOAuth2ClientsOfRealm'],
  ['agents', 'deleteAgentsOfRealm'],
  ['saml', 'deleteSamlProvidersOfRealm'],
])('the step %s of a realm', (name, spy) => {
  test.each([[true], [false]])(
    'is called for the realm of the run, with dryRun %s, with the failures that are forgiven, and with the identity of the run',
    async (dryRun) => {
      await STEP_RUNS[name](context({ dryRun, allowFailures: true }));

      expect(spies[spy]).toHaveBeenCalledTimes(1);
      const call = spies[spy].mock.calls[0][0];
      expect(call).toMatchObject({
        realm: 'alpha',
        dryRun,
        allowFailures: true,
      });
      if (name === 'oauth-clients' || name === 'agents') {
        expect(call.self).toBe(self);
      }
    }
  );

  test('the step of the SAML providers is told whether --force is set, because it deletes a circle of trust that still lists a provider that was left', async () => {
    if (name !== 'saml') return;
    for (const force of [true, false]) {
      spies[spy].mockClear();
      await STEP_RUNS[name](context({ force }));
      expect(spies[spy].mock.calls[0][0].force).toBe(force);
    }
  });

  test('answers what the step answered', async () => {
    spies[spy].mockResolvedValueOnce({ ok: false, kept: ['x'] });

    expect(await STEP_RUNS[name](context())).toEqual({
      ok: false,
      kept: ['x'],
    });
  });
});

describe('the step journeys', () => {
  test('is told what ran before it, whether --force is set, and who the run is, so that it never clears the identity of the run', async () => {
    const before = new Set(['oauth-clients']);
    const stillThere = new Set(['oauth-clients:idmAdminClient']);

    await STEP_RUNS.journeys(
      context({ force: true, dryRun: true, before, stillThere })
    );

    expect(spies.deleteJourneysOfRealm).toHaveBeenCalledTimes(1);
    const call = spies.deleteJourneysOfRealm.mock.calls[0][0];
    expect(call).toMatchObject({ realm: 'alpha', dryRun: true, force: true });
    expect(call.before).toBe(before);
    expect(call.stillThere).toBe(stillThere);
    expect(call.self).toBe(self);
  });
});

describe.each([
  ['iga-workflows', 'deleteIgaWorkflows'],
  ['remote-proxies', 'deleteRemoteProxiesOfTenant'],
])('the step %s of the tenant', (name, spy) => {
  test.each([[true], [false]])(
    'is called with dryRun %s and with the failures that are forgiven, and with no realm',
    async (dryRun) => {
      await STEP_RUNS[name](
        context({ realm: undefined, dryRun, allowFailures: true })
      );

      expect(spies[spy]).toHaveBeenCalledTimes(1);
      expect(spies[spy].mock.calls[0][0]).toEqual({
        dryRun,
        allowFailures: true,
      });
    }
  );
});

describe('the step internal-roles', () => {
  test.each([[true], [false]])(
    'is the delete of all internal roles of the role command, with the check of a plain name, as a plan (%s) or as a run',
    async (dryRun) => {
      await STEP_RUNS['internal-roles'](
        context({ realm: undefined, dryRun, allowFailures: true })
      );

      // the last argument asks for the refusal of a role whose id is not a plain name, in the plan as in the run
      expect(spies.deleteRoles).toHaveBeenCalledWith(
        { all: true },
        dryRun,
        true,
        true
      );
    }
  );
});

describe('the step cors', () => {
  test.each([
    ['--reset is on', true, true],
    ['--reset is off', false, false],
    ['the context has no word of it', undefined, false],
    ['the word is not a boolean', 'true', false],
    ['the word is a number', 1, false],
  ])(
    'goes deep, so that it resets the IDM CORS filter as well, only when it is told so: %s',
    async (_what, deep, expected) => {
      await STEP_RUNS.cors(
        context({ dryRun: false, allowFailures: true, deep })
      );

      expect(spies.deleteCors).toHaveBeenCalledTimes(1);
      expect(spies.deleteCors).toHaveBeenCalledWith(undefined, false, true, {
        deep: expected,
      });
    }
  );

  test('a plan is a plan: the step is told that it is one, whether it goes deep or not', async () => {
    for (const deep of [true, false]) {
      spies.deleteCors.mockClear();

      await STEP_RUNS.cors(context({ dryRun: true, deep }));

      expect(spies.deleteCors).toHaveBeenCalledWith(undefined, true, false, {
        deep,
      });
    }
  });
});

describe.each([
  ['variables', 'deleteVariables', 'previewVariableDelete'],
  ['secrets', 'deleteSecrets', 'previewSecretDelete'],
])('the step %s of the ESVs', (name, deletes, previews) => {
  const spare = ({ id }) =>
    id === 'esv-used'
      ? { reason: 'used by one', refused: false }
      : id === 'esv-doubt'
        ? { reason: 'it may be used', refused: true }
        : undefined;

  test.each([[true], [false]])(
    'without a look-up it deletes and previews nothing, and fails (plan: %s)',
    async (dryRun) => {
      const result = await STEP_RUNS[name](context({ dryRun }));

      expect(result).toEqual({ ok: false, kept: [] });
      expect(spies[deletes]).not.toHaveBeenCalled();
      expect(spies[previews]).not.toHaveBeenCalled();
      expect(spies.printMessage.mock.calls[0][0]).toContain('not looked up');
    }
  );

  test('a run hands the delete the rule of what to keep, with the failures that are forgiven', async () => {
    let answers;
    spies[deletes].mockImplementationOnce(async (_allowFailures, keep) => {
      answers = ['esv-used', 'esv-free'].map(keep);
      return true;
    });

    const result = await STEP_RUNS[name](
      context({ allowFailures: true, spare })
    );

    expect(spies[deletes].mock.calls[0][0]).toBe(true);
    expect(answers).toEqual(['used by one', undefined]);
    expect(result).toEqual({ ok: true, kept: [], spared: ['esv-used'] });
    expect(spies[previews]).not.toHaveBeenCalled();
  });

  test('a plan hands the preview the same rule and deletes nothing', async () => {
    let answers;
    spies[previews].mockImplementationOnce(async (_id, keep) => {
      answers = ['esv-used', 'esv-free'].map(keep);
      return false;
    });

    const result = await STEP_RUNS[name](context({ dryRun: true, spare }));

    expect(spies[previews].mock.calls[0][0]).toBeUndefined();
    expect(answers).toEqual(['used by one', undefined]);
    expect(result.ok).toBe(false);
    expect(spies[deletes]).not.toHaveBeenCalled();
  });

  test('an ESV that is kept on doubt is a refusal of the step', async () => {
    spies[deletes].mockImplementationOnce(async (_allowFailures, keep) => {
      keep('esv-doubt');
      return true;
    });

    const result = await STEP_RUNS[name](context({ spare }));

    expect(result.ok).toBe(true);
    expect(result.kept).toEqual([
      expect.stringContaining('may be used where'),
    ]);
  });
});
