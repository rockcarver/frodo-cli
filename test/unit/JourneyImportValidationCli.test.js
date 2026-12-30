import { Command } from 'commander';
import { jest } from '@jest/globals';

const getTokens = jest.fn();
const importJourneyFromFile = jest.fn();
const importJourneysFromFile = jest.fn();
const importJourneysFromFiles = jest.fn();
const importFirstJourneyFromFile = jest.fn();
const importEverythingFromFile = jest.fn();
const importEverythingFromFiles = jest.fn();
const importEntityfromFile = jest.fn();
const configManagerImportJourneys = jest.fn();
const verboseMessage = jest.fn();
const printMessage = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  frodo: {
    utils: {
      constants: {
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
      },
    },
  },
  state: { getDirectory: () => '/tmp' },
}));

jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(...args) {
      super(...args);
      this.argument('[host]')
        .argument('[realm]')
        .argument('[username]')
        .argument('[password]');
    }

    handleDefaultArgsAndOpts() {}
    requireOneOf() {
      return this;
    }
    usesRealm() {
      return this;
    }
    multiOp() {
      return this;
    }
    // adds --allow-unresolved-esv on a command that writes text or files that can name an ESV placeholder; the mock only lets the chain go on
    writesEsvPlaceholders() {
      return this;
    }
  },
}));
// journey import logs in through trackLogin(), which hands out getTokens and remembers a failed login
const trackLogin = () => ({
  login: (...args) => getTokens(...args),
  loginFailed: () => false,
});
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens,
  trackLogin,
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
  verboseMessage,
  // the gate of `config import` that the command makes prints errors
  printError: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: { positive: (text) => text, command: (text) => text },
}));
jest.unstable_mockModule('../../src/ops/JourneyOps', () => ({
  importJourneyFromFile,
  importJourneysFromFile,
  importJourneysFromFiles,
  importFirstJourneyFromFile,
}));
jest.unstable_mockModule('../../src/ops/ConfigOps', () => ({
  importEverythingFromFile,
  importEverythingFromFiles,
  importEntityfromFile,
}));
jest.unstable_mockModule(
  '../../src/ops/configManager/FrConfigJourneysOps',
  () => ({ configManagerImportJourneys })
);

const { default: setupJourneyImport } = await import(
  '../../src/cli/journey/journey-import'
);
const { default: setupConfigImport } = await import(
  '../../src/cli/config/config-import'
);
const { default: setupConfigManagerPush } = await import(
  '../../src/cli/config-manager/config-manager-push/config-manager-push-journeys'
);

async function invoke(program, options, realm = 'alpha') {
  process.exitCode = 0;
  for (const [key, value] of Object.entries(options)) {
    program.setOptionValue(key, value);
  }
  return program._actionHandler.call(program, [
    undefined,
    realm,
    undefined,
    undefined,
  ]);
}

describe('CLI import validation option wiring', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    getTokens.mockResolvedValue(true);
    for (const operation of [
      importJourneyFromFile,
      importJourneysFromFile,
      importJourneysFromFiles,
      importFirstJourneyFromFile,
      importEverythingFromFile,
      importEverythingFromFiles,
      importEntityfromFile,
      configManagerImportJourneys,
    ]) {
      operation.mockResolvedValue(true);
    }
  });

  test.each([false, true])(
    'journey import forwards validate=%s to every import mode',
    async (validate) => {
      await invoke(setupJourneyImport(), {
        journeyId: 'login',
        file: 'journey.json',
        validate,
      });
      expect(importJourneyFromFile).toHaveBeenLastCalledWith(
        'login',
        'journey.json',
        expect.objectContaining({ validate })
      );

      await invoke(setupJourneyImport(), {
        all: true,
        file: 'journeys.json',
        validate,
      });
      expect(importJourneysFromFile).toHaveBeenLastCalledWith(
        'journeys.json',
        expect.objectContaining({ validate }),
        undefined
      );

      await invoke(setupJourneyImport(), { file: 'journey.json', validate });
      expect(importFirstJourneyFromFile).toHaveBeenLastCalledWith(
        'journey.json',
        expect.objectContaining({ validate })
      );

      await invoke(setupJourneyImport(), { allSeparate: true, validate });
      expect(importJourneysFromFiles).toHaveBeenLastCalledWith(
        expect.objectContaining({ validate }),
        undefined
      );
    }
  );

  test('journey import forwards --allow-failures to the bulk imports', async () => {
    await invoke(setupJourneyImport(), {
      all: true,
      file: 'journeys.json',
      allowFailures: true,
    });
    expect(importJourneysFromFile).toHaveBeenLastCalledWith(
      'journeys.json',
      expect.anything(),
      true
    );

    await invoke(setupJourneyImport(), {
      allSeparate: true,
      allowFailures: true,
    });
    expect(importJourneysFromFiles).toHaveBeenLastCalledWith(
      expect.anything(),
      true
    );
  });

  test('default validation failure for the invalid journey fixture makes import fail', async () => {
    const program = setupJourneyImport();
    importJourneyFromFile.mockResolvedValueOnce(false);
    process.exitCode = 0;
    await program.parseAsync([
      'node',
      'frodo',
      '-i',
      'test',
      '-f',
      'test/e2e/exports/all/allAlphaJourneys.journey.json',
    ]);

    expect(importJourneyFromFile).toHaveBeenCalledWith(
      'test',
      'test/e2e/exports/all/allAlphaJourneys.journey.json',
      expect.objectContaining({ validate: true })
    );
    expect(process.exitCode).toBe(1);
  });

  test.each([false, true])(
    'full config import forwards validateJourneys=%s in every mode',
    async (validateJourneys) => {
      await invoke(setupConfigImport(), {
        all: true,
        file: 'config.json',
        validate: validateJourneys,
      });
      // the last argument is what is asked before the import sends anything (-y, -d)
      expect(importEverythingFromFile).toHaveBeenLastCalledWith(
        'config.json',
        expect.objectContaining({ validateJourneys }),
        undefined,
        expect.any(Function)
      );

      await invoke(setupConfigImport(), {
        allSeparate: true,
        validate: validateJourneys,
      });
      expect(importEverythingFromFiles).toHaveBeenLastCalledWith(
        expect.objectContaining({ validateJourneys }),
        undefined,
        expect.any(Function)
      );

      await invoke(setupConfigImport(), {
        file: 'journey.json',
        validate: validateJourneys,
      });
      expect(importEntityfromFile).toHaveBeenLastCalledWith(
        'journey.json',
        undefined,
        expect.objectContaining({ validateJourneys }),
        expect.any(Function)
      );
    }
  );

  test('full config import forwards --allow-failures in -a and -A', async () => {
    await invoke(setupConfigImport(), {
      all: true,
      file: 'config.json',
      allowFailures: true,
    });
    expect(importEverythingFromFile).toHaveBeenLastCalledWith(
      'config.json',
      expect.anything(),
      true,
      expect.any(Function)
    );

    await invoke(setupConfigImport(), {
      allSeparate: true,
      allowFailures: true,
    });
    expect(importEverythingFromFiles).toHaveBeenLastCalledWith(
      expect.anything(),
      true,
      expect.any(Function)
    );
  });

  test.each([false, true])(
    'config-manager push forwards validate=%s',
    async (validate) => {
      const program = setupConfigManagerPush();
      await invoke(program, { validate });
      expect(configManagerImportJourneys).toHaveBeenCalledWith(
        undefined,
        'alpha',
        undefined,
        validate,
        undefined
      );
    }
  );

  test.each([true, undefined])(
    'config-manager push hands the value of --allow-failures (%s) to the ops function',
    async (allowFailures) => {
      const program = setupConfigManagerPush();
      await invoke(program, { validate: true, allowFailures });
      expect(configManagerImportJourneys).toHaveBeenCalledWith(
        undefined,
        'alpha',
        undefined,
        true,
        allowFailures
      );
    }
  );
});
