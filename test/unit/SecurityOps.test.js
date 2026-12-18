import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import { frodo, FrodoError, state } from '@rockcarver/frodo-lib';
import {
  acceptSecurityBaseline,
  createSecurityBaseline,
  describeSecurityCheck,
  describeSecurityFinding,
  diffSecurityBaseline,
  listSecurityChecks,
  scanSecurity,
  statusSecurityChecks,
  updateSecurityBaseline,
  validateSecurityChecks,
} from '../../src/ops/SecurityOps.ts';

const packageJson = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
);

/**
 * The runtime version a test gives the library when the whole catalogue must load. The nine journey checks of
 * https://github.com/rockcarver/frodo-lib/pull/1298 need frodo-lib 5.0.0-72, so a runtime of 5.0.0-71 loads only
 * the older thirteen and leaves the others as not loaded.
 */
const RUNTIME_LIB = '5.0.0-72';

let work;
let logSpy;
let errorSpy;
let previousVersion;
let missingConfig;
let previousDirectory;
let previousAlias;
let previousHost;
let previousDeployment;

const source = (name) => {
  if (name === 'session-service') return {};
  if (name === 'oauth2-provider') return {};
  if (name === 'oauth2-clients') return [];
  if (name === 'password-policy') return { validator: [] };
  return {
    accountlockout: {
      loginFailureLockoutMode: false,
      loginFailureCount: 5,
    },
    security: { sharedSecret: 'fake-secret-must-not-leak' },
  };
};

const options = () => ({
  realm: 'alpha',
  versions: { lib: RUNTIME_LIB },
  baseline: join(work, 'baseline.json'),
  config: missingConfig,
  checks: ['authn.lockout-disabled'],
  readSource: source,
});

const stdout = () => logSpy.mock.calls.map((call) => call[0]).join('\n');
const stderr = () => errorSpy.mock.calls.map((call) => call[0]).join('\n');

const realmList = [
  { name: 'alpha', parentPath: '/' },
  { name: 'bravo', parentPath: '/' },
];

const realScan = frodo.security.scan;
let scanSpy;

/** Makes the library answer like the library of the pull request that adds the fields these tests show. */
const libraryReports = (change) => {
  scanSpy?.mockRestore();
  scanSpy = jest
    .spyOn(frodo.security, 'scan')
    .mockImplementation(async (scanOptions) =>
      change(await realScan(scanOptions))
    );
};

/**
 * Makes the scan of the library throw on the turns that are listed (1 is the first realm that is scanned) and
 * answer as it does on the others. A library may or may not throw for a source that cannot be read, so the
 * tests that need a realm that failed do not depend on which.
 */
const scanThrowsOn = (turns, message = 'synthetic realm failure') => {
  let turn = 0;
  scanSpy?.mockRestore();
  scanSpy = jest
    .spyOn(frodo.security, 'scan')
    .mockImplementation(async (scanOptions) => {
      if (turns.includes(++turn)) throw new FrodoError(message);
      return realScan(scanOptions);
    });
};

/** A report in which a source could not be read: exit code 2, as the library reports it. */
const withUnreadableSource = (report) => ({
  ...report,
  coverage: {
    ...report.coverage,
    sourcesUnreadable: [{ source: 'session-service', error: 'synthetic' }],
  },
  exitCode: 2,
});

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'frodo-security-cli-'));
  missingConfig = join(work, 'missing-config.json');
  previousVersion = state.getFrodoVersion();
  previousDirectory = state.getDirectory();
  previousAlias = state.getAlias();
  previousHost = state.getHost();
  previousDeployment = state.getDeploymentType();
  state.setDirectory('');
  // the connection profiles of the tests are the ones a test writes, never those of the machine
  state.setConnectionProfilesPath(join(work, 'Connections.json'));
  state.setFrodoVersion('v5.0.0-70 [test-node]');
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  state.setHost('https://example.invalid/am');
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  scanSpy?.mockRestore();
  scanSpy = undefined;
  state.setFrodoVersion(previousVersion);
  state.setDirectory(previousDirectory);
  state.setConnectionProfilesPath(undefined);
  state.setAlias(previousAlias);
  state.setHost(previousHost);
  state.setDeploymentType(previousDeployment);
  logSpy.mockRestore();
  errorSpy.mockRestore();
  rmSync(work, { recursive: true, force: true });
});

test('scan emits one parseable JSON document and no raw secrets', async () => {
  await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(1);
  const report = JSON.parse(stdout());
  expect(report.schema).toBe(1);
  expect(report.summary.byRisk.high).toBe(1);
  expect(report.findings[0].status).toBe('new');
  expect(report.nextBaseline).toBeUndefined();
  expect(stdout()).not.toContain('fake-secret-must-not-leak');
});

test('default gating ignores the decorated native display version', async () => {
  await expect(
    scanSecurity({
      ...options(),
      versions: undefined,
      checks: ['authn.demo-key-alias'],
      json: true,
      readSource: () => ({ security: { keyAlias: 'production' } }),
    })
  ).resolves.toBe(0);
  const report = JSON.parse(stdout());
  const library = frodo.security.checks.status().versions.lib;
  // the version of the library package gates the catalogue, never the decorated display text of the state
  expect(report.tool.lib).toBe(library);
  expect(report.tool.lib).not.toContain('test-node');
  expect(report.tool.cli).toBe(packageJson.version);
  const prerelease = Number(library.split('-')[1]);
  expect(report.catalogue.notLoaded).toHaveLength(prerelease < 71 ? 13 : 0);
  if (prerelease < 71)
    expect(report.catalogue.notLoaded[0].reason).toBe(
      'needs frodo-lib >= 5.0.0-71'
    );
});

test('text reports lead with realm, outcome, coverage, severity, and one describe hint', async () => {
  await expect(scanSecurity(options())).resolves.toBe(1);
  const output = stdout();
  expect(output.indexOf('Security scan: /alpha')).toBeLessThan(
    output.indexOf(
      'Account lockout disabled (authn.lockout-disabled) — 1 finding'
    )
  );
  expect(output).not.toContain('Check: authn.lockout-disabled');
  expect(output).not.toContain('Impact:');
  expect(output).not.toContain('Severity:');
  expect(output).not.toContain(
    'Learn: frodo security check describe authn.lockout-disabled'
  );
  expect(output).toContain('Outcome: 1 finding(s), 1 new');
  expect(output).toContain('Coverage: 1 checks run');
  expect(output).toContain('[HIGH/new]');
  expect(output.match(/Describe: frodo security describe/g)).toHaveLength(1);
  expect(output).not.toContain('Next:');
  expect(output).not.toContain('Overall scan result');
});

test('tenant-wide text reports separate realm sections and name unreadable sources', async () => {
  await expect(
    scanSecurity({
      ...options(),
      realm: undefined,
      readSource: () => {
        throw new Error('synthetic source outage');
      },
      readRealms: async () => [
        { name: 'alpha', parentPath: '/' },
        { name: 'bravo', parentPath: '/' },
      ],
    })
  ).resolves.toBe(2);
  const output = stdout();
  expect(output).toContain('Security scan: /alpha');
  expect(output).toContain('Security scan: /bravo');
  expect(output).toContain('Overall scan result');
  expect(output.match(/Outcome: 0 finding\(s\)/g)).toHaveLength(2);
  expect(output).toContain('Unreadable sources: authn-settings');
  expect(stderr()).not.toContain('Next:');
});

test('baseline create, known scan, update, and accept persist pure data', async () => {
  await expect(createSecurityBaseline(options())).resolves.toBe(true);
  const created = JSON.parse(readFileSync(options().baseline, 'utf8'));
  expect(created.findings[Object.keys(created.findings)[0]].status).toBe(
    'open'
  );
  expect(readFileSync(options().baseline, 'utf8')).not.toContain(
    'fake-secret-must-not-leak'
  );

  logSpy.mockClear();
  await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(0);
  expect(JSON.parse(stdout()).findings[0].status).toBe('known');
  await expect(
    updateSecurityBaseline({ ...options(), prune: true })
  ).resolves.toBe(true);

  const id = Object.keys(created.findings)[0];
  await expect(
    acceptSecurityBaseline({
      ...options(),
      findingId: id,
      reason: 'Reviewed test exception',
      owner: 'security-owner',
      expires: '2027-03-31',
    })
  ).resolves.toBe(true);
  const accepted = JSON.parse(readFileSync(options().baseline, 'utf8'));
  expect(accepted.findings[id].acknowledgement).toMatchObject({
    owner: 'security-owner',
    expires: '2027-03-31',
  });
});

test('describe obtains the current stable finding id', async () => {
  await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(1);
  const id = JSON.parse(stdout()).findings[0].id;
  logSpy.mockClear();
  await expect(
    describeSecurityFinding({ ...options(), findingId: id, json: true })
  ).resolves.toBe(true);
  expect(JSON.parse(stdout()).id).toBe(id);
  logSpy.mockClear();
  await expect(
    describeSecurityFinding({ ...options(), findingId: id })
  ).resolves.toBe(true);
  expect(stdout()).toContain('Impact: This realm does not lock accounts');
  expect(stdout()).toContain('Severity:');
  expect(stdout()).toContain('Evidence:');
  expect(stdout()).toContain('Mitigation:');
});

describe('describe prints the plan of every level of a finding', () => {
  /** The scan answers with plans that the test makes from the plan the library gives (a finding lists one plan for each level). */
  const withPlans = (plansOf) =>
    libraryReports((report) => ({
      ...report,
      findings: report.findings.map((finding) => ({
        ...finding,
        mitigation: plansOf(finding.mitigation[0]),
      })),
    }));

  const describeFirstFinding = async () => {
    await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(1);
    const id = JSON.parse(stdout()).findings[0].id;
    logSpy.mockClear();
    await expect(
      describeSecurityFinding({ ...options(), findingId: id })
    ).resolves.toBe(true);
    return stdout();
  };

  test('a single plan of level 1 is printed without a level, as it was before levels', async () => {
    withPlans((plan) => [
      { ...plan, level: 1, summary: 'Summary of level one.' },
    ]);
    const output = await describeFirstFinding();
    expect(output).toContain('Mitigation: Summary of level one.');
    expect(output).not.toContain('Mitigation (');
    expect(output).not.toContain('Strategy:');
  });

  test('every plan, one after the other from the lowest level, each under its level', async () => {
    withPlans((plan) => [
      {
        ...plan,
        level: 1,
        summary: 'Summary of level one.',
        strategy: 'manual',
        steps: [],
      },
      {
        ...plan,
        level: 2,
        summary: 'Summary of level two.',
        strategy: 'guarded',
        steps: [],
        preconditions: [
          { kind: 'confirm', message: 'Ask the owner of the realm first.' },
        ],
        warning: 'Warning of level two.',
        manual: { console: 'Realm > Authentication > Settings' },
      },
    ]);
    const output = await describeFirstFinding();
    expect(output).toContain(
      [
        'Mitigation (level 1): Summary of level one.',
        '  Strategy: manual',
      ].join('\n')
    );
    expect(output).toContain(
      [
        'Mitigation (level 2): Summary of level two.',
        '  Strategy: guarded',
        '  confirm: Ask the owner of the realm first.',
        '  Console route: Realm > Authentication > Settings',
      ].join('\n')
    );
    expect(output.indexOf('Mitigation (level 1)')).toBeLessThan(
      output.indexOf('Mitigation (level 2)')
    );
    // the warning is a warning: it goes to the error stream
    expect(stderr()).toContain('Warning: Warning of level two.');
  });

  test('the hard stop is named by its word and has no number, and the sentence of the library is printed as the library gives it', async () => {
    const sentence = 'Stand-in for the sentence of the library.';
    withPlans((plan) => [
      {
        ...plan,
        level: 1,
        summary: 'Summary of level one.',
        strategy: 'manual',
        steps: [],
      },
      {
        ...plan,
        level: 3,
        hardStop: true,
        summary: 'Summary of the hard stop.',
        strategy: 'manual',
        steps: [],
        preconditions: [{ kind: 'confirm', message: sentence }],
      },
    ]);
    const output = await describeFirstFinding();
    expect(output).toContain(
      [
        'Mitigation (hard stop): Summary of the hard stop.',
        '  Strategy: manual',
        `  confirm: ${sentence}`,
      ].join('\n')
    );
    expect(output).not.toContain('level 3');
    expect(output).not.toContain('Level 3');
  });

  test('a single plan of a level above 1 says its level: it is not the default level', async () => {
    withPlans((plan) => [
      { ...plan, level: 2, summary: 'Summary of level two.', steps: [] },
    ]);
    const output = await describeFirstFinding();
    expect(output).toContain('Impact: This realm does not lock accounts');
    expect(output).toContain('Mitigation (level 2): Summary of level two.');
  });

  test('a single plan that is the hard stop says so, whatever its level is', async () => {
    withPlans((plan) => [
      {
        ...plan,
        level: 1,
        hardStop: true,
        summary: 'Summary of the hard stop.',
        steps: [],
      },
    ]);
    const output = await describeFirstFinding();
    expect(output).toContain(
      'Mitigation (hard stop): Summary of the hard stop.'
    );
    expect(output).not.toContain('Mitigation:');
    expect(output).not.toContain('level 1');
  });

  test('its preconditions, its warning and its manual route, in the lines that describe always printed', async () => {
    withPlans((plan) => [
      {
        ...plan,
        level: 1,
        summary: 'Summary of level one.',
        steps: [],
        preconditions: [
          { kind: 'confirm', message: 'Ask the owner of the realm first.' },
          { kind: 'traffic', message: 'Do it outside office hours.' },
        ],
        warning: 'Sessions of the realm end.',
        manual: {
          console: 'Realm > Authentication > Settings',
          rest: 'PUT /json/realms/root/realms/alpha/realm-config/authentication',
        },
      },
    ]);
    const output = await describeFirstFinding();
    expect(output).toContain(
      [
        'Mitigation: Summary of level one.',
        '  confirm: Ask the owner of the realm first.',
        '  traffic: Do it outside office hours.',
        '  Console route: Realm > Authentication > Settings',
        '  REST route: PUT /json/realms/root/realms/alpha/realm-config/authentication',
      ].join('\n')
    );
    // the warning is a warning: it goes to the error stream
    expect(stderr()).toContain('Warning: Sessions of the realm end.');
  });

  test('no mitigation line, and the rest of the description, when the finding lists no plan', async () => {
    withPlans(() => []);
    const output = await describeFirstFinding();
    expect(output).toContain('Impact: This realm does not lock accounts');
    expect(output).not.toContain('Mitigation');
  });
});

/** A check of a customer layer that lists three levels: a manual one, a guarded one, and a manual hard stop. */
const writeLevelsLayer = () => {
  const layerFile = join(work, 'levels.json');
  writeFileSync(
    layerFile,
    JSON.stringify({
      schema: 1,
      catalogue: 'unit-levels',
      namespace: 'acme',
      checks: [
        {
          id: 'acme.lockout-levels',
          family: 'XAT',
          title: 'Lockout check with levels',
          risk: 'low',
          requires: { lib: '5.0.0-71' },
          applies: { deployments: ['cloud'] },
          read: 'authn-settings',
          evaluate: {
            type: 'property',
            path: 'accountlockout.loginFailureLockoutMode',
            op: 'eq',
            value: false,
          },
          subject: { type: 'authn-settings', id: '{realm}' },
          evidence: ['accountlockout.loginFailureLockoutMode'],
          mitigation: [
            {
              level: 1,
              strategy: 'manual',
              summary: 'Review the lockout setting.',
              script: [],
              reversible: true,
              manual: { console: 'Realm > Authentication > Settings' },
            },
            {
              level: 2,
              strategy: 'guarded',
              summary: 'Turn the lockout on.',
              reversible: true,
              preconditions: [
                { kind: 'confirm', message: 'Ask the owner of the realm.' },
              ],
              script: [
                {
                  op: 'set',
                  path: 'accountlockout.loginFailureLockoutMode',
                  to: true,
                },
              ],
              manual: { rest: 'PUT the realm authentication settings' },
            },
            {
              level: 3,
              hardStop: true,
              strategy: 'manual',
              summary: 'Stop the use of the setting.',
              script: [],
              reversible: false,
              preconditions: [
                { kind: 'traffic', message: 'Do it outside office hours.' },
              ],
              manual: { console: 'Realm > Authentication > Hard stop' },
            },
          ],
          tests: [
            {
              name: 'lockout off is a finding',
              data: { accountlockout: { loginFailureLockoutMode: false } },
              expect: 'finding',
            },
          ],
        },
      ],
    })
  );
  return layerFile;
};

describe('a check that lists levels', () => {
  const levelsOptions = () => ({
    ...options(),
    checks: ['acme.lockout-levels'],
    catalogue: [writeLevelsLayer()],
    customLayerWarning: false,
  });

  test('check list shows the strategy of level 1 in its Strategy column', async () => {
    await expect(listSecurityChecks(levelsOptions())).resolves.toBe(true);
    const row = stdout()
      .split('\n')
      .find((line) => line.includes('acme.lockout-levels'));
    expect(row).toBeDefined();
    // level 1 is manual, level 2 is guarded: the column shows the first, not the last or both
    expect(row).toContain('manual');
    expect(row).not.toContain('guarded');
  });

  test('check list shows a dash for a check that has no mitigation at level 1', async () => {
    const layerFile = writeLevelsLayer();
    const layer = JSON.parse(readFileSync(layerFile, 'utf8'));
    layer.checks[0].mitigation = layer.checks[0].mitigation.slice(1);
    writeFileSync(layerFile, JSON.stringify(layer));
    await expect(
      listSecurityChecks({
        ...options(),
        catalogue: [layerFile],
        customLayerWarning: false,
      })
    ).resolves.toBe(true);
    const row = stdout()
      .split('\n')
      .find((line) => line.includes('acme.lockout-levels'));
    expect(row).toBeDefined();
    expect(row).not.toContain('guarded');
    expect(row).not.toContain('manual');
    expect(row).toMatch(/│-\s+│/);
  });

  test('check describe prints every level, from the lowest, with its strategy and what the check lists for it', async () => {
    await expect(
      describeSecurityCheck('acme.lockout-levels', levelsOptions())
    ).resolves.toBe(true);
    expect(stdout()).toContain(
      [
        'Mitigation (level 1): Review the lockout setting.',
        '  Strategy: manual',
        '  Console route: Realm > Authentication > Settings',
        'Mitigation (level 2): Turn the lockout on.',
        '  Strategy: guarded',
        '  confirm: Ask the owner of the realm.',
        '  REST route: PUT the realm authentication settings',
        'Mitigation (hard stop): Stop the use of the setting.',
        '  Strategy: manual',
        '  traffic: Do it outside office hours.',
        '  Console route: Realm > Authentication > Hard stop',
      ].join('\n')
    );
    expect(stdout()).not.toContain('level 3');
  });

  test('check describe with --json lists the levels as the library gives them', async () => {
    await expect(
      describeSecurityCheck('acme.lockout-levels', {
        ...levelsOptions(),
        json: true,
      })
    ).resolves.toBe(true);
    const check = JSON.parse(stdout());
    expect(check.mitigation.map((entry) => entry.level)).toEqual([1, 2, 3]);
    expect(check.mitigation.map((entry) => entry.hardStop)).toEqual([
      undefined,
      undefined,
      true,
    ]);
  });

  test('check describe prints a check that has one level as it did before levels', async () => {
    await expect(
      describeSecurityCheck('authn.lockout-disabled', options())
    ).resolves.toBe(true);
    const lines = stdout().split('\n');
    const mitigation = lines.findIndex((line) => line.startsWith('Mitigation'));
    expect(lines[mitigation]).toMatch(/^Mitigation: \S/);
    expect(stdout()).not.toContain('Mitigation (');
    expect(stdout()).not.toContain('Strategy:');
  });

  test('a layer that holds the mitigation of a check as one object is refused, once, as the migration guide says', async () => {
    const layerFile = writeLevelsLayer();
    const layer = JSON.parse(readFileSync(layerFile, 'utf8'));
    // the shape that every check had before levels
    const [first] = layer.checks[0].mitigation;
    delete first.level;
    layer.checks[0].mitigation = first;
    writeFileSync(layerFile, JSON.stringify(layer));
    await expect(
      validateSecurityChecks([layerFile], {
        config: missingConfig,
        versions: { lib: RUNTIME_LIB },
      })
    ).resolves.toBe(1);
    const validated = `${stdout()}\n${stderr()}`;
    expect(validated).toContain(
      'unit-levels: acme.lockout-levels: mitigation must be a list'
    );
    // the check is not validated further: no second problem for the same check
    expect(validated.split('acme.lockout-levels').length - 1).toBe(1);

    // a list of checks says why the check is not loaded
    logSpy.mockClear();
    await expect(
      listSecurityChecks({
        ...options(),
        catalogue: [layerFile],
        customLayerWarning: false,
        skipped: true,
      })
    ).resolves.toBe(true);
    const row = stdout()
      .split('\n')
      .find((line) => line.includes('acme.lockout-levels'));
    expect(row).toContain('not loaded (check)');
    expect(row).toContain('mitigation must be a list');
  });

  test('describe prints the plan of every level that applies, and the sentence of the library of the hard stop as it gives it', async () => {
    const withLevels = levelsOptions();
    await expect(scanSecurity({ ...withLevels, json: true })).resolves.toBe(0);
    const finding = JSON.parse(stdout()).findings[0];
    // the library lists a plan for each level that applies: the manual level, the level that writes, the hard stop
    expect(finding.mitigation.map((plan) => plan.level)).toEqual([1, 2, 3]);
    const hardStop = finding.mitigation[2];
    expect(hardStop.hardStop).toBe(true);
    const sentence = hardStop.preconditions[0].message;
    expect(hardStop.preconditions[0].kind).toBe('confirm');

    logSpy.mockClear();
    await expect(
      describeSecurityFinding({ ...withLevels, findingId: finding.id })
    ).resolves.toBe(true);
    const output = stdout();
    expect(output).toContain(
      'Mitigation (level 1): Review the lockout setting.'
    );
    expect(output).toContain('Mitigation (level 2): Turn the lockout on.');
    expect(output).toContain(
      'Mitigation (hard stop): Stop the use of the setting.'
    );
    expect(output).not.toContain('level 3');
    // printed as the library gives it, only wrapped to the width of the terminal
    expect(output.replace(/\s+/g, ' ')).toContain(sentence);
    expect(output.indexOf('Mitigation (level 1)')).toBeLessThan(
      output.indexOf('Mitigation (level 2)')
    );
    expect(output.indexOf('Mitigation (level 2)')).toBeLessThan(
      output.indexOf('Mitigation (hard stop)')
    );
  });
});

test('local check descriptions wrap text and resolve documentation references', async () => {
  const previousColumns = Object.getOwnPropertyDescriptor(
    process.stdout,
    'columns'
  );
  Object.defineProperty(process.stdout, 'columns', {
    value: 60,
    configurable: true,
  });
  try {
    await expect(
      describeSecurityCheck('authn.lockout-disabled', options())
    ).resolves.toBe(true);
  } finally {
    if (previousColumns)
      Object.defineProperty(process.stdout, 'columns', previousColumns);
    else delete process.stdout.columns;
  }
  const output = stdout();
  const lines = output.split('\n');
  const impact = lines.findIndex((line) => line.startsWith('Impact:'));
  expect(impact).toBeGreaterThanOrEqual(0);
  expect(lines[impact].length).toBeLessThanOrEqual(60);
  expect(lines[impact + 1]).toMatch(/^ {8}\S/);
  expect(lines[impact + 1].length).toBeLessThanOrEqual(60);
  expect(lines[impact]).not.toContain('increasing');
  expect(output).toContain('Advanced Identity Cloud — Account lockout');
  expect(output).toContain('PingAM 8 — Account lockout');
  expect(output).toContain(
    'https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#account-lockout'
  );
  expect(output).toContain(
    'https://docs.pingidentity.com/pingam/8/security/account-lockout.html'
  );
  expect(output).not.toContain('Guide: aic:');
  expect(output).not.toContain('Guide: am:');
  expect(
    lines
      .filter((line) => !line.includes('https://'))
      .every((line) => line.length <= 60)
  ).toBe(true);
});

test('local check descriptions explain the issue or expose complete JSON', async () => {
  await expect(
    describeSecurityCheck('authn.lockout-disabled', options())
  ).resolves.toBe(true);
  const text = stdout();
  expect(text).toContain('Account lockout disabled');
  expect(text).toContain('Check: authn.lockout-disabled');
  expect(text).toContain('Impact: This realm does not lock accounts');
  expect(text).toContain('Severity:');
  expect(text).toContain('Configuration source: authn-settings');
  expect(text).not.toContain('Inline tests:');
  expect(text).toContain('Requires: frodo-lib >= 5.0.0-71');
  expect(text.indexOf('Severity:')).toBeLessThan(text.indexOf('Impact:'));
  expect(text.indexOf('Impact:')).toBeLessThan(text.indexOf('Mitigation:'));
  expect(text).toContain('Family: Authentication (ATH)');
  expect(text).toContain('Risk: HIGH');
  expect(text).toContain('Definition: Bundled with Frodo');
  expect(text).not.toContain('origin: frodo');

  logSpy.mockClear();
  await expect(
    describeSecurityCheck('authn.lockout-disabled', {
      ...options(),
      json: true,
    })
  ).resolves.toBe(true);
  const check = JSON.parse(stdout());
  expect(check.name).toBe('Account lockout disabled');
  expect(check.evaluate.type).toBe('property');
  expect(check.tests).toHaveLength(2);
});

test('an unreadable source returns coverage exit 2', async () => {
  await expect(
    scanSecurity({
      ...options(),
      readSource: () => {
        throw new Error('fake source unavailable');
      },
    })
  ).resolves.toBe(2);
});

test('custom origins survive warning suppression and JSON output', async () => {
  const layerFile = join(work, 'custom.json');
  writeFileSync(
    layerFile,
    JSON.stringify({
      schema: 1,
      catalogue: 'unit-custom',
      namespace: 'acme',
      checks: [
        {
          id: 'acme.lockout-disabled',
          family: 'XAT',
          title: 'Custom lockout check',
          guide: ['acme:internal-guide'],
          risk: 'low',
          requires: { lib: '5.0.0-71' },
          applies: { deployments: ['cloud'] },
          read: 'authn-settings',
          evaluate: {
            type: 'property',
            path: 'accountlockout.loginFailureLockoutMode',
            op: 'eq',
            value: false,
          },
          subject: { type: 'authn-settings', id: '{realm}' },
          evidence: ['accountlockout.loginFailureLockoutMode'],
          mitigation: [
            {
              level: 1,
              strategy: 'manual',
              summary: 'Enable lockout manually after review.',
              script: [],
              reversible: true,
              manual: { console: 'Realm > Authentication > Settings' },
            },
          ],
          tests: [],
        },
      ],
    })
  );
  await expect(
    scanSecurity({
      ...options(),
      checks: ['acme.lockout-disabled'],
      catalogue: [layerFile],
      customLayerWarning: false,
      json: true,
    })
  ).resolves.toBe(0);
  const report = JSON.parse(stdout());
  expect(report.findings[0].origin).toBe('custom');
  // the library lists the plans of a finding, one for each level; this check has the one of level 1
  expect(report.findings[0].mitigation).toHaveLength(1);
  expect(report.findings[0].mitigation[0].level).toBe(1);
  expect(report.findings[0].mitigation[0].warning).toContain(
    'Custom mitigation'
  );
  expect(stderr()).not.toContain('custom layer unit-custom is in use');

  logSpy.mockClear();
  await expect(
    describeSecurityCheck('acme.lockout-disabled', {
      ...options(),
      catalogue: [layerFile],
    })
  ).resolves.toBe(true);
  expect(stdout()).toContain(
    'Unresolved documentation reference: acme:internal-guide'
  );
  expect(stdout()).toContain('No URL is registered for this reference.');
  expect(stdout()).toContain('Definition: Custom (customer-provided)');
  expect(stdout()).not.toContain('Inline tests:');
  expect(stdout()).toContain('Family: Custom (XAT)');
  expect(stdout()).not.toContain('https://acme');

  const defaultLayer = join(work, '.frodo', 'security-scan', 'layers');
  mkdirSync(defaultLayer, { recursive: true });
  const standalone = JSON.parse(readFileSync(layerFile, 'utf8')).checks[0];
  writeFileSync(
    join(defaultLayer, 'standalone.json'),
    JSON.stringify(standalone)
  );
  state.setDirectory(work);
  logSpy.mockClear();
  const scanArguments = {
    ...options(),
    checks: ['acme.lockout-disabled'],
  };
  delete scanArguments.catalogue;
  await expect(scanSecurity({ ...scanArguments, json: true })).resolves.toBe(0);
  expect(JSON.parse(stdout()).findings[0]).toMatchObject({
    check: 'acme.lockout-disabled',
    origin: 'custom',
  });
});

test('JSON risk filtering hides findings without changing counts', async () => {
  await expect(
    scanSecurity({ ...options(), json: true, risk: 'critical' })
  ).resolves.toBe(1);
  const report = JSON.parse(stdout());
  expect(report.findings).toEqual([]);
  expect(report.summary.total).toBe(1);
  expect(report.summary.byRisk.high).toBe(1);
  expect(report.tool.cli).toBe(packageJson.version);
});

test('relative reads and writes honor the configured working directory', async () => {
  state.setDirectory(work);
  writeFileSync(join(work, 'policy.json'), JSON.stringify({}));
  await expect(
    createSecurityBaseline({
      ...options(),
      policy: 'policy.json',
      baseline: 'relative.json',
    })
  ).resolves.toBe(true);
  expect(existsSync(join(work, 'relative.json'))).toBe(true);
  logSpy.mockClear();
  await expect(
    scanSecurity({
      ...options(),
      policy: 'policy.json',
      baseline: 'relative.json',
      json: true,
    })
  ).resolves.toBe(0);
  expect(JSON.parse(stdout()).environment.realms).toEqual(['/alpha']);
});

test('the default policy file is loaded from the security directory', async () => {
  state.setDirectory(work);
  // 30 minutes of idle time is over the built-in limit of 15, and within a limit of 60
  const idleScan = {
    ...options(),
    checks: ['session.idle-timeout-long'],
    readSource: () => ({ maxIdleTime: 30 }),
    json: true,
  };
  await expect(scanSecurity(idleScan)).resolves.toBe(0);
  expect(JSON.parse(stdout()).findings).toHaveLength(1);
  clear();
  const directory = join(work, '.frodo', 'security-scan');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'policy.json'),
    JSON.stringify({ session: { maxIdleMinutes: 60 } })
  );
  await expect(scanSecurity(idleScan)).resolves.toBe(0);
  expect(JSON.parse(stdout()).findings).toEqual([]);
});

test('baseline writes refuse incomplete coverage and leave existing data unchanged', async () => {
  await expect(createSecurityBaseline(options())).resolves.toBe(true);
  const before = readFileSync(options().baseline, 'utf8');
  const unreadable = {
    ...options(),
    readSource: () => {
      throw new Error('synthetic read failure');
    },
  };
  await expect(updateSecurityBaseline(unreadable)).resolves.toBe(false);
  expect(readFileSync(options().baseline, 'utf8')).toBe(before);
  rmSync(options().baseline);
  await expect(createSecurityBaseline(unreadable)).resolves.toBe(false);
  expect(existsSync(options().baseline)).toBe(false);
});

test('multi-realm failures keep reasons, continue, and preserve other outcomes', async () => {
  const run = (allowFailures, secondRealmUnreadable) => {
    if (secondRealmUnreadable) {
      // the first realm fails to be scanned, the second reports a source that it could not read
      let turn = 0;
      scanSpy?.mockRestore();
      scanSpy = jest
        .spyOn(frodo.security, 'scan')
        .mockImplementation(async (scanOptions) => {
          if (++turn === 1) throw new FrodoError('synthetic alpha failure');
          return withUnreadableSource(await realScan(scanOptions));
        });
    } else scanThrowsOn([1], 'synthetic alpha failure');
    return scanSecurity({
      ...options(),
      realm: undefined,
      allowFailures,
      readRealms: async () => realmList,
    });
  };

  await expect(run(false, true)).resolves.toBe(1);
  expect(scanSpy).toHaveBeenCalledTimes(2);
  expect(stderr()).toMatch(/- \/alpha: synthetic alpha failure/);

  logSpy.mockClear();
  errorSpy.mockClear();
  await expect(run(true, true)).resolves.toBe(2);
  expect(scanSpy).toHaveBeenCalledTimes(2);
  expect(stderr()).toMatch(/- \/alpha: synthetic alpha failure/);

  // a realm that failed while another one was scanned is forgiven; the other realm has no finding that fails
  scanThrowsOn([1], 'synthetic alpha failure');
  await expect(
    scanSecurity({
      ...options(),
      realm: undefined,
      allowFailures: true,
      readRealms: async () => realmList,
      readSource: () => ({ accountlockout: { loginFailureLockoutMode: true } }),
    })
  ).resolves.toBe(0);
  expect(scanSpy).toHaveBeenCalledTimes(2);
});

test('an omitted realm composes independent JSON reports including root', async () => {
  const result = await scanSecurity({
    ...options(),
    realm: undefined,
    json: true,
    readRealms: async () => [
      { name: 'alpha', parentPath: '/' },
      { name: 'child', parentPath: '/parent' },
      { name: '/', parentPath: null },
    ],
  });
  expect(result).toBe(1);
  const reports = JSON.parse(stdout());
  expect(reports.map((report) => report.environment.realms)).toEqual([
    ['/alpha'],
    ['/parent/child'],
    ['/'],
  ]);
  expect(new Set(reports.map((report) => report.findings[0].id)).size).toBe(3);
  expect(reports.map((report) => report.findings[0].realm)).toEqual([
    '/alpha',
    '/parent/child',
    '/',
  ]);
});

describe('realm discovery that finds nothing or fails', () => {
  const empty = { realm: undefined, readRealms: async () => [] };
  const failing = {
    realm: undefined,
    readRealms: async () => {
      throw new Error('synthetic realm listing failure');
    },
  };

  test('scan: an empty list is exit 2 with its own message, a failed listing exit 1 with its reason', async () => {
    await expect(scanSecurity({ ...options(), ...empty })).resolves.toBe(2);
    expect(stderr()).toContain(
      'No realms found; security coverage is incomplete'
    );
    clear();
    await expect(scanSecurity({ ...options(), ...failing })).resolves.toBe(1);
    expect(stderr()).toContain('Error listing realms for security scan');
    expect(stderr()).toContain('synthetic realm listing failure');
  });

  test('every other verb that covers the realms says the same, writes nothing and fails', async () => {
    await expect(
      createSecurityBaseline({ ...options(), ...empty })
    ).resolves.toBe(false);
    expect(stderr()).toContain(
      'No realms found; security coverage is incomplete'
    );
    expect(existsSync(options().baseline)).toBe(false);
    clear();
    await expect(
      createSecurityBaseline({ ...options(), ...failing })
    ).resolves.toBe(false);
    expect(stderr()).toContain('synthetic realm listing failure');
    expect(existsSync(options().baseline)).toBe(false);

    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    const before = readFileSync(options().baseline, 'utf8');
    clear();
    await expect(
      updateSecurityBaseline({ ...options(), ...empty })
    ).resolves.toBe(false);
    expect(stderr()).toContain(
      'No realms found; security coverage is incomplete'
    );
    await expect(
      updateSecurityBaseline({ ...options(), ...failing })
    ).resolves.toBe(false);
    expect(readFileSync(options().baseline, 'utf8')).toBe(before);
    clear();
    await expect(
      diffSecurityBaseline({ ...options(), ...empty })
    ).resolves.toBe(2);
    expect(stderr()).toContain(
      'No realms found; security coverage is incomplete'
    );
    clear();
    await expect(
      diffSecurityBaseline({ ...options(), ...failing })
    ).resolves.toBe(1);
    clear();
    await expect(
      describeSecurityFinding({
        ...options(),
        ...empty,
        findingId: 'SEC-ATH-00000000',
      })
    ).resolves.toBe(false);
    expect(stderr()).toContain(
      'No realms found; security coverage is incomplete'
    );
    clear();
    await expect(
      describeSecurityFinding({
        ...options(),
        ...failing,
        findingId: 'SEC-ATH-00000000',
      })
    ).resolves.toBe(false);
    expect(stderr()).toContain('synthetic realm listing failure');
  });
});

test('whole-environment baseline comparison never resolves another realm', async () => {
  await expect(createSecurityBaseline(options())).resolves.toBe(true);
  const savedBaseline = readFileSync(options().baseline, 'utf8');
  logSpy.mockClear();
  await expect(
    scanSecurity({
      ...options(),
      realm: undefined,
      json: true,
      readRealms: async () => [
        { name: 'alpha', parentPath: '/' },
        { name: 'child', parentPath: '/parent' },
        { name: '/', parentPath: null },
      ],
    })
  ).resolves.toBe(1);
  const reports = JSON.parse(stdout());
  expect(reports.map((report) => report.summary.byStatus.resolved)).toEqual([
    0, 0, 0,
  ]);
  expect(reports[0].findings[0].status).toBe('known');
  expect(reports[1].findings[0].status).toBe('new');
  expect(reports[2].findings[0].status).toBe('new');
  expect(readFileSync(options().baseline, 'utf8')).toBe(savedBaseline);
});

test('baseline diff reports catalogue and policy metadata changes', async () => {
  await expect(createSecurityBaseline(options())).resolves.toBe(true);
  const baseline = JSON.parse(readFileSync(options().baseline, 'utf8'));
  // the name of the bundled layer is the date of the catalogue: it changes with the library, so the test reads it
  const layerName = baseline.tool.catalogue.layers[0].name;
  baseline.policySha256 = '0'.repeat(64);
  baseline.tool.catalogue.layers[0].sha256 = '1'.repeat(64);
  writeFileSync(options().baseline, JSON.stringify(baseline));
  logSpy.mockClear();
  const { diffSecurityBaseline } = await import('../../src/ops/SecurityOps.ts');
  await expect(
    diffSecurityBaseline({ ...options(), json: true })
  ).resolves.toBe(0);
  expect(JSON.parse(stdout()).metadataChanges).toEqual([
    `catalogue layer ${layerName}`,
    'policy',
  ]);
});

test('local list and validation use the unreleased catalogue only in the test state', async () => {
  await expect(
    listSecurityChecks({
      config: missingConfig,
      json: true,
      versions: { lib: '5.0.0-71' },
    })
  ).resolves.toBe(true);
  expect(JSON.parse(stdout()).checks).toHaveLength(13);
  logSpy.mockClear();
  await expect(
    validateSecurityChecks([], {
      config: missingConfig,
      json: true,
      versions: { lib: '5.0.0-71' },
    })
  ).resolves.toBe(0);
  const result = JSON.parse(stdout());
  // the library says how many tests the catalogue has, and that count changes with the catalogue
  expect(result.testResults.length).toBeGreaterThanOrEqual(23);
  expect(result.ok).toBe(true);
});

// ---------------------------------------------------------------------------------------------------------------------
// Review round 1 of the pull request: the realms of a run, the baseline file, the notices and the exit codes.
// ---------------------------------------------------------------------------------------------------------------------

/** The options of a run over every realm: no realm is named and the tenant has alpha and bravo. */
const everyRealm = (extra = {}) => ({
  ...options(),
  realm: undefined,
  readRealms: async () => realmList,
  ...extra,
});

const readBaselineFile = () =>
  JSON.parse(readFileSync(options().baseline, 'utf8'));
const clear = () => {
  logSpy.mockClear();
  errorSpy.mockClear();
};
const count = (text, pattern) => (text.match(pattern) ?? []).length;

describe('a baseline covers the realms that the scan covers', () => {
  test('create, scan, diff and update work on every realm when none is named', async () => {
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    const created = readBaselineFile();
    expect(
      Object.values(created.findings)
        .map((f) => f.realm)
        .sort()
    ).toEqual(['/alpha', '/bravo']);

    // the scan right after the create has nothing new in any realm
    clear();
    await expect(scanSecurity({ ...everyRealm(), json: true })).resolves.toBe(
      0
    );
    expect(
      JSON.parse(stdout()).map((report) => report.summary.byStatus.known)
    ).toEqual([1, 1]);

    clear();
    await expect(
      diffSecurityBaseline({ ...everyRealm(), json: true })
    ).resolves.toBe(0);
    const diffs = JSON.parse(stdout());
    expect(diffs.map((report) => report.environment.realms)).toEqual([
      ['/alpha'],
      ['/bravo'],
    ]);
    expect(diffs.map((report) => report.metadataChanges)).toEqual([[], []]);

    // the second realm is fixed: the update with --prune drops its record and keeps the first realm's
    let reads = 0;
    clear();
    await expect(
      updateSecurityBaseline({
        ...everyRealm(),
        prune: true,
        readSource: (name) =>
          ++reads === 2
            ? { accountlockout: { loginFailureLockoutMode: true } }
            : source(name),
      })
    ).resolves.toBe(true);
    expect(reads).toBe(2);
    expect(
      Object.values(readBaselineFile().findings).map((f) => f.realm)
    ).toEqual(['/alpha']);
  });

  test('diff of one named realm is one report, of every realm an array with the overall result', async () => {
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    clear();
    await expect(
      diffSecurityBaseline({ ...everyRealm({ realm: 'bravo' }), json: true })
    ).resolves.toBe(0);
    expect(JSON.parse(stdout()).environment.realms).toEqual(['/bravo']);
    clear();
    await expect(diffSecurityBaseline(everyRealm())).resolves.toBe(0);
    expect(stdout()).toContain('Security scan: /alpha');
    expect(stdout()).toContain('Security scan: /bravo');
    expect(stdout()).toContain('Overall scan result');
    expect(stdout()).toContain('Realms scanned: 2/2');
  });

  test('describe finds a finding in the realm it belongs to when no realm is named, and stops there', async () => {
    let reads = 0;
    const counting = (name) => {
      reads++;
      return source(name);
    };
    await expect(
      scanSecurity({ ...everyRealm({ readSource: counting }), json: true })
    ).resolves.toBe(1);
    const ids = JSON.parse(stdout()).map((report) => report.findings[0].id);
    expect(ids[0]).not.toBe(ids[1]);

    for (const [index, expectedReads] of [
      [0, 1],
      [1, 2],
    ]) {
      clear();
      reads = 0;
      await expect(
        describeSecurityFinding(
          everyRealm({
            readSource: counting,
            findingId: ids[index],
            json: true,
          })
        )
      ).resolves.toBe(true);
      expect(JSON.parse(stdout()).id).toBe(ids[index]);
      // the realms are looked at in turn, and the run ends in the realm that has the finding
      expect(reads).toBe(expectedReads);
    }
    clear();
    await expect(
      describeSecurityFinding(everyRealm({ findingId: 'SEC-ATH-00000000' }))
    ).resolves.toBe(false);
    expect(stderr()).toContain('Finding not found: SEC-ATH-00000000');
  });

  test('describe of a named realm looks in that realm only', async () => {
    await expect(scanSecurity({ ...everyRealm(), json: true })).resolves.toBe(
      1
    );
    const [, bravo] = JSON.parse(stdout()).map(
      (report) => report.findings[0].id
    );
    clear();
    await expect(
      describeSecurityFinding(everyRealm({ realm: 'alpha', findingId: bravo }))
    ).resolves.toBe(false);
    expect(stderr()).toContain(`Finding not found: ${bravo}`);
  });
});

describe('the notice for a deployment type that is not validated', () => {
  beforeEach(() => state.setDeploymentType('forgeops'));

  const noticeCount = () => count(stderr(), /NOTICE this deployment type/g);

  test('is printed once for a scan over every realm, in text and in JSON, and once for one realm', async () => {
    await expect(scanSecurity(everyRealm())).resolves.toBe(1);
    expect(noticeCount()).toBe(1);
    clear();
    await expect(scanSecurity({ ...everyRealm(), json: true })).resolves.toBe(
      1
    );
    expect(noticeCount()).toBe(1);
    // the JSON on stdout is still one document
    expect(() => JSON.parse(stdout())).not.toThrow();
    clear();
    await expect(scanSecurity(options())).resolves.toBe(1);
    expect(noticeCount()).toBe(1);
  });

  test('is printed once by create, update, diff and describe', async () => {
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    expect(noticeCount()).toBe(1);
    clear();
    await expect(updateSecurityBaseline(everyRealm())).resolves.toBe(true);
    expect(noticeCount()).toBe(1);
    clear();
    await expect(diffSecurityBaseline(everyRealm())).resolves.toBe(0);
    expect(noticeCount()).toBe(1);
    clear();
    await expect(scanSecurity({ ...everyRealm(), json: true })).resolves.toBe(
      0
    );
    const id = JSON.parse(stdout())[0].findings[0].id;
    clear();
    await expect(
      describeSecurityFinding(everyRealm({ findingId: id }))
    ).resolves.toBe(true);
    expect(noticeCount()).toBe(1);
  });

  test('is not printed for a validated deployment type', async () => {
    state.setDeploymentType('cloud');
    await expect(scanSecurity(everyRealm())).resolves.toBe(1);
    expect(noticeCount()).toBe(0);
  });
});

describe('the baseline file of a run', () => {
  const baselineFolder = () => join(work, '.frodo', 'security-scan');
  const files = () => readdirSync(baselineFolder()).sort();

  beforeEach(() => state.setDirectory(work));

  const withoutBaselineOption = (extra = {}) => ({
    ...options(),
    baseline: undefined,
    ...extra,
  });

  const matrixHost = 'https://openam-matrix.example.com/am';
  const zionHost = 'https://openam-zion.example.com:8443/am';
  const saveProfiles = (profiles) =>
    writeFileSync(join(work, 'Connections.json'), JSON.stringify(profiles));

  test('is named after the alias of the saved profile that the host belongs to: a run that uses a profile sets the host, not the alias', async () => {
    saveProfiles({
      [zionHost]: { tenant: zionHost, alias: 'zion' },
      [matrixHost]: { tenant: matrixHost, alias: 'matrix' },
    });
    // what loading a saved connection profile does to the state of a run
    state.setAlias('');
    state.setHost(matrixHost);
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    expect(files()).toEqual(['matrix.baseline.json']);
    clear();
    await expect(
      scanSecurity(withoutBaselineOption({ json: true }))
    ).resolves.toBe(0);
    expect(JSON.parse(stdout()).findings[0].status).toBe('known');
    // the spelling of the host does not matter, and the alias does not name the file of another host
    state.setHost(`${matrixHost}/`);
    clear();
    await expect(
      scanSecurity(withoutBaselineOption({ json: true }))
    ).resolves.toBe(0);
    expect(JSON.parse(stdout()).findings[0].status).toBe('known');
    state.setHost(zionHost);
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    expect(files()).toEqual(['matrix.baseline.json', 'zion.baseline.json']);
  });

  test('is named after the host when the profile of the host has no alias, or the host is saved under none', async () => {
    saveProfiles({
      [matrixHost]: { tenant: matrixHost },
      'https://openam-other.example.com/am': {
        tenant: 'https://openam-other.example.com/am',
        alias: 'other',
      },
    });
    state.setAlias('');
    state.setHost(matrixHost);
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    state.setHost(zionHost);
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    expect(files()).toEqual([
      'openam-matrix.example.com-am.baseline.json',
      'openam-zion.example.com-8443-am.baseline.json',
    ]);
  });

  test('is named after the alias that this process set, which wins over a saved one (login --alias, conn save)', async () => {
    saveProfiles({ [matrixHost]: { tenant: matrixHost, alias: 'saved' } });
    state.setHost(matrixHost);
    state.setAlias('matrix');
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    expect(files()).toEqual(['matrix.baseline.json']);
  });

  test('is named after the host when the run has no alias, so that two hosts never share a file', async () => {
    state.setAlias('');
    state.setHost('https://openam-matrix.example.com/am');
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    state.setHost('https://openam-zion.example.com:8443/am/');
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    expect(files()).toEqual([
      'openam-matrix.example.com-am.baseline.json',
      'openam-zion.example.com-8443-am.baseline.json',
    ]);
  });

  test('is called default when the run has neither alias nor host', async () => {
    state.setAlias('');
    state.setHost('');
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    expect(files()).toEqual(['default.baseline.json']);
  });

  test('never leaves its folder, whatever the alias holds', async () => {
    state.setAlias('../outside/evil');
    await expect(createSecurityBaseline(withoutBaselineOption())).resolves.toBe(
      true
    );
    expect(files()).toHaveLength(1);
    expect(files()[0]).toMatch(/^[^/\\]+\.baseline\.json$/);
    expect(existsSync(join(work, 'outside'))).toBe(false);
    expect(readdirSync(join(work, '.frodo'))).toEqual(['security-scan']);
  });

  describe('made for another host or deployment type', () => {
    const makeForMatrix = async () => {
      state.setAlias('matrix');
      state.setHost('https://openam-matrix.example.com/am');
      await expect(
        createSecurityBaseline(withoutBaselineOption())
      ).resolves.toBe(true);
      clear();
    };
    const countingSource = () => {
      const reads = [];
      return { reads, readSource: (name) => (reads.push(name), source(name)) };
    };

    test('is refused when its name was derived: nothing is read, scan, diff, update and describe fail', async () => {
      await makeForMatrix();
      state.setHost('https://openam-zion.example.com/am');
      const { reads, readSource } = countingSource();
      const run = withoutBaselineOption({ readSource });
      await expect(scanSecurity(run)).resolves.toBe(1);
      expect(stderr()).toContain('Refusing to use baseline');
      expect(stderr()).toContain(
        'https://openam-matrix.example.com/am (cloud)'
      );
      expect(stderr()).toContain('https://openam-zion.example.com/am (cloud)');
      expect(stderr()).toContain('--baseline');
      await expect(diffSecurityBaseline(run)).resolves.toBe(1);
      await expect(updateSecurityBaseline(run)).resolves.toBe(false);
      await expect(
        describeSecurityFinding({ ...run, findingId: 'SEC-ATH-00000000' })
      ).resolves.toBe(false);
      expect(count(stderr(), /Refusing to use baseline/g)).toBe(4);
      expect(reads).toEqual([]);
    });

    test('is refused for another deployment type of the same host', async () => {
      await makeForMatrix();
      state.setDeploymentType('forgeops');
      await expect(scanSecurity(withoutBaselineOption())).resolves.toBe(1);
      expect(stderr()).toContain('(cloud)');
      expect(stderr()).toContain('(forgeops)');
      expect(stderr()).toContain('Refusing to use baseline');
    });

    test('is used with a warning when the file was named, and the run goes on', async () => {
      await makeForMatrix();
      const file = '.frodo/security-scan/matrix.baseline.json';
      state.setHost('https://openam-zion.example.com/am');
      await expect(
        scanSecurity(withoutBaselineOption({ baseline: file, json: true }))
      ).resolves.toBe(0);
      expect(stderr()).toMatch(
        /WARNING baseline .*matrix\.baseline\.json was made for https:\/\/openam-matrix\.example\.com\/am \(cloud\), not for https:\/\/openam-zion\.example\.com\/am \(cloud\)/
      );
      expect(JSON.parse(stdout()).findings[0].status).toBe('known');
    });

    test('is refused for the same host with another path: the path is part of the host', async () => {
      await makeForMatrix();
      state.setHost('https://openam-matrix.example.com/other');
      await expect(scanSecurity(withoutBaselineOption())).resolves.toBe(1);
      expect(stderr()).toContain('Refusing to use baseline');
      expect(stderr()).toContain(
        'https://openam-matrix.example.com/am (cloud)'
      );
      expect(stderr()).toContain(
        'https://openam-matrix.example.com/other (cloud)'
      );
    });

    test('is used when only the spelling of the host differs', async () => {
      await makeForMatrix();
      state.setHost('HTTPS://openam-matrix.example.com/am/');
      await expect(scanSecurity(withoutBaselineOption())).resolves.toBe(0);
      expect(stderr()).not.toContain('Refusing');
      expect(stderr()).not.toContain('was made for');
    });

    test('is used when it records nothing about its environment', async () => {
      await makeForMatrix();
      const file = join(baselineFolder(), 'matrix.baseline.json');
      const baseline = JSON.parse(readFileSync(file, 'utf8'));
      delete baseline.environment;
      writeFileSync(file, JSON.stringify(baseline));
      state.setHost('https://openam-zion.example.com/am');
      await expect(scanSecurity(withoutBaselineOption())).resolves.toBe(0);
    });
  });

  describe('when the host was typed with a user name and a password', () => {
    const canary = 'CANARYHOSTPASSWORD123';
    const typed = (password, host = 'openam-matrix.example.com') =>
      `https://admin:${password}@${host}/am`;
    const masked = 'https://***@openam-matrix.example.com/am';
    const everythingPrinted = () => `${stdout()}\n${stderr()}`;
    const baselineFile = () =>
      join(baselineFolder(), 'openam-matrix.example.com-am.baseline.json');

    beforeEach(() => {
      state.setAlias('');
      state.setHost(typed(canary));
    });

    test('the password reaches neither the baseline nor the name of its file nor any output of scan, diff, update and describe', async () => {
      const everywhere = (extra = {}) =>
        withoutBaselineOption({
          realm: undefined,
          readRealms: async () => realmList,
          ...extra,
        });
      await expect(createSecurityBaseline(everywhere())).resolves.toBe(true);
      expect(files()).toEqual(['openam-matrix.example.com-am.baseline.json']);
      const text = readFileSync(baselineFile(), 'utf8');
      expect(text).not.toContain(canary);
      expect(text).not.toContain('admin');
      expect(JSON.parse(text).environment.host).toBe(masked);
      clear();
      await expect(scanSecurity(everywhere({ json: true }))).resolves.toBe(0);
      expect(
        JSON.parse(stdout()).map((report) => report.environment.host)
      ).toEqual([masked, masked]);
      clear();
      await expect(
        scanSecurity(withoutBaselineOption({ json: true }))
      ).resolves.toBe(0);
      const scanned = JSON.parse(stdout());
      expect(scanned.environment.host).toBe(masked);
      // the id of the finding is read from the scan: how the library makes it is the library's business
      const findingId = scanned.findings[0].id;
      expect(findingId).toEqual(expect.any(String));
      clear();
      await expect(
        diffSecurityBaseline(everywhere({ json: true }))
      ).resolves.toBe(0);
      expect(
        JSON.parse(stdout()).map((report) => report.environment.host)
      ).toEqual([masked, masked]);
      await expect(updateSecurityBaseline(everywhere())).resolves.toBe(true);
      await expect(scanSecurity(everywhere())).resolves.toBe(0);
      await expect(
        describeSecurityFinding({
          ...withoutBaselineOption(),
          findingId,
        })
      ).resolves.toBe(true);
      expect(readFileSync(baselineFile(), 'utf8')).not.toContain(canary);
      expect(everythingPrinted()).not.toContain(canary);
      expect(everythingPrinted()).not.toContain('admin:');
    });

    test('a baseline that was made with one password is the baseline of the same host typed with another, or with none', async () => {
      await expect(
        createSecurityBaseline(withoutBaselineOption())
      ).resolves.toBe(true);
      state.setHost(typed('ANOTHERCANARY456'));
      clear();
      await expect(
        scanSecurity(withoutBaselineOption({ json: true }))
      ).resolves.toBe(0);
      expect(stderr()).not.toContain('Refusing');
      expect(stderr()).not.toContain('was made for');
      expect(JSON.parse(stdout()).findings[0].status).toBe('known');
      state.setHost('https://openam-matrix.example.com/am');
      await expect(scanSecurity(withoutBaselineOption())).resolves.toBe(0);
      expect(stderr()).not.toContain('Refusing');
    });

    test('a baseline of another host is refused, and the refusal and the warning name the hosts without the user information', async () => {
      await expect(
        createSecurityBaseline(withoutBaselineOption())
      ).resolves.toBe(true);
      const other = typed('ZIONCANARY789', 'openam-zion.example.com');
      state.setHost(other);
      // the file of the other host is the file of this host, copied: only its content says where it was made
      writeFileSync(
        join(baselineFolder(), 'openam-zion.example.com-am.baseline.json'),
        readFileSync(baselineFile())
      );
      clear();
      await expect(scanSecurity(withoutBaselineOption())).resolves.toBe(1);
      expect(stderr()).toContain(
        `it was made for ${masked} (cloud), not for https://***@openam-zion.example.com/am (cloud)`
      );
      clear();
      await expect(
        scanSecurity(
          withoutBaselineOption({
            baseline:
              '.frodo/security-scan/openam-matrix.example.com-am.baseline.json',
          })
        )
      ).resolves.toBe(0);
      expect(stderr()).toContain(
        `was made for ${masked} (cloud), not for https://***@openam-zion.example.com/am (cloud)`
      );
      expect(everythingPrinted()).not.toContain(canary);
      expect(everythingPrinted()).not.toContain('ZIONCANARY789');
    });
  });
});

describe('the exit code of a scan over realms', () => {
  test('the summary of a realm that failed names what went wrong at the bottom of the error, not what the library was doing', async () => {
    const cause = Object.assign(
      new Error('Request failed with status code 503'),
      {
        httpMessage: 'The identity store is unavailable',
      }
    );
    scanSpy?.mockRestore();
    scanSpy = jest
      .spyOn(frodo.security, 'scan')
      .mockRejectedValue(new FrodoError('Error scanning realm /alpha', cause));
    await expect(
      scanSecurity({ ...options(), allowFailures: false })
    ).resolves.toBe(1);
    expect(stderr()).toContain(
      '1 of 1 realm failed:\n  - alpha: The identity store is unavailable'
    );
    expect(stderr()).not.toContain(
      '1 of 1 realm failed:\n  - alpha: Error scanning'
    );
  });

  test('is 2 when no realm could be scanned and the failures are forgiven, 1 when they are not', async () => {
    const run = (allowFailures) => {
      scanThrowsOn([1, 2]);
      return scanSecurity(everyRealm({ allowFailures }));
    };
    await expect(run(false)).resolves.toBe(1);
    expect(stderr()).toContain('2 of 2 realms failed');
    clear();
    await expect(run(true)).resolves.toBe(2);
    expect(stderr()).toContain(
      'No realm was scanned; security coverage is incomplete'
    );
    // a realm that was named is a run of one realm
    clear();
    scanThrowsOn([1]);
    await expect(
      scanSecurity({ ...options(), allowFailures: true })
    ).resolves.toBe(2);
    clear();
    scanThrowsOn([1]);
    await expect(
      scanSecurity({ ...options(), allowFailures: false })
    ).resolves.toBe(1);
  });

  test('forgives a failed realm when another realm was scanned', async () => {
    const run = (allowFailures) => {
      scanThrowsOn([1]);
      return scanSecurity(everyRealm({ allowFailures }));
    };
    await expect(run(true)).resolves.toBe(1);
    expect(stdout()).toContain('Realms scanned: 1/2');
    await expect(run(false)).resolves.toBe(1);
  });

  test('a source that could not be read is exit 2, in a scan and in a diff, a clean scan is 0 and a diff with a new finding 1', async () => {
    const fixed = () => ({ accountlockout: { loginFailureLockoutMode: true } });
    await expect(
      scanSecurity({ ...options(), readSource: fixed })
    ).resolves.toBe(0);
    await expect(
      createSecurityBaseline({ ...options(), readSource: fixed })
    ).resolves.toBe(true);
    await expect(
      diffSecurityBaseline({ ...options(), readSource: fixed })
    ).resolves.toBe(0);
    await expect(diffSecurityBaseline(options())).resolves.toBe(1);
    libraryReports(withUnreadableSource);
    await expect(
      diffSecurityBaseline({ ...options(), readSource: fixed })
    ).resolves.toBe(2);
    await expect(
      scanSecurity({ ...options(), readSource: fixed })
    ).resolves.toBe(2);
  });
});

describe('local files are read once, before the first request', () => {
  test('a policy file that is not JSON fails the run once, with exit 1, and nothing is asked of the tenant', async () => {
    const policy = join(work, 'bad-policy.json');
    writeFileSync(policy, '{ not json');
    const asked = [];
    const run = everyRealm({
      policy,
      readRealms: async () => (asked.push('realms'), realmList),
      readSource: (name) => (asked.push(name), source(name)),
    });
    await expect(scanSecurity(run)).resolves.toBe(1);
    expect(count(stderr(), /Error parsing JSON from/g)).toBe(1);
    expect(asked).toEqual([]);
    clear();
    await expect(
      describeSecurityFinding({ ...run, findingId: 'x' })
    ).resolves.toBe(false);
    await expect(createSecurityBaseline(run)).resolves.toBe(false);
    await expect(diffSecurityBaseline(run)).resolves.toBe(1);
    expect(asked).toEqual([]);
  });

  test('the layer and notice warnings of a run over several realms appear once', async () => {
    const layerFile = join(work, 'custom-layer.json');
    writeFileSync(
      layerFile,
      JSON.stringify({
        schema: 1,
        catalogue: 'unit-custom',
        namespace: 'acme',
        checks: [],
      })
    );
    await expect(
      scanSecurity(
        everyRealm({ catalogue: [layerFile], versions: { lib: '5.0.0-70' } })
      )
    ).resolves.toBe(0);
    expect(count(stderr(), /WARNING custom layer unit-custom is in use/g)).toBe(
      1
    );
    expect(
      count(stderr(), /WARNING check not loaded authn\.lockout-disabled/g)
    ).toBe(1);
  });

  test('the baseline is read once: a file that goes away during the run is still the baseline', async () => {
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    clear();
    await expect(
      scanSecurity(
        everyRealm({
          json: true,
          readRealms: async () => {
            rmSync(options().baseline);
            return realmList;
          },
        })
      )
    ).resolves.toBe(0);
    expect(
      JSON.parse(stdout()).map((report) => report.findings[0].status)
    ).toEqual(['known', 'known']);
  });
});

describe('a file that holds a byte order mark', () => {
  test('is read: a policy, a layer and the baseline', async () => {
    const bom = '﻿';
    const policy = join(work, 'policy.json');
    writeFileSync(
      policy,
      `${bom}${JSON.stringify({ session: { maxIdleMinutes: 1 } })}`
    );
    await expect(
      scanSecurity({
        ...options(),
        policy,
        checks: ['session.idle-timeout-long'],
        readSource: () => ({ maxIdleTime: 30 }),
        json: true,
      })
    ).resolves.toBe(0);
    expect(JSON.parse(stdout()).findings).toHaveLength(1);

    const layer = join(work, 'layer.json');
    writeFileSync(
      layer,
      `${bom}${JSON.stringify({ schema: 1, catalogue: 'bom-layer', namespace: 'acme', checks: [] })}`
    );
    clear();
    await expect(
      listSecurityChecks({ ...options(), catalogue: [layer], json: true })
    ).resolves.toBe(true);
    expect(JSON.parse(stdout()).layers.map((entry) => entry.name)).toContain(
      'bom-layer'
    );

    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    writeFileSync(
      options().baseline,
      `${bom}${readFileSync(options().baseline, 'utf8')}`
    );
    clear();
    await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(0);
    expect(JSON.parse(stdout()).findings[0].status).toBe('known');
  });
});

describe('a baseline file that is not a baseline', () => {
  const shapes = {
    'an array': '[]',
    null: 'null',
    'a string': '"text"',
    'a schema that is not 1': '{"schema":99,"findings":{}}',
    'findings that are a string': '{"schema":1,"findings":"x"}',
    'findings that are an array': '{"schema":1,"findings":[]}',
    'no findings': '{"schema":1}',
  };

  for (const [name, text] of Object.entries(shapes)) {
    test(`${name} is named as such by every verb that reads it, and is never overwritten`, async () => {
      writeFileSync(options().baseline, text);
      const message = `Baseline file ${options().baseline} is not a security baseline`;
      await expect(scanSecurity(options())).resolves.toBe(1);
      expect(stderr()).toContain(message);
      clear();
      await expect(diffSecurityBaseline(options())).resolves.toBe(1);
      expect(stderr()).toContain(message);
      clear();
      await expect(updateSecurityBaseline(options())).resolves.toBe(false);
      expect(stderr()).toContain(message);
      clear();
      await expect(
        describeSecurityFinding({ ...options(), findingId: 'SEC-ATH-00000000' })
      ).resolves.toBe(false);
      expect(stderr()).toContain(message);
      clear();
      await expect(
        acceptSecurityBaseline({
          ...options(),
          findingId: 'SEC-ATH-00000000',
          reason: 'r',
          owner: 'o',
        })
      ).resolves.toBe(false);
      expect(stderr()).toContain(message);
      expect(stderr()).not.toContain('Unknown finding id');
      expect(readFileSync(options().baseline, 'utf8')).toBe(text);
    });
  }

  test('a file that is not JSON is named, with its path', async () => {
    writeFileSync(options().baseline, '{ not json');
    await expect(scanSecurity(options())).resolves.toBe(1);
    expect(stderr()).toContain(`Error parsing JSON from ${options().baseline}`);
  });
});

describe('a baseline is written only from a scan that looked at something', () => {
  test('create and update refuse when no check ran', async () => {
    const nothingRuns = { ...options(), versions: { lib: '5.0.0-70' } };
    await expect(createSecurityBaseline(nothingRuns)).resolves.toBe(false);
    expect(stderr()).toContain(
      'Refusing to create a baseline: no check ran in /alpha'
    );
    expect(existsSync(options().baseline)).toBe(false);

    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    const before = readFileSync(options().baseline, 'utf8');
    clear();
    await expect(updateSecurityBaseline(nothingRuns)).resolves.toBe(false);
    expect(stderr()).toContain(
      'Refusing to update a baseline: no check ran in /alpha'
    );
    expect(readFileSync(options().baseline, 'utf8')).toBe(before);
  });

  test('create and update refuse when a realm could not be scanned, or a source could not be read, and write nothing', async () => {
    for (const [name, arrange] of [
      ['a realm failed', () => scanThrowsOn([2])],
      [
        'a source could not be read',
        () => libraryReports(withUnreadableSource),
      ],
    ]) {
      scanSpy?.mockRestore();
      scanSpy = undefined;
      rmSync(options().baseline, { force: true });
      clear();
      arrange();
      await expect(createSecurityBaseline(everyRealm())).resolves.toBe(false);
      expect(stderr()).toContain(
        'Refusing to create a baseline with incomplete coverage'
      );
      expect(existsSync(options().baseline)).toBe(false);

      scanSpy.mockRestore();
      await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
      const before = readFileSync(options().baseline, 'utf8');
      clear();
      arrange();
      await expect(updateSecurityBaseline(everyRealm())).resolves.toBe(false);
      expect(stderr()).toContain(
        'Refusing to update a baseline with incomplete coverage'
      );
      expect(readFileSync(options().baseline, 'utf8')).toBe(before);
    }
  });

  test('create never replaces a baseline that exists', async () => {
    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    const before = readFileSync(options().baseline, 'utf8');
    writeFileSync(
      options().baseline,
      before.replace('"open"', '"acknowledged"')
    );
    const edited = readFileSync(options().baseline, 'utf8');
    clear();
    await expect(createSecurityBaseline(options())).resolves.toBe(false);
    expect(stderr()).toContain(
      `Baseline already exists: ${options().baseline}. To add a realm to it, use baseline update.`
    );
    expect(readFileSync(options().baseline, 'utf8')).toBe(edited);
  });

  const baselineRealms = () =>
    [
      ...new Set(
        Object.values(readBaselineFile().findings).map((f) => f.realm)
      ),
    ].sort();

  test('create tells the user to use baseline update to add a realm, and that way works', async () => {
    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    expect(baselineRealms()).toEqual(['/alpha']);
    const before = readFileSync(options().baseline, 'utf8');
    clear();
    await expect(
      createSecurityBaseline({ ...options(), realm: 'bravo' })
    ).resolves.toBe(false);
    // one error message, and its second sentence names the command that adds the realm
    expect(errorSpy.mock.calls.map((call) => call[0])).toEqual([
      `Baseline already exists: ${options().baseline}. To add a realm to it, use baseline update.`,
    ]);
    expect(readFileSync(options().baseline, 'utf8')).toBe(before);
    // the way that the message points to adds the realm to the same file
    clear();
    await expect(
      updateSecurityBaseline({ ...options(), realm: 'bravo' })
    ).resolves.toBe(true);
    expect(baselineRealms()).toEqual(['/alpha', '/bravo']);
  });
});

describe('writing the baseline', () => {
  test('goes through a temporary file: nothing is left beside the baseline, and the file is the whole text', async () => {
    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    await expect(updateSecurityBaseline(options())).resolves.toBe(true);
    expect(readdirSync(work).filter((name) => name.endsWith('.tmp'))).toEqual(
      []
    );
    const text = readFileSync(options().baseline, 'utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text).schema).toBe(1);
  });

  const posix = process.platform === 'win32' ? test.skip : test;
  posix('a write that fails leaves the baseline that was there', async () => {
    const folder = join(work, 'locked');
    mkdirSync(folder);
    const baseline = join(folder, 'baseline.json');
    await expect(
      createSecurityBaseline({ ...options(), baseline })
    ).resolves.toBe(true);
    const before = readFileSync(baseline, 'utf8');
    chmodSync(folder, 0o500);
    try {
      if (process.getuid?.() === 0) return; // root writes anywhere
      clear();
      await expect(
        updateSecurityBaseline({ ...options(), baseline, prune: true })
      ).resolves.toBe(false);
      expect(stderr()).toContain('Error updating security baseline');
      expect(readFileSync(baseline, 'utf8')).toBe(before);
    } finally {
      chmodSync(folder, 0o700);
    }
  });
});

describe('the options of the scan that the command does not declare for a verb are not passed on as filters', () => {
  test('accept finds the finding by its id', async () => {
    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    const id = Object.keys(readBaselineFile().findings)[0];
    await expect(
      acceptSecurityBaseline({
        ...options(),
        findingId: id,
        reason: 'Reviewed',
        owner: 'owner',
        expires: '2999-01-01',
      })
    ).resolves.toBe(true);
    expect(readBaselineFile().findings[id].status).toBe('acknowledged');
    clear();
    await expect(
      acceptSecurityBaseline({
        ...options(),
        findingId: 'SEC-ATH-00000000',
        reason: 'Reviewed',
        owner: 'owner',
      })
    ).resolves.toBe(false);
    expect(stderr()).toContain('Error accepting security finding');
    expect(stderr()).toMatch(/Unknown finding id.*: SEC-ATH-00000000/);
  });
});

describe('the risk filter shows the findings at or above the risk, and never changes the counts', () => {
  test('a finding at the risk is shown, in JSON and in text', async () => {
    await expect(
      scanSecurity({ ...options(), json: true, risk: 'high' })
    ).resolves.toBe(1);
    expect(JSON.parse(stdout()).findings).toHaveLength(1);
    clear();
    await expect(scanSecurity({ ...options(), risk: 'high' })).resolves.toBe(1);
    expect(stdout()).toContain('[HIGH/new]');
  });

  test('a finding below the risk is hidden in text, with its counts', async () => {
    await expect(
      scanSecurity({ ...options(), risk: 'critical' })
    ).resolves.toBe(1);
    expect(stdout()).not.toContain('[HIGH/new]');
    expect(stdout()).toContain('Outcome: 1 finding(s), 1 new');
  });

  test('a scan over every realm filters each report, in JSON too', async () => {
    await expect(
      scanSecurity(everyRealm({ json: true, risk: 'critical' }))
    ).resolves.toBe(1);
    const reports = JSON.parse(stdout());
    expect(reports.map((report) => report.findings)).toEqual([[], []]);
    expect(reports.map((report) => report.summary.total)).toEqual([1, 1]);
    clear();
    await expect(
      scanSecurity(everyRealm({ json: true, risk: 'high' }))
    ).resolves.toBe(1);
    expect(
      JSON.parse(stdout()).map((report) => report.findings.length)
    ).toEqual([1, 1]);
  });
});

describe('the realms of the tenant, as the library lists them', () => {
  const pathsOf = async (realms) => {
    clear();
    await scanSecurity(
      everyRealm({ json: true, readRealms: async () => realms })
    );
    return JSON.parse(stdout()).map((report) => report.environment.realms[0]);
  };

  test('a realm called root that has no parent is the root realm, one that has a parent is not', async () => {
    await expect(
      pathsOf([{ name: 'root', parentPath: null }])
    ).resolves.toEqual(['/']);
    await expect(
      pathsOf([{ name: 'root', parentPath: '/team' }])
    ).resolves.toEqual(['/team/root']);
    await expect(pathsOf([{ name: '/', parentPath: null }])).resolves.toEqual([
      '/',
    ]);
    await expect(
      pathsOf([{ name: 'child', parentPath: '/parent' }])
    ).resolves.toEqual(['/parent/child']);
  });
});

describe('what describe prints', () => {
  const describeText = async () => {
    await scanSecurity({ ...options(), json: true });
    const id = JSON.parse(stdout()).findings[0].id;
    clear();
    await expect(
      describeSecurityFinding({ ...options(), findingId: id })
    ).resolves.toBe(true);
    return stdout().split('\n');
  };

  test('names the subject with one slash, though its id starts with the slash of a realm path', async () => {
    const lines = await describeText();
    expect(lines).toContain('Subject: authn-settings/alpha');
  });

  test('prints a step with the parts it has: a condition is a condition, not a change from nothing to nothing', async () => {
    const lines = await describeText();
    expect(lines).toContain(
      '  set: accountlockout.loginFailureLockoutMode: false -> true'
    );
    expect(lines).toContain(
      '  assert: accountlockout.loginFailureLockoutMode eq true'
    );
    expect(stdout()).not.toContain('undefined');
  });
});

describe('the local verbs', () => {
  test('check list shows the definitions that were not loaded only when it is asked to', async () => {
    const old = { config: missingConfig, versions: { lib: '5.0.0-70' } };
    await expect(listSecurityChecks({ ...old, skipped: true })).resolves.toBe(
      true
    );
    expect(stdout()).toContain('not loaded (check)');
    expect(stdout()).toContain('needs frodo-lib >= 5.0.0-71');
    clear();
    await expect(listSecurityChecks({ ...old, skipped: false })).resolves.toBe(
      true
    );
    expect(stdout()).not.toContain('not loaded (check)');
  });

  test('check validate fails, with exit 1, for an inline test that does not hold', async () => {
    const layer = join(work, 'failing-layer.json');
    writeFileSync(
      layer,
      JSON.stringify({
        schema: 1,
        catalogue: 'unit-failing',
        namespace: 'acme',
        checks: [
          {
            id: 'acme.lockout-disabled',
            family: 'XAT',
            title: 'Custom lockout check',
            risk: 'low',
            requires: { lib: '5.0.0-71' },
            applies: { deployments: ['cloud'] },
            read: 'authn-settings',
            evaluate: {
              type: 'property',
              path: 'accountlockout.loginFailureLockoutMode',
              op: 'eq',
              value: false,
            },
            subject: { type: 'authn-settings', id: '{realm}' },
            evidence: ['accountlockout.loginFailureLockoutMode'],
            mitigation: [
              {
                level: 1,
                strategy: 'manual',
                summary: 'Enable lockout manually after review.',
                script: [],
                reversible: true,
                manual: { console: 'Realm > Authentication > Settings' },
              },
            ],
            tests: [
              {
                name: 'finds nothing where it should',
                data: { accountlockout: { loginFailureLockoutMode: true } },
                expect: 'finding',
              },
            ],
          },
        ],
      })
    );
    await expect(
      validateSecurityChecks([layer], {
        config: missingConfig,
        versions: { lib: '5.0.0-71' },
      })
    ).resolves.toBe(1);
    expect(stderr()).toContain(
      'FAIL acme.lockout-disabled :: finds nothing where it should: Expected a finding, got none'
    );
    expect(stdout()).toContain('inline tests passed');
  });

  test('check status prints the catalogue, the runtime and every layer', async () => {
    await expect(
      statusSecurityChecks({
        config: missingConfig,
        versions: { lib: RUNTIME_LIB },
      })
    ).resolves.toBe(true);
    expect(stdout()).toMatch(/Catalogue: /);
    expect(stdout()).toContain(`"lib":"${RUNTIME_LIB}"`);
    expect(stdout()).toMatch(/\(frodo\): 22\/22 checks; sha256 [0-9a-f]{64}/);
  });

  test('a folder of layers holds only the files that end in .json', async () => {
    const layers = join(work, '.frodo', 'security-scan', 'layers');
    mkdirSync(join(layers, 'folder.json'), { recursive: true });
    writeFileSync(join(layers, 'notes.txt'), 'this is not a layer');
    state.setDirectory(work);
    await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(1);
    expect(
      JSON.parse(stdout()).catalogue.layers.map((layer) => layer.origin)
    ).toEqual(['frodo']);
  });
});

describe('what the library reports beyond the findings', () => {
  const NOT_APPLICABLE_REASON =
    'Not offered in the root realm of a Cloud deployment: the deployment refused the read';
  let statusSpy;

  const withNotApplicableSource = (report) => ({
    ...report,
    notApplicable: [
      {
        check: 'authn.lockout-disabled',
        source: 'authn-settings',
        reason: NOT_APPLICABLE_REASON,
      },
      {
        check: 'authn.demo-key-alias',
        source: 'authn-settings',
        reason: NOT_APPLICABLE_REASON,
      },
    ],
    coverage: {
      ...report.coverage,
      checksNotApplicable: 2,
      sourcesNotApplicable: [
        {
          source: 'authn-settings',
          reason: NOT_APPLICABLE_REASON,
          checks: ['authn.lockout-disabled', 'authn.demo-key-alias'],
        },
      ],
    },
  });

  afterEach(() => {
    statusSpy?.mockRestore();
    statusSpy = undefined;
  });

  test('a source that this deployment does not offer is printed as not applicable, counted with the checks that do not apply, and is not a failure', async () => {
    await scanSecurity({ ...options(), realm: '/', json: true });
    const { checksSkipped } = JSON.parse(stdout()).coverage;
    clear();
    libraryReports(withNotApplicableSource);
    await expect(scanSecurity({ ...options(), realm: '/' })).resolves.toBe(1);
    const text = stdout();
    // 2 checks need the source that is not offered; the checks skipped for the deployment type are counted with them
    const coverage = text
      .split('\n')
      .find((line) => line.includes('Coverage:'));
    expect(coverage).toContain(
      `${checksSkipped + 2} not applicable, 0 sources unreadable`
    );
    expect(text).toContain(
      `Not applicable on this deployment: authn-settings (${NOT_APPLICABLE_REASON}); checks: authn.lockout-disabled, authn.demo-key-alias`
    );
    expect(text).not.toContain('Unreadable sources');
    expect(stderr()).not.toContain('incomplete');
  });

  test('the exit code of the report stands: a source that is not applicable never makes it 2, an unreadable one does', async () => {
    libraryReports((report) => ({
      ...withNotApplicableSource(report),
      findings: [],
      summary: { ...report.summary, total: 0 },
      exitCode: 0,
    }));
    await expect(scanSecurity({ ...options(), realm: '/' })).resolves.toBe(0);
    clear();
    libraryReports((report) => ({
      ...withNotApplicableSource(report),
      coverage: {
        ...withNotApplicableSource(report).coverage,
        sourcesUnreadable: [
          { source: 'session-service', error: 'boom' },
          {
            source: 'oauth2-provider',
            check: 'oauth2.provider-weak',
            error: 'check oauth2.provider-weak: boom',
          },
        ],
      },
      exitCode: 2,
    }));
    await expect(scanSecurity({ ...options(), realm: '/' })).resolves.toBe(2);
    expect(stdout()).toContain(
      'Unreadable sources: session-service, oauth2-provider (oauth2.provider-weak)'
    );
  });

  test('JSON carries the fields of the library unchanged', async () => {
    libraryReports(withNotApplicableSource);
    await expect(
      scanSecurity({ ...options(), realm: '/', json: true })
    ).resolves.toBe(1);
    const report = JSON.parse(stdout());
    expect(report.notApplicable.map((entry) => entry.check)).toEqual([
      'authn.lockout-disabled',
      'authn.demo-key-alias',
    ]);
    expect(report.coverage.sourcesNotApplicable[0].reason).toBe(
      NOT_APPLICABLE_REASON
    );
  });

  describe('the checks that a customer layer switched off or changed', () => {
    const withLayerEffects = (report) => ({
      ...report,
      catalogue: {
        ...report.catalogue,
        disabled: [{ id: 'session.max-time-long', layer: 'acme-policy' }],
        overridden: [
          {
            id: 'authn.lockout-disabled',
            layer: 'acme-policy',
            oldRisk: 'high',
            newRisk: 'low',
          },
        ],
      },
      coverage: { ...report.coverage, checksDisabled: 1, checksOverridden: 1 },
      findings: report.findings.map((finding) => ({
        ...finding,
        risk: 'low',
        riskOverriddenBy: 'acme-policy',
      })),
    });

    test('are warned about once for the run, however many realms it covers, and the switch silences them', async () => {
      libraryReports(withLayerEffects);
      await expect(scanSecurity(everyRealm())).resolves.toBe(1);
      expect(
        count(
          stderr(),
          /WARNING check session\.max-time-long is switched off by custom layer acme-policy/g
        )
      ).toBe(1);
      expect(
        count(
          stderr(),
          /WARNING check authn\.lockout-disabled has its risk changed from high to low by custom layer acme-policy/g
        )
      ).toBe(1);
      clear();
      await expect(
        scanSecurity(everyRealm({ customLayerWarning: false }))
      ).resolves.toBe(1);
      expect(stderr()).not.toContain('switched off');
      expect(stderr()).not.toContain('risk changed');
    });

    test('are counted in the coverage, and the finding says who set its risk', async () => {
      libraryReports(withLayerEffects);
      await expect(scanSecurity(options())).resolves.toBe(1);
      expect(stdout()).toContain(
        '1 switched off by a custom layer, 1 with a risk changed by a custom layer'
      );
      expect(stdout()).toContain(
        '[LOW/new] Account lockout is not enabled for the realm (risk set by custom layer acme-policy)'
      );
    });

    test('describe prints who set the risk', async () => {
      libraryReports(withLayerEffects);
      await scanSecurity({ ...options(), json: true });
      const id = JSON.parse(stdout()).findings[0].id;
      clear();
      await expect(
        describeSecurityFinding({ ...options(), findingId: id })
      ).resolves.toBe(true);
      expect(stdout().split('\n')).toContain(
        'Risk: LOW (risk set by custom layer acme-policy)'
      );
    });

    test('the checks verbs warn about them too, and a finding without an override says nothing', async () => {
      const status = frodo.security.checks.status({
        versions: { lib: '5.0.0-71' },
      });
      statusSpy = jest.spyOn(frodo.security.checks, 'status').mockReturnValue({
        ...status,
        disabled: [{ id: 'session.max-time-long', layer: 'acme-policy' }],
        overridden: [],
      });
      await expect(
        statusSecurityChecks({
          config: missingConfig,
          versions: { lib: '5.0.0-71' },
        })
      ).resolves.toBe(true);
      expect(stderr()).toContain(
        'WARNING check session.max-time-long is switched off by custom layer acme-policy'
      );
      statusSpy.mockRestore();
      clear();
      await expect(scanSecurity(options())).resolves.toBe(1);
      expect(stdout()).not.toContain('risk set by custom layer');
      expect(stdout()).not.toContain('switched off');
    });
  });
});

describe('accept hands the selector and the realm to the library, and shows its refusals', () => {
  let acceptSpy;
  afterEach(() => acceptSpy?.mockRestore());

  const accepting = (extra = {}) => ({
    ...options(),
    reason: 'Reviewed',
    owner: 'owner',
    ...extra,
  });

  test('--finding-id is the id of the library, --check the check, and a realm that was named is the realm', async () => {
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    const id = Object.keys(readBaselineFile().findings)[0];
    acceptSpy = jest.spyOn(frodo.security.baseline, 'accept');
    await expect(
      acceptSecurityBaseline(accepting({ realm: undefined, findingId: id }))
    ).resolves.toBe(true);
    expect(acceptSpy.mock.calls[0][1]).toMatchObject({
      id,
      check: undefined,
      realm: undefined,
    });
    await expect(
      acceptSecurityBaseline(
        accepting({ realm: 'bravo', check: 'authn.lockout-disabled' })
      )
    ).resolves.toBe(true);
    expect(acceptSpy.mock.calls[1][1]).toMatchObject({
      id: undefined,
      check: 'authn.lockout-disabled',
      realm: 'bravo',
    });
    // the marker of "no realm" is no realm (a baseline of one realm: the check is in one realm only, so no realm is needed)
    rmSync(options().baseline);
    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    await expect(
      acceptSecurityBaseline(
        accepting({
          realm: frodo.utils.constants.DEFAULT_REALM_KEY,
          check: 'authn.lockout-disabled',
        })
      )
    ).resolves.toBe(true);
    expect(acceptSpy.mock.calls[2][1].realm).toBeUndefined();
  });

  test('a refusal of the library is shown, and the baseline stays as it was', async () => {
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    const before = readFileSync(options().baseline, 'utf8');
    for (const message of [
      'Expiry date 2020-01-01 is in the past',
      'Check authn.lockout-disabled has findings in more than one realm: name the realm',
    ]) {
      acceptSpy?.mockRestore();
      acceptSpy = jest
        .spyOn(frodo.security.baseline, 'accept')
        .mockImplementation(() => {
          throw new FrodoError(message);
        });
      clear();
      await expect(
        acceptSecurityBaseline(
          accepting({
            realm: undefined,
            check: 'authn.lockout-disabled',
            expires: '2020-01-01',
          })
        )
      ).resolves.toBe(false);
      expect(stderr()).toContain(`Error accepting security finding`);
      expect(stderr()).toContain(message);
      expect(readFileSync(options().baseline, 'utf8')).toBe(before);
    }
  });
});

describe('what the summary of a run says about --allow-failures', () => {
  const clean = () => ({ accountlockout: { loginFailureLockoutMode: true } });
  const STAYS_ZERO =
    'The exit code stays 0 because --allow-failures was given.';

  test('says that the exit code stays 0 when it does: a realm failed, another was scanned and nothing else is wrong', async () => {
    scanThrowsOn([1]);
    await expect(
      scanSecurity(everyRealm({ allowFailures: true, readSource: clean }))
    ).resolves.toBe(0);
    expect(count(stderr(), /The exit code stays 0/g)).toBe(1);
    expect(stderr()).toContain(STAYS_ZERO);
  });

  test('does not say it when no realm was scanned: that run exits 2, and the one sentence says why the option does not apply', async () => {
    scanThrowsOn([1, 2]);
    await expect(
      scanSecurity(everyRealm({ allowFailures: true }))
    ).resolves.toBe(2);
    expect(stderr()).not.toContain('The exit code stays 0');
    expect(stderr()).toContain('2 of 2 realms failed');
    expect(stderr()).toContain(
      'No realm was scanned; security coverage is incomplete. --allow-failures does not apply to that: the exit code is 2.'
    );
    clear();
    // without the option the sentence about the option has no place
    scanThrowsOn([1, 2]);
    await expect(scanSecurity(everyRealm())).resolves.toBe(1);
    expect(stderr()).not.toContain('--allow-failures');
  });

  test('does not say it when a finding or an unreadable source of the realm that was scanned decides the exit code', async () => {
    scanThrowsOn([1]);
    await expect(
      scanSecurity(everyRealm({ allowFailures: true }))
    ).resolves.toBe(1);
    expect(stderr()).toContain('1 of 2 realms failed');
    expect(stderr()).not.toContain('The exit code stays 0');
    clear();
    scanSpy?.mockRestore();
    scanSpy = jest
      .spyOn(frodo.security, 'scan')
      .mockImplementation(async (scanOptions) => {
        if (scanOptions.realm === '/alpha') throw new FrodoError('synthetic');
        return withUnreadableSource(await realScan(scanOptions));
      });
    await expect(
      scanSecurity(everyRealm({ allowFailures: true, readSource: clean }))
    ).resolves.toBe(2);
    expect(stderr()).toContain('1 of 2 realms failed');
    expect(stderr()).not.toContain('The exit code stays 0');
  });
});

describe('--json holds one JSON document, whatever happened', () => {
  const empty = { realm: undefined, readRealms: async () => [] };
  const failing = {
    realm: undefined,
    readRealms: async () => {
      throw new Error('synthetic realm listing failure');
    },
  };
  const json = { json: true };

  test('a run over every realm prints an array of the reports of the realms that were scanned, and [] when there are none', async () => {
    // the realm list cannot be read
    await expect(
      scanSecurity({ ...options(), ...failing, ...json })
    ).resolves.toBe(1);
    expect(JSON.parse(stdout())).toEqual([]);
    clear();
    // the realm list is empty
    await expect(
      scanSecurity({ ...options(), ...empty, ...json })
    ).resolves.toBe(2);
    expect(JSON.parse(stdout())).toEqual([]);
    clear();
    // every realm failed
    scanThrowsOn([1, 2]);
    await expect(
      scanSecurity(everyRealm({ ...json, allowFailures: true }))
    ).resolves.toBe(2);
    expect(JSON.parse(stdout())).toEqual([]);
    clear();
    // a bad --checks value
    await expect(
      scanSecurity(everyRealm({ ...json, checks: ['nope.nothing'] }))
    ).resolves.toBe(1);
    expect(JSON.parse(stdout())).toEqual([]);
    clear();
    // one of two realms failed
    scanThrowsOn([1]);
    await scanSecurity(everyRealm({ ...json, allowFailures: true }));
    expect(JSON.parse(stdout())).toHaveLength(1);
  });

  test('a baseline diff of every realm says the same', async () => {
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    for (const [change, exitCode] of [
      [failing, 1],
      [empty, 2],
    ]) {
      clear();
      await expect(
        diffSecurityBaseline({ ...everyRealm(), ...change, ...json })
      ).resolves.toBe(exitCode);
      expect(JSON.parse(stdout())).toEqual([]);
    }
    clear();
    // every realm failed (a diff has no --allow-failures)
    scanThrowsOn([1, 2]);
    await expect(diffSecurityBaseline(everyRealm(json))).resolves.toBe(1);
    expect(JSON.parse(stdout())).toEqual([]);
  });

  test('a run for the one realm that is named prints that report, and nothing when the realm could not be scanned', async () => {
    await scanSecurity({ ...options(), ...json });
    expect(JSON.parse(stdout()).environment.realms).toEqual(['/alpha']);
    clear();
    scanThrowsOn([1]);
    await expect(scanSecurity({ ...options(), ...json })).resolves.toBe(1);
    expect(stdout()).toBe('');
  });
});

describe('a baseline that the library refuses', () => {
  const asked = [];
  const run = (extra = {}) =>
    everyRealm({
      readRealms: async () => (asked.push('realms'), realmList),
      readSource: (name) => (asked.push(name), source(name)),
      ...extra,
    });
  const MESSAGE = 'has the status "bogus"';

  beforeEach(async () => {
    asked.length = 0;
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    const baseline = readBaselineFile();
    const [id] = Object.keys(baseline.findings);
    baseline.findings[id].status = 'bogus';
    writeFileSync(options().baseline, JSON.stringify(baseline));
    clear();
  });

  test('is an error of the command, not of a realm: said once, before any realm is looked at, exit 2 even with --allow-failures', async () => {
    for (const allowFailures of [false, true]) {
      clear();
      await expect(scanSecurity(run({ allowFailures }))).resolves.toBe(2);
      expect(count(stderr(), new RegExp(MESSAGE, 'g'))).toBe(1);
      expect(stderr()).toContain(
        `Baseline file ${options().baseline} cannot be used`
      );
      expect(stderr()).not.toContain('realms failed');
    }
    clear();
    await expect(scanSecurity(run({ json: true }))).resolves.toBe(2);
    expect(count(stderr(), new RegExp(MESSAGE, 'g'))).toBe(1);
    expect(asked).toEqual([]);
  });

  test('is the same error of the command for diff, describe, update and accept', async () => {
    await expect(diffSecurityBaseline(run())).resolves.toBe(2);
    expect(count(stderr(), new RegExp(MESSAGE, 'g'))).toBe(1);
    clear();
    await expect(
      describeSecurityFinding({ ...run(), findingId: 'SEC-ATH-B2116112' })
    ).resolves.toBe(false);
    expect(count(stderr(), new RegExp(MESSAGE, 'g'))).toBe(1);
    clear();
    await expect(updateSecurityBaseline(run())).resolves.toBe(false);
    expect(count(stderr(), new RegExp(MESSAGE, 'g'))).toBe(1);
    expect(asked).toEqual([]);
  });
});

describe('a baseline that was named and does not exist', () => {
  const NOT_FOUND = /No baseline at nope\.json: every finding is new/g;

  test('scan and describe say so once, on stderr, and go on with every finding new', async () => {
    await expect(
      scanSecurity({ ...options(), baseline: 'nope.json', json: true })
    ).resolves.toBe(1);
    expect(count(stderr(), NOT_FOUND)).toBe(1);
    const [finding] = JSON.parse(stdout()).findings;
    expect(finding.status).toBe('new');
    clear();
    await expect(
      describeSecurityFinding({
        ...options(),
        baseline: 'nope.json',
        // the id is read from the scan: how the library makes it is the library's business
        findingId: finding.id,
      })
    ).resolves.toBe(true);
    expect(count(stderr(), NOT_FOUND)).toBe(1);
    clear();
    // a run over every realm says it once, not once for each realm
    await expect(
      scanSecurity(everyRealm({ baseline: 'nope.json' }))
    ).resolves.toBe(1);
    expect(count(stderr(), NOT_FOUND)).toBe(1);
  });

  test('says nothing when the baseline was not named: the first scan of a host has none', async () => {
    state.setDirectory(work);
    await expect(
      scanSecurity({ ...options(), baseline: undefined })
    ).resolves.toBe(1);
    expect(stderr()).not.toContain('No baseline');
  });

  test('is an error for update, diff and accept', async () => {
    await expect(
      updateSecurityBaseline({ ...options(), baseline: 'nope.json' })
    ).resolves.toBe(false);
    await expect(
      diffSecurityBaseline({ ...options(), baseline: 'nope.json' })
    ).resolves.toBe(1);
    await expect(
      acceptSecurityBaseline({
        ...options(),
        baseline: 'nope.json',
        findingId: 'SEC-ATH-B2116112',
        reason: 'r',
        owner: 'o',
      })
    ).resolves.toBe(false);
    expect(count(stderr(), /Baseline does not exist: nope\.json/g)).toBe(3);
    expect(stderr()).not.toContain('No baseline at');
  });
});

describe('a --checks or --families value that no check has', () => {
  test('is said once, before any realm is looked at, and ends the run with exit 1 whatever --allow-failures says', async () => {
    const asked = [];
    const run = (extra) =>
      everyRealm({
        readRealms: async () => (asked.push('realms'), realmList),
        readSource: (name) => (asked.push(name), source(name)),
        ...extra,
      });
    for (const allowFailures of [false, true]) {
      clear();
      await expect(
        scanSecurity(run({ checks: ['nope.nothing'], allowFailures }))
      ).resolves.toBe(1);
      expect(
        count(stderr(), /Unknown security check or family: nope\.nothing/g)
      ).toBe(1);
      expect(stderr()).not.toContain('The exit code stays 0');
      expect(stderr()).not.toContain('No realm was scanned');
    }
    clear();
    await expect(
      scanSecurity(run({ checks: undefined, families: ['NOPE'] }))
    ).resolves.toBe(1);
    expect(count(stderr(), /Unknown security check or family: NOPE/g)).toBe(1);
    expect(asked).toEqual([]);
    clear();
    // a check that exists is no problem, and neither is its family in any spelling
    await expect(
      scanSecurity(
        run({ checks: ['authn.lockout-disabled'], families: ['ath'] })
      )
    ).resolves.toBe(1);
    expect(stderr()).not.toContain('Unknown security check');
  });

  test('a runtime that lacks the newest checks leaves them not loaded, and the family name is then left to the library, realm by realm', async () => {
    const old = { lib: '5.0.0-71' };
    const loaded = frodo.security.checks.load({ versions: old });
    expect(loaded.checks).toHaveLength(13);
    expect(loaded.notLoaded).toHaveLength(9);
    expect(
      loaded.notLoaded.every(
        (entry) => entry.reason === 'needs frodo-lib >= 5.0.0-72'
      )
    ).toBe(true);
    const asked = [];
    const run = (versions) =>
      everyRealm({
        readRealms: async () => (asked.push('realms'), realmList),
        readSource: (name) => (asked.push(name), source(name)),
        checks: undefined,
        families: ['NOPE'],
        versions,
      });
    // with checks that are not loaded the pre-check of the family is skipped, so the realms are read
    await expect(scanSecurity(run(old))).resolves.toBe(1);
    expect(asked).toEqual(['realms']);
    expect(
      count(stderr(), /Unknown security check or family: NOPE/g)
    ).toBeGreaterThan(1);
    expect(stderr()).toContain('2 of 2 realms failed');
    // the same run with the whole catalogue loaded is refused once, before any realm is looked at
    clear();
    asked.length = 0;
    await expect(scanSecurity(run({ lib: RUNTIME_LIB }))).resolves.toBe(1);
    expect(asked).toEqual([]);
    expect(count(stderr(), /Unknown security check or family: NOPE/g)).toBe(1);
    expect(stderr()).not.toContain('realms failed');
  });
});

describe('the risk filter leaves no heading without a line under it', () => {
  const mixed = (name) =>
    name === 'session-service' ? { maxIdleTime: 30 } : source(name);
  const bothChecks = {
    checks: ['authn.lockout-disabled', 'session.idle-timeout-long'],
    readSource: mixed,
  };

  test('a check whose findings are all below the risk has no heading and no guides; its findings stay in the counts', async () => {
    await expect(scanSecurity({ ...options(), ...bothChecks })).resolves.toBe(
      1
    );
    const all = stdout();
    expect(all).toContain(
      'Account lockout disabled (authn.lockout-disabled) — 1 finding'
    );
    const idleHeading = all
      .split('\n')
      .find((line) => /session/i.test(line) && /finding/.test(line));
    expect(idleHeading).toBeDefined();
    clear();
    await expect(
      scanSecurity({
        ...options(),
        ...bothChecks,
        risk: 'high',
        references: true,
      })
    ).resolves.toBe(1);
    const shown = stdout();
    expect(shown).toContain(
      'Account lockout disabled (authn.lockout-disabled) — 1 finding'
    );
    expect(shown).toContain('[HIGH/new]');
    expect(shown).not.toContain(idleHeading);
    expect(shown).toContain('Outcome: 2 finding(s), 2 new');
    // the one group that is left has its guides: one block, not two
    expect(count(shown, /Guides:/g)).toBe(1);
  });

  test('with a risk that hides every finding no heading is left at all', async () => {
    await expect(
      scanSecurity({ ...options(), risk: 'critical', references: true })
    ).resolves.toBe(1);
    expect(stdout()).not.toContain('Account lockout disabled');
    expect(stdout()).not.toContain('Guides:');
    expect(stdout()).toContain('Outcome: 1 finding(s), 1 new');
  });
});

describe('the overall line and the coverage line of a scan', () => {
  const clean = () => ({ accountlockout: { loginFailureLockoutMode: true } });

  test('the overall line counts the realms whose coverage is incomplete (exit code 2), not the realms with a finding', async () => {
    let turn = 0;
    libraryReports((report) =>
      ++turn === 1 ? withUnreadableSource(report) : report
    );
    await expect(scanSecurity(everyRealm({ readSource: clean }))).resolves.toBe(
      2
    );
    expect(stderr()).toContain('incomplete coverage: 1 realm(s)');
    clear();
    libraryReports((report) => report);
    await expect(scanSecurity(everyRealm())).resolves.toBe(1);
    expect(stdout()).toContain('incomplete coverage: 0 realm(s)');
  });

  test('the coverage line goes to stderr when the coverage is incomplete, so that it is seen when stdout is a file, and to stdout when it is complete', async () => {
    libraryReports(withUnreadableSource);
    await expect(scanSecurity(options())).resolves.toBe(2);
    expect(stderr()).toContain('Coverage: 1 checks run');
    expect(stdout()).not.toContain('Coverage:');
    clear();
    libraryReports((report) => report);
    await expect(scanSecurity(options())).resolves.toBe(1);
    expect(stdout()).toContain('Coverage: 1 checks run');
    expect(stderr()).not.toContain('Coverage:');
  });

  test('a baseline diff of one named realm prints no overall result, of every realm it does', async () => {
    await expect(createSecurityBaseline(everyRealm())).resolves.toBe(true);
    clear();
    await expect(
      diffSecurityBaseline(everyRealm({ realm: 'bravo' }))
    ).resolves.toBe(0);
    expect(stdout()).toContain('Security scan: /bravo');
    expect(stdout()).not.toContain('Overall scan result');
    clear();
    await expect(diffSecurityBaseline(everyRealm())).resolves.toBe(0);
    expect(count(stdout(), /Overall scan result/g)).toBe(1);
  });
});

describe('the verbs that read only local files say each thing once', () => {
  const customLayer = (extra = {}) => ({
    schema: 1,
    catalogue: 'acme',
    namespace: 'acme',
    checks: [
      {
        id: 'acme.lockout-count',
        family: 'XAT',
        title: 'Lockout count is high',
        name: 'Lockout count',
        risk: 'low',
        explanation: 'The count of failures before a lockout is high.',
        riskRationale: 'A high count lets an attacker try many passwords.',
        requires: { lib: '5.0.0-71' },
        applies: { deployments: ['cloud', 'forgeops', 'classic'] },
        read: 'authn-settings',
        evaluate: {
          type: 'property',
          path: 'accountlockout.loginFailureCount',
          op: 'gt',
          value: 20,
        },
        subject: { type: 'authn-settings', id: '{realm}' },
        evidence: ['accountlockout.loginFailureCount'],
        mitigation: [
          {
            level: 1,
            strategy: 'automatic',
            summary: 'Lower the count.',
            reversible: true,
            manual: { console: 'Realm > Authentication > Settings' },
            preconditions: [],
            script: [
              { op: 'set', path: 'accountlockout.loginFailureCount', to: 5 },
            ],
          },
        ],
        tests: [
          {
            name: 'a high count is a finding',
            data: { accountlockout: { loginFailureCount: 30 } },
            expect: 'finding',
          },
          {
            name: 'a low count is clean',
            data: { accountlockout: { loginFailureCount: 5 } },
            expect: 'none',
          },
        ],
      },
    ],
    ...extra,
  });
  const writeLayer = (extra) => {
    const file = join(work, 'custom-layer.json');
    writeFileSync(file, JSON.stringify(customLayer(extra)));
    return file;
  };
  const local = { config: undefined, versions: { lib: '5.0.0-71' } };

  test('check validate accepts a layer that declares allowAutomatic, and refuses the same layer without it, naming the problem once', async () => {
    local.config = missingConfig;
    await expect(
      validateSecurityChecks([writeLayer({ allowAutomatic: true })], local)
    ).resolves.toBe(0);
    expect(stdout()).toMatch(
      /^(\d+)\/\1 inline tests passed; 0 definition problems$/m
    );
    expect(stderr()).not.toContain('allowAutomatic');
    clear();
    await expect(
      validateSecurityChecks([writeLayer({ allowAutomatic: false })], local)
    ).resolves.toBe(1);
    const problem =
      'acme.lockout-count: custom automatic mitigations require allowAutomatic on the layer';
    expect(count(stderr(), new RegExp(problem, 'g'))).toBe(1);
    expect(stdout()).toContain('1 definition problems');
  });

  test('check validate says a definition that was not loaded once', async () => {
    local.config = missingConfig;
    const layer = writeLayer({ allowAutomatic: true });
    await expect(
      validateSecurityChecks([layer], {
        ...local,
        versions: { lib: '5.0.0-70' },
      })
    ).resolves.toBe(0);
    expect(count(stderr(), /acme\.lockout-count/g)).toBe(1);
  });

  test('check status warns about a custom layer, unless the configuration silences the warning', async () => {
    const layer = writeLayer({ allowAutomatic: true });
    await expect(
      statusSecurityChecks({
        ...local,
        config: missingConfig,
        catalogue: [layer],
      })
    ).resolves.toBe(true);
    expect(count(stderr(), /WARNING custom layer acme is in use/g)).toBe(1);
    clear();
    const config = join(work, 'config.json');
    writeFileSync(config, JSON.stringify({ customLayerWarnings: false }));
    await expect(
      statusSecurityChecks({ ...local, config, catalogue: [layer] })
    ).resolves.toBe(true);
    expect(stderr()).not.toContain('WARNING custom layer');
    expect(stdout()).toContain('acme (custom)');
  });
});

describe('the heading of a group of findings shows the id of its check', () => {
  const heading =
    'Account lockout disabled (authn.lockout-disabled) — 1 finding';
  const row =
    /^ {2}SEC-ATH-[0-9A-F]{8} \[HIGH\/new\] Account lockout is not enabled for the realm$/;
  const lines = () => stdout().split('\n');
  /** The heading lines of the output: the lines that are not indented and end in a count of findings. */
  const headings = () =>
    lines().filter((line) => /^\S.* — \d+ findings?$/.test(line));

  /** A custom layer with one check that has no name: its findings carry no name. */
  const nameless = () => {
    const file = join(work, 'nameless-layer.json');
    writeFileSync(
      file,
      JSON.stringify({
        schema: 1,
        catalogue: 'nameless',
        namespace: 'acme',
        checks: [
          {
            id: 'acme.lockout-disabled',
            family: 'XAT',
            title: 'Custom lockout check',
            risk: 'low',
            requires: { lib: '5.0.0-71' },
            applies: { deployments: ['cloud'] },
            read: 'authn-settings',
            evaluate: {
              type: 'property',
              path: 'accountlockout.loginFailureLockoutMode',
              op: 'eq',
              value: false,
            },
            subject: { type: 'authn-settings', id: '{realm}' },
            evidence: ['accountlockout.loginFailureLockoutMode'],
            mitigation: [
              {
                level: 1,
                strategy: 'manual',
                summary: 'Enable lockout manually after review.',
                script: [],
                reversible: true,
                manual: { console: 'Realm > Authentication > Settings' },
              },
            ],
            tests: [
              {
                name: 'lockout off is a finding',
                data: { accountlockout: { loginFailureLockoutMode: false } },
                expect: 'finding',
              },
            ],
          },
        ],
      })
    );
    return file;
  };

  /** Makes the library report the check of the one finding with the given id and name, as a customer layer could define them. */
  const asCheck = (check, name) =>
    libraryReports((report) => ({
      ...report,
      findings: report.findings.map((finding) => ({
        ...finding,
        check,
        name,
      })),
    }));

  test('a scan names the check and its id in the heading, and the row under it is as it was', async () => {
    await expect(scanSecurity(options())).resolves.toBe(1);
    expect(headings()).toEqual([heading]);
    const at = lines().indexOf(heading);
    expect(at).toBeGreaterThan(-1);
    expect(lines()[at + 1]).toMatch(row);
  });

  test('a baseline diff prints the same heading as the scan, for a known finding', async () => {
    await expect(scanSecurity(options())).resolves.toBe(1);
    const scanned = headings();
    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    clear();
    await expect(diffSecurityBaseline(options())).resolves.toBe(0);
    expect(headings()).toEqual(scanned);
    expect(headings()).toEqual([heading]);
    const at = lines().indexOf(heading);
    expect(lines()[at + 1]).toMatch(
      /^ {2}SEC-ATH-[0-9A-F]{8} \[HIGH\/known\] /
    );
  });

  test('a scan of every realm shows the id in the heading of each realm', async () => {
    await expect(scanSecurity(everyRealm())).resolves.toBe(1);
    expect(headings()).toEqual([heading, heading]);
    expect(count(stdout(), /\(authn\.lockout-disabled\)/g)).toBe(2);
  });

  test('a heading counts the findings of the check: 2 findings', async () => {
    libraryReports((report) => ({
      ...report,
      findings: [
        ...report.findings,
        { ...report.findings[0], id: 'SEC-ATH-00000000' },
      ],
    }));
    await expect(scanSecurity(options())).resolves.toBe(1);
    expect(headings()).toEqual([
      'Account lockout disabled (authn.lockout-disabled) — 2 findings',
    ]);
  });

  test('the risk filter and the references keep the heading with the id of the checks that are shown', async () => {
    await expect(
      scanSecurity({
        ...options(),
        checks: ['authn.lockout-disabled', 'session.idle-timeout-long'],
        readSource: (name) =>
          name === 'session-service' ? { maxIdleTime: 30 } : source(name),
        risk: 'high',
        references: true,
      })
    ).resolves.toBe(1);
    expect(headings()).toEqual([heading]);
    expect(stdout()).not.toContain('(session.idle-timeout-long)');
  });

  test('the json of a scan and of a diff carries the id of the check of each finding, and no heading', async () => {
    await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(1);
    const scanned = JSON.parse(stdout());
    expect(scanned.findings.map((finding) => finding.check)).toEqual([
      'authn.lockout-disabled',
    ]);
    expect(stdout()).not.toContain(' — 1 finding');
    expect(scanned.findings[0].id).toMatch(/^SEC-ATH-[0-9A-F]{8}$/);
    await expect(createSecurityBaseline(options())).resolves.toBe(true);
    clear();
    await expect(
      diffSecurityBaseline({ ...options(), json: true })
    ).resolves.toBe(0);
    const diffed = JSON.parse(stdout());
    expect(diffed.findings.map((finding) => finding.check)).toEqual([
      'authn.lockout-disabled',
    ]);
    expect(stdout()).not.toContain(' — 1 finding');
  });

  test('a describe of a finding names its check, as before', async () => {
    await scanSecurity({ ...options(), json: true });
    const id = JSON.parse(stdout()).findings[0].id;
    clear();
    await expect(
      describeSecurityFinding({ ...options(), findingId: id })
    ).resolves.toBe(true);
    expect(lines()).toContain('Check: authn.lockout-disabled');
  });

  test('a check without a name is shown by its id alone, once', async () => {
    await expect(
      scanSecurity({
        ...options(),
        catalogue: [nameless()],
        checks: ['acme.lockout-disabled'],
      })
    ).resolves.toBe(0);
    expect(headings()).toEqual(['acme.lockout-disabled — 1 finding']);
    expect(stdout()).not.toContain('(acme.lockout-disabled)');
  });

  test.each([
    ['a name that is blank', '  '],
    ['a name that is the id', 'authn.lockout-disabled'],
    ['no name at all', undefined],
  ])('%s gives the id alone, once', async (_title, name) => {
    asCheck('authn.lockout-disabled', name);
    await expect(scanSecurity(options())).resolves.toBe(1);
    expect(headings()).toEqual(['authn.lockout-disabled — 1 finding']);
  });

  test('an id and a name from a customer layer that hold control characters cannot break the heading or write to the terminal', async () => {
    asCheck(
      'acme.bad\u001b[31mred\nSEC-ATH-DEADBEEF [LOW/new] injected',
      'Name\u001b]0;title\u0007\r\nnext \u202eline'
    );
    await expect(scanSecurity(options())).resolves.toBe(1);
    const out = stdout();
    // no escape, no bell, no carriage return and no right-to-left override reaches the terminal as it is
    expect(out).not.toMatch(/[\u0007\r\u202e]/);
    expect(out.replace(/\u001b\[[0-9;]*m/g, '')).not.toContain('\u001b');
    // the heading is one line, with the characters written out, and the injected row is not a line of its own
    expect(headings()).toEqual([
      'Name\\u001b]0;title\\u0007\\u000d\\u000anext \\u202eline (acme.bad\\u001b[31mred\\u000aSEC-ATH-DEADBEEF [LOW/new] injected) — 1 finding',
    ]);
    expect(lines().filter((line) => line.includes('injected'))).toHaveLength(1);
    expect(lines().filter((line) => row.test(line))).toHaveLength(1);
  });
});
