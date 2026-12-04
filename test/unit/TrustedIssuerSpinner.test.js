import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

/**
 * `deleteOAuth2TrustedJwtIssuers` shows a spinner while the library deletes
 * and must stop it before it returns. `succeedSpinner` and `failSpinner` open
 * and stop an indicator of their own, so the indicator that `showSpinner`
 * opened stayed on the screen: in `frodo oauth issuer delete -a` nobody saw it,
 * because the process ended, but `frodo config delete` runs twenty more steps,
 * and the line "Deleting all trusted JWT issuers..." was drawn again after every
 * message of every later step and after the summary.
 *
 * This test runs the function with the real console and fake timers. The
 * console keeps one timer for as long as any indicator is running and none when
 * the last one is stopped, so the number of timers is the number of spinners
 * that are left on the screen (0 or 1): the cheapest observation that needs no
 * terminal. The terminal test of `frodo config delete` shows the same on a real
 * terminal.
 */

let stored = [];
let failing = new Set();
let readFailure;
let timersWhileDeleting;

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    utils: {
      constants: { DEFAULT_REALM_KEY: '__default__realm__' },
    },
    oauth2oidc: {
      issuer: {
        deleteOAuth2TrustedJwtIssuers: async (resultCallback) => {
          timersWhileDeleting = jest.getTimerCount();
          if (readFailure) throw readFailure;
          const deleted = [];
          for (const issuer of stored) {
            if (failing.has(issuer._id)) {
              resultCallback(new Error(`the server refused ${issuer._id}`));
            } else {
              deleted.push(issuer);
              resultCallback(undefined, issuer);
            }
          }
          return deleted;
        },
      },
    },
  },
  FrodoError: class FrodoError extends Error {},
  state: {
    getVerbose: () => false,
    getDebug: () => false,
    getCurlirize: () => false,
    getRealm: () => 'alpha',
  },
}));

// the plan of the delete is not run here
jest.unstable_mockModule(
  '../../src/ops/OAuth2TrustedJwtIssuerConfigOps',
  () => ({ showTrustedJwtIssuerDeletePlan: jest.fn() })
);

// every colour is the text itself
jest.unstable_mockModule('../../src/utils/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));

const { deleteOAuth2TrustedJwtIssuers } =
  await import('../../src/ops/OAuth2TrustedJwtIssuerOps.ts');
const { cleanupProgressIndicators } =
  await import('../../src/utils/Console.ts');

let errorOutput;

beforeEach(() => {
  stored = [{ _id: 'a' }, { _id: 'b' }];
  failing = new Set();
  readFailure = undefined;
  timersWhileDeleting = undefined;
  jest.useFakeTimers();
  errorOutput = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  // a spinner that a test leaves behind must not hide the next test's: the
  // console starts a timer only when none is running, and it is a module
  // variable that outlives the test
  cleanupProgressIndicators();
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the spinner of the delete of all trusted JWT issuers', () => {
  test('is on the screen while the library deletes (the observation is not blind)', async () => {
    await deleteOAuth2TrustedJwtIssuers();

    expect(timersWhileDeleting).toBe(1);
  });

  test.each([
    ['issuers that were deleted', () => {}, undefined],
    ['no issuers', () => (stored = []), undefined],
    [
      'an issuer that could not be deleted',
      () => (failing = new Set(['b'])),
      undefined,
    ],
    [
      'a failure to read the issuers',
      () => (readFailure = new Error('cannot read')),
      undefined,
    ],
  ])('is gone when the function returns: %s', async (_what, arrange) => {
    arrange();

    await deleteOAuth2TrustedJwtIssuers();

    expect(jest.getTimerCount()).toBe(0);
  });

  test('is gone also with --allow-failures', async () => {
    failing = new Set(['a']);

    await deleteOAuth2TrustedJwtIssuers(true);

    expect(jest.getTimerCount()).toBe(0);
  });

  test('the last thing the screen shows is the result, not a running spinner', async () => {
    await deleteOAuth2TrustedJwtIssuers();

    const lines = errorOutput.mock.calls.map(([text]) => String(text));
    expect(lines.at(-1)).toContain('Deleted 2 trusted JWT issuers.');
    expect(jest.getTimerCount()).toBe(0);
  });
});
