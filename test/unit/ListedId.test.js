import { beforeEach, describe, expect, jest, test } from '@jest/globals';

/**
 * `refuseListedId` (src/utils/ListedId.ts): the one check that a command which deletes each id the tenant lists makes
 * before it puts the id into the path of a request
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command). A listed id that is not a plain name is refused with a message on
 * the error stream and is one failed item of the run; a plain name passes without a word; an id that is not text (a
 * listing can hold a number or null) is refused like any other, and is not an error that ends the step. The run is the
 * real `OperationRun`; only the console is a spy.
 */
const printError = jest.fn();
const printMessage = jest.fn();
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printError,
  printMessage,
}));

const { refuseListedId } = await import('../../src/utils/ListedId.ts');
const { OperationRun } = await import('../../src/utils/OperationRun.ts');

beforeEach(() => {
  printError.mockClear();
  printMessage.mockClear();
});

const refuse = (listedId, extra = {}) => {
  const run = new OperationRun({ unit: 'script' });
  const refused = refuseListedId({
    run,
    subject: 'Script',
    listedId,
    label: `script one (${String(listedId)})`,
    where: " in realm 'alpha'",
    ...extra,
  });
  return { run, refused };
};
const said = () => printMessage.mock.calls.map(([text]) => text);

describe('a listed id that is a plain name', () => {
  test.each(['s-1', 'am.a', 'Hostile Name', 'a'])(
    '%j passes: nothing is said and nothing fails',
    (id) => {
      const { run, refused } = refuse(id);

      expect(refused).toBe(false);
      expect(printMessage).not.toHaveBeenCalled();
      expect(run.hasFailures).toBe(false);
      expect(run.finish()).toBe(true);
    }
  );
});

describe('a listed id that is not a plain name', () => {
  test.each([
    'qa?b',
    'qa#b',
    'qa;b',
    'qa/b',
    'qa%2Fb',
    'qa\\b',
    ' qa',
    'qa ',
    'qa\u0001b',
    'qa/../b',
    '',
    '..',
  ])(
    '%j is refused on the error stream, as one failed item that the run fails with',
    (id) => {
      const { run, refused } = refuse(id);

      expect(refused).toBe(true);
      expect(printMessage).toHaveBeenCalledTimes(1);
      const [text, level] = printMessage.mock.calls[0];
      // on the error stream (a refusal that went to stdout would be lost from the output of a script that reads stderr)
      expect(level).toBe('error');
      expect(text).toContain("Script '");
      expect(text).toContain(
        " is listed in realm 'alpha' with an id that is not a plain name"
      );
      expect(text).toContain(
        'it is not deleted, and no request was sent for it.'
      );
      expect(run.hasFailures).toBe(true);
      expect(run.finish()).toBe(false);
      // the summary names the item with the label that the caller gave it, and the reason
      expect(
        printMessage.mock.calls.map(([line]) => line).join('\n')
      ).toContain('its id is not a plain name');
    }
  );

  test('--allow-failures keeps the failure in the summary and forgives it in the exit', () => {
    const run = new OperationRun({ unit: 'script', allowFailures: true });
    expect(
      refuseListedId({
        run,
        subject: 'Script',
        listedId: 'qa/b',
        label: 'script one (qa/b)',
      })
    ).toBe(true);

    expect(run.hasFailures).toBe(true);
    expect(run.finish()).toBe(true);
  });

  test('the id is shown with every control and format character written out, never raw', () => {
    refuse('qa\u2028b\u202e');

    const [text] = printMessage.mock.calls[0];
    expect(text).toContain("'qa\\u2028b\\u202e'");
    expect(text).not.toMatch(/[\u0000-\u001f\u2028\u2029\u202a-\u202e]/);
  });

  test('the part that goes into the path decides when it is given: the id of a type prefix is shown, the part after it is checked', () => {
    expect(refuse('emailTemplate/qa?b', { pathId: 'qa?b' }).refused).toBe(true);
    expect(said().join('\n')).toContain("'emailTemplate/qa?b'");
    printMessage.mockClear();

    expect(
      refuse('emailTemplate/welcome', { pathId: 'welcome' })
    ).toMatchObject({
      refused: false,
    });
    expect(printMessage).not.toHaveBeenCalled();
  });
});

describe('a listed id that is not text', () => {
  test.each([
    [5, "'5'"],
    [null, "'null'"],
    [undefined, "'undefined'"],
    [{ a: 1 }, "'[object Object]'"],
    [['a'], "'a'"],
    [true, "'true'"],
  ])('%j is refused as one failed item and does not throw', (id, shown) => {
    let outcome;
    expect(() => {
      outcome = refuse(id);
    }).not.toThrow();

    expect(outcome.refused).toBe(true);
    expect(printMessage.mock.calls[0][0]).toContain(
      `Script ${shown} is listed`
    );
    expect(outcome.run.hasFailures).toBe(true);
    expect(outcome.run.finish()).toBe(false);
  });

  test('the items listed after it are still looked at: a step that loops over the list goes on', () => {
    const run = new OperationRun({ unit: 'script' });
    const listed = ['plain-1', 5, 'plain-2', null, 'qa/b', 'plain-3'];
    const kept = listed.filter(
      (id) =>
        !refuseListedId({
          run,
          subject: 'Script',
          listedId: id,
          label: `script ${String(id)}`,
        })
    );

    expect(kept).toEqual(['plain-1', 'plain-2', 'plain-3']);
    expect(run.hasFailures).toBe(true);
    expect(run.finish()).toBe(false);
    expect(printMessage.mock.calls.map(([line]) => line).join('\n')).toMatch(
      /3 of 3 scripts failed/
    );
  });
});
