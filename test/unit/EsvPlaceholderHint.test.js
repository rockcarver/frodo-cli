import { jest } from '@jest/globals';
import { FrodoError } from '@rockcarver/frodo-lib';
import { printError } from '../../src/utils/Console.ts';
import { causeOf } from '../../src/utils/ErrorCause.ts';
import {
  ERROR_CODE_HINTS,
  errorHintFor,
} from '../../src/utils/ErrorCodeHints.ts';
import {
  ESV_PLACEHOLDER_RECOVERY_DOC,
  ESV_PLACEHOLDER_UNRESOLVED_HINT,
  ESV_PLACEHOLDER_UNVERIFIED_HINT,
  esvPlaceholderHintFor,
} from '../../src/utils/EsvPlaceholderHint.ts';

// frodo-lib refuses to write a script text that names an ESV placeholder for an
// ESV the tenant does not hold (ESV_PLACEHOLDER_UNRESOLVED), or whose ESVs it
// cannot read (ESV_PLACEHOLDER_UNVERIFIED), and its message names no option of
// this command line. The advice is ours: printError prints it after the error
// of a command that wrote script text (the same way as the air-gapped advice),
// and the table of hints gives it to the result of an MCP tool.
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

  test('5: the table of hints by code (MCP tool results) has the same advice, found through a wrapper', () => {
    expect(ERROR_CODE_HINTS.ESV_PLACEHOLDER_UNRESOLVED).toBe(
      ESV_PLACEHOLDER_UNRESOLVED_HINT
    );
    expect(ERROR_CODE_HINTS.ESV_PLACEHOLDER_UNVERIFIED).toBe(
      ESV_PLACEHOLDER_UNVERIFIED_HINT
    );
    expect(errorHintFor(new FrodoError('wrapper', unresolved()))).toBe(
      ESV_PLACEHOLDER_UNRESOLVED_HINT
    );
  });
});

describe('what the advice says', () => {
  test('6: the advice for a missing ESV names the ways out: create the ESV, take the placeholder out, or the override of a person', () => {
    const hint = ESV_PLACEHOLDER_UNRESOLVED_HINT;
    expect(hint).toContain('Create the ESV first, or take the placeholder');
    expect(hint).toContain('out of the text, comments included');
    expect(hint).toContain('--allow-unresolved-esv');
    expect(hint).toContain("'frodo mcp server start'");
    expect(hint).toContain('no tool call can set it');
    // "if", never "because"
    expect(hint).toContain('If you know the ESV will exist');
    expect(hint).not.toMatch(/\bbecause\b/i);
  });

  test('7: the advice for a list that could not be read names the scope and the override, and says "if"', () => {
    const hint = ESV_PLACEHOLDER_UNVERIFIED_HINT;
    expect(hint).toContain('fr:idc:esv:read');
    expect(hint).toContain('--allow-unresolved-esv');
    expect(hint).toContain('If you know that every ESV');
    expect(hint).not.toMatch(/\bbecause\b/i);
  });

  test('7b: both end with a link to the recovery guide, which exists in this repository', async () => {
    const fs = await import('node:fs');
    for (const hint of [
      ESV_PLACEHOLDER_UNRESOLVED_HINT,
      ESV_PLACEHOLDER_UNVERIFIED_HINT,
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
    ]) {
      expect(hint).not.toContain('&{');
    }
  });
});

describe('printError', () => {
  let lines;
  beforeEach(() => {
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

  test('11: another FrodoError and a plain error get no advice of the guard', () => {
    printError(new FrodoError('Error reading something'));
    printError(new Error('plain'));
    expect(lines.join('\n')).not.toContain('--allow-unresolved-esv');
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
