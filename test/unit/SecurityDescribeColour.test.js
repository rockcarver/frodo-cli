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
let work;
let logSpy;
let errorSpy;
let scanSpy;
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
  scanSpy?.mockRestore();
  scanSpy = undefined;
  logSpy.mockRestore();
  errorSpy.mockRestore();
  state.setConnectionProfilesPath(undefined);
  rmSync(work, { recursive: true, force: true });
});

const options = () => ({
  realm: 'alpha',
  versions: { lib: '5.0.0-72' },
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
  scanSpy?.mockRestore();
  scanSpy = undefined;
  logSpy.mockClear();
  errorSpy.mockClear();
  const realScan = frodo.security.scan;
  await scanSecurity({ ...options(), json: true });
  const id = JSON.parse(stdout()).findings[0].id;
  scanSpy = jest
    .spyOn(frodo.security, 'scan')
    .mockImplementation(async (scanOptions) => {
      const real = await realScan(scanOptions);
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
    isTTY: process.stdout.isTTY,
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
    process.stdout.isTTY = saved.isTTY;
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
    expect(lines.slice(1, 6).map((line) => line.replace(/\s+/g, ' '))).toEqual([
      'Check │authn.lockout-disabled',
      'Family │Authentication (ATH)',
      'Risk │HIGH',
      'Definition │Bundled with Frodo',
      'Subject │authn-settings/alpha',
    ]);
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

  test('a check is described with the same colours: the risk painted, the rest as text', async () => {
    await expect(
      describeSecurityCheck('authn.lockout-disabled', options())
    ).resolves.toBe(true);
    expect(rowLine('Risk')).toMatch(new RegExp(`${codes}HIGH${codes}$`));
    expect(strip(stdout()).split('\n')[0]).toBe('Account lockout disabled');
    expect(strip(stdout())).not.toContain(ESC);
  });
});
