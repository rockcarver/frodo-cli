import cp from 'node:child_process';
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
  mitigateCommand,
  scanSecurity,
  statusSecurityChecks,
  updateSecurityBaseline,
  validateSecurityChecks,
} from '../../src/ops/SecurityOps.ts';
import {
  describeSecurityProfile,
  listSecurityProfiles,
} from '../../src/ops/SecurityProfileOps.ts';

const packageJson = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
);

/**
 * The runtime version a test gives the library when the whole catalogue must load. The checks of
 * https://github.com/rockcarver/frodo-lib/pull/1494, https://github.com/rockcarver/frodo-lib/pull/1504 and
 * https://github.com/rockcarver/frodo-lib/pull/1507 need frodo-lib 5.0.0-98; a runtime of 5.0.0-72 loads the
 * twenty-three checks of before them.
 */
const RUNTIME_LIB = '5.0.0-98';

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

/**
 * The rows of a printed document as `[label, lines of its value]`. A line with an empty label continues the row
 * above it. The width of the label column is not part of what a test asks: it depends on every label of the document.
 */
const rowsOf = (text) => {
  const rows = [];
  for (const line of text.split('\n')) {
    const bar = line.indexOf('│');
    if (bar < 0) continue;
    const label = line.slice(0, bar).trim();
    const value = line.slice(bar + 1);
    if (label === '' && rows.length > 0) rows[rows.length - 1][1].push(value);
    else rows.push([label, [value]]);
  }
  return rows;
};

/** The value of the first row with this label, its lines joined with a space; undefined when there is no such row. */
const valueOf = (text, label) =>
  rowsOf(text)
    .find(([name]) => name === label)?.[1]
    .join(' ');

/** The row that follows the first row with this label, as `[label, lines of its value]`. */
const rowAfter = (text, label) => {
  const rows = rowsOf(text);
  return rows[rows.findIndex(([name]) => name === label) + 1];
};

/** The lines from a section title to the blank line that ends the section, as text; undefined when there is none. */
const sectionOf = (text, title) => {
  const lines = text.split('\n');
  const start = lines.indexOf(title);
  if (start < 0) return undefined;
  const end = lines.indexOf('', start);
  return lines.slice(start + 1, end < 0 ? lines.length : end).join('\n');
};

/** The rows of a section, as `rowsOf` gives them. */
const sectionRows = (text, title) => rowsOf(sectionOf(text, title) ?? '');

/** The titles of the sections of a printed document that are mitigations, in the order they are printed. */
const mitigationTitles = (text) =>
  text.split('\n').filter((line) => /^Mitigation( \(.*\))?$/.test(line));

/**
 * Runs a describe as a terminal of this width (a number) or as stdout that is not a terminal (undefined), and puts the
 * terminal back. The layout wraps only for a terminal that says its width.
 */
const asTerminal = async (columns, run) => {
  const saved = {
    isTTY: Object.getOwnPropertyDescriptor(process.stdout, 'isTTY'),
    columns: Object.getOwnPropertyDescriptor(process.stdout, 'columns'),
  };
  process.stdout.isTTY = columns !== undefined;
  if (columns === undefined) delete process.stdout.columns;
  else
    Object.defineProperty(process.stdout, 'columns', {
      value: columns,
      configurable: true,
      writable: true,
    });
  try {
    return await run();
  } finally {
    if (saved.isTTY)
      Object.defineProperty(process.stdout, 'isTTY', saved.isTTY);
    else delete process.stdout.isTTY;
    if (saved.columns)
      Object.defineProperty(process.stdout, 'columns', saved.columns);
    else delete process.stdout.columns;
  }
};

const realmList = [
  { name: 'alpha', parentPath: '/' },
  { name: 'bravo', parentPath: '/' },
];

const realScan = frodo.security.scan;
const realFind = frodo.security.find;
let scanSpy;
let findSpy;

/** Makes the library answer like the library of the pull request that adds the fields these tests show. */
const libraryReports = (change) => {
  scanSpy?.mockRestore();
  scanSpy = jest
    .spyOn(frodo.security, 'scan')
    .mockImplementation(async (scanOptions) =>
      change(await realScan(scanOptions))
    );
  libraryFinds(change);
};

/**
 * The same for what `describe` asks of a realm, a search for one finding by its id. `asked` is the id that the library
 * searches, when a test prints another one.
 */
const libraryFinds = (change, asked) => {
  findSpy?.mockRestore();
  findSpy = jest
    .spyOn(frodo.security, 'find')
    .mockImplementation(async (id, findOptions) =>
      change(await realFind(asked ?? id, findOptions))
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
  findSpy?.mockRestore();
  findSpy = undefined;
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

test('describe looks the finding up by its id and reads only its source', async () => {
  await expect(scanSecurity({ ...options(), json: true })).resolves.toBe(1);
  const id = JSON.parse(stdout()).findings[0].id;
  const reads = [];
  const scans = jest.spyOn(frodo.security, 'scan');
  const searches = jest.spyOn(frodo.security, 'find');
  await expect(
    describeSecurityFinding({
      ...options(),
      checks: undefined,
      findingId: id,
      readSource: (name) => {
        reads.push(name);
        return source(name);
      },
    })
  ).resolves.toBe(true);
  expect(reads).toEqual(['authn-settings']);
  expect(searches.mock.calls.map(([asked]) => asked)).toEqual([id]);
  // the one scan is of no check, for what a scan says besides its findings
  expect(scans.mock.calls.map(([asked]) => asked.checks)).toEqual([[]]);
  scans.mockRestore();
  searches.mockRestore();
});

test('describe looks at a realm with a scan when a layer is in use and a check cannot be searched by id', async () => {
  const journey = {
    _id: 'Sample',
    enabled: true,
    innerTreeOnly: false,
    transactionalOnly: false,
    noSession: false,
    mustRun: false,
    verdict: 'UNGATED_DEFINITE',
    identitySource: true,
    createsAccount: false,
    sessionBound: false,
    denyReachesSuccess: false,
    callers: 0,
    path: ['Platform Username[ValidatedUsernameNode]outcome'],
    opaqueNodes: 0,
  };
  const run = {
    ...options(),
    checks: ['journey.session-not-gated'],
    readSource: () => [journey],
    // the list of the journeys cannot be read by the search
    listers: {
      journeys: () => {
        throw new Error('synthetic listing failure');
      },
    },
  };
  await expect(scanSecurity({ ...run, json: true })).resolves.toBe(1);
  const id = JSON.parse(stdout()).findings[0].id;
  clear();
  const scans = jest.spyOn(frodo.security, 'scan');
  const layered = {
    ...run,
    catalogue: [writeLevelsLayer()],
    customLayerWarning: false,
  };
  await expect(
    describeSecurityFinding({ ...layered, findingId: id })
  ).resolves.toBe(true);
  expect(stdout().split('\n')[0]).toContain(`${id}: `);
  expect(scans.mock.calls.map(([asked]) => asked.findingIds)).toEqual([
    [id],
    undefined,
  ]);
  // without a layer every check is one of Frodo: what cannot be listed, a scan cannot read either
  clear();
  scans.mockClear();
  await expect(
    describeSecurityFinding({ ...run, findingId: id })
  ).resolves.toBe(false);
  expect(stderr()).toContain(`Finding not found: ${id}`);
  expect(scans.mock.calls.map(([asked]) => asked.findingIds)).toEqual([
    undefined,
  ]);
  scans.mockRestore();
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
  const output = stdout();
  expect(output.split('\n')[0]).toBe(
    `${id}: Account lockout is not enabled for the realm`
  );
  expect(valueOf(output, 'Impact')).toMatch(
    /^This realm does not lock accounts/
  );
  expect(valueOf(output, 'Severity')).toBeDefined();
  // the block names how the mitigation is done, right after the risk, also for a check that has one level
  expect(rowAfter(output, 'Risk')).toEqual(['Mitigation', ['assisted']]);
  // the evidence is a section of its own, and the mitigation another; its keys are too long to be labels,
  // so each is a line of its own with its value below
  expect(sectionOf(output, 'Evidence')).toBe(
    [
      '  accountlockout.loginFailureLockoutMode',
      '    false',
      '  accountlockout.loginFailureCount',
      '    5',
    ].join('\n')
  );
  expect(sectionRows(output, 'Mitigation')[0][0]).toBe('Summary');
  expect(output).not.toContain('Evidence:');
  expect(output).not.toContain('Mitigation:');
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
    expect(mitigationTitles(output)).toEqual(['Mitigation']);
    const rows = sectionRows(output, 'Mitigation');
    expect(rows[0]).toEqual(['Summary', ['Summary of level one.']]);
    expect(rows.map(([label]) => label)).not.toContain('Mitigation');
    expect(output).not.toContain('Mitigation (');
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
        strategy: 'assisted',
        steps: [],
        preconditions: [
          { kind: 'confirm', message: 'Ask the owner of the realm first.' },
        ],
        warning: 'Warning of level two.',
        manual: { console: 'Realm > Authentication > Settings' },
      },
    ]);
    const output = await describeFirstFinding();
    expect(mitigationTitles(output)).toEqual([
      'Mitigation (level 1)',
      'Mitigation (level 2)',
    ]);
    // the block says `assisted` because one level is, and each level says its own
    expect(rowAfter(output, 'Risk')).toEqual(['Mitigation', ['assisted']]);
    expect(sectionRows(output, 'Mitigation (level 1)').slice(0, 2)).toEqual([
      ['Summary', ['Summary of level one.']],
      ['Mitigation', ['manual']],
    ]);
    expect(sectionRows(output, 'Mitigation (level 2)')).toEqual([
      ['Summary', ['Summary of level two.']],
      ['Mitigation', ['assisted']],
      ['Preconditions', ['confirm: Ask the owner of the realm first.']],
      ['In the console', ['Realm > Authentication > Settings']],
    ]);
    // the warning is a warning: it goes to the error stream, outside the document, and says which level it is for
    expect(stderr()).toContain('Warning (level 2): Warning of level two.');
    expect(output).not.toContain('Warning');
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
    expect(mitigationTitles(output)).toEqual([
      'Mitigation (level 1)',
      'Mitigation (level hard-stop)',
    ]);
    // the plan of the library of the check also has its manual route: not what this test asks
    expect(
      sectionRows(output, 'Mitigation (level hard-stop)').slice(0, 3)
    ).toEqual([
      ['Summary', ['Summary of the hard stop.']],
      ['Mitigation', ['manual']],
      ['Preconditions', [`confirm: ${sentence}`]],
    ]);
    expect(output).not.toContain('level 3');
    expect(output).not.toContain('Level 3');
  });

  test('the block says assisted when the hard stop alone is assisted, and each level still says its own', async () => {
    withPlans((plan) => [
      { ...plan, level: 2, strategy: 'manual', steps: [] },
      { ...plan, level: 3, hardStop: true, strategy: 'assisted', steps: [] },
    ]);
    const output = await describeFirstFinding();
    expect(rowAfter(output, 'Risk')).toEqual(['Mitigation', ['assisted']]);
    expect(sectionRows(output, 'Mitigation (level 2)')[1]).toEqual([
      'Mitigation',
      ['manual'],
    ]);
    expect(sectionRows(output, 'Mitigation (level hard-stop)')[1]).toEqual([
      'Mitigation',
      ['assisted'],
    ]);
  });

  test('a single plan of a level above 1 says its level: it is not the default level', async () => {
    withPlans((plan) => [
      {
        ...plan,
        level: 2,
        summary: 'Summary of level two.',
        strategy: 'manual',
        steps: [],
      },
    ]);
    const output = await describeFirstFinding();
    // the first level that the finding has a plan for
    expect(rowAfter(output, 'Risk')).toEqual(['Mitigation', ['manual']]);
    expect(valueOf(output, 'Impact')).toMatch(
      /^This realm does not lock accounts/
    );
    expect(mitigationTitles(output)).toEqual(['Mitigation (level 2)']);
    expect(sectionRows(output, 'Mitigation (level 2)')[0]).toEqual([
      'Summary',
      ['Summary of level two.'],
    ]);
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
    expect(mitigationTitles(output)).toEqual(['Mitigation (level hard-stop)']);
    expect(sectionRows(output, 'Mitigation (level hard-stop)')[0]).toEqual([
      'Summary',
      ['Summary of the hard stop.'],
    ]);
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
    expect(sectionRows(output, 'Mitigation')).toEqual([
      ['Summary', ['Summary of level one.']],
      [
        'Preconditions',
        [
          'confirm: Ask the owner of the realm first.',
          'traffic: Do it outside office hours.',
        ],
      ],
      ['In the console', ['Realm > Authentication > Settings']],
      [
        'Via REST',
        ['PUT /json/realms/root/realms/alpha/realm-config/authentication'],
      ],
    ]);
    // the warning is a warning: it goes to the error stream, outside the document
    expect(stderr()).toContain('Warning: Sessions of the realm end.');
    expect(output).not.toContain('Sessions of the realm end.');
  });

  test('no mitigation line, and the rest of the description, when the finding lists no plan', async () => {
    withPlans(() => []);
    const output = await describeFirstFinding();
    expect(valueOf(output, 'Impact')).toMatch(
      /^This realm does not lock accounts/
    );
    expect(output).not.toContain('Mitigation');
  });
});

/** A check of a customer layer that lists three levels: a manual one, an assisted one, and a manual hard stop. */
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
              strategy: 'assisted',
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

  /** The library loads the levels of the check with these strategies, in the order of the levels. */
  const withStrategies = (strategies) => {
    const load = frodo.security.checks.load;
    return jest
      .spyOn(frodo.security.checks, 'load')
      .mockImplementation((loadOptions) => {
        const loaded = load(loadOptions);
        return {
          ...loaded,
          checks: loaded.checks.map((check) =>
            check.id === 'acme.lockout-levels'
              ? {
                  ...check,
                  mitigation: check.mitigation.map((entry, index) => ({
                    ...entry,
                    strategy: strategies[index],
                  })),
                }
              : check
          ),
        };
      });
  };

  test.each([
    [['manual', 'manual', 'manual'], 'manual'],
    [['manual', 'assisted', 'manual'], 'assisted'],
    [['manual', 'manual', 'assisted'], 'assisted'],
  ])(
    'with the strategies %j of its levels, check list and check describe say %s, and each level its own',
    async (strategies, overall) => {
      const spy = withStrategies(strategies);
      try {
        await expect(
          listSecurityChecks({ ...levelsOptions(), long: true })
        ).resolves.toBe(true);
        expect(stdout()).not.toContain('Strategy');
        const row = stdout()
          .split('\n')
          .find((line) => line.includes('acme.lockout-levels'));
        expect(row).toMatch(new RegExp(`│${overall}\\s*│`));
        logSpy.mockClear();
        await expect(
          describeSecurityCheck('acme.lockout-levels', levelsOptions())
        ).resolves.toBe(true);
        const output = stdout();
        expect(rowAfter(output, 'Risk')).toEqual(['Mitigation', [overall]]);
        expect(
          [
            'Mitigation (level 1)',
            'Mitigation (level 2)',
            'Mitigation (level hard-stop)',
          ].map((title) => sectionRows(output, title)[1])
        ).toEqual(strategies.map((strategy) => ['Mitigation', [strategy]]));
      } finally {
        spy.mockRestore();
      }
    }
  );

  test('check list shows the strategy of the levels of a check that has no level 1', async () => {
    const layerFile = writeLevelsLayer();
    const layer = JSON.parse(readFileSync(layerFile, 'utf8'));
    layer.checks[0].mitigation = layer.checks[0].mitigation.slice(1);
    writeFileSync(layerFile, JSON.stringify(layer));
    await expect(
      listSecurityChecks({
        ...options(),
        catalogue: [layerFile],
        customLayerWarning: false,
        long: true,
      })
    ).resolves.toBe(true);
    const row = stdout()
      .split('\n')
      .find((line) => line.includes('acme.lockout-levels'));
    expect(row).toBeDefined();
    expect(row).toMatch(/│manual\s*│/);
  });

  test('check describe has its block row for a check that has no level 1', async () => {
    const layerFile = writeLevelsLayer();
    const layer = JSON.parse(readFileSync(layerFile, 'utf8'));
    layer.checks[0].mitigation = layer.checks[0].mitigation.slice(1);
    writeFileSync(layerFile, JSON.stringify(layer));
    await expect(
      describeSecurityCheck('acme.lockout-levels', {
        ...options(),
        catalogue: [layerFile],
        customLayerWarning: false,
      })
    ).resolves.toBe(true);
    expect(rowAfter(stdout(), 'Risk')).toEqual(['Mitigation', ['manual']]);
    expect(mitigationTitles(stdout())).toEqual([
      'Mitigation (level 2)',
      'Mitigation (level hard-stop)',
    ]);
  });

  test('check describe prints every level, from the lowest, with its strategy and what the check lists for it', async () => {
    await expect(
      describeSecurityCheck('acme.lockout-levels', levelsOptions())
    ).resolves.toBe(true);
    const output = stdout();
    expect(rowAfter(output, 'Risk')).toEqual(['Mitigation', ['manual']]);
    expect(mitigationTitles(output)).toEqual([
      'Mitigation (level 1)',
      'Mitigation (level 2)',
      'Mitigation (level hard-stop)',
    ]);
    expect(sectionRows(output, 'Mitigation (level 1)')).toEqual([
      ['Summary', ['Review the lockout setting.']],
      ['Mitigation', ['manual']],
      ['In the console', ['Realm > Authentication > Settings']],
    ]);
    expect(sectionRows(output, 'Mitigation (level 2)')).toEqual([
      ['Summary', ['Turn the lockout on.']],
      ['Mitigation', ['manual']],
      ['Preconditions', ['confirm: Ask the owner of the realm.']],
      ['Via REST', ['PUT the realm authentication settings']],
    ]);
    expect(sectionRows(output, 'Mitigation (level hard-stop)')).toEqual([
      ['Summary', ['Stop the use of the setting.']],
      ['Mitigation', ['manual']],
      ['Preconditions', ['traffic: Do it outside office hours.']],
      ['In the console', ['Realm > Authentication > Hard stop']],
    ]);
    expect(output).not.toContain('level 3');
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
    // the block names how the mitigation is done: the only place that says it for a check of one level
    expect(rowAfter(stdout(), 'Risk')).toEqual(['Mitigation', ['assisted']]);
    expect(mitigationTitles(stdout())).toEqual(['Mitigation']);
    const rows = sectionRows(stdout(), 'Mitigation');
    expect(rows[0][0]).toBe('Summary');
    expect(rows[0][1][0]).toMatch(/^Enable lockout/);
    // no level and no strategy: the section of a check that has one level did not change
    expect(rows.map(([label]) => label)).not.toContain('Mitigation');
    expect(stdout()).not.toContain('Mitigation (');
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
        long: true,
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
    expect(mitigationTitles(output)).toEqual([
      'Mitigation (level 1)',
      'Mitigation (level 2)',
      'Mitigation (level hard-stop)',
    ]);
    expect(sectionRows(output, 'Mitigation (level 1)')[0]).toEqual([
      'Summary',
      ['Review the lockout setting.'],
    ]);
    expect(sectionRows(output, 'Mitigation (level 2)')[0]).toEqual([
      'Summary',
      ['Turn the lockout on.'],
    ]);
    expect(sectionRows(output, 'Mitigation (level hard-stop)')[0]).toEqual([
      'Summary',
      ['Stop the use of the setting.'],
    ]);
    expect(output).not.toContain('level 3');
    // printed as the library gives it, among the preconditions of the level
    const preconditions = sectionRows(
      output,
      'Mitigation (level hard-stop)'
    ).find(([label]) => label === 'Preconditions');
    expect(preconditions[1]).toEqual([
      `confirm: ${sentence}`,
      'traffic: Do it outside office hours.',
    ]);
  });
});

test('local check descriptions wrap text to the terminal and resolve documentation references', async () => {
  await asTerminal(60, () =>
    expect(
      describeSecurityCheck('authn.lockout-disabled', options())
    ).resolves.toBe(true)
  );
  const output = stdout();
  const lines = output.split('\n');
  // a value wraps inside its column: the lines that follow its first line have no label
  const impact = lines.findIndex((line) => /^Impact\s*│/.test(line));
  expect(impact).toBeGreaterThanOrEqual(0);
  expect(lines[impact].length).toBeLessThanOrEqual(59);
  expect(lines[impact + 1]).toMatch(/^\s+│\S/);
  expect(lines[impact + 1].length).toBeLessThanOrEqual(59);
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
  // every line holds at most the width minus one columns, except a URL, which is kept whole to be copied
  expect(
    lines
      .filter((line) => !line.includes('https://'))
      .every((line) => line.length <= 59)
  ).toBe(true);
  // the guides: the title, then the URL on a line of its own
  const guides = lines.slice(lines.indexOf('Guides') + 1);
  expect(guides[0]).toBe('  Advanced Identity Cloud — Account lockout');
  expect(guides[1]).toBe(
    '    https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#account-lockout'
  );
});

test('local check descriptions explain the issue or expose complete JSON', async () => {
  await expect(
    describeSecurityCheck('authn.lockout-disabled', options())
  ).resolves.toBe(true);
  const text = stdout();
  // the name of the check is the heading, then one block of rows in this order
  expect(text.split('\n')[0]).toBe('Account lockout disabled');
  expect(rowsOf(text.split('\n\n')[1]).map(([label]) => label)).toEqual([
    'Check',
    'Family',
    'Risk',
    'Mitigation',
    'Definition',
    'Configuration source',
    'Deployments',
    'Requires',
    'Severity',
    'Impact',
  ]);
  expect(valueOf(text, 'Check')).toBe('authn.lockout-disabled');
  expect(valueOf(text, 'Impact')).toMatch(/^This realm does not lock accounts/);
  expect(valueOf(text, 'Severity')).toBeDefined();
  expect(valueOf(text, 'Configuration source')).toBe('authn-settings');
  expect(text).not.toContain('Inline tests');
  expect(valueOf(text, 'Requires')).toBe('frodo-lib >= 5.0.0-71');
  expect(valueOf(text, 'Family')).toBe('Authentication (ATH)');
  expect(valueOf(text, 'Risk')).toBe('HIGH');
  expect(valueOf(text, 'Definition')).toBe('Bundled with Frodo');
  expect(text).not.toContain('origin: frodo');
  expect(mitigationTitles(text)).toEqual(['Mitigation']);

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
  expect(sectionOf(stdout(), 'Guides')).toBe(
    [
      '  Unresolved documentation reference: acme:internal-guide',
      '    No URL is registered for this reference.',
    ].join('\n')
  );
  expect(valueOf(stdout(), 'Definition')).toBe('Custom (customer-provided)');
  expect(stdout()).not.toContain('Inline tests');
  expect(valueOf(stdout(), 'Family')).toBe('Custom (XAT)');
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
  expect(JSON.parse(stdout()).checks).toHaveLength(14);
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

    // a search by id reads only the realm whose subject the id can name
    for (const [index, expectedReads] of [
      [0, 1],
      [1, 1],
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
      // the realms are looked at in turn, and only the one that has the finding is read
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
    // since frodo-lib 5.0.0-83 the library writes the host of a report and of a baseline without its user information, so the
    // CLI has nothing left to mask there; the CLI's own text names a host without it as well
    const written = 'https://openam-matrix.example.com/am';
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
      expect(JSON.parse(text).environment.host).toBe(written);
      clear();
      await expect(scanSecurity(everywhere({ json: true }))).resolves.toBe(0);
      expect(
        JSON.parse(stdout()).map((report) => report.environment.host)
      ).toEqual([written, written]);
      clear();
      await expect(
        scanSecurity(withoutBaselineOption({ json: true }))
      ).resolves.toBe(0);
      const scanned = JSON.parse(stdout());
      expect(scanned.environment.host).toBe(written);
      // the id of the finding is read from the scan: how the library makes it is the library's business
      const findingId = scanned.findings[0].id;
      expect(findingId).toEqual(expect.any(String));
      clear();
      await expect(
        diffSecurityBaseline(everywhere({ json: true }))
      ).resolves.toBe(0);
      expect(
        JSON.parse(stdout()).map((report) => report.environment.host)
      ).toEqual([written, written]);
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

    test('a baseline of an earlier version, whose host holds ***@, is the baseline of that host', async () => {
      await expect(
        createSecurityBaseline(withoutBaselineOption())
      ).resolves.toBe(true);
      const baseline = JSON.parse(readFileSync(baselineFile(), 'utf8'));
      baseline.environment.host = 'https://***@openam-matrix.example.com/am';
      writeFileSync(baselineFile(), JSON.stringify(baseline));
      clear();
      await expect(
        scanSecurity(withoutBaselineOption({ json: true }))
      ).resolves.toBe(0);
      expect(stderr()).not.toContain('Refusing');
      expect(stderr()).not.toContain('was made for');
      expect(JSON.parse(stdout()).findings[0].status).toBe('known');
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
        `it was made for ${written} (cloud), not for https://openam-zion.example.com/am (cloud)`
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
        `was made for ${written} (cloud), not for https://openam-zion.example.com/am (cloud)`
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

  test.each(['null', '[]', '14', '"password"', 'true'])(
    'a policy file that holds %s is refused with exit 1 and its name',
    async (text) => {
      const policy = join(work, 'no-object.json');
      writeFileSync(policy, text);
      const asked = [];
      const run = everyRealm({
        policy,
        readRealms: async () => (asked.push('realms'), realmList),
        readSource: (name) => (asked.push(name), source(name)),
      });
      await expect(scanSecurity(run)).resolves.toBe(1);
      await expect(listSecurityChecks(run)).resolves.toBe(false);
      await expect(statusSecurityChecks(run)).resolves.toBe(false);
      expect(count(stderr(), /no-object\.json is not a security policy/g)).toBe(
        3
      );
      expect(asked).toEqual([]);
    }
  );

  test('a default policy file that holds null is refused, by the profile commands too', async () => {
    state.setDirectory(work);
    const directory = join(work, '.frodo', 'security-scan');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'policy.json'), 'null');
    const run = { config: missingConfig, versions: { lib: RUNTIME_LIB } };
    await expect(listSecurityChecks(run)).resolves.toBe(false);
    await expect(listSecurityProfiles(run)).resolves.toBe(false);
    await expect(describeSecurityProfile('nist', run)).resolves.toBe(false);
    expect(count(stderr(), /policy\.json is not a security policy/g)).toBe(3);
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

/**
 * A check of a customer layer, with every text that describe prints written here, so that the exact outputs below do
 * not move with the texts of the library. `change` may edit the check before it is written.
 */
const writeDescribedLayer = (change = () => {}) => {
  const layerFile = join(work, 'described.json');
  const layer = JSON.parse(readFileSync(writeLevelsLayer(), 'utf8'));
  const [check] = layer.checks;
  Object.assign(check, {
    title: 'Lockout is off for the realm',
    explanation:
      'Accounts of this realm are never locked, whatever the number of wrong passwords, so a password can be guessed for as long as the attacker likes.',
    riskRationale:
      'A missing lockout makes guessing a password a matter of time, not of skill.',
    basis: 'Checked against the guide of the vendor, December 2026.',
    guide: ['acme:internal-guide'],
  });
  change(check);
  writeFileSync(layerFile, JSON.stringify(layer));
  return layerFile;
};

/** A level of the mitigation that writes: a step, an assertion, a precondition and both routes by hand. */
const assistedLevel = () => ({
  level: 1,
  strategy: 'assisted',
  summary:
    'Turn the lockout on for the realm, and set the number of failed logins after which an account is locked. Tell the helpdesk before you do.',
  reversible: true,
  preconditions: [
    {
      kind: 'confirm',
      message:
        'Ask the owner of the realm whether a service logs in with a wrong password.',
    },
  ],
  script: [
    { op: 'set', path: 'accountlockout.loginFailureLockoutMode', to: true },
    {
      op: 'assert',
      that: {
        path: 'accountlockout.loginFailureLockoutMode',
        op: 'eq',
        value: true,
      },
    },
  ],
  manual: {
    console: 'Realm > Authentication > Settings > Account Lockout',
    rest: 'PUT /json/realms/root/realms/alpha/realm-config/authentication',
  },
});

/** What the scan of the finding says, as a library of the same shape would say it: the fixed id and the evidence of every sort. */
const evidenceOfEverySort = {
  path: [
    'Platform Username[ValidatedUsernameNode]outcome',
    'Timer Start[TimerStartNode]outcome',
    'Identify Existing User[IdentifyExistingUserNode]false',
    'Not Found[MessageNode]true',
  ],
  verdict: 'UNGATED_DEFINITE',
  identitySource: true,
  callers: 0,
  limits: { failures: 5, windowMinutes: [10, 60] },
  nodes: [{ name: 'Not Found', outcome: true }],
};

/**
 * Describes a finding of the check of a layer, as a library would report it: the scan runs for real, to give the id that
 * the describe looks for, and then every finding it reports gets the id and the evidence of this test, and what `shape`
 * says. `scanSpy` is put back by the `afterEach` of this file.
 */
const describedFinding = async (layerFile, shape = () => ({})) => {
  const run = {
    ...options(),
    checks: ['acme.lockout-levels'],
    catalogue: [layerFile],
    customLayerWarning: false,
  };
  clear();
  await scanSecurity({ ...run, json: true });
  const found = JSON.parse(stdout()).findings[0];
  const change = (report) => ({
    ...report,
    findings: report.findings.map((finding) => ({
      ...finding,
      id: 'SEC-XAT-1CDA7C61',
      evidence: evidenceOfEverySort,
      ...shape(finding),
    })),
  });
  libraryReports(change);
  // the id that is printed is the one of this test: the library searches the id that it really gives the finding
  libraryFinds(change, found.id);
  clear();
  return { ...run, findingId: 'SEC-XAT-1CDA7C61' };
};

/** The plans of the levels of the layer above, without the texts of the library: its warning and its sentence for the hard stop. */
const withoutLibraryTexts = (finding) => ({
  mitigation: finding.mitigation.map((plan) => ({
    ...plan,
    warning:
      plan.level === 2
        ? 'The lockout ends the session of a locked account.'
        : undefined,
    preconditions: plan.hardStop
      ? [
          {
            kind: 'confirm',
            message: 'Stand-in for the sentence of the library.',
          },
          ...plan.preconditions.filter((entry) => entry.kind !== 'confirm'),
        ]
      : plan.preconditions,
  })),
});

/** The plans of a finding, with the warning that this test gives them in place of the one of the library. */
const withWarning = (warning) => (finding) => ({
  mitigation: finding.mitigation.map((plan) => ({ ...plan, warning })),
});

describe('what describe prints is one document', () => {
  const singleLevel = () =>
    writeDescribedLayer((check) => {
      check.mitigation = [assistedLevel()];
    });

  /** The finding of the layer above, as the pinned outputs show it. */
  const FINDING_80 = [
    'SEC-XAT-1CDA7C61: Lockout is off for the realm',
    '',
    'Check         │acme.lockout-levels',
    'Family        │Custom (XAT)',
    'Risk          │LOW',
    'Mitigation    │manual',
    'Definition    │Custom (customer-provided)',
    'Subject       │authn-settings/alpha',
    'Severity      │A missing lockout makes guessing a password a matter of time,',
    '              │not of skill.',
    'Impact        │Accounts of this realm are never locked, whatever the number of',
    '              │wrong passwords, so a password can be guessed for as long as the',
    '              │attacker likes.',
    '',
    'Evidence',
    'path          │Platform Username[ValidatedUsernameNode]outcome',
    '              │Timer Start[TimerStartNode]outcome',
    '              │Identify Existing User[IdentifyExistingUserNode]false',
    '              │Not Found[MessageNode]true',
    'verdict       │UNGATED_DEFINITE',
    'identitySource│true',
    'callers       │0',
    'limits        │{"failures": 5, "windowMinutes": [10, 60]}',
    'nodes         │[{"name": "Not Found", "outcome": true}]',
    '',
    'Mitigation',
    'Summary       │Turn the lockout on for the realm, and set the number of failed',
    '              │logins after which an account is locked. Tell the helpdesk',
    '              │before you do.',
    'Steps         │set: accountlockout.loginFailureLockoutMode: false -> true',
    '              │assert: accountlockout.loginFailureLockoutMode eq true',
    'Preconditions │confirm: Ask the owner of the realm whether a service logs in',
    '              │with a wrong password.',
    'In the console│Realm > Authentication > Settings > Account Lockout',
    'Via REST      │PUT /json/realms/root/realms/alpha/realm-config/authentication',
    '',
    'Guides',
    '  Unresolved documentation reference: acme:internal-guide',
    '    No URL is registered for this reference.',
  ].join('\n');

  const FINDING_120 = [
    'SEC-XAT-1CDA7C61: Lockout is off for the realm',
    '',
    'Check         │acme.lockout-levels',
    'Family        │Custom (XAT)',
    'Risk          │LOW',
    'Mitigation    │manual',
    'Definition    │Custom (customer-provided)',
    'Subject       │authn-settings/alpha',
    'Severity      │A missing lockout makes guessing a password a matter of time, not of skill.',
    'Impact        │Accounts of this realm are never locked, whatever the number of wrong passwords, so a password can be',
    '              │guessed for as long as the attacker likes.',
    '',
    'Evidence',
    'path          │Platform Username[ValidatedUsernameNode]outcome',
    '              │Timer Start[TimerStartNode]outcome',
    '              │Identify Existing User[IdentifyExistingUserNode]false',
    '              │Not Found[MessageNode]true',
    'verdict       │UNGATED_DEFINITE',
    'identitySource│true',
    'callers       │0',
    'limits        │{"failures": 5, "windowMinutes": [10, 60]}',
    'nodes         │[{"name": "Not Found", "outcome": true}]',
    '',
    'Mitigation',
    'Summary       │Turn the lockout on for the realm, and set the number of failed logins after which an account is locked.',
    '              │Tell the helpdesk before you do.',
    'Steps         │set: accountlockout.loginFailureLockoutMode: false -> true',
    '              │assert: accountlockout.loginFailureLockoutMode eq true',
    'Preconditions │confirm: Ask the owner of the realm whether a service logs in with a wrong password.',
    'In the console│Realm > Authentication > Settings > Account Lockout',
    'Via REST      │PUT /json/realms/root/realms/alpha/realm-config/authentication',
    '',
    'Guides',
    '  Unresolved documentation reference: acme:internal-guide',
    '    No URL is registered for this reference.',
  ].join('\n');

  /** Not a terminal: no wrapping at all, one line for each value. */
  const FINDING_PIPE = [
    'SEC-XAT-1CDA7C61: Lockout is off for the realm',
    '',
    'Check         │acme.lockout-levels',
    'Family        │Custom (XAT)',
    'Risk          │LOW',
    'Mitigation    │manual',
    'Definition    │Custom (customer-provided)',
    'Subject       │authn-settings/alpha',
    'Severity      │A missing lockout makes guessing a password a matter of time, not of skill.',
    'Impact        │Accounts of this realm are never locked, whatever the number of wrong passwords, so a password can be guessed for as long as the attacker likes.',
    '',
    'Evidence',
    'path          │Platform Username[ValidatedUsernameNode]outcome',
    '              │Timer Start[TimerStartNode]outcome',
    '              │Identify Existing User[IdentifyExistingUserNode]false',
    '              │Not Found[MessageNode]true',
    'verdict       │UNGATED_DEFINITE',
    'identitySource│true',
    'callers       │0',
    'limits        │{"failures": 5, "windowMinutes": [10, 60]}',
    'nodes         │[{"name": "Not Found", "outcome": true}]',
    '',
    'Mitigation',
    'Summary       │Turn the lockout on for the realm, and set the number of failed logins after which an account is locked. Tell the helpdesk before you do.',
    'Steps         │set: accountlockout.loginFailureLockoutMode: false -> true',
    '              │assert: accountlockout.loginFailureLockoutMode eq true',
    'Preconditions │confirm: Ask the owner of the realm whether a service logs in with a wrong password.',
    'In the console│Realm > Authentication > Settings > Account Lockout',
    'Via REST      │PUT /json/realms/root/realms/alpha/realm-config/authentication',
    '',
    'Guides',
    '  Unresolved documentation reference: acme:internal-guide',
    '    No URL is registered for this reference.',
  ].join('\n');

  const describeAt = async (columns, run) => {
    clear();
    await asTerminal(columns, () =>
      expect(describeSecurityFinding(run)).resolves.toBe(true)
    );
    return stdout();
  };

  test.each([
    ['80 columns', 80, FINDING_80],
    ['120 columns', 120, FINDING_120],
    ['stdout that is not a terminal', undefined, FINDING_PIPE],
  ])(
    'a finding prints exactly this at %s',
    async (_name, columns, expected) => {
      const run = await describedFinding(
        singleLevel(),
        withWarning('Sessions of the realm end.')
      );
      expect(await describeAt(columns, run)).toBe(expected);
      // the warning is not in the document: it is a line of the error stream, after it
      expect(stderr().split('\n').slice(-1)).toEqual([
        'Warning: Sessions of the realm end.',
      ]);
    }
  );

  test('the document is written in one piece, to stdout, and nothing else is', async () => {
    const run = await describedFinding(singleLevel());
    await describeAt(80, run);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(logSpy.mock.calls[0]).toHaveLength(1);
    expect(stderr()).not.toContain('Check');
  });

  const LEVELS_80 = [
    'SEC-XAT-1CDA7C61: Lockout is off for the realm',
    '',
    'Check         │acme.lockout-levels',
    'Family        │Custom (XAT)',
    'Risk          │LOW',
    'Mitigation    │manual',
    'Definition    │Custom (customer-provided)',
    'Subject       │authn-settings/alpha',
    'Severity      │A missing lockout makes guessing a password a matter of time,',
    '              │not of skill.',
    'Impact        │Accounts of this realm are never locked, whatever the number of',
    '              │wrong passwords, so a password can be guessed for as long as the',
    '              │attacker likes.',
    '',
    'Evidence',
    'path          │Platform Username[ValidatedUsernameNode]outcome',
    '              │Timer Start[TimerStartNode]outcome',
    '              │Identify Existing User[IdentifyExistingUserNode]false',
    '              │Not Found[MessageNode]true',
    'verdict       │UNGATED_DEFINITE',
    'identitySource│true',
    'callers       │0',
    'limits        │{"failures": 5, "windowMinutes": [10, 60]}',
    'nodes         │[{"name": "Not Found", "outcome": true}]',
    '',
    'Mitigation (level 1)',
    'Summary       │Review the lockout setting.',
    'Mitigation    │manual',
    'In the console│Realm > Authentication > Settings',
    '',
    'Mitigation (level 2)',
    'Summary       │Turn the lockout on.',
    'Mitigation    │manual',
    'Steps         │set: accountlockout.loginFailureLockoutMode: false -> true',
    'Preconditions │confirm: Ask the owner of the realm.',
    'Via REST      │PUT the realm authentication settings',
    '',
    'Mitigation (level hard-stop)',
    'Summary       │Stop the use of the setting.',
    'Mitigation    │manual',
    'Preconditions │confirm: Stand-in for the sentence of the library.',
    '              │traffic: Do it outside office hours.',
    'In the console│Realm > Authentication > Hard stop',
    '',
    'Guides',
    '  Unresolved documentation reference: acme:internal-guide',
    '    No URL is registered for this reference.',
  ].join('\n');

  test('a finding with levels prints exactly this at 80 columns, and says on the error stream which level a warning is for', async () => {
    const run = await describedFinding(
      writeDescribedLayer(),
      withoutLibraryTexts
    );
    expect(await describeAt(80, run)).toBe(LEVELS_80);
    expect(stderr().split('\n').slice(-1)).toEqual([
      'Warning (level 2): The lockout ends the session of a locked account.',
    ]);
  });

  const CHECK_80 = [
    'Lockout is off for the realm',
    '',
    'Check               │acme.lockout-levels',
    'Family              │Custom (XAT)',
    'Risk                │LOW',
    'Mitigation          │manual',
    'Definition          │Custom (customer-provided)',
    'Configuration source│authn-settings',
    'Deployments         │cloud',
    'Requires            │frodo-lib >= 5.0.0-71',
    'Severity            │A missing lockout makes guessing a password a matter of',
    '                    │time, not of skill.',
    'Impact              │Accounts of this realm are never locked, whatever the',
    '                    │number of wrong passwords, so a password can be guessed',
    '                    │for as long as the attacker likes.',
    'Review note         │Checked against the guide of the vendor, December 2026.',
    '',
    'Mitigation (level 1)',
    'Summary             │Review the lockout setting.',
    'Mitigation          │manual',
    'In the console      │Realm > Authentication > Settings',
    '',
    'Mitigation (level 2)',
    'Summary             │Turn the lockout on.',
    'Mitigation          │manual',
    'Preconditions       │confirm: Ask the owner of the realm.',
    'Via REST            │PUT the realm authentication settings',
    '',
    'Mitigation (level hard-stop)',
    'Summary             │Stop the use of the setting.',
    'Mitigation          │manual',
    'Preconditions       │traffic: Do it outside office hours.',
    'In the console      │Realm > Authentication > Hard stop',
    '',
    'Guides',
    '  Unresolved documentation reference: acme:internal-guide',
    '    No URL is registered for this reference.',
  ].join('\n');

  const CHECK_PIPE = [
    'Lockout is off for the realm',
    '',
    'Check               │acme.lockout-levels',
    'Family              │Custom (XAT)',
    'Risk                │LOW',
    'Mitigation          │manual',
    'Definition          │Custom (customer-provided)',
    'Configuration source│authn-settings',
    'Deployments         │cloud',
    'Requires            │frodo-lib >= 5.0.0-71',
    'Severity            │A missing lockout makes guessing a password a matter of time, not of skill.',
    'Impact              │Accounts of this realm are never locked, whatever the number of wrong passwords, so a password can be guessed for as long as the attacker likes.',
    'Review note         │Checked against the guide of the vendor, December 2026.',
    '',
    'Mitigation (level 1)',
    'Summary             │Review the lockout setting.',
    'Mitigation          │manual',
    'In the console      │Realm > Authentication > Settings',
    '',
    'Mitigation (level 2)',
    'Summary             │Turn the lockout on.',
    'Mitigation          │manual',
    'Preconditions       │confirm: Ask the owner of the realm.',
    'Via REST            │PUT the realm authentication settings',
    '',
    'Mitigation (level hard-stop)',
    'Summary             │Stop the use of the setting.',
    'Mitigation          │manual',
    'Preconditions       │traffic: Do it outside office hours.',
    'In the console      │Realm > Authentication > Hard stop',
    '',
    'Guides',
    '  Unresolved documentation reference: acme:internal-guide',
    '    No URL is registered for this reference.',
  ].join('\n');

  const describeCheckAt = async (columns, extra = {}) => {
    clear();
    await asTerminal(columns, () =>
      expect(
        describeSecurityCheck('acme.lockout-levels', {
          ...options(),
          checks: ['acme.lockout-levels'],
          catalogue: [writeDescribedLayer()],
          customLayerWarning: false,
          ...extra,
        })
      ).resolves.toBe(true)
    );
    return stdout();
  };

  test.each([
    ['80 columns', 80, CHECK_80],
    ['stdout that is not a terminal', undefined, CHECK_PIPE],
  ])('a check prints exactly this at %s', async (_name, columns, expected) => {
    expect(await describeCheckAt(columns)).toBe(expected);
    // the check has no explanation to warn about on stderr: it has its Impact
    expect(stderr()).toBe('');
  });

  describe('width', () => {
    const widthOf = (line) => [...line].length;

    test('a terminal wraps the values and never cuts a word, a URL or a label; nothing is lost', async () => {
      const run = await describedFinding(singleLevel());
      const piped = await describeAt(undefined, run);
      for (const columns of [40, 60, 80, 120, 200]) {
        const wrapped = await describeAt(columns, run);
        // every row says what it said without a terminal, with its lines joined by a space
        expect(
          rowsOf(wrapped).map(([label, value]) => [
            label,
            value.map((line) => line.trim()).join(' '),
          ])
        ).toEqual(
          rowsOf(piped).map(([label, value]) => [
            label,
            value.map((line) => line.trim()).join(' '),
          ])
        );
        // no line is as wide as the terminal, except one that holds a word that is wider than its column
        const tooWide = wrapped
          .split('\n')
          .filter((line) => widthOf(line) > columns - 1)
          .filter((line) => !/│\S{10,}$/.test(line));
        expect(tooWide).toEqual([]);
      }
    });

    test('a URL of a guide is on a line of its own and is never cut, whatever the width', async () => {
      const url =
        'https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#account-lockout';
      for (const columns of [20, 40, 80, undefined]) {
        clear();
        await asTerminal(columns, () =>
          expect(
            describeSecurityCheck('authn.lockout-disabled', options())
          ).resolves.toBe(true)
        );
        expect(stdout().split('\n')).toContain(`    ${url}`);
      }
    });

    test('no width, no wrapping: a check on stdout that is not a terminal has one line for each value', async () => {
      const lines = (await describeCheckAt(undefined)).split('\n');
      expect(lines.filter((line) => /^\s+│/.test(line))).toEqual([]);
    });

    test('120 columns wrap later than 80, and no line is as wide as the terminal', async () => {
      const run = await describedFinding(singleLevel());
      const at80 = await describeAt(80, run);
      const at120 = await describeAt(120, run);
      expect(at120.split('\n').length).toBeLessThan(at80.split('\n').length);
      for (const [text, width] of [
        [at80, 80],
        [at120, 120],
      ]) {
        expect(Math.max(...text.split('\n').map(widthOf))).toBeLessThan(width);
      }
    });
  });
});

describe('what describe prints keeps its promises', () => {
  const ESC = '\u001b';
  /** A character that is not a line break and must never reach the terminal as it is. */
  const RAW =
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/u;
  const singleLevel = () =>
    writeDescribedLayer((check) => {
      check.mitigation = [assistedLevel()];
    });

  const long = 'W'.repeat(300);
  const url = `https://example.invalid/${'a'.repeat(200)}`;
  // a key of more than 18 characters turns the evidence into a list; a short one keeps it in rows
  const hostileFinding = (key) => (finding) => ({
    title: `Title${ESC}]0;owned\u0007\r\nCheck│forged row`,
    subject: { type: 'authn-settings', id: `/al${ESC}[2Jpha\u202Ebravo` },
    riskOverriddenBy: `acme${ESC}[31m\u200b`,
    evidence: {
      [`${key}${ESC}[31m\nforged`]: 'x',
      plain: `value${ESC}[2Jcleared \u202Ereversed\u200bzero\r\nCheck│forged│row`,
      long,
      url,
      list: ['a\u0007', `b${ESC}`, 'ok'],
      nested: { deep: `${ESC}[0m`, b: 'ok' },
    },
    mitigation: finding.mitigation.map((plan) => ({
      ...plan,
      summary: `Do${ESC}[31m it\nnow \u202e`,
      warning: `Careful${ESC}[1m\nSEC-ATH-DEADBEEF [LOW/new] injected`,
      preconditions: [{ kind: `confirm${ESC}`, message: `x\u202ey ${long}` }],
      manual: { console: `Realm${ESC}[1m > Settings`, rest: `PUT ${url}` },
    })),
  });

  test.each([
    ['80 columns, the evidence in rows', 80, 'key'],
    ['stdout that is not a terminal, the evidence in rows', undefined, 'key'],
    ['80 columns, the evidence as a list', 80, 'a long key of the evidence'],
    [
      'stdout that is not a terminal, the evidence as a list',
      undefined,
      'a long key of the evidence',
    ],
  ])(
    'text that a tenant or a layer gives is written out, never raw, at %s',
    async (_name, columns, key) => {
      const run = await describedFinding(singleLevel(), hostileFinding(key));
      clear();
      await asTerminal(columns, () =>
        expect(describeSecurityFinding(run)).resolves.toBe(true)
      );
      const out = stdout();
      expect(out).not.toMatch(RAW);
      expect(stderr()).not.toMatch(RAW);
      // what was said is there, as text
      const lines = out.split('\n');
      expect(lines[0]).toBe(
        'SEC-XAT-1CDA7C61: Title\\x1b]0;owned\\x07\\x0d\\x0aCheck│forged row'
      );
      expect(valueOf(out, 'Subject')).toBe(
        'authn-settings/al\\x1b[2Jpha\\u{202e}bravo'
      );
      expect(valueOf(out, 'Risk')).toBe(
        'LOW (risk set by custom layer acme\\x1b[31m\\u{200b})'
      );
      expect(out).toContain(`${key}\\x1b[31m`);
      expect(out).toContain(
        'value\\x1b[2Jcleared \\u{202e}reversed\\u{200b}zero'
      );
      expect(out).toContain('b\\x1b');
      expect(stderr()).toContain(
        'Warning: Careful\\x1b[1m\\x0aSEC-ATH-DEADBEEF [LOW/new] injected'
      );
      // an escaped line break cannot start a row of its own: the real rows are still the only ones
      for (const label of ['Check', 'Family', 'Subject', 'Risk']) {
        expect(
          lines.filter((line) => new RegExp(`^${label} *│`).test(line))
        ).toHaveLength(1);
      }
      expect(valueOf(out, 'Check')).toBe('acme.lockout-levels');
      // a word that is wider than its column is kept whole, so that it can be copied
      expect(lines.some((line) => line.includes(long))).toBe(true);
      expect(lines.some((line) => line.includes(url))).toBe(true);
    }
  );

  test('a check of a layer with text that holds control characters is written out too', async () => {
    clear();
    await expect(
      describeSecurityCheck('acme.lockout-levels', {
        ...options(),
        checks: ['acme.lockout-levels'],
        catalogue: [
          writeDescribedLayer((check) => {
            check.title = `Name${ESC}[31m\r\nnext \u202eline`;
            check.explanation = `Impact${ESC}[2J\u0007 ${long}`;
            check.basis = `Basis\u200b${ESC}]0;t\u0007`;
            check.mitigation[0].manual.console = `Realm${ESC}[1m`;
          }),
        ],
        customLayerWarning: false,
      })
    ).resolves.toBe(true);
    const out = stdout();
    expect(out).not.toMatch(RAW);
    expect(out.split('\n')[0]).toBe(
      'Name\\x1b[31m\\x0d\\x0anext \\u{202e}line'
    );
    expect(valueOf(out, 'Review note')).toBe('Basis\\u{200b}\\x1b]0;t\\x07');
    expect(out).toContain(long);
    expect(valueOf(out, 'In the console')).toBe('Realm\\x1b[1m');
  });

  test('the missing explanation and the warnings are lines of the error stream, after the document and outside it', async () => {
    const run = await describedFinding(singleLevel(), (finding) => ({
      explanation: undefined,
      riskRationale: undefined,
      ...withWarning('Sessions of the realm end.')(finding),
    }));
    await expect(describeSecurityFinding(run)).resolves.toBe(true);
    expect(stderr().split('\n').slice(-2)).toEqual([
      "Impact: No explanation supplied by this check's author. Provide explanation and riskRationale in its JSON definition.",
      'Warning: Sessions of the realm end.',
    ]);
    const out = stdout();
    expect(out).not.toContain('No explanation');
    expect(out).not.toContain('Sessions of the realm end');
    expect(rowsOf(out).map(([label]) => label)).not.toContain('Severity');
    expect(rowsOf(out).map(([label]) => label)).not.toContain('Impact');
    // the document is printed first
    const [document] = logSpy.mock.invocationCallOrder;
    const warnings = errorSpy.mock.calls
      .map((call, index) => [call[0], errorSpy.mock.invocationCallOrder[index]])
      .filter(([text]) => /^(Impact|Warning)/.test(text))
      .map(([, order]) => order);
    expect(warnings).toHaveLength(2);
    expect(Math.min(...warnings)).toBeGreaterThan(document);
  });

  /** The lines of the error stream after the document, with stderr a terminal of that width (a file or a pipe: none). */
  const errorStreamAfterTheDocument = async (
    given,
    columns,
    isTTY = columns !== undefined
  ) => {
    clear();
    const saved = {
      isTTY: Object.getOwnPropertyDescriptor(process.stderr, 'isTTY'),
      columns: Object.getOwnPropertyDescriptor(process.stderr, 'columns'),
    };
    // the scan draws a spinner on a terminal: stderr is one only from the moment the document is printed
    logSpy.mockImplementationOnce(() => {
      process.stderr.isTTY = isTTY;
      if (columns !== undefined)
        Object.defineProperty(process.stderr, 'columns', {
          value: columns,
          configurable: true,
          writable: true,
        });
    });
    try {
      await expect(describeSecurityFinding(given)).resolves.toBe(true);
    } finally {
      if (saved.isTTY)
        Object.defineProperty(process.stderr, 'isTTY', saved.isTTY);
      else delete process.stderr.isTTY;
      if (saved.columns)
        Object.defineProperty(process.stderr, 'columns', saved.columns);
      else delete process.stderr.columns;
    }
    const document = logSpy.mock.invocationCallOrder[0];
    return errorSpy.mock.calls
      .filter((_call, i) => errorSpy.mock.invocationCallOrder[i] > document)
      .map((call) => call[0]);
  };

  test('on a terminal the lines of the error stream are broken at its width, at spaces, and a URL stays whole; to a file or a pipe each is one line', async () => {
    const url = `https://docs.example.org/${'x'.repeat(70)}`;
    const run = await describedFinding(singleLevel(), (finding) => ({
      explanation: undefined,
      riskRationale: undefined,
      ...withWarning(`Sessions of the realm end. See ${url} and read it.`)(
        finding
      ),
    }));
    const afterTheDocument = (columns, isTTY) =>
      errorStreamAfterTheDocument(run, columns, isTTY);
    expect(await afterTheDocument(60)).toEqual([
      "Impact: No explanation supplied by this check's author.",
      'Provide explanation and riskRationale in its JSON',
      'definition.',
      'Warning: Sessions of the realm end. See',
      url,
      'and read it.',
    ]);
    expect(await afterTheDocument(200)).toEqual([
      "Impact: No explanation supplied by this check's author. Provide explanation and riskRationale in its JSON definition.",
      `Warning: Sessions of the realm end. See ${url} and read it.`,
    ]);
    // stderr is no terminal: nothing is broken, a width that is left over on the stream included
    expect(await afterTheDocument(60, false)).toEqual([
      "Impact: No explanation supplied by this check's author. Provide explanation and riskRationale in its JSON definition.",
      `Warning: Sessions of the realm end. See ${url} and read it.`,
    ]);
    expect(await afterTheDocument(undefined)).toEqual([
      "Impact: No explanation supplied by this check's author. Provide explanation and riskRationale in its JSON definition.",
      `Warning: Sessions of the realm end. See ${url} and read it.`,
    ]);
  });

  test('a line of the error stream that is as wide as the terminal minus one stays whole, one column more is broken', async () => {
    // the layout of the document leaves the last column free; so does the error stream
    const edge = `Warning: ${'a'.repeat(24)} ${'b'.repeat(25)}`;
    expect(edge).toHaveLength(59);
    const run = await describedFinding(singleLevel(), (finding) => ({
      explanation: undefined,
      riskRationale: undefined,
      ...withWarning(edge.slice('Warning: '.length))(finding),
    }));
    expect((await errorStreamAfterTheDocument(run, 60)).slice(-1)).toEqual([
      edge,
    ]);
    expect((await errorStreamAfterTheDocument(run, 59)).slice(-2)).toEqual([
      `Warning: ${'a'.repeat(24)}`,
      'b'.repeat(25),
    ]);
  });

  test('a check without an explanation says so on the error stream and has no Impact row', async () => {
    clear();
    await expect(
      describeSecurityCheck('acme.lockout-levels', {
        ...options(),
        checks: ['acme.lockout-levels'],
        catalogue: [writeLevelsLayer()],
        customLayerWarning: false,
      })
    ).resolves.toBe(true);
    expect(stderr()).toBe(
      "Impact: No explanation supplied by this check's author. Provide explanation and riskRationale in its JSON definition."
    );
    expect(stdout()).not.toContain('No explanation');
    expect(rowsOf(stdout()).map(([label]) => label)).not.toContain('Impact');
  });

  test('a check that needs a version of the CLI says so on its own row, after the one of the library', async () => {
    clear();
    await expect(
      describeSecurityCheck('acme.lockout-levels', {
        ...options(),
        checks: ['acme.lockout-levels'],
        catalogue: [
          writeDescribedLayer((check) => {
            check.requires = { lib: '5.0.0-71', cli: '5.0.0-1' };
          }),
        ],
        customLayerWarning: false,
      })
    ).resolves.toBe(true);
    expect(
      rowsOf(stdout())
        .filter(([label]) => label === 'Requires')
        .map(([, value]) => value)
    ).toEqual([['frodo-lib >= 5.0.0-71'], ['frodo-cli >= 5.0.0-1']]);
  });

  test('the guides of a finding are the resolved documentation when there is some, and a guide without a URL says so', async () => {
    const run = await describedFinding(singleLevel(), () => ({
      documentation: [
        {
          reference: 'acme:one',
          title: 'Lockout in the realm',
          url: 'https://docs.example.invalid/lockout',
        },
        { reference: 'acme:two', title: 'A guide with an empty URL', url: '' },
      ],
    }));
    await expect(describeSecurityFinding(run)).resolves.toBe(true);
    expect(stdout().split('\n').slice(-5)).toEqual([
      'Guides',
      '  Lockout in the realm',
      '    https://docs.example.invalid/lockout',
      '  A guide with an empty URL',
      '    No URL is registered for this reference.',
    ]);
    expect(stdout()).not.toContain('Unresolved documentation reference');
  });

  test('a step that has nothing but its operation is shown by that word alone', async () => {
    const run = await describedFinding(singleLevel(), (finding) => ({
      mitigation: finding.mitigation.map((plan) => ({
        ...plan,
        steps: [{ op: 'restart' }, ...plan.steps],
      })),
    }));
    await expect(describeSecurityFinding(run)).resolves.toBe(true);
    expect(sectionRows(stdout(), 'Mitigation')[1]).toEqual([
      'Steps',
      [
        'restart',
        'set: accountlockout.loginFailureLockoutMode: false -> true',
        'assert: accountlockout.loginFailureLockoutMode eq true',
      ],
    ]);
  });

  test('a finding without a family label, evidence or guide has no row and no section for them', async () => {
    const run = await describedFinding(
      writeDescribedLayer((check) => {
        delete check.guide;
      }),
      () => ({ familyLabel: undefined, evidence: {} })
    );
    await expect(describeSecurityFinding(run)).resolves.toBe(true);
    const out = stdout();
    expect(rowsOf(out).map(([label]) => label)).not.toContain('Family');
    expect(out.split('\n')).not.toContain('Evidence');
    expect(out.split('\n')).not.toContain('Guides');
  });

  test('--json prints the object of the library as it did, and no document, and no warning line', async () => {
    const run = await describedFinding(
      singleLevel(),
      withWarning('Sessions of the realm end.')
    );
    await expect(describeSecurityFinding({ ...run, json: true })).resolves.toBe(
      true
    );
    const printed = stdout();
    const finding = JSON.parse(printed);
    expect(printed).toBe(JSON.stringify(finding, null, 2));
    expect(finding.id).toBe('SEC-XAT-1CDA7C61');
    expect(finding.evidence).toEqual(evidenceOfEverySort);
    expect(finding.mitigation[0].warning).toBe('Sessions of the realm end.');
    expect(printed).not.toContain('│');
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(stderr()).not.toContain('Warning');

    clear();
    await expect(
      describeSecurityCheck('acme.lockout-levels', {
        ...options(),
        checks: ['acme.lockout-levels'],
        catalogue: [writeDescribedLayer()],
        customLayerWarning: false,
        json: true,
      })
    ).resolves.toBe(true);
    const check = JSON.parse(stdout());
    expect(stdout()).toBe(JSON.stringify(check, null, 2));
    expect(check.id).toBe('acme.lockout-levels');
    expect(check.mitigation.map((entry) => entry.level)).toEqual([1, 2, 3]);
    expect(stdout()).not.toContain('│');
  });
});

describe('the path, the verdict and the console route of a journey finding', () => {
  /** A way to Success as the library writes its steps, of a sample journey. */
  const PATH = [
    'Platform Username[ValidatedUsernameNode]outcome',
    'Timer Start[TimerStartNode]outcome',
    'Identify Existing User[IdentifyExistingUserNode]false',
    'Not Found[MessageNode]true',
  ];

  const AS_TABLE = [
    '  ┌───┬──────────────────────────┬────────────────────────┬────────────────────────────────────────┐',
    '  │ # │ Node type                │ Node                   │ Outcome                                │',
    '  ├───┼──────────────────────────┼────────────────────────┼────────────────────────────────────────┤',
    '  │ 1 │ EntryNode                │ Start                  │                                        │',
    '  │ 2 │ ValidatedUsernameNode    │ Platform Username      │ outcome                                │',
    '  │ 3 │ TimerStartNode           │ Timer Start            │ outcome                                │',
    '  │ 4 │ IdentifyExistingUserNode │ Identify Existing User │ false                                  │',
    '  │ 5 │ MessageNode              │ Not Found              │ true                                   │',
    '  │ 6 │ SuccessOutcomeNode       │ Success                │ reached with no proof of who is asking │',
    '  └───┴──────────────────────────┴────────────────────────┴────────────────────────────────────────┘',
  ].join('\n');

  /** The cells of the rows of the table of a path, without its header; a row that wraps is one row for each line. */
  const tableRows = (section) =>
    section
      .split('\n')
      .filter((line) => line.startsWith('  │'))
      .slice(1)
      .map((line) =>
        line
          .slice(3, -1)
          .split('│')
          .map((cell) => cell.trim())
      );

  /** The comment of the row of `Success`, its wrapped lines joined; undefined when there is no such row. */
  const successComment = (section) => {
    const rows = tableRows(section);
    const at = rows.findIndex((row) => row[2] === 'Success');
    return at < 0
      ? undefined
      : rows
          .slice(at)
          .map((row) => row[3])
          .join(' ');
  };

  const MEANING =
    'a way reaches Success with no proof of who is asking, through steps that the scan understands';

  const layer = (route) =>
    writeDescribedLayer((check) => {
      check.mitigation = [
        {
          level: 1,
          strategy: 'manual',
          summary: 'Add a proof of the requester.',
          reversible: true,
          manual: { console: route },
        },
      ];
    });

  /** A described finding of a journey named `Sample`, with this evidence. */
  const journeyFinding = (
    evidence,
    route = 'Journeys > <journey>',
    subject = { type: 'journey', id: 'Sample' }
  ) => {
    // the id of the finding comes from a scan of the library itself, so no finding of an earlier call is answered
    scanSpy?.mockRestore();
    scanSpy = undefined;
    return describedFinding(layer(route), () => ({
      subject,
      realm: 'alpha',
      evidence: {
        path: PATH,
        verdict: 'UNGATED_DEFINITE',
        identitySource: true,
        callers: 0,
        ...evidence,
      },
    }));
  };

  const described = async (run, columns) => {
    clear();
    await asTerminal(columns, () =>
      expect(describeSecurityFinding(run)).resolves.toBe(true)
    );
    return stdout();
  };

  const pathOf = (text) => sectionOf(text, 'Journey path');

  test('the way is a table from Start to Success, and the verdict has its meaning beside it', async () => {
    const run = await journeyFinding({});
    for (const columns of [undefined, 101, 120]) {
      const out = await described(run, columns);
      expect(pathOf(out)).toBe(AS_TABLE);
      // the path is no row of the evidence any more, and the other rows are as they were
      expect(
        rowsOf(sectionOf(out, 'Evidence')).map(([label]) => label)
      ).toEqual(['verdict', 'identitySource', 'callers']);
      expect(
        rowsOf(sectionOf(out, 'Evidence'))[0][1].join(' ').replace(/ +/g, ' ')
      ).toBe(`UNGATED_DEFINITE: ${MEANING}`);
    }
  });

  test('on a terminal of 80 columns the comment of Success wraps in its column, and no word is cut', async () => {
    const out = await described(await journeyFinding({}), 80);
    const section = pathOf(out);
    expect(section.split('\n').slice(-5)).toEqual([
      '  │ 5 │ MessageNode              │ Not Found              │ true              │',
      '  │ 6 │ SuccessOutcomeNode       │ Success                │ reached with no   │',
      '  │   │                          │                        │ proof of who is   │',
      '  │   │                          │                        │ asking            │',
      '  └───┴──────────────────────────┴────────────────────────┴───────────────────┘',
    ]);
    // one free column at the right edge of the terminal
    for (const line of section.split('\n'))
      expect(line.length).toBeLessThanOrEqual(79);
  });

  test('on a terminal too narrow for the table each node is a numbered item of two lines, and nothing is lost', async () => {
    const run = await journeyFinding({});
    expect(pathOf(await described(run, 50))).toBe(
      [
        '  1. Start',
        '    EntryNode',
        '  2. Platform Username',
        '    ValidatedUsernameNode -> outcome',
        '  3. Timer Start',
        '    TimerStartNode -> outcome',
        '  4. Identify Existing User',
        '    IdentifyExistingUserNode -> false',
        '  5. Not Found',
        '    MessageNode -> true',
        '  6. Success',
        '    SuccessOutcomeNode -> reached with no proof',
        '    of who is asking',
      ].join('\n')
    );
  });

  test('--json keeps the path, the verdict and the route exactly as the library gives them', async () => {
    const run = await journeyFinding({});
    clear();
    await expect(describeSecurityFinding({ ...run, json: true })).resolves.toBe(
      true
    );
    const finding = JSON.parse(stdout());
    expect(finding.evidence).toEqual({
      path: PATH,
      verdict: 'UNGATED_DEFINITE',
      identitySource: true,
      callers: 0,
    });
    expect(finding.mitigation[0].manual.console).toBe('Journeys > <journey>');
  });

  /** Another way of the same journey, as the library gives it beside `path`: the other outcome of the lookup. */
  const OTHER_PATH = [
    PATH[0],
    PATH[1],
    'Identify Existing User[IdentifyExistingUserNode]true',
    'Found[MessageNode]true',
  ];

  const OTHER_AS_TABLE = AS_TABLE.replace(
    '│ false                                  │',
    '│ true                                   │'
  ).replace('│ Not Found              │', '│ Found                  │');

  /** The titles of the sections of a document that show a way, in the order they are printed. */
  const pathTitles = (text) =>
    text.split('\n').filter((line) => /^(Journey path|Path \d+)$/.test(line));

  /** What a document says between its last table and the next section. */
  const afterTables = (text) => {
    const lines = text.split('\n');
    const end = lines.findLastIndex((line) => line.startsWith('  └'));
    const next = lines.findIndex(
      (line, index) => index > end && /^Mitigation/.test(line)
    );
    return lines
      .slice(end + 1, next)
      .filter((line) => line !== '')
      .map((line) => line.trim());
  };

  const evidenceLabels = (text) =>
    sectionRows(text, 'Evidence').map(([label]) => label);

  test('two ways are two tables, Path 1 and Path 2, and the evidence does not repeat them as rows', async () => {
    const out = await described(
      await journeyFinding({ otherPaths: [OTHER_PATH], morePaths: 0 }),
      undefined
    );
    expect(pathTitles(out)).toEqual(['Path 1', 'Path 2']);
    expect(sectionOf(out, 'Path 1')).toBe(AS_TABLE);
    expect(sectionOf(out, 'Path 2')).toBe(OTHER_AS_TABLE);
    expect(evidenceLabels(out)).toEqual([
      'verdict',
      'identitySource',
      'callers',
    ]);
    expect(out).not.toContain('otherPaths');
    expect(out).not.toContain('morePaths');
    expect(afterTables(out)).toEqual([]);
  });

  test('the four other ways that the library lists are Path 2 to Path 5, in its order', async () => {
    const others = ['b', 'c', 'd', 'e'].map((name) => [
      PATH[0],
      `${name}[MessageNode]true`,
    ]);
    const out = await described(
      await journeyFinding({ otherPaths: others, morePaths: 0 }),
      undefined
    );
    expect(pathTitles(out)).toEqual([
      'Path 1',
      'Path 2',
      'Path 3',
      'Path 4',
      'Path 5',
    ]);
    expect(
      pathTitles(out)
        .slice(1)
        .map((title) => tableRows(sectionOf(out, title))[2][2])
    ).toEqual(['b', 'c', 'd', 'e']);
  });

  test.each([
    ['further ways were found', { morePaths: 3 }, ['and 3 more']],
    [
      'the search did not follow every way',
      { morePaths: 3, morePathsIsMinimum: true },
      ['and at least 3 more'],
    ],
    [
      'the search was cut with none counted beyond those shown',
      { morePaths: 0, morePathsIsMinimum: true },
      ['there may be more'],
    ],
    ['there is no further way', { morePaths: 0 }, []],
  ])('after the last table, when %s', async (_name, evidence, lines) => {
    const out = await described(
      await journeyFinding({ otherPaths: [OTHER_PATH], ...evidence }),
      undefined
    );
    expect(pathTitles(out)).toEqual(['Path 1', 'Path 2']);
    expect(afterTables(out)).toEqual(lines);
    expect(evidenceLabels(out)).toEqual([
      'verdict',
      'identitySource',
      'callers',
    ]);
    expect(out).not.toMatch(/otherPaths|morePaths/);
  });

  test.each([
    ['counted', { morePaths: 2 }, ['Path 1'], ['and 2 more']],
    [
      'only possible',
      { morePaths: 0, morePathsIsMinimum: true },
      ['Path 1'],
      ['there may be more'],
    ],
    ['none', { morePaths: 0 }, ['Journey path'], []],
  ])(
    'a finding that lists no other way, with more ways %s',
    async (_name, evidence, titles, lines) => {
      const out = await described(
        await journeyFinding({ otherPaths: [], ...evidence }),
        undefined
      );
      expect(pathTitles(out)).toEqual(titles);
      expect(sectionOf(out, titles[0])).toBe(AS_TABLE);
      expect(afterTables(out)).toEqual(lines);
      expect(out).not.toMatch(/otherPaths|morePaths/);
    }
  );

  test('every way ends as the verdict of the finding says, and a long one is cut as the first is', async () => {
    const out = await described(
      await journeyFinding({
        denyReachesSuccess: true,
        otherPaths: [[PATH[0], '[12 steps not shown]', PATH[3]]],
        morePaths: 0,
      }),
      undefined
    );
    for (const title of ['Path 1', 'Path 2'])
      expect(successComment(sectionOf(out, title))).toBe(
        'reached through an outcome of a proof step that should deny'
      );
    expect(tableRows(sectionOf(out, 'Path 2')).map((row) => row[0])).toEqual([
      '1',
      '2',
      '',
      '15',
      '16',
    ]);
  });

  test('on a narrow terminal every way is a numbered list, and the line about more ways follows the last', async () => {
    const out = await described(
      await journeyFinding({
        otherPaths: [OTHER_PATH],
        morePaths: 1000,
        morePathsIsMinimum: true,
      }),
      50
    );
    expect(sectionOf(out, 'Path 2')).toBe(
      [
        '  1. Start',
        '    EntryNode',
        '  2. Platform Username',
        '    ValidatedUsernameNode -> outcome',
        '  3. Timer Start',
        '    TimerStartNode -> outcome',
        '  4. Identify Existing User',
        '    IdentifyExistingUserNode -> true',
        '  5. Found',
        '    MessageNode -> true',
        '  6. Success',
        '    SuccessOutcomeNode -> reached with no proof',
        '    of who is asking',
      ].join('\n')
    );
    expect(out).toContain('\n\n  and at least 1000 more\n\n');
  });

  test('--json keeps the other ways and their count as the library gives them', async () => {
    const evidence = {
      otherPaths: [OTHER_PATH],
      morePaths: 3,
      morePathsIsMinimum: true,
    };
    const run = await journeyFinding(evidence);
    clear();
    await expect(describeSecurityFinding({ ...run, json: true })).resolves.toBe(
      true
    );
    expect(JSON.parse(stdout()).evidence).toEqual({
      path: PATH,
      verdict: 'UNGATED_DEFINITE',
      identitySource: true,
      callers: 0,
      ...evidence,
    });
  });

  test.each([
    ['ways that are no list', { otherPaths: 'none', morePaths: 1 }],
    ['a way that is no list', { otherPaths: [OTHER_PATH, 'x'], morePaths: 1 }],
    ['an empty way', { otherPaths: [[]], morePaths: 0 }],
    ['a count that is no count', { otherPaths: [OTHER_PATH], morePaths: -1 }],
    ['a count that is text', { otherPaths: [OTHER_PATH], morePaths: '3' }],
    [
      'a mark that is no yes or no',
      { otherPaths: [OTHER_PATH], morePaths: 1, morePathsIsMinimum: 'yes' },
    ],
    ['a count and no ways', { morePaths: 2 }],
    [
      'a way that is missing',
      {
        otherPaths: Object.assign(new Array(2), { 1: OTHER_PATH }),
        morePaths: 0,
      },
    ],
  ])(
    'evidence with %s is shown as it is, beside the one way',
    async (_name, evidence) => {
      const out = await described(await journeyFinding(evidence), undefined);
      expect(pathTitles(out)).toEqual(['Journey path']);
      expect(sectionOf(out, 'Journey path')).toBe(AS_TABLE);
      for (const key of Object.keys(evidence))
        expect(sectionOf(out, 'Evidence')).toContain(key);
    }
  );

  test.each([
    [
      'PROBABLY_GATED',
      'every way to Success that no known proof guards passes a custom step that seems to decide',
      'reached past a custom step that seems to decide, and no known proof',
    ],
    [
      'UNGATED_POSSIBLE',
      'a way to Success that no known proof guards passes a step that the scan cannot judge, or the journey is too large to follow',
      'reached past no step that is known to prove who is asking',
    ],
    ['UNGATED_DEFINITE', MEANING, 'reached with no proof of who is asking'],
    [
      'EMAIL_LINK_NOT_BOUND',
      'the only proof on a way to Success is an emailed link that is not shown to belong to the account',
      'reached with only an emailed link, not shown to belong to the account, as proof',
    ],
    [
      'GATE_CONDITION',
      'Success is reached through a side exit of a proof step, such as for an expired password',
      'reached through a side exit of a proof step',
    ],
  ])(
    'the verdict %s has its meaning, and its way ends as the verdict says',
    async (verdict, meaning, ending) => {
      const out = await described(await journeyFinding({ verdict }), undefined);
      expect(valueOf(out, 'verdict')).toBe(`${verdict}: ${meaning}`);
      expect(tableRows(pathOf(out)).pop().slice(1)).toEqual([
        'SuccessOutcomeNode',
        'Success',
        ending,
      ]);
    }
  );

  test.each([
    ['GATED', 'every way to Success passes a step that proves who is asking'],
    ['NO_SUCCESS_PATH', 'the journey cannot reach Success'],
  ])(
    'the verdict %s has its meaning, and no way ends in Success',
    async (verdict, meaning) => {
      const out = await described(await journeyFinding({ verdict }), undefined);
      expect(valueOf(out, 'verdict')).toBe(`${verdict}: ${meaning}`);
      expect(pathOf(out)).not.toContain('Success');
      expect(tableRows(pathOf(out))[0].slice(1)).toEqual([
        'EntryNode',
        'Start',
        '',
      ]);
    }
  );

  test('docs/SECURITY_WORKFLOW.md lists the seven verdicts', () => {
    const page = readFileSync(
      new URL('../../docs/SECURITY_WORKFLOW.md', import.meta.url),
      'utf8'
    );
    expect(
      [...page.matchAll(/^\| `([A-Z_]+)` \|/gm)].map((match) => match[1])
    ).toEqual([
      'GATED',
      'PROBABLY_GATED',
      'UNGATED_POSSIBLE',
      'UNGATED_DEFINITE',
      'EMAIL_LINK_NOT_BOUND',
      'GATE_CONDITION',
      'NO_SUCCESS_PATH',
    ]);
  });

  test('a way through an outcome that should deny ends by saying so', async () => {
    const out = await described(
      await journeyFinding({ denyReachesSuccess: true }),
      undefined
    );
    // a key this long makes the evidence a list: the verdict and its meaning are one item, the path its own section
    expect(out).toContain(`  verdict\n    UNGATED_DEFINITE: ${MEANING}\n`);
    expect(successComment(pathOf(out))).toBe(
      'reached through an outcome of a proof step that should deny'
    );
  });

  test('a way that was cut in the middle is still whole, and the numbers after the cut are the positions on the way', async () => {
    const run = await journeyFinding({
      path: [PATH[0], '[12 steps not shown]', PATH[3]],
    });
    // the marker of the steps left out has no number of its own: the step after it is counted past the twelve
    expect(tableRows(pathOf(await described(run, undefined)))).toEqual([
      ['1', 'EntryNode', 'Start', ''],
      ['2', 'ValidatedUsernameNode', 'Platform Username', 'outcome'],
      ['', '', '[12 steps not shown]', ''],
      ['15', 'MessageNode', 'Not Found', 'true'],
      [
        '16',
        'SuccessOutcomeNode',
        'Success',
        'reached with no proof of who is asking',
      ],
    ]);
    expect(pathOf(await described(run, 50))).toBe(
      [
        '  1. Start',
        '    EntryNode',
        '  2. Platform Username',
        '    ValidatedUsernameNode -> outcome',
        '  [12 steps not shown]',
        '  15. Not Found',
        '    MessageNode -> true',
        '  16. Success',
        '    SuccessOutcomeNode -> reached with no proof',
        '    of who is asking',
      ].join('\n')
    );
  });

  test.each([
    [
      'a journey that was not verified',
      ['[not verified: the journey has more than 200000 paths to follow]'],
    ],
    [
      'a journey that was not analysed',
      [
        '[not analysed: the journey has 20001 nodes, more than the 20000 that are followed]',
      ],
    ],
  ])(
    'the marker of %s is written as it is, with no table, no Start and no Success',
    async (_name, path) => {
      const out = await described(
        await journeyFinding({ verdict: 'UNGATED_POSSIBLE', path }),
        undefined
      );
      expect(pathOf(out)).toBe(`  ${path[0]}`);
    }
  );

  test('a label that is no step is a row of its own, and such a way does not end in Success', async () => {
    const out = await described(
      await journeyFinding({
        path: [PATH[0], 'something else', { a: 1 }],
      }),
      undefined
    );
    expect(tableRows(pathOf(out))).toEqual([
      ['1', 'EntryNode', 'Start', ''],
      ['2', 'ValidatedUsernameNode', 'Platform Username', 'outcome'],
      ['', '', 'something else', ''],
      ['', '', '{"a": 1}', ''],
    ]);
  });

  test('brackets in a name or an outcome stay in their column, and what a tenant says is written out', async () => {
    const out = await described(
      await journeyFinding({
        path: [
          'Ask [v2] again[PageNode]outcome',
          'Menu[ChoiceCollectorNode]Sign up [email]',
          `Say\u001b[31m\nit[MessageNode]tr\u202eue`,
          '[TimerStartNode]outcome',
          'Page[PageNode]1b52a7e0-4019-40fa-958a-15a49870e901-true',
        ],
      }),
      undefined
    );
    expect(
      tableRows(pathOf(out))
        .slice(1, -1)
        .map((row) => row.slice(1))
    ).toEqual([
      ['PageNode', 'Ask [v2] again', 'outcome'],
      ['ChoiceCollectorNode', 'Menu', 'Sign up [email]'],
      ['MessageNode', 'Say\\x1b[31m\\x0ait', 'tr\\u{202e}ue'],
      ['TimerStartNode', '(no name)', 'outcome'],
      // the outcome of a node in a page has the id of that node in front, which is left out
      ['PageNode', 'Page', 'true'],
    ]);
    expect(out).not.toContain('\u001b');
    expect(out).not.toContain('\u202e');
  });

  test('a path that is not there, or a subject that is no journey, leaves the evidence as it was', async () => {
    const empty = await described(
      await journeyFinding({ path: [], verdict: 'NO_SUCCESS_PATH' }),
      undefined
    );
    expect(empty.split('\n')).not.toContain('Journey path');
    expect(sectionRows(empty, 'Evidence').map(([label]) => label)).toContain(
      'path'
    );
    const other = await described(
      await journeyFinding({}, 'Realm > <settings>', {
        type: 'authn-settings',
        id: 'alpha',
      }),
      undefined
    );
    expect(other.split('\n')).not.toContain('Journey path');
    expect(valueOf(other, 'verdict')).toBe('UNGATED_DEFINITE');
    expect(sectionRows(other, 'Evidence')[0]).toEqual(['path', PATH]);
    expect(valueOf(other, 'In the console')).toBe('Realm > alpha');
  });

  test.each([
    ['Journeys > <journey>', 'Journeys > Sample'],
    [
      '<realm> > Journeys > <journey> > <journey>',
      'alpha > Journeys > Sample > Sample',
    ],
    // a placeholder that names something else stays as it is
    [
      'Journeys > <journey> > <node> > <journeys> > <Journey>',
      'Journeys > Sample > <node> > <journeys> > <Journey>',
    ],
  ])(
    'the console route %s of a layer is filled in for the finding',
    async (route, filled) => {
      const out = await described(await journeyFinding({}, route), undefined);
      expect(valueOf(out, 'In the console')).toBe(filled);
    }
  );

  test('the last part of another subject type names its placeholder, and a name is never read as a pattern', async () => {
    const out = await described(
      await journeyFinding({}, 'Applications > <client> > <oauth2-client>', {
        type: 'oauth2-client',
        id: "my$&app$'",
      }),
      undefined
    );
    expect(valueOf(out, 'In the console')).toBe(
      "Applications > my$&app$' > my$&app$'"
    );
  });

  test('check describe has no finding, so it prints the route of the layer as it is', async () => {
    clear();
    await expect(
      describeSecurityCheck('acme.lockout-levels', {
        ...options(),
        checks: ['acme.lockout-levels'],
        catalogue: [layer('Journeys > <journey>')],
        customLayerWarning: false,
      })
    ).resolves.toBe(true);
    expect(valueOf(stdout(), 'In the console')).toBe('Journeys > <journey>');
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
    expect(valueOf(lines.join('\n'), 'Subject')).toBe('authn-settings/alpha');
  });

  test('prints a step with the parts it has: a condition is a condition, not a change from nothing to nothing', async () => {
    const lines = await describeText();
    const steps = rowsOf(sectionOf(lines.join('\n'), 'Mitigation') ?? '').find(
      ([label]) => label === 'Steps'
    );
    expect(steps[1]).toEqual([
      'set: accountlockout.loginFailureLockoutMode: false -> true',
      'assert: accountlockout.loginFailureLockoutMode eq true',
    ]);
    expect(stdout()).not.toContain('undefined');
  });
});

describe('the local verbs', () => {
  test('check list shows the definitions that were not loaded only when it is asked to', async () => {
    const old = { config: missingConfig, versions: { lib: '5.0.0-70' } };
    await expect(
      listSecurityChecks({ ...old, skipped: true, long: true })
    ).resolves.toBe(true);
    expect(stdout()).toContain('not loaded (check)');
    expect(stdout()).toContain('needs frodo-lib >= 5.0.0-71');
    clear();
    await expect(
      listSecurityChecks({ ...old, skipped: false, long: true })
    ).resolves.toBe(true);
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
    expect(stdout()).toMatch(/\(frodo\): 40\/40 checks; sha256 [0-9a-f]{64}/);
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
      expect(valueOf(stdout(), 'Risk')).toBe(
        'LOW (risk set by custom layer acme-policy)'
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

  test('a run that stops at a local file prints [] too, with and without a named realm', async () => {
    const notJson = options().baseline;
    writeFileSync(notJson, 'not json');
    for (const run of [scanSecurity, diffSecurityBaseline]) {
      for (const extra of [{}, { realm: undefined }]) {
        clear();
        await expect(run({ ...options(), ...extra, ...json })).resolves.toBe(1);
        expect(JSON.parse(stdout())).toEqual([]);
        clear();
        await expect(
          run({ ...options(), ...extra, ...json, policy: notJson })
        ).resolves.toBe(1);
        expect(JSON.parse(stdout())).toEqual([]);
      }
    }
    // a diff without a baseline
    rmSync(notJson);
    clear();
    await expect(diffSecurityBaseline({ ...options(), ...json })).resolves.toBe(
      1
    );
    expect(JSON.parse(stdout())).toEqual([]);
  });

  test('a run that refuses a baseline of another environment prints []', async () => {
    // only a file that is found by its derived name is refused: a named one gets a warning
    const derived = { ...options(), baseline: undefined };
    state.setDirectory(work);
    state.setAlias('');
    state.setHost('https://openam-matrix.example.com/am');
    await expect(createSecurityBaseline(derived)).resolves.toBe(true);
    const folder = join(work, '.frodo', 'security-scan');
    const [name] = readdirSync(folder);
    const file = join(folder, name);
    const baseline = JSON.parse(readFileSync(file, 'utf8'));
    baseline.environment.host = 'https://openam-zion.example.com/am';
    writeFileSync(file, JSON.stringify(baseline));
    for (const run of [scanSecurity, diffSecurityBaseline]) {
      clear();
      await expect(run({ ...derived, ...json })).resolves.toBe(1);
      expect(JSON.parse(stdout())).toEqual([]);
    }
  });

  test('a run for the one realm that is named prints that report, and [] when the realm could not be scanned', async () => {
    await scanSecurity({ ...options(), ...json });
    expect(JSON.parse(stdout()).environment.realms).toEqual(['/alpha']);
    clear();
    scanThrowsOn([1]);
    await expect(scanSecurity({ ...options(), ...json })).resolves.toBe(1);
    expect(JSON.parse(stdout())).toEqual([]);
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
    expect(loaded.checks).toHaveLength(14);
    expect(loaded.notLoaded).toHaveLength(26);
    expect(
      loaded.notLoaded.every((entry) =>
        /^needs frodo-lib >= 5\.0\.0-(72|78|98)$/.test(entry.reason)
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

  test('the guides of `scan --references` are a block headed `Guides:`: each a title and, below it, its URL or the sentence that there is none', async () => {
    libraryReports((report) => ({
      ...report,
      findings: report.findings.map((finding) => ({
        ...finding,
        documentation: [
          {
            reference: 'acme:one',
            title: 'Lockout in the realm',
            url: 'https://docs.example.invalid/lockout',
          },
          { reference: 'acme:two', title: 'A guide without a link' },
          { reference: 'acme:three' },
        ],
      })),
    }));
    await expect(
      scanSecurity({ ...options(), references: true })
    ).resolves.toBe(1);
    const lines = stdout().split('\n');
    const at = lines.indexOf('Guides:');
    expect(lines.slice(at, at + 7)).toEqual([
      'Guides:',
      '  Lockout in the realm',
      '    https://docs.example.invalid/lockout',
      '  A guide without a link',
      '    No URL is registered for this reference.',
      '  Unresolved documentation reference: acme:three',
      '    No URL is registered for this reference.',
    ]);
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
            strategy: 'assisted',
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

  /** The layer with another word for the strategy of its check. */
  const writeStrategy = (strategy) => {
    const layer = customLayer();
    layer.checks[0].mitigation[0].strategy = strategy;
    const file = join(work, 'strategy-layer.json');
    writeFileSync(file, JSON.stringify(layer));
    return file;
  };

  test('check validate accepts an assisted mitigation of a check of your own, with no opt-in', async () => {
    local.config = missingConfig;
    await expect(validateSecurityChecks([writeLayer()], local)).resolves.toBe(
      0
    );
    expect(stdout()).toMatch(
      /^(\d+)\/\1 inline tests passed; 0 definition problems$/m
    );
    // a script alone does not make a check of your own assisted, and it is said
    expect(stderr()).toContain('have a script and read `manual`: ');
  });

  test.each([
    ['guarded', 'the strategy "guarded" is now "assisted"'],
    [
      'automatic',
      'the strategy "automatic" was removed, the strategies are "assisted" and "manual"',
    ],
  ])(
    'check validate refuses the old strategy %s, naming the word to write, once',
    async (strategy, reason) => {
      local.config = missingConfig;
      await expect(
        validateSecurityChecks([writeStrategy(strategy)], local)
      ).resolves.toBe(1);
      expect(count(stderr(), new RegExp(reason, 'g'))).toBe(1);
      expect(stdout()).toContain('1 definition problems');
    }
  );

  test('the key allowCustomAutomatic of the configuration is not read', async () => {
    const status = jest.spyOn(frodo.security.checks, 'status');
    try {
      const config = join(work, 'config.json');
      writeFileSync(config, JSON.stringify({ allowCustomAutomatic: true }));
      await expect(statusSecurityChecks({ ...local, config })).resolves.toBe(
        true
      );
      expect(status).toHaveBeenCalledTimes(1);
      expect(status.mock.calls[0][0]).not.toHaveProperty(
        'allowCustomAutomatic'
      );
    } finally {
      status.mockRestore();
    }
  });

  test('check validate says a definition that was not loaded once', async () => {
    local.config = missingConfig;
    const layer = writeLayer();
    await expect(
      validateSecurityChecks([layer], {
        ...local,
        versions: { lib: '5.0.0-70' },
      })
    ).resolves.toBe(0);
    expect(count(stderr(), /acme\.lockout-count/g)).toBe(1);
  });

  test('check status warns about a custom layer, unless the configuration silences the warning', async () => {
    const layer = writeLayer();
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
    expect(valueOf(stdout(), 'Check')).toBe('authn.lockout-disabled');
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

describe('the findings of the bundled checks, whose evidence keys are long', () => {
  /** What each check reads, as its own inline tests have it (two of the checks have none), so that a finding is real. */
  const DATA = {
    'authn.lockout-disabled': {
      accountlockout: { loginFailureLockoutMode: false, loginFailureCount: 5 },
    },
    'oauth2.client.idtoken-not-encrypted': [
      {
        _id: 'c1',
        coreOAuth2ClientConfig: { scopes: ['openid', 'profile'] },
        signEncOAuth2ClientConfig: { idTokenEncryptionEnabled: false },
      },
    ],
    'oauth2.client.implicit-grant': [
      {
        _id: 'c1',
        advancedOAuth2ClientConfig: {
          grantTypes: ['authorization_code', 'implicit'],
        },
      },
    ],
    'authn.demo-key-alias': { security: { keyAlias: 'test' } },
  };

  /**
   * What frodo-lib 5.0.0-80 says of these three findings, kept here so that the next text of the library (the route
   * texts of the next release are already merged) does not move the pins below. Everything else of a finding (its id,
   * its check, its family, its risk, its subject, its evidence, its steps) is the library's own.
   */
  const TEXT = {
    'authn.lockout-disabled': {
      title: 'Account lockout is not enabled for the realm',
      riskRationale:
        'Loss of this protection applies to accounts across the realm. Other controls such as MFA, password policy, and upstream rate limiting affect the remaining exposure.',
      explanation:
        'This realm does not lock accounts after repeated failed logins. An attacker can therefore keep making online password guesses without triggering this realm-level protection, increasing the chance of account takeover when passwords are weak or reused.',
      summary:
        'Enable lockout. With the duration left at 0 this is persistent lockout, which the guide recommends (a positive duration of at least 15 minutes is the alternative).',
      preconditions: [
        'Persistent lockout sets the account to inactive until an administrator unlocks it. Is the helpdesk process ready?',
        'A revert turns lockout off again. With persistent lockout (lockout duration 0), accounts that were locked in the meantime stay inactive until an administrator reactivates each of them; with a lockout duration, they unlock when it ends.',
        'Persistent lockout lets an attacker lock a known user out with failed attempts. Decide whether a duration lockout fits better.',
      ],
      console: 'Realm > Authentication > Settings > Account Lockout',
      documentation: [
        {
          title: 'Advanced Identity Cloud — Account lockout',
          url: 'https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#account-lockout',
        },
        {
          title: 'PingAM 8 — Account lockout',
          url: 'https://docs.pingidentity.com/pingam/8/security/account-lockout.html',
        },
      ],
    },
    'oauth2.client.idtoken-not-encrypted': {
      title: 'OIDC client "c1" receives unencrypted ID tokens',
      riskRationale:
        'This is an information-exposure risk, not proof of an authentication bypass. TLS protects transport, but it does not protect claims after a token reaches a client, log, or other storage.',
      explanation:
        'An OpenID Connect ID token can contain identity claims and other personal or authorization-related information. Without token encryption, any party that obtains the token can read those claims, rather than only the intended recipient.',
      summary:
        "Enable ID token encryption and give the client a public key it can decrypt with; enabling it without the client's key breaks sign-in.",
      preconditions: [],
      console: 'Applications > client > Advanced > ID Token Encryption',
      documentation: [
        {
          title: 'Advanced Identity Cloud — Encrypt OIDC ID tokens',
          url: 'https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#encrypt-oidc-id-tokens',
        },
      ],
    },
    'oauth2.client.implicit-grant': {
      title: 'Client c1 allows the implicit grant',
      riskRationale:
        'The grant creates a weaker delivery path for bearer tokens, but the practical exposure depends on the client and its token lifetimes and browser environment.',
      explanation:
        'The implicit grant returns tokens through the browser’s redirect response rather than through a code exchange with client authentication and PKCE. This expands token exposure in browser-controlled contexts and lacks the protections of the recommended authorization-code flow.',
      summary:
        'Remove the implicit grant from the client. Applications that still use it must move to the authorization code grant with PKCE first.',
      preconditions: [
        'Confirm the client does not use the grant; the client stops working if it does.',
      ],
      console: 'Applications > client > Advanced > Grant types',
      documentation: [
        {
          title: 'PingAM 8 — Implicit grant',
          url: 'https://docs.pingidentity.com/pingam/8/am-oauth2/oauth2-implicit-grant.html',
        },
      ],
    },
  };

  /** The finding of the check, as the library reports it, with its texts as they are kept above. */
  const withTheirText = (finding) => {
    const text = TEXT[finding.check];
    return {
      title: text.title,
      riskRationale: text.riskRationale,
      explanation: text.explanation,
      mitigation: finding.mitigation.map((plan) => ({
        ...plan,
        summary: text.summary,
        preconditions: plan.preconditions.map((precondition, index) => ({
          ...precondition,
          message: text.preconditions[index],
        })),
        manual: { ...plan.manual, console: text.console },
      })),
      // as many guides as are kept above: the library may list more than it did
      documentation: text.documentation.map((guide, index) => ({
        ...finding.documentation[index],
        ...guide,
      })),
    };
  };

  const scanned = async (checkId, data) => {
    const run = {
      ...options(),
      checks: [checkId],
      readSource: () => data,
      // the list that the search by id reads (of the clients, the journeys and the other sources that have one), as
      // the source has it
      listers: Object.fromEntries(
        [
          'oauth2-clients',
          'journeys',
          'idm-access',
          'env-certificates',
          'oauth2-jwks',
          'saml-entities',
          'secret-mappings',
          'secret-mapping-targets',
        ].map((source) => [
          source,
          () => ({ ids: [data].flat().map((item) => item._id) }),
        ])
      ),
      customLayerWarning: false,
    };
    clear();
    await scanSecurity({ ...run, json: true });
    return { run, found: JSON.parse(stdout()).findings[0] };
  };

  /** What `describe` prints of the finding of a check at a terminal of that width (none: stdout is not one). */
  const describeReal = async (
    checkId,
    columns,
    texts = true,
    data = DATA[checkId]
  ) => {
    const { run, found } = await scanned(checkId, data);
    libraryReports((report) => ({
      ...report,
      findings: report.findings.map((finding) => ({
        ...finding,
        ...(texts ? withTheirText(finding) : {}),
      })),
    }));
    clear();
    await asTerminal(columns, () =>
      expect(
        describeSecurityFinding({ ...run, findingId: found.id })
      ).resolves.toBe(true)
    );
    return stdout();
  };

  const LOCKOUT_80 = [
    'SEC-ATH-5A9D4C1D: Account lockout is not enabled for the realm',
    '',
    'Check         │authn.lockout-disabled',
    'Family        │Authentication (ATH)',
    'Risk          │HIGH',
    'Mitigation    │assisted',
    'Definition    │Bundled with Frodo',
    'Subject       │authn-settings/alpha',
    'Severity      │Loss of this protection applies to accounts across the realm.',
    '              │Other controls such as MFA, password policy, and upstream rate',
    '              │limiting affect the remaining exposure.',
    'Impact        │This realm does not lock accounts after repeated failed logins.',
    '              │An attacker can therefore keep making online password guesses',
    '              │without triggering this realm-level protection, increasing the',
    '              │chance of account takeover when passwords are weak or reused.',
    '',
    'Evidence',
    '  accountlockout.loginFailureLockoutMode',
    '    false',
    '  accountlockout.loginFailureCount',
    '    5',
    '',
    'Mitigation',
    'Summary       │Enable lockout. With the duration left at 0 this is persistent',
    '              │lockout, which the guide recommends (a positive duration of at',
    '              │least 15 minutes is the alternative).',
    'Steps         │set: accountlockout.loginFailureLockoutMode: false -> true',
    '              │assert: accountlockout.loginFailureLockoutMode eq true',
    'Preconditions │confirm: Persistent lockout sets the account to inactive until',
    '              │an administrator unlocks it. Is the helpdesk process ready?',
    '              │confirm: A revert turns lockout off again. With persistent',
    '              │lockout (lockout duration 0), accounts that were locked in the',
    '              │meantime stay inactive until an administrator reactivates each',
    '              │of them; with a lockout duration, they unlock when it ends.',
    '              │confirm: Persistent lockout lets an attacker lock a known user',
    '              │out with failed attempts. Decide whether a duration lockout fits',
    '              │better.',
    'In the console│Realm > Authentication > Settings > Account Lockout',
    '  Run: frodo security mitigate -i SEC-ATH-5A9D4C1D --level 1',
    '',
    'Guides',
    '  Advanced Identity Cloud — Account lockout',
    '    https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#account-lockout',
    '  PingAM 8 — Account lockout',
    '    https://docs.pingidentity.com/pingam/8/security/account-lockout.html',
  ].join('\n');

  const LOCKOUT_120 = [
    'SEC-ATH-5A9D4C1D: Account lockout is not enabled for the realm',
    '',
    'Check         │authn.lockout-disabled',
    'Family        │Authentication (ATH)',
    'Risk          │HIGH',
    'Mitigation    │assisted',
    'Definition    │Bundled with Frodo',
    'Subject       │authn-settings/alpha',
    'Severity      │Loss of this protection applies to accounts across the realm. Other controls such as MFA, password',
    '              │policy, and upstream rate limiting affect the remaining exposure.',
    'Impact        │This realm does not lock accounts after repeated failed logins. An attacker can therefore keep making',
    '              │online password guesses without triggering this realm-level protection, increasing the chance of account',
    '              │takeover when passwords are weak or reused.',
    '',
    'Evidence',
    '  accountlockout.loginFailureLockoutMode',
    '    false',
    '  accountlockout.loginFailureCount',
    '    5',
    '',
    'Mitigation',
    'Summary       │Enable lockout. With the duration left at 0 this is persistent lockout, which the guide recommends (a',
    '              │positive duration of at least 15 minutes is the alternative).',
    'Steps         │set: accountlockout.loginFailureLockoutMode: false -> true',
    '              │assert: accountlockout.loginFailureLockoutMode eq true',
    'Preconditions │confirm: Persistent lockout sets the account to inactive until an administrator unlocks it. Is the',
    '              │helpdesk process ready?',
    '              │confirm: A revert turns lockout off again. With persistent lockout (lockout duration 0), accounts that',
    '              │were locked in the meantime stay inactive until an administrator reactivates each of them; with a',
    '              │lockout duration, they unlock when it ends.',
    '              │confirm: Persistent lockout lets an attacker lock a known user out with failed attempts. Decide whether',
    '              │a duration lockout fits better.',
    'In the console│Realm > Authentication > Settings > Account Lockout',
    '  Run: frodo security mitigate -i SEC-ATH-5A9D4C1D --level 1',
    '',
    'Guides',
    '  Advanced Identity Cloud — Account lockout',
    '    https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#account-lockout',
    '  PingAM 8 — Account lockout',
    '    https://docs.pingidentity.com/pingam/8/security/account-lockout.html',
  ].join('\n');

  const LOCKOUT_PIPE = [
    'SEC-ATH-5A9D4C1D: Account lockout is not enabled for the realm',
    '',
    'Check         │authn.lockout-disabled',
    'Family        │Authentication (ATH)',
    'Risk          │HIGH',
    'Mitigation    │assisted',
    'Definition    │Bundled with Frodo',
    'Subject       │authn-settings/alpha',
    'Severity      │Loss of this protection applies to accounts across the realm. Other controls such as MFA, password policy, and upstream rate limiting affect the remaining exposure.',
    'Impact        │This realm does not lock accounts after repeated failed logins. An attacker can therefore keep making online password guesses without triggering this realm-level protection, increasing the chance of account takeover when passwords are weak or reused.',
    '',
    'Evidence',
    '  accountlockout.loginFailureLockoutMode',
    '    false',
    '  accountlockout.loginFailureCount',
    '    5',
    '',
    'Mitigation',
    'Summary       │Enable lockout. With the duration left at 0 this is persistent lockout, which the guide recommends (a positive duration of at least 15 minutes is the alternative).',
    'Steps         │set: accountlockout.loginFailureLockoutMode: false -> true',
    '              │assert: accountlockout.loginFailureLockoutMode eq true',
    'Preconditions │confirm: Persistent lockout sets the account to inactive until an administrator unlocks it. Is the helpdesk process ready?',
    '              │confirm: A revert turns lockout off again. With persistent lockout (lockout duration 0), accounts that were locked in the meantime stay inactive until an administrator reactivates each of them; with a lockout duration, they unlock when it ends.',
    '              │confirm: Persistent lockout lets an attacker lock a known user out with failed attempts. Decide whether a duration lockout fits better.',
    'In the console│Realm > Authentication > Settings > Account Lockout',
    '  Run: frodo security mitigate -i SEC-ATH-5A9D4C1D --level 1',
    '',
    'Guides',
    '  Advanced Identity Cloud — Account lockout',
    '    https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#account-lockout',
    '  PingAM 8 — Account lockout',
    '    https://docs.pingidentity.com/pingam/8/security/account-lockout.html',
  ].join('\n');

  const IDTOKEN_80 = [
    'SEC-OA2-19B516F6: OIDC client "c1" receives unencrypted ID tokens',
    '',
    'Check         │oauth2.client.idtoken-not-encrypted',
    'Family        │OAuth 2.0 / OpenID Connect (OA2)',
    'Risk          │LOW',
    'Mitigation    │manual',
    'Definition    │Bundled with Frodo',
    'Subject       │oauth2-client/c1',
    'Severity      │This is an information-exposure risk, not proof of an',
    '              │authentication bypass. TLS protects transport, but it does not',
    '              │protect claims after a token reaches a client, log, or other',
    '              │storage.',
    'Impact        │An OpenID Connect ID token can contain identity claims and other',
    '              │personal or authorization-related information. Without token',
    '              │encryption, any party that obtains the token can read those',
    '              │claims, rather than only the intended recipient.',
    '',
    'Evidence',
    '  signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
    '    false',
    '',
    'Mitigation',
    'Summary       │Enable ID token encryption and give the client a public key it',
    "              │can decrypt with; enabling it without the client's key breaks",
    '              │sign-in.',
    'In the console│Applications > client > Advanced > ID Token Encryption',
    '',
    'Guides',
    '  Advanced Identity Cloud — Encrypt OIDC ID tokens',
    '    https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#encrypt-oidc-id-tokens',
  ].join('\n');

  const IDTOKEN_120 = [
    'SEC-OA2-19B516F6: OIDC client "c1" receives unencrypted ID tokens',
    '',
    'Check         │oauth2.client.idtoken-not-encrypted',
    'Family        │OAuth 2.0 / OpenID Connect (OA2)',
    'Risk          │LOW',
    'Mitigation    │manual',
    'Definition    │Bundled with Frodo',
    'Subject       │oauth2-client/c1',
    'Severity      │This is an information-exposure risk, not proof of an authentication bypass. TLS protects transport, but',
    '              │it does not protect claims after a token reaches a client, log, or other storage.',
    'Impact        │An OpenID Connect ID token can contain identity claims and other personal or authorization-related',
    '              │information. Without token encryption, any party that obtains the token can read those claims, rather',
    '              │than only the intended recipient.',
    '',
    'Evidence',
    '  signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
    '    false',
    '',
    'Mitigation',
    'Summary       │Enable ID token encryption and give the client a public key it can decrypt with; enabling it without the',
    "              │client's key breaks sign-in.",
    'In the console│Applications > client > Advanced > ID Token Encryption',
    '',
    'Guides',
    '  Advanced Identity Cloud — Encrypt OIDC ID tokens',
    '    https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#encrypt-oidc-id-tokens',
  ].join('\n');

  const IDTOKEN_PIPE = [
    'SEC-OA2-19B516F6: OIDC client "c1" receives unencrypted ID tokens',
    '',
    'Check         │oauth2.client.idtoken-not-encrypted',
    'Family        │OAuth 2.0 / OpenID Connect (OA2)',
    'Risk          │LOW',
    'Mitigation    │manual',
    'Definition    │Bundled with Frodo',
    'Subject       │oauth2-client/c1',
    'Severity      │This is an information-exposure risk, not proof of an authentication bypass. TLS protects transport, but it does not protect claims after a token reaches a client, log, or other storage.',
    'Impact        │An OpenID Connect ID token can contain identity claims and other personal or authorization-related information. Without token encryption, any party that obtains the token can read those claims, rather than only the intended recipient.',
    '',
    'Evidence',
    '  signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
    '    false',
    '',
    'Mitigation',
    "Summary       │Enable ID token encryption and give the client a public key it can decrypt with; enabling it without the client's key breaks sign-in.",
    'In the console│Applications > client > Advanced > ID Token Encryption',
    '',
    'Guides',
    '  Advanced Identity Cloud — Encrypt OIDC ID tokens',
    '    https://docs.pingidentity.com/pingoneaic/planning/plan-security.html#encrypt-oidc-id-tokens',
  ].join('\n');

  const IMPLICIT_80 = [
    'SEC-OA2-57F0B9CB: Client c1 allows the implicit grant',
    '',
    'Check         │oauth2.client.implicit-grant',
    'Family        │OAuth 2.0 / OpenID Connect (OA2)',
    'Risk          │MEDIUM',
    'Mitigation    │manual',
    'Definition    │Bundled with Frodo',
    'Subject       │oauth2-client/c1',
    'Severity      │The grant creates a weaker delivery path for bearer tokens, but',
    '              │the practical exposure depends on the client and its token',
    '              │lifetimes and browser environment.',
    'Impact        │The implicit grant returns tokens through the browser’s redirect',
    '              │response rather than through a code exchange with client',
    '              │authentication and PKCE. This expands token exposure in',
    '              │browser-controlled contexts and lacks the protections of the',
    '              │recommended authorization-code flow.',
    '',
    'Evidence',
    '  advancedOAuth2ClientConfig.grantTypes',
    '    authorization_code',
    '    implicit',
    '',
    'Mitigation',
    'Summary       │Remove the implicit grant from the client. Applications that',
    '              │still use it must move to the authorization code grant with PKCE',
    '              │first.',
    'Steps         │remove-values: advancedOAuth2ClientConfig.grantTypes:',
    '              │["authorization_code", "implicit"] -> ["authorization_code"]',
    '              │assert: {"not": {"op": "containsAny", "path":',
    '              │"advancedOAuth2ClientConfig.grantTypes", "value": ["implicit"]}}',
    'Preconditions │traffic: Confirm the client does not use the grant; the client',
    '              │stops working if it does.',
    'In the console│Applications > client > Advanced > Grant types',
    '',
    'Guides',
    '  PingAM 8 — Implicit grant',
    '    https://docs.pingidentity.com/pingam/8/am-oauth2/oauth2-implicit-grant.html',
  ].join('\n');

  const IMPLICIT_120 = [
    'SEC-OA2-57F0B9CB: Client c1 allows the implicit grant',
    '',
    'Check         │oauth2.client.implicit-grant',
    'Family        │OAuth 2.0 / OpenID Connect (OA2)',
    'Risk          │MEDIUM',
    'Mitigation    │manual',
    'Definition    │Bundled with Frodo',
    'Subject       │oauth2-client/c1',
    'Severity      │The grant creates a weaker delivery path for bearer tokens, but the practical exposure depends on the',
    '              │client and its token lifetimes and browser environment.',
    'Impact        │The implicit grant returns tokens through the browser’s redirect response rather than through a code',
    '              │exchange with client authentication and PKCE. This expands token exposure in browser-controlled contexts',
    '              │and lacks the protections of the recommended authorization-code flow.',
    '',
    'Evidence',
    '  advancedOAuth2ClientConfig.grantTypes',
    '    authorization_code',
    '    implicit',
    '',
    'Mitigation',
    'Summary       │Remove the implicit grant from the client. Applications that still use it must move to the authorization',
    '              │code grant with PKCE first.',
    'Steps         │remove-values: advancedOAuth2ClientConfig.grantTypes: ["authorization_code", "implicit"] ->',
    '              │["authorization_code"]',
    '              │assert: {"not": {"op": "containsAny", "path": "advancedOAuth2ClientConfig.grantTypes", "value":',
    '              │["implicit"]}}',
    'Preconditions │traffic: Confirm the client does not use the grant; the client stops working if it does.',
    'In the console│Applications > client > Advanced > Grant types',
    '',
    'Guides',
    '  PingAM 8 — Implicit grant',
    '    https://docs.pingidentity.com/pingam/8/am-oauth2/oauth2-implicit-grant.html',
  ].join('\n');

  const IMPLICIT_PIPE = [
    'SEC-OA2-57F0B9CB: Client c1 allows the implicit grant',
    '',
    'Check         │oauth2.client.implicit-grant',
    'Family        │OAuth 2.0 / OpenID Connect (OA2)',
    'Risk          │MEDIUM',
    'Mitigation    │manual',
    'Definition    │Bundled with Frodo',
    'Subject       │oauth2-client/c1',
    'Severity      │The grant creates a weaker delivery path for bearer tokens, but the practical exposure depends on the client and its token lifetimes and browser environment.',
    'Impact        │The implicit grant returns tokens through the browser’s redirect response rather than through a code exchange with client authentication and PKCE. This expands token exposure in browser-controlled contexts and lacks the protections of the recommended authorization-code flow.',
    '',
    'Evidence',
    '  advancedOAuth2ClientConfig.grantTypes',
    '    authorization_code',
    '    implicit',
    '',
    'Mitigation',
    'Summary       │Remove the implicit grant from the client. Applications that still use it must move to the authorization code grant with PKCE first.',
    'Steps         │remove-values: advancedOAuth2ClientConfig.grantTypes: ["authorization_code", "implicit"] -> ["authorization_code"]',
    '              │assert: {"not": {"op": "containsAny", "path": "advancedOAuth2ClientConfig.grantTypes", "value": ["implicit"]}}',
    'Preconditions │traffic: Confirm the client does not use the grant; the client stops working if it does.',
    'In the console│Applications > client > Advanced > Grant types',
    '',
    'Guides',
    '  PingAM 8 — Implicit grant',
    '    https://docs.pingidentity.com/pingam/8/am-oauth2/oauth2-implicit-grant.html',
  ].join('\n');

  test.each([
    ['authn.lockout-disabled', '80', 80, LOCKOUT_80],
    ['authn.lockout-disabled', '120', 120, LOCKOUT_120],
    ['authn.lockout-disabled', 'no', undefined, LOCKOUT_PIPE],
    ['oauth2.client.idtoken-not-encrypted', '80', 80, IDTOKEN_80],
    ['oauth2.client.idtoken-not-encrypted', '120', 120, IDTOKEN_120],
    ['oauth2.client.idtoken-not-encrypted', 'no', undefined, IDTOKEN_PIPE],
    ['oauth2.client.implicit-grant', '80', 80, IMPLICIT_80],
    ['oauth2.client.implicit-grant', '120', 120, IMPLICIT_120],
    ['oauth2.client.implicit-grant', 'no', undefined, IMPLICIT_PIPE],
  ])(
    'the finding of %s prints exactly this at %s columns',
    async (checkId, _label, columns, expected) => {
      expect(await describeReal(checkId, columns)).toBe(expected);
    }
  );

  test.each([20, 30])(
    'no label of a finding is cut inside a word at %i columns: the label column is 14 wide',
    async (columns) => {
      const out = await describeReal('authn.lockout-disabled', columns);
      const labels = out
        .split('\n')
        .filter((line) => line.includes('│'))
        .map((line) => line.slice(0, line.indexOf('│')));
      expect(new Set(labels.map((label) => label.length))).toEqual(
        new Set([14])
      );
      // `Preconditions` has 13 characters and `In the console` 14: both stand whole in the column
      expect(labels).toContain('Preconditions ');
      expect(labels).toContain('In the console');
    }
  );

  test('no evidence key of any bundled check is cut, at any width, and the label column of the other rows stays short', async () => {
    const loaded = frodo.security.checks.load({
      versions: { lib: RUNTIME_LIB },
    });
    expect(loaded.checks.length).toBeGreaterThanOrEqual(40);
    // each key longer than a label can be, once for the check it belongs to (not once for each width)
    const longKeys = new Set();
    for (const check of loaded.checks) {
      const data =
        DATA[check.id] ??
        check.tests?.find((entry) => entry.expect === 'finding')?.data;
      // a check without data of its own would be a check that this test does not look at
      expect([check.id, data === undefined]).toEqual([check.id, false]);
      const { found } = await scanned(check.id, data);
      expect([check.id, found === undefined]).toEqual([check.id, false]);
      for (const columns of [40, 60, 80, 120, 183, undefined]) {
        const out = await describeReal(check.id, columns, false, data);
        const lines = out.split('\n');
        // the heading (it wraps at a narrow terminal), a blank line, then the rows of the block
        const blank = lines.indexOf('');
        expect(lines[blank + 1]).toMatch(/^Check +│/);
        // the label column is short, whatever the evidence keys are
        expect(lines[blank + 1].indexOf('│')).toBeLessThanOrEqual(16);
        for (const key of Object.keys(found.evidence)) {
          // the whole key is there, on a line of its own or as a label
          expect([check.id, columns, key, out.includes(key)].join(' ')).toBe(
            [check.id, columns, key, true].join(' ')
          );
          if (key.length > 16) longKeys.add(`${check.id} ${key}`);
        }
      }
    }
    // the real keys of the catalogue of the pinned library (5.0.0-98) that are longer than a label can be: 22 keys of
    // 17 checks, up to 62 characters. When the library moves and these numbers change, they change with them.
    expect([...longKeys].sort()).toEqual([
      'authn.demo-key-alias security.keyAlias',
      'authn.lockout-disabled accountlockout.loginFailureCount',
      'authn.lockout-disabled accountlockout.loginFailureLockoutMode',
      'authn.tree-cookie-not-httponly trees.authenticationTreeCookieHttpOnly',
      'journey.gate-outcome-reaches-success denyReachesSuccess',
      'oauth2.access-token-signing-quantum-vulnerable advancedOAuth2Config.tokenSigningAlgorithm',
      'oauth2.client.encryption-quantum-vulnerable signEncOAuth2ClientConfig.idTokenEncryptionAlgorithm',
      'oauth2.client.encryption-quantum-vulnerable signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
      'oauth2.client.encryption-rsa1-5 signEncOAuth2ClientConfig.idTokenEncryptionAlgorithm',
      'oauth2.client.encryption-rsa1-5 signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
      'oauth2.client.idtoken-not-encrypted signEncOAuth2ClientConfig.idTokenEncryptionEnabled',
      'oauth2.client.idtoken-signing-quantum-vulnerable signEncOAuth2ClientConfig.idTokenSignedResponseAlg',
      'oauth2.client.implicit-grant advancedOAuth2ClientConfig.grantTypes',
      'oauth2.client.jwks-uri-not-https signEncOAuth2ClientConfig.jwksUri',
      'oauth2.client.jwks-uri-not-https signEncOAuth2ClientConfig.publicKeyLocation',
      'oauth2.client.password-grant advancedOAuth2ClientConfig.grantTypes',
      'oauth2.pkce-not-enforced advancedOAuth2Config.codeVerifierEnforced',
      'password.min-length minPasswordLength',
      'saml.encryption-quantum-vulnerable encryptionAlgorithms',
      'saml.encryption-quantum-vulnerable encryptionKeyTypes',
      'saml.signature-sha1 signingAlgorithms',
      'saml.signing-quantum-vulnerable signingAlgorithms',
    ]);
    expect(
      new Set([...longKeys].map((entry) => entry.split(' ')[0])).size
    ).toBe(17);
  });
});

describe('the evidence, the steps, the guides and the check of a description', () => {
  const singleLevel = () =>
    writeDescribedLayer((check) => {
      check.mitigation = [assistedLevel()];
    });

  const describeWith = async (shape, columns) => {
    // a second call in a test must find the finding by the id that the library gives, not by the one of the first
    scanSpy?.mockRestore();
    scanSpy = undefined;
    const run = await describedFinding(singleLevel(), shape);
    clear();
    await asTerminal(columns, async () => {
      const described = await describeSecurityFinding(run);
      // what the command said on stderr is the message of a failure
      expect([described, described ? '' : stderr()]).toEqual([true, '']);
    });
    return stdout();
  };

  const evidenceOf = (evidence) => () => ({ evidence });

  test('the evidence is rows when every key fits the label column, and a list when one is longer than 16 characters', async () => {
    const short = 'k'.repeat(16);
    const long = 'k'.repeat(17);
    const asRows = await describeWith(
      evidenceOf({ [short]: 'x', other: ['y', 'z'] }),
      80
    );
    expect(sectionOf(asRows, 'Evidence')).toBe(
      [`${short}│x`, 'other           │y', '                │z'].join('\n')
    );
    // the label column of the rest of the document is the one of the evidence, as it always was
    expect(asRows.split('\n')[2].indexOf('│')).toBe(16);
    const asList = await describeWith(
      evidenceOf({ [long]: 'x', other: ['y', 'z'] }),
      80
    );
    expect(sectionOf(asList, 'Evidence')).toBe(
      [`  ${long}`, '    x', '  other', '    y', '    z'].join('\n')
    );
    // the label column of the rest of the document does not follow a long key: it is the one of the longest label
    expect(asList.split('\n')[2].indexOf('│')).toBe(14);
  });

  test('the width of an evidence key is the width of what is printed: a short key that is written out as a long one makes a list', async () => {
    // seven characters, each control character is written out as four (`\x1b`): the key is 21 columns wide as printed
    const key = 'a\u001bb\u001bc\u001bd\u001be';
    const out = await describeWith(evidenceOf({ [key]: 'x' }), 80);
    expect(sectionOf(out, 'Evidence')).toBe(
      '  a\\x1bb\\x1bc\\x1bd\\x1be\n    x'
    );
    expect(out.split('\n')[2].indexOf('│')).toBe(14);
    expect(out).not.toMatch(/\u001b/);
  });

  test('a key with a line break is one line in the list form, written out, and cannot start a line of its own', async () => {
    // the layout splits a text at a line break before it writes it out, so the key must be written out first
    const key = 'key\u001b[31m\nforged│Check';
    const out = await describeWith(evidenceOf({ [key]: 'x' }), 80);
    expect(sectionOf(out, 'Evidence')).toBe(
      '  key\\x1b[31m\\x0aforged│Check\n    x'
    );
    // the forged part is not a line of its own, at the indentation of a value or at the left edge
    expect(out.split('\n').filter((line) => line.includes('forged'))).toEqual([
      '  key\\x1b[31m\\x0aforged│Check',
    ]);
    expect(out).not.toMatch(/[\u001b\n]forged/);
  });

  test('the limit of a label is a width in columns, not a number of characters: eight wide characters are rows, nine are a list', async () => {
    // each of these characters is two columns wide: 8 of them are 16 columns, 9 are 18
    const eight = '日本語日本語日本';
    const nine = `${eight}語`;
    const asRows = await describeWith(evidenceOf({ [eight]: 'x' }), 80);
    expect(sectionOf(asRows, 'Evidence')).toBe(`${eight}│x`);
    expect(asRows.split('\n')[2].indexOf('│')).toBe(16);
    const asList = await describeWith(evidenceOf({ [nine]: 'x' }), 80);
    expect(sectionOf(asList, 'Evidence')).toBe(`  ${nine}\n    x`);
    expect(asList.split('\n')[2].indexOf('│')).toBe(14);
  });

  test('a list of evidence shows every sort of value, in the order of the library, as the rows show it', async () => {
    const evidence = {
      'a key that is far too long to be a label': 'text',
      nothing: null,
      empty: '',
      emptyList: [],
      number: 5,
      zero: 0,
      flag: false,
      list: ['a', 'b'],
      lines: 'one\ntwo',
      object: { a: 1, b: [1, 2], c: 'x, y: z' },
      objects: [{ a: 1 }, { b: 2 }],
    };
    const expected = [
      '  a key that is far too long to be a label',
      '    text',
      '  nothing',
      '  empty',
      '  emptyList',
      '  number',
      '    5',
      '  zero',
      '    0',
      '  flag',
      '    false',
      '  list',
      '    a',
      '    b',
      '  lines',
      '    one',
      '    two',
      '  object',
      '    {"a": 1, "b": [1, 2], "c": "x, y: z"}',
      '  objects',
      '    [{"a": 1}, {"b": 2}]',
    ].join('\n');
    for (const columns of [80, undefined])
      expect(
        sectionOf(await describeWith(evidenceOf(evidence), columns), 'Evidence')
      ).toBe(expected);
  });

  test('a value reads the same in the list form as in a row: every sort, one at a time', async () => {
    const cycle = {};
    cycle.self = cycle;
    const values = [
      'text',
      '',
      null,
      undefined,
      0,
      5,
      false,
      true,
      [],
      ['a', 'b'],
      ['a', null, 'b'],
      [1, false, 'x'],
      'one\ntwo\r\nthree',
      { a: 1, b: [1, 2], c: 'x, y: z' },
      [{ a: 1 }, { b: 2 }],
      [['a'], ['b']],
      ['x', { a: 1 }],
      cycle,
      10n,
      NaN,
      -0,
      Infinity,
      Number.MAX_SAFE_INTEGER,
      'tab\there \u001b[31m \u202e end',
    ];
    for (const value of values) {
      const label = (() => {
        try {
          return JSON.stringify(value) ?? String(value);
        } catch {
          return String(value);
        }
      })();
      const asRow = await describeWith(evidenceOf({ key: value }), undefined);
      const asItem = await describeWith(
        evidenceOf({ 'a key that is far too long to be a label': value }),
        undefined
      );
      // the lines of the Evidence section: up to the next title, without the blank line that separates them
      const evidenceLinesOf = (out) => {
        const all = out.split('\n');
        const from = all.indexOf('Evidence') + 1;
        let to = all.findIndex(
          (line, i) => i >= from && /^(Mitigation|Guides)/.test(line)
        );
        if (to < 0) to = all.length;
        // the last line is the blank line that separates the section from the next
        return all.slice(from, to - 1);
      };
      const trimmed = (lines) => {
        while (lines.length && lines[lines.length - 1] === '') lines.pop();
        return lines;
      };
      const fromRow = trimmed(
        evidenceLinesOf(asRow).map((line) => line.split('│')[1])
      );
      const fromItem = trimmed(
        evidenceLinesOf(asItem)
          .slice(1)
          .map((line) => line.replace(/^ {4}/, ''))
      );
      // the label of the case says which sort of value it was when this fails
      expect([label, fromItem]).toEqual([label, fromRow]);
      expect(asItem).not.toMatch(/[\u001b\u202e\t]/);
    }
  });

  test.each([
    ['no evidence', {}],
    ['evidence that is null', null],
    ['evidence that is not an object', 'text'],
  ])(
    '%s has no Evidence section and does not stop the description',
    async (_title, evidence) => {
      const out = await describeWith(evidenceOf(evidence), 80);
      expect(out).not.toContain('Evidence');
      expect(out.split('\n')[1]).toBe('');
      expect(out).toContain('\nMitigation\n');
    }
  );

  /** A key of 17 characters: with it in the evidence, the whole section is the list form. */
  const LONG_KEY = 'k'.repeat(17);

  /**
   * The description of a finding whose evidence is the one given, handed to the glue as it is: the library describes a
   * copy of plain data, in which a getter, a revoked proxy or an object that cannot be read never is.
   */
  const describeGivenEvidence = async (given, columns = 80) => {
    const real = frodo.security.describe;
    const spy = jest
      .spyOn(frodo.security, 'describe')
      .mockImplementation((finding) => ({
        ...real(finding),
        evidence: given,
      }));
    try {
      return await describeWith(evidenceOf({}), columns);
    } finally {
      spy.mockRestore();
    }
  };

  test('a key that starts with spaces is written with them as \\x20 in both forms, so that it is never read as an indentation', async () => {
    const asRows = await describeWith(
      evidenceOf({ '  two': 'w', ' ': 'x', other: 1 }),
      80
    );
    expect(sectionRows(asRows, 'Evidence')).toEqual([
      ['\\x20\\x20two', ['w']],
      ['\\x20', ['x']],
      ['other', ['1']],
    ]);
    const asList = await describeWith(
      evidenceOf({ '  two': 'w', ' ': 'x', [LONG_KEY]: 'z' }),
      80
    );
    expect(sectionOf(asList, 'Evidence')).toBe(
      [
        '  \\x20\\x20two',
        '    w',
        '  \\x20',
        '    x',
        `  ${LONG_KEY}`,
        '    z',
      ].join('\n')
    );
    // a space inside or at the end of a key is the key's own, and a tab is a space like anywhere else
    const inside = await describeWith(evidenceOf({ 'a  b ': 'w' }), 80);
    expect(sectionRows(inside, 'Evidence')).toEqual([['a  b', ['w']]]);
    const tab = await describeWith(evidenceOf({ '\tt': 'w' }), 80);
    expect(sectionRows(tab, 'Evidence')).toEqual([['\\x20t', ['w']]]);
  });

  test('a key of nothing is written as two quotes in both forms, so that it is a key and not a gap', async () => {
    const asRows = await describeWith(evidenceOf({ '': 'v', other: 1 }), 80);
    expect(sectionRows(asRows, 'Evidence')).toEqual([
      ['""', ['v']],
      ['other', ['1']],
    ]);
    const asList = await describeWith(
      evidenceOf({ '': 'v', [LONG_KEY]: 'z' }),
      80
    );
    expect(sectionOf(asList, 'Evidence')).toBe(
      ['  ""', '    v', `  ${LONG_KEY}`, '    z'].join('\n')
    );
  });

  test('a value that cannot be read is [cannot be shown] in both forms, and the description goes on', async () => {
    // the library describes a copy of plain data, in which a getter cannot be: this is the glue, given one anyway
    const evidence = (extra) => {
      const object = { other: 1, ...extra };
      Object.defineProperty(object, 'bad', {
        enumerable: true,
        get() {
          throw new Error('a getter that throws');
        },
      });
      return object;
    };
    const asRows = await describeGivenEvidence(evidence({}));
    expect(sectionRows(asRows, 'Evidence')).toEqual([
      ['other', ['1']],
      ['bad', ['[cannot be shown]']],
    ]);
    const asList = await describeGivenEvidence(evidence({ [LONG_KEY]: 'z' }));
    expect(sectionOf(asList, 'Evidence')).toBe(
      [
        '  other',
        '    1',
        `  ${LONG_KEY}`,
        '    z',
        '  bad',
        '    [cannot be shown]',
      ].join('\n')
    );
  });

  describe('evidence that is no object with keys to read', () => {
    const revoked = () => {
      const { proxy, revoke } = Proxy.revocable({ a: 1 }, {});
      revoke();
      return proxy;
    };
    const keysThrow = () =>
      new Proxy(
        { a: 1 },
        {
          ownKeys() {
            throw new Error('keys that throw');
          },
        }
      );

    // the rest of the finding is printed whatever the evidence is (the library gives a copy of plain data, so none of
    // this comes from a tenant): an object that cannot be read is one line that says so, what is no object with keys
    // (null, a list, a scalar) is left to the layout, which shows no section for it, as before
    test.each([
      ['a revoked proxy', revoked],
      ['an object whose keys cannot be read', keysThrow],
    ])(
      '%s is one line that says so, and the rest is printed',
      async (_title, make) => {
        for (const columns of [80, 30]) {
          const out = await describeGivenEvidence(make(), columns);
          expect(sectionOf(out, 'Evidence')).toBe('  [cannot be shown]');
          expect(out).toContain('Mitigation');
          expect(out).toContain('Severity');
        }
      }
    );

    test.each([
      ['null', () => null],
      ['a list', () => ['a', 'b']],
      ['a number', () => 5],
      ['a string', () => 'text'],
    ])('%s has no section, and the rest is printed', async (_title, make) => {
      const out = await describeGivenEvidence(make());
      expect(out).not.toContain('Evidence');
      expect(out).toContain('Mitigation');
    });
  });

  test.each([
    ['a trailing undefined item', ['a', undefined], ['a']],
    ['several trailing undefined items', ['a', undefined, null], ['a']],
    ['a trailing carriage return', ['a', '\r'], ['a', '\\x0d']],
    ['a trailing vertical tab', ['a', '\x0b'], ['a', '\\x0b']],
    ['a trailing byte order mark', ['a', '\ufeff'], ['a', '\\u{feff}']],
    ['a trailing line separator', ['a', '\u2028'], ['a', '\\u{2028}']],
    ['a tab, which is a space', ['a', '\t', ' '], ['a']],
    ['a last item with text and a line break', ['a', 'b\n'], ['a', 'b']],
    ['spaces and line breaks', ['a', ' \n  \r\n'], ['a']],
    ['a carriage return before an empty one', ['a', '\r', ''], ['a', '\\x0d']],
  ])(
    'the items at the end of a list that have no text are left out of both forms: %s',
    async (_title, value, shown) => {
      const asRows = await describeWith(evidenceOf({ l: value }), 80);
      expect(sectionRows(asRows, 'Evidence')).toEqual([['l', shown]]);
      const asList = await describeWith(
        evidenceOf({ l: value, [LONG_KEY]: 'z' }),
        80
      );
      expect(sectionOf(asList, 'Evidence')).toBe(
        [
          '  l',
          ...shown.map((line) => `    ${line}`),
          `  ${LONG_KEY}`,
          '    z',
        ].join('\n')
      );
    }
  );

  test.each([
    ['an object and a blank string', [{ a: 1 }, ' '], '[{"a": 1}, " "]'],
    ['an object and an empty string', [{ a: 1 }, ''], '[{"a": 1}, ""]'],
    ['an object and null', [{ a: 1 }, null], '[{"a": 1}, null]'],
    ['a list and a blank string', [[1], ' '], '[[1], " "]'],
  ])(
    'a list that holds an object is one JSON text with all its items, as --json has them: %s',
    async (_title, value, json) => {
      const asRows = await describeWith(evidenceOf({ l: value }), 120);
      expect(sectionRows(asRows, 'Evidence')).toEqual([['l', [json]]]);
      const asList = await describeWith(
        evidenceOf({ l: value, [LONG_KEY]: 'z' }),
        120
      );
      expect(sectionOf(asList, 'Evidence')).toBe(
        ['  l', `    ${json}`, `  ${LONG_KEY}`, '    z'].join('\n')
      );
    }
  );

  test('a value that is a cycle is [cannot be shown] in both forms, and the description goes on', async () => {
    const cycle = () => {
      const object = { name: 'x' };
      object.me = object;
      return object;
    };
    const asRows = await describeGivenEvidence(cycle());
    expect(sectionRows(asRows, 'Evidence')).toEqual([
      ['name', ['x']],
      ['me', ['[cannot be shown]']],
    ]);
    const asList = await describeGivenEvidence({
      [LONG_KEY]: 'z',
      me: cycle(),
    });
    expect(sectionOf(asList, 'Evidence')).toBe(
      ['  ' + LONG_KEY, '    z', '  me', '    [cannot be shown]'].join('\n')
    );
  });

  test.each([
    ['a trailing empty item', ['x', '']],
    ['a trailing null', ['x', null]],
    ['several trailing items with no text', ['x', null, '', ' ', '\n']],
    ['a list of nothing but empty items', [null, '']],
    ['an empty item in the middle', ['x', '', 'y']],
    ['an item that is a number between empty ones', [null, 0, null]],
  ])('the two forms of the evidence agree on %s', async (_title, value) => {
    const asRows = await describeWith(evidenceOf({ list: value }), 80);
    const asList = await describeWith(
      evidenceOf({ list: value, [LONG_KEY]: 'z' }),
      80
    );
    // an empty cell of a row (one empty line) is a key with nothing below it in the list form
    const row = sectionRows(asRows, 'Evidence')[0][1];
    const fromRow = row.length === 1 && row[0] === '' ? [] : row;
    // the lines of the item of `list` in the list form, below its key, without the indentation of a value; a blank
    // line inside the item does not end the section here
    const lines = asList.split('\n');
    const from = lines.indexOf('Evidence') + 1;
    const fromItem = lines
      .slice(from + 1, lines.indexOf(`  ${LONG_KEY}`))
      .map((line) => line.replace(/^ {4}/, ''));
    expect(fromItem).toEqual(fromRow);
  });

  test.each([
    ['a no-break space', 'a\u00a0', 'a\u00a0'],
    ['a line separator', 'a\u2028', 'a\\u{2028}'],
    ['a paragraph separator', 'a\u2029', 'a\\u{2029}'],
  ])(
    'a string that ends in %s is written out in both forms, and no character of it is dropped',
    async (_title, value, written) => {
      const asRows = await describeWith(evidenceOf({ s: value }), 80);
      expect(sectionRows(asRows, 'Evidence')).toEqual([['s', [written]]]);
      const asList = await describeWith(
        evidenceOf({ s: value, [LONG_KEY]: 'z' }),
        80
      );
      expect(sectionOf(asList, 'Evidence')).toBe(
        ['  s', `    ${written}`, `  ${LONG_KEY}`, '    z'].join('\n')
      );
    }
  );

  test('a list that ends in empty items shows the items before them in both forms, and none of them', async () => {
    const asRows = await describeWith(
      evidenceOf({ list: ['x', null, ''] }),
      80
    );
    expect(sectionRows(asRows, 'Evidence')).toEqual([['list', ['x']]]);
    const asEmpty = await describeWith(evidenceOf({ list: [null, ''] }), 80);
    expect(sectionRows(asEmpty, 'Evidence')).toEqual([['list', ['']]]);
    const asList = await describeWith(
      evidenceOf({ list: ['x', null, ''], [LONG_KEY]: 'z' }),
      80
    );
    expect(sectionOf(asList, 'Evidence')).toBe(
      ['  list', '    x', `  ${LONG_KEY}`, '    z'].join('\n')
    );
  });

  test('a lone carriage return is written out in the heading and in a row alike, and never starts a line', async () => {
    const out = await describeWith(
      () => ({ title: 'First\rSecond', riskRationale: 'Why\rnot' }),
      80
    );
    expect(out.split('\n')[0]).toBe('SEC-XAT-1CDA7C61: First\\x0dSecond');
    expect(valueOf(out, 'Severity')).toBe('Why\\x0dnot');
    expect(out).not.toContain('\r');
  });

  test('the steps are written with a space after each comma and colon of their JSON, so that they wrap, and a string keeps its own', async () => {
    const shape = (finding) => ({
      mitigation: finding.mitigation.map((plan) => ({
        ...plan,
        steps: [
          {
            op: 'remove-values',
            path: 'a.b',
            from: ['x', 'y'],
            to: ['x'],
            writes: true,
          },
          {
            op: 'assert',
            that: { not: { op: 'containsAny', path: 'a.b', value: ['y'] } },
            writes: false,
          },
          {
            op: 'assert',
            that: { path: 'p', op: 'eq', value: { a: 'b, c: d "e, f"' } },
            writes: false,
          },
          { op: 'set', path: 'q', from: undefined, to: 7, writes: true },
        ],
      })),
    });
    const out = await describeWith(shape, undefined);
    expect(
      sectionRows(out, 'Mitigation').find(([label]) => label === 'Steps')[1]
    ).toEqual([
      'remove-values: a.b: ["x", "y"] -> ["x"]',
      'assert: {"not": {"op": "containsAny", "path": "a.b", "value": ["y"]}}',
      'assert: p eq {"a": "b, c: d \\"e, f\\""}',
      'set: q: undefined -> 7',
    ]);
    // a long predicate wraps at its spaces at 40 columns, and says all of it (here without its spaces)
    const narrow = await describeWith(shape, 40);
    const lines = sectionOf(narrow, 'Mitigation').split('\n');
    // (the one word that is wider than the terminal is the path of the REST route, which is kept whole)
    expect(
      lines.filter((line) => line.length > 40 && !line.includes('/json/'))
    ).toEqual([]);
    expect(narrow.replace(/\s+│?\s*/g, '')).toContain(
      'assert:{"not":{"op":"containsAny","path":"a.b","value":["y"]}}'
    );
  });

  test('a finding without resolved documentation lists the references of its guide, each as unresolved', async () => {
    const out = await describeWith(
      () => ({ documentation: undefined, guide: ['acme:one', 'acme:two'] }),
      80
    );
    expect(out.split('\n').slice(-5)).toEqual([
      'Guides',
      '  Unresolved documentation reference: acme:one',
      '    No URL is registered for this reference.',
      '  Unresolved documentation reference: acme:two',
      '    No URL is registered for this reference.',
    ]);
  });

  test('a check that has several deployments lists them, separated by a comma and a space', async () => {
    clear();
    await expect(
      describeSecurityCheck('acme.lockout-levels', {
        ...options(),
        checks: ['acme.lockout-levels'],
        catalogue: [
          writeDescribedLayer((check) => {
            check.applies.deployments = ['cloud', 'forgeops', 'classic'];
          }),
        ],
        customLayerWarning: false,
      })
    ).resolves.toBe(true);
    expect(valueOf(stdout(), 'Deployments')).toBe('cloud, forgeops, classic');
  });

  test('a check whose risk a custom layer changed says who set it, as its findings do', async () => {
    const real = frodo.security.checks.load;
    const loadSpy = jest
      .spyOn(frodo.security.checks, 'load')
      .mockImplementation((loadOptions) => {
        const loaded = real(loadOptions);
        return {
          ...loaded,
          checks: loaded.checks.map((check) => ({
            ...check,
            risk: 'low',
            riskOverriddenBy: 'acme-policy',
          })),
        };
      });
    try {
      clear();
      await expect(
        describeSecurityCheck('authn.lockout-disabled', options())
      ).resolves.toBe(true);
    } finally {
      loadSpy.mockRestore();
    }
    expect(valueOf(stdout(), 'Risk')).toBe(
      'LOW (risk set by custom layer acme-policy)'
    );
  });

  test.each([20, 30])(
    '`Configuration source` of a check wraps at its space at %i columns, and Configuration is not cut',
    async (columns) => {
      clear();
      await asTerminal(columns, () =>
        expect(
          describeSecurityCheck('authn.lockout-disabled', options())
        ).resolves.toBe(true)
      );
      const lines = stdout().split('\n');
      const at = lines.findIndex((line) => line.startsWith('Configuration '));
      expect(lines[at].indexOf('│')).toBe(14);
      expect(lines[at].startsWith('Configuration │')).toBe(true);
      expect(lines[at + 1].startsWith(`${'source'.padEnd(14)}│`)).toBe(true);
    }
  );

  test('a check has the blank line under its name, as a finding has under its heading', async () => {
    clear();
    await expect(
      describeSecurityCheck('authn.lockout-disabled', options())
    ).resolves.toBe(true);
    const lines = stdout().split('\n');
    expect(lines[0]).toBe('Account lockout disabled');
    expect(lines[1]).toBe('');
    expect(lines[2]).toMatch(/^Check +│authn\.lockout-disabled$/);
  });
});

describe('the summary of a scan prints the path of a CRITICAL journey finding', () => {
  /** A journey as the journeys source of the library gives it: by default the one that the CRITICAL check finds. */
  const journey = (path, changes = {}) => ({
    _id: 'Login',
    enabled: true,
    innerTreeOnly: false,
    transactionalOnly: false,
    noSession: false,
    mustRun: false,
    verdict: 'UNGATED_DEFINITE',
    identitySource: true,
    createsAccount: false,
    sessionBound: false,
    denyReachesSuccess: false,
    callers: 0,
    path,
    opaqueNodes: 0,
    ...changes,
  });
  const scanJourneys = (records, changes = {}) => ({
    ...options(),
    checks: [
      'journey.session-not-gated',
      'journey.session-not-gated-no-subject',
      'journey.gate-outcome-reaches-success',
    ],
    readSource: () => records,
    ...changes,
  });
  /** A journey whose failed check leads to Success. */
  const wrongWire = (path) => journey(path, { denyReachesSuccess: true });
  const PATH = [
    'Collect Username[ValidatedUsernameNode]outcome',
    'Check [MFA][IdentifyExistingUserNode]true',
    '[SetSessionPropertiesNode]outcome',
  ];
  const lines = () => stdout().split('\n');
  /** The lines from the line of the CRITICAL finding up to the line that says how to describe. */
  const underFinding = () => {
    const all = lines();
    const at = all.findIndex((line) => line.includes('[CRITICAL/'));
    const end = all.findIndex((line) => line.startsWith('  Describe:'));
    return all.slice(at + 1, end);
  };
  const idOfFinding = () => stdout().match(/SEC-JRN-[0-9A-F]+/)[0];
  const scanned = async (records, changes) => {
    logSpy.mockClear();
    await scanSecurity(scanJourneys(records, changes));
    return underFinding();
  };
  /** The characters that end or repaint a line. */
  const RAW = /[\r\t\x1b\x07\u009b\u2028\u2029\u202e]/u;

  test('the node names, in order, each with the outcome by which the path leaves it, are one line under the finding', async () => {
    await expect(scanned([journey(PATH)])).resolves.toEqual([
      '    path: Collect Username -> Check [MFA] (true) -> SetSessionPropertiesNode',
    ]);
  });

  test.each([
    [
      'the only outcome of a node is not written',
      'One[PageNode]outcome',
      'One',
    ],
    [
      'the only outcome of a node inside a page is not written',
      'One[PageNode]0b2e4c1a-1111-4222-8333-944445555666-outcome',
      'One',
    ],
    [
      'the outcome of a node inside a page is written without the id of that node',
      'One[PageNode]0b2e4c1a-1111-4222-8333-944445555666-false',
      'One (false)',
    ],
    [
      'a configuration provider has a second outcome, so this one is written',
      'One[ConfigProviderNode]outcome',
      'One (outcome)',
    ],
    [
      'a scripted decision can have `outcome` beside its other outcomes, so it is written',
      'One[ScriptedDecisionNode]outcome',
      'One (outcome)',
    ],
    [
      'a custom node can have `outcome` beside its other outcomes, so it is written',
      'One[designer-0b2e4c1a111142228333944445555666-1]outcome',
      'One (outcome)',
    ],
    [
      'an outcome of a name of its own is written',
      'One[ChoiceCollectorNode]Forgot password',
      'One (Forgot password)',
    ],
  ])('%s', async (_, step, shown) => {
    await expect(scanned([journey([step])])).resolves.toEqual([
      `    path: ${shown}`,
    ]);
  });

  test('a failed check that leads to Success can be read from the line', async () => {
    await expect(
      scanned([
        wrongWire([
          'Collect Username[ValidatedUsernameNode]outcome',
          'Password check[DataStoreDecisionNode]false',
        ]),
      ])
    ).resolves.toEqual([
      '    path: Collect Username -> Password check (false)',
    ]);
    expect(stdout()).toContain('(journey.gate-outcome-reaches-success)');
  });

  test('a failed check in the middle of a long path is not what gets cut', async () => {
    const path = Array.from(
      { length: 30 },
      (_, index) => `Step number ${index + 1}[ScriptedDecisionNode]true`
    );
    path[14] = 'Password check[DataStoreDecisionNode]false';
    const [route, pointer] = await scanned([wrongWire(path)]);
    expect(route).toContain(' -> ... -> Password check (false) -> ... -> ');
    expect(route.startsWith('    path: Step number 1 (true) -> ')).toBe(true);
    expect(route.endsWith(' -> Step number 30 (true)')).toBe(true);
    expect(route.length - '    path: '.length).toBeLessThanOrEqual(160);
    expect(pointer).toContain(`describe -i ${idOfFinding()} `);
  });

  test('a line over the limit that has every step and cuts nothing names no other command', async () => {
    const name = (letter) => letter.repeat(40);
    const branch = 'Use my password instead';
    const step = (letter, outcome) =>
      `${name(letter)}[ChoiceCollectorNode]${outcome}`;
    await expect(
      scanned([
        journey([step('a', branch), step('b', 'false'), step('c', branch)]),
      ])
    ).resolves.toEqual([
      `    path: ${name('a')} (${branch}) -> ${name('b')} (false) -> ${name('c')} (${branch})`,
    ]);
  });

  /** A wrong wire behind other outcomes that are not the usual ones: the failed check is far from both ends. */
  const behind = {
    'a choice of an identity provider and a retry': [
      'Page Node[PageNode]outcome',
      'Select Identity Provider[SelectIdPNode]localAuthentication',
      'Platform Username[UsernameCollectorNode]outcome',
      'Platform Password[PasswordCollectorNode]outcome',
      'Retry Limit Decision[RetryLimitDecisionNode]Retry',
      ...Array.from(
        { length: 10 },
        (_, index) => `Message Node ${index + 1}[MessageNode]true`
      ),
      'Data Store Decision[DataStoreDecisionNode]false',
      ...Array.from(
        { length: 8 },
        (_, index) =>
          `Set Session Property ${index + 1}[SetSessionPropertiesNode]outcome`
      ),
      'Increment Login Count[IncrementLoginCountNode]outcome',
    ],
    'a social login and a choice of a password': [
      'Social Login[PageNode]outcome',
      'Social Provider Handler[SocialProviderHandlerNode]Account exists',
      'Choice[ChoiceCollectorNode]Use my password instead',
      'Identify Existing User[IdentifyExistingUserNode]true',
      'Data Store Decision[DataStoreDecisionNode]false',
      ...Array.from(
        { length: 12 },
        (_, index) => `Patch Object number ${index + 1}[PatchObjectNode]PATCHED`
      ),
      'Increment Login Count[IncrementLoginCountNode]outcome',
    ],
  };

  test.each(Object.keys(behind))(
    'the failed check is kept in a long path behind %s',
    async (shape) => {
      const [route] = await scanned([wrongWire(behind[shape])]);
      const names = route.replace('    path: ', '').split(' -> ');
      expect(names).toContain('Data Store Decision (false)');
      expect(names[0]).toBe(behind[shape][0].split('[')[0]);
      expect(names.at(-1)).toBe('Increment Login Count');
      expect(names).toContain('...');
    }
  );

  /** A long path whose ends are far from the step in the middle, behind two steps that did not go on as usual. */
  const around = (step) => [
    'Page Node[PageNode]outcome',
    'Select Identity Provider[SelectIdPNode]localAuthentication',
    'Platform Username[UsernameCollectorNode]outcome',
    'Retry Limit Decision[RetryLimitDecisionNode]Retry',
    ...Array.from(
      { length: 10 },
      (_, index) => `Message Node ${index + 1}[MessageNode]true`
    ),
    step,
    ...Array.from(
      { length: 8 },
      (_, index) =>
        `Set Session Property ${index + 1}[SetSessionPropertiesNode]outcome`
    ),
    'Increment Login Count[IncrementLoginCountNode]outcome',
  ];

  test.each([
    ['Data Store Decision', 'DataStoreDecisionNode', 'false'],
    ['Identity Store Decision', 'IdentityStoreDecisionNode', 'LOCKED'],
    ['OATH Token Verifier', 'OathTokenVerifierNode', 'failureOutcome'],
    ['OATH Token Verifier', 'OathTokenVerifierNode', 'notRegisteredOutcome'],
    ['Push Result Verifier Node', 'PushResultVerifierNode', 'WAITING'],
    ['Push Result Verifier Node', 'PushResultVerifierNode', 'EXPIRED'],
    ['WebAuthn Authentication Node', 'WebAuthnAuthenticationNode', 'noDevice'],
    [
      'WebAuthn Authentication Node',
      'WebAuthnAuthenticationNode',
      'clientError',
    ],
    [
      'WebAuthn Authentication Node',
      'WebAuthnAuthenticationNode',
      'recoveryCode',
    ],
    [
      'Social Provider Handler',
      'SocialProviderHandlerNode',
      'SOCIAL_AUTH_INTERRUPTED',
    ],
    ['A node of a later release', 'LaterNode', 'untrue'],
    ['A node of a later release', 'LaterNode', 'zq7-nobody-knows'],
  ])(
    'the step of %s (%s) is never cut when it left by %s, no ordinary outcome',
    async (name, nodeType, outcome) => {
      const [route] = await scanned([
        wrongWire(around(`${name}[${nodeType}]${outcome}`)),
      ]);
      const names = route.replace('    path: ', '').split(' -> ');
      expect(names).toContain(`${name} (${outcome})`);
      expect(names).toContain('...');
    }
  );

  test.each([
    'true',
    'TRUE',
    'outcome',
    'success',
    'Success',
    'successOutcome',
    'TRUE_OUTCOME',
    'true outcome',
  ])(
    'a step that left by %s is cut from the middle of a long path, being ordinary',
    async (outcome) => {
      const [route] = await scanned([
        wrongWire(around(`Check[DataStoreDecisionNode]${outcome}`)),
      ]);
      expect(route).not.toContain('Check');
      expect(route).toContain(' -> ... -> ');
    }
  );

  test('a title that is too long is cut, and the finding keeps one line of a bounded length', async () => {
    await scanned([journey(PATH, { _id: 'L'.repeat(4000) })]);
    expect(lines().filter((line) => line.includes('[CRITICAL/'))).toEqual([
      `  ${idOfFinding()} [CRITICAL/new] Journey ${'L'.repeat(192)}...`,
    ]);
  });

  test('a cut never leaves half of a character', async () => {
    const [route] = await scanned([
      journey([`${'a'.repeat(39)}\u{1f600}bb[PageNode]outcome`]),
    ]);
    expect(route).toBe(`    path: ${'a'.repeat(39)}\u{1f600}...`);
    logSpy.mockClear();
    await scanSecurity(
      scanJourneys([journey(PATH, { _id: `${'a'.repeat(191)}\u{1f600}bb` })])
    );
    expect(lines().find((line) => line.includes('[CRITICAL/'))).toContain(
      `Journey ${'a'.repeat(191)}\u{1f600}...`
    );
    expect(stdout()).not.toMatch(/\p{Cs}/u);
  });

  test('a finding below critical prints what it printed before, to the byte', async () => {
    await expect(
      scanSecurity(
        scanJourneys([journey(PATH, { identitySource: false, _id: 'Guest' })])
      )
    ).resolves.toBe(1);
    expect(stdout()).toBe(
      [
        'Security scan: /alpha, evaluated ' +
          new Date().toISOString().slice(0, 10),
        '  Outcome: 1 finding(s), 1 new, 0 reopened, 0 resolved',
        '  Coverage: 3 checks run, 0 not loaded, 0 not applicable, 0 sources unreadable',
        'Journey issues a session without a gate or a subject (journey.session-not-gated-no-subject) — 1 finding',
        `  ${idOfFinding()} [HIGH/new] Journey Guest issues a session without any gate`,
        '  Describe: frodo security describe -i <finding-id> <connection> /alpha',
      ].join('\n')
    );
  });

  test('a long path keeps its first and last steps and names the command that shows all of it', async () => {
    const path = Array.from(
      { length: 30 },
      (_, index) => `Step number ${index + 1}[ScriptedDecisionNode]true`
    );
    await expect(scanSecurity(scanJourneys([journey(path)]))).resolves.toBe(1);
    const [route, pointer, ...rest] = underFinding();
    expect(rest).toEqual([]);
    const names = route.replace('    path: ', '').split(' -> ');
    const shownFirst = names.indexOf('...');
    const shownLast = names.length - shownFirst - 1;
    expect(shownFirst).toBeGreaterThan(1);
    expect(shownLast).toBeGreaterThan(1);
    const all = path.map((_, index) => `Step number ${index + 1} (true)`);
    expect(names).toEqual([
      ...all.slice(0, shownFirst),
      '...',
      ...all.slice(all.length - shownLast),
    ]);
    expect(route.length - '    path: '.length).toBeLessThanOrEqual(160);
    expect(pointer).toBe(
      `    Whole path: frodo security describe -i ${idOfFinding()} <connection> /alpha`
    );
  });

  test('a long node name or outcome is cut, and the command that shows it whole is named', async () => {
    const [route, pointer] = await scanned([
      journey([`${'n'.repeat(70)}[PageNode]outcome`]),
    ]);
    expect(route).toBe(`    path: ${'n'.repeat(40)}...`);
    expect(pointer).toContain(`describe -i ${idOfFinding()} `);
    const [second, again] = await scanned([
      journey([`One[ScriptedDecisionNode]${'o'.repeat(30)}`]),
    ]);
    expect(second).toBe(`    path: One (${'o'.repeat(24)}...)`);
    expect(again).toContain('Whole path:');
  });

  test('names and outcomes with line breaks, escapes and direction controls stay on their one line, written out', async () => {
    await expect(
      scanned([
        journey([
          'x\n\x1b[31mred\u202e[PageNode]no\r\n\u2028way',
          'wide          gap\t\u00a0\u3000end[PageNode]outcome',
          '   [PageNode]outcome',
        ]),
      ])
    ).resolves.toEqual([
      '    path: x\\x0a\\x1b[31mred\\u{202e} (no\\x0d\\x0a\\u{2028}way) -> wide gap end -> PageNode',
    ]);
    expect(stdout()).not.toMatch(RAW);
  });

  test('a mark of the library for steps that it left out is kept as it is', async () => {
    await expect(
      scanned([
        journey([
          'One[PageNode]outcome',
          '[3 steps not shown]',
          'Two[PageNode]outcome',
        ]),
      ])
    ).resolves.toEqual(['    path: One -> [3 steps not shown] -> Two']);
  });

  test('every realm of a scan over all of them prints its own path, and the overall result is unchanged', async () => {
    await expect(
      scanSecurity(
        scanJourneys([journey(PATH.concat(Array(20).fill(PATH[0])))], {
          realm: undefined,
          readRealms: async () => realmList,
        })
      )
    ).resolves.toBe(1);
    expect(
      lines().filter((line) => line.startsWith('    path: '))
    ).toHaveLength(2);
    expect(
      lines()
        .filter((line) => line.startsWith('    Whole path: '))
        .map((line) => line.split('<connection> ')[1])
    ).toEqual(['/alpha', '/bravo']);
    expect(lines().slice(lines().indexOf('Overall scan result'))).toEqual([
      'Overall scan result',
      '  Realms scanned: 2/2; findings: 2 (2 new, 0 reopened, 0 resolved); incomplete coverage: 0 realm(s)',
    ]);
  });

  test('baseline diff prints the same summary, the path included', async () => {
    const records = [journey(PATH)];
    await expect(createSecurityBaseline(scanJourneys(records))).resolves.toBe(
      true
    );
    logSpy.mockClear();
    await diffSecurityBaseline(scanJourneys(records));
    expect(lines()).toContain(
      '    path: Collect Username -> Check [MFA] (true) -> SetSessionPropertiesNode'
    );
  });

  test('--json holds the path as the library gives it, and no summary line', async () => {
    await expect(
      scanSecurity(scanJourneys([journey(PATH)], { json: true }))
    ).resolves.toBe(1);
    const report = JSON.parse(stdout());
    expect(report.findings[0].risk).toBe('critical');
    expect(report.findings[0].evidence.path).toEqual(PATH);
    expect(stdout()).not.toContain('path: Collect Username');
  });

  describe('and writes the names that the tenant gave on their own line', () => {
    const HOSTILE = 'a\n  SEC-JRN-0 [LOW/known] b\r\u2028c\x1b[2K\x07\u202e';
    const WRITTEN =
      'a\\x0a SEC-JRN-0 [LOW/known] b\\x0d\\u{2028}c\\x1b[2K\\x07\\u{202e}';

    test.each([
      ['of a CRITICAL finding', {}, 'CRITICAL'],
      ['of a finding below critical', { identitySource: false }, 'HIGH'],
    ])('the name of a journey, in the line %s', async (_, changes, risk) => {
      await scanSecurity(scanJourneys([journey(PATH, changes)]));
      const count = lines().length;
      logSpy.mockClear();
      await scanSecurity(
        scanJourneys([journey(PATH, { ...changes, _id: HOSTILE })])
      );
      expect(lines()).toHaveLength(count);
      expect(lines().filter((line) => line.includes(`[${risk}/new] `))).toEqual(
        [expect.stringContaining(`Journey ${WRITTEN} issues `)]
      );
      expect(stdout()).not.toMatch(RAW);
    });

    test('the path of the realm, in the heading and in the commands it names', async () => {
      libraryReports((report) => ({
        ...report,
        environment: {
          ...report.environment,
          realms: ['/al\npha\x1b[2K\u202e'],
        },
      }));
      await scanSecurity(
        scanJourneys([journey([`${'n'.repeat(70)}[PageNode]outcome`])])
      );
      const realm = '/al\\x0apha\\x1b[2K\\u{202e}';
      expect(lines()[0]).toBe(
        `Security scan: ${realm}, evaluated ${new Date().toISOString().slice(0, 10)}`
      );
      expect(lines().filter((line) => line.includes('<connection> '))).toEqual([
        expect.stringMatching(/^ {4}Whole path: /),
        expect.stringMatching(/^ {2}Describe: /),
      ]);
      for (const line of lines().filter((line) =>
        line.includes('<connection> ')
      ))
        expect(line.endsWith(`<connection> ${realm}`)).toBe(true);
      expect(stdout()).not.toMatch(RAW);
    });

    /** What the error stream got, call by call, without the note that the run has no baseline yet. */
    const errorCalls = () =>
      errorSpy.mock.calls
        .map((call) => String(call[0]))
        .filter((text) => !text.startsWith('No baseline at '));
    const errorLines = () => errorCalls().flatMap((text) => text.split('\n'));
    const FORGED =
      'x\n  SEC-JRN-DEADBEEF [LOW/known] Journey Fine is fine\x1b[2K';
    const FORGED_WRITTEN =
      'x\\x0a  SEC-JRN-DEADBEEF [LOW/known] Journey Fine is fine\\x1b[2K';

    const throws = (error) => {
      scanSpy?.mockRestore();
      scanSpy = jest
        .spyOn(frodo.security, 'scan')
        .mockImplementation(async () => {
          throw error;
        });
    };

    test.each([
      ['a message', new FrodoError(FORGED), [FORGED_WRITTEN]],
      [
        'the message of an error under it',
        new FrodoError('Error reading', new FrodoError(FORGED)),
        ['Error reading', `  ${FORGED_WRITTEN}`],
      ],
      [
        'what a server answered',
        new FrodoError(
          'Error reading',
          Object.assign(new Error('refused'), {
            name: 'AxiosError',
            config: { url: 'https://am.example.com/a\r\n  SEC-JRN-DEADBEEF' },
            code: 'ERR\x1bBAD',
            response: { status: 500, data: { message: FORGED } },
          })
        ),
        [
          'Error reading',
          '  Network error:',
          '    URL: https://am.example.com/a\\x0d\\x0a  SEC-JRN-DEADBEEF',
          '    Status: 500',
          '    Code: ERR\\x1bBAD',
          `    Message: ${FORGED_WRITTEN}`,
        ],
      ],
      [
        'an error that is not from the library',
        new Error(FORGED),
        [FORGED_WRITTEN],
      ],
    ])(
      'the block of an error keeps its lines, whatever %s holds',
      async (_, error, block) => {
        throws(error);
        await scanSecurity(scanJourneys([journey(PATH)]));
        expect(errorLines().slice(0, block.length)).toEqual(block);
        expect(
          errorLines().filter((line) => line.startsWith('  SEC-JRN-'))
        ).toEqual([]);
      }
    );

    test('the block of a request error keeps its lines where its answer is written with a value replaced', async () => {
      const secret = 'Made-Up-Secret-4711';
      throws(
        Object.assign(new Error('refused'), {
          name: 'AxiosError',
          code: 'ERR_BAD_REQUEST',
          config: {
            url: 'https://am.example.com/a',
            method: 'post',
            headers: {},
            data: JSON.stringify({ password: secret }),
          },
          response: {
            status: 400,
            data: { message: `Bad value ${secret}\n  SEC-JRN-DEADBEEF` },
          },
        })
      );
      await scanSecurity(scanJourneys([journey(PATH)]));
      expect(errorLines().slice(0, 4)).toEqual([
        'HTTP client error',
        '  Code: ERR_BAD_REQUEST',
        '  Status: 400',
        '  Message: Bad value <redacted>\\x0a  SEC-JRN-DEADBEEF',
      ]);
      expect(errorLines().join('\n')).not.toContain(secret);
    });

    test('the block of an error that holds nothing to write out is as the printer writes it', async () => {
      const error = new FrodoError(
        'Error reading',
        new FrodoError('Error under it', new Error('the cause'))
      );
      throws(error);
      await scanSecurity(scanJourneys([journey(PATH)]));
      expect(errorCalls()[0]).toBe(error.getCombinedMessage());
    });

    test('the block of the error of a listing of the realms is written the same way', async () => {
      await scanSecurity(
        scanJourneys([journey(PATH)], {
          realm: undefined,
          readRealms: async () => {
            throw new FrodoError(FORGED);
          },
        })
      );
      expect(errorLines()).toEqual([
        'Error listing realms for security scan',
        FORGED_WRITTEN,
      ]);
    });

    test('the realm and the reason, in the summary of the realms that failed', async () => {
      scanThrowsOn([2], 'refused\x1b[2K\u202e here');
      await scanSecurity(
        scanJourneys([journey(PATH)], {
          realm: undefined,
          readRealms: async () => [
            { name: 'alpha', parentPath: '/' },
            { name: 'br\ravo\x1b[1A', parentPath: '/' },
          ],
        })
      );
      const summary = errorSpy.mock.calls
        .map((call) => String(call[0]))
        .find((text) => text.includes('1 of 2 realms failed'));
      expect(summary.split('\n')).toEqual([
        '1 of 2 realms failed:',
        '  - /br\\x0davo\\x1b[1A: refused\\x1b[2K\\u{202e} here',
      ]);
      expect(summary).not.toMatch(RAW);
    });
  });
});

describe('the command that a level is applied with', () => {
  const id = 'SEC-JRN-0123ABCD';
  const command = (host, mitigation = { level: 1 }) =>
    mitigateCommand(id, mitigation, host);
  const base = `frodo security mitigate -i ${id} --level 1`;

  test('names the id, the level and the host as given, and hard-stop by its name', () => {
    expect(command('matrix')).toBe(`${base} matrix`);
    expect(command(undefined)).toBe(base);
    expect(command('matrix', { level: 3, hardStop: true })).toBe(
      `frodo security mitigate -i ${id} --level hard-stop matrix`
    );
  });

  test('leaves the user info of a host out', () => {
    expect(command('https://someone:a-secret@example.com/am')).toBe(
      `${base} https://example.com/am`
    );
  });

  test.each([
    'two words',
    "it's",
    '$(touch pwned)',
    '`id`',
    'a;b|c&d',
    '=ls',
    '~root',
    '*?[x]',
    '#1',
  ])('quotes %j so that a shell reads it back as it is', (host) => {
    const typed = command(host).slice(`${base} `.length);
    const read = cp.spawnSync('sh', ['-c', `printf %s ${typed}`], {
      cwd: work,
      encoding: 'utf8',
    });
    expect(read.stdout).toBe(host);
    expect(readdirSync(work)).not.toContain('pwned');
  });

  test.each(['-d', 'a\nb', 'a\u001b[2Jb', 'a\u202eb', 'a\u2028b'])(
    'puts a placeholder for %j, which cannot be typed back or reads as an option',
    (host) => {
      expect(command(host)).toBe(`${base} <connection>`);
    }
  );
});
