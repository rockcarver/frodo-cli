import { jest } from '@jest/globals';

/**
 * The guard that keeps a journey which something outside the run still names
 * (src/ops/ConfigDeleteReferences.ts), and the journeys step that uses it
 * (src/ops/ConfigDeleteJourneys.ts), with the library replaced.
 */
const printed = [];
const found = {};
const deleted = [];
const regular = [];
let readJourneysError;
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error) => printed.push({ msg: String(error), type: 'error' }),
}));
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    authn: {
      journey: {
        readJourneys: async () => {
          if (readJourneysError) throw readJourneysError;
          return Object.keys(found).map((_id) => ({ _id }));
        },
        findJourneyReferences: async (id) => {
          const answer = found[id];
          if (answer instanceof Error) throw answer;
          return answer;
        },
        deleteJourney: async (id) => {
          deleted.push(id);
          return { status: 'success' };
        },
      },
      node: {
        findOrphanedNodes: async () => [],
        removeOrphanedNodes: async () => [],
      },
    },
  },
}));
jest.unstable_mockModule(
  '../../src/ops/configManager/FrConfigJourneysOps',
  () => ({
    configManagerDeleteJourneys: async (...args) => {
      regular.push(args);
      return true;
    },
  })
);

const { keepingReferences, keptJourneys, HOLDER_STEP } =
  await import('../../src/ops/ConfigDeleteReferences.ts');
const { deleteJourneysOfRealm } =
  await import('../../src/ops/ConfigDeleteJourneys.ts');

const client = {
  source: 'oauth2-client',
  id: 'rp',
  from: 'treeName',
  dependency: 'hard',
};
const saml = {
  source: 'saml2-provider',
  id: 'sp',
  from: 'x',
  dependency: 'hard',
};
const aiAgent = {
  source: 'ai-agent',
  id: 'bot',
  from: 'x',
  dependency: 'hard',
};
const theme = {
  source: 'theme',
  id: 't',
  name: 'T',
  from: 'linkedTrees',
  dependency: 'soft',
};
const setting = {
  source: 'authentication-settings',
  from: 'core.orgConfig',
  dependency: 'hard',
};
const other = {
  source: 'journey',
  journeyId: 'Outer',
  nodeId: 'n1',
  nodeType: 'InnerTreeEvaluatorNode',
  dependency: 'hard',
};

beforeEach(() => {
  printed.length = 0;
  deleted.length = 0;
  regular.length = 0;
  readJourneysError = undefined;
  for (const key of Object.keys(found)) delete found[key];
});

describe('keepingReferences: which holders keep a journey', () => {
  test.each([
    ['an OAuth2 client', client],
    ['a SAML provider', saml],
    ['an AI agent', aiAgent],
  ])('%s that this run has not deleted keeps it', (_name, reference) => {
    expect(keepingReferences([reference], new Set())).toEqual([reference]);
  });

  test.each([
    ['a theme', theme],
    ['a realm setting', setting],
    ['another journey', other],
  ])(
    '%s never keeps it: the regular delete of all journeys does not look at it',
    (_name, reference) => {
      expect(keepingReferences([reference], new Set())).toEqual([]);
    }
  );

  test('a holder that the run deleted before the journeys no longer keeps it', () => {
    expect(
      keepingReferences(
        [client, saml, aiAgent],
        new Set(['oauth-clients', 'agents', 'saml'])
      )
    ).toEqual([]);
    expect(keepingReferences([client, saml], new Set(['saml']))).toEqual([
      client,
    ]);
    // the AI agents are the step of the agents: the step of the OAuth2 clients does not clear them
    expect(
      keepingReferences([client, aiAgent], new Set(['oauth-clients']))
    ).toEqual([aiAgent]);
  });

  test('a holder that the step spared is still there: it keeps the journey that it names, and the holders that the step deleted do not', () => {
    const ran = new Set(['oauth-clients', 'agents', 'saml']);
    const spared = new Set(['oauth-clients:rp', 'agents:bot']);

    expect(keepingReferences([client, aiAgent, saml], ran, spared)).toEqual([
      client,
      aiAgent,
    ]);
    // another client of the same step, which was deleted, keeps nothing
    expect(
      keepingReferences([{ ...client, id: 'other' }], ran, spared)
    ).toEqual([]);
    // the same ids under the wrong step are no sparing
    expect(keepingReferences([client], ran, new Set(['agents:rp']))).toEqual(
      []
    );
  });

  test('a spared holder of a step that did not run keeps the journey anyway, and a setting is not a holder to spare', () => {
    expect(
      keepingReferences([client], new Set(), new Set(['oauth-clients:rp']))
    ).toEqual([client]);
    expect(
      keepingReferences([setting], new Set(['x']), new Set(['x:undefined']))
    ).toEqual([]);
  });

  test('every sort of holder that a journey can have is mapped to the step that deletes it, or to none', () => {
    expect(HOLDER_STEP['oauth2-client']).toBe('oauth-clients');
    expect(HOLDER_STEP['ai-agent']).toBe('agents');
    expect(HOLDER_STEP['saml2-provider']).toBe('saml');
    expect(HOLDER_STEP['authentication-settings']).toBeUndefined();
    expect(HOLDER_STEP.theme).toBe('themes');
  });
});

describe('keptJourneys reads what names each journey', () => {
  test('keeps the journeys that a client names, with the holder in the reason, and no other', async () => {
    found.Login = [];
    found.Payment = [client];
    found.Plain = [theme];

    const kept = await keptJourneys(['Login', 'Payment', 'Plain'], new Set());

    expect(kept).toEqual([
      {
        id: 'Payment',
        because: [expect.stringContaining("OAuth2 client 'rp'")],
        unreadable: false,
        identity: [],
      },
    ]);
  });

  test('names the holders that are the identity of the run, by their id, whatever their type', async () => {
    found.Login = [{ ...client, id: 'service-account' }];
    found.Payment = [aiAgent, client];
    found.Checkout = [{ ...saml, id: 'sa-1' }];
    const self = [
      { category: 'service account', id: 'sa-1' },
      { category: 'admin client', id: 'service-account' },
    ];

    const kept = await keptJourneys(
      ['Login', 'Payment', 'Checkout'],
      new Set(),
      self
    );

    expect(kept.map(({ id, identity }) => [id, identity.length])).toEqual([
      ['Login', 1],
      ['Payment', 0],
      ['Checkout', 1],
    ]);
    expect(kept[0].identity[0]).toContain("OAuth2 client 'service-account'");
  });

  test('reads what the steps spared: the journey that a spared holder names is kept, the journey of a deleted one is not', async () => {
    found.Login = [{ ...client, id: 'idmAdminClient' }];
    found.Payment = [client];

    const kept = await keptJourneys(
      ['Login', 'Payment'],
      new Set(['oauth-clients']),
      [],
      new Set(['oauth-clients:idmAdminClient'])
    );

    expect(kept.map(({ id }) => id)).toEqual(['Login']);
  });

  test('without the identities of the run no holder is one', async () => {
    found.Login = [{ ...client, id: 'service-account' }];

    const kept = await keptJourneys(['Login'], new Set());

    expect(kept[0].identity).toEqual([]);
  });

  test('a journey whose references cannot be read is kept: nothing is known about it', async () => {
    found.Login = new Error('Error reading the OAuth2 clients');

    const kept = await keptJourneys(['Login'], new Set());

    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ id: 'Login', unreadable: true });
    expect(kept[0].because[0]).toContain('Error reading the OAuth2 clients');
  });
});

describe('the journeys step', () => {
  const run = (overrides = {}) =>
    deleteJourneysOfRealm({
      realm: 'alpha',
      dryRun: false,
      allowFailures: false,
      force: false,
      before: new Set(),
      ...overrides,
    });

  test('when nothing is kept it is the regular delete of all journeys, as it is', async () => {
    found.Login = [];
    found.Payment = [theme];

    const outcome = await run();

    expect(outcome).toEqual({ ok: true, kept: [] });
    expect(regular).toEqual([[undefined, 'alpha', false, false]]);
    expect(deleted).toEqual([]);
  });

  test('a journey that a client names is kept and the others are deleted one by one', async () => {
    found.Login = [];
    found.Payment = [client];
    found.Plain = [];

    const outcome = await run();

    expect(deleted).toEqual(['Login', 'Plain']);
    expect(regular).toEqual([]);
    expect(outcome.ok).toBe(true);
    expect(outcome.kept).toEqual(["journey 'Payment' in realm 'alpha'"]);
    expect(
      printed.find((entry) => entry.msg.startsWith("Kept: journey 'Payment'"))
    ).toMatchObject({ type: 'error' });
    expect(printed.map((entry) => entry.msg).join('\n')).toContain(
      'Delete what names it first, or use --force.'
    );
  });

  test('a dry run sends no delete, and says what is kept', async () => {
    found.Login = [];
    found.Payment = [client];

    const outcome = await run({ dryRun: true });

    expect(deleted).toEqual([]);
    expect(printed.map((entry) => entry.msg)).toContain(
      "Dry run: would delete journey 'Login' in realm 'alpha'."
    );
    expect(outcome.kept).toEqual(["journey 'Payment' in realm 'alpha'"]);
  });

  test('--force hands the kept journey to the regular forced delete, which clears it, and keeps nothing', async () => {
    found.Login = [];
    found.Payment = [client];

    const outcome = await run({ force: true });

    expect(deleted).toEqual(['Login']);
    expect(regular).toEqual([
      ['Payment', 'alpha', false, false, { force: true }],
    ]);
    expect(outcome).toEqual({ ok: true, kept: [] });
  });

  test('--force does not delete a journey whose holders could not be read: it is kept, nothing is cleared, and the answer says so', async () => {
    found.Login = new Error('Error reading the OAuth2 clients');
    found.Plain = [];

    const outcome = await run({ force: true });

    // the one that could not be checked is kept; nothing of it is sent to the
    // regular forced delete, which would delete it without the check
    expect(regular).toEqual([]);
    expect(deleted).toEqual(['Plain']);
    expect(outcome.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
    expect(printed.map((entry) => entry.msg).join('\n')).toContain(
      'and --force does not delete it either'
    );
  });

  test('--force still clears and deletes a journey whose holders were read, next to one that was not', async () => {
    found.Login = [];
    found.Payment = [client];
    // a lookup that fails for this journey only
    found.Checkout = new Error('Error reading the SAML providers');

    const outcome = await run({ force: true });

    expect(regular).toEqual([
      ['Payment', 'alpha', false, false, { force: true }],
    ]);
    expect(deleted).toEqual(['Login']);
    expect(outcome.kept).toEqual(["journey 'Checkout' in realm 'alpha'"]);
  });

  describe('a journey that the identity of the run names', () => {
    const self = [
      { category: 'service account', id: 'sa-1' },
      { category: 'admin client', id: 'idmAdminClient' },
    ];
    const identityClient = { ...client, id: 'idmAdminClient' };

    test('is kept, with exit-code-1 semantics, and the line says why', async () => {
      found.Login = [identityClient];
      found.Plain = [];

      const outcome = await run({ self });

      expect(deleted).toEqual(['Plain']);
      expect(outcome.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
      expect(printed.map((entry) => entry.msg).join('\n')).toContain(
        "OAuth2 client 'idmAdminClient' (treeName) is the identity this run uses: it is never deleted or cleared, so the journey stays, also with --force."
      );
    });

    test('is kept also with --force: nothing is cleared, nothing is sent to the regular forced delete', async () => {
      found.Login = [identityClient];
      found.Payment = [client];
      found.Plain = [];

      const outcome = await run({ self, force: true });

      // the journey of an ordinary client is cleared and deleted as before; the identity's is not touched
      expect(regular).toEqual([
        ['Payment', 'alpha', false, false, { force: true }],
      ]);
      expect(deleted).toEqual(['Plain']);
      expect(outcome.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
    });

    test('is kept also when an ordinary holder names it too, and in a plan with --force', async () => {
      found.Login = [identityClient, client];

      const run1 = await run({ self, force: true });
      const run2 = await run({ self, force: true, dryRun: true });

      expect(regular).toEqual([]);
      expect(run1.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
      expect(run2.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
    });

    test('the plan and the run agree on a spared identity that names nothing next to an ordinary holder that names Payment: Payment goes', async () => {
      found.Login = [];
      found.Payment = [client];
      const before = new Set(['oauth-clients']);
      // the step spared idmAdminClient, which names nothing; rp is deleted before the journeys
      const stillThere = new Set(['oauth-clients:idmAdminClient']);

      const planned = await run({ self, before, stillThere, dryRun: true });
      const real = await run({ self, before, stillThere });

      expect(planned.kept).toEqual([]);
      expect(real.kept).toEqual([]);
    });

    test('a spared identity that names Login keeps Login in the plan and in the run, and Payment, named by an ordinary holder that the step deletes, goes', async () => {
      found.Login = [identityClient];
      found.Payment = [client];
      const before = new Set(['oauth-clients']);
      const stillThere = new Set(['oauth-clients:idmAdminClient']);

      const planned = await run({ self, before, stillThere, dryRun: true });
      const real = await run({ self, before, stillThere });

      expect(planned.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
      expect(real.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
      expect(deleted).toEqual(['Payment']);
    });

    test('without the identities handed to the step the same holder is cleared by --force (the control)', async () => {
      found.Login = [identityClient];

      const outcome = await run({ force: true });

      expect(regular).toEqual([
        ['Login', 'alpha', false, false, { force: true }],
      ]);
      expect(outcome.kept).toEqual([]);
    });
  });

  test('a dry run with --force keeps it too, with the same answer as the run', async () => {
    found.Login = new Error('Error reading the OAuth2 clients');

    const outcome = await run({ force: true, dryRun: true });

    expect(deleted).toEqual([]);
    expect(regular).toEqual([]);
    expect(outcome.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
  });

  test('a holder that was deleted before the journeys keeps nothing', async () => {
    found.Payment = [client, saml];

    const outcome = await run({ before: new Set(['oauth-clients', 'saml']) });

    expect(outcome).toEqual({ ok: true, kept: [] });
    expect(regular).toHaveLength(1);
  });

  test('journeys that cannot be listed are a failed step, and nothing is deleted', async () => {
    readJourneysError = new Error('cannot list');

    const outcome = await run();

    expect(outcome).toEqual({ ok: false, kept: [] });
    expect(deleted).toEqual([]);
    expect(regular).toEqual([]);
  });

  test('a journey whose references cannot be read is kept, and the answer says so', async () => {
    found.Login = new Error('Error reading the SAML providers');

    const outcome = await run();

    expect(deleted).toEqual([]);
    expect(outcome.kept).toEqual(["journey 'Login' in realm 'alpha'"]);
    expect(printed.map((entry) => entry.msg).join('\n')).toContain(
      'could not be read'
    );
  });

  test.each([[false], [true]])(
    'a journey that is kept by name stays, and is counted as still there (dry run: %s)',
    async (dryRun) => {
      found.Login = [];
      found.Plain = [];

      const outcome = await run({
        dryRun,
        keep: (id) => (id === 'Login' ? 'kept by the preset' : undefined),
      });

      expect(outcome.stays).toEqual(['Login']);
      expect(deleted).not.toContain('Login');
    }
  );
});
