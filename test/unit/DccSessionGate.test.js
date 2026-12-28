import { jest } from '@jest/globals';

/**
 * What `frodo dcc session` init, apply, abort and state do with the answer of
 * the check of whether DCC applies: the three that change the session send
 * nothing on a tenant where it does not, state says so and is done, and a call
 * that fails names the scopes that the login lacks. The library, the check and
 * the console are mocked.
 */

const sent = [];
let verdict;
let callError;
let scopeIsMissing;

// what the tenant answers a call that it takes
const ANSWERS = {
  init: 'SESSION_INITIALISING',
  apply: 'SESSION_APPLYING',
  abort: 'SESSION_ABORTING',
  state: 'NO_SESSION',
};
const call = (name) =>
  jest.fn(async () => {
    sent.push(name);
    if (callError) throw callError;
    return { percentComplete: 0, status: ANSWERS[name] };
  });
const env = {
  initDirectConfigurationSession: call('init'),
  applyDirectConfigurationSession: call('apply'),
  abortDirectConfigurationSession: call('abort'),
  readDirectConfigurationSessionState: call('state'),
};
const printMessage = jest.fn();
const printError = jest.fn();
const verboseMessage = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { cloud: { env } },
  state: { getHost: () => 'https://openam-frodo-dev.forgeblocks.com/am' },
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  printError,
  verboseMessage,
}));
jest.unstable_mockModule('../../src/utils/configtree/FrConfig', () => ({
  sleep: jest.fn(),
}));
jest.unstable_mockModule('../../src/ops/cloud/DccAvailabilityOps', () => ({
  FEATURE_READ_SCOPE: 'fr:idc:feature:read',
  isMissingScope: () => scopeIsMissing,
  readDccAvailability: jest.fn(async () => verdict),
}));

const ops =
  await import('../../src/ops/cloud/EnvDirectConfigurationControlOps');

const commands = {
  init: ops.initDirectConfigurationSession,
  apply: ops.applyDirectConfigurationSession,
  abort: ops.abortDirectConfigurationSession,
  state: ops.readDirectConfigurationSessionState,
};

const NOT_NEEDED =
  'This tenant takes direct changes: Direct Configuration Control (DCC) is not needed here.';
const NOT_ENABLED =
  'Direct Configuration Control (DCC) is not enabled for this environment.';

/** The messages of one type, or the plain ones. */
const printed = (type) =>
  printMessage.mock.calls
    .filter((args) => args[1] === type)
    .map(([message]) => message);

beforeEach(() => {
  jest.clearAllMocks();
  sent.length = 0;
  verdict = { verdict: 'applies' };
  callError = undefined;
  scopeIsMissing = false;
});

describe.each([
  ['direct-changes', NOT_NEEDED],
  ['not-enabled', NOT_ENABLED],
])('a tenant on which DCC does not apply (%s)', (answer, sentence) => {
  beforeEach(() => {
    verdict = { verdict: answer };
  });

  test.each(['init', 'apply', 'abort'])(
    '%s sends nothing, says why and fails',
    async (name) => {
      expect(await commands[name](false, false)).toBe(false);

      expect(sent).toEqual([]);
      expect(printed('error')).toEqual([`${sentence} Nothing was sent.`]);
      expect(printed('data')).toEqual([]);
    }
  );

  test.each(['init', 'apply', 'abort'])(
    '%s --json says why in an object on stderr',
    async (name) => {
      expect(await commands[name](true, false)).toBe(false);

      expect(sent).toEqual([]);
      expect(printed('error')).toEqual([
        JSON.stringify({ error: `${sentence} Nothing was sent.` }),
      ]);
      expect(printed('data')).toEqual([]);
    }
  );

  test('apply --wait does not wait', async () => {
    expect(await commands.apply(false, true)).toBe(false);

    expect(sent).toEqual([]);
  });

  test('state says why and succeeds, and reads no session', async () => {
    expect(await commands.state(false)).toBe(true);

    expect(sent).toEqual([]);
    expect(printed(undefined)).toEqual([sentence]);
    expect(printed('error')).toEqual([]);
  });

  test('state --json is one document on stdout', async () => {
    expect(await commands.state(true)).toBe(true);

    expect(sent).toEqual([]);
    expect(printed('data').map((text) => JSON.parse(text))).toEqual([
      {
        editable: false,
        applicable: false,
        reason: answer,
        message: sentence,
      },
    ]);
    expect(printed(undefined)).toEqual([]);
  });
});

describe.each(['applies', 'unknown'])('a tenant where the answer is %s', (answer) => {
  beforeEach(() => {
    verdict = { verdict: answer };
  });

  test.each(['init', 'apply', 'abort', 'state'])(
    '%s sends its call and says nothing of DCC',
    async (name) => {
      await commands[name](false, false);

      expect(sent).toEqual([name]);
      expect(printed('error')).toEqual([]);
      expect(printed('info')).toEqual([]);
    }
  );
});

describe('a login that cannot read the environment features', () => {
  beforeEach(() => {
    verdict = { verdict: 'unknown', featureScopeMissing: true };
  });

  test.each(['init', 'apply', 'abort', 'state'])(
    '%s that works says so with --verbose, before it is sent, and nothing else',
    async (name) => {
      verboseMessage.mockImplementation(() => sent.push('verbose'));

      await commands[name](false, false);

      expect(sent).toEqual(['verbose', name]);
      expect(verboseMessage).toHaveBeenCalledWith(
        'Could not read the environment features: the login lacks the scope fr:idc:feature:read (or fr:idc:feature:*). Sending the command without knowing whether Direct Configuration Control is enabled.'
      );
      expect(printed('info')).toEqual([]);
      expect(printed('error')).toEqual([]);
    }
  );

  test.each([
    { verdict: 'applies' },
    { verdict: 'unknown' },
    { verdict: 'unknown', featureScopeMissing: false },
  ])('is not said for %j', async (answer) => {
    verdict = answer;

    await commands.init(false);

    expect(verboseMessage).not.toHaveBeenCalled();
  });
});

describe('a call that fails', () => {
  beforeEach(() => {
    callError = new Error('refused');
  });

  test.each([
    ['init', 'fr:idc:direct-configuration:session:* that'],
    ['apply', 'fr:idc:direct-configuration:session:* that'],
    ['abort', 'fr:idc:direct-configuration:session:* that'],
    [
      'state',
      'fr:idc:direct-configuration:session:read (or fr:idc:direct-configuration:session:*) that',
    ],
  ])('%s for a missing scope names the scope of the session', async (name, scope) => {
    scopeIsMissing = true;

    expect(await commands[name](false, false)).toBe(false);

    expect(printError).toHaveBeenCalledWith(callError);
    expect(printed('info')).toEqual([
      `The login lacks the scope ${scope} this command needs.`,
    ]);
  });

  test.each(['init', 'apply', 'abort', 'state'])(
    '%s names the feature scope when the check could not read the features for it',
    async (name) => {
      verdict = { verdict: 'unknown', featureScopeMissing: true };

      expect(await commands[name](false, false)).toBe(false);

      expect(printed('info')).toEqual([
        'Could not check whether Direct Configuration Control is enabled for this environment: the login lacks the scope fr:idc:feature:read (or fr:idc:feature:*), which only a service account can have.',
      ]);
    }
  );

  test('names both scopes when both are missing', async () => {
    verdict = { verdict: 'unknown', featureScopeMissing: true };
    scopeIsMissing = true;

    expect(await commands.init(false)).toBe(false);

    expect(printed('info')).toHaveLength(2);
  });

  test.each(['init', 'apply', 'abort', 'state'])(
    '%s for another reason names no scope',
    async (name) => {
      verdict = { verdict: 'unknown', featureScopeMissing: false };

      expect(await commands[name](false, false)).toBe(false);

      expect(printed('info')).toEqual([]);
    }
  );

  test.each(['init', 'apply', 'abort', 'state'])(
    '%s --json prints the error object, and the scopes to stderr, nothing on stdout',
    async (name) => {
      verdict = { verdict: 'unknown', featureScopeMissing: true };

      expect(await commands[name](true, false)).toBe(false);

      expect(printError).not.toHaveBeenCalled();
      expect(printed('error')).toEqual([JSON.stringify({ error: 'refused' })]);
      expect(printed('info')).toHaveLength(1);
      expect(printed('data')).toEqual([]);
    }
  );
});
