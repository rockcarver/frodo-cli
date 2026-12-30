import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import { frodo, FrodoError, state } from '@rockcarver/frodo-lib';

// The security commands that scan the realms (`scan`, `baseline create`, `baseline update`, `baseline diff` and
// `describe -i`) show their work on stderr, one unit of the run at a time, and only at a terminal: a bar over the
// realms (a spinner for the one realm there is) that names the realm being scanned, stopped whatever ends the run.
// Under --verbose there is no bar and the plain lines say which realm is next, `(n of N)`; under --debug there is no
// bar either, and nothing is new. Without a terminal and without --verbose nothing is new. What stdout, the baseline file and the exit code hold never depends on any of it.
//
// The progress functions of the console are stubs, every other function of it is the real one. The library scans
// through its real code on an injected source reader, the way `SecurityOps.test.js` does; the terminal itself is
// in `SecurityProgressTerminal.test.js`.

const realConsole = await import('../../src/utils/terminal/Console.ts');
const createProgressIndicator = jest.fn();
const updateProgressIndicator = jest.fn();
const stopProgressIndicator = jest.fn();
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...realConsole,
  createProgressIndicator,
  updateProgressIndicator,
  stopProgressIndicator,
}));

const {
  createSecurityBaseline,
  describeSecurityFinding,
  diffSecurityBaseline,
  scanSecurity,
  updateSecurityBaseline,
} = await import('../../src/ops/SecurityOps.ts');

const RUNTIME_LIB = '5.0.0-72';
const originalTty = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY');
const stderrIsTerminal = (isTerminal) =>
  Object.defineProperty(process.stderr, 'isTTY', {
    value: isTerminal,
    configurable: true,
    writable: true,
  });

const realScan = frodo.security.scan;
const alpha = { name: 'alpha', parentPath: '/' };
const bravo = { name: 'bravo', parentPath: '/' };
const charlie = { name: 'charlie', parentPath: '/' };

let work;
let logSpy;
let errorSpy;
let scanSpy;
let previous;

const source = (name) => {
  if (name === 'session-service') return {};
  if (name === 'oauth2-provider') return {};
  if (name === 'oauth2-clients') return [];
  if (name === 'password-policy') return { validator: [] };
  return { accountlockout: { loginFailureLockoutMode: false } };
};

/** The options of a run over the realms that `realms` lists, no realm named. */
const everyRealm = (realms = [alpha, bravo], extra = {}) => ({
  realm: undefined,
  versions: { lib: RUNTIME_LIB },
  baseline: join(work, 'baseline.json'),
  config: join(work, 'missing-config.json'),
  checks: ['authn.lockout-disabled'],
  readSource: source,
  readRealms: async () => realms,
  ...extra,
});

const stdout = () => logSpy.mock.calls.map((call) => call[0]).join('\n');
const stderr = () => errorSpy.mock.calls.map((call) => call[0]).join('\n');
const updates = () => updateProgressIndicator.mock.calls;
const reset = () => {
  logSpy.mockClear();
  errorSpy.mockClear();
  createProgressIndicator.mockClear();
  updateProgressIndicator.mockClear();
  stopProgressIndicator.mockClear();
};

/** What a test needs to know that no indicator is left on the screen: every one that was made was stopped. */
const everyIndicatorIsStopped = () =>
  expect(stopProgressIndicator).toHaveBeenCalledTimes(
    createProgressIndicator.mock.calls.length
  );

/**
 * Wraps the scan of the library: `during(turn, state)` is called as the scan of each realm starts, with what the
 * indicator was told by then, and `fail` lists the turns (1 is the first realm) on which the scan throws.
 */
const watchScans = ({ fail = [] } = {}) => {
  const seen = [];
  let turn = 0;
  scanSpy = jest
    .spyOn(frodo.security, 'scan')
    .mockImplementation(async (scanOptions) => {
      turn++;
      seen.push({
        realm: scanOptions.realm,
        updates: updateProgressIndicator.mock.calls.length,
        last: updateProgressIndicator.mock.calls.at(-1),
        stopped: stopProgressIndicator.mock.calls.length,
      });
      if (fail.includes(turn)) throw new FrodoError('synthetic realm failure');
      return realScan(scanOptions);
    });
  return seen;
};

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'frodo-security-progress-'));
  previous = {
    version: state.getFrodoVersion(),
    directory: state.getDirectory(),
    host: state.getHost(),
    deployment: state.getDeploymentType(),
    verbose: state.getVerbose(),
    debug: state.getDebug(),
  };
  state.setDirectory('');
  state.setConnectionProfilesPath(join(work, 'Connections.json'));
  state.setFrodoVersion('v5.0.0-70 [test-node]');
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  state.setHost('https://example.invalid/am');
  state.setVerbose(false);
  state.setDebug(false);
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  createProgressIndicator.mockReset().mockReturnValue('bar');
  updateProgressIndicator.mockReset();
  stopProgressIndicator.mockReset();
  stderrIsTerminal(true);
});

afterEach(() => {
  scanSpy?.mockRestore();
  scanSpy = undefined;
  state.setFrodoVersion(previous.version);
  state.setDirectory(previous.directory);
  state.setHost(previous.host);
  state.setDeploymentType(previous.deployment);
  state.setVerbose(previous.verbose);
  state.setDebug(previous.debug);
  state.setConnectionProfilesPath(undefined);
  logSpy.mockRestore();
  errorSpy.mockRestore();
  if (originalTty) Object.defineProperty(process.stderr, 'isTTY', originalTty);
  else delete process.stderr.isTTY;
  rmSync(work, { recursive: true, force: true });
});

describe('at a terminal', () => {
  test('one bar over the realms, one update for each naming the realm and the realms done, and one stop', async () => {
    await expect(scanSecurity(everyRealm())).resolves.toBe(1);

    expect(createProgressIndicator.mock.calls).toEqual([
      ['determinate', 2, 'Scanning /alpha'],
    ]);
    expect(updates()).toEqual([
      ['bar', 'Scanning /alpha', 0],
      ['bar', 'Scanning /bravo', 1],
    ]);
    expect(stopProgressIndicator.mock.calls).toEqual([['bar']]);
  });

  test('a realm counts as done only after it was scanned, never before', async () => {
    const seen = watchScans();

    await scanSecurity(everyRealm([alpha, bravo, charlie]));

    // as each realm starts, the indicator has been told this realm and the number of realms done before it
    expect(seen.map((scan) => [scan.realm, scan.last])).toEqual([
      ['/alpha', ['bar', 'Scanning /alpha', 0]],
      ['/bravo', ['bar', 'Scanning /bravo', 1]],
      ['/charlie', ['bar', 'Scanning /charlie', 2]],
    ]);
    expect(seen.map((scan) => scan.updates)).toEqual([1, 2, 3]);
    // and it is still there while they are scanned
    expect(seen.map((scan) => scan.stopped)).toEqual([0, 0, 0]);
  });

  test('the one realm there is, named or not, gets a spinner that names it', async () => {
    await scanSecurity(everyRealm([alpha], { realm: 'alpha' }));
    await scanSecurity(everyRealm([bravo]));

    expect(createProgressIndicator.mock.calls).toEqual([
      ['indeterminate', undefined, 'Scanning alpha'],
      ['indeterminate', undefined, 'Scanning /bravo'],
    ]);
    expect(updates()).toEqual([
      ['bar', 'Scanning alpha', 0],
      ['bar', 'Scanning /bravo', 0],
    ]);
    expect(stopProgressIndicator).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['baseline create', (run) => createSecurityBaseline(run), true],
    ['baseline update', (run) => updateSecurityBaseline(run)],
    ['baseline diff', (run) => diffSecurityBaseline(run)],
    ['scan --json', (run) => scanSecurity({ ...run, json: true })],
  ])('%s has the same bar', async (_name, command, fresh = false) => {
    await createSecurityBaseline(everyRealm());
    if (fresh) rmSync(everyRealm().baseline);
    reset();

    await command(everyRealm());

    expect(createProgressIndicator.mock.calls).toEqual([
      ['determinate', 2, 'Scanning /alpha'],
    ]);
    expect(updates().map((call) => call.slice(1))).toEqual([
      ['Scanning /alpha', 0],
      ['Scanning /bravo', 1],
    ]);
    expect(stopProgressIndicator).toHaveBeenCalledTimes(1);
  });

  test('describe has it too, and stops with the realm that has the finding: the realms after it are not shown', async () => {
    await scanSecurity({ ...everyRealm(), json: true });
    const alphaFinding = JSON.parse(stdout())[0].findings[0].id;
    reset();

    await expect(
      describeSecurityFinding({ ...everyRealm(), findingId: alphaFinding })
    ).resolves.toBe(true);

    // the bar was made for every realm and left after the first
    expect(createProgressIndicator.mock.calls).toEqual([
      ['determinate', 2, 'Scanning /alpha'],
    ]);
    expect(updates()).toEqual([['bar', 'Scanning /alpha', 0]]);
    expect(stopProgressIndicator.mock.calls).toEqual([['bar']]);
  });

  describe('is stopped, whatever ends the run', () => {
    test('a realm that fails: the others are scanned and shown, and the bar is stopped before the summary of the run', async () => {
      const seen = watchScans({ fail: [1] });

      await expect(scanSecurity(everyRealm())).resolves.toBe(1);

      expect(seen).toHaveLength(2);
      expect(updates().map((call) => call[1])).toEqual([
        'Scanning /alpha',
        'Scanning /bravo',
      ]);
      expect(stopProgressIndicator).toHaveBeenCalledTimes(1);
      const summary = errorSpy.mock.calls.findIndex((call) =>
        String(call[0]).includes('- /alpha: synthetic realm failure')
      );
      expect(summary).toBeGreaterThan(-1);
      expect(stopProgressIndicator.mock.invocationCallOrder[0]).toBeLessThan(
        errorSpy.mock.invocationCallOrder[summary]
      );
    });

    test('every realm fails: one stop, and the run still ends in its summary', async () => {
      watchScans({ fail: [1, 2] });

      await expect(scanSecurity(everyRealm())).resolves.toBe(1);

      expect(stopProgressIndicator).toHaveBeenCalledTimes(1);
      expect(stderr()).toContain('2 of 2 realms failed');
    });

    test('the library throws something that is not an error of the realm, and the output itself fails', async () => {
      scanSpy = jest
        .spyOn(frodo.security, 'scan')
        .mockImplementation(async () => {
          // stderr is closed from here on: the error of the first realm cannot be printed, and the throw leaves the loop
          errorSpy.mockImplementation(() => {
            throw new Error('write EPIPE');
          });
          throw new FrodoError('synthetic realm failure');
        });

      await expect(scanSecurity(everyRealm())).rejects.toThrow('write EPIPE');

      expect(createProgressIndicator).toHaveBeenCalledTimes(1);
      expect(stopProgressIndicator).toHaveBeenCalledTimes(1);
    });

    test('describe stops at the first realm that has the finding, which ends the run early', async () => {
      await scanSecurity({ ...everyRealm(), json: true });
      const [first] = JSON.parse(stdout()).map(
        (report) => report.findings[0].id
      );
      reset();
      const find = jest.spyOn(frodo.security, 'find');

      await describeSecurityFinding({ ...everyRealm(), findingId: first });

      expect(find.mock.calls.map(([, options]) => options.realm)).toEqual([
        '/alpha',
      ]);
      find.mockRestore();
      expect(stopProgressIndicator).toHaveBeenCalledTimes(1);
    });

    test('describe finds nothing in any realm: every realm is shown, and one stop', async () => {
      await expect(
        describeSecurityFinding({
          ...everyRealm(),
          findingId: 'SEC-ATH-00000000',
        })
      ).resolves.toBe(false);

      expect(updates().map((call) => call[1])).toEqual([
        'Scanning /alpha',
        'Scanning /bravo',
      ]);
      expect(stopProgressIndicator).toHaveBeenCalledTimes(1);
    });
  });

  describe('what the tenant lists is shown as text', () => {
    test('a realm name that holds control characters or a very long name cannot change the screen or fill it', async () => {
      const hostile = { name: 'a\u001b[2Jb\u202e', parentPath: '/' };
      const long = { name: 'x'.repeat(500), parentPath: '/' };

      await scanSecurity(everyRealm([hostile, long]));

      const shown = [
        createProgressIndicator.mock.calls[0][2],
        ...updates().map((call) => call[1]),
      ];
      for (const text of shown) {
        expect(text).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u202e]/u);
        expect(text.length).toBeLessThan(160);
      }
      expect(shown[0]).toBe('Scanning /a\\u001b[2Jb\\u202e');
      expect(shown.at(-1)).toMatch(/^Scanning \/x+\.\.\.$/);
    });

    test('the first frame of the bar is cut for a very long first realm name, as the later ones are', async () => {
      const long = { name: 'x'.repeat(500), parentPath: '/' };

      await scanSecurity(everyRealm([long, bravo]));

      expect(createProgressIndicator.mock.calls[0][2]).toBe(
        `Scanning /${'x'.repeat(127)}...`
      );
      expect(updates()[0][1]).toBe(`Scanning /${'x'.repeat(127)}...`);
    });

    test.each([
      ['a sparse list', () => [alpha, , charlie]],
      [
        'an entry with a getter that throws',
        () => [
          alpha,
          {
            get name() {
              throw new Error('hostile getter');
            },
          },
        ],
      ],
      [
        'an entry that is a revoked proxy',
        () => {
          const { proxy, revoke } = Proxy.revocable({}, {});
          revoke();
          return [alpha, proxy];
        },
      ],
      [
        'an entry that inherits its name',
        () => [alpha, Object.create({ name: 'inherited', parentPath: '/' })],
      ],
    ])('%s leaves no bar behind', async (_name, realms) => {
      try {
        await scanSecurity(everyRealm(realms()));
      } catch {
        // what a hostile list does to the run is not the subject: that no indicator is left drawing is
      }

      everyIndicatorIsStopped();
    });
  });
});

describe('not at a terminal', () => {
  beforeEach(() => stderrIsTerminal(false));

  test('no command makes an indicator, and nothing new is printed: the same stderr as before', async () => {
    await scanSecurity(everyRealm());
    await scanSecurity({ ...everyRealm(), json: true });
    await createSecurityBaseline(everyRealm());
    await updateSecurityBaseline(everyRealm());
    await diffSecurityBaseline(everyRealm());
    await describeSecurityFinding({
      ...everyRealm(),
      findingId: 'SEC-ATH-00000000',
    });

    expect(createProgressIndicator).not.toHaveBeenCalled();
    expect(updateProgressIndicator).not.toHaveBeenCalled();
    expect(stopProgressIndicator).not.toHaveBeenCalled();
    expect(stderr()).not.toMatch(/Scanning|Scanned|\d of \d/);
  });
});

describe('with --verbose', () => {
  beforeEach(() => state.setVerbose(true));

  test('at a terminal there is no bar, and a plain line says which realm starts and ends, (n of N)', async () => {
    await scanSecurity(everyRealm());

    expect(createProgressIndicator).not.toHaveBeenCalled();
    expect(updateProgressIndicator).not.toHaveBeenCalled();
    expect(stopProgressIndicator).not.toHaveBeenCalled();
    const lines = errorSpy.mock.calls
      .map((call) => String(call[0]))
      .filter(
        (line) => /Scann|Could not scan/.test(line) && /of \d/.test(line)
      );
    expect(lines).toEqual([
      'Scanning security configuration in realm "/alpha" (1 of 2)...',
      'Scanned realm "/alpha" (1 of 2).',
      'Scanning security configuration in realm "/bravo" (2 of 2)...',
      'Scanned realm "/bravo" (2 of 2).',
    ]);
  });

  test('not at a terminal the lines are the same', async () => {
    stderrIsTerminal(false);

    await scanSecurity(everyRealm());

    expect(createProgressIndicator).not.toHaveBeenCalled();
    expect(stderr()).toContain('Scanned realm "/bravo" (2 of 2).');
  });

  test('a realm that could not be scanned ends with its own line', async () => {
    watchScans({ fail: [2] });

    await scanSecurity(everyRealm());

    expect(stderr()).toContain('Scanned realm "/alpha" (1 of 2).');
    expect(stderr()).toContain('Could not scan realm "/bravo" (2 of 2).');
  });

  test('the realm name of a line is shown as text', async () => {
    await scanSecurity(everyRealm([{ name: 'a\u001b[2Jb', parentPath: '/' }]));

    expect(stderr()).toContain(
      'Scanning security configuration in realm "/a\\u001b[2Jb" (1 of 1)...'
    );
  });

  test('a very long realm name is cut in the lines, as it is in the bar, so that one name cannot fill the screen', async () => {
    await scanSecurity(
      everyRealm([{ name: 'x'.repeat(500), parentPath: '/' }])
    );

    // 128 characters of the name, written out, then three dots
    const cut = `/${'x'.repeat(127)}...`;
    expect(cut).toHaveLength(131);
    expect(stderr()).toContain(
      `Scanning security configuration in realm "${cut}" (1 of 1)...`
    );
    expect(stderr()).toContain(`Scanned realm "${cut}" (1 of 1).`);
    expect(stderr()).not.toContain('x'.repeat(128));
  });
});

describe('the lines are for --verbose only', () => {
  test('without --verbose, at a terminal, no realm is announced in plain lines', async () => {
    await scanSecurity(everyRealm());

    expect(stderr()).not.toMatch(
      /Scanned realm|Scanning security configuration/
    );
  });
});

describe('with --debug', () => {
  beforeEach(() => state.setDebug(true));

  // the console writes a debug line without taking a bar off the screen, so the next frame of a bar erases it
  test('at a terminal there is no bar, and nothing is announced: the output is what it was without the progress', async () => {
    await expect(scanSecurity(everyRealm())).resolves.toBe(1);

    expect(createProgressIndicator).not.toHaveBeenCalled();
    expect(updateProgressIndicator).not.toHaveBeenCalled();
    expect(stopProgressIndicator).not.toHaveBeenCalled();
    expect(stderr()).not.toMatch(
      /Scanned realm|Scanning security configuration|\d of \d/
    );
  });

  test('with --verbose too the plain lines are printed and there is still no bar', async () => {
    state.setVerbose(true);

    await scanSecurity(everyRealm());

    expect(createProgressIndicator).not.toHaveBeenCalled();
    expect(stderr()).toContain(
      'Scanning security configuration in realm "/alpha" (1 of 2)...'
    );
    expect(stderr()).toContain('Scanned realm "/bravo" (2 of 2).');
  });

  test.each([
    ['baseline create', (run) => createSecurityBaseline(run)],
    ['baseline update', (run) => updateSecurityBaseline(run)],
    ['baseline diff', (run) => diffSecurityBaseline(run)],
    ['scan --json', (run) => scanSecurity({ ...run, json: true })],
    [
      'describe',
      (run) => describeSecurityFinding({ ...run, findingId: 'SEC-ATH-0' }),
    ],
  ])('%s draws no bar', async (_name, command) => {
    await command(everyRealm());

    expect(createProgressIndicator).not.toHaveBeenCalled();
  });
});

describe('the data does not depend on the terminal', () => {
  /** Every command in turn, over the same two realms, in a baseline file of its own: what each one wrote. */
  async function everyCommand(bars) {
    const baseline = join(work, 'parity-baseline.json');
    const run = (extra = {}) =>
      everyRealm([alpha, bravo], { baseline, ...extra });
    const results = [];
    const record = async (name, command) => {
      reset();
      const exit = await command();
      bars.push(createProgressIndicator.mock.calls.length);
      // (the time a report was made at is the one thing that differs between two runs)
      const untimed = (text) =>
        text.replace(/"generatedAt": "[^"]*"/g, '"generatedAt": "<time>"');
      results.push({
        name,
        exit,
        stdout: untimed(stdout()),
        baseline: existsSync(baseline)
          ? untimed(readFileSync(baseline, 'utf8'))
          : null,
      });
    };
    await record('baseline create', () => createSecurityBaseline(run()));
    await record('scan', () => scanSecurity(run()));
    await record('scan --json', () => scanSecurity(run({ json: true })));
    await record('baseline diff', () => diffSecurityBaseline(run()));
    await record('baseline update', () =>
      updateSecurityBaseline(run({ prune: true }))
    );
    const id = JSON.parse(
      (reset(), await scanSecurity(run({ json: true })), stdout())
    )[1].findings[0].id;
    await record('describe', () =>
      describeSecurityFinding(run({ findingId: id }))
    );
    rmSync(baseline, { force: true });
    return results;
  }

  test('stdout, the baseline file and the exit code of all five commands are the same with and without a terminal', async () => {
    mkdirSync(work, { recursive: true });
    stderrIsTerminal(true);
    const barsAtTerminal = [];
    const atTerminal = await everyCommand(barsAtTerminal);
    stderrIsTerminal(false);
    const barsPiped = [];
    const piped = await everyCommand(barsPiped);

    // the comparison is not empty: at the terminal every command made its bar, and every command wrote data
    expect(atTerminal.map((result) => result.name)).toEqual([
      'baseline create',
      'scan',
      'scan --json',
      'baseline diff',
      'baseline update',
      'describe',
    ]);
    expect(barsAtTerminal).toEqual([1, 1, 1, 1, 1, 1]);
    expect(barsPiped).toEqual([0, 0, 0, 0, 0, 0]);
    for (const result of atTerminal) expect(result.stdout).not.toBe('');
    expect(atTerminal[0].baseline).not.toBeNull();
    expect(atTerminal[4].baseline).not.toBeNull();
    expect(piped).toEqual(atTerminal);
  });
});
