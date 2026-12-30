/**
 * Security profiles, dated risks and the findings that belong to no realm, as the `frodo security` commands handle
 * them: which profile is in force, the preview of `--as-of`, the one run of what has no realm, what a write for a
 * named realm leaves out, and what the commands print of all of it. No tenant: every source is answered by a test
 * seam, and every file is in a folder of its own.
 */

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
import { stripVTControlCharacters } from 'node:util';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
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
import {
  describeSecurityProfile,
  listSecurityProfiles,
} from '../../src/ops/SecurityProfileOps.ts';
import { loadCommandTree } from '../utils/CommandExamples.js';

const { familyEntityPicks } =
  await import('../../src/utils/interactive/EntityPickRegistry.ts');

/** The library version that carries the dated checks, which the pin brings. */
const VERSIONS = { lib: '5.0.0-98' };
/** The first day on which the steps of `nist` raise a risk. */
const FIRST_STEP = '2031-01-01';
const TODAY = new Date().toISOString().slice(0, 10);

const DATED = 'oauth2.access-token-signing-quantum-vulnerable';
const LOCKOUT = 'authn.lockout-disabled';
const IDM = 'idm.access-policy-wildcard';
const CERTIFICATE = 'env.certificate-expired';
const MISSING_SECRET = 'secrets.mapping-secret-missing';
const SIGNING_LABEL = 'am.services.oauth2.oidc.signing.RSA';

const DATA = {
  'oauth2-provider': {
    coreOAuth2Config: { statelessTokensEnabled: true },
    advancedOAuth2Config: { tokenSigningAlgorithm: 'RS256' },
  },
  'authn-settings': {
    accountlockout: { loginFailureLockoutMode: false, loginFailureCount: 5 },
  },
  'secret-mapping-targets': [
    {
      _id: `ESV/${SIGNING_LABEL}`,
      label: SIGNING_LABEL,
      store: 'ESV',
      aliasCount: 2,
      missingCount: 1,
      activeMissing: true,
    },
  ],
  'idm-access': [
    {
      _id: 'the-default-rule',
      pattern: 'policy/*',
      roles: ['internal/role/openidm-authorized'],
      methods: ['action', 'read'],
      actions: ['*'],
      hasCustomAuthz: false,
    },
  ],
  'env-certificates': [
    {
      _id: 'c1',
      subject: 'CN=c1.example.com',
      issuer: 'CN=Example CA',
      expireTime: '2026-12-01T00:00:00Z',
      validity: 'expired',
      active: true,
      live: true,
    },
  ],
};

const REALMS = [
  { name: 'alpha', parentPath: '/' },
  { name: 'bravo', parentPath: '/' },
];

let work;
let logSpy;
let errorSpy;
let scanSpy;
let previous;
/** The names of the sources that were read, in order. */
let reads;
/** How often the realms were listed. */
let listed;

const source = (name) => {
  reads.push(name);
  return structuredClone(DATA[name]);
};

const options = (more = {}) => ({
  versions: VERSIONS,
  config: 'config.json',
  baseline: 'baseline.json',
  realm: 'alpha',
  checks: [DATED],
  readSource: source,
  readRealms: async () => {
    listed += 1;
    return REALMS;
  },
  ...more,
});

/** A run over every realm, with a check of Access Management, one of IDM and one of the Cloud Environment. */
const everywhere = (more = {}) =>
  options({ realm: undefined, checks: [DATED, IDM, CERTIFICATE], ...more });

const stdout = () => logSpy.mock.calls.map((call) => call[0]).join('\n');
const stderr = () => errorSpy.mock.calls.map((call) => call[0]).join('\n');
const count = (text, part) => text.split(part).length - 1;
const clear = () => {
  logSpy.mockClear();
  errorSpy.mockClear();
  reads = [];
  listed = 0;
};

const write = (file, content) => {
  const path = join(work, file);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(
    path,
    typeof content === 'string' ? content : JSON.stringify(content)
  );
  return file;
};
const read = (file) => JSON.parse(readFileSync(join(work, file), 'utf8'));
const records = (file = 'baseline.json') => Object.values(read(file).findings);

/** A profile of a person that makes signatures high today. */
const profile = (more = {}) => ({
  kind: 'profile',
  schema: 1,
  profile: 'acme.strict',
  title: 'Acme strict',
  requires: { lib: '5.0.0-98' },
  schedules: { signatures: [{ risk: 'high' }] },
  ...more,
});
const inFolder = (document, name = 'acme') =>
  write(`.frodo/security-scan/profiles/${name}.json`, document);

/** The JSON report of a scan, and the exit code. */
const scanned = async (more) => {
  clear();
  const code = await scanSecurity(options({ json: true, ...more }));
  return { code, report: stdout() ? JSON.parse(stdout()) : undefined };
};

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'frodo-security-profiles-'));
  previous = {
    directory: state.getDirectory(),
    version: state.getFrodoVersion(),
    alias: state.getAlias(),
    host: state.getHost(),
    deployment: state.getDeploymentType(),
    realm: state.getRealm(),
    connections: state.getConnectionProfilesPath(),
  };
  state.setDirectory(work);
  state.setConnectionProfilesPath(join(work, 'Connections.json'));
  state.setFrodoVersion('v5.0.0-98 [test-node]');
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  state.setHost('https://example.invalid/am');
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  reads = [];
  listed = 0;
});

afterEach(() => {
  scanSpy?.mockRestore();
  scanSpy = undefined;
  state.setDirectory(previous.directory);
  state.setConnectionProfilesPath(previous.connections);
  state.setFrodoVersion(previous.version);
  state.setAlias(previous.alias);
  state.setHost(previous.host);
  state.setDeploymentType(previous.deployment);
  state.setRealm(previous.realm);
  logSpy.mockRestore();
  errorSpy.mockRestore();
  rmSync(work, { recursive: true, force: true });
});

describe('the profile of a run', () => {
  it('is nist when nothing names one, else the configuration, and --profile before both', async () => {
    expect((await scanned()).report.profile.id).toBe('nist');
    write('config.json', { profile: 'pqc-strict' });
    const configured = (await scanned()).report;
    expect(configured.profile.id).toBe('pqc-strict');
    expect(configured.findings[0].risk).toBe('medium');
    const named = (await scanned({ profile: 'nist' })).report;
    expect(named.profile.id).toBe('nist');
    expect(named.findings[0].risk).toBe('info');
  });

  it('is found by its id in the profiles folder, or by the path of its file', async () => {
    inFolder(profile());
    write('elsewhere.json', profile({ profile: 'acme.other' }));
    const byId = (await scanned({ profile: 'acme.strict' })).report;
    expect([byId.profile.id, byId.findings[0].risk]).toEqual([
      'acme.strict',
      'high',
    ]);
    const byPath = (await scanned({ profile: 'elsewhere.json' })).report;
    expect(byPath.profile.id).toBe('acme.other');
    write('config.json', { profile: 'acme.strict' });
    expect((await scanned()).report.profile.id).toBe('acme.strict');
  });

  it.each([
    ['an id that nothing has', 'acme.none', 'Unknown security profile'],
    ['a path that does not exist', 'none.json', 'Unknown security profile'],
    ['an empty value', '', 'Unknown security profile'],
  ])(
    'refuses the run once, before any realm, for %s',
    async (_label, value, message) => {
      const code = await scanSecurity(everywhere({ profile: value }));
      expect(code).toBe(1);
      expect(count(stderr(), message)).toBe(1);
      expect([listed, reads]).toEqual([0, []]);
      expect(stdout()).toBe('');
    }
  );

  it('refuses a profile that the library cannot use, and reads nothing', async () => {
    inFolder(profile({ risk: { 'no.such-check': 'high' } }));
    const code = await scanSecurity(everywhere({ profile: 'acme.strict' }));
    expect(code).toBe(1);
    expect(count(stderr(), 'Invalid security profile')).toBe(1);
    expect([listed, reads]).toEqual([0, []]);
  });

  it('refuses a file that holds only the name of a bundled profile, which would be taken for that profile', async () => {
    write('name.json', '"pqc-strict"');
    const { code, report } = await scanned({ profile: 'name.json' });
    expect(code).toBe(1);
    expect(report).toEqual([]);
    expect(stderr()).toContain('name.json is not a security profile');
    expect(reads).toEqual([]);
  });

  it('refuses an id that two files of the folder hold', async () => {
    inFolder(profile(), 'one');
    inFolder(profile({ schedules: { signatures: [{ risk: 'low' }] } }), 'two');
    expect((await scanned({ profile: 'acme.strict' })).code).toBe(1);
    expect(stderr()).toContain(
      'More than one file holds the security profile acme.strict'
    );
  });

  it('names a file of the folder that cannot be read when the profile is not found', async () => {
    inFolder('{ not json', 'broken');
    expect((await scanned({ profile: 'acme.strict' })).code).toBe(1);
    expect(stderr()).toContain('broken.json');
  });

  it.each([[5], [''], [null]])(
    'refuses a configuration whose profile is %p, and does not fall back to nist',
    async (value) => {
      write('config.json', { profile: value });
      const { code } = await scanned();
      expect(code).toBe(1);
      expect(stderr()).toContain('The "profile" of config.json must be');
      expect(reads).toEqual([]);
    }
  );

  it('warns about every check that it lowers below nist, or does not run', async () => {
    inFolder(
      profile({
        schedules: {},
        risk: { [LOCKOUT]: 'low' },
        select: { exclude: ['SES'] },
      })
    );
    await scanSecurity(options({ checks: [LOCKOUT], profile: 'acme.strict' }));
    expect(stderr()).toContain(
      `WARNING profile acme.strict lowers check ${LOCKOUT} to low on ${TODAY}, where nist gives high`
    );
    expect(stderr()).toContain(
      'WARNING profile acme.strict does not run: session.idle-timeout-long, session.max-time-long'
    );
  });
});

describe('dated risks', () => {
  /** A layer of checks of a person that follow dates, each over the provider settings that the bundled check reads. */
  const datedLayer = (...checks) =>
    write('dated.json', {
      schema: 1,
      catalogue: 'unit-dated',
      namespace: 'acme',
      checks: checks.map(([id, schedule, risk]) => ({
        id,
        family: 'XDT',
        title: id,
        schedule,
        risk,
        requires: { lib: '5.0.0-98' },
        applies: { deployments: ['cloud'] },
        read: 'oauth2-provider',
        evaluate: {
          type: 'property',
          path: 'coreOAuth2Config.statelessTokensEnabled',
          op: 'eq',
          value: true,
        },
        subject: { type: 'oauth2-provider', id: '{realm}' },
        evidence: ['coreOAuth2Config.statelessTokensEnabled'],
        mitigation: [
          {
            level: 1,
            strategy: 'manual',
            summary: 'Review the provider settings.',
            script: [],
            reversible: true,
            manual: { console: 'Realm > Services > OAuth2 Provider' },
          },
        ],
      })),
    });

  /** The lines of the summary of a report that say what it was judged by and what rises. */
  const summary = () =>
    stdout()
      .split('\n')
      .filter((line) =>
        /^Security scan: |^  (Profile|Cryptography|Preview|Next|Later)/.test(
          line
        )
      );

  it('a scan says the day, when the cryptography findings rise by which standard, and how to preview it', async () => {
    await scanSecurity(options());
    expect(summary()).toEqual([
      `Security scan: /alpha, evaluated ${TODAY}`,
      `  Cryptography deadlines (NIST IR 8547): 1 finding becomes medium on ${FIRST_STEP}, high on 2036-01-01`,
      `  Preview: --as-of ${FIRST_STEP}`,
    ]);
  });

  it('names a profile that is not the default one, and then no standard', async () => {
    await scanSecurity(options({ profile: 'pqc-strict' }));
    expect(summary()).toEqual([
      `Security scan: /alpha, evaluated ${TODAY}`,
      '  Profile: pqc-strict',
      `  Cryptography deadlines: 1 finding becomes high on ${FIRST_STEP}`,
      `  Preview: --as-of ${FIRST_STEP}`,
    ]);
    expect(stdout()).not.toContain('NIST');
    inFolder(profile({ schedules: {} }));
    write('config.json', { profile: 'acme.strict' });
    clear();
    await scanSecurity(options());
    expect(summary()).toEqual([
      `Security scan: /alpha, evaluated ${TODAY}`,
      '  Profile: acme.strict',
      `  Cryptography deadlines: 1 finding becomes medium on ${FIRST_STEP}, high on 2036-01-01`,
      `  Preview: --as-of ${FIRST_STEP}`,
    ]);
  });

  it('has no deadlines line when no finding follows a date', async () => {
    await scanSecurity(options({ checks: [LOCKOUT] }));
    expect(stdout()).toContain('1 finding(s)');
    expect(summary()).toEqual([`Security scan: /alpha, evaluated ${TODAY}`]);
  });

  it('leaves the count out of the later day only when the same findings rise on it', async () => {
    const run = (checks) =>
      options({
        catalogue: ['dated.json'],
        checks: [DATED, ...checks],
      });
    datedLayer(['acme.second', 'signatures', 'info']);
    await scanSecurity(run(['acme.second']));
    expect(stdout()).toContain(
      `deadlines (NIST IR 8547): 2 findings become medium on ${FIRST_STEP}, high on 2036-01-01\n`
    );

    // medium already today: it rises on the later day alone
    datedLayer(['acme.already-medium', 'signatures', 'medium']);
    clear();
    await scanSecurity(run(['acme.already-medium']));
    expect(stdout()).toContain(
      `deadlines (NIST IR 8547): 1 finding becomes medium on ${FIRST_STEP}, 2 findings become high on 2036-01-01\n`
    );

    // as many findings on each day, and not the same ones
    datedLayer(['acme.sealed', 'encryption', 'info']);
    inFolder(
      profile({
        schedules: {
          signatures: [{ risk: 'info' }, { from: FIRST_STEP, risk: 'medium' }],
          encryption: [{ risk: 'info' }, { from: '2036-01-01', risk: 'high' }],
        },
      })
    );
    clear();
    await scanSecurity({ ...run(['acme.sealed']), profile: 'acme.strict' });
    expect(stdout()).toContain(
      `deadlines: 1 finding becomes medium on ${FIRST_STEP}, 1 finding becomes high on 2036-01-01\n`
    );
  });

  it('baseline diff shows the same summary as a scan', async () => {
    await createSecurityBaseline(options());
    clear();
    await diffSecurityBaseline(options());
    expect(summary()).toEqual([
      `Security scan: /alpha, evaluated ${TODAY}`,
      `  Cryptography deadlines (NIST IR 8547): 1 finding becomes medium on ${FIRST_STEP}, high on 2036-01-01`,
      `  Preview: --as-of ${FIRST_STEP}`,
    ]);
  });

  it('--as-of previews a later day: its risks, its exit code, and nothing to write', async () => {
    const preview = await scanned({ asOf: FIRST_STEP, failOn: 'medium' });
    expect(preview.code).toBe(1);
    expect(preview.report.preview).toBe(true);
    expect(preview.report.evaluatedOn).toBe(FIRST_STEP);
    expect(preview.report.findings[0].risk).toBe('medium');
    expect((await scanned({ failOn: 'medium' })).code).toBe(0);
    clear();
    await scanSecurity(options({ asOf: FIRST_STEP }));
    // there is nothing to preview from a preview
    expect(summary()).toEqual([
      `Security scan: /alpha, evaluated ${FIRST_STEP} (a preview: nothing is written)`,
      '  Cryptography deadlines (NIST IR 8547): 1 finding becomes high on 2036-01-01',
    ]);
  });

  it.each([['2020-01-01'], ['tomorrow']])(
    'refuses the day %s once, before any realm',
    async (asOf) => {
      expect(await scanSecurity(everywhere({ asOf }))).toBe(1);
      expect(count(stderr(), 'as-of date')).toBe(1);
      expect([listed, reads]).toEqual([0, []]);
    }
  );

  it('reopens a baseline at the step, and says since when', async () => {
    expect(await createSecurityBaseline(options())).toBe(true);
    expect(records()[0].next).toEqual({ on: FIRST_STEP, risk: 'medium' });
    const later = await scanned({ asOf: FIRST_STEP });
    expect(later.report.findings[0]).toMatchObject({
      status: 'reopened',
      dated: FIRST_STEP,
    });
    clear();
    await scanSecurity(options({ asOf: FIRST_STEP }));
    expect(stdout()).toContain(`(risk rose on ${FIRST_STEP})`);
    const findingId = later.report.findings[0].id;
    clear();
    expect(
      await describeSecurityFinding(options({ findingId, asOf: FIRST_STEP }))
    ).toBe(true);
    expect(stdout()).toMatch(
      /Risk rose\s+│on 2031-01-01, by the dates of the check/
    );
  });

  it('says that the baseline was made with another profile, and only then', async () => {
    await createSecurityBaseline(options({ profile: 'pqc-strict' }));
    expect(stderr()).toContain(
      'The baseline is made with the profile pqc-strict'
    );
    clear();
    await scanSecurity(options({ profile: 'pqc-strict' }));
    expect(stderr()).not.toContain('Baseline metadata changed');
    clear();
    await scanSecurity(options());
    expect(count(stderr(), 'Baseline metadata changed: profile')).toBe(1);
    clear();
    await diffSecurityBaseline(options({ json: true }));
    expect(JSON.parse(stdout()).metadataChanges).toEqual(['profile']);
    clear();
    await updateSecurityBaseline(options());
    expect(count(stderr(), 'Baseline metadata changed: profile')).toBe(1);
    expect(read('baseline.json').profile.id).toBe('nist');
  });

  it('says nothing of the profile for a baseline that records none', async () => {
    await createSecurityBaseline(options());
    const baseline = read('baseline.json');
    delete baseline.profile;
    write('baseline.json', baseline);
    clear();
    await scanSecurity(options({ profile: 'pqc-strict' }));
    expect(stderr()).not.toContain('Baseline metadata changed');
  });

  it('diff with --as-of compares the policy of the run, which a preview does not hand back', async () => {
    await createSecurityBaseline(options());
    clear();
    await expect(
      diffSecurityBaseline(options({ json: true, asOf: FIRST_STEP }))
    ).resolves.toBe(0);
    expect(JSON.parse(stdout()).metadataChanges).toEqual([]);
    write('policy.json', { session: { maxSessionMinutes: 7 } });
    clear();
    await diffSecurityBaseline(
      options({ json: true, asOf: FIRST_STEP, policy: 'policy.json' })
    );
    expect(JSON.parse(stdout()).metadataChanges).toEqual(['policy']);
  });
});

describe('what belongs to no realm', () => {
  const asked = () => {
    const calls = [];
    const real = frodo.security.scan;
    scanSpy = jest
      .spyOn(frodo.security, 'scan')
      .mockImplementation(async (scanOptions) => {
        calls.push([scanOptions.realm, scanOptions.components]);
        return real(scanOptions);
      });
    return calls;
  };

  it('is scanned once, after the realms, in a report of its own', async () => {
    const calls = asked();
    const { report, code } = await scanned(everywhere());
    expect(calls).toEqual([
      ['/alpha', ['am']],
      ['/bravo', ['am']],
      [undefined, ['idm', 'cloud']],
    ]);
    expect(
      report.map((one) => [
        one.environment.realms,
        one.findings.map((finding) => finding.check),
      ])
    ).toEqual([
      [['/alpha'], [DATED]],
      [['/bravo'], [DATED]],
      [[], [IDM, CERTIFICATE]],
    ]);
    // the critical finding of what has no realm fails the run
    expect(code).toBe(1);
    expect(reads.filter((name) => name === 'idm-access')).toHaveLength(1);
  });

  it('is headed as no realm and counted in the overall result', async () => {
    await scanSecurity(everywhere());
    const outside = stdout().slice(stdout().indexOf('Security scan: no realm'));
    expect(outside).toContain(
      `Security scan: no realm (IDM, Cloud Environment), evaluated ${TODAY}\n  Outcome: `
    );
    // no finding of what has no realm follows a date
    expect(outside).not.toContain('deadlines');
    expect(stdout()).toContain(
      'Realms scanned: 2/2; findings: 4 (4 new, 0 reopened, 0 resolved), 2 of them with no realm; incomplete coverage: 0 realm(s)'
    );
    // its hint names no realm
    expect(stdout()).toContain(
      'frodo security describe -i <finding-id> <connection>\n'
    );
  });

  it('is left out by --realm-only, and nothing of it is read', async () => {
    const { report } = await scanned(everywhere({ realmOnly: true }));
    expect(report).toHaveLength(2);
    expect(reads).toEqual(['oauth2-provider', 'oauth2-provider']);
  });

  it('is not asked for when the run has no check of it', async () => {
    const calls = asked();
    const { report } = await scanned({ realm: undefined });
    expect(report).toHaveLength(2);
    expect(calls).toEqual([
      ['/alpha', ['am']],
      ['/bravo', ['am']],
    ]);
  });

  it('is in the one report of a named realm, and marked there', async () => {
    const run = { checks: [DATED, IDM, CERTIFICATE] };
    const calls = asked();
    const { report } = await scanned(run);
    expect(calls).toEqual([['alpha', undefined]]);
    expect(report.findings).toHaveLength(3);
    clear();
    await scanSecurity(options(run));
    expect(stdout()).toMatch(
      /SEC-IDM-\w+ \[CRITICAL\/new\] .*\(IDM, no realm\)/
    );
    expect(stdout()).toMatch(
      /SEC-KEY-\w+ \[MEDIUM\/new\] .*\(Cloud Environment, no realm\)/
    );
    expect(stdout()).not.toMatch(/SEC-OA2-\w+ .*no realm/);
  });

  it('is left out of a named realm by --realm-only', async () => {
    const calls = asked();
    const { report } = await scanned({
      checks: [DATED, IDM],
      realmOnly: true,
    });
    expect(calls).toEqual([['alpha', ['am']]]);
    expect(report.findings.map((finding) => finding.check)).toEqual([DATED]);
    expect(reads).toEqual(['oauth2-provider']);
  });

  it('that cannot be read makes the run incomplete, refuses a baseline and says the way out', async () => {
    const readSource = (name) => {
      if (name === 'env-certificates') throw new Error('synthetic refusal');
      return source(name);
    };
    expect(await scanSecurity(everywhere({ readSource }))).toBe(2);
    expect(stderr()).toContain(
      'incomplete coverage: 0 realm(s) and what has no realm'
    );
    expect(stderr()).toContain('fr:idc:certificate:read');
    expect(stderr()).toContain('--realm-only leaves');
    clear();
    expect(await createSecurityBaseline(everywhere({ readSource }))).toBe(
      false
    );
    expect(stderr()).toContain(
      'Refusing to create a baseline with incomplete coverage'
    );
    expect(existsSync(join(work, 'baseline.json'))).toBe(false);
    expect(
      await createSecurityBaseline(everywhere({ readSource, realmOnly: true }))
    ).toBe(true);
  });

  it('does not count as a realm: when no realm could be scanned the exit code is 2', async () => {
    const real = frodo.security.scan;
    scanSpy = jest
      .spyOn(frodo.security, 'scan')
      .mockImplementation(async (scanOptions) => {
        if (scanOptions.realm) throw new FrodoError('synthetic realm failure');
        return real(scanOptions);
      });
    // what has no realm is scanned and fails nothing: its report must not stand for a realm
    expect(
      await scanSecurity(
        everywhere({ allowFailures: true, checks: [DATED, CERTIFICATE] })
      )
    ).toBe(2);
    expect(stderr()).toContain('No realm was scanned');
    expect(stderr()).not.toContain('The exit code stays 0');
  });

  it('that fails is named beside the realms, and is not counted as one', async () => {
    const real = frodo.security.scan;
    scanSpy = jest
      .spyOn(frodo.security, 'scan')
      .mockImplementation(async (scanOptions) => {
        if (!scanOptions.realm)
          throw new FrodoError('synthetic outside failure');
        return real(scanOptions);
      });
    expect(await scanSecurity(everywhere())).toBe(1);
    expect(stderr()).toContain(
      'What has no realm could not be scanned: synthetic outside failure'
    );
    expect(stderr()).not.toContain('realms failed');
    expect(stderr()).not.toContain('The exit code stays 0');
  });

  it.each([
    ['nothing but it failed', false, {}, 1, 0],
    ['nothing but it failed, forgiven', false, { allowFailures: true }, 0, 1],
    ['a realm failed too', true, {}, 1, 0],
    ['a realm failed too, forgiven', true, { allowFailures: true }, 0, 1],
  ])(
    'is counted apart from the realms: %s',
    async (_label, realmFails, more, code, forgiven) => {
      const real = frodo.security.scan;
      scanSpy = jest
        .spyOn(frodo.security, 'scan')
        .mockImplementation(async (scanOptions) => {
          if (!scanOptions.realm)
            throw new FrodoError('synthetic outside failure');
          if (realmFails && scanOptions.realm.includes('bravo'))
            throw new FrodoError('synthetic realm failure');
          return real(scanOptions);
        });

      expect(
        await scanSecurity(everywhere({ checks: [DATED, IDM], ...more }))
      ).toBe(code);

      expect(count(stderr(), 'What has no realm could not be scanned')).toBe(1);
      expect(count(stderr(), 'The exit code stays 0')).toBe(forgiven);
      expect(stderr()).not.toContain('3 realms');
      expect(stderr()).not.toContain('- no realm');
      if (realmFails) {
        expect(stderr()).toContain('1 of 2 realms failed:');
        expect(stderr()).toContain('- /bravo: synthetic realm failure');
      } else expect(stderr()).not.toContain('realms failed');
    }
  );

  it('is written to a baseline of every realm', async () => {
    expect(await createSecurityBaseline(everywhere())).toBe(true);
    expect(
      records()
        .map((record) => `${record.component} ${record.realm ?? '-'}`)
        .sort()
    ).toEqual(['am /alpha', 'am /bravo', 'cloud -', 'idm -']);
  });

  it('that no check of the deployment reads does not stop a baseline', async () => {
    // the certificate checks are those of a Cloud Environment: nothing of them runs elsewhere
    state.setDeploymentType('forgeops');
    expect(
      await createSecurityBaseline(everywhere({ checks: [DATED, CERTIFICATE] }))
    ).toBe(true);
    expect(records().map((record) => record.component)).toEqual(['am', 'am']);
  });
});

describe('a baseline write for a named realm', () => {
  const run = (more = {}) => options({ checks: [DATED, IDM], ...more });
  const components = () =>
    records()
      .map((record) => record.component)
      .sort();

  it('writes the realm only, and says what it did not write', async () => {
    expect(await createSecurityBaseline(run())).toBe(true);
    expect(components()).toEqual(['am']);
    expect(stderr()).toContain(
      'Not written: 1 new or reopened finding with no realm (IDM). To write them, run frodo security baseline update with --include-none-realm.'
    );
  });

  it('writes it with --include-none-realm', async () => {
    expect(await createSecurityBaseline(run({ includeNoneRealm: true }))).toBe(
      true
    );
    expect(components()).toEqual(['am', 'idm']);
    expect(records().find((record) => record.component === 'idm').realm).toBe(
      undefined
    );
    expect(stderr()).not.toContain('Not written');
  });

  it('neither reads nor says anything of it with --realm-only', async () => {
    expect(await createSecurityBaseline(run({ realmOnly: true }))).toBe(true);
    expect(components()).toEqual(['am']);
    expect(reads).toEqual(['oauth2-provider']);
    expect(stderr()).not.toContain('Not written');
  });

  it('leaves what was written before as it was, and counts only what is new', async () => {
    await createSecurityBaseline(run({ includeNoneRealm: true }));
    const before = records().find((record) => record.component === 'idm');
    clear();
    expect(
      await updateSecurityBaseline(
        run({
          prune: true,
          readSource: (name) => (name === 'idm-access' ? [] : source(name)),
        })
      )
    ).toBe(true);
    expect(records().find((record) => record.component === 'idm')).toEqual(
      before
    );
    clear();
    await updateSecurityBaseline(run());
    expect(stderr()).not.toContain('Not written');
  });

  it('counts a finding of no realm that is reopened among what it did not write', async () => {
    const resolved = (name) => (name === 'idm-access' ? [] : source(name));
    await createSecurityBaseline(run({ includeNoneRealm: true }));
    await updateSecurityBaseline(
      run({ includeNoneRealm: true, readSource: resolved })
    );
    clear();
    await updateSecurityBaseline(run());
    expect(stderr()).toContain(
      'Not written: 1 new or reopened finding with no realm (IDM).'
    );
    // and it is a reopened one, not a new one
    clear();
    await scanSecurity(run({ json: true }));
    expect(
      JSON.parse(stdout()).findings.find((finding) => finding.check === IDM)
        .status
    ).toBe('reopened');
  });

  it('says of a refused write what an unreadable source needs', async () => {
    const readSource = (name) => {
      if (name === 'secret-mapping-targets')
        throw new Error('synthetic refusal');
      return source(name);
    };
    expect(
      await createSecurityBaseline(
        options({ checks: [MISSING_SECRET], readSource })
      )
    ).toBe(false);
    expect(existsSync(join(work, 'baseline.json'))).toBe(false);
    expect(count(stderr(), 'fr:idc:esv:read')).toBe(1);
  });

  it('is never a preview: --as-of has no part in it', async () => {
    expect(await createSecurityBaseline(run({ asOf: FIRST_STEP }))).toBe(true);
    expect(records()[0].risk).toBe('info');
    expect(await updateSecurityBaseline(run({ asOf: FIRST_STEP }))).toBe(true);
    expect(records()[0].risk).toBe('info');
  });
});

describe('baseline accept', () => {
  const accept = async (expires) => {
    const id = Object.keys(read('baseline.json').findings)[0];
    clear();
    const accepted = await acceptSecurityBaseline(
      options({
        findingId: id,
        reason: 'Reviewed',
        owner: 'security-owner',
        expires,
      })
    );
    return { id, accepted };
  };
  const inDays = (days) =>
    new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

  it('says that the acceptance holds until its expiry, or until the risk rises before that', async () => {
    await createSecurityBaseline(options());
    const soon = inDays(30);
    expect((await accept(soon)).accepted).toBe(true);
    expect(stderr()).toContain(`The acceptance holds until ${soon}`);
    expect(stderr()).not.toContain('when the risk rises');
    expect((await accept('2032-06-30')).accepted).toBe(true);
    expect(stderr()).toContain(
      `The acceptance holds until ${FIRST_STEP}, when the risk rises to medium`
    );
  });

  it('says it once for all the findings of a check that hold as long', async () => {
    const two = [
      DATA['env-certificates'][0],
      { ...DATA['env-certificates'][0], _id: 'c2' },
    ];
    const readSource = (name) =>
      name === 'env-certificates' ? two : source(name);
    await createSecurityBaseline(
      options({ realm: undefined, checks: [LOCKOUT, CERTIFICATE], readSource })
    );
    clear();
    const soon = inDays(30);
    expect(
      await acceptSecurityBaseline(
        options({
          realm: undefined,
          check: CERTIFICATE,
          reason: 'Reviewed',
          owner: 'security-owner',
          expires: soon,
        })
      )
    ).toBe(true);
    expect(stderr()).toContain(`2 acceptances hold until ${soon}`);
    expect(count(stderr(), 'until')).toBe(1);
  });

  it('asks for baseline update when the day of a record has passed', async () => {
    await createSecurityBaseline(options());
    const baseline = read('baseline.json');
    Object.values(baseline.findings)[0].next = {
      on: '2020-01-01',
      risk: 'medium',
    };
    write('baseline.json', baseline);
    expect((await accept(inDays(30))).accepted).toBe(false);
    expect(stderr()).toContain('Run frodo security baseline update first');
  });
});

describe('check validate with profile files', () => {
  it('validates a profile file as a profile, not as a layer of checks', async () => {
    write('acme.json', profile());
    expect(await validateSecurityChecks(['acme.json'], options())).toBe(0);
    expect(stdout()).toContain('Validated the profile file acme.json');
    expect(stdout()).toContain('0 definition problems');
  });

  it('says what is wrong with one that cannot be used', async () => {
    write('acme.json', profile({ risk: { 'no.such-check': 'high' } }));
    expect(await validateSecurityChecks(['acme.json'], options())).toBe(1);
    expect(stderr()).toContain('risk names unknown check');
  });

  it('does not fail the tests of the checks for a profile that raises a threshold', async () => {
    write('acme.json', profile({ policy: { crypto: { minRsaBits: 3072 } } }));
    expect(await validateSecurityChecks(['acme.json'], options())).toBe(0);
  });

  it('names each file that cannot be used, and answers 1 for any of them', async () => {
    write('good.json', profile());
    write('bad.json', profile({ profile: 'acme.bad', schema: 2 }));
    expect(
      await validateSecurityChecks(
        ['good.json', 'bad.json'],
        options({ json: true })
      )
    ).toBe(1);
    const result = JSON.parse(stdout());
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([
      expect.stringContaining('Invalid security profile "acme.bad"'),
    ]);
  });

  it('is not stopped by a configured profile that cannot be used', async () => {
    write('config.json', { profile: 'acme.none' });
    write('acme.json', profile());
    expect(await validateSecurityChecks(['acme.json'], options())).toBe(0);
  });
});

describe('security profile list and describe', () => {
  it('lists the bundled and the local profiles, marks the one in force and says which cannot be used', async () => {
    inFolder(profile());
    inFolder(profile({ profile: 'acme.broken', schema: 2 }), 'broken');
    write('config.json', { profile: 'acme.strict' });
    expect(await listSecurityProfiles(options({ json: true }))).toBe(true);
    expect(
      JSON.parse(stdout()).map((entry) => [
        entry.profile,
        entry.origin,
        entry.inForce,
        entry.problem === undefined,
      ])
    ).toEqual([
      ['nist', 'frodo', false, true],
      ['pqc-strict', 'frodo', false, true],
      ['acme.strict', 'custom', true, true],
      ['acme.broken', 'custom', false, false],
    ]);
    expect(stderr()).toContain('WARNING profile acme.broken cannot be used');
    clear();
    await listSecurityProfiles(options({ long: true }));
    expect(stdout()).toMatch(/acme\.strict.*Acme strict.*custom.*nist.*yes/);
    clear();
    // without -l: one id to a line and nothing else; a file without an id is only warned about
    inFolder('{ not json', 'unreadable');
    expect(await listSecurityProfiles(options())).toBe(true);
    expect(stdout().split('\n')).toEqual([
      'nist',
      'pqc-strict',
      'acme.strict',
      'acme.broken',
    ]);
    expect(stderr()).toContain('WARNING profile acme.broken cannot be used');
    expect(stderr()).toContain('unreadable.json');
  });

  it('say once that the policy file cannot be used, and not of each profile', async () => {
    write('.frodo/security-scan/policy.json', {
      password: { minimumLength: 14 },
    });
    inFolder(profile());
    inFolder(profile({ profile: 'acme.broken', schema: 2 }), 'broken');
    const said =
      'the policy file .frodo/security-scan/policy.json cannot be used: Invalid security policy: policy password.minimumLength is not a key of the policy';
    expect(await listSecurityProfiles(options({ json: true }))).toBe(true);
    expect(
      JSON.parse(stdout())
        .filter((entry) => entry.problem)
        .map((entry) => entry.profile)
    ).toEqual(['acme.broken']);
    expect(count(stderr(), `WARNING ${said}`)).toBe(1);
    expect(count(stderr(), 'Invalid security policy')).toBe(1);
    expect(stderr()).toContain('WARNING profile acme.broken cannot be used');
    clear();
    expect(await describeSecurityProfile('acme.strict', options())).toBe(false);
    expect(count(stderr(), said)).toBe(1);
    expect(stdout()).toBe('');
    // the problem of the profile that was asked for comes first
    clear();
    expect(await describeSecurityProfile('acme.broken', options())).toBe(false);
    expect(stderr()).toContain('schema must be 1');
  });

  it('says of each of two files with one id that neither can be used by it', async () => {
    inFolder(profile(), 'one');
    inFolder(profile(), 'two');
    await listSecurityProfiles(options({ json: true }));
    const flagged = JSON.parse(stdout()).filter((entry) => entry.problem);
    expect(flagged.map((entry) => entry.file)).toEqual([
      '.frodo/security-scan/profiles/one.json',
      '.frodo/security-scan/profiles/two.json',
    ]);
    clear();
    expect(await describeSecurityProfile('acme.strict', options())).toBe(false);
    expect(stderr()).toContain('More than one file of the folder');
  });

  it('offers the bundled ids and those of the folder to pick from', async () => {
    const { leaves } = await loadCommandTree();
    const command = leaves.find(
      (leaf) => leaf.name() === 'describe' && leaf.parent?.name() === 'profile'
    );
    const [pick] = familyEntityPicks(command);
    expect([pick.name, pick.kind, pick.needsLogin]).toEqual([
      'profileId',
      'security profile',
      false,
    ]);
    inFolder(profile());
    expect((await pick.load()).map((entry) => pick.label(entry))).toEqual([
      'nist',
      'pqc-strict',
      'acme.strict',
    ]);
  });

  it('marks a file outside the folder that the configuration names', async () => {
    write('mine.json', profile());
    write('config.json', { profile: 'mine.json' });
    await listSecurityProfiles(options({ json: true }));
    const entries = JSON.parse(stdout());
    expect(entries.filter((entry) => entry.inForce)).toEqual([
      expect.objectContaining({ profile: 'acme.strict', file: 'mine.json' }),
    ]);
  });

  it('describes a bundled profile with its dates', async () => {
    expect(await describeSecurityProfile('nist', options())).toBe(true);
    expect(stdout()).toContain('NIST IR 8547 transition dates');
    expect(stdout()).toMatch(
      /signatures\s*│info, medium from 2031-01-01, high from 2036-01-01/
    );
    expect(stdout()).toMatch(/In force\s+│yes/);
  });

  it('describes a profile of a person: what it replaces, fixes, selects and lowers', async () => {
    inFolder(
      profile({
        risk: { [LOCKOUT]: 'low' },
        select: { exclude: ['SES'] },
        policy: { crypto: { minRsaBits: 3072 } },
      })
    );
    expect(await describeSecurityProfile('acme.strict', options())).toBe(true);
    for (const part of [
      'Extends',
      'high',
      '(from nist)',
      `${LOCKOUT}: low`,
      'Excluded: SES',
      'crypto.minRsaBits: 3072',
      'Checks not run',
      'session.idle-timeout-long',
      'Lower than nist',
    ])
      expect(stdout()).toContain(part);
  });

  it('refuses a profile that is not there, or that cannot be used', async () => {
    expect(await describeSecurityProfile('acme.none', options())).toBe(false);
    expect(stderr()).toContain('Unknown security profile: acme.none');
    inFolder(profile({ schema: 2 }));
    clear();
    expect(await describeSecurityProfile('acme.strict', options())).toBe(false);
    expect(stderr()).toContain('schema must be 1');
  });
});

describe('the checks and findings, with their dates and components', () => {
  /** A check of a person, whose mitigation the loader makes manual: a mitigation that is not loaded. */
  const check = (id, more = {}) => ({
    ...(id === undefined ? {} : { id }),
    family: 'XSK',
    title: 'Lockout count is high',
    risk: 'low',
    requires: { lib: '5.0.0-71' },
    applies: { deployments: ['cloud'] },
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
    ...more,
  });

  it('check list prints only the ids, and keeps what a profile takes away on stderr', async () => {
    const all = frodo.security.checks.load({ versions: VERSIONS });
    expect(await listSecurityChecks(options())).toBe(true);
    expect(stdout().split('\n')).toEqual(all.checks.map((check) => check.id));
    expect(stderr()).toBe('');
    clear();
    inFolder(
      profile({ risk: { [LOCKOUT]: 'low' }, select: { exclude: ['SES'] } })
    );
    await listSecurityChecks(options({ profile: 'acme.strict' }));
    expect(stdout().split('\n')).toContain(DATED);
    expect(stdout().split('\n')).not.toContain('session.idle-timeout-long');
    // every line is an id: no header
    for (const line of stdout().split('\n'))
      expect(line).toMatch(/^[a-z0-9.-]+$/);
    expect(stderr()).toContain(
      `WARNING profile acme.strict lowers check ${LOCKOUT} to low`
    );
    expect(stderr()).toContain('WARNING profile acme.strict does not run: ');
  });

  it('check list --skipped lists the ids of the checks that were not loaded too', async () => {
    const old = { lib: '5.0.0-71' };
    const loaded = frodo.security.checks.load({ versions: old });
    expect(loaded.checks.length).toBeGreaterThan(0);
    expect(loaded.notLoaded.length).toBeGreaterThan(0);
    await listSecurityChecks(options({ versions: old }));
    const plain = stdout().split('\n');
    clear();
    await listSecurityChecks(options({ versions: old, skipped: true }));
    expect(stdout().split('\n')).toEqual([
      ...plain,
      ...loaded.notLoaded
        .filter((entry) => entry.scope === 'check')
        .map((entry) => entry.id),
    ]);
  });

  it('check list --skipped prints each id once and no placeholder, whatever a layer declares', async () => {
    write('layer.json', {
      schema: 1,
      catalogue: 'unit-skipped',
      namespace: 'acme',
      checks: [
        check('acme.lockout-count'),
        check('acme.future', { requires: { lib: '9.9.9' } }),
        // what a layer can give as an id: none of these is one
        check(undefined),
        check(null),
        check(42),
        check({}),
        check({ toString: 1 }),
        check([{ toString: 1 }]),
        check(['acme.two', 'acme.items']),
        'not a check',
        // a list that reads as an id is no text, so the library does not load the check either
        check(['acme.listed']),
        check([['acme.nested']]),
        // the id of a bundled check, which stays loaded
        check(LOCKOUT),
      ],
    });
    const listed = async (more = {}) => {
      clear();
      expect(
        await listSecurityChecks(
          options({ catalogue: ['layer.json'], skipped: true, ...more })
        )
      ).toBe(true);
      return stdout().split('\n');
    };
    const ids = await listed();
    expect(ids).not.toContain('acme.listed');
    expect(ids).not.toContain('acme.nested');
    expect(ids).toEqual([...new Set(ids)]);
    expect(ids).toEqual(
      expect.arrayContaining([LOCKOUT, 'acme.lockout-count', 'acme.future'])
    );
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(\.[a-z0-9-]+)+$/);
    expect(
      count(stderr(), 'of unit-skipped that was not loaded has no id')
    ).toBe(10);
    // without --skipped, and as a table, the same layer is no error either
    expect(await listed({ skipped: false })).toContain('acme.lockout-count');
    clear();
    expect(
      await listSecurityChecks(
        options({ catalogue: ['layer.json'], long: true })
      )
    ).toBe(true);
    // a check that the profile does not run is loaded, also when its mitigation is not
    inFolder(profile({ select: { exclude: ['XSK'] } }));
    expect(await listed({ profile: 'acme.strict' })).not.toContain(
      'acme.lockout-count'
    );
  });

  it.each([
    ['the text toString', 'toString', 'toString'],
    ['an object with a member toString', { toString: 1 }, '(no id)'],
  ])(
    'check status warns about a check whose id is %s',
    async (_what, id, named) => {
      write('layer.json', {
        schema: 1,
        catalogue: 'unit-status',
        namespace: 'acme',
        checks: [check(id)],
      });
      expect(
        await statusSecurityChecks(options({ catalogue: ['layer.json'] }))
      ).toBe(true);
      expect(stderr()).toContain(`not loaded ${named}: invalid definition`);
    }
  );

  it('does not load a check whose id is a list, and a profile says nothing about it', async () => {
    write('layer.json', {
      schema: 1,
      catalogue: 'unit-listed',
      namespace: 'acme',
      checks: [check(['acme.listed'])],
    });
    inFolder(profile({ select: { exclude: ['XSK'] } }));
    expect(
      await listSecurityChecks(
        options({ catalogue: ['layer.json'], profile: 'acme.strict' })
      )
    ).toBe(true);
    expect(stdout().split('\n')).not.toContain('acme.listed');
    expect(stderr()).toContain(
      'WARNING check not loaded (no id): invalid definition: (no id): id must be a text'
    );
    expect(stderr()).not.toContain('acme.listed');
  });

  it('profile list prints each id once, and nothing for a file without an id', async () => {
    inFolder(profile(), 'one');
    inFolder(profile(), 'two');
    inFolder(profile({ profile: 'nist' }), 'three');
    inFolder(profile({ profile: undefined }), 'four');
    inFolder(profile({ profile: '  ' }), 'five');
    inFolder(profile({ profile: 42 }), 'six');
    expect(await listSecurityProfiles(options())).toBe(true);
    expect(stdout().split('\n')).toEqual(['nist', 'pqc-strict', 'acme.strict']);
    for (const file of ['four.json', 'five.json', 'six.json'])
      expect(stderr()).toContain(file);
  });

  /** The ids of the checks that follow dates, as the library loads them. */
  const followDates = () =>
    frodo.security.checks
      .load({ versions: VERSIONS })
      .checks.filter((check) => check.schedule)
      .map((check) => check.id);
  /** The row of a profile in the table of the profile list, without colours. */
  const profileRow = (id) =>
    stripVTControlCharacters(stdout())
      .split('\n')
      .find((line) => line.split('│')[0].trim() === id);

  it('profile list -l and describe say what a profile applies to, and that one is in force at a time', async () => {
    const ids = followDates();
    const appliesTo = `cryptography (${ids.length} checks)`;
    expect(ids.length).toBeGreaterThan(1);
    expect(await listSecurityProfiles(options({ long: true }))).toBe(true);
    expect(stdout()).toContain('Applies to');
    for (const id of ['nist', 'pqc-strict'])
      expect(profileRow(id)).toContain(appliesTo);
    expect(stdout().split('\n').at(-1)).toBe(
      'One profile is in force at a time.'
    );
    clear();
    await listSecurityProfiles(options({ json: true }));
    for (const entry of JSON.parse(stdout()))
      expect(entry.appliesTo).toEqual({ cryptography: ids, other: [] });
    clear();
    await describeSecurityProfile('pqc-strict', options());
    expect(stdout()).toMatch(/In force\s+│no \(one profile is in force at a time\)/);
    expect(stdout()).toContain(`Applies to│${appliesTo}`);
    clear();
    await describeSecurityProfile('nist', options({ json: true }));
    expect(JSON.parse(stdout()).appliesTo).toEqual({
      cryptography: ids,
      other: [],
    });
  });

  it('say of a profile of a person what it applies to and what it changes of its base', async () => {
    const ids = followDates();
    const sessions = frodo.security.checks
      .load({ versions: VERSIONS })
      .checks.filter((check) => check.family === 'SES').length;
    inFolder(
      profile({
        risk: { [LOCKOUT]: 'low', [DATED]: 'high' },
        select: { exclude: ['SES'] },
        policy: { crypto: { minRsaBits: 3072 } },
      })
    );
    inFolder(
      profile({
        profile: 'acme.plain',
        extends: 'pqc-strict',
        schedules: undefined,
      }),
      'plain'
    );
    const changed = `cryptography (${ids.length} checks) and 1 other check; extends nist, changes: dates of signatures, fixed risk of 2 checks, ${sessions} checks not run, 1 policy value`;
    const plain = `cryptography (${ids.length} checks); extends pqc-strict, changes nothing`;
    await listSecurityProfiles(options({ long: true }));
    expect(profileRow('acme.strict')).toContain(changed);
    expect(profileRow('acme.plain')).toContain(plain);
    clear();
    await describeSecurityProfile('acme.strict', options());
    expect(stdout()).toContain(`Applies to│${changed}`);
    clear();
    await describeSecurityProfile('acme.strict', options({ json: true }));
    // what the profile as a whole sets the dates or the risk of
    expect(JSON.parse(stdout()).appliesTo).toEqual({
      cryptography: ids,
      other: [LOCKOUT],
    });
  });

  it('give of a profile of a person the count of the checks that it runs, not of its base', async () => {
    const all = frodo.security.checks.load({ versions: VERSIONS }).checks;
    const kept = followDates().filter(
      (id) => all.find((check) => check.id === id).family !== 'KEY'
    );
    expect(kept.length).toBeLessThan(followDates().length);
    inFolder(profile({ select: { families: ['SES'] } }));
    inFolder(
      profile({ profile: 'acme.nokeys', select: { exclude: ['KEY'] } }),
      'nokeys'
    );
    await listSecurityProfiles(options({ long: true }));
    expect(profileRow('acme.strict')).toContain('no checks; extends nist,');
    expect(profileRow('acme.nokeys')).toContain(
      `cryptography (${kept.length} checks); extends nist,`
    );
    clear();
    await describeSecurityProfile('acme.strict', options());
    expect(stdout()).toContain('Applies to│no checks; extends nist,');
    clear();
    await listSecurityProfiles(options({ json: true }));
    const appliesTo = Object.fromEntries(
      JSON.parse(stdout()).map((entry) => [entry.profile, entry.appliesTo])
    );
    expect(appliesTo['acme.strict'].cryptography).toEqual([]);
    expect(appliesTo['acme.nokeys'].cryptography).toEqual(kept);
  });

  it('count a dated check of a layer, and not one whose risk a layer sets', async () => {
    const ids = followDates();
    write('layer.json', {
      schema: 1,
      catalogue: 'unit-applies',
      namespace: 'acme',
      checks: [
        check('acme.signing-count', {
          schedule: 'signatures',
          requires: { lib: '5.0.0-98' },
        }),
        check('acme.lockout-count'),
      ],
      override: { [DATED]: { risk: 'low' } },
    });
    await listSecurityProfiles(
      options({ json: true, catalogue: ['layer.json'] })
    );
    const [nist] = JSON.parse(stdout());
    expect(nist.appliesTo.cryptography).toContain('acme.signing-count');
    expect(nist.appliesTo.cryptography).not.toContain(DATED);
    expect(nist.appliesTo.cryptography).toHaveLength(ids.length);
    expect(nist.appliesTo.other).toEqual([]);
  });

  it('say of no profile that cannot be used what it applies to, whatever its file says', async () => {
    inFolder(profile({ appliesTo: 'everything' }));
    await listSecurityProfiles(options({ json: true }));
    const entry = JSON.parse(stdout()).at(-1);
    expect(entry.problem).toContain('appliesTo');
    expect(entry).not.toHaveProperty('appliesTo');
    clear();
    await listSecurityProfiles(options({ long: true }));
    expect(profileRow('acme.strict')).toMatch(/│-\s+│\.frodo/);
    expect(stdout()).not.toContain('everything │');
  });

  it('check list -l shows the risk of today and the next step of the profile', async () => {
    expect(await listSecurityChecks(options({ long: true }))).toBe(true);
    // the default profile is not named
    expect(stdout()).toMatch(new RegExp(`^Evaluated: ${TODAY}$`, 'm'));
    expect(stdout()).not.toMatch(/^Profile/m);
    expect(stdout()).toContain('Next risk');
    const row = () =>
      stdout()
        .split('\n')
        .find((line) => line.includes(DATED));
    expect(row()).toMatch(/info\s+│medium from 2031-01-01/);
    clear();
    await listSecurityChecks(options({ profile: 'pqc-strict', long: true }));
    expect(stdout()).toContain(`Profile: pqc-strict\nEvaluated: ${TODAY}\n`);
    expect(row()).toMatch(/medium\s+│high from 2031-01-01/);
  });

  it('check describe says the next step and the schedule, and the component of a check without a realm', async () => {
    expect(await describeSecurityCheck(DATED, options())).toBe(true);
    expect(stdout()).toMatch(/Risk\s+│INFO \(medium from 2031-01-01\)/);
    expect(stdout()).toMatch(
      /Schedule\s+│signatures: medium from 2031-01-01, high from 2036-01-01/
    );
    expect(stdout()).not.toContain('Component');
    clear();
    await describeSecurityCheck(IDM, options());
    expect(stdout()).toMatch(/Component\s+│IDM, no realm/);
    expect(stdout()).not.toContain('Schedule');
    expect(stdout()).not.toMatch(/Profile\s+│/);
    clear();
    await describeSecurityCheck(IDM, options({ profile: 'pqc-strict' }));
    expect(stdout()).toMatch(/Profile\s+│pqc-strict/);
  });

  it('check describe says that the profile does not run a check', async () => {
    inFolder(profile({ select: { exclude: ['SES'] } }));
    expect(
      await describeSecurityCheck(
        'session.idle-timeout-long',
        options({ profile: 'acme.strict' })
      )
    ).toBe(false);
    expect(stderr()).toContain(
      'Check session.idle-timeout-long is not run by the profile acme.strict'
    );
  });

  it('check status names a profile that is not the default one, and only then', async () => {
    expect(await statusSecurityChecks(options({ profile: 'pqc-strict' }))).toBe(
      true
    );
    expect(stdout()).toContain(`Profile: pqc-strict\nEvaluated: ${TODAY}`);
    clear();
    expect(await statusSecurityChecks(options())).toBe(true);
    expect(stdout()).toMatch(new RegExp(`^Evaluated: ${TODAY}$`, 'm'));
    expect(stdout()).not.toMatch(/^Profile/m);
  });

  it('describe says the next step, the day of a preview and the component', async () => {
    const run = { checks: [DATED, IDM] };
    const { report } = await scanned(run);
    const [dated, idm] = [DATED, IDM].map(
      (check) => report.findings.find((finding) => finding.check === check).id
    );
    const described = async (findingId, more = {}) => {
      clear();
      expect(
        await describeSecurityFinding(
          options({
            ...run,
            findingId,
            listers: { 'idm-access': () => ({ ids: ['the-default-rule'] }) },
            ...more,
          })
        )
      ).toBe(true);
      return stdout();
    };
    expect(await described(dated)).toMatch(
      /Risk\s+│INFO \(medium from 2031-01-01\)/
    );
    expect(stdout()).not.toContain('Component');
    expect(await described(dated, { asOf: FIRST_STEP })).toMatch(
      /Risk\s+│MEDIUM \(high from 2036-01-01\)/
    );
    expect(stdout()).toMatch(/Evaluated\s+│2031-01-01, a preview/);
    expect(stdout()).not.toMatch(/Profile\s+│/);
    expect(await described(dated, { profile: 'pqc-strict' })).toMatch(
      /Risk\s+│MEDIUM \(high from 2031-01-01\)/
    );
    expect(stdout()).toMatch(/Profile\s+│pqc-strict/);
    expect(await described(idm)).toMatch(/Component\s+│IDM, no realm/);
    expect(stdout()).toMatch(/Risk\s+│CRITICAL/);
  });
});

describe('a secret mapping to a missing ESV secret', () => {
  const run = (more = {}) => options({ checks: [MISSING_SECRET], ...more });

  it('is a high finding of its realm that fails a scan, and says what it counted', async () => {
    const { code, report } = await scanned(run());
    expect(code).toBe(1);
    expect(report.findings).toEqual([
      expect.objectContaining({
        check: MISSING_SECRET,
        component: 'am',
        realm: '/alpha',
        risk: 'high',
      }),
    ]);
    clear();
    await scanSecurity(run());
    expect(stdout()).toContain(
      `Secret mapping to a missing ESV secret (${MISSING_SECRET}) — 1 finding`
    );
    expect(stdout()).toContain(
      `[HIGH/new] The secret mapping "ESV/${SIGNING_LABEL}"`
    );
    expect(stdout()).not.toContain('no realm');
  });

  it('is described with its family and its counts', async () => {
    const { report } = await scanned(run());
    clear();
    expect(
      await describeSecurityFinding(
        run({
          findingId: report.findings[0].id,
          listers: {
            'secret-mapping-targets': () => ({ ids: [`ESV/${SIGNING_LABEL}`] }),
          },
        })
      )
    ).toBe(true);
    expect(stdout()).toMatch(/Family\s+│Keys and certificates \(KEY\)/);
    expect(stdout()).toMatch(/Risk\s+│HIGH/);
    expect(stdout()).toMatch(/missingCount\s+│1/);
    expect(stdout()).toMatch(/activeMissing\s*│true/);
    clear();
    await describeSecurityCheck(MISSING_SECRET, options());
    expect(stdout()).toMatch(/Configuration source\s*│secret-mapping-targets/);
    expect(stdout()).toMatch(/Deployments\s+│cloud/);
  });

  it('is in the check list and the KEY family', async () => {
    await listSecurityChecks(options({ long: true }));
    expect(stdout()).toMatch(new RegExp(`${MISSING_SECRET}\\s*│KEY\\s*│high`));
    const { report } = await scanned(
      options({ checks: undefined, families: ['KEY'], realmOnly: true })
    );
    expect(report.findings.map((finding) => finding.check)).toContain(
      MISSING_SECRET
    );
  });

  it('that cannot be read says which scope the list of the secrets needs', async () => {
    const readSource = (name) => {
      if (name === 'secret-mapping-targets')
        throw new Error('synthetic refusal');
      return source(name);
    };
    expect(await scanSecurity(run({ readSource }))).toBe(2);
    expect(stdout()).toContain('secret-mapping-targets');
    expect(stderr()).toContain('fr:idc:esv:read');
    // nothing of it belongs to no realm, so that way out is not offered
    expect(stderr()).not.toContain('--realm-only');
  });
});

describe('a policy value that is not the default', () => {
  const SIGNING = 'oauth2.access-token-signing-quantum-vulnerable';
  const run = (check, data, more = {}) =>
    options({
      checks: [check],
      readSource: (name) => {
        reads.push(name);
        return structuredClone(data[name] ?? DATA[name]);
      },
      ...more,
    });
  const warning = (from, path, value) =>
    `WARNING ${from} sets policy ${path} to ${value}, which is not the default`;

  // each threshold, a published value that the default finds, and a value of a profile that no longer finds it
  it.each([
    [
      'crypto.minRsaBits',
      'oauth2.jwks-rsa-key-short',
      {
        'oauth2-jwks': [
          { _id: 'sig RSA 1536', use: 'sig', kty: 'RSA', bits: 1536 },
        ],
      },
      { crypto: { minRsaBits: 1024 } },
      '1024',
    ],
    [
      'session.maxIdleMinutes',
      'session.idle-timeout-long',
      { 'session-service': { maxIdleTime: 60, maxSessionTime: 100 } },
      { session: { maxIdleMinutes: 600 } },
      '600',
    ],
    [
      'session.maxSessionMinutes',
      'session.max-time-long',
      { 'session-service': { maxIdleTime: 10, maxSessionTime: 480 } },
      { session: { maxSessionMinutes: 600 } },
      '600',
    ],
    [
      'password.minLength',
      'password.min-length',
      {
        'password-policy': {
          validator: [
            { type: 'length-based', enabled: true, minPasswordLength: 8 },
          ],
        },
      },
      { password: { minLength: 8 } },
      '8',
    ],
    [
      'crypto.jws.quantumVulnerable',
      SIGNING,
      {},
      { crypto: { jws: { quantumVulnerable: ['ES256'] } } },
      'ES256',
    ],
  ])(
    '%s of a profile that drops a finding is said',
    async (path, check, data, policy, value) => {
      inFolder(profile({ schedules: {}, policy }));
      const found = async (more) => {
        clear();
        await scanSecurity(run(check, data, { json: true, ...more }));
        return JSON.parse(stdout()).findings.length;
      };

      expect(await found()).toBe(1);
      expect(stderr()).not.toContain('sets policy');

      expect(await found({ profile: 'acme.strict' })).toBe(0);
      expect(count(stderr(), warning('profile acme.strict', path, value))).toBe(
        1
      );
      expect(count(stderr(), 'sets policy')).toBe(1);
    }
  );

  it('is said of a list that holds more than the default, and of an empty one', async () => {
    inFolder(
      profile({
        policy: {
          crypto: { jwe: { weak: ['RSA1_5', 'dir'] }, xml: { weak: [] } },
        },
      })
    );
    await scanSecurity(options({ profile: 'acme.strict' }));
    expect(stderr()).toContain(
      warning('profile acme.strict', 'crypto.jwe.weak', 'RSA1_5, dir')
    );
    expect(stderr()).toContain(
      warning('profile acme.strict', 'crypto.xml.weak', 'an empty list')
    );
  });

  it('says nothing of a value that is the default', async () => {
    inFolder(
      profile({
        policy: {
          crypto: { minRsaBits: 2048, jwe: { weak: ['RSA1_5'] } },
          session: { maxIdleMinutes: 15 },
        },
      })
    );
    await scanSecurity(options({ profile: 'acme.strict' }));
    expect(stderr()).not.toContain('sets policy');
  });

  it('is said of the policy file, and of it alone where it sets what the profile sets', async () => {
    inFolder(
      profile({
        policy: { session: { maxIdleMinutes: 600 }, crypto: { minRsaBits: 9 } },
      })
    );
    write('policy.json', {
      session: { maxIdleMinutes: 30 },
      crypto: { minRsaBits: 2048 },
      password: { minLength: 10 },
    });
    await scanSecurity(
      options({ profile: 'acme.strict', policy: 'policy.json' })
    );
    const file = 'the policy file policy.json';
    expect(stderr()).toContain(warning(file, 'session.maxIdleMinutes', '30'));
    expect(stderr()).toContain(warning(file, 'password.minLength', '10'));
    // the file sets the default again over the value of the profile
    expect(count(stderr(), 'sets policy')).toBe(2);
  });

  it('is not said of a key of a layer of your own, which has no default', async () => {
    write('.frodo/security-scan/layers/acme.json', {
      schema: 1,
      catalogue: 'acme',
      namespace: 'acme',
      checks: [],
    });
    write('.frodo/security-scan/policy.json', {
      acme: { threshold: 5 },
      session: { maxIdleMinutes: 30 },
    });
    expect(await scanSecurity(options())).toBe(0);
    expect(count(stderr(), 'sets policy')).toBe(1);
    expect(stderr()).toContain('sets policy session.maxIdleMinutes to 30');
  });

  it('is said once for a run over every realm', async () => {
    inFolder(profile({ policy: { crypto: { minRsaBits: 1024 } } }));
    await scanSecurity(everywhere({ profile: 'acme.strict' }));
    expect(count(stderr(), 'sets policy crypto.minRsaBits')).toBe(1);
  });

  it.each([
    ['check list', () => listSecurityChecks(weakened())],
    ['check describe', () => describeSecurityCheck(SIGNING, weakened())],
    ['check status', () => statusSecurityChecks(weakened())],
    [
      'diff',
      async () => {
        await createSecurityBaseline(options());
        clear();
        await diffSecurityBaseline(weakened());
      },
    ],
    ['baseline create', () => createSecurityBaseline(weakened())],
    [
      'baseline update',
      async () => {
        await createSecurityBaseline(options());
        clear();
        await updateSecurityBaseline(weakened());
      },
    ],
    [
      'describe',
      async () => {
        const { report } = await scanned();
        clear();
        await describeSecurityFinding(
          weakened({ findingId: report.findings[0].id })
        );
      },
    ],
  ])('is said by %s', async (_command, command) => {
    inFolder(
      profile({ schedules: {}, policy: { crypto: { minRsaBits: 1024 } } })
    );
    await command();
    expect(
      count(
        stderr(),
        warning('profile acme.strict', 'crypto.minRsaBits', '1024')
      )
    ).toBe(1);
  });

  const weakened = (more = {}) => options({ profile: 'acme.strict', ...more });
});
