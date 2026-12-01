import { jest } from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';
import { Command, Option } from 'commander';

/**
 * The wiring of the delete commands that have no `config delete` leaf of their
 * own name any more, with the operations mocked (a command that can delete more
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
    ops: '../../src/ops/LocaleOps',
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
    ops: '../../src/ops/ScheduleOps',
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
    ops: '../../src/ops/EndpointOps',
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
    ops: '../../src/ops/TermsAndConditionsOps',
    fn: 'deleteTermsAndConditions',
    what: 'all versions of the terms and conditions',
    idOption: 'versionId',
    id: '0.1',
    call: (id, dryRun, allowFailures) => [id, dryRun, allowFailures],
    plan: [undefined, true],
    none: 'No terms and conditions versions found to delete.',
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
jest.unstable_mockModule('../../src/utils/Console', () => ({
  printMessage,
  verboseMessage: jest.fn(),
  printError: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/BulkDeleteGuard', () => ({
  checkBulkDelete,
  confirmBulkDelete,
}));

const load = async (file) => (await import(`../../src/cli/${file}`)).default();

/** Runs the action of a command with these option values; resolves to its exit code. */
async function run(file, options) {
  process.exitCode = 0;
  const program = await load(file);
  for (const [key, value] of Object.entries(options)) {
    program.setOptionValue(key, value);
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
    const named = (options = {}) => ({ [row.idOption]: row.id, ...options });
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

    it('shows the plan for the question with the same function in a dry run, and deletes nothing by it', async () => {
      await run(row.command, { all: true });
      const { showPlan } = confirmBulkDelete.mock.calls[0][0];
      fn().mockClear();
      await showPlan();
      expect(fn()).toHaveBeenCalledTimes(1);
      expect(fn()).toHaveBeenCalledWith(...row.plan);
    });

    it('the question names the host and no realm: the realm is not a place of what is deleted', async () => {
      await run(row.command, { all: true });
      const { warning } = confirmBulkDelete.mock.calls[0][0];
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
