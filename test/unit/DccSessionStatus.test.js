import { jest } from '@jest/globals';

/**
 * What `frodo dcc session` init, apply, abort and state make of the answer of
 * the tenant. The session API answers `{ percentComplete, status }` and no
 * `editable`: each command judges the status, and reads `editable` only from an
 * answer that has none. The library, the check of whether DCC applies, the sleep
 * of the wait and the console are mocked.
 */

const answers = [];
const calls = [];
const reply = (name) =>
  jest.fn(async () => {
    calls.push(name);
    if (answers.length === 0) {
      throw new Error('the test script ran out of answers');
    }
    return answers.shift();
  });
const env = {
  initDirectConfigurationSession: reply('init'),
  applyDirectConfigurationSession: reply('apply'),
  abortDirectConfigurationSession: reply('abort'),
  readDirectConfigurationSessionState: reply('state'),
};
const printMessage = jest.fn();
const printError = jest.fn();
const sleep = jest.fn(async () => {});

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { cloud: { env } },
  state: { getHost: () => 'https://openam-matrix.id.forgerock.io/am' },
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

// the answers as a tenant with DCC gives them
const answer = (status, percentComplete = 33) => ({ percentComplete, status });
const NO_SESSION = answer('NO_SESSION', 100);
const INITIALISING = answer('SESSION_INITIALISING');
const INITIALISED = answer('SESSION_INITIALISED', 100);
const APPLYING = answer('SESSION_APPLYING', 9);
const APPLIED = answer('SESSION_APPLIED', 100);
const ABORTING = answer('SESSION_ABORTING');
const ERROR = answer('ERROR');
const APPLY_FAILED = answer('SESSION_APPLY_FAILED');
const OTHER = answer('SOMETHING_ELSE');

const APPLIED_SENTENCE =
  "Configuration applied and direct configuration session ended. Use 'frodo dcc session init' to start a new session.";
const CHECK = "Use 'frodo dcc session state' to check.";
const NEW_SESSION = "Use 'frodo dcc session init' to start a new session.";

/** The plain messages, in order. */
const said = () =>
  printMessage.mock.calls
    .filter((args) => args[1] === undefined)
    .map(([message]) => message);
const errors = () =>
  printMessage.mock.calls
    .filter((args) => args[1] === 'error')
    .map(([message]) => message);
const documents = () =>
  printMessage.mock.calls
    .filter((args) => args[1] === 'data')
    .map(([message]) => JSON.parse(message));

beforeEach(() => {
  jest.clearAllMocks();
  answers.length = 0;
  calls.length = 0;
});

describe('state', () => {
  test.each([
    [
      INITIALISED,
      'Direct configuration session is active and editable (Status: SESSION_INITIALISED). Changes can be applied or aborted.',
    ],
    [
      INITIALISING,
      'Direct configuration session is being initialized (Status: SESSION_INITIALISING).',
    ],
    [
      APPLYING,
      'Direct configuration session is being applied (Status: SESSION_APPLYING).',
    ],
    [
      ABORTING,
      'Direct configuration session is being aborted (Status: SESSION_ABORTING).',
    ],
    [
      NO_SESSION,
      `No active direct configuration session is present (Status: NO_SESSION). ${NEW_SESSION}`,
    ],
    [
      APPLIED,
      `No active direct configuration session is present (Status: SESSION_APPLIED). ${NEW_SESSION}`,
    ],
    [ERROR, 'Direct configuration session reports an error (Status: ERROR).'],
    [
      APPLY_FAILED,
      'Direct configuration session reports an error (Status: SESSION_APPLY_FAILED).',
    ],
    [
      OTHER,
      'Direct configuration session is in a state that Frodo does not know (Status: SOMETHING_ELSE).',
    ],
    // a status that an object inherits a property of is not one of the list
    [
      answer('constructor'),
      'Direct configuration session is in a state that Frodo does not know (Status: constructor).',
    ],
    // no status: the editable of the library's type
    [
      { editable: true },
      'Direct configuration session is active and editable. Changes can be applied or aborted.',
    ],
    [
      { editable: false },
      `No active direct configuration session is present. ${NEW_SESSION}`,
    ],
    // the status decides, also against an editable
    [
      { editable: true, status: 'NO_SESSION' },
      `No active direct configuration session is present (Status: NO_SESSION). ${NEW_SESSION}`,
    ],
  ])('%j', async (response, sentence) => {
    answers.push(response);

    expect(await ops.readDirectConfigurationSessionState(false)).toBe(true);

    expect(said()).toEqual([sentence]);
  });

  test('--json prints the answer as it is', async () => {
    answers.push(INITIALISED);

    expect(await ops.readDirectConfigurationSessionState(true)).toBe(true);

    expect(documents()).toEqual([INITIALISED]);
    expect(said()).toEqual([]);
  });
});

describe('init', () => {
  test.each([
    [
      INITIALISING,
      "Direct configuration session is being initialized (Status: SESSION_INITIALISING). Use 'frodo dcc session state' to see when it is ready.",
    ],
    [
      INITIALISED,
      'Direct configuration session initialized. Changes can be applied or aborted (Status: SESSION_INITIALISED).',
    ],
    [
      { editable: true },
      'Direct configuration session initialized. Changes can be applied or aborted.',
    ],
  ])('takes %j as accepted', async (response, sentence) => {
    answers.push(response);

    expect(await ops.initDirectConfigurationSession(false)).toBe(true);

    expect(said()).toEqual([sentence]);
  });

  test.each([
    [NO_SESSION],
    [APPLYING],
    [APPLIED],
    [ABORTING],
    [ERROR],
    [OTHER],
    [{ editable: false }],
    [{ editable: true, status: 'NO_SESSION' }],
  ])('does not take %j', async (response) => {
    answers.push(response);

    expect(await ops.initDirectConfigurationSession(false)).toBe(false);

    const status = response.status ? ` (Status: ${response.status})` : '';
    expect(said()).toEqual([
      `The direct configuration session was not initialized${status}. ${CHECK}`,
    ]);
  });

  test.each([
    [INITIALISING, true],
    [INITIALISED, true],
    [{ editable: true }, true],
    [NO_SESSION, false],
    [APPLYING, false],
    [ERROR, false],
    [{ editable: false }, false],
  ])('--json prints %j and gives the result of the text form, %s', async (response, taken) => {
    answers.push(response);

    expect(await ops.initDirectConfigurationSession(true)).toBe(taken);

    expect(documents()).toEqual([response]);
    expect(said()).toEqual([]);
  });
});

describe('abort', () => {
  test.each([
    [
      ABORTING,
      "Direct configuration session is being aborted (Status: SESSION_ABORTING). Use 'frodo dcc session state' to see when it has ended.",
    ],
    [
      NO_SESSION,
      `Configuration aborted and direct configuration session ended. ${NEW_SESSION}`,
    ],
    [
      { editable: false },
      `Configuration aborted and direct configuration session ended. ${NEW_SESSION}`,
    ],
  ])('takes %j as accepted', async (response, sentence) => {
    answers.push(response);

    expect(await ops.abortDirectConfigurationSession(false)).toBe(true);

    expect(said()).toEqual([sentence]);
  });

  test.each([[INITIALISED], [{ editable: true }]])(
    'says that a session that is %j is still active',
    async (response) => {
      answers.push(response);

      expect(await ops.abortDirectConfigurationSession(false)).toBe(false);

      expect(said()).toEqual(['Direct configuration session is still active.']);
    }
  );

  test.each([[INITIALISING], [APPLYING], [APPLIED], [ERROR], [OTHER]])(
    'does not take %j',
    async (response) => {
      answers.push(response);

      expect(await ops.abortDirectConfigurationSession(false)).toBe(false);

      expect(said()).toEqual([
        `The direct configuration session was not aborted (Status: ${response.status}). ${CHECK}`,
      ]);
    }
  );

  test.each([
    [ABORTING, true],
    [NO_SESSION, true],
    [{ editable: false }, true],
    [INITIALISED, false],
    [APPLYING, false],
    [APPLIED, false],
    [{ editable: true }, false],
  ])('--json prints %j and gives the result of the text form, %s', async (response, taken) => {
    answers.push(response);

    expect(await ops.abortDirectConfigurationSession(true)).toBe(taken);

    expect(documents()).toEqual([response]);
    expect(said()).toEqual([]);
  });
});

describe('apply without --wait', () => {
  test.each([
    [
      APPLYING,
      "Direct configuration session is being applied (Status: SESSION_APPLYING). Use 'frodo dcc session state' to see when the configuration is applied.",
    ],
    [APPLIED, APPLIED_SENTENCE],
    [{ editable: false }, APPLIED_SENTENCE],
  ])('takes %j as accepted, and reads nothing', async (response, sentence) => {
    answers.push(response);

    expect(await ops.applyDirectConfigurationSession(false, false)).toBe(true);

    expect(calls).toEqual(['apply']);
    expect(said()).toEqual([sentence]);
  });

  test.each([[INITIALISED], [{ editable: true }]])(
    'says that a session that is %j is still active',
    async (response) => {
      answers.push(response);

      expect(await ops.applyDirectConfigurationSession(false, false)).toBe(
        false
      );

      expect(said()).toEqual([
        'Direct configuration session is still active, configuration has likely not been applied.',
      ]);
    }
  );

  test.each([[NO_SESSION], [INITIALISING], [ABORTING], [ERROR], [OTHER]])(
    'does not take %j',
    async (response) => {
      answers.push(response);

      expect(await ops.applyDirectConfigurationSession(false, false)).toBe(
        false
      );

      expect(said()).toEqual([
        `The configuration is not being applied (Status: ${response.status}). ${CHECK}`,
      ]);
    }
  );

  test.each([
    [APPLYING, true],
    [APPLIED, true],
    [{ editable: false }, true],
    [INITIALISED, false],
    [NO_SESSION, false],
    [ERROR, false],
    [{ editable: true }, false],
  ])(
    '--json prints %j and gives the result of the text form, %s',
    async (response, taken) => {
      answers.push(response);

      expect(await ops.applyDirectConfigurationSession(true, false)).toBe(
        taken
      );

      expect(documents()).toEqual([response]);
      expect(said()).toEqual([]);
    }
  );
});

describe('apply --wait', () => {
  test.each([
    ['applied', [APPLYING, APPLIED]],
    ['applied after a status that Frodo does not know', [OTHER, APPLIED]],
  ])('succeeds when the session is %s', async (_, reads) => {
    answers.push(APPLYING, ...reads);

    expect(await ops.applyDirectConfigurationSession(false, true)).toBe(true);

    expect(calls).toEqual(['apply', 'state', 'state']);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(said().at(-1)).toBe(APPLIED_SENTENCE);
    expect(errors()).toEqual([]);
  });

  test('a session that is gone without being applied was aborted', async () => {
    answers.push(APPLYING, APPLYING, NO_SESSION);

    expect(await ops.applyDirectConfigurationSession(false, true)).toBe(false);

    expect(calls).toEqual(['apply', 'state', 'state']);
    expect(said()).toEqual(['Status: SESSION_APPLYING', 'Status: NO_SESSION']);
    expect(errors()).toEqual([
      `The configuration was not applied: the direct configuration session was aborted (Status: NO_SESSION). ${NEW_SESSION}`,
    ]);
  });

  test('--json of a session that is gone prints that answer and fails', async () => {
    answers.push(APPLYING, NO_SESSION);

    expect(await ops.applyDirectConfigurationSession(true, true)).toBe(false);

    expect(documents()).toEqual([NO_SESSION]);
    expect(said()).toEqual(['Status: NO_SESSION']);
  });

  test.each([
    [
      INITIALISED,
      'The configuration was not applied (Status: SESSION_INITIALISED).',
    ],
    [ABORTING, 'The configuration was not applied (Status: SESSION_ABORTING).'],
    [
      INITIALISING,
      'The configuration was not applied (Status: SESSION_INITIALISING).',
    ],
    [ERROR, 'Direct configuration session encountered an error (Status: ERROR).'],
    [
      APPLY_FAILED,
      'Direct configuration session encountered an error (Status: SESSION_APPLY_FAILED).',
    ],
  ])('ends with a failure at the first read of %j', async (read, sentence) => {
    // the answer after it would be a success: it is not read
    answers.push(APPLYING, read, APPLIED);

    expect(await ops.applyDirectConfigurationSession(false, true)).toBe(false);

    expect(calls).toEqual(['apply', 'state']);
    expect(errors()).toEqual([sentence]);
    expect(said()).toEqual([`Status: ${read.status}`]);
  });

  test.each([[NO_SESSION], [INITIALISED], [ABORTING], [ERROR], [OTHER]])(
    'does not wait when the apply did not start: %j',
    async (response) => {
      answers.push(response, APPLIED);

      expect(await ops.applyDirectConfigurationSession(false, true)).toBe(
        false
      );

      expect(calls).toEqual(['apply']);
      expect(sleep).not.toHaveBeenCalled();
    }
  );

  test('--json of an apply that did not start prints it and fails', async () => {
    answers.push(NO_SESSION);

    expect(await ops.applyDirectConfigurationSession(true, true)).toBe(false);

    expect(documents()).toEqual([NO_SESSION]);
    expect(calls).toEqual(['apply']);
  });
});
