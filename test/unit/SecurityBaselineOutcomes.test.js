/**
 * What `frodo security` prints of a comparison with a baseline: the findings that are reopened with their new steps,
 * what is marked as changed or reduced, the records that are gone and what became of each, and what the commands print
 * once. The comparison is the library's own, over made-up journeys as the journeys source gives them: no tenant and no
 * recording.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';
import {
  acceptSecurityBaseline,
  createSecurityBaseline,
  describeSecurityFinding,
  diffSecurityBaseline,
  scanSecurity,
  updateSecurityBaseline,
} from '../../src/ops/SecurityOps.ts';

const RUNTIME_LIB = '5.0.0-72';

/** Every journey check: a record of one of them is judged gone only when all of them ran. */
const JOURNEY_CHECKS = frodo.security.checks
  .load({ versions: { lib: RUNTIME_LIB } })
  .checks.filter((check) => check.read === 'journeys')
  .map((check) => check.id);

/** A digest or a wire, as the journeys source writes them: 16 hex characters. */
const digest = (number) => number.toString(16).padStart(16, '0');

/** A journey as the journeys source gives it: by default one whose session nothing gates. */
const journey = (id, { wires, labels = {}, read, ...changes } = {}) => ({
  _id: id,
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
  path: ['Collect Username[ValidatedUsernameNode]outcome'],
  opaqueNodes: 0,
  ...(wires
    ? {
        wires: wires.map(digest),
        labels: Object.fromEntries(
          wires.map((wire) => [
            digest(wire),
            labels[wire] ?? `Step ${wire}[MessageNode]true`,
          ])
        ),
      }
    : {}),
  ...(read
    ? {
        read: Object.fromEntries(
          Object.entries(read).map(([key, value]) => [key, digest(value)])
        ),
      }
    : {}),
  ...changes,
});

const guest = journey('Guest', {
  wires: [1, 2],
  read: { 'journey:Guest': 100 },
});
const scripted = journey('Scripted', {
  wires: [11, 12],
  read: { 'journey:Scripted': 110, 'script:s1': 111 },
});
const narrowed = journey('Narrowed', {
  wires: [21, 22, 23],
  multipleWays: true,
  read: { 'journey:Narrowed': 120 },
});
const closed = journey('Closed', {
  wires: [31, 32],
  read: { 'journey:Closed': 130 },
});
const removed = journey('Removed', {
  wires: [41, 42],
  read: { 'journey:Removed': 140 },
});
const rewired = journey('Rewired', {
  wires: [51, 52],
  read: { 'journey:Rewired': 150 },
});

/** The realm when its findings are accepted. */
const BEFORE = [guest, scripted, narrowed, closed, removed, rewired];

/** The same realm later, with a journey for each change. */
const AFTER = [
  // a new way, and another way in
  journey('Guest', {
    wires: [1, 2, 3, 4],
    labels: {
      3: 'Choice[ChoiceCollectorNode]Guest access',
      4: '[entry]Collect Username[ValidatedUsernameNode]',
    },
    read: { 'journey:Guest': 101 },
  }),
  // the same ways, another script
  journey('Scripted', {
    wires: [11, 12],
    read: { 'journey:Scripted': 110, 'script:s1': 999 },
  }),
  // one way fewer, and nothing else that was read differs
  journey('Narrowed', {
    wires: [21, 22],
    read: { 'journey:Narrowed': 120 },
  }),
  // no finding any more although what was read is as it was: withdrawn
  journey('Closed', {
    wires: [31, 32],
    read: { 'journey:Closed': 130 },
    verdict: 'GATED',
  }),
  // `Removed` is not there any more: resolved
  // another check reports this one now
  journey('Rewired', {
    wires: [51, 52],
    read: { 'journey:Rewired': 151 },
    denyReachesSuccess: true,
  }),
];

let work;
let logSpy;
let errorSpy;
let previous;

const options = (records, changes = {}) => ({
  realm: 'alpha',
  versions: { lib: RUNTIME_LIB },
  baseline: join(work, 'baseline.json'),
  config: join(work, 'missing-config.json'),
  checks: JOURNEY_CHECKS,
  readSource: () => records,
  // the list of the journeys that `describe` searches: the ones that the source gives
  listers: { journeys: () => ({ ids: records.map((record) => record._id) }) },
  ...changes,
});

const printed = () => logSpy.mock.calls.map((call) => String(call[0]));
const lines = () => printed().flatMap((text) => text.split('\n'));
const stored = () =>
  JSON.parse(readFileSync(join(work, 'baseline.json'), 'utf8'));
const forget = () => {
  logSpy.mockClear();
  errorSpy.mockClear();
};

/** The id of the record, or of the finding, of a journey and a check. */
const idOf = (subject, check = 'journey.session-not-gated') =>
  Object.entries(stored().findings).find(
    ([, record]) => record.subject.id === subject && record.check === check
  )?.[0];

/** The line of the finding or record of this id, and the lines under it that are indented further. */
const blockOf = (id) => {
  const all = lines();
  const at = all.findIndex((line) => line.startsWith(`  ${id} `));
  if (at < 0) return [];
  let end = at + 1;
  while (end < all.length && all[end].startsWith('    ')) end++;
  return all.slice(at, end);
};

/** A baseline of the realm as it was, with every finding accepted. */
async function accepted(records = BEFORE) {
  await expect(createSecurityBaseline(options(records))).resolves.toBe(true);
  for (const id of Object.keys(stored().findings))
    await expect(
      acceptSecurityBaseline({
        ...options(records),
        findingId: id,
        reason: 'reviewed',
        owner: 'security-owner',
      })
    ).resolves.toBe(true);
  forget();
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'frodo-security-outcomes-'));
  previous = {
    directory: state.getDirectory(),
    version: state.getFrodoVersion(),
    host: state.getHost(),
    deployment: state.getDeploymentType(),
    realm: state.getRealm(),
  };
  state.setDirectory('');
  state.setConnectionProfilesPath(join(work, 'Connections.json'));
  state.setFrodoVersion('v5.0.0-72 [test-node]');
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  state.setHost('https://example.invalid/am');
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  state.setDirectory(previous.directory);
  state.setConnectionProfilesPath(undefined);
  state.setFrodoVersion(previous.version);
  state.setHost(previous.host);
  state.setDeploymentType(previous.deployment);
  state.setRealm(previous.realm);
  logSpy.mockRestore();
  errorSpy.mockRestore();
  rmSync(work, { recursive: true, force: true });
});

describe('a scan with a baseline', () => {
  test('counts what is new, reopened, resolved, withdrawn and superseded', async () => {
    await accepted();
    await scanSecurity(options(AFTER));
    expect(lines()).toContain(
      '  Outcome: 4 finding(s), 1 new, 1 reopened, 1 resolved, 1 withdrawn, 1 superseded'
    );
  });

  test('names withdrawn and superseded only when a record is one of them', async () => {
    await accepted();
    await scanSecurity(options(BEFORE));
    expect(lines()).toContain(
      '  Outcome: 6 finding(s), 0 new, 0 reopened, 0 resolved'
    );
    forget();
    await scanSecurity(
      options(BEFORE.map((record) => (record === closed ? AFTER[3] : record)))
    );
    expect(lines()).toContain(
      '  Outcome: 5 finding(s), 0 new, 0 reopened, 0 resolved, 1 withdrawn'
    );
  });

  test('names the new steps under a reopened finding, the way in as an arrow from the start', async () => {
    await accepted();
    await scanSecurity(options(AFTER));
    const [line, ...under] = blockOf(idOf('Guest'));
    expect(line).toContain('[CRITICAL/reopened]');
    expect(line).not.toContain('(');
    expect(under).toEqual([
      '    path: Collect Username',
      '    new step: Choice (Guest access)',
      '    new step: start -> Collect Username',
    ]);
  });

  test('marks an accepted finding whose script changed and one whose ways are fewer', async () => {
    await accepted();
    await scanSecurity(options(AFTER));
    expect(blockOf(idOf('Scripted'))[0]).toMatch(
      /\[CRITICAL\/acknowledged\] .* \(changed since you reviewed it\)$/
    );
    expect(blockOf(idOf('Narrowed'))[0]).toMatch(
      /\[CRITICAL\/acknowledged\] .* \(reduced\)$/
    );
    // neither has a new step or takes the place of anything
    for (const subject of ['Scripted', 'Narrowed'])
      expect(blockOf(idOf(subject)).slice(1)).toEqual([
        '    path: Collect Username',
      ]);
  });

  test('gives both marks to a finding that has both', async () => {
    await accepted();
    await scanSecurity(
      options([
        ...BEFORE.filter((record) => record !== narrowed),
        journey('Narrowed', {
          wires: [21],
          read: { 'journey:Narrowed': 121 },
        }),
      ])
    );
    expect(blockOf(idOf('Narrowed'))[0]).toMatch(
      / \(reduced, changed since you reviewed it\)$/
    );
  });

  test('says which record a finding of another check supersedes, and lists no record that is gone', async () => {
    await accepted();
    const old = idOf('Rewired');
    await scanSecurity(options(AFTER));
    const superseding = lines().findIndex(
      (line) => line === `    supersedes: ${old}`
    );
    expect(superseding).toBeGreaterThan(0);
    expect(lines().slice(0, superseding).join('\n')).toContain(
      '(journey.gate-outcome-reaches-success)'
    );
    expect(lines().join('\n')).not.toContain('Gone from the scan');
    expect(blockOf(idOf('Removed'))).toEqual([]);
  });

  test('says how to accept a reopened finding again, and only when one is reopened', async () => {
    await accepted();
    await scanSecurity(options(BEFORE));
    expect(lines().join('\n')).not.toContain('Accept a reopened finding');
    forget();
    await scanSecurity(options(AFTER));
    expect(
      lines().filter((line) => line.includes('Accept a reopened'))
    ).toEqual([
      '  Accept a reopened finding again: frodo security baseline update -b <file> <connection> /alpha, then frodo security baseline accept -i <finding-id> -b <file> --reason <text> --owner <who>',
    ]);
  });

  test('adds up what is withdrawn and superseded over the realms', async () => {
    await accepted();
    await scanSecurity(
      options(AFTER, {
        realm: undefined,
        readRealms: async () => [
          { name: 'alpha', parentPath: '/' },
          { name: 'bravo', parentPath: '/' },
        ],
      })
    );
    expect(printed().join('\n')).toContain(
      'findings: 8 (5 new, 1 reopened, 1 resolved, 1 withdrawn, 1 superseded)'
    );
  });

  test('has the same in --json, with the records that are gone', async () => {
    await accepted();
    const old = idOf('Rewired');
    await scanSecurity(options(AFTER, { json: true }));
    const report = JSON.parse(printed().join('\n'));
    const of = (subject) =>
      report.findings.find((finding) => finding.subject.id === subject);
    expect(of('Guest').newSteps).toEqual([
      'Choice[ChoiceCollectorNode]Guest access',
      '[entry]Collect Username[ValidatedUsernameNode]',
    ]);
    expect(of('Scripted').changed).toEqual(['script:s1']);
    expect(of('Narrowed').reduced).toBe(true);
    expect(of('Rewired').supersedes).toEqual([old]);
    expect(
      report.gone.map((record) => [record.subject.id, record.gone.outcome])
    ).toEqual(
      expect.arrayContaining([
        ['Closed', 'withdrawn'],
        ['Removed', 'resolved'],
        ['Rewired', 'superseded'],
      ])
    );
    expect(report.gone).toHaveLength(3);
    expect(report.summary.byStatus).toMatchObject({
      resolved: 1,
      withdrawn: 1,
      superseded: 1,
    });
    expect(report.multipleWays).toEqual([]);
  });
});

describe('a baseline from before ways were recorded', () => {
  /** The accepted baseline without the members that an earlier version did not write. */
  async function earlier() {
    await accepted();
    const baseline = stored();
    for (const record of Object.values(baseline.findings)) {
      delete record.ways;
      delete record.read;
    }
    writeFileSync(join(work, 'baseline.json'), JSON.stringify(baseline));
  }
  const sentence = (id) =>
    `  1 accepted journey finding has more than one way to Success; the acceptance in the baseline covers all of them as they are now: ${id}`;

  test('keeps its acceptance, and a scan names the accepted journeys that have more than one way', async () => {
    await earlier();
    await scanSecurity(options(BEFORE));
    expect(lines()).toContain(sentence(idOf('Narrowed')));
    expect(blockOf(idOf('Narrowed'))[0]).toContain('[CRITICAL/acknowledged]');
    expect(lines().join('\n')).not.toContain('new step');
  });

  test('update names them once, and the scan after it does not', async () => {
    await earlier();
    const id = idOf('Narrowed');
    await expect(updateSecurityBaseline(options(BEFORE))).resolves.toBe(true);
    expect(lines()).toContain(sentence(id));
    // nothing was reopened, so there is nothing to accept
    expect(lines().join('\n')).not.toContain('To accept one of these findings');
    forget();
    await scanSecurity(options(BEFORE));
    expect(lines().join('\n')).not.toContain('more than one way');
  });

  test('counts several in one sentence', async () => {
    const two = [
      ...BEFORE,
      journey('Second', { wires: [61, 62, 63], multipleWays: true }),
    ];
    await accepted(two);
    const baseline = stored();
    for (const record of Object.values(baseline.findings)) delete record.ways;
    writeFileSync(join(work, 'baseline.json'), JSON.stringify(baseline));
    await scanSecurity(options(two));
    expect(lines().join('\n')).toContain(
      '  2 accepted journey findings have more than one way to Success; the acceptance in the baseline covers all of them as they are now: '
    );
  });
});

describe('baseline diff', () => {
  test('lists the records that are gone, with what became of each and the check that reports it now', async () => {
    await accepted();
    const [gone, taken, lost] = [
      idOf('Closed'),
      idOf('Rewired'),
      idOf('Removed'),
    ];
    await diffSecurityBaseline(options(AFTER));
    const at = lines().indexOf('Gone from the scan — 3 records');
    expect(at).toBeGreaterThan(0);
    expect(
      lines()
        .slice(at + 1, at + 4)
        .sort()
    ).toEqual(
      [
        `  ${gone} [withdrawn] journey.session-not-gated journey/Closed`,
        `  ${taken} [superseded] journey.session-not-gated journey/Rewired, now reported by journey.gate-outcome-reaches-success`,
        `  ${lost} [resolved] journey.session-not-gated journey/Removed`,
      ].sort()
    );
  });

  test('lists one record in the singular, and no list when nothing is gone', async () => {
    await accepted();
    await diffSecurityBaseline(
      options(BEFORE.filter((record) => record !== removed))
    );
    expect(lines()).toContain('Gone from the scan — 1 record');
    forget();
    await diffSecurityBaseline(options(BEFORE));
    expect(lines().join('\n')).not.toContain('Gone from the scan');
  });

  test('writes the names that the tenant gave on one line', async () => {
    const forged = journey('Forged\n  SEC-JRN-DEADBEEF [resolved]', {
      wires: [71],
      read: { 'journey:Forged': 1 },
    });
    await accepted([forged]);
    await diffSecurityBaseline(options([]));
    expect(lines().filter((line) => line.startsWith('  SEC-JRN-DEAD'))).toEqual(
      []
    );
    expect(lines().join('\n')).toContain(
      'journey/Forged\\x0a SEC-JRN-DEADBEEF [resolved]'
    );
  });

  test('writes a key of the baseline file, which a person can edit, on one line', async () => {
    await accepted();
    const ids = [idOf('Removed'), idOf('Rewired')];
    const baseline = stored();
    // the key of a record that is gone and of one that another check takes the place of
    const edited = ids.map((id) => {
      const key = `${id}\x1b[31m\nSEC-JRN-DEADBEEF`;
      baseline.findings[key] = baseline.findings[id];
      delete baseline.findings[id];
      return `${id}\\x1b[31m\\x0aSEC-JRN-DEADBEEF`;
    });
    writeFileSync(join(work, 'baseline.json'), JSON.stringify(baseline));
    await diffSecurityBaseline(options(AFTER));
    const text = lines().join('\n');
    expect(text).not.toContain('\x1b');
    expect(lines().filter((line) => line.startsWith('SEC-JRN-DEAD'))).toEqual(
      []
    );
    expect(lines()).toContain(
      `  ${edited[0]} [resolved] journey.session-not-gated journey/Removed`
    );
    expect(lines()).toContain(`    supersedes: ${edited[1]}`);
  });

  test('has the records and the new steps in --json', async () => {
    await accepted();
    await diffSecurityBaseline(options(AFTER, { json: true }));
    const report = JSON.parse(printed().join('\n'));
    expect(report.gone).toHaveLength(3);
    expect(
      report.findings.find((finding) => finding.subject.id === 'Guest').newSteps
    ).toHaveLength(2);
  });
});

describe('baseline update', () => {
  const block = () => {
    const all = lines();
    const from = all.indexOf('Baseline update: /alpha');
    const to = all.findIndex((line) =>
      line.startsWith('Updated security baseline:')
    );
    return from < 0 ? [] : all.slice(from, to);
  };

  test('prints what it reopened and what supersedes a record, before it says that it wrote the file', async () => {
    await accepted();
    const [reopened, old] = [idOf('Guest'), idOf('Rewired')];
    await expect(updateSecurityBaseline(options(AFTER))).resolves.toBe(true);
    const text = block();
    expect(text[1]).toBe(
      '  Outcome: 4 finding(s), 1 new, 1 reopened, 1 resolved, 1 withdrawn, 1 superseded'
    );
    expect(blockOf(reopened)).toEqual([
      expect.stringContaining('[CRITICAL/reopened]'),
      '    new step: Choice (Guest access)',
      '    new step: start -> Collect Username',
    ]);
    expect(text).toContain(`    supersedes: ${old}`);
    // only what changed hands: an acknowledged finding is not listed again
    expect(text.join('\n')).not.toContain('acknowledged');
    expect(text.at(-1)).toBe(
      '  To accept one of these findings: frodo security baseline accept -i <finding-id> -b <file> --reason <text> --owner <who>'
    );
    // the baseline holds the new ways now, so the next scan has nothing new to say of it
    forget();
    await scanSecurity(options(AFTER));
    expect(blockOf(reopened)[0]).toContain('[CRITICAL/known]');
    expect(lines().join('\n')).not.toContain('new step');
  });

  test('--prune names one removed record in the singular', async () => {
    await accepted();
    await updateSecurityBaseline(
      options(
        BEFORE.filter((record) => record !== removed),
        { prune: true }
      )
    );
    expect(lines()).toContain('  Removed from the baseline: 1 record');
  });

  test('prints only the counts when records are gone and nothing is reopened', async () => {
    await accepted();
    await expect(
      updateSecurityBaseline(
        options(BEFORE.filter((record) => record !== removed))
      )
    ).resolves.toBe(true);
    expect(block()).toEqual([
      'Baseline update: /alpha',
      '  Outcome: 5 finding(s), 0 new, 0 reopened, 1 resolved',
    ]);
  });

  test('prints nothing of it when nothing is to be said', async () => {
    await accepted();
    await expect(updateSecurityBaseline(options(BEFORE))).resolves.toBe(true);
    expect(block()).toEqual([]);
  });

  test('--prune drops the resolved and the superseded records and keeps the withdrawn ones', async () => {
    await accepted();
    const [gone, taken, lost] = [
      idOf('Closed'),
      idOf('Rewired'),
      idOf('Removed'),
    ];
    await expect(
      updateSecurityBaseline(options(AFTER, { prune: true }))
    ).resolves.toBe(true);
    const at = lines().indexOf('  Removed from the baseline: 2 records');
    expect(at).toBeGreaterThan(0);
    expect(
      lines()
        .slice(at + 1, at + 3)
        .sort()
    ).toEqual(
      [
        `    ${taken} [superseded] journey.session-not-gated journey/Rewired, now reported by journey.gate-outcome-reaches-success`,
        `    ${lost} [resolved] journey.session-not-gated journey/Removed`,
      ].sort()
    );
    expect(lines().join('\n')).not.toContain(`${gone} [withdrawn]`);
    expect(Object.keys(stored().findings)).toContain(gone);
    expect(Object.keys(stored().findings)).not.toContain(taken);
    expect(Object.keys(stored().findings)).not.toContain(lost);
  });
});

describe('describe', () => {
  /** The rows of the section that says what the comparison found, or none when there is no such section. */
  const baselineRows = async (subject) => {
    const id = idOf(subject);
    forget();
    await expect(
      describeSecurityFinding({ ...options(AFTER), findingId: id })
    ).resolves.toBe(true);
    const all = lines();
    const at = all.indexOf('Baseline');
    if (at < 0) return [];
    return all
      .slice(at + 1, all.indexOf('', at))
      .map((line) => line.split('│').map((part) => part.trim()));
  };

  test('shows the status and every new step of a reopened finding', async () => {
    await accepted();
    await expect(baselineRows('Guest')).resolves.toEqual([
      ['Status', 'reopened'],
      ['New steps', 'Choice (Guest access)'],
      ['', 'start -> Collect Username'],
    ]);
  });

  test('shows what changed since the finding was accepted', async () => {
    await accepted();
    await expect(baselineRows('Scripted')).resolves.toEqual([
      ['Status', 'acknowledged, changed since you reviewed it'],
      ['Changed', 'script:s1'],
    ]);
  });

  test('shows that ways are gone, also when nothing else is to be said', async () => {
    await accepted();
    await expect(baselineRows('Narrowed')).resolves.toEqual([
      ['Status', 'acknowledged, reduced'],
    ]);
  });

  // a baseline may write a realm in more than one way, and a comparison reads each as the same realm
  test.each(['/alpha', 'alpha', '/alpha/'])(
    'shows which record a finding supersedes, the record writing its realm as %s',
    async (realm) => {
      await accepted();
      const old = idOf('Rewired');
      await expect(updateSecurityBaseline(options(BEFORE))).resolves.toBe(true);
      const baseline = stored();
      baseline.findings[old].realm = realm;
      writeFileSync(join(work, 'baseline.json'), JSON.stringify(baseline));
      forget();
      await scanSecurity(options(AFTER, { json: true }));
      const id = JSON.parse(printed().join('\n')).findings.find(
        (finding) => finding.subject.id === 'Rewired'
      ).id;
      forget();
      await describeSecurityFinding({ ...options(AFTER), findingId: id });
      const at = lines().indexOf('Baseline');
      expect(
        lines()
          .slice(at + 1, at + 3)
          .join('\n')
      ).toContain(old);
      expect(lines()[at + 2]).toMatch(/^\s*Supersedes\s*│/);
    }
  );

  test('has no such section for a finding about which the comparison says no more than its status', async () => {
    await accepted();
    await expect(
      describeSecurityFinding({
        ...options(BEFORE),
        findingId: idOf('Guest'),
      })
    ).resolves.toBe(true);
    expect(lines()).not.toContain('Baseline');
    forget();
    await describeSecurityFinding({
      ...options(BEFORE, { baseline: join(work, 'none.json') }),
      findingId: idOf('Guest'),
    });
    expect(lines()).not.toContain('Baseline');
  });

  test('has the new steps in --json', async () => {
    await accepted();
    const id = idOf('Guest');
    await describeSecurityFinding({
      ...options(AFTER, { json: true }),
      findingId: id,
    });
    expect(JSON.parse(printed().join('\n')).newSteps).toHaveLength(2);
  });
});

describe('a new step', () => {
  /** The `new step:` lines of a journey whose ways gained the wires with these labels. */
  const stepsOf = async (labels) => {
    await accepted([guest]);
    const wires = [1, 2, ...Object.keys(labels).map(Number)];
    await scanSecurity(
      options([
        journey('Guest', {
          wires,
          labels,
          read: { 'journey:Guest': 100 },
        }),
      ])
    );
    return lines()
      .filter((line) => line.startsWith('    new step: '))
      .map((line) => line.slice('    new step: '.length))
      .sort();
  };

  test.each([
    [
      'an inner journey before its step',
      'identify: Choice[ChoiceCollectorNode]Guest',
      'identify: Choice (Guest)',
    ],
    [
      'an inner journey before the start of its way in',
      'identify: [entry]Who[UsernameCollectorNode]',
      'identify: start -> Who',
    ],
    [
      'a node whose own name holds the mark of the way in',
      'My [entry] page[MessageNode]true',
      'My [entry] page (true)',
    ],
    [
      'the node type when the first node has no name',
      '[entry][UsernameCollectorNode]',
      'start -> UsernameCollectorNode',
    ],
    ['the only outcome of a node left out', 'One[PageNode]outcome', 'One'],
    [
      'line breaks and control characters written out',
      'a\nb\x1b[2K[MessageNode]true',
      'a\\x0ab\\x1b[2K (true)',
    ],
    [
      'the whole of a long name of an inner journey and its node',
      `${'i'.repeat(40)}: ${'n'.repeat(40)}[MessageNode]false`,
      `${'i'.repeat(40)}: ${'n'.repeat(40)} (false)`,
    ],
  ])('is written with %s', async (_, label, shown) => {
    await expect(stepsOf({ 9: label })).resolves.toEqual([shown]);
  });
});
