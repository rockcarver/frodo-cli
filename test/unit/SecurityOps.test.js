import { jest } from '@jest/globals';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { state } from '@rockcarver/frodo-lib';
import {
  acceptSecurityBaseline,
  createSecurityBaseline,
  describeSecurityFinding,
  describeSecurityCheck,
  listSecurityChecks,
  scanSecurity,
  updateSecurityBaseline,
  validateSecurityChecks,
} from '../../src/ops/SecurityOps.ts';

let work;
let logSpy;
let errorSpy;
let previousVersion;
let missingConfig;
let previousDirectory;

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
  versions: { lib: '5.0.0-71' },
  baseline: join(work, 'baseline.json'),
  config: missingConfig,
  checks: ['authn.lockout-disabled'],
  readSource: source,
});

const stdout = () => logSpy.mock.calls.map((call) => call[0]).join('\n');
const stderr = () => errorSpy.mock.calls.map((call) => call[0]).join('\n');

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'frodo-security-cli-'));
  missingConfig = join(work, 'missing-config.json');
  previousVersion = state.getFrodoVersion();
  previousDirectory = state.getDirectory();
  state.setDirectory('');
  state.setFrodoVersion('v5.0.0-70 [test-node]');
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  state.setHost('https://example.invalid/am');
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  state.setFrodoVersion(previousVersion);
  state.setDirectory(previousDirectory);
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
  expect(report.tool.lib).toBe('5.0.0-70');
  expect(report.catalogue.notLoaded).toHaveLength(13);
  expect(report.catalogue.notLoaded[0].reason).toBe(
    'needs frodo-lib >= 5.0.0-71'
  );
});

test('text reports lead with realm, outcome, coverage, severity, and one describe hint', async () => {
  await expect(scanSecurity(options())).resolves.toBe(1);
  const output = stdout();
  expect(output.indexOf('Security scan: /alpha')).toBeLessThan(
    output.indexOf('Account lockout disabled — 1 finding')
  );
  expect(output).not.toContain('Check: authn.lockout-disabled');
  expect(output).not.toContain('Impact:');
  expect(output).not.toContain('Severity:');
  expect(output).not.toContain(
    'Learn: frodo security checks describe authn.lockout-disabled'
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
  expect(created.findings[Object.keys(created.findings)[0]].status).toBe('open');
  expect(readFileSync(options().baseline, 'utf8')).not.toContain(
    'fake-secret-must-not-leak'
  );

  logSpy.mockClear();
  await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(0);
  expect(JSON.parse(stdout()).findings[0].status).toBe('known');
  await expect(updateSecurityBaseline({ ...options(), prune: true })).resolves.toBe(
    true
  );

  const id = Object.keys(created.findings)[0];
  await expect(
    acceptSecurityBaseline({
      ...options(),
      id,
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
          mitigation: {
            strategy: 'manual',
            summary: 'Enable lockout manually after review.',
            script: [],
            reversible: true,
            manual: { console: 'Realm > Authentication > Settings' },
          },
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
  expect(report.findings[0].mitigation.warning).toContain('Custom mitigation');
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
  writeFileSync(join(defaultLayer, 'standalone.json'), JSON.stringify(standalone));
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
  expect(report.tool.cli).toBe('5.0.0-38');
});

test('relative reads and writes honor the configured working directory', async () => {
  state.setDirectory(work);
  writeFileSync(join(work, 'policy.json'), JSON.stringify({}));
  await expect(
    createSecurityBaseline({ ...options(), policy: 'policy.json', baseline: 'relative.json' })
  ).resolves.toBe(true);
  expect(existsSync(join(work, 'relative.json'))).toBe(true);
  logSpy.mockClear();
  await expect(
    scanSecurity({ ...options(), policy: 'policy.json', baseline: 'relative.json', json: true })
  ).resolves.toBe(0);
  expect(JSON.parse(stdout()).environment.realms).toEqual(['/alpha']);
});

test('the default policy file is loaded from the security directory', async () => {
  state.setDirectory(work);
  const directory = join(work, '.frodo', 'security-scan');
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'policy.json'),
    JSON.stringify({ session: { maxIdleMinutes: 1 } })
  );
  const result = await scanSecurity({
    ...options(),
    checks: ['session.idle-timeout-long'],
    readSource: () => ({ maxIdleTime: 30 }),
    json: true,
  });
  expect(result).toBe(0);
  expect(JSON.parse(stdout()).findings).toHaveLength(1);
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
  let calls = 0;
  const run = (allowFailures, secondRealmUnreadable) =>
    scanSecurity({
      ...options(),
      realm: undefined,
      allowFailures,
      readRealms: async () => [
        { name: 'alpha', parentPath: '/' },
        { name: 'bravo', parentPath: '/' },
      ],
      readSource: () => {
        calls++;
        if (calls === 1)
          return {
            get accountlockout() {
              throw new Error('synthetic alpha failure');
            },
          };
        if (secondRealmUnreadable) throw new Error('synthetic bravo outage');
        return {
          accountlockout: {
            loginFailureLockoutMode: true,
            loginFailureCount: 5,
          },
        };
      },
    });

  await expect(run(false, true)).resolves.toBe(1);
  expect(calls).toBe(2);
  expect(stderr()).toMatch(/- \/alpha: synthetic alpha failure/);

  logSpy.mockClear();
  errorSpy.mockClear();
  calls = 0;
  await expect(run(true, true)).resolves.toBe(2);
  expect(calls).toBe(2);
  expect(stderr()).toMatch(/- \/alpha: synthetic alpha failure/);

  calls = 0;
  await expect(run(true, false)).resolves.toBe(0);
  expect(calls).toBe(2);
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

test('empty and failed realm discovery return explicit nonzero outcomes', async () => {
  await expect(
    scanSecurity({ ...options(), realm: undefined, readRealms: async () => [] })
  ).resolves.toBe(2);
  expect(stderr()).toContain('security coverage is incomplete');
  await expect(
    scanSecurity({
      ...options(),
      realm: undefined,
      readRealms: async () => {
        throw new Error('synthetic realm listing failure');
      },
    })
  ).resolves.toBe(1);
  expect(stderr()).toContain('synthetic realm listing failure');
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
  baseline.policySha256 = '0'.repeat(64);
  baseline.tool.catalogue.layers[0].sha256 = '1'.repeat(64);
  writeFileSync(options().baseline, JSON.stringify(baseline));
  logSpy.mockClear();
  const { diffSecurityBaseline } = await import('../../src/ops/SecurityOps.ts');
  await expect(diffSecurityBaseline({ ...options(), json: true })).resolves.toBe(0);
  expect(JSON.parse(stdout()).metadataChanges).toEqual([
    'catalogue layer 2026-12-08',
    'policy',
  ]);
});

test('local list and validation use the unreleased catalogue only in the test state', async () => {
  await expect(listSecurityChecks({ config: missingConfig, json: true, versions: { lib: '5.0.0-71' } })).resolves.toBe(
    true
  );
  expect(JSON.parse(stdout()).checks).toHaveLength(13);
  logSpy.mockClear();
  await expect(validateSecurityChecks([], { config: missingConfig, json: true, versions: { lib: '5.0.0-71' } })).resolves.toBe(
    0
  );
  const result = JSON.parse(stdout());
  expect(result.testResults).toHaveLength(23);
  expect(result.ok).toBe(true);
});
