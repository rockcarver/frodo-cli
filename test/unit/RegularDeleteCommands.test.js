import { jest } from '@jest/globals';
import { Command, Option } from 'commander';

/**
 * The wiring of the regular delete commands (they ask first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md; it runs every operation and then fails if any failed: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; the code sets the exit code: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md), with the operations
 * mocked: the guard sequence (refusal before the login, plan and question after
 * it), what `-d` and `-i x -d` may reach (a preview, never a delete), a declined
 * question, a failing preview, and where `--allow-failures` goes (to the real
 * delete, never to the preview). The command runs the way the framework runs
 * it: the login is a mock that says yes, the guard is a mock that records the
 * call. What the commands do against a tenant is in RegularDeleteFakeTenant.test.js.
 *
 * One row per command. `named` is the delete of one object (`options` select
 * it, `real` is the function that deletes it, `preview` what a dry run calls
 * with). `all` is the delete of everything (`plan` is what the question shows).
 * `dryRunFollowsAt` is the argument of a preview that takes `--allow-failures`,
 * of a command whose dry run can meet a failure that the option lists.
 */
const ROWS = [
  {
    command: 'service/service-delete',
    ops: '../../src/ops/ServiceOps',
    what: 'all services',
    named: {
      options: { serviceId: 'baseurl' },
      real: ['deleteRealmServices', ['baseurl', undefined]],
      preview: ['previewServiceDelete', ['baseurl', false, undefined]],
    },
    all: {
      options: { all: true },
      real: ['deleteRealmServices', [undefined, false]],
      preview: ['previewServiceDelete', [undefined, false, undefined]],
      plan: ['previewServiceDelete', [undefined, false]],
      allowFailuresAt: 1,
    },
    dryRunFollowsAt: 2,
  },
  {
    command: 'service/service-delete',
    variant: 'global',
    ops: '../../src/ops/ServiceOps',
    what: 'all services',
    named: {
      options: { serviceId: 'audit', global: true },
      real: ['deleteService', ['audit', true]],
      preview: ['previewServiceDelete', ['audit', true, undefined]],
    },
    all: {
      options: { all: true, global: true },
      real: ['deleteServices', [true, false]],
      preview: ['previewServiceDelete', [undefined, true, undefined]],
      plan: ['previewServiceDelete', [undefined, true]],
      allowFailuresAt: 1,
    },
    dryRunFollowsAt: 2,
  },
  {
    command: 'secretstore/secretstore-mapping-delete',
    ops: '../../src/ops/SecretStoreOps',
    what: 'all mappings',
    named: {
      options: { secretstoreId: 'ESV', secretId: 'am.a' },
      real: ['deleteSecretStoreMapping', ['ESV', undefined, 'am.a', undefined]],
      preview: [
        'printSecretStoreMappingDeletePlan',
        ['ESV', undefined, undefined, 'am.a'],
      ],
    },
    all: {
      options: { secretstoreId: 'ESV', all: true },
      real: ['deleteSecretStoreMappings', ['ESV', undefined, undefined, false]],
      preview: [
        'printSecretStoreMappingDeletePlan',
        ['ESV', undefined, undefined],
      ],
      plan: [
        'printSecretStoreMappingDeletePlan',
        ['ESV', undefined, undefined],
      ],
      allowFailuresAt: 3,
    },
  },
  {
    command: 'script/script-delete',
    ops: '../../src/ops/ScriptOps',
    what: 'all non-default scripts',
    named: {
      options: { scriptName: 'Example' },
      real: ['deleteScriptName', ['Example']],
      preview: ['previewScriptDelete', ['Example']],
    },
    all: {
      options: { all: true },
      real: ['deleteAllScripts', [{}, false, []]],
      preview: ['printScriptDeletePlan', [{}, []]],
      plan: ['printScriptDeletePlan', [{}, []]],
      allowFailuresAt: 1,
    },
  },
  {
    command: 'script/script-delete',
    variant: 'by id',
    ops: '../../src/ops/ScriptOps',
    what: 'all non-default scripts',
    named: {
      options: { scriptId: 'id-1' },
      real: ['deleteScriptId', ['id-1']],
      preview: ['previewScriptDelete', [undefined, 'id-1']],
    },
    all: {
      options: { all: true },
      real: ['deleteAllScripts', [{}, false, []]],
      preview: ['printScriptDeletePlan', [{}, []]],
      plan: ['printScriptDeletePlan', [{}, []]],
      allowFailuresAt: 1,
    },
  },
  {
    command: 'theme/theme-delete',
    ops: '../../src/ops/ThemeOps',
    what: 'all themes',
    named: {
      options: { themeName: 'Zion' },
      real: ['deleteThemeByName', ['Zion']],
      preview: ['previewThemeDelete', ['Zion']],
    },
    all: {
      options: { all: true },
      real: ['deleteThemes', [false]],
      preview: ['previewThemeDelete', []],
      plan: ['previewThemeDelete', []],
      allowFailuresAt: 0,
    },
  },
  {
    command: 'theme/theme-delete',
    variant: 'by id',
    ops: '../../src/ops/ThemeOps',
    what: 'all themes',
    named: {
      options: { themeId: 'theme-1' },
      real: ['deleteTheme', ['theme-1']],
      preview: ['previewThemeDelete', [undefined, 'theme-1']],
    },
    all: {
      options: { all: true },
      real: ['deleteThemes', [false]],
      preview: ['previewThemeDelete', []],
      plan: ['previewThemeDelete', []],
      allowFailuresAt: 0,
    },
  },
  {
    command: 'node/node-delete',
    ops: '../../src/ops/NodeOps',
    what: 'all custom nodes',
    named: {
      options: { nodeId: 'ExampleNode' },
      real: ['deleteCustomNode', ['ExampleNode', undefined]],
      preview: ['previewCustomNodeDelete', ['ExampleNode', undefined]],
    },
    all: {
      options: { all: true },
      real: ['deleteCustomNodes', [false]],
      preview: ['printCustomNodesDeletePlan', []],
      plan: ['printCustomNodesDeletePlan', []],
      allowFailuresAt: 0,
    },
  },
  {
    command: 'email/email-template-delete',
    ops: '../../src/ops/EmailTemplateOps',
    what: 'all email templates',
    named: {
      options: { templateId: 'welcome' },
      real: ['deleteEmailTemplates', ['welcome', undefined]],
      preview: ['previewEmailTemplateDelete', ['welcome']],
    },
    all: {
      options: { all: true },
      real: ['deleteEmailTemplates', [undefined, false]],
      preview: ['previewEmailTemplateDelete', []],
      plan: ['previewEmailTemplateDelete', []],
      allowFailuresAt: 1,
    },
  },
  {
    command: 'esv/esv-secret-delete',
    ops: '../../src/ops/cloud/SecretsOps',
    what: 'all secrets',
    named: {
      options: { secretId: 'esv-x' },
      real: ['deleteSecret', ['esv-x']],
      preview: ['previewSecretDelete', ['esv-x']],
    },
    all: {
      options: { all: true },
      real: ['deleteSecrets', [false]],
      preview: ['previewSecretDelete', []],
      plan: ['printSecretDeletePlan', []],
      allowFailuresAt: 0,
    },
  },
  {
    command: 'esv/esv-variable-delete',
    ops: '../../src/ops/cloud/VariablesOps',
    what: 'all variables',
    named: {
      options: { variableId: 'esv-x' },
      real: ['deleteVariableById', ['esv-x']],
      preview: ['previewVariableDelete', ['esv-x']],
    },
    all: {
      options: { all: true },
      real: ['deleteVariables', [false]],
      preview: ['previewVariableDelete', []],
      plan: ['previewVariableDelete', []],
      allowFailuresAt: 0,
    },
  },
];

const getTokens = jest.fn();
const printMessage = jest.fn();
const checkBulkDelete = jest.fn();
const confirmBulkDelete = jest.fn();

// every export of an operations module becomes a recorded function
const modules = {};
for (const path of [...new Set(ROWS.map((row) => row.ops))]) {
  const real = await import(`${path}.ts`);
  modules[path] = Object.fromEntries(
    Object.keys(real).map((key) => [key, jest.fn()])
  );
  jest.unstable_mockModule(path, () => modules[path]);
}

jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  ListOption: class extends Option {
    constructor(flags, description) {
      super(flags, description);
      this.argParser((value, previous = []) => [...previous, value]).default(
        []
      );
    }
  },
  FrodoCommand: class extends Command {
    constructor(name, hidden = []) {
      super(name);
      this.argument('[host]');
      if (!hidden.includes('realm')) this.argument('[realm]');
      this.argument('[username]').argument('[password]');
    }

    handleDefaultArgsAndOpts() {}
    requireOneOf() {
      return this;
    }
    requireAllOf() {
      return this;
    }
    multiOp() {
      return this.option('--allow-failures');
    }
  },
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  verboseMessage: jest.fn(),
  printError: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/BulkDeleteGuard', () => ({
  checkBulkDelete,
  confirmBulkDelete,
}));

const load = async (file) => (await import(`../../src/cli/${file}`)).default();

/** Runs the action of a command with these option values; resolves to its exit code. */
async function run(file, options) {
  process.exitCode = 0;
  const program = await load(file);
  for (const [key, value] of Object.entries(options)) {
    program.setOptionValue(key, value);
  }
  const args = program.registeredArguments.map(() => undefined);
  await program._actionHandler.call(program, args);
  const exitCode = process.exitCode;
  process.exitCode = 0;
  return exitCode;
}

const ops = (row) => modules[row.ops];
const order = (mock) => mock.mock.invocationCallOrder[0];
/** The functions of the module that were called, by name. */
const called = (row) =>
  Object.entries(ops(row))
    .filter(([, fn]) => fn.mock.calls.length > 0)
    .map(([name]) => name);

beforeEach(() => {
  jest.resetAllMocks();
  getTokens.mockResolvedValue(true);
  checkBulkDelete.mockReturnValue(true);
  confirmBulkDelete.mockResolvedValue(true);
  for (const module of Object.values(modules)) {
    for (const fn of Object.values(module)) fn.mockResolvedValue(true);
  }
});

describe.each(ROWS.map((row) => ({ variant: '', ...row })))(
  '$command $variant',
  (row) => {
    const [realNamed, realNamedArgs] = row.named.real;
    const [previewNamed, previewNamedArgs] = row.named.preview;
    const [realAll] = row.all.real;
    const [previewAll, previewAllArgs] = row.all.preview;
    const [planFn, planArgs] = row.all.plan;

    it('refuses before the login and asks after it: checkBulkDelete, getTokens, confirmBulkDelete', async () => {
      expect(await run(row.command, { ...row.all.options })).toBe(0);
      expect(checkBulkDelete).toHaveBeenCalledWith({
        what: row.what,
        yes: undefined,
        dryRun: undefined,
      });
      expect(confirmBulkDelete).toHaveBeenCalledWith(
        expect.objectContaining({
          what: row.what,
          yes: undefined,
          dryRun: undefined,
          showPlan: expect.any(Function),
        })
      );
      expect(order(checkBulkDelete)).toBeLessThan(order(getTokens));
      expect(order(getTokens)).toBeLessThan(order(confirmBulkDelete));
      expect(order(confirmBulkDelete)).toBeLessThan(order(ops(row)[realAll]));
      expect(ops(row)[realAll]).toHaveBeenCalledTimes(1);
    });

    it('shows the plan for the question: showPlan is what shows the objects', async () => {
      await run(row.command, { ...row.all.options });
      const { showPlan } = confirmBulkDelete.mock.calls[0][0];
      expect(called(row)).not.toContain(planFn);
      const deletesBefore = ops(row)[realAll].mock.calls.length;
      await showPlan();
      expect(ops(row)[planFn]).toHaveBeenCalledWith(...planArgs);
      // showing the plan deletes nothing
      expect(ops(row)[realAll]).toHaveBeenCalledTimes(deletesBefore);
    });

    it('a refusal before the login: exit 1, no login, no delete', async () => {
      checkBulkDelete.mockReturnValue(false);
      expect(await run(row.command, { ...row.all.options })).toBe(1);
      expect(getTokens).not.toHaveBeenCalled();
      expect(called(row)).toEqual([]);
    });

    it('-a -d: the guard hears the dry run, the preview runs, nothing is deleted', async () => {
      expect(await run(row.command, { ...row.all.options, dryRun: true })).toBe(
        0
      );
      expect(checkBulkDelete).toHaveBeenCalledWith(
        expect.objectContaining({ dryRun: true })
      );
      expect(confirmBulkDelete).toHaveBeenCalledWith(
        expect.objectContaining({ dryRun: true })
      );
      expect(ops(row)[previewAll]).toHaveBeenCalledWith(...previewAllArgs);
      expect(ops(row)[realAll]).not.toHaveBeenCalled();
    });

    it('-i x -d: a preview of that object, no question, nothing is deleted', async () => {
      expect(
        await run(row.command, { ...row.named.options, dryRun: true })
      ).toBe(0);
      expect(ops(row)[previewNamed]).toHaveBeenCalledWith(...previewNamedArgs);
      expect(ops(row)[realNamed]).not.toHaveBeenCalled();
      expect(confirmBulkDelete).not.toHaveBeenCalled();
      expect(checkBulkDelete).not.toHaveBeenCalled();
    });

    it('-i x (no -d): deletes that object, never asks, never previews', async () => {
      expect(await run(row.command, { ...row.named.options })).toBe(0);
      expect(ops(row)[realNamed]).toHaveBeenCalledWith(...realNamedArgs);
      expect(ops(row)[previewNamed]).not.toHaveBeenCalled();
      expect(confirmBulkDelete).not.toHaveBeenCalled();
    });

    it('a declined question: exit 1 and nothing is deleted', async () => {
      confirmBulkDelete.mockResolvedValue(false);
      expect(await run(row.command, { ...row.all.options })).toBe(1);
      expect(ops(row)[realAll]).not.toHaveBeenCalled();
      expect(ops(row)[previewAll]).not.toHaveBeenCalled();
    });

    it('a failing preview of everything exits 1', async () => {
      ops(row)[previewAll].mockResolvedValue(false);
      expect(await run(row.command, { ...row.all.options, dryRun: true })).toBe(
        1
      );
    });

    it('a failing preview of a named object exits 1', async () => {
      ops(row)[previewNamed].mockResolvedValue(false);
      expect(
        await run(row.command, { ...row.named.options, dryRun: true })
      ).toBe(1);
    });

    it('a failed login exits 1 and deletes nothing', async () => {
      getTokens.mockResolvedValue(false);
      expect(await run(row.command, { ...row.all.options, yes: true })).toBe(1);
      expect(called(row)).toEqual([]);
    });

    it('--allow-failures goes to the real delete of everything, and to a preview only where the dry run follows it', async () => {
      // a dry run ends as the run it previews would (record 0069); that the framework turns the option
      // off for a named delete is in NamedDelete.test.js
      const previewed = (args) =>
        args.map((value, i) => (i === row.dryRunFollowsAt ? true : value));

      await run(row.command, {
        ...row.all.options,
        yes: true,
        allowFailures: true,
      });
      const args = ops(row)[realAll].mock.calls[0];
      expect(args[row.all.allowFailuresAt]).toBe(true);

      jest.clearAllMocks();
      await run(row.command, {
        ...row.all.options,
        dryRun: true,
        allowFailures: true,
      });
      // the preview gets what it is for and nothing else, so the flag cannot reach it
      expect(ops(row)[previewAll].mock.calls[0]).toEqual(
        previewed(previewAllArgs)
      );
      jest.clearAllMocks();
      await run(row.command, {
        ...row.named.options,
        dryRun: true,
        allowFailures: true,
      });
      expect(ops(row)[previewNamed].mock.calls[0]).toEqual(
        previewed(previewNamedArgs)
      );
    });
  }
);

describe('script delete -a with prefixes and filters', () => {
  const ScriptOps = () => modules['../../src/ops/ScriptOps'];

  it('-a -p X -p Y -y deletes the scripts of those prefixes only, and the question names them', async () => {
    expect(
      await run('script/script-delete', {
        all: true,
        yes: true,
        prefix: ['X', 'Y'],
        language: 'groovy',
      })
    ).toBe(0);
    expect(checkBulkDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        what: 'non-default scripts that start with "X" or "Y"',
      })
    );
    expect(ScriptOps().deleteAllScripts).toHaveBeenCalledWith(
      expect.objectContaining({ language: 'groovy' }),
      undefined,
      ['X', 'Y']
    );
  });

  it('-a -p X -d shows the plan with the filters and the prefixes and deletes nothing', async () => {
    await run('script/script-delete', {
      all: true,
      dryRun: true,
      prefix: ['X'],
      context: 'journey',
    });
    expect(ScriptOps().printScriptDeletePlan).toHaveBeenCalledWith(
      expect.objectContaining({ context: 'journey' }),
      ['X']
    );
    expect(ScriptOps().deleteAllScripts).not.toHaveBeenCalled();
  });
});

describe('secretstore mapping delete with -g and -t', () => {
  const SecretStoreOps = () => modules['../../src/ops/SecretStoreOps'];

  it('-g -t X -i ESV -a -d previews the global store of that type and deletes nothing', async () => {
    await run('secretstore/secretstore-mapping-delete', {
      secretstoreId: 'ESV',
      secretstoreType: 'KeyStoreSecretStore',
      global: true,
      all: true,
      dryRun: true,
    });
    expect(
      SecretStoreOps().printSecretStoreMappingDeletePlan
    ).toHaveBeenCalledWith('ESV', 'KeyStoreSecretStore', true);
    expect(SecretStoreOps().deleteSecretStoreMappings).not.toHaveBeenCalled();
  });
});

describe('service delete: the question names its scope', () => {
  it('-a -g asks with a warning that says the services are global', async () => {
    await run('service/service-delete', { all: true, global: true });
    expect(confirmBulkDelete.mock.calls[0][0].warning).toMatch(
      /^This permanently deletes all global services from /
    );
  });

  it('-a asks without a warning of its own: the question names the host and the realm', async () => {
    await run('service/service-delete', { all: true });
    expect(confirmBulkDelete.mock.calls[0][0].warning).toBeUndefined();
  });
});
