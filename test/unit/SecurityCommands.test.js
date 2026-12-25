import { jest } from '@jest/globals';
import { Argument, Command, Option } from 'commander';
import {
  ALLOW_FAILURES_HELP,
  ALLOW_FAILURES_OPTION,
} from '../../src/utils/OperationRun.ts';

/**
 * The command files of `frodo security`: what each one asks of the operation, and the exit code it ends with.
 * The operations are replaced by stubs that answer what they would answer, so these tests see only the
 * mapping that the command files own: a verb that fails sets exit code 1, the scan and the diff and the
 * validation pass on the code of the operation (2 stays 2), a login that fails ends the command before the
 * operation, and the realm that the picker may have written after the action bound its parameters is read
 * back with realmOfRun.
 */
const getTokens = jest.fn();
const ops = {
  scanSecurity: jest.fn(),
  describeSecurityFinding: jest.fn(),
  createSecurityBaseline: jest.fn(),
  updateSecurityBaseline: jest.fn(),
  diffSecurityBaseline: jest.fn(),
  acceptSecurityBaseline: jest.fn(),
  listSecurityChecks: jest.fn(),
  describeSecurityCheck: jest.fn(),
  validateSecurityChecks: jest.fn(),
  statusSecurityChecks: jest.fn(),
  printNoJsonReport: jest.fn(),
};
const DEFAULT_REALM_KEY = '__default__realm__';

jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(name, omit) {
      super(name);
      // a command that is given the list of the default arguments to omit has none of them
      if (!Array.isArray(omit)) {
        this.argument('[host]')
          .addArgument(new Argument('[realm]').default(DEFAULT_REALM_KEY))
          .argument('[username]')
          .argument('[password]');
      }
    }
    handleDefaultArgsAndOpts() {}
    multiOp() {
      return this.addOption(
        new Option(ALLOW_FAILURES_OPTION, ALLOW_FAILURES_HELP)
      );
    }
    usesRealm() {
      this.declaredRealm = true;
      return this;
    }
    requireOneOf() {
      return this;
    }
  },
  // the scan shows the five steps from -hh on: the mock help is always the shortest
  isExpandedHelpRequested: () => false,
  isFullHelpRequested: () => false,
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/ops/SecurityOps', () => ops);

const load = async (name) =>
  (await import(`../../src/cli/security/security-${name}.ts`)).default;
const setups = {
  scan: await load('scan'),
  describe: await load('describe'),
  create: await load('baseline-create'),
  update: await load('baseline-update'),
  diff: await load('baseline-diff'),
  accept: await load('baseline-accept'),
  list: await load('check-list'),
  checkDescribe: await load('check-describe'),
  validate: await load('check-validate'),
  status: await load('check-status'),
};

const previousExitCode = process.exitCode;
beforeEach(() => {
  getTokens.mockReset();
  getTokens.mockResolvedValue(true);
  for (const op of Object.values(ops)) op.mockReset();
  process.exitCode = undefined;
});
afterAll(() => {
  process.exitCode = previousExitCode;
});

/** Runs the action of a command with the positional arguments it was given and returns the exit code. */
async function invoke(setup, positionals = [], { pick } = {}) {
  const program = setup();
  if (pick !== undefined) program.processedArgs = ['host', pick];
  await program._actionHandler.call(program, positionals);
  return process.exitCode;
}

describe('the verbs that answer true or false end with exit code 1 when the answer is false', () => {
  const verbs = [
    ['describe', 'describeSecurityFinding', ['conn']],
    ['create', 'createSecurityBaseline', ['conn']],
    ['update', 'updateSecurityBaseline', ['conn']],
    ['accept', 'acceptSecurityBaseline', []],
    ['list', 'listSecurityChecks', []],
    ['checkDescribe', 'describeSecurityCheck', ['authn.lockout-disabled']],
    ['status', 'statusSecurityChecks', []],
  ];
  for (const [name, op, positionals] of verbs) {
    test(`${name}: false is 1, true leaves the exit code alone`, async () => {
      ops[op].mockResolvedValue(false);
      await expect(invoke(setups[name], positionals)).resolves.toBe(1);
      expect(ops[op]).toHaveBeenCalledTimes(1);
      process.exitCode = undefined;
      ops[op].mockResolvedValue(true);
      await expect(invoke(setups[name], positionals)).resolves.toBeUndefined();
    });
  }
});

describe('the verbs that answer with a code pass it on', () => {
  const verbs = [
    ['scan', 'scanSecurity', ['conn']],
    ['diff', 'diffSecurityBaseline', ['conn']],
    ['validate', 'validateSecurityChecks', [['layer.json']]],
  ];
  for (const [name, op, positionals] of verbs) {
    test(`${name}: 0 leaves the exit code alone, 1 is 1`, async () => {
      ops[op].mockResolvedValue(0);
      await expect(invoke(setups[name], positionals)).resolves.toBeUndefined();
      ops[op].mockResolvedValue(1);
      await expect(invoke(setups[name], positionals)).resolves.toBe(1);
    });
  }

  for (const [name, op, positionals] of verbs.slice(0, 2)) {
    test(`${name}: 2 stays 2 and is not reported as 1`, async () => {
      ops[op].mockResolvedValue(2);
      await expect(invoke(setups[name], positionals)).resolves.toBe(2);
    });
  }
});

describe('a login that fails ends the command with exit code 1, before the operation', () => {
  for (const [name, op] of [
    ['scan', 'scanSecurity'],
    ['describe', 'describeSecurityFinding'],
    ['create', 'createSecurityBaseline'],
    ['update', 'updateSecurityBaseline'],
    ['diff', 'diffSecurityBaseline'],
  ]) {
    test(name, async () => {
      getTokens.mockResolvedValue(false);
      await expect(invoke(setups[name], ['conn'])).resolves.toBe(1);
      expect(ops[op]).not.toHaveBeenCalled();
      // the two that answer with --json say on stdout that no realm was scanned
      expect(ops.printNoJsonReport).toHaveBeenCalledTimes(
        ['scan', 'diff'].includes(name) ? 1 : 0
      );
    });
  }

  test('the verbs that need no connection do not log in', async () => {
    for (const [name, op, positionals] of [
      ['accept', 'acceptSecurityBaseline', []],
      ['list', 'listSecurityChecks', []],
      ['status', 'statusSecurityChecks', []],
    ]) {
      ops[op].mockResolvedValue(true);
      await invoke(setups[name], positionals);
    }
    expect(getTokens).not.toHaveBeenCalled();
  });
});

describe('the realm of the run', () => {
  const realmVerbs = [
    ['scan', 'scanSecurity'],
    ['describe', 'describeSecurityFinding'],
    ['create', 'createSecurityBaseline'],
    ['update', 'updateSecurityBaseline'],
    ['diff', 'diffSecurityBaseline'],
  ];

  for (const [name, op] of realmVerbs) {
    test(`${name} declares that it uses its realm, and is given the realm that was picked after the login`, async () => {
      ops[op].mockResolvedValue(name === 'scan' || name === 'diff' ? 0 : true);
      const program = setups[name]();
      expect(program.declaredRealm).toBe(true);
      // the picker writes its choice into the arguments of the command after the action bound its parameters
      program.processedArgs = ['conn', 'bravo'];
      await program._actionHandler.call(program, ['conn', DEFAULT_REALM_KEY]);
      expect(ops[op].mock.calls[0][0].realm).toBe('bravo');
    });

    test(`${name} passes the realm that was typed, and the marker for no realm as it is`, async () => {
      ops[op].mockResolvedValue(name === 'scan' || name === 'diff' ? 0 : true);
      await invoke(setups[name], ['conn', 'alpha']);
      expect(ops[op].mock.calls[0][0].realm).toBe('alpha');
      await invoke(setups[name], ['conn', DEFAULT_REALM_KEY]);
      expect(ops[op].mock.calls[1][0].realm).toBe(DEFAULT_REALM_KEY);
    });
  }

  test('the environment variable FRODO_REALM is not read again by the command: the framework folds it into the argument', async () => {
    const previous = process.env.FRODO_REALM;
    process.env.FRODO_REALM = 'bravo';
    try {
      ops.scanSecurity.mockResolvedValue(0);
      await invoke(setups.scan, ['conn', DEFAULT_REALM_KEY]);
      expect(ops.scanSecurity.mock.calls[0][0].realm).toBe(DEFAULT_REALM_KEY);
    } finally {
      if (previous === undefined) delete process.env.FRODO_REALM;
      else process.env.FRODO_REALM = previous;
    }
  });
});

describe('what the help says', () => {
  const textOf = (command, flag) =>
    command.options.find((option) => option.long === flag)?.description;

  test('the scan says what no realm means, and that --allow-failures does not forgive a run that scanned no realm', () => {
    const program = setups.scan();
    expect(program.description()).toContain(
      'Without a realm, every realm is scanned; with a realm, only that one.'
    );
    expect(program.description()).toContain(
      'A scan in which no realm could be scanned exits with code 2, also with --allow-failures'
    );
    // the group list shows the one line
    expect(program.summary()).not.toContain('--allow-failures');
    // the option keeps the one help text of the shared option (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)
    expect(textOf(program, '--allow-failures')).toBe(ALLOW_FAILURES_HELP);
  });

  test('the scan passes --allow-failures on to the operation', async () => {
    ops.scanSecurity.mockResolvedValue(0);
    const program = setups.scan();
    program.setOptionValue('allowFailures', true);
    await program._actionHandler.call(program, ['conn']);
    expect(ops.scanSecurity.mock.calls[0][0].allowFailures).toBe(true);
  });

  test('every verb that reads a baseline names the default file and says that another host refuses it', () => {
    for (const name of ['scan', 'describe', 'diff', 'update']) {
      expect(textOf(setups[name](), '--baseline')).toContain(
        '.frodo/security-scan/<connection alias or host>.baseline.json'
      );
    }
    expect(textOf(setups.scan(), '--baseline')).toContain(
      'refused when it was made for another host or deployment type'
    );
  });

  test('accept names its selector --finding-id and keeps --id as a spelling of it', () => {
    const program = setups.accept();
    const option = program.options.find((o) => o.long === '--finding-id');
    expect(option.short).toBe('-i');
    expect(option.is('--id')).toBe(true);
    expect(program.options.some((o) => o.long === '--id')).toBe(false);
  });
});
