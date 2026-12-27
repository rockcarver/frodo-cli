import { jest } from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';
import { Command, Option } from 'commander';

/**
 * The wiring of the delete commands of the types that were never deleted by a
 * per-type command of `frodo config`, with the operations mocked (a command that can delete more
 * than the one object it names asks first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md; a command that runs
 * many operations runs them all, then fails if any failed: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; code sets
 * the exit code and returns instead of exiting: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md): the guard sequence (refusal before the login, plan and question after
 * it), what `-d` and `-i x -d` may reach (the one function with `dryRun` set,
 * never a delete), a declined question, a failing run, and where
 * `--allow-failures` goes. The command runs the way the framework runs it: the
 * login is a mock that says yes, the guard is a mock that records the call.
 * What the commands do against a tenant is in NewDeleteFakeTenant.test.js.
 *
 * One row per command. The plan that the question shows, the dry run and the
 * delete are one function of the operations module (`fn`), which is what keeps
 * a preview from describing another code path. `call(id, dryRun,
 * allowFailures)` is the argument list the command must give it.
 */
const ROWS = [
  {
    command: 'idm/idm-locale-delete',
    // the deployment types that the command logs in for
    deployments: ['cloud', 'forgeops'],
    ops: '../../src/ops/LocaleOps',
    // the plan before the question says that it is a plan
    heading: true,
    fn: 'deleteLocales',
    what: 'all locales',
    idOption: 'localeId',
    id: 'en',
    call: (id, dryRun, allowFailures) => [id, dryRun, allowFailures],
    plan: [undefined, true],
    none: 'No locales found to delete.',
  },
  {
    command: 'idm/idm-schedule-delete',
    // the deployment types that the command logs in for
    deployments: ['cloud', 'forgeops'],
    ops: '../../src/ops/ScheduleOps',
    // the plan before the question says that it is a plan
    heading: true,
    fn: 'deleteSchedules',
    what: 'all schedules',
    idOption: 'scheduleId',
    id: 'zion-sync',
    call: (id, dryRun, allowFailures) => [id, dryRun, allowFailures],
    plan: [undefined, true],
    none: 'No schedules found to delete.',
  },
  {
    command: 'idm/idm-endpoint-delete',
    // the deployment types that the command logs in for
    deployments: ['cloud', 'forgeops'],
    ops: '../../src/ops/EndpointOps',
    // the plan before the question says that it is a plan
    heading: true,
    fn: 'deleteEndpoints',
    what: 'all custom endpoints',
    idOption: 'endpointId',
    id: 'zion-health',
    call: (id, dryRun, allowFailures) => [id, dryRun, allowFailures],
    plan: [undefined, true],
    none: 'No endpoints found to delete.',
  },
  {
    command: 'idm/idm-terms-and-conditions-delete',
    // the deployment types that the command logs in for
    deployments: ['cloud', 'forgeops'],
    ops: '../../src/ops/TermsAndConditionsOps',
    // the plan before the question says that it is a plan
    heading: true,
    fn: 'deleteTermsAndConditions',
    what: 'all versions of the terms and conditions',
    idOption: 'versionId',
    id: '0.1',
    call: (id, dryRun, allowFailures) => [id, dryRun, allowFailures],
    plan: [undefined, true],
    none: 'No terms and conditions versions found to delete.',
  },
  {
    command: 'service/service-cors-delete',
    ops: '../../src/ops/CorsOps',
    fn: 'deleteCors',
    what: 'all CORS configurations',
    idOption: 'corsId',
    id: 'cors',
    // the fourth argument says whether the filter of IDM is reset too
    call: (id, dryRun, allowFailures) => [
      id,
      dryRun,
      allowFailures,
      { deep: undefined },
    ],
    // the plan says plan in its lines, and the same function shows it
    plan: [undefined, true, false, { deep: undefined, plan: true }],
    none: 'No CORS configurations found to delete.',
  },
  {
    command: 'log/log-exporter-delete',
    // the deployment types that the command logs in for
    deployments: ['cloud'],
    ops: '../../src/ops/LogExporterOps',
    // the plan before the question says that it is a plan
    heading: true,
    fn: 'deleteLogExporters',
    what: 'all telemetry exporters',
    idOption: 'exporterId',
    id: 'zion-otlp',
    // the id of one exporter, named with its category
    namedOptions: { category: 'otlp' },
    call: (id, dryRun, allowFailures) => [
      id === undefined ? undefined : 'otlp',
      id,
      dryRun,
      allowFailures,
    ],
    plan: [undefined, undefined, true],
    none: 'No telemetry exporters found to delete.',
  },
  {
    command: 'oauth/oauth-publisher-delete',
    ops: '../../src/ops/SoftwarePublisherOps',
    // the plan before the question says that it is a plan
    heading: true,
    fn: 'deleteSoftwarePublishers',
    // the plan of a delete says what it does to the registrations
    planFn: 'showSoftwarePublisherPlan',
    what: 'all software publishers of the realm',
    idOption: 'softwarePublisherId',
    id: 'zion-publisher',
    realmScoped: true,
    call: (id, dryRun, allowFailures) => [id, dryRun, allowFailures],
    plan: [undefined],
    none: 'No software publishers found to delete.',
  },
];

const getTokens = jest.fn();
const printMessage = jest.fn();
const checkBulkDelete = jest.fn();
const confirmBulkDelete = jest.fn();

// every export of an operations module becomes a recorded function
const modules = {};
for (const path of [...new Set(ROWS.map((row) => row.ops))]) {
  const real = await import(`${path}.ts`);
  modules[path] = Object.fromEntries(
    Object.keys(real).map((key) => [key, jest.fn()])
  );
  jest.unstable_mockModule(path, () => modules[path]);
}

jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  ListOption: class extends Option {
    constructor(flags, description) {
      super(flags, description);
      this.argParser((value, previous = []) => [...previous, value]).default(
        []
      );
    }
  },
  FrodoCommand: class extends Command {
    constructor(name, hidden = []) {
      super(name);
      this.argument('[host]');
      if (!hidden.includes('realm')) this.argument('[realm]');
      this.argument('[username]').argument('[password]');
    }

    handleDefaultArgsAndOpts() {}
    requireOneOf() {
      return this;
    }
    requireAllOf() {
      return this;
    }
    multiOp() {
      return this.option('--allow-failures');
    }
  },
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  verboseMessage: jest.fn(),
  printError: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/BulkDeleteGuard', () => ({
  checkBulkDelete,
  confirmBulkDelete,
}));

const load = async (file) => (await import(`../../src/cli/${file}`)).default();

/**
 * Runs the action of a command with these option values; resolves to its exit
 * code. `afterLogin` are option values that the login sets, as a picker of the
 * framework does for an option that was left out.
 */
async function run(file, options, afterLogin) {
  process.exitCode = 0;
  const program = await load(file);
  for (const [key, value] of Object.entries(options)) {
    program.setOptionValue(key, value);
  }
  if (afterLogin) {
    getTokens.mockImplementationOnce(async () => {
      for (const [key, value] of Object.entries(afterLogin)) {
        program.setOptionValue(key, value);
      }
      return true;
    });
  }
  const args = program.registeredArguments.map(() => undefined);
  await program._actionHandler.call(program, args);
  const exitCode = process.exitCode;
  process.exitCode = 0;
  return exitCode;
}

const order = (mock) => mock.mock.invocationCallOrder[0];

beforeEach(() => {
  jest.resetAllMocks();
  state.setHost('https://openam-matrix.example.com/am');
  state.setRealm('alpha');
  getTokens.mockResolvedValue(true);
  checkBulkDelete.mockReturnValue(true);
  confirmBulkDelete.mockResolvedValue(true);
  for (const module of Object.values(modules)) {
    for (const fn of Object.values(module)) fn.mockResolvedValue(true);
  }
});

describe.each(ROWS.map((row) => ({ variant: '', ...row })))(
  '$command $variant',
  (row) => {
    const fn = () => modules[row.ops][row.fn];
    // the plan is the same function in a dry run, unless the row names another
    const planFn = () => modules[row.ops][row.planFn ?? row.fn];
    // the options that name one object: its id, and what the id needs besides
    const named = (options = {}) => ({
      ...row.namedOptions,
      [row.idOption]: row.id,
      ...options,
    });
    const touched = () =>
      Object.values(modules[row.ops]).flatMap((mock) => mock.mock.calls);

    it('refuses before the login and asks after it: checkBulkDelete, getTokens, confirmBulkDelete, the delete', async () => {
      expect(await run(row.command, { all: true })).toBe(0);
      expect(checkBulkDelete).toHaveBeenCalledWith({
        what: row.what,
        yes: undefined,
        dryRun: undefined,
      });
      expect(confirmBulkDelete).toHaveBeenCalledWith(
        expect.objectContaining({
          what: row.what,
          yes: undefined,
          dryRun: undefined,
          showPlan: expect.any(Function),
        })
      );
      expect(order(checkBulkDelete)).toBeLessThan(order(getTokens));
      expect(order(getTokens)).toBeLessThan(order(confirmBulkDelete));
      expect(order(confirmBulkDelete)).toBeLessThan(order(fn()));
      expect(fn()).toHaveBeenCalledTimes(1);
      expect(fn()).toHaveBeenCalledWith(
        ...row.call(undefined, undefined, undefined)
      );
    });

    if (row.deployments) {
      it('logs in for the deployment types of the command', async () => {
        expect(await run(row.command, { all: true, yes: true })).toBe(0);
        expect(getTokens).toHaveBeenCalledWith(false, true, row.deployments);
      });
    }

    it('shows the plan for the question with the same function in a dry run, and deletes nothing by it', async () => {
      await run(row.command, { all: true });
      const { showPlan } = confirmBulkDelete.mock.calls[0][0];
      planFn().mockClear();
      printMessage.mockClear();
      await showPlan();
      expect(planFn()).toHaveBeenCalledTimes(1);
      expect(planFn()).toHaveBeenCalledWith(...row.plan);
      if (row.heading) {
        // the lines of a dry run, said to be the plan, before the question
        expect(printMessage).toHaveBeenCalledWith(
          'Plan (nothing is deleted yet):'
        );
        expect(order(printMessage)).toBeLessThan(order(planFn()));
      }
    });

    it('the question names the host and no realm: the realm is not a place of what is deleted', async () => {
      await run(row.command, { all: true });
      const { warning } = confirmBulkDelete.mock.calls[0][0];
      if (row.realmScoped) {
        // what is deleted is in the realm: the question says host and realm itself
        expect(warning).toBeUndefined();
        return;
      }
      expect(warning).toBe(
        `This permanently deletes ${row.what} from https://openam-matrix.example.com/am.`
      );
      expect(warning).not.toMatch(/realm/);
    });

    it('a refusal before the login: exit 1, no login, no delete', async () => {
      checkBulkDelete.mockReturnValue(false);
      expect(await run(row.command, { all: true })).toBe(1);
      expect(getTokens).not.toHaveBeenCalled();
      expect(touched()).toEqual([]);
    });

    it('-a -d: the guard hears the dry run, the function runs as a dry run, once', async () => {
      expect(await run(row.command, { all: true, dryRun: true })).toBe(0);
      expect(checkBulkDelete).toHaveBeenCalledWith(
        expect.objectContaining({ dryRun: true })
      );
      expect(confirmBulkDelete).toHaveBeenCalledWith(
        expect.objectContaining({ dryRun: true })
      );
      expect(fn()).toHaveBeenCalledTimes(1);
      expect(fn()).toHaveBeenCalledWith(
        ...row.call(undefined, true, undefined)
      );
    });

    it('-i x -d: that object as a dry run, no question, no refusal check', async () => {
      expect(await run(row.command, named({ dryRun: true }))).toBe(0);
      expect(fn()).toHaveBeenCalledTimes(1);
      expect(fn()).toHaveBeenCalledWith(...row.call(row.id, true, undefined));
      expect(confirmBulkDelete).not.toHaveBeenCalled();
      expect(checkBulkDelete).not.toHaveBeenCalled();
    });

    it('-i x (no -d): deletes that object and never asks', async () => {
      expect(await run(row.command, named())).toBe(0);
      expect(fn()).toHaveBeenCalledTimes(1);
      expect(fn()).toHaveBeenCalledWith(
        ...row.call(row.id, undefined, undefined)
      );
      expect(confirmBulkDelete).not.toHaveBeenCalled();
    });

    it('a declined question: exit 1 and nothing is deleted', async () => {
      confirmBulkDelete.mockResolvedValue(false);
      expect(await run(row.command, { all: true })).toBe(1);
      expect(touched()).toEqual([]);
    });

    it('a failing run exits 1: of everything, of a dry run and of a named object', async () => {
      fn().mockResolvedValue(false);
      expect(await run(row.command, { all: true, yes: true })).toBe(1);
      expect(await run(row.command, { all: true, dryRun: true })).toBe(1);
      expect(await run(row.command, named({ dryRun: true }))).toBe(1);
      expect(await run(row.command, named())).toBe(1);
    });

    it('a failed login exits 1 and deletes nothing', async () => {
      getTokens.mockResolvedValue(false);
      expect(await run(row.command, { all: true, yes: true })).toBe(1);
      expect(await run(row.command, named())).toBe(1);
      expect(touched()).toEqual([]);
    });

    it('--allow-failures goes to the real delete, of everything and of one object', async () => {
      await run(row.command, { all: true, yes: true, allowFailures: true });
      expect(fn()).toHaveBeenLastCalledWith(
        ...row.call(undefined, undefined, true)
      );
      await run(row.command, named({ allowFailures: true }));
      expect(fn()).toHaveBeenLastCalledWith(
        ...row.call(row.id, undefined, true)
      );
    });

    it('an id of blanks is refused before the login and never means all', async () => {
      expect(await run(row.command, named({ [row.idOption]: '  ' }))).toBe(1);
      expect(getTokens).not.toHaveBeenCalled();
      expect(touched()).toEqual([]);
    });

    it('neither -i nor -a (the picker found nothing): says so, exits 0 and deletes nothing', async () => {
      expect(await run(row.command, {})).toBe(0);
      expect(printMessage).toHaveBeenCalledWith(row.none);
      expect(confirmBulkDelete).not.toHaveBeenCalled();
      expect(touched()).toEqual([]);
    });
  }
);

describe('service cors delete --deep', () => {
  const ops = () => modules['../../src/ops/CorsOps'];
  const DEEP_WHAT =
    'all CORS configurations and reset the IDM CORS filter to its default values';

  it('-a --deep: the refusal and the question say that the filter is reset, and the delete, the dry run and the plan reset it', async () => {
    state.setDeploymentType('forgeops');
    expect(
      await run('service/service-cors-delete', { all: true, deep: true })
    ).toBe(0);
    expect(checkBulkDelete).toHaveBeenCalledWith({
      what: DEEP_WHAT,
      yes: undefined,
      dryRun: undefined,
    });
    const asked = confirmBulkDelete.mock.calls[0][0];
    expect(asked.what).toBe(DEEP_WHAT);
    expect(asked.warning).toBe(
      'This permanently deletes all CORS configurations from https://openam-matrix.example.com/am and resets the IDM CORS filter to its default values.'
    );
    expect(asked.warning).not.toMatch(/realm/);
    expect(ops().deleteCors).toHaveBeenCalledWith(
      undefined,
      undefined,
      undefined,
      { deep: true }
    );
    ops().deleteCors.mockClear();
    await asked.showPlan();
    expect(ops().deleteCors).toHaveBeenCalledWith(undefined, true, false, {
      deep: true,
      plan: true,
    });
  });

  it('on a classic deployment, which has no IDM filter, the question leaves the reset out', async () => {
    state.setDeploymentType('classic');
    await run('service/service-cors-delete', { all: true, deep: true });
    const asked = confirmBulkDelete.mock.calls[0][0];
    expect(asked.what).toBe('all CORS configurations');
    expect(asked.warning).toBe(
      'This permanently deletes all CORS configurations from https://openam-matrix.example.com/am.'
    );
    // the refusal before the login cannot know the deployment and says it
    expect(checkBulkDelete.mock.calls[0][0].what).toBe(DEEP_WHAT);
  });

  it('-a --deep -d: the dry run resets nothing, it only shows the reset', async () => {
    expect(
      await run('service/service-cors-delete', {
        all: true,
        deep: true,
        dryRun: true,
      })
    ).toBe(0);
    expect(ops().deleteCors).toHaveBeenCalledTimes(1);
    expect(ops().deleteCors).toHaveBeenCalledWith(undefined, true, undefined, {
      deep: true,
    });
  });
});

describe('log exporter delete: the category', () => {
  const FILE = 'log/log-exporter-delete';
  const ops = () => modules['../../src/ops/LogExporterOps'];

  it('-i alone is handed on without a category, after the login: the operation finds the category of an id that exists in one and refuses one that exists in both', async () => {
    expect(await run(FILE, { exporterId: 'zion-otlp' })).toBe(0);
    expect(getTokens).toHaveBeenCalled();
    expect(ops().deleteLogExporters).toHaveBeenCalledWith(
      undefined,
      'zion-otlp',
      undefined,
      undefined
    );
  });

  it('-i alone also goes through as a dry run and with --allow-failures', async () => {
    await run(FILE, { exporterId: 'zion-otlp', dryRun: true });
    expect(ops().deleteLogExporters).toHaveBeenLastCalledWith(
      undefined,
      'zion-otlp',
      true,
      undefined
    );
    await run(FILE, { exporterId: 'zion-otlp', allowFailures: true });
    expect(ops().deleteLogExporters).toHaveBeenLastCalledWith(
      undefined,
      'zion-otlp',
      undefined,
      true
    );
  });

  it('an id that the operation refuses (it exists in both categories) exits 1, also as a dry run and with --allow-failures', async () => {
    ops().deleteLogExporters.mockResolvedValue(false);
    for (const extra of [{}, { dryRun: true }, { allowFailures: true }]) {
      expect(await run(FILE, { exporterId: 'shared', ...extra })).toBe(1);
    }
  });

  it('an id that a picker chose in the pass arrives the same way: with no category', async () => {
    expect(await run(FILE, {}, { exporterId: 'zion-otlp' })).toBe(0);
    expect(ops().deleteLogExporters).toHaveBeenCalledWith(
      undefined,
      'zion-otlp',
      undefined,
      undefined
    );
  });

  it.each([['OTLP'], ['foo'], [''], [' ']])(
    '-c %j is refused while the command line is parsed, before the login, with the valid categories named',
    async (category) => {
      const program = await load(FILE);
      const written = [];
      program.exitOverride();
      program.configureOutput({ writeErr: (text) => written.push(text) });

      await expect(
        program.parseAsync(['-c', category, '-a', '-y'], { from: 'user' })
      ).rejects.toMatchObject({
        code: 'commander.invalidArgument',
        exitCode: 1,
      });

      expect(written.join('')).toContain('Allowed choices are otlp, splunk');
      expect(getTokens).not.toHaveBeenCalled();
      expect(ops().deleteLogExporters).not.toHaveBeenCalled();
    }
  );

  it('-a -c otlp: the refusal, the question and the plan are about that category, and so is the delete', async () => {
    expect(await run(FILE, { all: true, category: 'otlp' })).toBe(0);
    const what = "all telemetry exporters in category 'otlp'";
    expect(checkBulkDelete).toHaveBeenCalledWith({
      what,
      yes: undefined,
      dryRun: undefined,
    });
    const asked = confirmBulkDelete.mock.calls[0][0];
    expect(asked.what).toBe(what);
    expect(asked.warning).toBe(
      `This permanently deletes ${what} from https://openam-matrix.example.com/am.`
    );
    expect(ops().deleteLogExporters).toHaveBeenCalledWith(
      'otlp',
      undefined,
      undefined,
      undefined
    );
    ops().deleteLogExporters.mockClear();
    await asked.showPlan();
    expect(ops().deleteLogExporters).toHaveBeenCalledWith(
      'otlp',
      undefined,
      true
    );
  });
});
