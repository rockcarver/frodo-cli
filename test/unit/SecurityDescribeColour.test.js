import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

/**
 * The colours of `frodo security describe` with colour on, as a user has it. The theme reads the colour support of
 * the terminal once, when it is loaded, and the other tests run with NO_COLOR, so this file turns colour on first and
 * loads the code afterwards. What it proves: the word of the risk is painted as `scan` paints it and the note about a
 * custom layer is not; the layout paints the labels, the bar and the heading; and nothing a tenant says reaches the
 * terminal as a colour or a control, with colour on as with colour off.
 */

const ESC = '\u001b';
const SGR = /\u001b\[[0-9;]*m/g;
const strip = (text) => text.replace(SGR, '');
const codes = '(?:\\u001b\\[[0-9;]+m)+';
/** The text of a line between the colour codes that the theme put at both ends. */
const inner = (line) =>
  line
    .replace(new RegExp(`^${codes}`), '')
    .replace(new RegExp(`${codes}$`), '');

let frodo;
let state;
let describeSecurityFinding;
let describeSecurityCheck;
let scanSecurity;
let c;
let work;
let logSpy;
let errorSpy;
let findSpy;
let saved;

beforeAll(async () => {
  saved = {
    NO_COLOR: process.env.NO_COLOR,
    FORCE_COLOR: process.env.FORCE_COLOR,
  };
  delete process.env.NO_COLOR;
  process.env.FORCE_COLOR = '1';
  ({ frodo, state } = await import('@rockcarver/frodo-lib'));
  ({ describeSecurityFinding, describeSecurityCheck, scanSecurity } =
    await import('../../src/ops/SecurityOps.ts'));
  ({ default: c } = await import('../../src/utils/terminal/ColorTheme.ts'));
});

afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'frodo-security-colour-'));
  state.setDirectory('');
  state.setConnectionProfilesPath(join(work, 'Connections.json'));
  state.setDeploymentType('cloud');
  state.setRealm('alpha');
  state.setHost('https://example.invalid/am');
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  findSpy?.mockRestore();
  findSpy = undefined;
  logSpy.mockRestore();
  errorSpy.mockRestore();
  state.setConnectionProfilesPath(undefined);
  rmSync(work, { recursive: true, force: true });
});

const options = () => ({
  realm: 'alpha',
  versions: { lib: '5.0.0-98' },
  baseline: join(work, 'baseline.json'),
  config: join(work, 'missing-config.json'),
  checks: ['authn.lockout-disabled'],
  readSource: () => ({
    accountlockout: { loginFailureLockoutMode: false },
  }),
});

const stdout = () => logSpy.mock.calls.map((call) => call[0]).join('\n');
const stderr = () => errorSpy.mock.calls.map((call) => call[0]).join('\n');

/** Finds the id of the one finding, then describes it as a library would report it after `change`. */
const describeChanged = async (change) => {
  findSpy?.mockRestore();
  findSpy = undefined;
  logSpy.mockClear();
  errorSpy.mockClear();
  const realFind = frodo.security.find;
  await scanSecurity({ ...options(), json: true });
  const id = JSON.parse(stdout()).findings[0].id;
  findSpy = jest
    .spyOn(frodo.security, 'find')
    .mockImplementation(async (asked, findOptions) => {
      const real = await realFind(asked, findOptions);
      return {
        ...real,
        findings: real.findings.map((finding) => ({
          ...finding,
          ...change(finding),
        })),
      };
    });
  logSpy.mockClear();
  errorSpy.mockClear();
  await expect(
    describeSecurityFinding({ ...options(), findingId: id })
  ).resolves.toBe(true);
};

const rowLine = (label) =>
  stdout()
    .split('\n')
    .find((line) => strip(line).startsWith(label));

/** Runs `run` as if stdout were a terminal of that width. */
const asTerminal = async (columns, run) => {
  const saved = {
    isTTY: Object.getOwnPropertyDescriptor(process.stdout, 'isTTY'),
    columns: Object.getOwnPropertyDescriptor(process.stdout, 'columns'),
  };
  process.stdout.isTTY = true;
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

describe('with colour on', () => {
  test('the word of the risk is painted as scan paints it, and the note about a custom layer is not', async () => {
    await describeChanged(() => ({}));
    const plain = rowLine('Risk');
    expect(plain).toMatch(new RegExp(`${codes}HIGH${codes}$`));
    expect(strip(plain).replace(/\s+/g, ' ')).toBe('Risk │HIGH');

    await describeChanged(() => ({
      risk: 'low',
      riskOverriddenBy: 'acme-policy',
    }));
    const overridden = rowLine('Risk');
    expect(overridden).toMatch(
      new RegExp(
        `${codes}LOW${codes} \\(risk set by custom layer acme-policy\\)$`
      )
    );
  });

  test('only the row of the risk is painted: another row that starts with the same word is text', async () => {
    await describeChanged(() => ({ evidence: { note: 'HIGH water mark' } }));
    const line = rowLine('note');
    const afterBar = line.slice(line.indexOf('│') + 1);
    expect(afterBar.replace(new RegExp(`^${codes}`), '')).toBe(
      'HIGH water mark'
    );
  });

  test('a note about a custom layer that wraps stays plain on every line, and the risk word is painted once', async () => {
    const layer = 'acme-policy-layer-with-a-rather-long-name-that-has-to-wrap';
    await asTerminal(40, () =>
      describeChanged(() => ({ riskOverriddenBy: layer }))
    );
    const lines = stdout().split('\n');
    const first = lines.findIndex((line) => strip(line).startsWith('Risk'));
    const row = [lines[first]];
    for (let i = first + 1; strip(lines[i]).startsWith(' '); i += 1)
      row.push(lines[i]);
    expect(row.length).toBeGreaterThan(1);
    const value = (line) => strip(line).slice(strip(line).indexOf('│') + 1);
    // nothing of the text is lost or cut by the colour
    expect(row.map(value).join(' ')).toBe(
      `HIGH (risk set by custom layer ${layer})`
    );
    expect(row[0]).toMatch(new RegExp(`${codes}HIGH${codes} \\(risk`));
    // the lines after the first end in the text itself, not in a colour code
    for (const line of row.slice(1))
      expect(line.endsWith(value(line))).toBe(true);
  });

  test('the keys of the list form of the evidence have the colour of a label, and their values are plain', async () => {
    const key = 'a.key.that.is.longer.than.sixteen';
    await describeChanged(() => ({
      evidence: { [key]: 'value one', other: ['x', 'y'] },
    }));
    const lines = stdout().split('\n');
    const at = lines.findIndex((line) => strip(line) === 'Evidence');
    expect(at).toBeGreaterThan(0);
    expect(lines.slice(at + 1, at + 6)).toEqual([
      `  ${c.heading(key)}`,
      '    value one',
      `  ${c.heading('other')}`,
      '    x',
      '    y',
    ]);
    // the colour is the one that the layout gives the label of a row
    expect(lines[at + 1]).toMatch(new RegExp(`^  ${codes}${key}${codes}$`));
  });

  test('a document without a hook for the values has them plain, with colour on', async () => {
    const { renderDocument } =
      await import('../../src/utils/terminal/PropertyLayout.ts');
    const text = renderDocument([
      {
        block: [
          ['a', 'x'],
          ['bb', 'y'],
        ],
      },
    ]);
    const lines = text.split('\n');
    expect(lines).toHaveLength(2);
    expect(text).toMatch(new RegExp(codes));
    expect(lines[0].endsWith('x')).toBe(true);
    expect(lines[1].endsWith('y')).toBe(true);
  });

  test('the layout paints the labels, the bar and the heading, and the text of the document is the same without the colours', async () => {
    await describeChanged(() => ({}));
    const out = stdout();
    expect(out).toMatch(new RegExp(`${codes}Check${codes}`));
    expect(out).toMatch(new RegExp(`${codes}Evidence${codes}`));
    const lines = strip(out).split('\n');
    expect(lines[0]).toMatch(/^SEC-ATH-[0-9A-F]{8}: /);
    expect(lines[1]).toBe('');
    expect(lines.slice(2, 8).map((line) => line.replace(/\s+/g, ' '))).toEqual([
      'Check │authn.lockout-disabled',
      'Family │Authentication (ATH)',
      'Risk │HIGH',
      'Mitigation │assisted',
      'Definition │Bundled with Frodo',
      'Subject │authn-settings/alpha',
    ]);
  });

  test.each([
    ['critical', 'error'],
    ['high', 'error'],
    ['medium', 'warning'],
    ['low', 'muted'],
    ['info', 'muted'],
  ])(
    'the word of a %s risk is painted with the colour of the theme for it, as scan paints it (%s)',
    async (risk, colour) => {
      await describeChanged(() => ({ risk }));
      expect(rowLine('Risk').endsWith(c[colour](risk.toUpperCase()))).toBe(
        true
      );
    }
  );

  test('only the first line of the Risk row is painted: a wrapped note whose line starts as the risk does is plain', async () => {
    // the name of the layer wraps so that a line of the note starts with `HIGH (`, as the word of the risk does
    const layer = `${'x'.repeat(33)} HIGH (second)`;
    await asTerminal(80, () =>
      describeChanged(() => ({ riskOverriddenBy: layer }))
    );
    const lines = stdout().split('\n');
    const first = lines.findIndex((line) => strip(line).startsWith('Risk'));
    const row = [lines[first]];
    for (let i = first + 1; strip(lines[i]).startsWith(' '); i += 1)
      row.push(lines[i]);
    expect(row.map((line) => strip(line).split('│')[1])).toEqual([
      `HIGH (risk set by custom layer ${'x'.repeat(33)}`,
      'HIGH (second))',
    ]);
    // the word of the first line is painted, the word of the second is not
    expect(row[0]).toContain(`${c.error('HIGH')} (risk set by custom layer`);
    expect(row[1]).not.toContain(c.error('HIGH'));
    expect(row.join('\n').split(c.error('HIGH')).length - 1).toBe(1);
  });

  test('the URL of a guide is painted as scan paints it, its title and the rest of the document are not', async () => {
    const url = 'https://docs.example.invalid/lockout';
    await describeChanged(() => ({
      evidence: { link: url },
      documentation: [
        { reference: 'acme:one', title: 'Lockout in the realm', url },
        { reference: 'acme:two', title: 'No link' },
        { reference: 'acme:three', title: `${url} and more words` },
      ],
    }));
    const out = stdout();
    // the guide: the URL in the colour of a command, on the line below its title, and nothing else
    expect(out).toContain(`\n  Lockout in the realm\n    ${c.command(url)}\n`);
    expect(out).toContain(
      '\n  No link\n    No URL is registered for this reference.'
    );
    // a title that starts with a URL and goes on is text, not a URL
    expect(out).toContain(`\n  ${url} and more words\n`);
    expect(out.split(c.command(url)).length - 1).toBe(1);
    // the same text in a row of the evidence is a value: not painted
    expect(strip(rowLine('link'))).toMatch(
      /│https:\/\/docs\.example\.invalid\/lockout$/
    );
    expect(rowLine('link').endsWith(`│${url}`.slice(1))).toBe(true);
  });

  test('the URL that is the value of a long evidence key is a value too: not painted', async () => {
    const url = 'https://docs.example.invalid/lockout';
    await describeChanged(() => ({
      evidence: { 'a key that is far too long to be a label': url },
    }));
    const out = stdout();
    expect(out).toContain(`\n    ${url}\n`);
    expect(out).not.toContain(c.command(url));
  });

  test('a warning is a warning, not a note: it is painted as one on the error stream', async () => {
    await describeChanged((finding) => ({
      mitigation: finding.mitigation.map((plan) => ({
        ...plan,
        warning: 'Sessions of the realm end.',
      })),
    }));
    const lines = stderr().split('\n');
    expect(lines).toContain(c.warning('Warning: Sessions of the realm end.'));
    expect(lines).not.toContain(
      c.command('Warning: Sessions of the realm end.')
    );
  });

  test('text that a tenant gives cannot paint or move anything: it is written out, between the colours of the theme only', async () => {
    await describeChanged((finding) => ({
      title: `Title${ESC}[31m\u0007red${ESC}[0m`,
      riskOverriddenBy: `acme${ESC}[41m`,
      evidence: { weird: `x${ESC}[31mred${ESC}[0m`, [`key${ESC}[7m`]: 'v' },
      mitigation: finding.mitigation.map((plan) => ({
        ...plan,
        warning: `Careful${ESC}[1m`,
      })),
    }));
    const lines = stdout().split('\n');
    // the heading: the colour of the theme around the text, and no code inside the text
    expect(strip(lines[0])).toMatch(
      /^SEC-ATH-[0-9A-F]{8}: Title\\x1b\[31m\\x07red\\x1b\[0m$/
    );
    expect(inner(lines[0])).not.toContain(ESC);
    // a value: after the bar there is the text, written out, and no code
    const evidence = lines.find((line) => strip(line).startsWith('weird'));
    expect(strip(evidence).split('│')[1]).toBe('x\\x1b[31mred\\x1b[0m');
    expect(
      evidence
        .slice(evidence.indexOf('│') + 1)
        .replace(new RegExp(`^${codes}`), '')
    ).not.toContain(ESC);
    // a label is written out too
    expect(strip(stdout())).toContain('key\\x1b[7m');
    // the risk: the word is painted, the note after it is text
    expect(strip(rowLine('Risk')).replace(/^Risk\s+│/, '')).toBe(
      'HIGH (risk set by custom layer acme\\x1b[41m)'
    );
    expect(rowLine('Risk')).toMatch(new RegExp(`${codes}HIGH${codes} \\(risk`));
    // the warning on the error stream
    const warning = stderr()
      .split('\n')
      .find((line) => strip(line).includes('Careful'));
    expect(strip(warning)).toBe('Warning: Careful\\x1b[1m');
    expect(inner(warning)).not.toContain(ESC);
    expect(strip(stdout()) + strip(stderr())).not.toContain(ESC);
  });

  test('the header of the path table has the colour of a label on a terminal, its cells none, and the table has no colour in a pipe', async () => {
    const journey = () => ({
      subject: { type: 'journey', id: 'Sample' },
      evidence: {
        path: ['Platform Username[ValidatedUsernameNode]outcome'],
        verdict: 'UNGATED_DEFINITE',
      },
    });
    const table = () => {
      const lines = stdout().split('\n');
      const at = lines.findIndex((line) => strip(line) === 'Journey path');
      return lines.slice(at + 1, lines.indexOf('', at));
    };

    await asTerminal(120, () => describeChanged(journey));
    const bar = c.muted('│');
    const [top, header, rule, start] = table();
    expect(top.startsWith(`  ${c.muted('┌')[0]}`)).toBe(true);
    expect(header).toContain(c.heading('Node type'));
    expect(header).toContain(c.heading('Outcome'));
    expect(header).toContain(bar);
    expect(strip(rule)).toMatch(/^  ├─+┼─+┼─+┼─+┤$/);
    // the cells are text: between the bars of a row there is no colour
    expect(start.split(bar).slice(1, -1).join('')).not.toContain(ESC);

    // not a terminal: the labels of the document keep the colour of the theme as they did, the table has none
    await describeChanged(journey);
    expect(table()).toHaveLength(7);
    expect(table().join('\n')).not.toContain(ESC);
  });

  test('a check is described with the same colours: the risk painted, the rest as text', async () => {
    await expect(
      describeSecurityCheck('authn.lockout-disabled', options())
    ).resolves.toBe(true);
    expect(rowLine('Risk')).toMatch(new RegExp(`${codes}HIGH${codes}$`));
    expect(strip(stdout()).split('\n')[0]).toBe('Account lockout disabled');
    expect(strip(stdout())).not.toContain(ESC);
  });
});
