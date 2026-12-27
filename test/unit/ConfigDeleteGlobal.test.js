import { jest } from '@jest/globals';

/**
 * The steps of `frodo config delete` for the IGA workflows and the remote
 * proxies of a tenant (src/ops/ConfigDeleteGlobal.ts). The library is replaced
 * by one that records what it was asked, and says whether the tenant has IGA.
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

const tenant = {
  iga: true,
  workflows: [],
  proxies: [],
  calls: [],
  fail: new Set(),
};
const attempt = (call, key) => {
  tenant.calls.push(call);
  if (tenant.fail.has(key)) throw new Error(`refused ${key}`);
};
const read = (name, value) => {
  tenant.calls.push(`read ${name}`);
  if (tenant.fail.has(`read ${name}`)) throw new Error('403');
  return value;
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  state: { getIsIGA: () => tenant.iga },
  frodo: {
    cloud: {
      iga: {
        workflow: {
          readWorkflows: async () => read('workflows', tenant.workflows),
          deleteDraftWorkflow: async (id, options) =>
            attempt(
              `delete draft ${id} force=${options?.force}`,
              `${id} draft`
            ),
          deletePublishedWorkflow: async (id, options) =>
            attempt(
              `delete published ${id} force=${options?.force}`,
              `${id} published`
            ),
        },
      },
    },
    idm: {
      remoteProxy: {
        REMOTE_PROXY_TYPE: 'external.idm',
        readRemoteProxies: async () => read('proxies', tenant.proxies),
        // the library refuses a name that IDM cannot address before it sends anything
        deleteRemoteProxy: async (name) => {
          if (/[/;]/.test(name)) {
            throw new Error(`Remote proxy name "${name}" is not allowed`);
          }
          attempt(`delete proxy ${name}`, name);
        },
      },
    },
  },
}));

const {
  deleteIgaWorkflows,
  deleteRemoteProxiesOfTenant,
  workflowCandidates,
  remoteProxyCandidates,
} = await import('../../src/ops/ConfigDeleteGlobal.ts');

const text = () => printed.map((entry) => entry.msg).join('\n');
const deletes = () => tenant.calls.filter((call) => call.startsWith('delete'));
const run = (step, overrides = {}) =>
  step({ dryRun: false, allowFailures: false, ...overrides });

beforeEach(() => {
  printed.length = 0;
  Object.assign(tenant, {
    iga: true,
    workflows: [
      { id: 'wf-1', status: 'draft', mutable: true },
      { id: 'wf-1', status: 'published', mutable: true },
      { id: 'shipped', status: 'published', mutable: false },
    ],
    proxies: [{ _id: 'external.idm/beta' }, { _id: 'external.idm/alpha' }],
    calls: [],
    fail: new Set(),
  });
});

describe('the IGA workflows', () => {
  test('a tenant without IGA has none: one plain line, nothing is read, and it is no failure', async () => {
    tenant.iga = false;

    const outcome = await run(deleteIgaWorkflows);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(tenant.calls).toEqual([]);
    expect(text()).toBe(
      'Skipped: this tenant has no IGA, so it has no workflows.'
    );
  });

  test('a tenant that does not say is a tenant without IGA', async () => {
    tenant.iga = undefined;

    await run(deleteIgaWorkflows);

    expect(tenant.calls).toEqual([]);
  });

  test('deletes the draft and the published version of a workflow, each as what it is, never forced, and keeps a read-only one', async () => {
    const outcome = await run(deleteIgaWorkflows);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(deletes()).toEqual([
      'delete draft wf-1 force=false',
      'delete published wf-1 force=false',
    ]);
    expect(text()).toContain(
      "Keeping workflow 'shipped (published)': it is read-only."
    );
  });

  test('a plan names the versions and sends no delete', async () => {
    await run(deleteIgaWorkflows, { dryRun: true });

    expect(deletes()).toEqual([]);
    expect(text()).toContain("Dry run: would delete workflow 'wf-1 (draft)'.");
    expect(text()).toContain(
      "Dry run: would delete workflow 'wf-1 (published)'."
    );
  });

  test('workflows that cannot be read fail the step whatever allow failures says', async () => {
    tenant.fail.add('read workflows');

    expect((await run(deleteIgaWorkflows, { allowFailures: true })).ok).toBe(
      false
    );
    expect(deletes()).toEqual([]);
  });

  test('a workflow that cannot be deleted fails the step, the others are still tried, and allow failures forgives it', async () => {
    tenant.fail.add('wf-1 draft');

    expect((await run(deleteIgaWorkflows)).ok).toBe(false);
    expect(deletes()).toHaveLength(2);
    tenant.calls = [];
    expect((await run(deleteIgaWorkflows, { allowFailures: true })).ok).toBe(
      true
    );
  });

  test('the candidates: a draft and a published version of one id are two, each named with its status', () => {
    expect(
      workflowCandidates([
        { id: 'a', status: 'draft', mutable: true },
        { id: 'a', status: 'published', mutable: false },
      ])
    ).toEqual([
      {
        id: 'a',
        label: 'a (draft)',
        keep: undefined,
        item: { id: 'a', status: 'draft' },
      },
      {
        id: 'a',
        label: 'a (published)',
        keep: 'it is read-only',
        item: { id: 'a', status: 'published' },
      },
    ]);
  });
});

describe('a workflow that does not say whether it is mutable', () => {
  // the library types `mutable` as a required boolean, so a tenant always says it; when a listing leaves it out, the
  // workflow is taken for one that the platform ships and is kept, which is the safe way round
  test('is kept as read-only, and one that says mutable: true is not', () => {
    expect(
      workflowCandidates([
        { id: 'x', status: 'draft' },
        { id: 'y', status: 'draft', mutable: true },
      ])
    ).toEqual([
      {
        id: 'x',
        label: 'x (draft)',
        keep: 'it is read-only',
        item: { id: 'x', status: 'draft' },
      },
      {
        id: 'y',
        label: 'y (draft)',
        keep: undefined,
        item: { id: 'y', status: 'draft' },
      },
    ]);
  });

  test('the step sends no delete for it, in a run, and says that it keeps it', async () => {
    tenant.workflows = [
      { id: 'x', status: 'draft' },
      { id: 'y', status: 'draft', mutable: true },
    ];

    const outcome = await run(deleteIgaWorkflows);

    expect(outcome.ok).toBe(true);
    expect(deletes()).toEqual(['delete draft y force=false']);
    expect(text()).toContain("Keeping workflow 'x (draft)': it is read-only.");
  });
});

describe('the remote proxies', () => {
  test('deletes every remote proxy by its name, in the order of the names', async () => {
    const outcome = await run(deleteRemoteProxiesOfTenant);

    expect(outcome).toEqual({ ok: true, kept: [], left: 0, spared: [] });
    expect(deletes()).toEqual(['delete proxy alpha', 'delete proxy beta']);
  });

  test('a proxy whose name is not a plain name is refused before any delete, as a failed item: the others are deleted, the step fails, and --allow-failures forgives it', async () => {
    tenant.proxies.push({ _id: 'external.idm/a;b' });

    const outcome = await run(deleteRemoteProxiesOfTenant);

    expect(outcome).toEqual({ ok: false, kept: [], left: 1, spared: [] });
    expect(deletes()).toEqual(['delete proxy alpha', 'delete proxy beta']);
    expect(text()).toContain(
      "Remote proxy 'a;b' is listed with an id that is not a plain name"
    );
    expect(text()).not.toContain("Keeping remote proxy 'a;b'");

    printed.length = 0;
    tenant.calls = [];
    const forgiven = await run(deleteRemoteProxiesOfTenant, {
      allowFailures: true,
    });

    expect(forgiven).toEqual({ ok: true, kept: [], left: 1, spared: [] });
    expect(deletes()).toEqual(['delete proxy alpha', 'delete proxy beta']);
  });

  test('a plan sends no delete', async () => {
    await run(deleteRemoteProxiesOfTenant, { dryRun: true });

    expect(deletes()).toEqual([]);
    expect(text()).toContain("Dry run: would delete remote proxy 'alpha'.");
  });

  test('proxies that cannot be read fail the step', async () => {
    tenant.fail.add('read proxies');

    expect((await run(deleteRemoteProxiesOfTenant)).ok).toBe(false);
    expect(deletes()).toEqual([]);
  });

  test('a proxy that cannot be deleted fails the step, and the others are tried', async () => {
    tenant.fail.add('alpha');

    expect((await run(deleteRemoteProxiesOfTenant)).ok).toBe(false);
    expect(deletes()).toEqual(['delete proxy alpha', 'delete proxy beta']);
  });

  test('nothing to delete is no failure', async () => {
    tenant.proxies = [];

    const outcome = await run(deleteRemoteProxiesOfTenant);

    expect(outcome.ok).toBe(true);
    expect(text()).toContain('No remote proxies found to delete.');
  });

  test('the candidates: the type prefix goes, the names are sorted, and a name that IDM cannot address is a candidate like any other', () => {
    expect(
      remoteProxyCandidates(
        [{ _id: 'external.idm/b' }, { _id: 'external.idm/a/x' }],
        'external.idm/'
      )
    ).toEqual([{ id: 'a/x' }, { id: 'b' }]);
  });
});
