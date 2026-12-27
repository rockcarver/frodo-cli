import { jest } from '@jest/globals';

/**
 * The steps of `frodo config delete` for the OAuth2 clients, the agents and AI
 * agents, and the SAML providers and circles of trust of a realm (src/ops/ConfigDeleteHolders.ts):
 * what each lists, what it keeps (the identity of the run, the software
 * publishers, a circle of trust that still lists a provider that was not
 * deleted) and what it deletes. The library is
 * replaced by one that records what it was asked.
 */
const printed = [];
// the rule of the circles of trust is the one of frodo saml cot delete (CirclesOfTrustOps), which brings the whole console with it
const realConsole = await import('../../src/utils/terminal/Console.ts');
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...realConsole,
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({
      msg: `${message ?? ''} ${error instanceof Error ? error.message : String(error)}`.trim(),
      type: 'error',
    }),
}));

const tenant = {
  clients: [],
  agents: [],
  aiAgents: [],
  // the status that the list of the AI agents answers when it fails with an HTTP answer: 404 for a realm whose server does not offer the type
  aiAgentsStatus: undefined,
  providers: [],
  circles: [],
  dropsDeletedProviders: false,
  calls: [],
  fail: new Set(),
};
const attempt = (call, key) => {
  tenant.calls.push(call);
  if (tenant.fail.has(key)) throw new Error(`refused ${key}`);
};
/** What the library throws for a request that the server answered with a status: a FrodoError that wraps the error of the request. */
const httpFailure = (what, status) =>
  Object.assign(new Error(`Error reading alpha realm ${what}`), {
    httpStatus: status,
    originalErrors: [
      Object.assign(new Error(`Request failed with status code ${status}`), {
        response: { status },
      }),
    ],
  });
const read = (name, value) => {
  tenant.calls.push(`read ${name}`);
  if (tenant.fail.has(`read ${name}`)) throw new Error('403');
  return value;
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  // the identities are read from the state by ConfigDeleteSelf, which this file imports for isSelf
  state: {},
  frodo: {
    // read when CirclesOfTrustOps is loaded, which the circles of this file are judged by
    utils: {},
    oauth2oidc: {
      client: {
        readOAuth2Clients: async () => read('clients', tenant.clients),
        deleteOAuth2Client: async (id) => attempt(`delete client ${id}`, id),
      },
    },
    agent: {
      readAgents: async (global) =>
        read(`agents global=${global}`, tenant.agents),
      deleteAgent: async (id) => attempt(`delete agent ${id}`, id),
      // library 5.0.0-71 does not list a type that has a module of its own (the AI agents) in `readAgentTypes`, so the step
      // cannot ask the type list: the list of the AI agents is the question, and a realm of a deployment without the type answers 404
      readAIAgents: async (identity) => {
        if (tenant.aiAgentsStatus) {
          tenant.calls.push(`read ai agents identity=${identity}`);
          throw httpFailure('AI agents', tenant.aiAgentsStatus);
        }
        return read(`ai agents identity=${identity}`, tenant.aiAgents);
      },
      deleteAIAgent: async (id) => attempt(`delete ai agent ${id}`, id),
    },
    saml2: {
      entityProvider: {
        readSaml2ProviderStubs: async () => read('providers', tenant.providers),
        deleteSaml2Provider: async (id) => attempt(`delete provider ${id}`, id),
      },
      circlesOfTrust: {
        readCirclesOfTrust: async () =>
          read(
            'circles',
            tenant.dropsDeletedProviders
              ? tenant.circles.map((circle) => ({
                  ...circle,
                  // a tenant that removes a deleted provider from its circles: what it lists is what was left
                  trustedProviders: circle.trustedProviders?.filter(
                    (entry) =>
                      !tenant.calls.includes(
                        `delete provider ${entry.replace(/\|saml2$/, '')}`
                      ) || tenant.fail.has(entry.replace(/\|saml2$/, ''))
                  ),
                }))
              : tenant.circles
          ),
        deleteCircleOfTrust: async (id) =>
          attempt(`delete circle ${id}`, `circle ${id}`),
      },
    },
  },
}));

const { sortOut } = await import('../../src/ops/CirclesOfTrustOps.ts');
const {
  deleteOAuth2ClientsOfRealm,
  deleteAgentsOfRealm,
  deleteSamlProvidersOfRealm,
  circleOfTrustCandidates,
  oauth2ClientCandidates,
  agentCandidates,
  aiAgentCandidates,
  samlProviderCandidates,
} = await import('../../src/ops/ConfigDeleteHolders.ts');

const text = () => printed.map((entry) => entry.msg).join('\n');
const deletes = () => tenant.calls.filter((call) => call.startsWith('delete'));
const self = [
  { category: 'service account', id: 'sa-1' },
  { category: 'admin client', id: 'service-account' },
];
const run = (step, overrides = {}) =>
  step({
    realm: 'alpha',
    dryRun: false,
    allowFailures: false,
    self,
    ...overrides,
  });

beforeEach(() => {
  printed.length = 0;
  Object.assign(tenant, {
    clients: [{ _id: 'rp-1' }, { _id: 'rp-2' }],
    agents: [
      { _id: 'web-1', _type: { _id: 'WebAgent' } },
      { _id: 'pub-1', _type: { _id: 'SoftwarePublisher' } },
    ],
    aiAgentsStatus: undefined,
    aiAgents: [{ _id: 'ai-1' }],
    providers: [{ entityId: 'urn:sp:b' }, { entityId: 'urn:sp:a' }],
    circles: [
      { _id: 'cot-1', trustedProviders: ['urn:sp:a|saml2', 'urn:sp:b|saml2'] },
      { _id: 'cot-2', trustedProviders: [] },
    ],
    dropsDeletedProviders: false,
    calls: [],
    fail: new Set(),
  });
});

describe('the OAuth2 clients', () => {
  test('deletes every client of the realm', async () => {
    const outcome = await run(deleteOAuth2ClientsOfRealm);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(deletes()).toEqual(['delete client rp-1', 'delete client rp-2']);
  });

  test.each(['service-account', 'sa-1'])(
    'keeps the client that the run logs in with (%s), says so, and sends no delete for it',
    async (id) => {
      tenant.clients.push({ _id: id });

      const outcome = await run(deleteOAuth2ClientsOfRealm);

      expect(outcome.ok).toBe(true);
      expect(deletes()).not.toContain(`delete client ${id}`);
      expect(deletes()).toHaveLength(2);
      expect(text()).toContain(
        `Keeping OAuth2 client '${id}' in realm 'alpha': it is the identity this run uses.`
      );
    }
  );

  test('a client that is not the identity is deleted even when its name looks like it', async () => {
    tenant.clients.push(
      { _id: 'service-account-2' },
      { _id: 'Service-Account' }
    );

    await run(deleteOAuth2ClientsOfRealm);

    expect(deletes()).toContain('delete client service-account-2');
    expect(deletes()).toContain('delete client Service-Account');
  });

  test('a plan names what it keeps and sends no delete', async () => {
    tenant.clients.push({ _id: 'service-account' });

    await run(deleteOAuth2ClientsOfRealm, { dryRun: true });

    expect(deletes()).toEqual([]);
    expect(text()).toContain("Keeping OAuth2 client 'service-account'");
    expect(text()).toContain(
      "Dry run: would delete OAuth2 client 'rp-1' in realm 'alpha'."
    );
  });

  test('clients that cannot be read fail the step and nothing is deleted', async () => {
    tenant.fail.add('read clients');

    const outcome = await run(deleteOAuth2ClientsOfRealm, {
      allowFailures: true,
    });

    expect(outcome.ok).toBe(false);
    expect(deletes()).toEqual([]);
  });

  test('a delete that fails fails the step and not the other clients; allow failures forgives it', async () => {
    tenant.fail.add('rp-1');

    expect((await run(deleteOAuth2ClientsOfRealm)).ok).toBe(false);
    expect(deletes()).toEqual(['delete client rp-1', 'delete client rp-2']);
    tenant.calls = [];
    expect(
      (await run(deleteOAuth2ClientsOfRealm, { allowFailures: true })).ok
    ).toBe(true);
  });
});

describe('the agents and the AI agents', () => {
  test('deletes the agents, then the AI agents, and leaves the software publishers to their own step', async () => {
    const outcome = await run(deleteAgentsOfRealm);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(deletes()).toEqual(['delete agent web-1', 'delete ai agent ai-1']);
    expect(text()).toContain(
      "Keeping agent 'pub-1' in realm 'alpha': the software publishers step deletes it."
    );
  });

  test('reads the agents of the realm and the AI agents without the identity that the tenant keeps for them', async () => {
    await run(deleteAgentsOfRealm);

    expect(tenant.calls.filter((call) => call.startsWith('read'))).toEqual([
      'read agents global=false',
      'read ai agents identity=false',
    ]);
  });

  test('an AI agent that the tenant lists with the other agents is deleted once, as an AI agent', async () => {
    tenant.agents.push({ _id: 'ai-1', _type: { _id: 'AIAgent' } });

    await run(deleteAgentsOfRealm);

    expect(deletes().filter((call) => call.includes('ai-1'))).toEqual([
      'delete ai agent ai-1',
    ]);
  });

  test('keeps the agent and the AI agent that are the identity of the run', async () => {
    tenant.agents.push({ _id: 'sa-1', _type: { _id: 'WebAgent' } });
    tenant.aiAgents.push({ _id: 'service-account' });

    await run(deleteAgentsOfRealm);

    expect(deletes()).toEqual(['delete agent web-1', 'delete ai agent ai-1']);
    expect(text()).toContain("Keeping agent 'sa-1'");
    expect(text()).toContain("Keeping AI agent 'service-account'");
  });

  test('both are tried when the first fails, and the step fails', async () => {
    tenant.fail.add('web-1');

    const outcome = await run(deleteAgentsOfRealm);

    expect(outcome.ok).toBe(false);
    expect(deletes()).toEqual(['delete agent web-1', 'delete ai agent ai-1']);
  });

  test('agents that cannot be read fail the step, and the AI agents are still handled', async () => {
    tenant.fail.add('read agents global=false');

    const outcome = await run(deleteAgentsOfRealm, { allowFailures: true });

    expect(outcome.ok).toBe(false);
    expect(deletes()).toEqual(['delete ai agent ai-1']);
  });

  test('AI agents that cannot be read fail the step, and the agents are deleted', async () => {
    tenant.fail.add('read ai agents identity=false');

    const outcome = await run(deleteAgentsOfRealm, { allowFailures: true });

    expect(outcome.ok).toBe(false);
    expect(deletes()).toEqual(['delete agent web-1']);
    expect(text()).toContain("Error reading the AI agents in realm 'alpha'");
  });

  test('a plan sends no delete and names both', async () => {
    await run(deleteAgentsOfRealm, { dryRun: true });

    expect(deletes()).toEqual([]);
    expect(text()).toContain("Dry run: would delete agent 'web-1'");
    expect(text()).toContain("Dry run: would delete AI agent 'ai-1'");
  });
});

describe('the SAML providers', () => {
  test('deletes every provider by its entity id, in the order of the entity ids', async () => {
    const outcome = await run(deleteSamlProvidersOfRealm);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(deletes().filter((call) => call.includes('provider'))).toEqual([
      'delete provider urn:sp:a',
      'delete provider urn:sp:b',
    ]);
  });

  test('providers that cannot be read fail the step', async () => {
    tenant.fail.add('read providers');

    expect((await run(deleteSamlProvidersOfRealm)).ok).toBe(false);
    expect(deletes()).toEqual([]);
  });

  test('a plan sends no delete', async () => {
    await run(deleteSamlProvidersOfRealm, { dryRun: true });

    expect(deletes()).toEqual([]);
    expect(text()).toContain(
      "Dry run: would delete SAML provider 'urn:sp:a' in realm 'alpha'."
    );
  });
});

describe('the circles of trust', () => {
  test('are deleted after the providers that they list, each by its id', async () => {
    const outcome = await run(deleteSamlProvidersOfRealm);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(tenant.calls).toEqual([
      'read providers',
      // what the circles list before anything is deleted, for the lines
      'read circles',
      'delete provider urn:sp:a',
      'delete provider urn:sp:b',
      'read circles',
      'delete circle cot-1',
      'delete circle cot-2',
    ]);
    // the line of a circle names the providers that it lists, and a circle that lists none says nothing
    expect(text()).toContain(
      "Deleted circle of trust 'cot-1' in realm 'alpha' (trusted providers: urn:sp:a, urn:sp:b)."
    );
    expect(text()).toContain(
      "Deleted circle of trust 'cot-2' in realm 'alpha'."
    );
  });

  test('are read after the providers were deleted, so that what they still list is what is still there', async () => {
    await run(deleteSamlProvidersOfRealm);

    const lastProvider = tenant.calls.lastIndexOf('delete provider urn:sp:b');
    expect(tenant.calls.lastIndexOf('read circles')).toBeGreaterThan(
      lastProvider
    );
  });

  test('the lines of a plan and of a run name the same providers, also on a tenant that removes a deleted provider from its circles', async () => {
    tenant.dropsDeletedProviders = true;

    await run(deleteSamlProvidersOfRealm, { dryRun: true });
    const plan = text();
    printed.length = 0;
    tenant.calls = [];
    await run(deleteSamlProvidersOfRealm);

    expect(plan).toContain(
      "Dry run: would delete circle of trust 'cot-1' in realm 'alpha' (trusted providers: urn:sp:a, urn:sp:b)."
    );
    expect(text()).toContain(
      "Deleted circle of trust 'cot-1' in realm 'alpha' (trusted providers: urn:sp:a, urn:sp:b)."
    );
  });

  test('circles that cannot be read are reported once, when they are read after the providers: the first read is only for the lines', async () => {
    tenant.fail.add('read circles');

    const outcome = await run(deleteSamlProvidersOfRealm, {
      allowFailures: true,
    });

    expect(outcome.ok).toBe(false);
    expect(
      printed.filter((entry) =>
        entry.msg.includes(
          "Error reading the circles of trust in realm 'alpha'"
        )
      )
    ).toHaveLength(1);
    // the providers were deleted all the same
    expect(deletes()).toEqual([
      'delete provider urn:sp:a',
      'delete provider urn:sp:b',
    ]);
  });

  test('a circle that lists a provider that was not deleted is kept, named with that provider, and the step is a refusal that no option forgives', async () => {
    tenant.fail.add('urn:sp:b');

    const outcome = await run(deleteSamlProvidersOfRealm, {
      allowFailures: true,
    });

    // the failed provider is forgiven, the kept circle is not
    expect(outcome.ok).toBe(true);
    expect(outcome.kept).toEqual(["circle of trust 'cot-1' in realm 'alpha'"]);
    // the circle is still there: what it names counts for the look-up of the ESVs
    expect(outcome.stays).toEqual(['cot-1']);
    expect(deletes()).toEqual([
      'delete provider urn:sp:a',
      'delete provider urn:sp:b',
      'delete circle cot-2',
    ]);
    expect(text()).toContain(
      "Keeping circle of trust 'cot-1' in realm 'alpha': it still lists the SAML provider 'urn:sp:b', which was not deleted. Use --force to delete it anyway, the provider stays."
    );
  });

  describe('with --force', () => {
    test('a circle that lists a provider that was not deleted is deleted anyway, the provider stays, nothing is kept, and the line says so and names the providers', async () => {
      tenant.fail.add('urn:sp:b');

      const outcome = await run(deleteSamlProvidersOfRealm, {
        allowFailures: true,
        force: true,
      });

      expect(outcome).toEqual({ ok: true, kept: [], left: 1, spared: [] });
      expect(deletes()).toEqual([
        'delete provider urn:sp:a',
        'delete provider urn:sp:b',
        'delete circle cot-1',
        'delete circle cot-2',
      ]);
      expect(text()).not.toContain('Keeping circle of trust');
      expect(text()).toContain(
        "Deleted circle of trust 'cot-1' in realm 'alpha' (trusted providers: urn:sp:a, urn:sp:b; it still lists the SAML provider 'urn:sp:b', which was not deleted, and --force deletes it anyway)."
      );
      // a circle that lists no provider needs no force and says nothing about it
      expect(text()).toContain(
        "Deleted circle of trust 'cot-2' in realm 'alpha'."
      );
    });

    test('without --force the same run keeps the circle (exit code 1 for the step), with --force it does not: the difference is the flag', async () => {
      tenant.fail.add('urn:sp:b');

      const kept = await run(deleteSamlProvidersOfRealm, {
        allowFailures: true,
      });
      tenant.calls = [];
      const forced = await run(deleteSamlProvidersOfRealm, {
        allowFailures: true,
        force: true,
      });

      expect(kept.kept).toHaveLength(1);
      expect(forced.kept).toEqual([]);
    });

    test('a circle that lists no provider that is still there is deleted without --force and with it, by the same lines', async () => {
      tenant.circles = [
        { _id: 'empty' },
        { _id: 'gone', trustedProviders: ['urn:sp:a|saml2'] },
      ];

      await run(deleteSamlProvidersOfRealm);
      const plain = text();
      printed.length = 0;
      tenant.calls = [];
      await run(deleteSamlProvidersOfRealm, { force: true });

      expect(text()).toBe(plain);
      expect(plain).toContain(
        "Deleted circle of trust 'gone' in realm 'alpha' (trusted providers: urn:sp:a)."
      );
    });

    test('providers that cannot be read: no circle is read or deleted, also with --force, and the line says that --force does not change it', async () => {
      tenant.fail.add('read providers');

      const outcome = await run(deleteSamlProvidersOfRealm, {
        allowFailures: true,
        force: true,
      });

      expect(outcome.ok).toBe(false);
      expect(outcome.kept).toEqual(["circles of trust of realm 'alpha'"]);
      expect(tenant.calls).toEqual(['read providers']);
      expect(text()).toContain(
        'and --force does not delete them either: it deletes only what it has read'
      );
    });

    test('without --force the line about unreadable providers does not mention it', async () => {
      tenant.fail.add('read providers');

      await run(deleteSamlProvidersOfRealm);

      expect(text()).not.toContain('--force');
    });

    test('a plan names the providers that a circle lists, with and without --force, and deletes none', async () => {
      for (const force of [false, true]) {
        printed.length = 0;
        tenant.calls = [];
        await run(deleteSamlProvidersOfRealm, { dryRun: true, force });

        expect(deletes()).toEqual([]);
        expect(text()).toContain(
          "Dry run: would delete circle of trust 'cot-1' in realm 'alpha' (trusted providers: urn:sp:a, urn:sp:b)."
        );
      }
    });

    test('a circle that fails to delete is one failed item with --force as it is without it', async () => {
      tenant.fail.add('urn:sp:b');
      tenant.fail.add('circle cot-1');

      const outcome = await run(deleteSamlProvidersOfRealm, { force: true });

      expect(outcome.ok).toBe(false);
      expect(outcome.left).toBe(2);
      expect(deletes()).toContain('delete circle cot-2');
    });
  });

  test('a circle that lists only providers that were deleted, or none, or one that is not in the realm, is deleted', async () => {
    tenant.circles = [
      { _id: 'dangling', trustedProviders: ['urn:sp:gone|saml2'] },
      { _id: 'empty', trustedProviders: [] },
      { _id: 'both', trustedProviders: ['urn:sp:a|saml2', 'urn:sp:b|saml2'] },
    ];

    const outcome = await run(deleteSamlProvidersOfRealm);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(
      deletes().filter((call) => call.startsWith('delete circle'))
    ).toEqual([
      'delete circle dangling',
      'delete circle empty',
      'delete circle both',
    ]);
  });

  test('a circle that does not say which providers it lists is kept, with and without --force, in a run and in a plan, as the delete of the circles does: the step fails and --allow-failures does not forgive it', async () => {
    tenant.circles = [
      { _id: 'silent' },
      { _id: 'odd', trustedProviders: ['urn:sp:a|saml2', 7] },
      { _id: 'empty', trustedProviders: [] },
    ];

    for (const overrides of [
      {},
      { force: true },
      { allowFailures: true },
      { dryRun: true },
    ]) {
      printed.length = 0;
      tenant.calls = [];

      const outcome = await run(deleteSamlProvidersOfRealm, overrides);

      expect(outcome.kept).toEqual([
        "circle of trust 'silent' in realm 'alpha'",
        "circle of trust 'odd' in realm 'alpha'",
      ]);
      expect(text()).toContain(
        "Keeping circle of trust 'silent' in realm 'alpha': it does not say which providers it lists"
      );
      expect(
        deletes().filter((call) => call.startsWith('delete circle'))
      ).toEqual(overrides.dryRun ? [] : ['delete circle empty']);
    }
  });

  test('a circle that fails to delete does not stop the others; the step fails, and allow failures forgives it', async () => {
    tenant.fail.add('circle cot-1');

    const failed = await run(deleteSamlProvidersOfRealm);

    expect(failed.ok).toBe(false);
    expect(deletes()).toContain('delete circle cot-2');
    expect(text()).toContain("circle of trust 'cot-1' in realm 'alpha'");
    tenant.calls = [];
    expect(
      (await run(deleteSamlProvidersOfRealm, { allowFailures: true })).ok
    ).toBe(true);
  });

  test('circles that cannot be read fail the step, whatever allow failures says, and the providers are deleted', async () => {
    tenant.fail.add('read circles');

    const outcome = await run(deleteSamlProvidersOfRealm, {
      allowFailures: true,
    });

    expect(outcome.ok).toBe(false);
    expect(deletes()).toEqual([
      'delete provider urn:sp:a',
      'delete provider urn:sp:b',
    ]);
    expect(text()).toContain(
      "Error reading the circles of trust in realm 'alpha'"
    );
  });

  test('providers that cannot be read: nobody knows which are still there, so no circle is read or deleted, and every circle is kept', async () => {
    tenant.fail.add('read providers');

    const outcome = await run(deleteSamlProvidersOfRealm, {
      allowFailures: true,
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.kept).toEqual(["circles of trust of realm 'alpha'"]);
    expect(tenant.calls).toEqual(['read providers']);
    expect(text()).toContain(
      "Not deleting the circles of trust of realm 'alpha'"
    );
  });

  test('a plan names the circles as it names the rest, deletes none, and keeps none for a provider that it would delete', async () => {
    const outcome = await run(deleteSamlProvidersOfRealm, { dryRun: true });

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(deletes()).toEqual([]);
    expect(text()).toContain(
      "Dry run: would delete circle of trust 'cot-1' in realm 'alpha' (trusted providers: urn:sp:a, urn:sp:b)."
    );
    expect(text()).toContain(
      "Dry run: would delete circle of trust 'cot-2' in realm 'alpha'."
    );
    expect(text()).not.toContain('Keeping circle of trust');
  });

  test('a realm without circles says so, and is no failure', async () => {
    tenant.circles = [];

    const outcome = await run(deleteSamlProvidersOfRealm);

    expect(outcome.ok).toBe(true);
    expect(text()).toContain(
      "No circles of trust found to delete in realm 'alpha'."
    );
  });
});

describe('a holder that was left behind is counted, whatever --allow-failures says', () => {
  // the runner counts a step among the steps that ran before the journeys only when it left nothing:
  // an object that is still there still names its journey
  test.each([
    ['an OAuth2 client', deleteOAuth2ClientsOfRealm, 'rp-1'],
    ['an agent', deleteAgentsOfRealm, 'web-1'],
    ['an AI agent', deleteAgentsOfRealm, 'ai-1'],
    ['a SAML provider', deleteSamlProvidersOfRealm, 'urn:sp:a'],
  ])(
    'a failed delete of %s is one object left: the step is ok with --allow-failures and fails without, and either way it left one',
    async (_name, step, id) => {
      tenant.fail.add(id);

      const forgiven = await run(step, { allowFailures: true });
      expect(forgiven.ok).toBe(true);
      expect(forgiven.left).toBe(1);

      tenant.calls = [];
      const refused = await run(step);
      expect(refused.ok).toBe(false);
      expect(refused.left).toBe(1);
    }
  );

  test('the objects left are summed over the agents and the AI agents of the step', async () => {
    tenant.fail.add('web-1');
    tenant.fail.add('ai-1');

    const outcome = await run(deleteAgentsOfRealm, { allowFailures: true });

    expect(outcome).toEqual({ ok: true, kept: [], left: 2, spared: [] });
  });

  test('a circle that failed to delete is left too, next to the providers that failed', async () => {
    tenant.fail.add('urn:sp:a');
    tenant.fail.add('circle cot-2');

    const outcome = await run(deleteSamlProvidersOfRealm, {
      allowFailures: true,
    });

    // cot-1 lists the provider that was left, so it is kept (a refusal); cot-2 failed to delete
    expect(outcome.ok).toBe(true);
    expect(outcome.kept).toEqual(["circle of trust 'cot-1' in realm 'alpha'"]);
    expect(outcome.left).toBe(2);
  });

  test('a plan leaves nothing: it cannot know that a delete will fail', async () => {
    tenant.fail.add('rp-1');
    tenant.fail.add('web-1');
    tenant.fail.add('urn:sp:a');

    for (const step of [
      deleteOAuth2ClientsOfRealm,
      deleteAgentsOfRealm,
      deleteSamlProvidersOfRealm,
    ]) {
      expect((await run(step, { dryRun: true })).left).toBe(0);
    }
  });

  test('objects that were all deleted leave none', async () => {
    for (const step of [
      deleteOAuth2ClientsOfRealm,
      deleteAgentsOfRealm,
      deleteSamlProvidersOfRealm,
    ]) {
      expect((await run(step)).left).toBe(0);
    }
  });
});

describe('the identity of the run that a step spares is still there: the step names it, and it is not a failed delete', () => {
  // an object that the step keeps because the run logs in as it may name a journey, so that journey must stay
  test('an OAuth2 client of the run is named, in a run and in a plan, and a client that is deleted is not', async () => {
    tenant.clients = [{ _id: 'rp-1' }, { _id: 'service-account' }];

    const run1 = await run(deleteOAuth2ClientsOfRealm);
    const plan = await run(deleteOAuth2ClientsOfRealm, { dryRun: true });

    // left stays 0: nothing failed, so the step still counts as having run
    expect(run1).toEqual({
      ok: true,
      kept: [],
      left: 0,
      spared: ['service-account'],
    });
    expect(plan).toEqual({
      ok: true,
      kept: [],
      left: 0,
      spared: ['service-account'],
    });
    expect(deletes()).toEqual(['delete client rp-1']);
  });

  test('an AI agent of the run is named, whatever else the step does', async () => {
    tenant.aiAgents = [{ _id: 'ai-1' }, { _id: 'sa-1' }];

    const outcome = await run(deleteAgentsOfRealm);

    expect(outcome.spared).toEqual(['sa-1']);
    expect(outcome.left).toBe(0);
    expect(deletes()).toContain('delete ai agent ai-1');
    expect(deletes()).not.toContain('delete ai agent sa-1');
  });

  test('an AI agent of the run is named next to one that failed to delete, which is counted as left', async () => {
    tenant.aiAgents = [{ _id: 'ai-1' }, { _id: 'sa-1' }];
    tenant.fail.add('ai-1');

    const outcome = await run(deleteAgentsOfRealm, { allowFailures: true });

    expect(outcome).toEqual({ ok: true, kept: [], left: 1, spared: ['sa-1'] });
  });

  test('an agent of another type that is the identity, and a software publisher, name no journey and are not named', async () => {
    tenant.agents = [
      { _id: 'web-1', _type: { _id: 'WebAgent' } },
      { _id: 'sa-1', _type: { _id: 'WebAgent' } },
      { _id: 'pub-1', _type: { _id: 'SoftwarePublisher' } },
    ];

    const outcome = await run(deleteAgentsOfRealm);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(text()).toContain("Keeping agent 'sa-1'");
    expect(text()).toContain("Keeping agent 'pub-1'");
  });

  test('a SAML provider is never spared, so none is named whatever its entity id', async () => {
    tenant.providers = [{ entityId: 'sa-1' }, { entityId: 'urn:sp:a' }];

    const outcome = await run(deleteSamlProvidersOfRealm);

    expect(outcome.spared).toEqual([]);
    expect(outcome.left).toBe(0);
    expect(deletes().filter((call) => call.includes('provider'))).toEqual([
      'delete provider sa-1',
      'delete provider urn:sp:a',
    ]);
  });

  test('a realm without the AI agent type names none', async () => {
    tenant.aiAgentsStatus = 404;
    tenant.aiAgents = [{ _id: 'sa-1' }];

    expect((await run(deleteAgentsOfRealm)).spared).toEqual([]);
  });
});

describe('a realm that does not offer the AI agent type', () => {
  const LINE =
    "Skipped: the server does not offer the agent type 'AIAgent' in realm 'alpha', so it has no AI agents.";

  test('has no AI agents: one plain line, and it is no failure', async () => {
    tenant.aiAgentsStatus = 404;

    const outcome = await run(deleteAgentsOfRealm);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(text()).toContain(LINE);
    expect(text().split(LINE)).toHaveLength(2);
    // the agents of the realm are deleted as before
    expect(deletes()).toEqual(['delete agent web-1']);
  });

  test('is no failure in a plan either, with --allow-failures or without, and says the same line', async () => {
    tenant.aiAgentsStatus = 404;

    for (const overrides of [{ dryRun: true }, { allowFailures: true }, {}]) {
      printed.length = 0;
      tenant.calls = [];
      const outcome = await run(deleteAgentsOfRealm, overrides);
      expect(outcome.ok).toBe(true);
      expect(text()).toContain(LINE);
      expect(text()).not.toContain('Error reading');
    }
  });

  test('the question is the one read of the list: the library is not asked for the agent types, and the list is read once', async () => {
    await run(deleteAgentsOfRealm);

    expect(
      tenant.calls.filter((call) => call.startsWith('read ai agents'))
    ).toEqual(['read ai agents identity=false']);
    expect(tenant.calls.some((call) => call.includes('agent types'))).toBe(
      false
    );
  });

  test('a list that cannot be read for any other reason is an unreadable list: the step fails, nothing is guessed, and --allow-failures does not change it', async () => {
    tenant.fail.add('read ai agents identity=false');

    for (const overrides of [{}, { allowFailures: true }, { dryRun: true }]) {
      printed.length = 0;
      tenant.calls = [];
      const outcome = await run(deleteAgentsOfRealm, overrides);
      expect(outcome.ok).toBe(false);
      expect(text()).toContain("Error reading the AI agents in realm 'alpha'");
      expect(text()).not.toContain('does not offer the agent type');
      expect(deletes()).toEqual(overrides.dryRun ? [] : ['delete agent web-1']);
    }
  });

  test.each([401, 403, 500, 501])(
    'only a confirmed 404 is "not offered": the answer %i is a read that failed, the step fails and the AI agents are not guessed at',
    async (status) => {
      tenant.aiAgentsStatus = status;

      const outcome = await run(deleteAgentsOfRealm, { allowFailures: true });

      expect(outcome.ok).toBe(false);
      expect(text()).toContain("Error reading the AI agents in realm 'alpha'");
      expect(text()).not.toContain('does not offer the agent type');
    }
  );

  test('a realm that offers the type reads and deletes its AI agents', async () => {
    await run(deleteAgentsOfRealm);

    expect(tenant.calls).toContain('read ai agents identity=false');
    expect(deletes()).toContain('delete ai agent ai-1');
  });

  test('a 404 under a wrapper counts, as the siblings count it', async () => {
    tenant.aiAgentsStatus = 404;

    expect((await run(deleteAgentsOfRealm)).ok).toBe(true);
    expect(text()).toContain("does not offer the agent type 'AIAgent'");
  });
});

describe('the candidates', () => {
  test('the client of the run is kept, by its exact id', () => {
    expect(
      oauth2ClientCandidates([{ _id: 'service-account' }, { _id: 'x' }], self)
    ).toEqual([
      { id: 'service-account', keep: 'it is the identity this run uses' },
      { id: 'x', keep: undefined },
    ]);
  });

  test('a software publisher is kept before the identity is asked, an AI agent is left out and not kept', () => {
    expect(
      agentCandidates(
        [
          { _id: 'sa-1', _type: { _id: 'SoftwarePublisher' } },
          { _id: 'a', _type: { _id: 'AIAgent' } },
          { _id: 'b' },
        ],
        self
      )
    ).toEqual([
      { id: 'sa-1', keep: 'the software publishers step deletes it' },
      { id: 'b', keep: undefined },
    ]);
  });

  test('a circle is kept for the providers that it lists and that are still there, a provider is read without its suffix, and every other circle names what it lists', () => {
    const remaining = new Set(['urn:sp:b', 'urn:sp:c']);
    const circles = [
      {
        _id: 'one',
        trustedProviders: ['urn:sp:a|saml2', 'urn:sp:b|saml2'],
      },
      { _id: 'two', trustedProviders: ['urn:sp:a|saml2'] },
      { _id: 'three', trustedProviders: [] },
      { _id: 'four', trustedProviders: ['urn:sp:a|saml2', 'urn:gone|saml2'] },
      {
        _id: 'five',
        trustedProviders: ['urn:sp:b|saml2', 'urn:sp:c|saml2'],
      },
    ];

    expect(circleOfTrustCandidates(circles, remaining)).toEqual([
      {
        id: 'one',
        keep: "it still lists the SAML provider 'urn:sp:b', which was not deleted. Use --force to delete it anyway, the provider stays",
      },
      { id: 'two', note: ' (trusted providers: urn:sp:a)' },
      { id: 'three', note: undefined },
      {
        // a provider that the realm does not have is no provider that is still there
        id: 'four',
        note: ' (trusted providers: urn:sp:a, urn:gone)',
      },
      {
        id: 'five',
        keep: "it still lists the SAML providers 'urn:sp:b', 'urn:sp:c', which were not deleted. Use --force to delete it anyway, the providers stay",
      },
    ]);
  });

  test.each([
    ['nothing is left, no force', new Set(), false],
    ['nothing is left, force', new Set(), true],
    ['one provider is left, no force', new Set(['urn:sp:b']), false],
    ['one provider is left, force', new Set(['urn:sp:b']), true],
    [
      'every provider is left, no force',
      new Set(['urn:sp:a', 'urn:sp:b']),
      false,
    ],
  ])(
    'the circles are kept and deleted as the rule of frodo saml cot delete sorts them: %s',
    (_what, remaining, force) => {
      const circles = [
        { _id: 'a', trustedProviders: ['urn:sp:a|saml2'] },
        { _id: 'b', trustedProviders: ['urn:sp:b|saml2'] },
        { _id: 'ab', trustedProviders: ['urn:sp:a|saml2', 'urn:sp:b|saml2'] },
        { _id: 'wsfed', trustedProviders: ['urn:rp|wsfed'] },
        { _id: 'gone', trustedProviders: ['urn:gone|saml2'] },
        { _id: 'none', trustedProviders: [] },
        { _id: 'silent' },
      ];

      const candidates = circleOfTrustCandidates(circles, remaining, force);
      const { kept } = sortOut(circles, force, remaining);

      expect(candidates.filter(({ keep }) => keep).map(({ id }) => id)).toEqual(
        kept.map(({ cot }) => cot._id)
      );
      expect(candidates.map(({ id }) => id)).toEqual(
        circles.map(({ _id }) => _id)
      );
    }
  );

  test('what a circle listed before the run is what the rule judges, so that a plan and a run agree whether or not the tenant drops a deleted provider', () => {
    // the providers are deleted, the tenant dropped them from the circle, and one provider of another protocol is left
    const now = [{ _id: 'c', trustedProviders: ['urn:rp|wsfed'] }];
    const before = new Map([['c', ['urn:sp:a|saml2', 'urn:rp|wsfed']]]);

    expect(circleOfTrustCandidates(now, new Set(), false, before)).toEqual([
      {
        id: 'c',
        keep: "it still lists the provider 'urn:rp|wsfed', which is not SAML 2.0 and cannot be looked up, so it counts as one that exists. Use --force to delete it anyway, the provider stays",
      },
    ]);
    expect(circleOfTrustCandidates(now, new Set(), true, before)).toEqual([
      {
        id: 'c',
        note: " (trusted providers: urn:sp:a, urn:rp|wsfed; it still lists the provider 'urn:rp|wsfed', which is not SAML 2.0 and cannot be looked up, so it counts as one that exists, and --force deletes it anyway)",
      },
    ]);
  });

  describe('a listed provider that is not SAML 2.0 counts as a provider that exists', () => {
    // the command can only look up SAML 2.0 providers, so an entry that does not end in |saml2 cannot be looked up
    const NONE = new Set();
    const KEEP_WSFED =
      "it still lists the provider 'urn:wsfed:rp|wsfed', which is not SAML 2.0 and cannot be looked up, so it counts as one that exists. Use --force to delete it anyway, the provider stays";

    test.each([
      ['only a wsfed entry', ['urn:wsfed:rp|wsfed']],
      [
        'a wsfed entry and a SAML 2.0 provider that the realm does not have',
        ['urn:wsfed:rp|wsfed', 'urn:gone|saml2'],
      ],
      [
        'a wsfed entry and a SAML 2.0 provider that was deleted',
        ['urn:wsfed:rp|wsfed', 'urn:deleted|saml2'],
      ],
    ])(
      '%s: the circle is kept, with nothing left from the providers step',
      (_what, trustedProviders) => {
        expect(
          circleOfTrustCandidates([{ _id: 'c', trustedProviders }], NONE)
        ).toEqual([{ id: 'c', keep: KEEP_WSFED }]);
      }
    );

    test('a wsfed entry and a SAML 2.0 provider that was left: both are named', () => {
      expect(
        circleOfTrustCandidates(
          [
            {
              _id: 'c',
              trustedProviders: ['urn:wsfed:rp|wsfed', 'urn:sp:b|saml2'],
            },
          ],
          new Set(['urn:sp:b'])
        )
      ).toEqual([
        {
          id: 'c',
          keep: "it still lists the SAML provider 'urn:sp:b', which was not deleted, and the provider 'urn:wsfed:rp|wsfed', which is not SAML 2.0 and cannot be looked up, so it counts as one that exists. Use --force to delete it anyway, the providers stay",
        },
      ]);
    });

    test('an entry with no ending is not SAML 2.0 either', () => {
      expect(
        circleOfTrustCandidates(
          [{ _id: 'c', trustedProviders: ['urn:bare'] }],
          NONE
        )
      ).toEqual([
        {
          id: 'c',
          keep: "it still lists the provider 'urn:bare', which is not SAML 2.0 and cannot be looked up, so it counts as one that exists. Use --force to delete it anyway, the provider stays",
        },
      ]);
    });

    test('two entries that are not SAML 2.0 are named in the plural', () => {
      const [circle] = circleOfTrustCandidates(
        [{ _id: 'c', trustedProviders: ['a|wsfed', 'b|oauth'] }],
        NONE
      );
      expect(circle.keep).toBe(
        "it still lists the providers 'a|wsfed', 'b|oauth', which are not SAML 2.0 and cannot be looked up, so they count as ones that exist. Use --force to delete it anyway, the providers stay"
      );
    });

    test('with force the circle is deleted, and the line names it and says why', () => {
      expect(
        circleOfTrustCandidates(
          [{ _id: 'c', trustedProviders: ['urn:wsfed:rp|wsfed'] }],
          NONE,
          true
        )
      ).toEqual([
        {
          id: 'c',
          note: " (trusted providers: urn:wsfed:rp|wsfed; it still lists the provider 'urn:wsfed:rp|wsfed', which is not SAML 2.0 and cannot be looked up, so it counts as one that exists, and --force deletes it anyway)",
        },
      ]);
    });

    test('a circle that lists only SAML 2.0 providers that are not there is still deleted (the control)', () => {
      expect(
        circleOfTrustCandidates(
          [{ _id: 'c', trustedProviders: ['urn:gone|saml2'] }],
          NONE
        )
      ).toEqual([{ id: 'c', note: ' (trusted providers: urn:gone)' }]);
    });
  });

  describe('the step keeps a circle that lists a provider that is not SAML 2.0', () => {
    beforeEach(() => {
      tenant.circles = [
        { _id: 'wsfed-only', trustedProviders: ['urn:wsfed:rp|wsfed'] },
        { _id: 'gone', trustedProviders: ['urn:gone|saml2'] },
        { _id: 'none', trustedProviders: [] },
      ];
    });

    test('without --force it is kept and named, in a run and in a plan, and --allow-failures does not forgive it', async () => {
      for (const overrides of [
        {},
        { allowFailures: true },
        { dryRun: true },
        { dryRun: true, allowFailures: true },
      ]) {
        printed.length = 0;
        tenant.calls = [];

        const outcome = await run(deleteSamlProvidersOfRealm, overrides);

        expect(outcome.kept).toEqual([
          "circle of trust 'wsfed-only' in realm 'alpha'",
        ]);
        expect(text()).toContain(
          "Keeping circle of trust 'wsfed-only' in realm 'alpha': it still lists the provider 'urn:wsfed:rp|wsfed'"
        );
        expect(
          deletes().filter((call) => call.startsWith('delete circle'))
        ).toEqual(
          overrides.dryRun ? [] : ['delete circle gone', 'delete circle none']
        );
      }
    });

    test('with --force it is deleted, in a run and in a plan, and the line says why', async () => {
      const outcome = await run(deleteSamlProvidersOfRealm, { force: true });
      const plan = await run(deleteSamlProvidersOfRealm, {
        force: true,
        dryRun: true,
      });

      expect(outcome.kept).toEqual([]);
      expect(plan.kept).toEqual([]);
      expect(text()).toContain(
        "Deleted circle of trust 'wsfed-only' in realm 'alpha' (trusted providers: urn:wsfed:rp|wsfed; it still lists the provider 'urn:wsfed:rp|wsfed'"
      );
      expect(text()).toContain(
        "Dry run: would delete circle of trust 'wsfed-only' in realm 'alpha' (trusted providers: urn:wsfed:rp|wsfed; it still lists"
      );
    });

    test('a kept circle names nothing: the step says so, so that the providers that it deleted still count as deleted', async () => {
      const kept = await run(deleteSamlProvidersOfRealm);

      expect(kept.kept).toEqual([
        "circle of trust 'wsfed-only' in realm 'alpha'",
      ]);
      expect(kept.keptNameNothing).toBe(true);

      tenant.circles = [{ _id: 'none', trustedProviders: [] }];
      const none = await run(deleteSamlProvidersOfRealm);
      expect(none.kept).toEqual([]);
      expect(none.keptNameNothing).toBeFalsy();
    });

    test('with --force the providers that cannot be read still keep every circle', async () => {
      tenant.fail.add('read providers');

      const outcome = await run(deleteSamlProvidersOfRealm, { force: true });

      expect(outcome.kept).toEqual(["circles of trust of realm 'alpha'"]);
      expect(deletes()).toEqual([]);
    });
  });

  test('with force a circle that lists a provider that is still there is deleted, with a note that names the providers and says why', () => {
    const remaining = new Set(['urn:sp:b']);

    expect(
      circleOfTrustCandidates(
        [
          {
            _id: 'one',
            trustedProviders: ['urn:sp:a|saml2', 'urn:sp:b|saml2'],
          },
          { _id: 'two', trustedProviders: ['urn:sp:a|saml2'] },
        ],
        remaining,
        true
      )
    ).toEqual([
      {
        id: 'one',
        note: " (trusted providers: urn:sp:a, urn:sp:b; it still lists the SAML provider 'urn:sp:b', which was not deleted, and --force deletes it anyway)",
      },
      { id: 'two', note: ' (trusted providers: urn:sp:a)' },
    ]);
  });

  test('an AI agent of the identity of the run is kept, and the providers are sorted', () => {
    expect(aiAgentCandidates([{ _id: 'sa-1' }, { _id: 'x' }], self)).toEqual([
      { id: 'sa-1', keep: 'it is the identity this run uses' },
      { id: 'x', keep: undefined },
    ]);
    expect(
      samlProviderCandidates([{ entityId: 'b' }, { entityId: 'a' }])
    ).toEqual([{ id: 'a' }, { id: 'b' }]);
  });
});
