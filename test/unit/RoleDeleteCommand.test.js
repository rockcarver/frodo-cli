import { jest } from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';
import { Command, Option } from 'commander';

/**
 * The wiring of `frodo role delete`, with the operation mocked (a command that
 * can delete more than the one object it names asks first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md;
 * a command that runs many operations runs them all, then fails if any failed:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; code sets the exit code and returns instead of exiting:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md): the guard sequence (refusal before the login, plan and
 * question after it), what `-d` and a named `-d` may reach (the one function
 * with the dry run set, never a delete), a declined question, a failing run, and
 * where `--allow-failures` goes. The command runs the way the framework runs
 * it: the login is a mock that says yes, the guard is a mock that records the
 * call. What the command does against a tenant is in RoleDeleteFakeTenant.test.js.
 *
 * The plan that the question shows, the dry run and the delete are one function
 * of the operations module, which is what keeps a preview from describing
 * another code path.
 */
const COMMAND = 'role/role-delete';
const OPS = '../../src/ops/InternalRoleOps';
const WHAT = 'all internal roles except the internal system roles';

const getTokens = jest.fn();
const printMessage = jest.fn();
const checkBulkDelete = jest.fn();
const confirmBulkDelete = jest.fn();

// every export of the operations module becomes a recorded function
const real = await import(`${OPS}.ts`);
const ops = Object.fromEntries(Object.keys(real).map((key) => [key, jest.fn()]));
jest.unstable_mockModule(OPS, () => ops);

jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(name) {
      super(name);
      this.argument('[host]');
      this.argument('[realm]');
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
      return this.addOption(new Option('--allow-failures'));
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

const load = async () => (await import(`../../src/cli/${COMMAND}`)).default();

/**
 * Runs the action of the command with these option values; resolves to its exit
 * code. `afterLogin` are option values that the login sets, as a picker of the
 * framework does for an option that was left out.
 */
async function run(options, afterLogin) {
  process.exitCode = 0;
  const program = await load();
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
const touched = () => Object.values(ops).flatMap((mock) => mock.mock.calls);

beforeEach(() => {
  jest.resetAllMocks();
  state.setHost('https://openam-matrix.example.com/am');
  state.setRealm('alpha');
  getTokens.mockResolvedValue(true);
  checkBulkDelete.mockReturnValue(true);
  confirmBulkDelete.mockResolvedValue(true);
  for (const fn of Object.values(ops)) fn.mockResolvedValue(true);
});

describe('frodo role delete', () => {
  it('-a refuses before the login and asks after it: checkBulkDelete, getTokens, confirmBulkDelete, the delete', async () => {
    expect(await run({ all: true })).toBe(0);
    expect(checkBulkDelete).toHaveBeenCalledWith({
      what: WHAT,
      yes: undefined,
      dryRun: undefined,
    });
    expect(confirmBulkDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        what: WHAT,
        yes: undefined,
        dryRun: undefined,
        showPlan: expect.any(Function),
      })
    );
    expect(order(checkBulkDelete)).toBeLessThan(order(getTokens));
    expect(order(getTokens)).toBeLessThan(order(confirmBulkDelete));
    expect(order(confirmBulkDelete)).toBeLessThan(order(ops.deleteRoles));
    expect(ops.deleteRoles).toHaveBeenCalledTimes(1);
    expect(ops.deleteRoles).toHaveBeenCalledWith(
      { all: true },
      undefined,
      undefined
    );
  });

  it('shows the plan for the question with the same function in a dry run, after a heading that says it is a plan, and deletes nothing by it', async () => {
    await run({ all: true });
    const { showPlan } = confirmBulkDelete.mock.calls[0][0];
    ops.deleteRoles.mockClear();
    printMessage.mockClear();
    await showPlan();
    expect(ops.deleteRoles).toHaveBeenCalledTimes(1);
    expect(ops.deleteRoles).toHaveBeenCalledWith({ all: true }, true);
    expect(printMessage).toHaveBeenCalledWith('Plan (nothing is deleted yet):');
    expect(order(printMessage)).toBeLessThan(order(ops.deleteRoles));
  });

  it('the question names the host and no realm, and says that the internal system roles stay', async () => {
    await run({ all: true });
    const { warning } = confirmBulkDelete.mock.calls[0][0];
    expect(warning).toBe(
      `This permanently deletes ${WHAT} from https://openam-matrix.example.com/am.`
    );
    expect(warning).not.toMatch(/realm/);
  });

  it('a refusal before the login: exit 1, no login, no delete', async () => {
    checkBulkDelete.mockReturnValue(false);
    expect(await run({ all: true })).toBe(1);
    expect(getTokens).not.toHaveBeenCalled();
    expect(touched()).toEqual([]);
  });

  it('-a -d: the guard hears the dry run, the function runs as a dry run, once', async () => {
    expect(await run({ all: true, dryRun: true })).toBe(0);
    expect(checkBulkDelete).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true })
    );
    expect(confirmBulkDelete).toHaveBeenCalledWith(
      expect.objectContaining({ dryRun: true })
    );
    expect(ops.deleteRoles).toHaveBeenCalledTimes(1);
    expect(ops.deleteRoles).toHaveBeenCalledWith(
      { all: true },
      true,
      undefined
    );
  });

  it.each([
    ['-i', { roleId: 'f2c8a1de' }, { roleId: 'f2c8a1de' }],
    ['-n', { roleName: 'zion-operators' }, { roleName: 'zion-operators' }],
  ])('%s x -d: that role as a dry run, no question, no refusal check', async (_flag, options, selector) => {
    expect(await run({ ...options, dryRun: true })).toBe(0);
    expect(ops.deleteRoles).toHaveBeenCalledTimes(1);
    expect(ops.deleteRoles).toHaveBeenCalledWith(selector, true, undefined);
    expect(confirmBulkDelete).not.toHaveBeenCalled();
    expect(checkBulkDelete).not.toHaveBeenCalled();
  });

  it.each([
    ['-i', { roleId: 'f2c8a1de' }, { roleId: 'f2c8a1de' }],
    ['-n', { roleName: 'zion-operators' }, { roleName: 'zion-operators' }],
  ])('%s x (no -d): deletes that role and never asks', async (_flag, options, selector) => {
    expect(await run(options)).toBe(0);
    expect(ops.deleteRoles).toHaveBeenCalledTimes(1);
    expect(ops.deleteRoles).toHaveBeenCalledWith(selector, undefined, undefined);
    expect(confirmBulkDelete).not.toHaveBeenCalled();
    expect(checkBulkDelete).not.toHaveBeenCalled();
  });

  it('a role that the pick of the framework named after the login is deleted like one that was typed', async () => {
    expect(await run({}, { roleId: 'f2c8a1de' })).toBe(0);
    expect(ops.deleteRoles).toHaveBeenCalledWith(
      { roleId: 'f2c8a1de' },
      undefined,
      undefined
    );
    expect(confirmBulkDelete).not.toHaveBeenCalled();
  });

  it('a declined question: exit 1 and nothing is deleted', async () => {
    confirmBulkDelete.mockResolvedValue(false);
    expect(await run({ all: true })).toBe(1);
    expect(touched()).toEqual([]);
  });

  it('a failing run exits 1: of everything, of a dry run and of a named role', async () => {
    ops.deleteRoles.mockResolvedValue(false);
    expect(await run({ all: true, yes: true })).toBe(1);
    expect(await run({ all: true, dryRun: true })).toBe(1);
    expect(await run({ roleId: 'x', dryRun: true })).toBe(1);
    expect(await run({ roleName: 'x', dryRun: true })).toBe(1);
    expect(await run({ roleId: 'x' })).toBe(1);
    expect(await run({ roleName: 'x' })).toBe(1);
  });

  it('a failed login exits 1 and deletes nothing', async () => {
    getTokens.mockResolvedValue(false);
    expect(await run({ all: true, yes: true })).toBe(1);
    expect(await run({ roleId: 'x' })).toBe(1);
    expect(await run({ roleName: 'x' })).toBe(1);
    expect(touched()).toEqual([]);
  });

  it('--allow-failures goes to the real delete, of everything and of one role', async () => {
    await run({ all: true, yes: true, allowFailures: true });
    expect(ops.deleteRoles).toHaveBeenLastCalledWith(
      { all: true },
      undefined,
      true
    );
    await run({ roleId: 'x', allowFailures: true });
    expect(ops.deleteRoles).toHaveBeenLastCalledWith(
      { roleId: 'x' },
      undefined,
      true
    );
    await run({ roleName: 'x', allowFailures: true });
    expect(ops.deleteRoles).toHaveBeenLastCalledWith(
      { roleName: 'x' },
      undefined,
      true
    );
  });

  it('the plan for the question never carries --allow-failures: it is a dry run', async () => {
    await run({ all: true, allowFailures: true });
    const { showPlan } = confirmBulkDelete.mock.calls[0][0];
    ops.deleteRoles.mockClear();
    await showPlan();
    expect(ops.deleteRoles).toHaveBeenCalledWith({ all: true }, true);
  });

  it.each([
    ['-i', { roleId: '  ' }],
    ['-n', { roleName: '  ' }],
  ])('%s of blanks is refused before the login and never means all', async (_flag, options) => {
    expect(await run(options)).toBe(1);
    expect(getTokens).not.toHaveBeenCalled();
    expect(touched()).toEqual([]);
  });

  it('neither -i, -n nor -a (the picker found nothing): says so, exits 0 and deletes nothing', async () => {
    expect(await run({})).toBe(0);
    // it does not say that there are no roles: the picker of -n leaves out the roles that -n cannot name
    expect(printMessage).toHaveBeenCalledWith(
      'No internal role can be picked. A role is picked by name only if its name is not empty, is not the name of another role and is not the name or id of an internal system role: delete any other role with -i and its id.'
    );
    expect(confirmBulkDelete).not.toHaveBeenCalled();
    expect(touched()).toEqual([]);
  });
});
