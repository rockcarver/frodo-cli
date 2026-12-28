import { jest } from '@jest/globals';

/**
 * With prompting turned off (FRODO_NO_PROMPT or --no-prompt) frodo does not go
 * on from a service account or a browser session to the user name and password
 * of the connection, and asks for no code:
 *
 * - the login itself is untouched; a login with a user name and password from
 *   the start is made as before, and fails if it needs a code;
 * - a server that turns prompting off for itself still asks for the code of the
 *   sign-in that the person who started it chose, until it serves;
 * - a library with the switch `setAllowUserLoginEscalation` decides this
 *   itself: the switch is turned off after the sign-in (also for a command that
 *   turned prompting off after it set up its state, as a server does), and the
 *   ladder is left alone;
 * - for a library without it, the step to the user login is taken off the
 *   ladder after the sign-in;
 * - the second factor callback asks for no code on a user login that follows
 *   another sign-in, also when a refresh of the token put the ladder back;
 * - once a server says so, it asks for no code at all.
 *
 * NoPromptUserLoginFakeTenant.test.js runs the real CLI against a fake tenant.
 */

const frodoGetTokens = jest.fn();
const printMessage = jest.fn();
const question = jest.fn(() => '123456');
const ladder = jest.fn(async () => true);
let handler;
let source;
let held;

const state = {
  getHost: () => 'https://openam-zion.example.com/am',
  getRealm: () => 'alpha',
  getDeploymentType: () => 'cloud',
  getActiveCredentialSource: () => source,
  getUsername: () => held,
  getPassword: () => held,
  getPrivilegeEscalationHandler: () => handler,
  setPrivilegeEscalationHandler: (next) => {
    handler = next;
  },
};

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class extends Error {},
  frodo: {
    login: { getTokens: frodoGetTokens, getTokensInteractive: jest.fn() },
    utils: {
      constants: { DEPLOYMENT_TYPES: ['classic', 'cloud', 'forgeops'] },
    },
  },
  state,
}));
jest.unstable_mockModule('open', () => ({ default: jest.fn() }));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  printError: jest.fn(),
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/Prompt', () => ({ question }));
jest.unstable_mockModule('../../src/utils/interactive/PromptGateState', () => ({
  canPrompt: () => false,
}));
jest.unstable_mockModule(
  '../../src/utils/interactive/ActiveActionCommandState',
  () => ({ getActiveActionCommand: () => undefined })
);
jest.unstable_mockModule(
  '../../src/utils/interactive/AuthoringPrintState',
  () => ({
    noteAuthSucceeded: jest.fn(),
    flushAuthoringPrint: jest.fn(),
    revokeAuthoringPrint: jest.fn(),
  })
);
jest.unstable_mockModule('../../src/utils/interactive/EntityPickers', () => ({
  resolveFamilyEntityPicks: jest.fn(async () => true),
  getEntityPicks: () => [],
}));

const {
  getTokens,
  keepFromUserLogin,
  resetSignInGuardsForTests,
  stopAskingForCodes,
} = await import('../../src/ops/AuthenticateOps.ts');
const { resetNeverPromptForTests, setNeverPrompt, setNoPromptOption } =
  await import('../../src/utils/interactive/PromptOptOut.ts');

const before = process.env.FRODO_NO_PROMPT;
let callback;

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.FRODO_NO_PROMPT;
  resetNeverPromptForTests();
  resetSignInGuardsForTests();
  handler = ladder;
  source = 'svcacct';
  held = 'someone';
  state.setAllowUserLoginEscalation = undefined;
  frodoGetTokens.mockImplementation(async (...args) => {
    callback = args[3];
    handler = ladder;
    return { subject: 'someone' };
  });
});

afterAll(() => {
  resetNeverPromptForTests();
  if (before === undefined) delete process.env.FRODO_NO_PROMPT;
  else process.env.FRODO_NO_PROMPT = before;
});

const codeCallback = () => ({
  type: 'NameCallback',
  input: [{ name: 'IDToken1', value: '' }],
  output: [{ name: 'prompt', value: 'Enter verification code' }],
});

const optOuts = [
  ['FRODO_NO_PROMPT', () => (process.env.FRODO_NO_PROMPT = '1')],
  ['--no-prompt', () => setNoPromptOption()],
];

describe.each(optOuts)('with %s', (_name, optOut) => {
  beforeEach(() => optOut());

  it('takes the user login off the ladder of a service account, and says why once', async () => {
    await getTokens();

    expect(await handler(new Error('refused'))).toBe(false);
    expect(await handler(new Error('refused'))).toBe(false);
    expect(ladder).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage.mock.calls[0][0]).toContain('FRODO_NO_PROMPT');
    expect(printMessage.mock.calls[0][1]).toBe('warn');
  });

  it('says nothing when there is no user name and password to leave unused', async () => {
    held = undefined;
    await getTokens();

    expect(await handler(new Error('refused'))).toBe(false);
    expect(printMessage).not.toHaveBeenCalled();
  });

  it('lets a browser session still go on to a service account', async () => {
    source = 'browser';
    await getTokens();
    const error = new Error('refused');

    expect(await handler(error)).toBe(true);
    expect(ladder).toHaveBeenCalledWith(error);
  });

  it.each(['user', 'amster', undefined])(
    'leaves the ladder of a session of %s alone',
    async (other) => {
      source = other;
      await getTokens();

      expect(handler).toBe(ladder);
    }
  );

  it('turns the switch of a library that has it off, and leaves the ladder alone', async () => {
    state.setAllowUserLoginEscalation = jest.fn();
    await getTokens();

    expect(state.setAllowUserLoginEscalation).toHaveBeenLastCalledWith(false);
    expect(handler).toBe(ladder);
  });

  it('turns that switch off before any sign-in when a server says so', () => {
    state.setAllowUserLoginEscalation = jest.fn();

    keepFromUserLogin();

    expect(state.setAllowUserLoginEscalation).toHaveBeenCalledWith(false);
  });

  it.each(['svcacct', 'browser'])(
    'asks for no code on a user login that follows a sign-in of %s',
    async (first) => {
      source = first;
      await getTokens();

      expect(() => callback(codeCallback())).toThrow('FRODO_NO_PROMPT');
      expect(question).not.toHaveBeenCalled();
    }
  );

  it('asks for no code on a login with a user name and password from the start either', async () => {
    // the callback runs during the login, when no sign-in is made yet
    let refusal;
    frodoGetTokens.mockImplementation(async (...args) => {
      try {
        args[3](codeCallback());
      } catch (error) {
        refusal = error;
        throw error;
      }
      return { subject: 'someone' };
    });
    source = undefined;

    expect(await getTokens()).toBe(false);

    expect(refusal.message).toContain('This login needs a one-time code');
    expect(question).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledWith(refusal.message, 'warn');
  });
});

describe('a server that turned prompting off for itself', () => {
  it('still asks for the code of the sign-in that the person chose', async () => {
    frodoGetTokens.mockImplementation(async (...args) => {
      args[3](codeCallback());
      source = 'user';
      return { subject: 'someone' };
    });
    source = undefined;
    setNeverPrompt();

    await getTokens();

    expect(question).toHaveBeenCalledTimes(1);
  });
});

describe('with prompting not turned off', () => {
  it('leaves the ladder and the switch alone and asks for the code', async () => {
    state.setAllowUserLoginEscalation = jest.fn();
    await getTokens();

    expect(handler).toBe(ladder);
    expect(state.setAllowUserLoginEscalation).not.toHaveBeenCalled();
    callback(codeCallback());
    expect(question).toHaveBeenCalledTimes(1);
  });

  it('asks for no code once a server stopped asking', async () => {
    source = 'user';
    await getTokens();
    stopAskingForCodes();

    expect(() => callback(codeCallback())).toThrow('a running server');
    expect(question).not.toHaveBeenCalled();
  });
});
