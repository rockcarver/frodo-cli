import fs from 'fs';
import { fileURLToPath } from 'url';
import { jest } from '@jest/globals';
import { Command } from 'commander';

/**
 * `frodo mapping delete` with the picker of the mapping family (decision
 * record 0038, frodo-cli#1160). The framework asks for the mapping from
 * `getTokens`, after the login, and fills `-i` with the id of the mapping. The
 * tests run the action the way the framework does: `getTokens` is replaced by
 * a function that sets the picked option on the command, and the operations are
 * recorded.
 *
 * What must hold:
 * - the login comes first, whether or not `-i` was given;
 * - the mapping that was picked is the one that is deleted;
 * - a pick that found nothing to offer, or was declined, never turns into a
 *   delete of everything;
 * - a run that nobody can be asked about is refused before the login (asks
 *   first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md),
 *   and `-a` still asks before it deletes all;
 * - a named delete is the function of the `config delete connector-mappings`
 *   leaf with both stores (a spy stands for it here), and only `-a` takes the
 *   branch that deletes all, which keeps the delete that the recordings replay.
 */

const getTokens = jest.fn();
const printMessage = jest.fn();
const verboseMessage = jest.fn();
const checkBulkDelete = jest.fn();
const checkProceed = jest.fn();
const confirmBulkDelete = jest.fn();
const confirmProceed = jest.fn();
const deleteMappings = jest.fn();
const configManagerDeleteMappings = jest.fn();
const showMappingDeletePlan = jest.fn();

jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(name, hidden = [], types) {
      super(name);
      this.argument('[host]');
      if (!hidden.includes('realm')) this.argument('[realm]');
      this.argument('[username]').argument('[password]');
      this.deploymentTypes = types;
    }

    handleDefaultArgsAndOpts() {}
    requireOneOf() {
      return this;
    }
    requireAllOf() {
      return this;
    }
    multiOp() {
      return this;
    }
  },
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/utils/Console', () => ({
  printMessage,
  verboseMessage,
  printError: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/BulkDeleteGuard', () => ({
  checkBulkDelete,
  checkProceed,
  confirmBulkDelete,
  confirmProceed,
}));
jest.unstable_mockModule('../../src/ops/MappingOps', () => ({
  deleteMappings,
}));
jest.unstable_mockModule(
  '../../src/configManagerOps/FrConfigConnectorMappingOps',
  () => ({ configManagerDeleteMappings, showMappingDeletePlan })
);

/**
 * Runs the action. `picked` is what the framework's pick sets while
 * `getTokens` runs; `loginOk` is its result.
 */
async function run(options, { picked = {}, loginOk = true } = {}) {
  process.exitCode = 0;
  const program = (
    await import('../../src/cli/mapping/mapping-delete.ts')
  ).default();
  for (const [key, value] of Object.entries(options)) {
    program.setOptionValue(key, value);
  }
  getTokens.mockImplementation(async () => {
    if (!loginOk) return false;
    for (const [key, value] of Object.entries(picked)) {
      program.setOptionValue(key, value);
    }
    return true;
  });
  const args = program.registeredArguments.map(() => undefined);
  await program._actionHandler.call(program, args);
  const exitCode = process.exitCode;
  process.exitCode = 0;
  return exitCode;
}

beforeEach(() => {
  jest.resetAllMocks();
  checkBulkDelete.mockReturnValue(true);
  checkProceed.mockReturnValue(true);
  confirmBulkDelete.mockResolvedValue(true);
  confirmProceed.mockResolvedValue(true);
  configManagerDeleteMappings.mockResolvedValue(true);
  showMappingDeletePlan.mockResolvedValue(true);
  deleteMappings.mockResolvedValue(true);
});

const BOTH_STORES = { force: undefined, stores: 'all' };

describe('mapping delete', () => {
  it('deletes the mapping that was picked, after the login', async () => {
    const exitCode = await run({}, { picked: { mappingId: 'mapping/zion' } });
    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteMappings).toHaveBeenCalledWith(
      'mapping/zion',
      undefined,
      undefined,
      BOTH_STORES
    );
    expect(deleteMappings).not.toHaveBeenCalled();
    expect(exitCode).toBe(0);
  });

  it('logs in before it deletes the mapping that was given', async () => {
    const exitCode = await run({ mappingId: 'sync/legacy' });
    expect(getTokens).toHaveBeenCalledTimes(1);
    expect(configManagerDeleteMappings).toHaveBeenCalledWith(
      'sync/legacy',
      undefined,
      undefined,
      BOTH_STORES
    );
    expect(exitCode).toBe(0);
  });

  it('fails when the deletion fails', async () => {
    configManagerDeleteMappings.mockResolvedValue(false);
    expect(await run({ mappingId: 'sync/legacy' })).toBe(1);
  });

  it('asks before it deletes all mappings, narrowed by -c and -t', async () => {
    const exitCode = await run({
      all: true,
      connectorId: 'systemMatrix',
      managedObjectType: 'user',
      allowFailures: true,
    });
    expect(confirmBulkDelete).toHaveBeenCalledTimes(1);
    expect(deleteMappings).toHaveBeenCalledWith('systemMatrix', 'user', true);
    expect(configManagerDeleteMappings).not.toHaveBeenCalled();
    // the plan that the question shows is read with the same narrowing, and says plan
    await confirmBulkDelete.mock.calls[0][0].showPlan();
    expect(showMappingDeletePlan).toHaveBeenCalledWith(
      'systemMatrix',
      'user',
      true
    );
    expect(exitCode).toBe(0);
  });

  it('deletes nothing when the question about all mappings is declined', async () => {
    confirmBulkDelete.mockResolvedValue(false);
    expect(await run({ all: true })).toBe(1);
    expect(deleteMappings).not.toHaveBeenCalled();
  });

  it('refuses -a before the login when nobody can be asked', async () => {
    checkBulkDelete.mockReturnValue(false);
    expect(await run({ all: true })).toBe(1);
    expect(getTokens).not.toHaveBeenCalled();
    expect(deleteMappings).not.toHaveBeenCalled();
  });

  it('deletes nothing and says so when the pick found no mapping, instead of falling through to all', async () => {
    const exitCode = await run({}, { picked: {} });
    expect(configManagerDeleteMappings).not.toHaveBeenCalled();
    expect(deleteMappings).not.toHaveBeenCalled();
    expect(confirmBulkDelete).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledWith('No mappings found to delete.');
    expect(exitCode).toBe(0);
  });

  it('fails without deleting anything when the login or the pick failed', async () => {
    const exitCode = await run({}, { loginOk: false });
    expect(exitCode).toBe(1);
    expect(configManagerDeleteMappings).not.toHaveBeenCalled();
    expect(deleteMappings).not.toHaveBeenCalled();
  });

  it('refuses -a before the login with -y/--yes and --dry-run named, and hands -d to the guard', async () => {
    await run({ all: true, dryRun: true });
    expect(checkBulkDelete.mock.calls[0][0]).toMatchObject({
      what: 'all mappings',
      yes: undefined,
      dryRun: true,
    });
    expect(checkBulkDelete.mock.calls[0][0].dryRunAvailable).not.toBe(false);
  });

  it('-a -d shows the plan once, as a dry run, and deletes nothing', async () => {
    const exitCode = await run({
      all: true,
      dryRun: true,
      connectorId: 'systemMatrix',
    });
    expect(showMappingDeletePlan).toHaveBeenCalledTimes(1);
    expect(showMappingDeletePlan).toHaveBeenCalledWith(
      'systemMatrix',
      undefined
    );
    expect(deleteMappings).not.toHaveBeenCalled();
    expect(exitCode).toBe(0);
  });

  it('-a -d fails when the plan cannot be made', async () => {
    showMappingDeletePlan.mockResolvedValue(false);
    expect(await run({ all: true, dryRun: true })).toBe(1);
  });

  it('a named delete hands -d and --allow-failures on, and never asks', async () => {
    const exitCode = await run({
      mappingId: 'sync/legacy',
      dryRun: true,
      allowFailures: true,
    });
    expect(configManagerDeleteMappings).toHaveBeenCalledWith(
      'sync/legacy',
      true,
      true,
      BOTH_STORES
    );
    expect(confirmProceed).not.toHaveBeenCalled();
    expect(exitCode).toBe(0);
  });

  it('a forced named delete is refused before the login when nobody can be asked, and asks after a plan otherwise', async () => {
    checkProceed.mockReturnValue(false);
    expect(await run({ mappingId: 'sync/legacy', force: true })).toBe(1);
    expect(getTokens).not.toHaveBeenCalled();
    expect(checkProceed.mock.calls[0][0].what).toBe(
      "delete mapping 'sync/legacy' although other objects may name it"
    );

    checkProceed.mockReturnValue(true);
    expect(await run({ mappingId: 'sync/legacy', force: true })).toBe(0);
    expect(confirmProceed).toHaveBeenCalledTimes(1);
    // the plan that the question shows is the same delete as a dry run that says plan
    await confirmProceed.mock.calls[0][0].showPlan();
    expect(configManagerDeleteMappings).toHaveBeenCalledWith(
      'sync/legacy',
      true,
      false,
      { force: true, stores: 'all', plan: true }
    );
    expect(configManagerDeleteMappings).toHaveBeenCalledWith(
      'sync/legacy',
      undefined,
      undefined,
      { force: true, stores: 'all' }
    );
  });

  it('a declined forced delete changes nothing and fails', async () => {
    confirmProceed.mockResolvedValue(false);
    expect(await run({ mappingId: 'sync/legacy', force: true })).toBe(1);
    expect(configManagerDeleteMappings).not.toHaveBeenCalled();
  });

  it.each([
    [['-a', '--force', '-y']],
    [['-i', 'sync/x', '--force', '-c', 'zion']],
    [['-i', 'sync/x', '--force', '-t', 'user']],
  ])(
    '--force cannot be used with -a, -c or -t: %j is rejected while the command line is parsed',
    async (argv) => {
      const program = (
        await import('../../src/cli/mapping/mapping-delete.ts')
      ).default();
      program.exitOverride();
      program.configureOutput({ writeErr: () => {}, writeOut: () => {} });

      await expect(
        program.parseAsync([...argv, 'matrix'], { from: 'user' })
      ).rejects.toMatchObject({ code: 'commander.conflictingOption' });
      expect(getTokens).not.toHaveBeenCalled();
    }
  );

  it('--force is declared on -a, -c and -t as well as the other way round, so the help of each says it', async () => {
    const program = (
      await import('../../src/cli/mapping/mapping-delete.ts')
    ).default();
    const option = (long) =>
      program.options.find((candidate) => candidate.long === long);

    for (const long of ['--all', '--connector-id', '--managed-object-type']) {
      expect(option(long).conflictsWith).toContain('force');
      expect(option(long).description).toContain('-i or --force');
    }
    expect(option('--force').conflictsWith).toEqual(
      expect.arrayContaining(['all', 'connectorId', 'managedObjectType'])
    );
  });

  it('an id of blanks is refused before the login and never means all', async () => {
    expect(await run({ mappingId: '  ' })).toBe(1);
    expect(getTokens).not.toHaveBeenCalled();
    expect(configManagerDeleteMappings).not.toHaveBeenCalled();
    expect(deleteMappings).not.toHaveBeenCalled();
  });

  it('declares no picker in its command file: the framework resolves it', () => {
    const file = fileURLToPath(
      new URL('../../src/cli/mapping/mapping-delete.ts', import.meta.url)
    );
    expect(fs.readFileSync(file, 'utf8')).not.toMatch(
      /deferEntityPicks|resolveEntityPicks/
    );
  });
});
