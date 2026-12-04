import { jest } from '@jest/globals';
import { Command, Option } from 'commander';

/**
 * The wiring of `frodo saml cot delete`, with the operation mocked (a command that
 * can delete more than the one object it names asks first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md;
 * a command that runs many operations runs them all, then fails if any failed:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; code sets the exit code and returns instead of exiting:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md): the guard sequence (refusal before the login, plan and
 * question after it), what `-d` and a named `-d` may reach (the one function
 * with the dry run set, never a delete), a declined question, a failing run, and
 * where `--allow-failures` goes. The command runs the way the framework runs
 * it: the login is a mock that says yes, the guard is a mock that records the
 * call. What the command does against a tenant is in
 * CircleOfTrustDeleteFakeTenant.test.js.
 *
 * The plan that the question shows, the dry run and the delete are one function
 * of the operations module, which is what keeps a preview from describing
 * another code path.
 */
const COMMAND = 'saml/saml-cot-delete';
const OPS = '../../src/ops/CirclesOfTrustOps';
const WHAT = 'all circles of trust that list no existing provider';
const FORCED = (id) =>
  `delete circle of trust '${id}' although it may list providers that exist`;

const getTokens = jest.fn();
const printMessage = jest.fn();
const checkBulkDelete = jest.fn();
const confirmBulkDelete = jest.fn();
const checkProceed = jest.fn();
const confirmProceed = jest.fn();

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
jest.unstable_mockModule('../../src/utils/Console', () => ({
  printMessage,
  verboseMessage: jest.fn(),
  printError: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/BulkDeleteGuard', () => ({
  checkBulkDelete,
  confirmBulkDelete,
  checkProceed,
  confirmProceed,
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
  getTokens.mockResolvedValue(true);
  checkBulkDelete.mockReturnValue(true);
  confirmBulkDelete.mockResolvedValue(true);
  checkProceed.mockReturnValue(true);
  confirmProceed.mockResolvedValue(true);
  for (const fn of Object.values(ops)) fn.mockResolvedValue(true);
});

describe('frodo saml cot delete', () => {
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
    expect(order(confirmBulkDelete)).toBeLessThan(order(ops.deleteCirclesOfTrust));
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledTimes(1);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { all: true },
      undefined,
      undefined,
      undefined
    );
  });

  it('shows the plan for the question with the plan function of the operations, after a heading that says it is a plan, and deletes nothing by it', async () => {
    await run({ all: true });
    const { showPlan } = confirmBulkDelete.mock.calls[0][0];
    ops.deleteCirclesOfTrust.mockClear();
    printMessage.mockClear();
    await showPlan();
    expect(ops.printCirclesOfTrustDeletePlan).toHaveBeenCalledTimes(1);
    expect(ops.deleteCirclesOfTrust).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledWith('Plan (nothing is deleted yet):');
    expect(order(printMessage)).toBeLessThan(order(ops.printCirclesOfTrustDeletePlan));
  });

  it('the plan of the question reports a failed read to the guard, which then does not ask', async () => {
    await run({ all: true });
    const { showPlan } = confirmBulkDelete.mock.calls[0][0];
    ops.printCirclesOfTrustDeletePlan.mockResolvedValue(false);
    expect(await showPlan()).toBe(false);
  });

  it('the question is the default one of the guard (the realm is part of where a circle is) and names what is deleted, so that a yes cannot be read as all', async () => {
    await run({ all: true });
    expect(confirmBulkDelete.mock.calls[0][0].warning).toBeUndefined();
    expect(confirmBulkDelete.mock.calls[0][0].what).toBe(
      'all circles of trust that list no existing provider'
    );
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
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledTimes(1);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { all: true },
      true,
      undefined,
      undefined
    );
  });

  it('-i x -d: that circle as a dry run, no question, no refusal check', async () => {
    expect(await run({ cotId: 'zion-circle', dryRun: true })).toBe(0);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledTimes(1);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { cotId: 'zion-circle' },
      true,
      undefined,
      undefined
    );
    expect(confirmBulkDelete).not.toHaveBeenCalled();
    expect(checkBulkDelete).not.toHaveBeenCalled();
    expect(confirmProceed).not.toHaveBeenCalled();
    expect(checkProceed).not.toHaveBeenCalled();
  });

  it('-i x (no -d): deletes that circle and never asks', async () => {
    expect(await run({ cotId: 'zion-circle' })).toBe(0);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledTimes(1);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { cotId: 'zion-circle' },
      undefined,
      undefined,
      undefined
    );
    expect(confirmBulkDelete).not.toHaveBeenCalled();
    expect(checkBulkDelete).not.toHaveBeenCalled();
    expect(confirmProceed).not.toHaveBeenCalled();
    expect(checkProceed).not.toHaveBeenCalled();
  });

  it('a circle that the pick of the framework named after the login is deleted like one that was typed', async () => {
    expect(await run({}, { cotId: 'zion-circle' })).toBe(0);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { cotId: 'zion-circle' },
      undefined,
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

  it('a failing run exits 1: of everything, of a dry run and of a named circle', async () => {
    ops.deleteCirclesOfTrust.mockResolvedValue(false);
    expect(await run({ all: true, yes: true })).toBe(1);
    expect(await run({ all: true, dryRun: true })).toBe(1);
    expect(await run({ cotId: 'x', dryRun: true })).toBe(1);
    expect(await run({ cotId: 'x' })).toBe(1);
  });

  it('a failed login exits 1 and deletes nothing', async () => {
    getTokens.mockResolvedValue(false);
    expect(await run({ all: true, yes: true })).toBe(1);
    expect(await run({ cotId: 'x' })).toBe(1);
    expect(touched()).toEqual([]);
  });

  it('--allow-failures goes to the real delete, of everything and of one circle', async () => {
    await run({ all: true, yes: true, allowFailures: true });
    expect(ops.deleteCirclesOfTrust).toHaveBeenLastCalledWith(
      { all: true },
      undefined,
      true,
      undefined
    );
    await run({ cotId: 'x', allowFailures: true });
    expect(ops.deleteCirclesOfTrust).toHaveBeenLastCalledWith(
      { cotId: 'x' },
      undefined,
      true,
      undefined
    );
  });

  it('the plan for the question never carries --allow-failures: it is the plan function, which takes no option', async () => {
    await run({ all: true, allowFailures: true });
    const { showPlan } = confirmBulkDelete.mock.calls[0][0];
    ops.printCirclesOfTrustDeletePlan.mockClear();
    await showPlan();
    expect(ops.printCirclesOfTrustDeletePlan).toHaveBeenCalledWith();
  });

  it('--force with -i: refused before the login without a terminal and without -y or -d (checkProceed), asked about after it (confirmProceed, with the circle named, a warning that the providers stay and the plan), then deleted with force', async () => {
    expect(await run({ cotId: 'zion-circle', force: true })).toBe(0);
    expect(checkProceed).toHaveBeenCalledWith({
      what: FORCED('zion-circle'),
      yes: undefined,
      dryRun: undefined,
    });
    expect(confirmProceed).toHaveBeenCalledWith(
      expect.objectContaining({
        what: FORCED('zion-circle'),
        warning:
          "Circle of trust 'zion-circle' is deleted, and nothing else is changed: the providers it lists stay. This cannot be undone.",
        showPlan: expect.any(Function),
      })
    );
    expect(order(checkProceed)).toBeLessThan(order(getTokens));
    expect(order(getTokens)).toBeLessThan(order(confirmProceed));
    expect(order(confirmProceed)).toBeLessThan(order(ops.deleteCirclesOfTrust));
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { cotId: 'zion-circle' },
      undefined,
      undefined,
      true
    );
    // a forced delete of one circle is not a delete of all of them
    expect(checkBulkDelete).not.toHaveBeenCalled();
    expect(confirmBulkDelete).not.toHaveBeenCalled();
  });

  it('the plan of the forced question is the dry run of that circle with --force, after the heading', async () => {
    await run({ cotId: 'zion-circle', force: true });
    const { showPlan } = confirmProceed.mock.calls[0][0];
    ops.deleteCirclesOfTrust.mockClear();
    printMessage.mockClear();
    await showPlan();
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledTimes(1);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { cotId: 'zion-circle' },
      true,
      false,
      true
    );
    expect(printMessage).toHaveBeenCalledWith('Plan (nothing is deleted yet):');
    expect(order(printMessage)).toBeLessThan(order(ops.deleteCirclesOfTrust));
  });

  it('--force without a terminal and without -y or -d: refused before the login, exit 1, nothing deleted', async () => {
    checkProceed.mockReturnValue(false);
    expect(await run({ cotId: 'zion-circle', force: true })).toBe(1);
    expect(getTokens).not.toHaveBeenCalled();
    expect(touched()).toEqual([]);
  });

  it('a declined forced question: exit 1 and nothing is deleted', async () => {
    confirmProceed.mockResolvedValue(false);
    expect(await run({ cotId: 'zion-circle', force: true })).toBe(1);
    expect(touched()).toEqual([]);
  });

  it('--force -d: the guard hears the dry run, and the delete runs as a dry run with force', async () => {
    expect(await run({ cotId: 'zion-circle', force: true, dryRun: true })).toBe(0);
    expect(checkProceed).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true }));
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { cotId: 'zion-circle' },
      true,
      undefined,
      true
    );
  });

  it('--force -y: no question is needed, and force reaches the delete', async () => {
    expect(await run({ cotId: 'zion-circle', force: true, yes: true })).toBe(0);
    expect(checkProceed).toHaveBeenCalledWith(expect.objectContaining({ yes: true }));
    expect(confirmProceed).toHaveBeenCalledWith(expect.objectContaining({ yes: true }));
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { cotId: 'zion-circle' },
      undefined,
      undefined,
      true
    );
  });

  it('a pick named after the login with --force is a forced delete like a typed one', async () => {
    expect(await run({ force: true }, { cotId: 'zion-circle' })).toBe(0);
    expect(confirmProceed).toHaveBeenCalledTimes(1);
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { cotId: 'zion-circle' },
      undefined,
      undefined,
      true
    );
  });

  it('-y never makes a circle that lists providers deletable: -a -y runs without force', async () => {
    await run({ all: true, yes: true });
    expect(ops.deleteCirclesOfTrust).toHaveBeenCalledWith(
      { all: true },
      undefined,
      undefined,
      undefined
    );
    await run({ cotId: 'zion-circle', yes: true });
    expect(ops.deleteCirclesOfTrust).toHaveBeenLastCalledWith(
      { cotId: 'zion-circle' },
      undefined,
      undefined,
      undefined
    );
    expect(confirmProceed).not.toHaveBeenCalled();
  });

  it('--force is long only, and -a, -i and --force declare their conflicts on both sides, so that the help of each says it', async () => {
    const program = await load();
    const option = (long) =>
      program.options.find((candidate) => candidate.long === long);
    expect(option('--force').short).toBeUndefined();
    expect(option('--all').conflictsWith).toEqual(
      expect.arrayContaining(['cotId', 'force'])
    );
    expect(option('--force').conflictsWith).toContain('all');
    expect(option('--cot-id').conflictsWith).toContain('all');
    expect(option('--all').description).toContain('-i or --force');
    expect(option('--force').description).toContain('Cannot be used with -a');
  });

  it('-i of blanks is refused before the login and never means all', async () => {
    expect(await run({ cotId: '  ' })).toBe(1);
    expect(getTokens).not.toHaveBeenCalled();
    expect(touched()).toEqual([]);
    expect(printMessage).toHaveBeenCalledWith(
      'The circle of trust id (-i) must not be empty. To delete all circles of trust, use -a.',
      'error'
    );
  });

  it('neither -i nor -a (the picker found no circle): says so, exits 0 and deletes nothing', async () => {
    expect(await run({})).toBe(0);
    expect(printMessage).toHaveBeenCalledWith('No circles of trust found to delete.');
    expect(confirmBulkDelete).not.toHaveBeenCalled();
    expect(touched()).toEqual([]);
  });
});
