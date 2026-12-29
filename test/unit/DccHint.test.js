import {
  DCC_IMMUTABLE_HINT,
  DCC_IMMUTABLE_MCP_HINT,
  DCC_NO_SESSION_HINT,
  DCC_NO_SESSION_MCP_HINT,
  DCC_NOT_COVERED_HINT,
  dccHintFor,
  dccHintOnce,
  dccMcpHintFor,
  startDccHintRun,
} from '../../src/utils/advice/DccHint';

const NO_SESSION =
  'This configuration is not currently editable because a mutable session has not been initialised.';
const IMMUTABLE =
  'This configuration is editable only in your development environment: this environment is immutable.';

/** A request error, as the request layer rejects with it. */
const answered = (message, status = 403) => ({
  name: 'AxiosError',
  response: { status, data: { message } },
});

/** The same, wrapped twice as the library wraps it. */
const wrapped = (message) => ({
  name: 'FrodoError',
  originalErrors: [{ name: 'FrodoError', originalErrors: [answered(message)] }],
});

describe('the advice for a refused write of static configuration', () => {
  it.each([
    ['the answer itself', answered],
    ['a wrapped answer', wrapped],
    [
      'the copy that a library error keeps of the answer',
      (message) => ({ httpStatus: 403, httpMessage: message }),
    ],
  ])('is found in %s', (_, error) => {
    expect(dccHintFor(error(NO_SESSION), true)).toBe(DCC_NO_SESSION_HINT);
    expect(dccHintFor(error(IMMUTABLE), false)).toBe(DCC_IMMUTABLE_HINT);
    expect(dccHintFor(error(IMMUTABLE), true)).toBe(DCC_NOT_COVERED_HINT);
    expect(dccMcpHintFor(error(NO_SESSION), true)).toBe(
      DCC_NO_SESSION_MCP_HINT
    );
    expect(dccMcpHintFor(error(IMMUTABLE), false)).toBe(DCC_IMMUTABLE_MCP_HINT);
  });

  it.each([
    ['nothing', undefined],
    ['text', 'this environment is immutable'],
    [
      'another 403',
      answered('The access token does not have sufficient scope'),
    ],
    ['the text with another status', answered(NO_SESSION, 500)],
    ['an error without an answer', new Error(IMMUTABLE)],
  ])('is not given for %s', (_, error) => {
    expect(dccHintFor(error, true)).toBeUndefined();
    expect(dccMcpHintFor(error, false)).toBeUndefined();
  });

  it('ends on an error that wraps itself', () => {
    const loop = { originalErrors: [] };
    loop.originalErrors.push(loop);
    expect(dccHintFor(loop, true)).toBeUndefined();
  });

  it('is given once for a run, however many writes are refused', () => {
    startDccHintRun();
    expect(dccHintOnce(wrapped(NO_SESSION), true)).toBe(DCC_NO_SESSION_HINT);
    expect(dccHintOnce(wrapped(NO_SESSION), true)).toBeUndefined();
    startDccHintRun();
    expect(dccHintOnce(wrapped(NO_SESSION), true)).toBe(DCC_NO_SESSION_HINT);
  });

  it('names the command that opens a session', () => {
    for (const hint of [
      DCC_NO_SESSION_HINT,
      DCC_IMMUTABLE_HINT,
      DCC_NO_SESSION_MCP_HINT,
      DCC_IMMUTABLE_MCP_HINT,
    ]) {
      expect(hint).toContain("'frodo dcc session init'");
    }
  });
});
