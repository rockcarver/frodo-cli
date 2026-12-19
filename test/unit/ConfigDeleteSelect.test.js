import { jest } from '@jest/globals';

/**
 * The select-plan-delete of the steps of `frodo config delete` that have no
 * regular delete with a plan (src/ops/ConfigDeleteSelect.ts): what is read, what
 * is said about what is kept and what would be deleted, and what a failed read
 * and a failed delete do to the answer. The library is not involved: the step
 * hands in what it lists and how it deletes.
 */
const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({
      msg: `${message ?? ''} ${error instanceof Error ? error.message : String(error)}`.trim(),
      type: 'error',
    }),
}));

const { selectPlanDelete } =
  await import('../../src/ops/ConfigDeleteSelect.ts');

const text = () => printed.map((entry) => entry.msg).join('\n');
beforeEach(() => {
  printed.length = 0;
});

/** A step of the type this module serves: it lists three objects, one of them kept. */
function step(overrides = {}) {
  const removed = [];
  const options = {
    noun: 'OAuth2 client',
    nouns: 'OAuth2 clients',
    realm: 'alpha',
    list: async () => [
      { id: 'one' },
      { id: 'me', keep: 'it is the identity this run uses' },
      { id: 'two' },
    ],
    remove: async ({ id }) => {
      removed.push(id);
    },
    dryRun: false,
    allowFailures: false,
    ...overrides,
  };
  return { options, removed };
}

describe('a delete', () => {
  test('deletes every object that has no reason to be kept, one by one, and says so', async () => {
    const { options, removed } = step();

    const outcome = await selectPlanDelete(options);

    expect(removed).toEqual(['one', 'two']);
    expect(outcome).toEqual({
      ok: true,
      selected: 2,
      left: 0,
      leftIds: [],
      unread: false,
      keptIds: ['me'],
    });
    expect(text()).toContain("Deleted OAuth2 client 'one' in realm 'alpha'.");
    expect(text()).toContain("Deleted OAuth2 client 'two' in realm 'alpha'.");
  });

  test('the line of an object that is deleted carries its note, in a plan and in a run, and the line of one without a note does not', async () => {
    const list = async () => [
      { id: 'one', note: ' (trusted providers: a, b)' },
      { id: 'two' },
    ];

    await selectPlanDelete(step({ list, dryRun: true }).options);
    await selectPlanDelete(step({ list }).options);

    expect(text()).toContain(
      "Dry run: would delete OAuth2 client 'one' in realm 'alpha' (trusted providers: a, b)."
    );
    expect(text()).toContain(
      "Deleted OAuth2 client 'one' in realm 'alpha' (trusted providers: a, b)."
    );
    expect(text()).toContain(
      "Dry run: would delete OAuth2 client 'two' in realm 'alpha'."
    );
    expect(text()).toContain("Deleted OAuth2 client 'two' in realm 'alpha'.");
  });

  test('names the ids that it kept, in a plan and in a run, also when nothing is left to delete', async () => {
    const list = async () => [
      { id: 'me', keep: 'it is the identity this run uses' },
      { id: 'pub', keep: 'another step deletes it' },
    ];

    const run = await selectPlanDelete(step({ list }).options);
    const plan = await selectPlanDelete(step({ list, dryRun: true }).options);

    expect(run.keptIds).toEqual(['me', 'pub']);
    expect(plan.keptIds).toEqual(['me', 'pub']);
    expect(run.selected).toBe(0);
  });

  test('the summary of failed circles of trust says "circles of trust", not "circle of trusts"', async () => {
    const { options } = step({
      noun: 'circle of trust',
      nouns: 'circles of trust',
      list: async () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      remove: async ({ id }) => {
        if (id !== 'c') throw new Error('refused');
      },
    });

    await selectPlanDelete(options);

    expect(text()).toMatch(/2 of 3 circles of trust failed/);
    expect(text()).not.toContain('circle of trusts');
  });

  test('a single failed circle of trust is not pluralised', async () => {
    const { options } = step({
      noun: 'circle of trust',
      nouns: 'circles of trust',
      list: async () => [{ id: 'a' }],
      remove: async () => {
        throw new Error('refused');
      },
    });

    await selectPlanDelete(options);

    expect(text()).toMatch(/1 of 1 circle of trust failed/);
  });

  test('names what it keeps and why, and never sends a delete for it', async () => {
    const { options, removed } = step();

    await selectPlanDelete(options);

    expect(text()).toContain(
      "Keeping OAuth2 client 'me' in realm 'alpha': it is the identity this run uses."
    );
    expect(removed).not.toContain('me');
  });

  test('a delete that fails does not stop the others: they are tried, one summary names the failure, and the answer is no', async () => {
    const { options, removed } = step({
      remove: async ({ id }) => {
        removed.push(id);
        if (id === 'one') throw new Error('refused');
      },
    });

    const outcome = await selectPlanDelete(options);

    expect(removed).toEqual(['one', 'two']);
    expect(outcome).toEqual({
      ok: false,
      selected: 2,
      left: 1,
      leftIds: ['one'],
      unread: false,
      keptIds: ['me'],
    });
    expect(text()).toContain("OAuth2 client 'one' in realm 'alpha'");
    expect(text()).toMatch(/1 of 2 OAuth2 clients failed/);
    expect(text()).not.toContain("Deleted OAuth2 client 'one'");
    expect(text()).toContain("Deleted OAuth2 client 'two'");
  });

  test('allowFailures forgives the failed delete, and the object is still counted as left', async () => {
    const { options } = step({
      allowFailures: true,
      remove: async ({ id }) => {
        if (id === 'one') throw new Error('refused');
      },
    });

    const outcome = await selectPlanDelete(options);

    expect(outcome).toEqual({
      ok: true,
      selected: 2,
      left: 1,
      leftIds: ['one'],
      unread: false,
      keptIds: ['me'],
    });
    expect(text()).toContain('--allow-failures');
  });

  test('an id that is not a plain name is refused before any delete: it is named, it counts as one failed item that is still there, and the others are still tried', async () => {
    const { options, removed } = step({
      list: async () => [
        { id: 'one' },
        { id: 'a?b' },
        { id: 7 },
        { id: 'two' },
      ],
    });

    const outcome = await selectPlanDelete(options);

    expect(removed).toEqual(['one', 'two']);
    expect(outcome).toEqual({
      ok: false,
      selected: 4,
      left: 2,
      leftIds: ['a?b', 7],
      unread: false,
      keptIds: [],
    });
    expect(text()).toContain(
      "OAuth2 client 'a?b' is listed in realm 'alpha' with an id that is not a plain name"
    );
    expect(text()).toContain(
      "OAuth2 client '7' is listed in realm 'alpha' with an id that is not a plain name"
    );
    expect(text()).toMatch(/2 of 4 OAuth2 clients failed/);
  });

  test('a plan refuses the same ids as a run, and allowFailures forgives the refusal as it forgives a failed delete', async () => {
    const list = async () => [{ id: 'one' }, { id: 'a/b' }];

    const plan = await selectPlanDelete(step({ list, dryRun: true }).options);
    const planned = text();
    printed.length = 0;
    const forgiven = await selectPlanDelete(
      step({ list, allowFailures: true }).options
    );

    expect(plan.ok).toBe(false);
    expect(plan.leftIds).toEqual(['a/b']);
    expect(planned).toContain("Dry run: would delete OAuth2 client 'one'");
    expect(planned).not.toContain("would delete OAuth2 client 'a/b'");
    // the summary of the plan counts the planned object as a run counts a delete one
    expect(planned).toMatch(/1 of 2 OAuth2 clients failed/);
    expect(forgiven.ok).toBe(true);
    expect(forgiven.leftIds).toEqual(['a/b']);
  });

  test('a step whose delete does not put the id into a path says so, and its ids are not held to a plain name', async () => {
    const { options, removed } = step({
      list: async () => [{ id: 'https://sp.example.com/a?b' }],
      idInPath: false,
    });

    const outcome = await selectPlanDelete(options);

    expect(removed).toEqual(['https://sp.example.com/a?b']);
    expect(outcome.ok).toBe(true);
    expect(text()).not.toContain('not a plain name');
  });

  test('a delete that answers false or nothing is a success: only a throw fails', async () => {
    const { options } = step({ remove: async () => false });

    const outcome = await selectPlanDelete(options);

    expect(outcome.ok).toBe(true);
    expect(outcome.left).toBe(0);
  });

  test('a failed delete is named in the summary with its type and its realm: with two realms it says which', async () => {
    const { options } = step({
      remove: async () => {
        throw new Error('refused');
      },
    });

    await selectPlanDelete(options);

    expect(text()).toContain("OAuth2 client 'one' in realm 'alpha': refused");
  });

  test('nothing to delete is no failure, and says so', async () => {
    const { options, removed } = step({ list: async () => [] });

    const outcome = await selectPlanDelete(options);

    expect(outcome).toEqual({
      ok: true,
      selected: 0,
      left: 0,
      leftIds: [],
      unread: false,
      keptIds: [],
    });
    expect(removed).toEqual([]);
    expect(text()).toContain(
      "No OAuth2 clients found to delete in realm 'alpha'."
    );
  });

  test('only what is kept: nothing is deleted, the kept ones are named, and it is no failure', async () => {
    const { options, removed } = step({
      list: async () => [
        { id: 'me', keep: 'it is the identity this run uses' },
      ],
    });

    const outcome = await selectPlanDelete(options);

    expect(outcome.ok).toBe(true);
    expect(removed).toEqual([]);
    expect(text()).toContain("Keeping OAuth2 client 'me'");
    expect(text()).toContain('No OAuth2 clients found to delete');
  });

  test('a step of the tenant has no realm in its lines', async () => {
    const { options } = step({ realm: undefined });

    await selectPlanDelete(options);

    expect(text()).toContain("Deleted OAuth2 client 'one'.");
    expect(text()).not.toContain('in realm');
  });

  test('an object is shown with its label when it has one, and the delete gets the object as it was listed', async () => {
    const received = [];
    const { options } = step({
      list: async () => [{ id: 'uuid-1', label: 'URL (uuid-1)' }],
      remove: async (candidate) => received.push(candidate),
    });

    await selectPlanDelete(options);

    expect(text()).toContain("Deleted OAuth2 client 'URL (uuid-1)'");
    expect(received).toEqual([{ id: 'uuid-1', label: 'URL (uuid-1)' }]);
  });

  test('a control character in a name is written out in every line: a name cannot change what a terminal shows', async () => {
    const { options } = step({
      list: async () => [{ id: 'a\u001b[2Jb' }, { id: 'c‮d', keep: 'because' }],
    });

    await selectPlanDelete(options);

    expect(text()).not.toContain('\u001b');
    expect(text()).not.toContain('‮');
    expect(text()).toContain('a\\u001b[2Jb');
    expect(text()).toContain('c\\u202ed');
  });
});

describe('a name that is very long', () => {
  // one hostile name must not fill the screen: every line that names an object shows at most 128 characters of it
  const LONG = 'n'.repeat(10000);
  const CUT = `${'n'.repeat(128)}...`;
  const lines = () => printed.map((entry) => entry.msg);

  test('is cut in the lines of a delete, a plan, a kept object and the summary of a failed one, and the delete gets the whole id', async () => {
    const received = [];
    const { options } = step({
      list: async () => [
        { id: LONG },
        { id: `k${LONG}`, keep: 'it is the identity this run uses' },
        { id: 'bad' },
      ],
      remove: async (candidate) => {
        received.push(candidate.id);
        if (candidate.id === 'bad') throw new Error('boom');
      },
      allowFailures: true,
    });

    await selectPlanDelete(options);
    await selectPlanDelete({ ...options, dryRun: true });

    expect(text()).toContain(`Deleted OAuth2 client '${CUT}' in realm 'alpha'.`);
    expect(text()).toContain(
      `Dry run: would delete OAuth2 client '${CUT}' in realm 'alpha'.`
    );
    expect(text()).toContain(
      `Keeping OAuth2 client 'k${'n'.repeat(127)}...' in realm 'alpha'`
    );
    expect(lines().filter((line) => line.length > 400)).toEqual([]);
    // the request carries the id as it was listed
    expect(received).toEqual([LONG, 'bad']);
  });

  test('is cut in the refusal of an id that is not a plain name, and in the summary of the failed item', async () => {
    const id = `a?${LONG}`;
    const { options } = step({ list: async () => [{ id }] });

    await selectPlanDelete(options);

    expect(text()).toContain(
      `OAuth2 client '${'a?'}${'n'.repeat(126)}...' is listed in realm 'alpha' with an id that is not a plain name`
    );
    expect(lines().filter((line) => line.length > 700)).toEqual([]);
    expect(text()).toContain("its id is not a plain name");
  });
});

describe('what cannot be read', () => {
  test('a list that cannot be read fails the step, names the type and the realm, deletes nothing, and no option forgives it', async () => {
    const { options, removed } = step({
      allowFailures: true,
      list: async () => {
        throw new Error('403');
      },
    });

    const outcome = await selectPlanDelete(options);

    expect(outcome.ok).toBe(false);
    // nothing is known about what is there: the step that goes on says so
    expect(outcome.unread).toBe(true);
    expect(outcome.leftIds).toEqual([]);
    expect(removed).toEqual([]);
    expect(text()).toContain(
      "Error reading the OAuth2 clients in realm 'alpha'"
    );
    expect(text()).not.toContain('No OAuth2 clients found');
  });
});

describe('a plan', () => {
  test('says what would be deleted, in the words of a delete, and sends no delete', async () => {
    const { options, removed } = step({ dryRun: true });

    const outcome = await selectPlanDelete(options);

    expect(removed).toEqual([]);
    expect(outcome).toEqual({
      ok: true,
      selected: 2,
      left: 0,
      leftIds: [],
      unread: false,
      keptIds: ['me'],
    });
    expect(text()).toContain(
      "Dry run: would delete OAuth2 client 'one' in realm 'alpha'."
    );
    expect(text()).toContain(
      "Dry run: would delete OAuth2 client 'two' in realm 'alpha'."
    );
    expect(text()).not.toContain('Deleted');
  });

  test('names what it would keep, exactly as a delete does', async () => {
    const plan = step({ dryRun: true });
    await selectPlanDelete(plan.options);
    const planned = text();
    printed.length = 0;
    const run = step();
    await selectPlanDelete(run.options);

    const kept = (output) =>
      output.split('\n').filter((line) => line.startsWith('Keeping'));
    expect(kept(planned)).toEqual(kept(text()));
    expect(kept(planned)).toHaveLength(1);
  });

  test('reads the list as a delete does: a list that cannot be read fails the plan too', async () => {
    const { options } = step({
      dryRun: true,
      list: async () => {
        throw new Error('403');
      },
    });

    const outcome = await selectPlanDelete(options);

    expect(outcome.ok).toBe(false);
  });
});
