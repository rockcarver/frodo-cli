import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';
import { SecurityJournalFile } from '../../src/ops/SecurityJournalFile.ts';
import {
  mitigateSecurityFindings,
  NEVER_WRITTEN_REASONS,
} from '../../src/ops/SecurityMitigateOps.ts';

/**
 * What of `security mitigate` a fake tenant cannot show: what the library says of the checks it writes (the command
 * line names in its help what it can change, and leaves out of `--all` what the library names as never written),
 * the journal file of a run, and a change on a deployment that does not say whether it accepts one, which no write of
 * the library reaches today. The last uses the library for everything but the calls that would read a tenant.
 */
const COOKIE_CHECK = 'authn.tree-cookie-not-httponly';
/** The checks of a journey whose level 1 (inner tree only) and hard stop (disable) the library writes. */
const JOURNEY_CHECKS = [
  'journey.session-not-gated',
  'journey.gate-outcome-reaches-success',
  'journey.session-not-gated-no-subject',
];
/** The other checks whose change the library writes. */
const SETTINGS_CHECKS = [
  'authn.lockout-disabled',
  'oauth2.pkce-not-enforced',
  'oauth2.access-token-signing-quantum-vulnerable',
];
const ENVIRONMENT = { host: 'https://openam-matrix.example.com/am' };

let work;
let previous;
let logSpy;
let errorSpy;
const spies = [];

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'frodo-mitigate-unit-'));
  previous = {
    host: state.getHost(),
    deployment: state.getDeploymentType(),
    profiles: state.getConnectionProfilesPath(),
  };
  state.setConnectionProfilesPath(join(work, 'Connections.json'));
  state.setHost(ENVIRONMENT.host);
  state.setDeploymentType('cloud');
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  logSpy.mockRestore();
  errorSpy.mockRestore();
  state.setHost(previous.host);
  state.setDeploymentType(previous.deployment);
  state.setConnectionProfilesPath(previous.profiles);
  rmSync(work, { recursive: true, force: true });
});

const printed = () =>
  [...logSpy.mock.calls, ...errorSpy.mock.calls]
    .map((call) => call.join(' '))
    .join('\n');

/** What `apply` answers for one check before it makes any request: no approval, so that nothing can be written. */
async function reasonFor(check, layers, level) {
  const [result] = await frodo.security.mitigate.apply(
    [{ id: 'SEC-PROBE-00000000', check, realm: 'alpha', fingerprint: '' }],
    {
      approvals: [],
      layers,
      level,
      saveJournal: () => {
        throw new Error('never');
      },
    }
  );
  return result.reason;
}

describe('what the library writes, which the help of security mitigate says', () => {
  const scripted = () =>
    frodo.security.checks
      .load()
      .checks.filter((check) =>
        check.mitigation.some((mitigation) => mitigation.script?.length)
      )
      .map((check) => check.id);

  test('on a Cloud tenant the cookie flag, lockout, PKCE, the token signing and the three journey checks are written; every other one is refused as not on the list', async () => {
    const ids = scripted();
    const written = [COOKIE_CHECK, ...SETTINGS_CHECKS, ...JOURNEY_CHECKS];
    expect(ids).toEqual(expect.arrayContaining(written));
    expect(ids.length).toBeGreaterThan(5);
    for (const id of ids) {
      const reason = await reasonFor(id);
      // a change that the library adds makes this fail: the help of security mitigate names what it can change
      expect([id, reason]).toEqual([
        id,
        written.includes(id)
          ? 'The finding has no approval'
          : NEVER_WRITTEN_REASONS[0],
      ]);
    }
  });

  test('the hard stop of a journey check is written too, and its level 2 is not', async () => {
    for (const id of JOURNEY_CHECKS) {
      await expect(reasonFor(id, undefined, 'hard-stop')).resolves.toBe(
        'The finding has no approval'
      );
      await expect(reasonFor(id, undefined, 2)).resolves.toBe(
        NEVER_WRITTEN_REASONS[3]
      );
    }
  });

  test('no check is written on a ForgeOps or Classic deployment', async () => {
    for (const deployment of ['forgeops', 'classic']) {
      state.setDeploymentType(deployment);
      for (const check of [COOKIE_CHECK, ...JOURNEY_CHECKS]) {
        await expect(reasonFor(check)).resolves.toBe(NEVER_WRITTEN_REASONS[2]);
      }
    }
  });

  test('a check of a customer layer is never written', async () => {
    const layer = {
      schema: 1,
      catalogue: 'matrix',
      namespace: 'matrix',
      checks: [
        {
          id: 'matrix.lockout',
          family: 'XAT',
          title: 'Lockout check of a layer',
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
              reversible: true,
              manual: { console: 'Realm > Authentication > Settings' },
            },
          ],
        },
      ],
    };
    await expect(reasonFor('matrix.lockout', [layer])).resolves.toBe(
      NEVER_WRITTEN_REASONS[1]
    );
  });
});

describe('the journal file', () => {
  const environment = { ...ENVIRONMENT, deployment: 'cloud' };
  const empty = { schema: 1, entries: [] };

  test('a file that is not there is an empty journal, and nothing is written by opening it', async () => {
    const file = join(work, 'matrix.journal.json');
    const journal = await SecurityJournalFile.open(file, environment);
    expect(journal.journal).toEqual(empty);
    expect(journal.existed).toBe(false);
    expect(() => readFileSync(file)).toThrow();
  });

  test('a save writes the journal with its host and deployment type, without the user information of the host', async () => {
    const file = join(work, 'deep', 'matrix.journal.json');
    const journal = await SecurityJournalFile.open(file, {
      host: 'https://someone:secret@openam-matrix.example.com/am',
      deployment: 'cloud',
    });
    await journal.save(empty);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      schema: 1,
      host: ENVIRONMENT.host,
      deployment: 'cloud',
      journal: empty,
    });
    expect(readFileSync(file, 'utf8')).not.toContain('secret');
    // the next save replaces what this one wrote
    await journal.save(empty);
    expect(journal.saveFailed).toBe(false);
  });

  test('a file that changed since it was read is not written over, whether it was there or not', async () => {
    const file = join(work, 'matrix.journal.json');
    const fresh = await SecurityJournalFile.open(file, environment);
    writeFileSync(file, 'written by another run');
    await expect(fresh.save(empty)).rejects.toThrow(
      'changed since it was read'
    );
    expect(fresh.saveFailed).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe('written by another run');

    rmSync(file);
    const first = await SecurityJournalFile.open(file, environment);
    await first.save(empty);
    const second = await SecurityJournalFile.open(file, environment);
    await first.save(empty);
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n`);
    await expect(second.save(empty)).rejects.toThrow(
      'changed since it was read'
    );
  });

  (process.platform === 'win32' ? test.skip : test)(
    'a link that leads nowhere or round in a loop is no empty journal: it is refused and left as it is',
    async () => {
      for (const [name, target, words] of [
        ['nowhere.journal.json', 'not-there', 'leads nowhere'],
        ['loop.journal.json', 'loop.journal.json', 'leads round in a loop'],
      ]) {
        const file = join(work, name);
        symlinkSync(target, file);
        await expect(
          SecurityJournalFile.open(file, environment)
        ).rejects.toThrow(words);
        expect(readlinkSync(file)).toBe(target);
      }
    }
  );

  test('a file that cannot be written rejects the save, which is why the library makes no write', async () => {
    mkdirSync(join(work, 'folder.json'));
    writeFileSync(join(work, 'a-file'), '');
    const journal = await SecurityJournalFile.open(
      join(work, 'a-file', 'matrix.journal.json'),
      environment
    ).catch((error) => error);
    if (journal instanceof SecurityJournalFile) {
      await expect(journal.save(empty)).rejects.toBeDefined();
      expect(journal.saveFailed).toBe(true);
    } else expect(journal.message).toContain('journal.json');
  });
});

describe('a change on a deployment that does not say whether it accepts one', () => {
  const SENTENCE =
    'This deployment does not report whether it accepts direct changes. The change can be lost if its configuration is deployed again from another source.';
  const finding = (n) => ({
    id: `SEC-ATH-0000000${n}`,
    check: COOKIE_CHECK,
    realm: '/alpha',
    title: `Finding ${n}`,
    risk: 'medium',
    subject: { type: 'authn-settings', id: '/alpha' },
    fingerprint: `fingerprint-${n}`,
    mitigation: [],
  });
  const report = {
    level: 1,
    strategy: 'assisted',
    summary: 'Turn the flag on.',
    params: {},
    steps: [],
    reversible: true,
    preconditions: [{ kind: 'confirm', message: SENTENCE }],
  };
  let applied;

  beforeEach(() => {
    applied = [];
    state.setDeploymentType('forgeops');
    const spy = (object, name, implementation) =>
      spies.push(jest.spyOn(object, name).mockImplementation(implementation));
    spy(frodo.security, 'find', async (id) => ({
      findings: [finding(Number(id.at(-1)))],
      coverage: { complete: true, sourcesUnreadable: [] },
      located: {},
    }));
    spy(frodo.security, 'describe', (value) => value);
    spy(frodo.security.mitigate, 'plan', async ([one]) => [
      {
        findingId: one.id,
        status: 'ready',
        writes: [],
        writesDigest: `digest-${one.id}`,
        level: 1,
        report,
      },
    ]);
    spy(frodo.security.mitigate, 'apply', async (findings, options) => {
      if (!findings.length) return [];
      try {
        await options.saveJournal({ schema: 1, entries: [] });
      } catch {
        return findings.map((one) => ({
          findingId: one.id,
          status: 'refused',
          reason: 'The journal could not be saved, so nothing was written',
        }));
      }
      applied.push(...options.approvals);
      return findings.map((one) => ({ findingId: one.id, status: 'applied' }));
    });
  });

  const run = (extra) =>
    mitigateSecurityFindings({
      findingIds: ['SEC-ATH-00000001', 'SEC-ATH-00000002'],
      level: 1,
      realm: '/alpha',
      file: join(work, 'matrix.journal.json'),
      baseline: join(work, 'none.baseline.json'),
      customLayerWarning: false,
      ...extra,
    });

  test('the sentence of the library is shown before each question, one question for each approval, and only the approved one is applied with its digest', async () => {
    const asked = [];
    const confirm = jest.fn(async ({ what }) => {
      asked.push({ what, seen: printed().split(SENTENCE).length - 1 });
      return what.includes('00000002');
    });
    await expect(run({ confirm })).resolves.toBe(false);
    expect(asked.map(({ seen }) => seen)).toEqual([1, 2]);
    expect(asked[0].what).toContain('SEC-ATH-00000001');
    expect(asked[0].what).toContain('(realm /alpha)');
    expect(applied).toEqual([
      {
        findingId: 'SEC-ATH-00000002',
        writesDigest: 'digest-SEC-ATH-00000002',
      },
    ]);
  });

  test('-y asks nothing and applies both, each with its own approval', async () => {
    const confirm = jest.fn();
    await expect(run({ confirm, yes: true })).resolves.toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(applied.map(({ findingId }) => findingId)).toEqual([
      'SEC-ATH-00000001',
      'SEC-ATH-00000002',
    ]);
  });

  test('a journal that cannot be saved after a write fails the run, also when failures are allowed', async () => {
    const file = join(work, 'matrix.journal.json');
    frodo.security.mitigate.apply.mockImplementation(
      async (findings, options) => {
        if (!findings.length) return [];
        try {
          await options.saveJournal({ schema: 1, entries: [] });
        } catch {
          return findings.map((one) => ({
            findingId: one.id,
            status: 'refused',
          }));
        }
        // the file changes between the save before the write and the save after it
        writeFileSync(file, 'written by another run');
        await expect(
          options.saveJournal({ schema: 1, entries: [] })
        ).rejects.toThrow('changed since it was read');
        return findings.map((one) => ({
          findingId: one.id,
          status: 'applied',
        }));
      }
    );
    await expect(
      run({ confirm: jest.fn(), yes: true, allowFailures: true })
    ).resolves.toBe(false);
    expect(printed()).toContain('could not be saved');
    expect(readFileSync(file, 'utf8')).toBe('written by another run');
  });

  test('after a journal that could not be saved, the next realm is not written', async () => {
    const file = join(work, 'matrix.journal.json');
    frodo.security.find.mockImplementation(async (id) => {
      const found = finding(Number(id.at(-1)));
      return {
        findings: [{ ...found, realm: id.endsWith('1') ? '/alpha' : '/bravo' }],
        coverage: { complete: true, sourcesUnreadable: [] },
        located: {},
      };
    });
    const written = [];
    // a rehearsal ends at the first save, which its hook refuses; a write saves once before and once after
    frodo.security.mitigate.apply.mockImplementation(
      async (findings, options) => {
        if (!findings.length) return [];
        try {
          await options.saveJournal({ schema: 1, entries: [] });
        } catch {
          return findings.map((one) => ({
            findingId: one.id,
            status: 'refused',
          }));
        }
        written.push(options.realm);
        writeFileSync(file, 'written by another run');
        await expect(
          options.saveJournal({ schema: 1, entries: [] })
        ).rejects.toThrow();
        return findings.map((one) => ({
          findingId: one.id,
          status: 'applied',
        }));
      }
    );
    await expect(run({ confirm: jest.fn(), yes: true })).resolves.toBe(false);
    expect(written).toEqual(['/alpha']);
    expect(printed()).toContain('not tried');
  });

  test('a dry run asks nothing and applies nothing', async () => {
    const confirm = jest.fn();
    await expect(run({ confirm, dryRun: true })).resolves.toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(applied).toEqual([]);
    expect(() => readFileSync(join(work, 'matrix.journal.json'))).toThrow();
  });
});

/**
 * Choosing a level of a finding that has more than one: the installed library (5.0.0) forces level 2 of every real
 * journey check to `manual`, so no PTY run against a real finding can show a non-manual alternate level reaching
 * `apply` (5.0.1+ is needed for that). A finding with two mocked, non-manual levels is the only way to exercise it.
 */
describe('choosing a level of a finding that has more than one', () => {
  const MULTI_CHECK = 'authn.lockout-disabled';
  const multiLevelFinding = (overrides = {}) => ({
    id: 'SEC-ATH-00000009',
    check: MULTI_CHECK,
    realm: '/alpha',
    title: 'Finding with levels',
    risk: 'medium',
    subject: { type: 'authn-settings', id: '/alpha' },
    fingerprint: 'fingerprint-9',
    mitigation: [
      {
        level: 1,
        strategy: 'assisted',
        summary: 'Level one change.',
        steps: [],
      },
      {
        level: 2,
        strategy: 'assisted',
        summary: 'Level two change.',
        steps: [],
      },
    ],
    ...overrides,
  });
  const spy = (object, name, implementation) =>
    spies.push(jest.spyOn(object, name).mockImplementation(implementation));

  const mockFind = (made) =>
    spy(frodo.security, 'find', async () => ({
      findings: [made],
      coverage: { complete: true, sourcesUnreadable: [] },
      located: {},
    }));

  const mockPlan = () =>
    spy(frodo.security.mitigate, 'plan', async ([one], options) => [
      {
        findingId: one.id,
        status: 'ready',
        writes: [],
        writesDigest: `digest-${one.id}`,
        level: options.level,
        report: {
          level: options.level,
          strategy: 'assisted',
          summary: 'Change it.',
          steps: [],
        },
      },
    ]);

  const mockPlanMustNotBeCalled = () =>
    spy(frodo.security.mitigate, 'plan', async () => {
      throw new Error('plan must not be called when no level is taken');
    });

  const run = (extra) =>
    mitigateSecurityFindings({
      findingIds: ['SEC-ATH-00000009'],
      realm: '/alpha',
      file: join(work, 'matrix.journal.json'),
      baseline: join(work, 'none.baseline.json'),
      customLayerWarning: false,
      ...extra,
    });

  test('the level that was picked is passed to apply, not the default level', async () => {
    mockFind(multiLevelFinding());
    mockPlan();
    const appliedLevels = [];
    spy(frodo.security.mitigate, 'apply', async (findings, options) => {
      if (!findings.length) return [];
      try {
        await options.saveJournal({ schema: 1, entries: [] });
      } catch {
        return findings.map((one) => ({
          findingId: one.id,
          status: 'refused',
        }));
      }
      // only the real write reaches this point: the rehearsal call's `saveJournal` always throws, above
      appliedLevels.push(options.level);
      return findings.map((one) => ({ findingId: one.id, status: 'applied' }));
    });
    const pickLevel = jest.fn().mockResolvedValue(2);
    const confirm = jest.fn().mockResolvedValue(true);
    await expect(run({ interactive: true, pickLevel, confirm })).resolves.toBe(
      true
    );
    expect(pickLevel).toHaveBeenCalled();
    expect(appliedLevels).toEqual([2]);
  });

  // `SecurityJournalFile.open` always calls `apply([], ...)` once, to let the library check the journal itself before
  // anything else: that call, and only that one, is expected even when nothing of the finding is ever applied.
  const wroteAFinding = (applySpy) =>
    applySpy.mock.calls.some(([findings]) => findings.length > 0);

  test('-y on a terminal refuses a finding with several levels: nobody is asked, and nothing is applied', async () => {
    mockFind(multiLevelFinding());
    mockPlanMustNotBeCalled();
    const applySpy = jest.fn().mockResolvedValue([]);
    spy(frodo.security.mitigate, 'apply', applySpy);
    const pickLevel = jest.fn();
    await expect(
      run({ interactive: true, yes: true, pickLevel, confirm: jest.fn() })
    ).resolves.toBe(false);
    expect(pickLevel).not.toHaveBeenCalled();
    expect(wroteAFinding(applySpy)).toBe(false);
    expect(printed()).toContain('give --level');
  });

  test('-y on a terminal never takes a lone hard stop', async () => {
    mockFind(
      multiLevelFinding({
        mitigation: [
          {
            level: 1,
            hardStop: true,
            strategy: 'assisted',
            summary: 'Disable it.',
            steps: [],
          },
        ],
      })
    );
    mockPlanMustNotBeCalled();
    const applySpy = jest.fn().mockResolvedValue([]);
    spy(frodo.security.mitigate, 'apply', applySpy);
    const pickLevel = jest.fn();
    await expect(
      run({ interactive: true, yes: true, pickLevel, confirm: jest.fn() })
    ).resolves.toBe(false);
    expect(pickLevel).not.toHaveBeenCalled();
    expect(wroteAFinding(applySpy)).toBe(false);
    expect(printed()).toContain('hard-stop');
  });
});
