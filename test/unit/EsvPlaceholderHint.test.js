import { jest } from '@jest/globals';
import { FrodoError } from '@rockcarver/frodo-lib';
import { printError } from '../../src/utils/terminal/Console.ts';
import { causeOf } from '../../src/utils/advice/ErrorCause.ts';
import {
  ERROR_CODE_HINTS,
  errorHintFor,
} from '../../src/utils/terminal/ErrorCodeHints.ts';
import {
  ESV_PLACEHOLDER_RECOVERY_DOC,
  ESV_PLACEHOLDER_UNRESOLVED_HINT,
  ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT,
  ESV_PLACEHOLDER_UNVERIFIED_HINT,
  ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT,
  esvPlaceholderHintFor,
  esvPlaceholderHintOnce,
  startHintRun,
} from '../../src/utils/advice/EsvPlaceholderHint.ts';

// frodo-lib refuses to write a script text, or a configuration object that a push
// of a file set writes, that names an ESV placeholder for an ESV the tenant does
// not hold (ESV_PLACEHOLDER_UNRESOLVED), or whose ESVs it cannot read
// (ESV_PLACEHOLDER_UNVERIFIED), and its message names no option of this command
// line. The advice is ours: printError prints it after the error of a command
// that wrote script text or pushed a file set (the same way as the air-gapped
// advice), and the table of hints gives its variant to the result of an MCP tool.
//
// A placeholder is never written here as a literal that frodo could import:
// the messages are built from parts.
const placeholder = `&${'{'}esv.example.name}`;

const unresolved = () =>
  new FrodoError(
    `Script text names an ESV that does not exist in this tenant: ${placeholder} (id esv-example-name).`,
    null,
    'ESV_PLACEHOLDER_UNRESOLVED'
  );

const unverified = (
  causes = [new Error('Request failed with status code 403')]
) =>
  new FrodoError(
    `Script text names an ESV placeholder (${placeholder}), but the ESVs of this tenant cannot be read (read failed), so it is not verified.`,
    causes,
    'ESV_PLACEHOLDER_UNVERIFIED'
  );

describe('recognising a refusal of the ESV placeholder guard', () => {
  test('1: the error itself, and the errors that wrap it, however the import wraps it', () => {
    expect(esvPlaceholderHintFor(unresolved())).toBe(
      ESV_PLACEHOLDER_UNRESOLVED_HINT
    );
    expect(esvPlaceholderHintFor(unverified())).toBe(
      ESV_PLACEHOLDER_UNVERIFIED_HINT
    );
    expect(
      esvPlaceholderHintFor(
        new FrodoError(
          'Error importing scripts',
          new FrodoError('Error updating alpha realm script', unresolved())
        )
      )
    ).toBe(ESV_PLACEHOLDER_UNRESOLVED_HINT);
  });

  test('1b: the refusal in the SECOND of several wrapped errors is found too (a run that wraps the failures of several items)', () => {
    const aggregate = new FrodoError('Error importing scripts', [
      new Error('Request failed with status code 500'),
      new FrodoError('Error updating alpha realm script', unresolved()),
    ]);
    expect(esvPlaceholderHintFor(aggregate)).toBe(
      ESV_PLACEHOLDER_UNRESOLVED_HINT
    );
    // and the one of the first wrapped error that has a refusal wins when both have one
    expect(
      esvPlaceholderHintFor(
        new FrodoError('Error importing scripts', [
          new FrodoError('first', unverified()),
          new FrodoError('second', unresolved()),
        ])
      )
    ).toBe(ESV_PLACEHOLDER_UNVERIFIED_HINT);
  });

  test('2: the two codes have two different pieces of advice', () => {
    expect(ESV_PLACEHOLDER_UNRESOLVED_HINT).not.toBe(
      ESV_PLACEHOLDER_UNVERIFIED_HINT
    );
  });

  test('3: any other error has none: another code, no code, a plain error, a lookalike', () => {
    expect(
      esvPlaceholderHintFor(new FrodoError('x', null, 'AIR_GAPPED'))
    ).toBeUndefined();
    expect(esvPlaceholderHintFor(new FrodoError('no code'))).toBeUndefined();
    expect(esvPlaceholderHintFor(new Error('plain'))).toBeUndefined();
    expect(
      esvPlaceholderHintFor(
        Object.assign(new Error('x'), { code: 'ESV_PLACEHOLDER_UNRESOLVED' })
      )
    ).toBeUndefined();
    expect(esvPlaceholderHintFor(undefined)).toBeUndefined();
  });

  test('4: a loop of errors ends', () => {
    const loop = new FrodoError('loop');
    loop.originalErrors = [loop];
    expect(esvPlaceholderHintFor(loop)).toBeUndefined();
  });

  test('5: the table of hints by code (MCP tool results) has the advice of the MCP variant, found through a wrapper', () => {
    expect(ERROR_CODE_HINTS.ESV_PLACEHOLDER_UNRESOLVED).toBe(
      ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT
    );
    expect(ERROR_CODE_HINTS.ESV_PLACEHOLDER_UNVERIFIED).toBe(
      ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT
    );
    expect(errorHintFor(new FrodoError('wrapper', unresolved()))).toBe(
      ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT
    );
  });

  test('5b: the variants differ in the way out only: the command line names the option, the MCP table says who can set it', () => {
    const WAY_OUT = ' a person can write it anyway with --allow-unresolved-esv';
    const MCP_WAY_OUT =
      "(on 'frodo mcp server start' for the tools of an MCP server; no tool call can set it)";
    for (const [cli, mcp] of [
      [ESV_PLACEHOLDER_UNRESOLVED_HINT, ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT],
      [ESV_PLACEHOLDER_UNVERIFIED_HINT, ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT],
    ]) {
      // the advice before the way out is the same words
      expect(mcp.split(WAY_OUT)[0]).toBe(cli.split(WAY_OUT)[0]);
      expect(cli).toContain(`${WAY_OUT}. See ${ESV_PLACEHOLDER_RECOVERY_DOC}`);
      expect(mcp).toContain(
        `${WAY_OUT} ${MCP_WAY_OUT}. See ${ESV_PLACEHOLDER_RECOVERY_DOC}`
      );
      // the command line never names the MCP server: its commands have the option and no tool is involved
      expect(cli).not.toMatch(/MCP|mcp/);
    }
  });
});

describe('what the advice says', () => {
  test('6: the advice for a missing ESV names the ways out: create the ESV, take the placeholder out, or the override of a person', () => {
    for (const hint of [
      ESV_PLACEHOLDER_UNRESOLVED_HINT,
      ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT,
    ]) {
      expect(hint).toContain('Create the ESV first if it does not exist');
      expect(hint).toContain(
        'take the placeholder out of the script text or the configuration, comments included'
      );
      expect(hint).toContain('--allow-unresolved-esv');
      // "if", never "because"
      expect(hint).toContain('If you know the ESV will exist');
      expect(hint).not.toMatch(/\bbecause\b/i);
    }
    // the tools of an MCP server cannot set the option: the table says who can
    expect(ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT).toContain(
      "'frodo mcp server start'"
    );
    expect(ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT).toContain(
      'no tool call can set it'
    );
  });

  test('6a: both pieces of advice are true for script text and for a configuration object: they say what was not written in words that fit both, never "the script text was not written"', () => {
    for (const hint of [
      ESV_PLACEHOLDER_UNRESOLVED_HINT,
      ESV_PLACEHOLDER_UNVERIFIED_HINT,
      ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT,
      ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT,
    ]) {
      expect(
        hint.startsWith(
          'The script text or configuration object was not written: '
        )
      ).toBe(true);
      expect(hint).not.toContain('The script text was not written');
      // the way out writes "it", which is the text or the object
      expect(hint).not.toContain('write the text anyway');
    }
  });

  test('6b: the advice for an unresolved placeholder is true in each of the three cases of the refusal: the ESV does not exist, the typed name has a - in it, the ESV is a secret that placeholders may not name', () => {
    const hint = ESV_PLACEHOLDER_UNRESOLVED_HINT;
    // it does not say that the ESV does not exist: that is the message above it, and not true in the other two cases
    expect(hint).not.toMatch(/ESV that does not exist/);
    // the case of a missing ESV is said with "if"
    expect(hint).toContain('if it does not exist');
    // the case of a typed - is said with "if", and names the documented form
    expect(hint).toContain(
      "if it is spelled in a form that is not the documented one (each '-' of an ESV id is a '.' in the name)"
    );
    // the case of a secret: it is still an ESV frodo could not match to one that a placeholder may name
    expect(hint).toContain('that a placeholder may name');
    // it points at the message above, which says which of the cases it is
    expect(hint).toContain('The message above says which placeholder');
  });

  test('7: the advice for a list that could not be read names the scope and the override, and says "if"', () => {
    for (const hint of [
      ESV_PLACEHOLDER_UNVERIFIED_HINT,
      ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT,
    ]) {
      expect(hint).toContain('fr:idc:esv:read');
      expect(hint).toContain('--allow-unresolved-esv');
      expect(hint).toContain('If you know that every ESV it names exists');
      expect(hint).not.toMatch(/\bbecause\b/i);
    }
  });

  test('7b: both end with a link to the recovery guide, which exists in this repository', async () => {
    const fs = await import('node:fs');
    for (const hint of [
      ESV_PLACEHOLDER_UNRESOLVED_HINT,
      ESV_PLACEHOLDER_UNVERIFIED_HINT,
      ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT,
      ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT,
    ]) {
      expect(hint.endsWith(` See ${ESV_PLACEHOLDER_RECOVERY_DOC}`)).toBe(true);
    }
    const file = ESV_PLACEHOLDER_RECOVERY_DOC.replace(
      'https://github.com/rockcarver/frodo-cli/blob/main/',
      ''
    );
    expect(fs.existsSync(new URL(`../../${file}`, import.meta.url))).toBe(true);
  });

  test('8: neither piece of advice is written as a placeholder that frodo could import', () => {
    for (const hint of [
      ESV_PLACEHOLDER_UNRESOLVED_HINT,
      ESV_PLACEHOLDER_UNVERIFIED_HINT,
      ESV_PLACEHOLDER_UNRESOLVED_MCP_HINT,
      ESV_PLACEHOLDER_UNVERIFIED_MCP_HINT,
    ]) {
      expect(hint).not.toContain('&{');
    }
  });
});

describe('printError', () => {
  let lines;
  beforeEach(() => {
    startHintRun();
    lines = [];
    jest.spyOn(console, 'error').mockImplementation((...args) => {
      lines.push(args.map(String).join(' '));
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('9: prints the error of the library, then the advice once, last', () => {
    printError(
      new FrodoError('Error updating alpha realm script', unresolved())
    );
    const text = lines.join('\n');
    expect(text).toContain('Script text names an ESV that does not exist');
    expect(
      lines.filter((l) => l.includes(ESV_PLACEHOLDER_UNRESOLVED_HINT))
    ).toHaveLength(1);
    expect(
      lines.findIndex((l) => l.includes(ESV_PLACEHOLDER_UNRESOLVED_HINT))
    ).toBe(lines.length - 1);
  });

  test('10: the advice for a list that could not be read is printed for that code', () => {
    printError(new FrodoError('Error updating script', unverified()));
    expect(
      lines.filter((l) => l.includes(ESV_PLACEHOLDER_UNVERIFIED_HINT))
    ).toHaveLength(1);
    expect(lines.join('\n')).not.toContain(ESV_PLACEHOLDER_UNRESOLVED_HINT);
  });

  test('10b: the advice is printed once for a run that refuses several scripts, and the message of every refusal is printed', () => {
    for (const name of ['one', 'two', 'three']) {
      printError(
        new FrodoError(
          `Error updating alpha realm script ${name}`,
          unresolved()
        )
      );
    }
    expect(
      lines.filter((l) => l.includes('Error updating alpha realm script'))
    ).toHaveLength(3);
    expect(
      lines.filter((l) => l.includes(ESV_PLACEHOLDER_UNRESOLVED_HINT))
    ).toHaveLength(1);
    // the advice for the other code is a different piece of advice: it is printed once as well
    printError(new FrodoError('Error updating script', unverified()));
    printError(new FrodoError('Error updating script', unverified()));
    expect(
      lines.filter((l) => l.includes(ESV_PLACEHOLDER_UNVERIFIED_HINT))
    ).toHaveLength(1);
    expect(
      lines.filter((l) => l.includes(ESV_PLACEHOLDER_UNRESOLVED_HINT))
    ).toHaveLength(1);
  });

  test('10c: a new run prints the advice again', () => {
    printError(new FrodoError('Error updating script', unresolved()));
    startHintRun();
    printError(new FrodoError('Error updating script', unresolved()));
    expect(
      lines.filter((l) => l.includes(ESV_PLACEHOLDER_UNRESOLVED_HINT))
    ).toHaveLength(2);
  });

  test('11: another FrodoError and a plain error get no advice of the guard', () => {
    printError(new FrodoError('Error reading something'));
    printError(new Error('plain'));
    expect(lines.join('\n')).not.toContain('--allow-unresolved-esv');
  });
});

describe('esvPlaceholderHintOnce', () => {
  beforeEach(() => startHintRun());

  test('10d: gives the advice the first time, nothing the next time, and nothing for an error that is not a refusal', () => {
    expect(esvPlaceholderHintOnce(new Error('plain'))).toBeUndefined();
    expect(esvPlaceholderHintOnce(unresolved())).toBe(
      ESV_PLACEHOLDER_UNRESOLVED_HINT
    );
    expect(esvPlaceholderHintOnce(unresolved())).toBeUndefined();
    expect(esvPlaceholderHintOnce(unverified())).toBe(
      ESV_PLACEHOLDER_UNVERIFIED_HINT
    );
    startHintRun();
    expect(esvPlaceholderHintOnce(unresolved())).toBe(
      ESV_PLACEHOLDER_UNRESOLVED_HINT
    );
  });
});

describe('the reason that a summary shows for a refused script', () => {
  test('12: it is the message of the refusal, also when the refusal wraps the failed reads that explain it', () => {
    const error = new FrodoError(
      'Error updating alpha realm script',
      unverified()
    );
    const reason = causeOf(error);
    expect(reason).toContain('Script text names an ESV placeholder');
    expect(reason).not.toContain('status code 403');
  });

  test('13: it is the message of the refusal for a missing ESV', () => {
    expect(
      causeOf(new FrodoError('Error updating alpha realm script', unresolved()))
    ).toContain('does not exist in this tenant');
  });

  test('13b: also when the refusal of a missing ESV wraps an error that has a message of its own', () => {
    const wrapped = new FrodoError(
      'Error updating alpha realm script',
      new FrodoError(
        'Script text names an ESV that does not exist in this tenant',
        new Error('Request failed with status code 404'),
        'ESV_PLACEHOLDER_UNRESOLVED'
      )
    );
    expect(causeOf(wrapped)).toBe(
      'Script text names an ESV that does not exist in this tenant'
    );
  });

  test('14: any other error still shows the line at the bottom of its chain', () => {
    expect(
      causeOf(
        new FrodoError(
          'Error updating alpha realm script',
          new Error('Request failed with status code 403')
        )
      )
    ).toBe('Request failed with status code 403');
  });
});
