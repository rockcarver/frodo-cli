import { jest } from '@jest/globals';

/**
 * Every status of a direct configuration session through `frodo dcc session`
 * state, init, apply and abort, with and without a wait: what counts as taken,
 * what a wait reads through, what ends it, what the time limit does and what a
 * failure says. The library, the check of whether DCC applies, the sleep, the
 * clock and the console are mocked.
 */

const HOST = 'https://openam-matrix.id.forgerock.io/am';

const calls = [];
let answers;
let now;
const reply = (name) =>
  jest.fn(async () => {
    calls.push(name);
    // the last answer repeats: a session that stays where it is
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    if (answer instanceof Error) throw answer;
    return answer;
  });
const env = {
  initDirectConfigurationSession: reply('init'),
  applyDirectConfigurationSession: reply('apply'),
  abortDirectConfigurationSession: reply('abort'),
  readDirectConfigurationSessionState: reply('state'),
};
const printMessage = jest.fn();
const printError = jest.fn();
const sleep = jest.fn(async (ms) => {
  now += ms;
});

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    cloud: { env },
    utils: {
      getPrintableResponseData: (error) => error.response.data,
    },
  },
  state: { getHost: () => HOST },
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  printError,
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({
  sleep,
}));
jest.unstable_mockModule('../../src/ops/cloud/DccAvailabilityOps', () => ({
  FEATURE_READ_SCOPE: 'fr:idc:feature:read',
  isMissingScope: () => false,
  readDccAvailability: jest.fn(async () => ({ verdict: 'applies' })),
}));

const ops =
  await import('../../src/ops/cloud/EnvDirectConfigurationControlOps');
const { phaseOf, detailsOf } =
  await import('../../src/ops/cloud/DccSessionStates');

const at = (status, more = {}) => ({ percentComplete: 33, status, ...more });

const INITIALISING = ['SESSION_INITIALISE_REQUESTED', 'SESSION_INITIALISING'];
const APPLYING = [
  'MUTABLE_COMMIT_REQUESTED',
  'MUTABLE_COMMIT_FINISHED',
  'MUTABLE_RESTART_REQUESTED',
  'MUTABLE_RESTART_PROGRESSING',
  'MUTABLE_RESTART_FINISHED',
  'USERSTORE_COMMIT_REQUESTED',
  'USERSTORE_COMMIT_FINISHED',
  'SESSION_APPLY_REQUESTED',
  'SESSION_APPLYING',
];
const ABORTING = [
  'SESSION_ABORT_REQUESTED',
  'SESSION_ABORT_PROGRESSING',
  'SESSION_ABORTING',
];
const PHASES = {
  NO_SESSION: 'none',
  ...Object.fromEntries(INITIALISING.map((s) => [s, 'initialising'])),
  SESSION_INITIALISED: 'initialised',
  ...Object.fromEntries(APPLYING.map((s) => [s, 'applying'])),
  SESSION_APPLIED: 'applied',
  ...Object.fromEntries(ABORTING.map((s) => [s, 'aborting'])),
  MISSING_ESV: 'missing-esv',
  ERROR: 'failed',
  SOMETHING_NEW: 'unknown',
};
const STATUSES = Object.keys(PHASES);

/** The statuses that each call takes as done or under way. */
const TAKEN = {
  init: [...INITIALISING, 'SESSION_INITIALISED'],
  apply: [...APPLYING, 'SESSION_APPLIED'],
  abort: [...ABORTING, 'NO_SESSION'],
};

const commands = {
  init: ops.initDirectConfigurationSession,
  apply: ops.applyDirectConfigurationSession,
  abort: ops.abortDirectConfigurationSession,
};

const messages = (type) =>
  printMessage.mock.calls
    .filter((args) => args[1] === type)
    .map(([message]) => message);
const said = () => messages(undefined);
const errors = () => messages('error');
const info = () => messages('info');
const documents = () => messages('data').map((text) => JSON.parse(text));
const reads = () => calls.filter((call) => call === 'state').length;

const LOG_ADVICE = `'frodo log fetch -c am-mutable,idm-mutable -l ERROR ${HOST}'`;
const ESV_ADVICE = "Create the missing ESVs ('frodo esv variable create'";

beforeEach(() => {
  jest.clearAllMocks();
  calls.length = 0;
  answers = [at('NO_SESSION')];
  now = 1_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => jest.restoreAllMocks());

describe('phaseOf', () => {
  test.each(Object.entries(PHASES))('%s is %s', (status, phase) => {
    expect(phaseOf(at(status))).toBe(phase);
  });

  test.each([
    ['SESSION_APPLY_FAILED', 'failed'],
    ['MUTABLE_COMMIT_FAILED', 'failed'],
    ['MUTABLE_COMMIT_PROGRESSING', 'applying'],
    ['MUTABLE_RESTART_QUEUED', 'applying'],
    ['USERSTORE_COMMIT_PROGRESSING', 'applying'],
    ['constructor', 'unknown'],
  ])('%s is %s', (status, phase) => {
    expect(phaseOf(at(status))).toBe(phase);
  });

  test.each([
    [{ editable: true }, 'initialised'],
    [{ editable: false }, 'none'],
    [{}, 'unknown'],
    ['<html>Service unavailable</html>', 'unknown'],
  ])('an answer %j without a status is %s', (answer, phase) => {
    expect(phaseOf(answer)).toBe(phase);
  });
});

describe('state says what every status means, and succeeds', () => {
  const WORDS = {
    none: 'No active direct configuration session is present',
    initialising: 'is being initialized',
    initialised: 'is active and editable',
    applying: 'is being applied',
    applied: 'No active direct configuration session is present',
    aborting: 'is being aborted',
    'missing-esv': 'ESVs that the configuration names are missing',
    failed: 'reports an error',
    unknown: 'is in a state that Frodo does not know',
  };

  test.each(STATUSES)('%s', async (status) => {
    answers = [at(status)];

    expect(await ops.readDirectConfigurationSessionState()).toBe(true);

    expect(said()).toEqual([expect.stringContaining(WORDS[PHASES[status]])]);
    expect(said()[0]).toContain(`(Status: ${status})`);
    expect(reads()).toBe(1);
  });

  test('MISSING_ESV names the ESVs that the tenant names, and what to do', async () => {
    answers = [at('MISSING_ESV', { missingESVs: ['esv-one', 'esv-two'] })];

    await ops.readDirectConfigurationSessionState();

    expect(info()).toEqual([
      expect.stringContaining(ESV_ADVICE),
      'Details from the tenant:\n  missingESVs:\n    esv-one\n    esv-two',
    ]);
  });

  test('ERROR says where the logs are and how to go on', async () => {
    answers = [at('ERROR', { message: 'the restart failed' })];

    await ops.readDirectConfigurationSessionState();

    expect(info()[0]).toContain(LOG_ADVICE);
    expect(info()[0]).toContain("'frodo dcc session abort'");
    expect(info()[1]).toBe(
      'Details from the tenant:\n  message: the restart failed'
    );
  });

  test('a session that is fine prints no advice and no details', async () => {
    answers = [at('SESSION_INITIALISED', { sessionId: 'abc' })];

    await ops.readDirectConfigurationSessionState();

    expect(info()).toEqual([]);
  });

  test('--json prints the whole answer as JSON and nothing else', async () => {
    answers = [at('MISSING_ESV', { missingESVs: ['esv-one'] })];

    expect(await ops.readDirectConfigurationSessionState(true)).toBe(true);

    expect(documents()).toEqual([answers[0]]);
    expect(printMessage).toHaveBeenCalledTimes(1);
  });
});

describe.each(['init', 'apply', 'abort'])(
  '%s takes or refuses every status that its call answers',
  (name) => {
    test.each(STATUSES)('%s', async (status) => {
      answers = [at(status)];
      const taken = TAKEN[name].includes(status);

      expect(await commands[name](false, false)).toBe(taken);

      expect(calls).toEqual([name]);
      expect(sleep).not.toHaveBeenCalled();
    });

    test.each(['ERROR', 'MISSING_ESV'])(
      '%s says what to do next, and the details',
      async (status) => {
        answers = [at(status, { detail: 'the reason' })];

        expect(await commands[name](false, false)).toBe(false);

        expect(info()).toEqual([
          expect.stringContaining(status === 'ERROR' ? LOG_ADVICE : ESV_ADVICE),
          'Details from the tenant:\n  detail: the reason',
        ]);
      }
    );
  }
);

describe('--wait reads through every status on the way', () => {
  test.each([
    ['init', INITIALISING, 'SESSION_INITIALISED', 'session initialized'],
    ['apply', APPLYING, 'SESSION_APPLIED', 'Configuration applied'],
    ['abort', ABORTING, 'NO_SESSION', 'Configuration aborted'],
  ])('%s', async (name, busy, done, sentence) => {
    answers = [at(busy[0]), ...busy.map((s) => at(s)), at(done)];

    expect(await commands[name](false, true)).toBe(true);

    expect(reads()).toBe(busy.length + 1);
    // init also says what its own call was answered
    const answered = name === 'init' ? [busy[0]] : [];
    expect(said().slice(0, -1)).toEqual(
      [...answered, ...busy, done].map((status) => `Status: ${status}`)
    );
    expect(said().at(-1)).toContain(sentence);
    expect(sleep.mock.calls).toEqual(Array(busy.length + 1).fill([10000]));
  });

  test.each([
    ['init', 'SESSION_INITIALISING', 'SESSION_INITIALISED'],
    ['apply', 'SESSION_APPLYING', 'SESSION_APPLIED'],
    ['abort', 'SESSION_ABORTING', 'NO_SESSION'],
  ])(
    '%s reads through a status that Frodo does not know',
    async (name, busy, done) => {
      answers = [at(busy), at('SOMETHING_NEW'), at(done)];

      expect(await commands[name](false, true)).toBe(true);

      expect(reads()).toBe(2);
    }
  );

  test.each([
    ['init', 'SESSION_INITIALISED'],
    ['apply', 'SESSION_APPLIED'],
    ['abort', 'NO_SESSION'],
  ])(
    '%s reads nothing when the call already answers %s',
    async (name, done) => {
      answers = [at(done)];

      expect(await commands[name](false, true)).toBe(true);

      expect(reads()).toBe(0);
    }
  );

  test('init says the status of its call before it sleeps', async () => {
    answers = [at('SESSION_INITIALISE_REQUESTED'), at('SESSION_INITIALISED')];
    let before;
    sleep.mockImplementationOnce(async (ms) => {
      before = said();
      now += ms;
    });

    await ops.initDirectConfigurationSession(false, true);

    expect(before).toEqual(['Status: SESSION_INITIALISE_REQUESTED']);
  });

  test.each(STATUSES.filter((status) => !INITIALISING.includes(status)))(
    'init and abort that are answered %s wait only for what they wait through',
    async (status) => {
      answers = [at(status)];

      await ops.initDirectConfigurationSession(false, true);

      // a refused answer is no status line: the job of the CI page takes such a
      // line to mean that the session is its own
      expect(said().filter((line) => line.startsWith('Status:'))).toEqual(
        status === 'SESSION_INITIALISED' ? [`Status: ${status}`] : []
      );
      expect(reads()).toBe(0);
      if (!ABORTING.includes(status)) {
        await ops.abortDirectConfigurationSession(false, true);
        expect(reads()).toBe(0);
      }
    }
  );

  test.each([
    ['init', 'SESSION_INITIALISING', 'SESSION_INITIALISED'],
    ['apply', 'SESSION_APPLYING', 'SESSION_APPLIED'],
    ['abort', 'SESSION_ABORTING', 'NO_SESSION'],
  ])(
    '%s --json prints the final state as the one document',
    async (name, busy, done) => {
      answers = [at(busy), at(done)];

      expect(await commands[name](true, true)).toBe(true);

      expect(documents()).toEqual([at(done)]);
    }
  );
});

describe('--wait fails where the session does not get there', () => {
  const START = {
    init: 'SESSION_INITIALISING',
    apply: 'SESSION_APPLYING',
    abort: 'SESSION_ABORTING',
  };

  test.each([
    ['init', 'NO_SESSION', 'was not initialized'],
    ['init', 'SESSION_ABORT_REQUESTED', 'was not initialized'],
    ['init', 'SESSION_APPLIED', 'was not initialized'],
    ['init', 'ERROR', 'was not initialized'],
    ['apply', 'SESSION_INITIALISED', 'was not applied'],
    ['apply', 'SESSION_INITIALISING', 'was not applied'],
    ['apply', 'SESSION_ABORTING', 'was not applied'],
    ['apply', 'NO_SESSION', 'was aborted'],
    ['apply', 'MISSING_ESV', 'ESVs that it names are missing'],
    ['apply', 'ERROR', 'encountered an error'],
    ['abort', 'SESSION_INITIALISED', 'was not aborted'],
    ['abort', 'SESSION_APPLYING', 'was not aborted'],
    ['abort', 'SESSION_APPLIED', 'was not aborted'],
    ['abort', 'ERROR', 'was not aborted'],
  ])('%s ends at the first %s', async (name, status, words) => {
    answers = [at(START[name]), at(status)];

    expect(await commands[name](false, true)).toBe(false);

    expect(reads()).toBe(1);
    expect(errors()).toEqual([expect.stringContaining(words)]);
  });

  test('apply --wait names the missing ESVs and what to do', async () => {
    answers = [
      at('SESSION_APPLYING'),
      at('MISSING_ESV', { message: 'Missing: esv-one, esv-two' }),
    ];

    expect(await ops.applyDirectConfigurationSession(false, true)).toBe(false);

    expect(info()).toEqual([
      expect.stringContaining("run 'frodo dcc session apply' again"),
      'Details from the tenant:\n  message: Missing: esv-one, esv-two',
    ]);
  });

  test('--json prints the state that it ended at, and says why on stderr', async () => {
    const failed = at('MISSING_ESV', { missingESVs: ['esv-one'] });
    answers = [at('SESSION_APPLYING'), failed];

    expect(await ops.applyDirectConfigurationSession(true, true)).toBe(false);

    expect(documents()).toEqual([failed]);
    expect(errors()).toHaveLength(1);
    expect(info()[1]).toContain('esv-one');
  });
});

describe('the time limit ends every wait', () => {
  test.each([
    ['init', 'SESSION_INITIALISING', 'to be initialized'],
    ['apply', 'SESSION_APPLYING', 'the configuration to be applied'],
    ['abort', 'SESSION_ABORTING', 'session to end'],
    ['apply', 'SOMETHING_NEW', 'the configuration to be applied'],
  ])(
    '%s of a session that stays %s, after 2700 seconds',
    async (name, status, words) => {
      const start = status === 'SOMETHING_NEW' ? 'SESSION_APPLYING' : status;
      answers = [at(start), at(status)];
      const began = now;

      expect(await commands[name](false, true)).toBe(false);

      expect(now - began).toBe(2700 * 1000);
      expect(reads()).toBe(270);
      expect(errors()).toEqual([
        expect.stringContaining(`Timed out after 2700 seconds waiting for`),
      ]);
      expect(errors()[0]).toContain(words);
      expect(errors()[0]).toContain(`(Status: ${status})`);
      expect(errors()[0]).toContain("'frodo dcc session state'");
    }
  );

  test('--timeout shorter than the poll interval: one read, when it is over', async () => {
    answers = [at('SESSION_APPLYING')];

    expect(await ops.applyDirectConfigurationSession(false, true, 3)).toBe(
      false
    );

    expect(sleep.mock.calls).toEqual([[3000]]);
    expect(reads()).toBe(1);
    expect(errors()[0]).toContain('Timed out after 3 seconds');
  });

  test('--timeout ends between two reads at the limit', async () => {
    answers = [at('SESSION_ABORTING')];

    await ops.abortDirectConfigurationSession(false, true, 25);

    expect(sleep.mock.calls).toEqual([[10000], [10000], [5000]]);
  });

  test('a session that gets there at the limit is a success', async () => {
    answers = [at('SESSION_INITIALISING'), at('SESSION_INITIALISED')];

    expect(await ops.initDirectConfigurationSession(false, true, 5)).toBe(true);

    expect(errors()).toEqual([]);
  });

  test('--json prints the last state read', async () => {
    answers = [at('SESSION_APPLYING')];

    await ops.applyDirectConfigurationSession(true, true, 15);

    expect(documents()).toEqual([at('SESSION_APPLYING')]);
  });
});

describe('a call that fails', () => {
  test.each(['init', 'apply', 'abort'])(
    '%s --wait says that the tenant goes on when a read fails',
    async (name) => {
      const start = {
        init: 'SESSION_INITIALISING',
        apply: 'SESSION_APPLYING',
        abort: 'SESSION_ABORTING',
      }[name];
      const failure = new Error('socket hang up');
      answers = [at(start), failure];

      expect(await commands[name](false, true)).toBe(false);

      expect(info()).toEqual([
        expect.stringContaining('the state could not be read'),
      ]);
      expect(printError).toHaveBeenCalledWith(failure);
    }
  );

  test('prints what the body of the refusal holds besides the message', async () => {
    const http = new Error('Request failed with status code 400');
    http.response = {
      data: {
        code: 400,
        reason: 'Bad Request',
        message: 'missing ESVs',
        missingEsvs: ['esv-one'],
      },
    };
    const wrapped = new Error('Error applying direct configuration session');
    wrapped.originalErrors = [http];
    answers = [wrapped];

    expect(await ops.applyDirectConfigurationSession()).toBe(false);

    expect(info()).toEqual([
      'Details from the tenant:\n  missingEsvs:\n    esv-one',
    ]);
  });
});

describe('detailsOf', () => {
  test('leaves out the state and what is empty', () => {
    expect(
      detailsOf({
        status: 'ERROR',
        percentComplete: 3,
        editable: false,
        nothing: null,
        blank: '',
        none: [],
      })
    ).toBeUndefined();
  });

  test('writes a list of names one per line and the rest as JSON', () => {
    expect(detailsOf({ names: ['a', 'b'], count: 2, at: [{ id: 'x' }] })).toBe(
      'Details from the tenant:\n  names:\n    a\n    b\n  count: 2\n  at: [{"id":"x"}]'
    );
  });

  test.each([[undefined], [null], ['<html></html>']])(
    'says nothing of %j',
    (answer) => {
      expect(detailsOf(answer)).toBeUndefined();
    }
  );
});
