import fs from 'fs';
import os from 'os';
import path from 'path';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

/**
 * A rule of `frodo config-manager pull all` and `pull all-static`: a step that reads a file from the config folder (authz
 * policy sets, OAuth2 clients, SAML, service objects, raw, CSP) never aborts the other steps. A conventional file that is not in
 * the folder is skipped with a warning (there is nothing to export, see
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md);
 * a file that exists and cannot be processed is a failed step. The organization privileges are the library's file-set
 * functions now: their rows are in ConfigManagerStaticTypesFakeTenant.test.js.
 */

const printError = jest.fn();
const printMessage = jest.fn();
const verboseMessage = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError: class FrodoError extends Error {},
  frodo: {},
  state: {},
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printError,
  printMessage,
  verboseMessage,
}));

const { configFileStep, existingConfigFile } =
  await import('../../src/ops/configManager/ConfigFileStep');

describe('configFileStep', () => {
  let folder;

  /** A config folder holding the given files, each with an empty JSON array. */
  const configFolder = (...files) => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-step-'));
    for (const file of files) fs.writeFileSync(path.join(folder, file), '[]');
    return folder;
  };

  beforeEach(() => jest.resetAllMocks());

  it('calls the exporter with the file in the config folder', async () => {
    const exporter = jest.fn(async () => true);
    const outcome = await configFileStep(
      'SAML',
      'saml.json',
      exporter
    )({ configFolder: configFolder('saml.json') });
    expect(exporter).toHaveBeenCalledWith(`${folder}/saml.json`);
    expect(outcome).toBe(true);
    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).not.toHaveBeenCalled();
  });

  it('fails the step when the exporter says it failed', async () => {
    const exporter = jest.fn(async () => false);
    await expect(
      configFileStep(
        'SAML',
        'saml.json',
        exporter
      )({ configFolder: configFolder('saml.json') })
    ).resolves.toBe(false);
  });

  it('a file that exists but is not valid JSON is a failed step, not a skip', async () => {
    // what the four exporters do: they read the file inside a try, print their
    // own error and answer false
    const exporter = jest.fn(async (file) => {
      try {
        JSON.parse(fs.readFileSync(file, 'utf8'));
        return true;
      } catch {
        return false;
      }
    });
    configFolder();
    fs.writeFileSync(path.join(folder, 'saml.json'), '{ not json');
    await expect(
      configFileStep('SAML', 'saml.json', exporter)({ configFolder: folder })
    ).resolves.toBe(false);
    expect(exporter).toHaveBeenCalledTimes(1);
    expect(printMessage).not.toHaveBeenCalled();
  });

  it('does not throw when the exporter throws, and says which file to check', async () => {
    const error = new Error('unexpected');
    const exporter = jest.fn(async () => {
      throw error;
    });
    await expect(
      configFileStep(
        'Authz Policy Sets',
        'authz-policies.json',
        exporter
      )({
        configFolder: configFolder('authz-policies.json'),
      })
    ).resolves.toBe(false);
    expect(printError).toHaveBeenCalledWith(
      error,
      'Error exporting Authz Policy Sets, please make sure authz-policies.json in the config folder can be read and has the expected content.'
    );
  });

  it('skips with a warning that names the file and the folder when the file is missing', async () => {
    const exporter = jest.fn(async () => {
      throw new Error('ENOENT');
    });
    const outcome = await configFileStep(
      'SAML',
      'saml.json',
      exporter
    )({ configFolder: configFolder('other.json') });
    expect(outcome).toBe(true);
    expect(exporter).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage).toHaveBeenCalledWith(
      `Skipping SAML: no saml.json in '${folder}'.`,
      'warn'
    );
  });

  it('skips with a warning when no config folder was given', async () => {
    const exporter = jest.fn(async () => true);
    const outcome = await configFileStep('SAML', 'saml.json', exporter)({});
    expect(outcome).toBe(true);
    expect(exporter).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledWith(
      'Skipping SAML: no saml.json in the config folder.',
      'warn'
    );
  });

  it('lets the next step run after a failing one', async () => {
    const order = [];
    const steps = [
      configFileStep('A', 'a.json', async () => {
        order.push('a');
        throw new Error('boom');
      }),
      configFileStep('B', 'b.json', async () => {
        order.push('b');
        return true;
      }),
    ];
    const config = configFolder('a.json', 'b.json');
    for (const step of steps) await step({ configFolder: config });
    expect(order).toEqual(['a', 'b']);
  });
});

describe('optional config files', () => {
  let folder;

  beforeEach(() => {
    jest.resetAllMocks();
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-all-'));
  });

  it('existingConfigFile gives the path only when the file exists', () => {
    expect(existingConfigFile(undefined, 'raw.json')).toBeNull();
    expect(existingConfigFile(folder, 'raw.json')).toBeNull();
    fs.writeFileSync(path.join(folder, 'raw.json'), '[]');
    expect(existingConfigFile(folder, 'raw.json')).toBe(`${folder}/raw.json`);
  });

  it('an optional step skips quietly when its file is missing', async () => {
    const exporter = jest.fn(async () => true);
    const outcome = await configFileStep('raw config', 'raw.json', exporter, {
      optional: true,
    })({ configFolder: folder });
    expect(outcome).toBe(true);
    expect(exporter).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
    expect(verboseMessage).toHaveBeenCalledWith(
      'Skipping raw config: no raw.json in the config folder.'
    );
    expect(printMessage).not.toHaveBeenCalled();
  });

  it('an optional step runs when its file exists', async () => {
    fs.writeFileSync(path.join(folder, 'raw.json'), '[]');
    const exporter = jest.fn(async () => true);
    await configFileStep('raw config', 'raw.json', exporter, {
      optional: true,
    })({ configFolder: folder });
    expect(exporter).toHaveBeenCalledWith(`${folder}/raw.json`);
  });

  it('a step that is not optional skips with a warning, not quietly, when its file is missing', async () => {
    const exporter = jest.fn(async () => true);
    const outcome = await configFileStep(
      'SAML',
      'saml.json',
      exporter
    )({
      configFolder: folder,
    });
    expect(outcome).toBe(true);
    expect(exporter).not.toHaveBeenCalled();
    expect(printMessage).toHaveBeenCalledWith(
      `Skipping SAML: no saml.json in '${folder}'.`,
      'warn'
    );
    expect(verboseMessage).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
  });
});

describe('a step that pulls everything when its file is not there', () => {
  let folder;
  const step = (exporter, settings = { absentMeansAll: true }) =>
    configFileStep('SAML', 'saml.json', exporter, settings);

  beforeEach(() => {
    jest.resetAllMocks();
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-all-everything-'));
  });

  it('calls the exporter with no file, says so only in the verbose output, and succeeds', async () => {
    const exporter = jest.fn(async () => true);

    const outcome = await step(exporter)({ configFolder: folder });

    expect(outcome).toBe(true);
    expect(exporter).toHaveBeenCalledTimes(1);
    expect(exporter).toHaveBeenCalledWith(null);
    expect(verboseMessage).toHaveBeenCalledWith(
      `No saml.json in '${folder}': pulling everything for SAML.`
    );
    expect(printMessage).not.toHaveBeenCalled();
    expect(printError).not.toHaveBeenCalled();
  });

  it('does the same when no config folder was given, and when the config folder is unusable', async () => {
    const exporter = jest.fn(async () => true);

    await step(exporter)({});
    await step(exporter)({ configFolder: folder, configFolderUnusable: true });

    expect(exporter).toHaveBeenCalledTimes(2);
    expect(exporter).toHaveBeenNthCalledWith(1, null);
    expect(exporter).toHaveBeenNthCalledWith(2, null);
    expect(printMessage).not.toHaveBeenCalled();
  });

  it('calls the exporter with the file when the file is there: the file selects what is pulled', async () => {
    fs.writeFileSync(path.join(folder, 'saml.json'), '{}');
    const exporter = jest.fn(async () => true);

    await step(exporter)({ configFolder: folder });

    expect(exporter).toHaveBeenCalledWith(`${folder}/saml.json`);
    expect(verboseMessage).not.toHaveBeenCalled();
  });

  it('is a failed step when the exporter says that it failed, with or without the file', async () => {
    const exporter = jest.fn(async () => false);
    fs.writeFileSync(path.join(folder, 'saml.json'), '{}');

    await expect(step(exporter)({ configFolder: folder })).resolves.toBe(false);
    fs.rmSync(path.join(folder, 'saml.json'));
    await expect(step(exporter)({ configFolder: folder })).resolves.toBe(false);
  });

  it('does not throw when the exporter throws while pulling everything, and says which file to check', async () => {
    const error = new Error('unexpected');
    const exporter = jest.fn(async () => {
      throw error;
    });

    await expect(step(exporter)({ configFolder: folder })).resolves.toBe(false);

    expect(printError).toHaveBeenCalledWith(
      error,
      'Error exporting SAML, please make sure saml.json in the config folder can be read and has the expected content.'
    );
  });

  it('says in the file it carries that it pulls everything, and a plain step says that it does not', () => {
    expect(step(async () => true).configFile).toEqual({
      fileName: 'saml.json',
      optional: false,
      absentMeansAll: true,
    });
    expect(
      configFileStep('SAML', 'saml.json', async () => true).configFile
    ).toEqual({
      fileName: 'saml.json',
      optional: false,
      absentMeansAll: false,
    });
    expect(
      configFileStep('raw config', 'raw.json', async () => true, {
        optional: true,
      }).configFile
    ).toEqual({ fileName: 'raw.json', optional: true, absentMeansAll: false });
  });
});
