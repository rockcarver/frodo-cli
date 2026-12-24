/**
 * The body of the answer to a failed request, where the command line writes it itself: it is written as the library
 * writes it into its own messages (`frodo.utils.getPrintableResponseData`), in which a value of the request that
 * the server repeats is replaced. The errors are made up: no tenant and no request.
 */
import { jest } from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';

const SECRET = 'Made-Up-Secret-4711';

/** The request is rejected before the module that keeps the function at load is imported. */
const readRealms = jest.spyOn(frodo.realm, 'readRealms');
const { printError } = await import('../../src/utils/terminal/Console.ts');
const { listRealms, resetRealmsCacheForTests } =
  await import('../../src/ops/RealmOps.ts');

/** An error as the request library raises it, for a request that held the secret and an answer that repeats it. */
const requestError = (changes = {}) =>
  Object.assign(new Error('Request failed with status code 400'), {
    name: 'AxiosError',
    code: 'ERR_BAD_REQUEST',
    config: {
      url: 'https://openam-matrix.example.com/am/json',
      method: 'post',
      headers: {},
      data: JSON.stringify({ password: SECRET }),
    },
    response: {
      status: 400,
      data: { message: `Bad value ${SECRET}`, detail: { echo: SECRET } },
    },
    ...changes,
  });

let errorSpy;
const written = () => errorSpy.mock.calls.map((call) => String(call[0]));

beforeEach(() => {
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  resetRealmsCacheForTests();
});

afterEach(() => {
  errorSpy.mockRestore();
  readRealms.mockReset();
});

describe('printError writes the answer of a request error', () => {
  test('without the values of the request that the server repeats', () => {
    const error = requestError();
    printError(error);
    expect(written()).toEqual([
      'HTTP client error\n  Code: ERR_BAD_REQUEST\n  Status: 400\n  Message: Bad value <redacted>\n  Detail: {"echo":"<redacted>"}',
    ]);
    // the error itself keeps what the server sent, for code that decides on it
    expect(error.response.data.message).toBe(`Bad value ${SECRET}`);
  });

  test('as it is when nothing in it is replaced', () => {
    printError(
      requestError({
        response: {
          status: 409,
          data: { message: 'Conflict', detail: 'It is there already' },
        },
      })
    );
    expect(written()).toEqual([
      'HTTP client error\n  Code: ERR_BAD_REQUEST\n  Status: 409\n  Message: Conflict\n  Detail: It is there already',
    ]);
  });

  test.each([
    ['no answer', undefined, ''],
    ['an answer without a body', { status: 502 }, '\n  Status: 502'],
    ['an empty body', { status: 502, data: '' }, '\n  Status: 502'],
  ])('and only the code and the status for %s', (_, response, status) => {
    printError(requestError({ response }));
    expect(written()).toEqual([
      `HTTP client error\n  Code: ERR_BAD_REQUEST${status}`,
    ]);
  });
});

test('a failed list of the realms writes the answer the same way', async () => {
  readRealms.mockRejectedValue(requestError());
  await listRealms();
  // the last line is the body of the answer
  const answer = written().at(-1);
  expect(answer).toContain('<redacted>');
  expect(answer).not.toContain(SECRET);
});
