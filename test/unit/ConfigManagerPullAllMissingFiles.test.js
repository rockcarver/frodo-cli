import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { configOfStub } from '../utils/SupportedConfigTypes.js';

/**
 * The steps of `config-manager pull all` that read a file from the config folder
 * (agents.json, authz-policies.json, oauth-clients.json, saml.json, service-objects.json).
 * Four of them need no file: a file that is not in the folder means that the
 * step pulls everything (its exporter gets `null` and the realm of the command),
 * which is what a file that lists everything would do, and a file that is there
 * still selects what is pulled. The fifth, service-objects.json, lists what
 * cannot be guessed: without it there is nothing for that step to export, so
 * the step is skipped with a warning and does not fail the command (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md,
 * run them all, then fail if any failed). A file that is there and cannot be processed still fails its
 * step, and so does any other step. `pull all-static` reads no config file at
 * all.
 *
 * The real import graph of the exporters pulls in all of frodo-lib, whose
 * bundled ESM cannot load under jest's ESM runtime, so the library is a stub
 * and every relative import of FrConfigAllOps (all the exporters) is a spy. The
 * step wrapper (ConfigFileStep) and the run tracker (OperationRun) stay real.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const allOps = path.resolve(root, 'src/ops/configManager/FrConfigAllOps.ts');

let deploymentType = 'cloud';
let workingDirectory = '.';
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    config: configOfStub,
    utils: {
      // where `pull all` says it writes
      getWorkingDirectory: () => workingDirectory,
      constants: {
        CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
      },
    },
  },
  state: { getDeploymentType: () => deploymentType },
}));

// every relative import of FrConfigAllOps becomes spies, except the step
// wrapper and the run tracker
const spies = new Map();
const source = fs.readFileSync(allOps, 'utf8');
for (const [, names, from] of source.matchAll(
  /^import \{([^}]*)\} from '(\.[^']+)';/gms
)) {
  const target = path.resolve(path.dirname(allOps), from);
  if (/\/(ConfigFileStep|OperationRun)$/.test(target)) continue;
  const exports = spies.get(target) ?? {};
  for (const name of names.split(',')) {
    if (name.trim()) exports[name.trim()] = jest.fn(async () => true);
  }
  spies.set(target, exports);
}
// the real step wrapper and run tracker print through these
const consoleTarget = path.resolve(root, 'src/utils/terminal/Console');
spies.set(consoleTarget, {
  ...spies.get(consoleTarget),
  printError: jest.fn(),
  printMessage: jest.fn(),
  verboseMessage: jest.fn(),
});
for (const [target, exports] of spies) {
  jest.unstable_mockModule(target, () => exports);
}
const { printError, printMessage, verboseMessage } = spies.get(consoleTarget);
const exporter = (file, name) =>
  (spies.get(path.resolve(root, 'src/ops/configManager', file)) ??
    spies.get(path.resolve(root, 'src/configManagerOps', file)))[name];

const {
  configManagerExportAllWithConfigFolder,
  configManagerExportAllStatic,
  deploymentMapAll,
  deploymentMapAllStatic,
} = await import(allOps);

/**
 * The four steps that read a conventional file, with their exporters. `everything`: the step
 * pulls everything when the file is not there, and the arguments of its exporter after the
 * file (the failures flag, the layout where the exporter takes one, and the realm).
 */
const FILE_STEPS = [
  {
    step: 'authz-policies',
    file: 'authz-policies.json',
    label: 'Authz Policy Sets',
    everything: [false, undefined],
    realmAt: 2,
    exporter: () =>
      exporter(
        'FrConfigAuthzPoliciesOps',
        'configManagerExportAuthzPolicySets'
      ),
  },
  {
    step: 'agents',
    file: 'agents.json',
    label: 'agents',
    everything: [false, undefined, undefined, undefined, 'agents', false],
    realmAt: 3,
    exporter: () =>
      exporter('FrConfigOauth2AgentOps', 'configManagerExportOAuth2Agents'),
  },
  {
    step: 'oauth-clients',
    file: 'oauth-clients.json',
    label: 'OAuth2 clients',
    everything: [false, undefined, undefined, undefined, false],
    realmAt: 3,
    exporter: () =>
      exporter('FrConfigOAuth2ClientOps', 'configManagerExportOAuth2Clients'),
  },
  {
    step: 'saml',
    file: 'saml.json',
    label: 'SAML',
    everything: [false, undefined, undefined],
    realmAt: 3,
    exporter: () => exporter('FrConfigSamlOps', 'configManagerExportSaml'),
  },
  {
    step: 'service-objects',
    file: 'service-objects.json',
    label: 'service objects',
    exporter: () =>
      exporter(
        'FrConfigServiceObjectsOps',
        'configManagerExportServiceObjectsFromFile'
      ),
  },
];
const scriptsExporter = () =>
  exporter('FrConfigScriptOps', 'configManagerExportScripts');

const warnings = () =>
  printMessage.mock.calls
    .filter(([, level]) => level === 'warn')
    .map(([text]) => text);
const errors = () =>
  printMessage.mock.calls
    .filter(([, level]) => level === 'error')
    .map(([text]) => text);

const configFolder = (...files) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-missing-'));
  for (const file of files) fs.writeFileSync(path.join(folder, file), '[]');
  return folder;
};

beforeEach(() => {
  jest.clearAllMocks();
  deploymentType = 'cloud';
  workingDirectory = '.';
  for (const exports of spies.values()) {
    for (const fn of Object.values(exports)) {
      if (jest.isMockFunction(fn) && fn !== printMessage) {
        fn.mockReset();
        if (fn !== printError && fn !== verboseMessage) {
          fn.mockImplementation(async () => true);
        }
      }
    }
  }
  // the layout of the tree is not what these tests are about: `pull all` decides none (the exporters get undefined)
  spies
    .get(path.resolve(root, 'src/utils/settings/TreeLayout'))
    .decideApplicationLayout.mockImplementation(() => undefined);
});

describe.each(['cloud', 'forgeops', 'classic'])(
  'pull all on a %s deployment',
  (deployment) => {
    // the steps of this deployment that read a conventional file
    const fileSteps = FILE_STEPS.filter(({ step }) =>
      deploymentMapAll[deployment].some(({ name }) => name === step)
    );

    beforeEach(() => {
      deploymentType = deployment;
    });

    test('has file steps to test', () => {
      expect(fileSteps.length).toBeGreaterThanOrEqual(3);
    });

    // the steps of this deployment that skip when their file is not there, and the ones that pull everything
    const skipping = fileSteps.filter(({ everything }) => !everything);
    const pulling = fileSteps.filter(({ everything }) => everything);

    test('pulls everything for the steps that need no file, and skips the others with a warning, when the config folder has none of the files, and succeeds', async () => {
      const folder = configFolder();

      expect(
        await configManagerExportAllWithConfigFolder({ configFolder: folder })
      ).toBe(true);

      expect(warnings().sort()).toEqual(
        skipping
          .map(
            ({ file, label }) => `Skipping ${label}: no ${file} in '${folder}'.`
          )
          .sort()
      );
      for (const { exporter: of } of skipping) {
        expect(of()).not.toHaveBeenCalled();
      }
      // no file: the exporter gets null, then the arguments of a pull of everything (no realm here)
      for (const { exporter: of, everything } of pulling) {
        expect(of()).toHaveBeenCalledTimes(1);
        expect(of()).toHaveBeenCalledWith(null, ...everything);
      }
      // everything else still ran, and nothing was reported as failed
      expect(scriptsExporter()).toHaveBeenCalledTimes(1);
      expect(errors()).toEqual([]);
      expect(printError).not.toHaveBeenCalled();
      // raw config stays a quiet skip, as before
      expect(warnings().join('\n')).not.toMatch(/raw/);
    });

    test('hands the realm of the command to the steps that pull everything, which it narrows', async () => {
      await configManagerExportAllWithConfigFolder({
        configFolder: configFolder(),
        realm: 'alpha',
      });

      for (const { exporter: of, everything, realmAt } of pulling) {
        // two steps may share a function: the call of a step is the one with its own arguments
        const args = of().mock.calls.find(
          (call) => call.length === 1 + everything.length
        );
        expect(args[0]).toBeNull();
        // the file, then the arguments of a pull of everything, with the realm among them
        expect(args[realmAt]).toBe('alpha');
      }
    });

    test('runs the steps whose file is there and pulls everything or skips for the others', async () => {
      const folder = configFolder('saml.json', 'authz-policies.json');

      expect(
        await configManagerExportAllWithConfigFolder({ configFolder: folder })
      ).toBe(true);

      const [authz, agents, clients, saml] = FILE_STEPS;
      // the file, the failures flag, the layout decision of `pull all` where the exporter takes one (none
      // here: the decision is faked, see PullAllHandsLayoutToStandaloneKinds.test.js) and the realm (none)
      expect(saml.exporter()).toHaveBeenCalledWith(
        `${folder}/saml.json`,
        ...saml.everything
      );
      expect(authz.exporter()).toHaveBeenCalledWith(
        `${folder}/authz-policies.json`,
        ...authz.everything
      );
      // the steps without their files pull everything
      expect(agents.exporter()).toHaveBeenCalledWith(null, ...agents.everything);
      expect(clients.exporter()).toHaveBeenCalledWith(
        null,
        ...clients.everything
      );
      expect(warnings()).toHaveLength(skipping.length);
    });

    test('a file that is there and cannot be processed fails its step, and the step is not pulled in full instead', async () => {
      const folder = configFolder('saml.json');
      const saml = FILE_STEPS.find(({ step }) => step === 'saml');
      saml.exporter().mockImplementation(async () => false);

      expect(
        await configManagerExportAllWithConfigFolder({ configFolder: folder })
      ).toBe(false);

      expect(errors()).toHaveLength(1);
      expect(errors()[0]).toMatch(/- saml$/);
      expect(saml.exporter()).toHaveBeenCalledTimes(1);
      expect(saml.exporter()).toHaveBeenCalledWith(
        `${folder}/saml.json`,
        ...saml.everything
      );
    });

    test('an exporter that throws while pulling everything is one failed step, and the others still run', async () => {
      const [authz] = FILE_STEPS;
      authz.exporter().mockImplementation(async () => {
        throw new Error('boom');
      });

      expect(
        await configManagerExportAllWithConfigFolder({
          configFolder: configFolder(),
        })
      ).toBe(false);

      expect(errors()).toHaveLength(1);
      expect(errors()[0]).toMatch(/- authz-policies$/);
      expect(scriptsExporter()).toHaveBeenCalledTimes(1);
    });
  }
);

/**
 * The overrides files of the steps `oauth-cimd-profiles`, `oauth-issuers` and `oauth-software-publishers` are optional input to steps that
 * need none: they are not file steps, so a config folder without them is not warned about, and a config
 * folder that has one hands its path to the exporter (frodo-cli#1250 and #1257).
 */
describe.each(['cloud', 'forgeops', 'classic'])(
  'pull all on a %s deployment, with the optional overrides files of the discovery steps',
  (deployment) => {
    const STEPS = [
      {
        file: 'oauth-cimd-profiles.json',
        module: 'src/ops/CIMDProfileConfigOps',
        name: 'configManagerExportCIMDProfiles',
      },
      {
        file: 'oauth-issuers.json',
        module: 'src/ops/OAuth2TrustedJwtIssuerConfigOps',
        name: 'configManagerExportTrustedJwtIssuers',
      },
      {
        file: 'oauth-software-publishers.json',
        module: 'src/ops/SoftwarePublisherConfigOps',
        name: 'configManagerExportSoftwarePublishers',
      },
    ];
    const exporterOf = ({ module, name }) =>
      spies.get(path.resolve(root, module))[name];

    beforeEach(() => {
      deploymentType = deployment;
    });

    test.each(STEPS)(
      'a config folder without $file is not warned about, and the exporter gets no file',
      async (step) => {
        const folder = configFolder();

        expect(
          await configManagerExportAllWithConfigFolder({ configFolder: folder })
        ).toBe(true);

        expect(exporterOf(step)).toHaveBeenCalledWith(
          undefined,
          undefined,
          true,
          false,
          null
        );
        expect(warnings().join('\n')).not.toMatch(
          /cimd|oauth-issuers|oauth-software-publishers|trusted JWT|software publisher/i
        );
        expect(errors()).toEqual([]);
      }
    );

    test.each(STEPS)(
      'a config folder that has $file hands its path to the exporter',
      async (step) => {
        const folder = configFolder(step.file);

        expect(
          await configManagerExportAllWithConfigFolder({ configFolder: folder })
        ).toBe(true);

        expect(exporterOf(step)).toHaveBeenCalledWith(
          undefined,
          undefined,
          true,
          false,
          `${folder}/${step.file}`
        );
      }
    );
  }
);

describe('pull all, mixed outcomes (cloud)', () => {
  const stepCount = deploymentMapAll.cloud.length;

  test('a file that is there and fails its step fails the command; the skipped step and the steps that pull everything are not in the summary', async () => {
    const folder = configFolder('saml.json');
    exporter('FrConfigSamlOps', 'configManagerExportSaml').mockImplementation(
      async () => false // an unreadable or unparseable file: the exporter says so
    );

    expect(
      await configManagerExportAllWithConfigFolder({ configFolder: folder })
    ).toBe(false);

    expect(errors()).toEqual([`1 of ${stepCount} steps failed:\n  - saml`]);
    expect(warnings()).toHaveLength(1); // service-objects: the others pull everything
  });

  test('another step that fails still fails the command while the files are missing', async () => {
    scriptsExporter().mockImplementation(async () => false);

    expect(
      await configManagerExportAllWithConfigFolder({
        configFolder: configFolder(),
      })
    ).toBe(false);

    expect(errors()).toEqual([`1 of ${stepCount} steps failed:\n  - scripts`]);
    expect(warnings()).toHaveLength(1); // service-objects
  });

  test('--allow-failures keeps the exit successful for that failure and still skips the file that is missing', async () => {
    scriptsExporter().mockImplementation(async () => false);

    expect(
      await configManagerExportAllWithConfigFolder({
        configFolder: configFolder(),
        allowFailures: true,
      })
    ).toBe(true);

    expect(errors()).toEqual([]);
    expect(
      printMessage.mock.calls.filter(
        ([text, level]) => level === 'warn' && /steps? failed/.test(text)
      )
    ).toHaveLength(1);
    expect(warnings()).toHaveLength(2); // the skip of service-objects and the summary
  });
});

describe('pull all-static', () => {
  test('reads no config file: nothing is skipped or warned about when the folder is empty', async () => {
    for (const steps of Object.values(deploymentMapAllStatic)) {
      expect(steps.map(({ name }) => name)).not.toEqual(
        expect.arrayContaining(FILE_STEPS.map(({ step }) => step))
      );
    }

    expect(
      await configManagerExportAllStatic({ configFolder: configFolder() })
    ).toBe(true);

    expect(scriptsExporter()).toHaveBeenCalledTimes(1);
    for (const { exporter: of } of FILE_STEPS)
      expect(of()).not.toHaveBeenCalled();
    expect(printMessage).not.toHaveBeenCalled();
    expect(verboseMessage).not.toHaveBeenCalled();
  });

  test('still fails the command when a step fails, with one summary', async () => {
    scriptsExporter().mockImplementation(async () => false);

    expect(await configManagerExportAllStatic({})).toBe(false);

    expect(errors()).toEqual([
      `1 of ${deploymentMapAllStatic.cloud.filter(s => s.export).length} steps failed:\n  - scripts`,
    ]);
    expect(warnings()).toEqual([]);
  });
});

/**
 * A config folder that is not there (usually a mistyped path) is said once, not once per step that reads
 * a file from it. The steps still skip and still succeed (decision record 0040).
 */
describe.each(['cloud', 'forgeops', 'classic'])(
  'pull all on a %s deployment, with a config folder that does not exist',
  (deployment) => {
    const fileSteps = FILE_STEPS.filter(({ step }) =>
      deploymentMapAll[deployment].some(({ name }) => name === step)
    );
    const missing = () =>
      path.join(os.tmpdir(), `cm-no-such-folder-${process.pid}-${Date.now()}`);

    beforeEach(() => {
      deploymentType = deployment;
    });

    const skipping = fileSteps.filter(({ everything }) => !everything);
    const pulling = fileSteps.filter(({ everything }) => everything);

    test('says so once, naming the steps that are skipped and the steps that pull everything, and nothing fails', async () => {
      const folder = missing();

      expect(
        await configManagerExportAllWithConfigFolder({ configFolder: folder })
      ).toBe(true);

      // the wording itself, written out: Identity Cloud and ForgeOps have a step that needs its file, classic has none
      expect(warnings()).toEqual([
        deployment === 'classic'
          ? `The config folder '${folder}' does not exist, so the steps that can pull everything without a file do so (agents, authz-policies, oauth-clients, saml).`
          : `The config folder '${folder}' does not exist, so the steps that need a file from it are skipped (service-objects) and the steps that can pull everything without a file do so (agents, authz-policies, oauth-clients, saml).`,
      ]);
      for (const { exporter: of } of skipping) {
        expect(of()).not.toHaveBeenCalled();
      }
      // the steps that need no file pull everything: the one warning is the only word about the folder
      for (const { exporter: of, everything } of pulling) {
        expect(of()).toHaveBeenCalledWith(null, ...everything);
      }
      // the per-step lines are still there for whoever asks for the details
      for (const { file, label } of skipping) {
        expect(verboseMessage).toHaveBeenCalledWith(
          `Skipping ${label}: no ${file} in the config folder.`
        );
      }
      expect(scriptsExporter()).toHaveBeenCalledTimes(1);
      expect(errors()).toEqual([]);
      expect(printError).not.toHaveBeenCalled();
    });

    test('does not name raw config, which is a quiet skip even when the folder is there', async () => {
      await configManagerExportAllWithConfigFolder({
        configFolder: missing(),
      });

      expect(warnings().join('\n')).not.toMatch(/raw/);
    });

    test('a failing step still fails the command', async () => {
      scriptsExporter().mockImplementation(async () => false);

      expect(
        await configManagerExportAllWithConfigFolder({
          configFolder: missing(),
        })
      ).toBe(false);

      expect(errors()).toHaveLength(1);
      expect(errors()[0]).toMatch(/- scripts$/);
    });

    test('a config folder that is a file is not a folder', async () => {
      const folder = path.join(configFolder(), 'a-file');
      fs.writeFileSync(folder, '[]');

      expect(
        await configManagerExportAllWithConfigFolder({ configFolder: folder })
      ).toBe(true);

      expect(warnings()).toHaveLength(1);
      expect(warnings()[0]).toMatch(
        new RegExp(
          `^The config folder '.*a-file' is not a folder, so the steps`
        )
      );
    });

    test('a folder that is there keeps one warning per missing file of a step that skips and does not say the folder is missing', async () => {
      const folder = configFolder();

      await configManagerExportAllWithConfigFolder({ configFolder: folder });

      expect(warnings()).toHaveLength(skipping.length);
      expect(warnings().join('\n')).not.toMatch(/config folder '/);
      // the steps that skip warned on their own, so nothing of theirs is a quiet skip (raw config always is);
      // the others say in the verbose output that they pull everything
      expect(
        verboseMessage.mock.calls
          .map(([text]) => text)
          .filter((text) => !/raw config/.test(text))
          .filter((text) => !/pulling everything for/.test(text))
      ).toEqual([]);
      expect(
        verboseMessage.mock.calls
          .map(([text]) => text)
          .filter((text) => /pulling everything for/.test(text))
      ).toHaveLength(pulling.length);
    });
  }
);

describe('pull all, without a config folder in the options', () => {
  test('keeps the warning of the step that skips, pulls everything for the others and does not claim that a folder is missing', async () => {
    deploymentType = 'cloud';

    expect(await configManagerExportAllWithConfigFolder({})).toBe(true);

    expect(warnings()).toEqual([
      'Skipping service objects: no service-objects.json in the config folder.',
    ]);
    expect(warnings().join('\n')).not.toMatch(/does not exist|not a folder/);
    expect(
      exporter('FrConfigSamlOps', 'configManagerExportSaml')
    ).toHaveBeenCalledWith(null, false, undefined, undefined);
  });
});

/**
 * The config folder only says where config files are read from. The exported files go to the working
 * directory (-D or the current directory), and `pull all` names it, at the start and again before the
 * summary of failed steps.
 */
describe('pull all says where it writes', () => {
  const info = () =>
    printMessage.mock.calls
      .filter(([, level]) => level === 'info')
      .map(([text]) => text);
  const orderOf = (pick) =>
    printMessage.mock.calls
      .map((call, i) =>
        pick(call) ? printMessage.mock.invocationCallOrder[i] : 0
      )
      .find(Boolean);

  test('names the absolute working directory before the first step and after the last', async () => {
    workingDirectory = path.join(os.tmpdir(), 'matrix-out');

    expect(
      await configManagerExportAllWithConfigFolder({
        configFolder: configFolder(),
      })
    ).toBe(true);

    expect(info()).toEqual([
      `Exporting to ${workingDirectory}`,
      `Exported to ${workingDirectory}`,
    ]);
    const first = orderOf(([text]) => text.startsWith('Exporting to '));
    const last = orderOf(([text]) => text.startsWith('Exported to '));
    expect(first).toBeLessThan(scriptsExporter().mock.invocationCallOrder[0]);
    expect(last).toBeGreaterThan(scriptsExporter().mock.invocationCallOrder[0]);
  });

  test('turns a relative working directory (-D out) into an absolute path', async () => {
    workingDirectory = 'out/zion';

    await configManagerExportAllWithConfigFolder({
      configFolder: configFolder(),
    });

    expect(info()).toEqual([
      `Exporting to ${path.resolve('out/zion')}`,
      `Exported to ${path.resolve('out/zion')}`,
    ]);
    expect(path.isAbsolute(path.resolve('out/zion'))).toBe(true);
  });

  test('also names it when a step failed, before the summary of the failed steps', async () => {
    workingDirectory = path.join(os.tmpdir(), 'matrix-out');
    scriptsExporter().mockImplementation(async () => false);

    expect(
      await configManagerExportAllWithConfigFolder({
        configFolder: configFolder(),
      })
    ).toBe(false);

    expect(info()).toEqual([
      `Exporting to ${workingDirectory}`,
      `Exported to ${workingDirectory}`,
    ]);
    expect(orderOf(([text]) => text.startsWith('Exported to '))).toBeLessThan(
      orderOf(([text]) => /steps? failed/.test(text))
    );
  });
});
