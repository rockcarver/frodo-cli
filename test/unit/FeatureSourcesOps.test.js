import { beforeEach, describe, expect, jest, test } from '@jest/globals';

/**
 * `frodo feature` over the two sources of features: `idm` (IDM
 * tenant-configuration features) and `cloud` (features of the environment).
 * The library lists and routes both (`frodo.cloud.feature`); what is checked
 * here is what the commands add: what is read for which `--source`, the lines
 * a person and `--json` get, the exit code (true is 0, false is 1), the
 * questions before a change, and what each answer of an install or an
 * uninstall of a cloud feature is told as.
 *
 * The library and the terminal are spies. The IDM install and validate are in
 * FeatureOps.test.js.
 */

const idmFeature = {
  readIdmFeatures: jest.fn(),
  readIdmFeature: jest.fn(),
  hasIdmFeature: jest.fn(),
  validateIdmFeature: jest.fn(),
  installIdmFeature: jest.fn(),
  diagnoseIdmFeature: jest.fn(),
  canDiagnoseIdmFeature: jest.fn(),
};
const env = {
  readEnvFeatures: jest.fn(),
  installEnvFeature: jest.fn(),
};
const feature = {
  readFeatures: jest.fn(),
  readFeature: jest.fn(),
  installFeature: jest.fn(),
  uninstallFeature: jest.fn(),
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { cloud: { idmFeature, env, feature } },
  state: {
    getHost: () => 'https://openam-matrix.id.forgerock.io/am',
    getRealm: () => 'alpha',
  },
}));

const printError = jest.fn();
const printMessage = jest.fn();
const printDocument = jest.fn();
let rows = [];
const createTable = jest.fn(() => ({
  push: (row) => rows.push(row),
  toString: () => 'TABLE',
}));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printError,
  printMessage,
  printDocument,
  createTable,
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: {
    positive: (text) => `+${text}+`,
    negative: (text) => `-${text}-`,
    muted: (text) => `~${text}~`,
    heading: (text) => text,
    warning: (text) => text,
    command: (text) => text,
  },
}));
const confirm = jest.fn();
jest.unstable_mockModule('@inquirer/confirm', () => ({ default: confirm }));
const canPrompt = jest.fn();
jest.unstable_mockModule(
  '../../src/utils/interactive/PromptGateState',
  () => ({ canPrompt })
);

const {
  listFeatures,
  describeFeature,
  installFeatureCli,
  uninstallFeatureCli,
  validateFeature,
} = await import('../../src/ops/FeatureOps');
const { repairFeature } = await import('../../src/ops/FeatureRepairOps');

const printed = () =>
  printMessage.mock.calls.map(([text, type]) => [type, text]);
const dataLines = () =>
  printed()
    .filter(([type]) => type === 'data')
    .map(([, text]) => text);

const idmRow = (id, installedVersion) => ({
  id,
  source: 'idm',
  status: undefined,
  installedVersion,
  availableVersions: ['1'],
});
const cloudRow = (id, status, installedVersion) => ({
  id,
  source: 'cloud',
  status,
  installedVersion,
  availableVersions: ['1.0', '2.0'],
});
const ok = (source) => ({ source, outcome: 'ok' });
const BOTH = {
  rows: [
    idmRow('groups', '1'),
    idmRow('am/2fa/profiles'),
    cloudRow('remote-mcp', 'uninstalled'),
    cloudRow('service-accounts', 'installed', '2.0'),
    cloudRow('zion', 'installing'),
  ],
  outcomes: [ok('idm'), ok('cloud')],
};

/**
 * The error the library raises before a request when the token lacks a scope:
 * its own class, with a code, wrapped by the read that failed.
 */
const scopeError = () =>
  Object.assign(new Error('Error reading environment features'), {
    name: 'FrodoError',
    originalErrors: [
      Object.assign(
        new Error(
          'This operation requires scope(s) [fr:idc:feature:read], which the current session token does not carry'
        ),
        { name: 'InsufficientScopeError', code: 'INSUFFICIENT_SCOPE' }
      ),
    ],
  });

const CLOUD_NOTE =
  'Cloud features are not listed: this login does not carry the scope fr:idc:feature:read. A service account can carry it (fr:idc:feature:* also installs and uninstalls).';

beforeEach(() => {
  jest.resetAllMocks();
  rows = [];
  createTable.mockImplementation(() => ({
    push: (row) => rows.push(row),
    toString: () => 'TABLE',
  }));
  canPrompt.mockReturnValue(false);
  feature.readFeatures.mockResolvedValue(BOTH);
});

describe('listFeatures', () => {
  test('the plain form: the ids alone, one per line, sorted over both sources', async () => {
    await expect(listFeatures()).resolves.toBe(true);

    expect(dataLines()).toEqual([
      'am/2fa/profiles',
      'groups',
      'remote-mcp',
      'service-accounts',
      'zion',
    ]);
    expect(feature.readFeatures).toHaveBeenCalledTimes(1);
    expect(idmFeature.readIdmFeatures).not.toHaveBeenCalled();
    expect(env.readEnvFeatures).not.toHaveBeenCalled();
  });

  test('an id that both sources hold is printed once, and has a row for each source with -l, IDM first', async () => {
    feature.readFeatures.mockResolvedValue({
      rows: [
        idmRow('zion', '1'),
        cloudRow('zion', 'uninstalled'),
        cloudRow('matrix', 'installed', '2.0'),
      ],
      outcomes: [ok('idm'), ok('cloud')],
    });

    await listFeatures();
    expect(dataLines()).toEqual(['matrix', 'zion']);

    await listFeatures({ long: true });
    expect(rows.map(([id, source, status]) => [id, source, status])).toEqual([
      ['matrix', 'cloud', 'installed'],
      ['zion', 'idm', 'installed'],
      ['zion', 'cloud', 'uninstalled'],
    ]);
  });

  test('--source idm reads the IDM list only and prints its ids, sorted', async () => {
    idmFeature.readIdmFeatures.mockResolvedValue([
      { _id: 'groups', installedVersion: '1', availableVersions: ['1'] },
      {
        _id: 'am/2fa/profiles',
        installedVersion: null,
        availableVersions: ['1'],
      },
    ]);

    await expect(listFeatures({ source: 'idm' })).resolves.toBe(true);

    expect(dataLines()).toEqual(['am/2fa/profiles', 'groups']);
    expect(feature.readFeatures).not.toHaveBeenCalled();
    expect(env.readEnvFeatures).not.toHaveBeenCalled();
  });

  test('--source idm -l derives the status of each feature from its installed version', async () => {
    idmFeature.readIdmFeatures.mockResolvedValue([
      { _id: 'groups', installedVersion: '1', availableVersions: ['1'] },
      {
        _id: 'am/2fa/profiles',
        installedVersion: null,
        availableVersions: ['1'],
      },
    ]);

    await expect(listFeatures({ source: 'idm', long: true })).resolves.toBe(
      true
    );

    expect(rows).toEqual([
      ['am/2fa/profiles', 'idm', 'uninstalled', '~-~', '1'],
      ['groups', 'idm', 'installed', '+1+', '1'],
    ]);
  });

  test('--source cloud reads the environment list only', async () => {
    env.readEnvFeatures.mockResolvedValue([
      { _id: 'remote-mcp', status: 'uninstalled', availableVersions: ['1'] },
    ]);

    await expect(listFeatures({ source: 'cloud' })).resolves.toBe(true);

    expect(dataLines()).toEqual(['remote-mcp']);
    expect(feature.readFeatures).not.toHaveBeenCalled();
    expect(idmFeature.readIdmFeatures).not.toHaveBeenCalled();
  });

  test('-l: a table sorted by id with two-line version headings, a status for every feature and a dash where no version is installed', async () => {
    await expect(listFeatures({ long: true })).resolves.toBe(true);

    expect(createTable).toHaveBeenCalledWith([
      'Id',
      'Source',
      'Status',
      'Installed\nVersion',
      'Available\nVersion',
    ]);
    expect(rows).toEqual([
      ['am/2fa/profiles', 'idm', 'uninstalled', '~-~', '1'],
      ['groups', 'idm', 'installed', '+1+', '1'],
      ['remote-mcp', 'cloud', 'uninstalled', '~-~', '1.0, 2.0'],
      ['service-accounts', 'cloud', 'installed', '+2.0+', '1.0, 2.0'],
      ['zion', 'cloud', 'installing', '~-~', '1.0, 2.0'],
    ]);
    expect(dataLines()).toEqual(['TABLE']);
  });

  test('a login without the feature scope: the IDM rows, one note line, success', async () => {
    feature.readFeatures.mockResolvedValue({
      rows: [idmRow('groups', '1')],
      outcomes: [
        ok('idm'),
        { source: 'cloud', outcome: 'not-applicable', reason: 'no scope' },
      ],
    });

    await expect(listFeatures()).resolves.toBe(true);

    expect(printed()).toEqual([
      ['data', 'groups'],
      ['warn', CLOUD_NOTE],
    ]);
    expect(printError).not.toHaveBeenCalled();
  });

  test('a login without the IDM scope: the cloud rows and the note of IDM', async () => {
    feature.readFeatures.mockResolvedValue({
      rows: [cloudRow('remote-mcp', 'uninstalled')],
      outcomes: [
        { source: 'idm', outcome: 'not-applicable', reason: 'no scope' },
        ok('cloud'),
      ],
    });

    await expect(listFeatures()).resolves.toBe(true);

    expect(printed()).toEqual([
      ['data', 'remote-mcp'],
      [
        'warn',
        'IDM features are not listed: this login does not carry the scope fr:idm:*.',
      ],
    ]);
  });

  test('a source that failed: the rows of the other, its error, and the command fails', async () => {
    const error = new Error('HTTP 500');
    feature.readFeatures.mockResolvedValue({
      rows: [idmRow('groups', '1')],
      outcomes: [ok('idm'), { source: 'cloud', outcome: 'failed', error }],
    });

    await expect(listFeatures()).resolves.toBe(false);

    expect(dataLines()).toEqual(['groups']);
    expect(printError).toHaveBeenCalledWith(
      error,
      'Error listing cloud features'
    );
  });

  test('--source cloud with a login that cannot read it: says so and fails, the one list that was asked for', async () => {
    env.readEnvFeatures.mockRejectedValue(scopeError());

    await expect(listFeatures({ source: 'cloud' })).resolves.toBe(false);

    expect(printed()).toEqual([['error', CLOUD_NOTE]]);
    expect(printError).not.toHaveBeenCalled();
  });

  test('--source with a failure that is not about the scope is an error of the list', async () => {
    const error = new Error('HTTP 500');
    env.readEnvFeatures.mockRejectedValue(error);

    await expect(listFeatures({ source: 'cloud' })).resolves.toBe(false);

    expect(printError).toHaveBeenCalledWith(error, 'Error listing features');
  });

  test('--json keeps the order and the words of the library: an IDM row has no status', async () => {
    await expect(listFeatures({ json: true })).resolves.toBe(true);

    const listed = JSON.parse(dataLines()[0]);
    expect(listed.rows.map(({ id, status }) => [id, status])).toEqual([
      ['groups', undefined],
      ['am/2fa/profiles', undefined],
      ['remote-mcp', 'uninstalled'],
      ['service-accounts', 'installed'],
      ['zion', 'installing'],
    ]);
    expect(listed.rows.filter((row) => 'status' in row)).toHaveLength(3);
  });

  test('--json: the rows and the outcome of each source, without the error object, and no note', async () => {
    feature.readFeatures.mockResolvedValue({
      rows: [idmRow('groups', '1')],
      outcomes: [
        ok('idm'),
        {
          source: 'cloud',
          outcome: 'not-applicable',
          reason: 'no scope',
          error: new Error('not to be printed'),
        },
      ],
    });

    await expect(listFeatures({ json: true })).resolves.toBe(true);

    expect(printMessage).toHaveBeenCalledTimes(1);
    const [text, type] = printMessage.mock.calls[0];
    expect(type).toBe('data');
    expect(JSON.parse(text)).toEqual({
      rows: [
        {
          id: 'groups',
          source: 'idm',
          installedVersion: '1',
          availableVersions: ['1'],
        },
      ],
      outcomes: [
        { source: 'idm', outcome: 'ok' },
        { source: 'cloud', outcome: 'not-applicable', reason: 'no scope' },
      ],
    });
    expect(text).not.toContain('not to be printed');
  });

  test('no source could be read at all: the error of the library, and failure', async () => {
    const error = new Error('Error reading the features');
    feature.readFeatures.mockRejectedValue(error);

    await expect(listFeatures()).resolves.toBe(false);

    expect(printError).toHaveBeenCalledWith(error, 'Error listing features');
  });
});

describe('describeFeature', () => {
  test('prints the feature as a heading and label rows, an IDM feature with the status of its installed version', async () => {
    feature.readFeature.mockResolvedValue(idmRow('groups', '1'));

    await expect(describeFeature('groups')).resolves.toBe(true);

    expect(feature.readFeature).toHaveBeenCalledWith('groups', undefined);
    expect(printDocument).toHaveBeenCalledWith([
      { heading: 'groups' },
      {
        block: [
          ['Source', 'idm'],
          ['Status', 'installed'],
          ['Installed version', '1'],
          ['Available versions', '1'],
        ],
      },
    ]);
  });

  test('an IDM feature without an installed version is uninstalled, in the status and in the installed version', async () => {
    feature.readFeature.mockResolvedValue(idmRow('am/2fa/profiles'));

    await describeFeature('am/2fa/profiles');

    expect(printDocument.mock.calls[0][0][1].block).toEqual([
      ['Source', 'idm'],
      ['Status', 'uninstalled'],
      ['Installed version', 'uninstalled'],
      ['Available versions', '1'],
    ]);
  });

  test('a cloud feature has the status that the platform gave', async () => {
    feature.readFeature.mockResolvedValue(cloudRow('zion', 'failed'));

    await describeFeature('zion');

    expect(printDocument.mock.calls[0][0][1].block[1]).toEqual([
      'Status',
      'failed',
    ]);
  });

  test('--json of an IDM feature holds no status', async () => {
    feature.readFeature.mockResolvedValue(idmRow('groups', '1'));

    await describeFeature('groups', { json: true });

    expect(JSON.parse(dataLines()[0])).not.toHaveProperty('status');
  });

  test('--source goes to the library, --json prints its row', async () => {
    feature.readFeature.mockResolvedValue(
      cloudRow('remote-mcp', 'uninstalled')
    );

    await expect(
      describeFeature('remote-mcp', { source: 'cloud', json: true })
    ).resolves.toBe(true);

    expect(feature.readFeature).toHaveBeenCalledWith('remote-mcp', 'cloud');
    expect(printDocument).not.toHaveBeenCalled();
    expect(JSON.parse(dataLines()[0])).toEqual({
      id: 'remote-mcp',
      source: 'cloud',
      status: 'uninstalled',
      availableVersions: ['1.0', '2.0'],
    });
  });

  test('a lookup that fails is reported, with where to look', async () => {
    const error = new Error('no source lists it');
    feature.readFeature.mockRejectedValue(error);

    await expect(describeFeature('nosuch')).resolves.toBe(false);

    expect(printError).toHaveBeenCalledWith(
      error,
      'Error describing feature "nosuch"'
    );
    expect(printed()).toEqual([
      [
        'info',
        'Run "frodo feature list" to see the features of this tenant, and which of them this login can read.',
      ],
    ]);
  });
});

/** What `installFeature` / `uninstallFeature` of the library answer for a cloud feature. */
const answer = (action, outcome, more = {}) => ({
  id: 'remote-mcp',
  source: 'cloud',
  result: {
    featureId: 'remote-mcp',
    action,
    outcome,
    message: '',
    ...more,
  },
});

describe('installFeatureCli, a cloud feature', () => {
  beforeEach(() => {
    feature.readFeature.mockResolvedValue(
      cloudRow('remote-mcp', 'uninstalled')
    );
    feature.installFeature.mockResolvedValue(answer('install', 'accepted'));
  });

  test('routes by the id and installs it in the cloud source, and says that it runs on', async () => {
    await expect(installFeatureCli('remote-mcp', true)).resolves.toBe(true);

    expect(feature.readFeature).toHaveBeenCalledWith('remote-mcp', undefined);
    expect(feature.installFeature).toHaveBeenCalledWith(
      'remote-mcp',
      'cloud',
      undefined
    );
    expect(idmFeature.installIdmFeature).not.toHaveBeenCalled();
    expect(idmFeature.hasIdmFeature).not.toHaveBeenCalled();
    expect(printed()).toEqual([
      [
        'success',
        'The install of feature "remote-mcp" was accepted and runs on. Check with "frodo feature describe -i remote-mcp", or use --wait.',
      ],
    ]);
  });

  test('a feature that is installed already is not sent again: success', async () => {
    feature.readFeature.mockResolvedValue(
      cloudRow('remote-mcp', 'installed', '1.0')
    );

    await expect(installFeatureCli('remote-mcp', true)).resolves.toBe(true);

    expect(printed()).toEqual([
      ['info', 'Feature "remote-mcp" is already installed.'],
    ]);
    expect(feature.installFeature).not.toHaveBeenCalled();
  });

  test('the platform answer 409 "already installed" is success', async () => {
    feature.installFeature.mockResolvedValue(
      answer('install', 'already-installed')
    );

    await expect(installFeatureCli('remote-mcp', true)).resolves.toBe(true);

    expect(printed()).toEqual([
      ['info', 'Feature "remote-mcp" is already installed.'],
    ]);
  });

  test('an install that runs already fails without --wait', async () => {
    feature.installFeature.mockResolvedValue(
      answer('install', 'in-progress')
    );

    await expect(installFeatureCli('remote-mcp', true)).resolves.toBe(false);

    expect(printed()).toEqual([
      [
        'error',
        'An install or uninstall of feature "remote-mcp" is running already, so this command changed nothing. Run it again later, or check with "frodo feature describe -i remote-mcp".',
      ],
    ]);
  });

  test('--wait and --timeout go to the library in milliseconds, and the status that was reached is a success', async () => {
    feature.installFeature.mockResolvedValue(
      answer('install', 'in-progress', {
        status: 'installed',
        timedOut: false,
      })
    );

    await expect(
      installFeatureCli('remote-mcp', true, {
        wait: true,
        timeoutSeconds: 90,
      })
    ).resolves.toBe(true);

    expect(feature.installFeature).toHaveBeenCalledWith(
      'remote-mcp',
      'cloud',
      { wait: true, timeout: 90000 }
    );
    expect(printed()).toEqual([
      [
        'info',
        'Waiting up to 90 seconds for the install of feature "remote-mcp". Interrupting stops the wait, not the install.',
      ],
      ['success', 'Installed feature "remote-mcp".'],
    ]);
  });

  test('--wait without --timeout leaves the time to the library', async () => {
    feature.installFeature.mockResolvedValue(
      answer('install', 'accepted', { status: 'installed', timedOut: false })
    );

    await installFeatureCli('remote-mcp', true, { wait: true });

    expect(feature.installFeature).toHaveBeenCalledWith(
      'remote-mcp',
      'cloud',
      { wait: true }
    );
    expect(printed()[0][1]).toContain('Waiting up to 1200 seconds');
  });

  test('a wait that timed out fails and says the status', async () => {
    feature.installFeature.mockResolvedValue(
      answer('install', 'accepted', { status: 'installing', timedOut: true })
    );

    await expect(
      installFeatureCli('remote-mcp', true, { wait: true, timeoutSeconds: 1 })
    ).resolves.toBe(false);

    expect(printed()[1]).toEqual([
      'error',
      'Feature "remote-mcp" did not reach the status installed within 1 seconds (status: installing). The install may still be running: check with "frodo feature describe -i remote-mcp".',
    ]);
  });

  test('without -y and without a terminal it is refused and nothing is sent', async () => {
    await expect(installFeatureCli('remote-mcp', false)).resolves.toBe(false);

    expect(feature.installFeature).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(printed()[0][0]).toBe('error');
    expect(printed()[0][1]).toContain(
      'Refusing to install the feature "remote-mcp" without confirmation'
    );
  });

  test('on a terminal it asks with the default no, and a no installs nothing', async () => {
    canPrompt.mockReturnValue(true);
    confirm.mockResolvedValue(false);

    await expect(installFeatureCli('remote-mcp', false)).resolves.toBe(false);

    expect(confirm).toHaveBeenCalledWith({
      message: 'Install the feature "remote-mcp"? Continue?',
      default: false,
    });
    expect(printed()).toEqual([
      [
        'warn',
        'This installs the "remote-mcp" feature of the environment, which can start workloads in the tenant. "frodo feature uninstall -i remote-mcp" removes it again.',
      ],
      ['warn', 'Install aborted.'],
    ]);
    expect(feature.installFeature).not.toHaveBeenCalled();
  });

  test('a request that fails is reported and fails', async () => {
    const error = new Error('HTTP 403');
    feature.installFeature.mockRejectedValue(error);

    await expect(installFeatureCli('remote-mcp', true)).resolves.toBe(false);

    expect(printError).toHaveBeenCalledWith(
      error,
      'Error installing feature "remote-mcp"'
    );
  });
});

describe('uninstallFeatureCli', () => {
  beforeEach(() => {
    feature.readFeature.mockResolvedValue(
      cloudRow('remote-mcp', 'installed', '1.0')
    );
    feature.uninstallFeature.mockResolvedValue(
      answer('uninstall', 'accepted')
    );
  });

  test('uninstalls a cloud feature and says that it runs on', async () => {
    await expect(uninstallFeatureCli('remote-mcp', true)).resolves.toBe(true);

    expect(feature.uninstallFeature).toHaveBeenCalledWith(
      'remote-mcp',
      'cloud',
      undefined
    );
    expect(printed()).toEqual([
      [
        'success',
        'The uninstall of feature "remote-mcp" was accepted and runs on. Check with "frodo feature describe -i remote-mcp", or use --wait.',
      ],
    ]);
  });

  test('on a terminal it asks, says where, and a no sends nothing', async () => {
    canPrompt.mockReturnValue(true);
    confirm.mockResolvedValue(false);

    await expect(uninstallFeatureCli('remote-mcp', false)).resolves.toBe(
      false
    );

    expect(printed()).toEqual([
      [
        'warn',
        'This uninstalls the "remote-mcp" feature of the environment from https://openam-matrix.id.forgerock.io/am: what it provides stops working until it is installed again.',
      ],
      ['warn', 'Uninstall aborted.'],
    ]);
    expect(feature.uninstallFeature).not.toHaveBeenCalled();
  });

  test('a feature that is uninstalled already is not sent: success', async () => {
    feature.readFeature.mockResolvedValue(
      cloudRow('remote-mcp', 'uninstalled')
    );

    await expect(uninstallFeatureCli('remote-mcp', true)).resolves.toBe(true);

    expect(printed()).toEqual([
      ['info', 'Feature "remote-mcp" is already uninstalled.'],
    ]);
    expect(feature.uninstallFeature).not.toHaveBeenCalled();
  });

  test('the platform answer 409 "already uninstalled" is success', async () => {
    feature.uninstallFeature.mockResolvedValue(
      answer('uninstall', 'already-uninstalled')
    );

    await expect(uninstallFeatureCli('remote-mcp', true)).resolves.toBe(true);

    expect(printed()).toEqual([
      ['info', 'Feature "remote-mcp" is already uninstalled.'],
    ]);
  });

  test('--wait: the status that was reached is told as uninstalled', async () => {
    feature.uninstallFeature.mockResolvedValue(
      answer('uninstall', 'accepted', {
        status: 'uninstalled',
        timedOut: false,
      })
    );

    await expect(
      uninstallFeatureCli('remote-mcp', true, { wait: true })
    ).resolves.toBe(true);

    expect(feature.uninstallFeature).toHaveBeenCalledWith(
      'remote-mcp',
      'cloud',
      { wait: true }
    );
    expect(printed()[1]).toEqual([
      'success',
      'Uninstalled feature "remote-mcp".',
    ]);
  });

  test.each([
    ['the id is an IDM feature', () => idmRow('groups', '1'), undefined],
    ['--source idm names it', undefined, 'idm'],
  ])(
    'an IDM feature (%s) is refused by the library with its reason; nothing else is sent',
    async (_name, row, source) => {
      const refusal = new Error('the install of an IDM feature cannot be undone');
      if (row) feature.readFeature.mockResolvedValue(row());
      feature.uninstallFeature.mockRejectedValue(refusal);

      await expect(
        uninstallFeatureCli('groups', true, { source })
      ).resolves.toBe(false);

      expect(feature.uninstallFeature).toHaveBeenCalledTimes(1);
      expect(feature.uninstallFeature).toHaveBeenCalledWith('groups', 'idm');
      expect(feature.readFeature).toHaveBeenCalledTimes(source ? 0 : 1);
      expect(printError).toHaveBeenCalledWith(
        refusal,
        'Error uninstalling feature "groups"'
      );
      expect(confirm).not.toHaveBeenCalled();
    }
  );
});

describe('validateFeature, a feature of the environment', () => {
  const notFound = () =>
    Object.assign(new Error('Error validating IDM feature remote-mcp'), {
      originalErrors: [
        Object.assign(new Error('404'), { httpStatus: 404 }),
      ],
    });

  beforeEach(() => {
    idmFeature.canDiagnoseIdmFeature.mockReturnValue(false);
    idmFeature.validateIdmFeature.mockRejectedValue(notFound());
    idmFeature.readIdmFeatures.mockResolvedValue([{ _id: 'groups' }]);
  });

  test('says that validate is for IDM features, and succeeds', async () => {
    feature.readFeature.mockResolvedValue(
      cloudRow('remote-mcp', 'uninstalled')
    );

    await expect(validateFeature('remote-mcp')).resolves.toBe(true);

    expect(feature.readFeature).toHaveBeenCalledWith('remote-mcp', 'cloud');
    expect(printed()).toEqual([
      [
        'info',
        'Feature "remote-mcp" is a cloud feature: "frodo feature validate" checks IDM features only. Run "frodo feature describe -i remote-mcp" to see its status.',
      ],
    ]);
  });

  test('a login that cannot read the cloud features: the unknown message says so', async () => {
    feature.readFeature.mockRejectedValue(scopeError());

    await expect(validateFeature('remote-mcp')).resolves.toBe(false);

    expect(printed()).toEqual([
      [
        'error',
        'Feature "remote-mcp" does not exist on this tenant. Features of this tenant: groups. This login cannot read the cloud features, so the id of one is not recognised here. Run "frodo feature list --long" to see which are installed.',
      ],
    ]);
  });

  test('--json: an id that IDM does not know and the environment lists is marked as a cloud feature', async () => {
    const unknown = {
      featureId: 'remote-mcp',
      supported: false,
      installedVersion: null,
      availableVersions: [],
      findings: [],
    };
    idmFeature.diagnoseIdmFeature.mockResolvedValue(unknown);
    feature.readFeature.mockResolvedValue(
      cloudRow('remote-mcp', 'uninstalled')
    );

    await expect(
      validateFeature('remote-mcp', { json: true })
    ).resolves.toBe(true);

    expect(JSON.parse(dataLines()[0])).toEqual({
      ...unknown,
      source: 'cloud',
    });
  });

  test('--json: an IDM feature that cannot be diagnosed asks nothing of the environment', async () => {
    idmFeature.diagnoseIdmFeature.mockResolvedValue({
      featureId: 'groups',
      supported: false,
      installedVersion: null,
      availableVersions: ['1'],
      findings: [],
    });

    await validateFeature('groups', { json: true });

    expect(feature.readFeature).not.toHaveBeenCalled();
  });
});

describe('repairFeature (validate --repair), a feature of the environment', () => {
  const unknown = (featureId) => ({
    featureId,
    supported: false,
    installedVersion: null,
    availableVersions: [],
    findings: [],
  });

  test('says that validate is for IDM features, succeeds and repairs nothing', async () => {
    idmFeature.diagnoseIdmFeature.mockResolvedValue(unknown('remote-mcp'));
    feature.readFeature.mockResolvedValue(
      cloudRow('remote-mcp', 'installed', '1.0')
    );

    await expect(repairFeature('remote-mcp', { yes: true })).resolves.toBe(
      true
    );

    expect(printed()).toEqual([
      [
        'info',
        'Feature "remote-mcp" is a cloud feature: "frodo feature validate" checks IDM features only. Run "frodo feature describe -i remote-mcp" to see its status.',
      ],
    ]);
  });

  test('an id that neither source knows has no repair, as before', async () => {
    idmFeature.diagnoseIdmFeature.mockResolvedValue(unknown('nosuch'));
    feature.readFeature.mockRejectedValue(new Error('no source lists it'));

    await expect(repairFeature('nosuch', { yes: true })).resolves.toBe(false);

    expect(printed()).toEqual([
      ['error', 'No repair is known for feature "nosuch".'],
    ]);
  });
});
