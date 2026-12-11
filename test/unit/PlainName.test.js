import { describe, expect, test } from '@jest/globals';
import {
  holdsControlCharacter,
  isBlankText,
  isPlainName,
  PLAIN_NAME_RULE,
  printable,
  shownId,
  SHOWN_NAME_LENGTH,
  shownIdInSingleQuotes,
  shownName,
} from '../../src/utils/PlainName';

/**
 * The rule for an id that the tenant lists and that a delete puts into the path of a request as it is
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md,
 * a selector is an id or a name, never a path), and the text of such an id in a message. It is pure: no I/O.
 * The connector definitions, the CORS configurations and the services use it; what each does with an id that is
 * not plain is in their own tests.
 */

describe('isPlainName', () => {
  test.each([
    ['email'],
    ['id-repositories'],
    ['oauth-oidc'],
    ['SocialIdentityProviders'],
    ['Azure'],
    ['a.b'],
    ['v2'],
    ['a_b'],
    ['a b'],
    ['.hidden'],
    ['name.'],
    // a name that `encodeURIComponent` would change is still a plain name: the command no longer writes a name for a path
    ['a+b'],
    ['a,b'],
    ['a&b'],
    ['a=b'],
    ['a$b'],
    ['a:b'],
    ['a@b'],
    ['caf\u00e9'],
  ])('%j is a plain name', (name) => {
    expect(isPlainName(name)).toBe(true);
  });

  // A format character is part of the spelling of many languages and of every emoji sequence: an id that holds one
  // is a name that `config pull` and `config push` accept, and a delete must be able to name it
  test.each([
    ['a\u200cb', 'a zero width non-joiner'],
    [
      '\u0645\u06CC\u200c\u062E\u0648\u0627\u0647\u0645',
      'Persian with a non-joiner',
    ],
    ['a\u200db', 'a zero width joiner'],
    ['\u0915\u094D\u200D\u0937', 'a Hindi conjunct with a joiner'],
    ['\u0D28\u0D4D\u200D', 'a Malayalam chillu with a joiner'],
    [
      '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}',
      'the family emoji, a sequence of joiners',
    ],
    [
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
      'the flag of England, a sequence of tag characters',
    ],
    ['\u05E9\u05DC\u05D5\u05DD\u200F', 'Hebrew with a right-to-left mark'],
    ['a\u200eb', 'a left-to-right mark'],
    ['co\u00adop', 'a soft hyphen'],
    ['\u2764\ufe0f', 'a variation selector'],
    // a format character that is not default-ignorable, among other characters: it shows nothing alone and is part of a name next to others
    ['a\u0600b', 'an Arabic number sign inside'],
    ['\u0600\u0661', 'an Arabic number sign before a digit, as it is written'],
  ])('%j (%s) is a plain name', (name) => {
    expect(isPlainName(name)).toBe(true);
  });

  test.each([
    ['', 'nothing'],
    ['   ', 'blanks'],
    ['\t', 'a tab'],
    ['.', 'a dot'],
    ['..', 'a double dot'],
    ['a..b', 'a double dot inside'],
    ['a..', 'a double dot at the end'],
    ['..a', 'a double dot at the start'],
    ['../realms/root', 'a path up'],
    ['a/b', 'a slash'],
    ['/a', 'a leading slash'],
    ['a\\b', 'a backslash'],
    ['a?b', 'a question mark'],
    ['a#b', 'a hash'],
    ['a%2Fb', 'a percent sign'],
    ['a;b', 'a semicolon'],
    [';a', 'a semicolon at the start'],
    ['a;', 'a semicolon at the end'],
    [';', 'a semicolon alone'],
    ['a ; b', 'a semicolon with blanks around it'],
    ['a\u0000b', 'NUL'],
    ['a\u0001b', 'a control character'],
    ['a\u001bb', 'ESC'],
    ['a\u007fb', 'DEL'],
    ['a\u0085b', 'a control character of the second block'],
    ['a\u202ab', 'a left-to-right embedding'],
    ['a\u202bb', 'a right-to-left embedding'],
    ['a\u202cb', 'a pop of direction'],
    ['a\u202db', 'a left-to-right override'],
    ['a\u202eb', 'a right-to-left override'],
    ['a\u2066b', 'a left-to-right isolate'],
    ['a\u2067b', 'a right-to-left isolate'],
    ['a\u2068b', 'a first strong isolate'],
    ['a\u2069b', 'a pop of an isolate'],
    ['a\u200bb', 'a zero width space'],
    ['a\u2060b', 'a word joiner'],
    ['\ufeffa', 'a byte order mark at the start'],
    ['a\ufeffb', 'a byte order mark inside'],
    [' a', 'a blank at the start'],
    ['a ', 'a blank at the end'],
    ['\u00a0a', 'a no-break space at the start'],
    ['a\u3000', 'an ideographic space at the end'],
    ['a\n', 'a line feed at the end'],
    ['a\u2028b', 'a line separator'],
    ['a\u2029b', 'a paragraph separator'],
    ['\u200b', 'a zero width space alone'],
    ['\u2060\ufeff', 'a word joiner and a byte order mark alone'],
    ['\u200d', 'a zero width joiner alone'],
    ['\u200c\u200b ', 'invisible characters and a blank alone'],
    ['\u3164', 'a Hangul filler alone'],
    ['\uffa0', 'a halfwidth Hangul filler alone'],
    ['\u2800', 'a braille blank alone'],
    // a format character (`\p{Cf}`) that the Unicode default-ignorable set does not hold: nothing of it can be seen either
    ['\u0600', 'an Arabic number sign alone'],
    ['\u06dd', 'an Arabic end of ayah alone'],
    ['\u070f', 'a Syriac abbreviation mark alone'],
    ['\ufff9', 'an interlinear annotation anchor alone'],
    ['\u{110bd}', 'a Kaithi number sign alone'],
    ['\u{13430}', 'an Egyptian hieroglyph vertical joiner alone'],
    ['\u0600\u06dd \u070f', 'format characters and a blank alone'],
    [
      '\u034f\u2800\u3164',
      'a grapheme joiner, a braille blank and a Hangul filler',
    ],
    ['a\ud800b', 'a lone high surrogate'],
    ['a\udc00b', 'a lone low surrogate'],
    ['\ud83d', 'a high surrogate at the end'],
    ['\udc68\ud83d', 'a pair in the wrong order'],
  ])('%j (%s) is not a plain name', (name) => {
    expect(isPlainName(name)).toBe(false);
  });

  // a blank inside a name is part of a name (a journey is called 'Login with Email'); a pair of surrogates is one
  // character beyond U+FFFF (an emoji), which a name may hold
  test.each([
    ['a b', 'a blank inside'],
    ['Login with Email', 'blanks inside'],
    ['a\ud83d\udc68b', 'a surrogate pair inside'],
    ['\ud83d\udc68', 'a surrogate pair alone'],
    ['a\u3164b', 'a Hangul filler inside a longer name'],
    ['\ud55c\u3164\uad6d', 'a Hangul filler between two syllables'],
    ['a\u2800', 'a braille blank after a letter'],
  ])('%j (%s) is a plain name', (name) => {
    expect(isPlainName(name)).toBe(true);
  });

  test('the rule says what it refuses, in the words of a message', () => {
    expect(PLAIN_NAME_RULE).toContain('a plain name is not blank');
    expect(PLAIN_NAME_RULE).toContain('does not start or end with a blank');
    expect(PLAIN_NAME_RULE).toContain('lone surrogate');
    expect(PLAIN_NAME_RULE).toContain('..');
    // the semicolon sits with the other characters of a path: `?, #, %, ;`
    expect(PLAIN_NAME_RULE).toContain('?, #, %, ;, ..');
    expect(PLAIN_NAME_RULE).toContain('control character');
    expect(PLAIN_NAME_RULE).toContain('text direction control');
    expect(PLAIN_NAME_RULE).toContain('invisible separator');
    // a joiner, a mark or a tag character is not refused, so the rule does not say "format character"
    expect(PLAIN_NAME_RULE).not.toContain('format character');
  });
});

describe('isBlankText', () => {
  test.each([
    [''],
    [' '],
    ['\t\n'],
    ['\u00a0'],
    ['\u3000'],
    ['\u2028'],
    ['\u200b'],
    ['\u2060'],
    ['\ufeff'],
    ['\u200d'],
    ['\u202e'],
    ['\u200b \u2060\ufeff'],
    ['\u3164'],
    ['\uffa0'],
    ['\u115f\u1160'],
    ['\u2800'],
    ['\u034f'],
    ['\u17b4\u17b5'],
    ['\ufe0f'],
    ['\u180b'],
    ['\u{e0020}'],
    [' \u3164\u2800\u200b '],
    // format characters that are not default-ignorable (the four sets of \p{Cf} that the default-ignorable set leaves out)
    ['\u0600'],
    ['\u0605'],
    ['\u06dd'],
    ['\u070f'],
    ['\u0890'],
    ['\u08e2'],
    ['\ufff9\ufffa\ufffb'],
    ['\u{110bd}'],
    ['\u{110cd}'],
    ['\u{13430}\u{1343f}'],
    [' \u0600\u200b '],
  ])('%j shows nothing', (text) => {
    expect(isBlankText(text)).toBe(true);
  });

  test.each([
    ['a'],
    [' a '],
    ['\u200ba\u200b'],
    ['\u0000'],
    ['.'],
    ['\u{1F468}\u200D\u{1F469}'],
    ['\u2764\ufe0f'],
    ['a\u3164b'],
    ['\u3164a'],
    ['a\u2800'],
    ['\u2800\u2800a'],
    ['\ud55c\u3164\uad6d'],
    ['a\u0600'],
    ['\u0600\u0661'],
  ])('%j shows something', (text) => {
    expect(isBlankText(text)).toBe(false);
  });
});

describe('holdsControlCharacter', () => {
  test.each([
    ['a\u0000b'],
    ['a\u0001b'],
    ['a\tb'],
    ['a\nb'],
    ['a\u001bb'],
    ['a\u007fb'],
    ['a\u0085b'],
    ['a\u009fb'],
    ['a\u2028b'],
    ['a\u2029b'],
  ])('%j holds one', (text) => {
    expect(holdsControlCharacter(text)).toBe(true);
  });

  test.each([
    [''],
    ['a b'],
    ['a\u00a0b'],
    ['a\u200bb'],
    ['caf\u00e9'],
    ['a\u3000b'],
    ['\u{1F468}\u200D\u{1F469}'],
  ])('%j holds none', (text) => {
    expect(holdsControlCharacter(text)).toBe(false);
  });
});

describe('printable', () => {
  test('writes every control character out and leaves any other text as it is', () => {
    expect(printable('a\u001bb')).toBe('a\\u001bb');
    expect(printable('a\u007fb')).toBe('a\\u007fb');
    expect(printable('a\u0085b')).toBe('a\\u0085b');
    expect(printable("it's a/b ../c")).toBe("it's a/b ../c");
    expect(printable('')).toBe('');
  });

  test('writes a format character out as well: a right-to-left override, a zero width space and a byte order mark change what a terminal shows without being seen', () => {
    expect(printable('a\u202eb')).toBe('a\\u202eb');
    expect(printable('a\u200bb')).toBe('a\\u200bb');
    expect(printable('\ufeffa')).toBe('\\ufeffa');
  });

  test('writes the line separator and the paragraph separator out: they end a line in a log or a terminal as a line feed does, and are controls for holdsControlCharacter', () => {
    expect(printable('a\u2028b')).toBe('a\\u2028b');
    expect(printable('a\u2029b')).toBe('a\\u2029b');
    expect(printable('\u2028\u2029')).toBe('\\u2028\\u2029');
    // every text that holdsControlCharacter holds one that printable writes out, so that a refused id never shows one raw
    for (const text of [
      'a\u0001b',
      'a\u007fb',
      'a\u0085b',
      'a\u2028b',
      'a\u2029b',
    ]) {
      expect(holdsControlCharacter(text)).toBe(true);
      expect(printable(text)).not.toMatch(
        /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
      );
    }
  });

  test.each(
    [
      0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
    ].map((code) => [code.toString(16), code])
  )(
    'writes the text direction control U+%s out, so that a name cannot reorder the line that shows it',
    (hex, code) => {
      expect(printable(`a${String.fromCodePoint(code)}b`)).toBe(`a\\u${hex}b`);
    }
  );

  test('writes every format character out in a message, also the ones that a name may hold: a joiner, a non-joiner, a mark, a soft hyphen', () => {
    expect(printable('a\u200cb')).toBe('a\\u200cb');
    expect(printable('a\u200db')).toBe('a\\u200db');
    expect(printable('a\u200eb\u200f')).toBe('a\\u200eb\\u200f');
    expect(printable('co\u00adop')).toBe('co\\u00adop');
    // text that is no format character stays as it is: a letter with a mark, an emoji, a variation selector
    expect(printable('\u00e9\u{1F468}\u2764\ufe0f')).toBe(
      '\u00e9\u{1F468}\u2764\ufe0f'
    );
  });

  test('writes a format character beyond U+FFFF with braces, so that it cannot be read as a shorter escape followed by a digit', () => {
    expect(printable('\u{E0067}')).toBe('\\u{e0067}');
    expect(printable('a\u{E007F}1')).toBe('a\\u{e007f}1');
    // the flag of England: the black flag stays, the six tag characters are written out
    expect(
      printable(
        '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}'
      )
    ).toBe(
      '\u{1F3F4}\\u{e0067}\\u{e0062}\\u{e0065}\\u{e006e}\\u{e0067}\\u{e007f}'
    );
  });

  test('writes the text of anything that is not text, so that a value of another shape in a listing is not a crash', () => {
    expect(printable(undefined)).toBe('undefined');
    expect(printable(7)).toBe('7');
  });
});

describe('shownId', () => {
  test('is the id in double quotes, as JSON writes it, with the controls that JSON leaves written out too', () => {
    expect(shownId('email')).toBe('"email"');
    expect(shownId('a"b')).toBe('"a\\"b"');
    expect(shownId('a\\b')).toBe('"a\\\\b"');
    expect(shownId('a\nb')).toBe('"a\\nb"');
    expect(shownId('a\u007fb')).toBe('"a\\u007fb"');
    expect(shownId('a\u0085b')).toBe('"a\\u0085b"');
  });

  test('writes the format characters out too, like printable does', () => {
    expect(shownId('a\u202eb')).toBe('"a\\u202eb"');
    expect(shownId('a\u200bb')).toBe('"a\\u200bb"');
    expect(shownId('\ufeffa')).toBe('"\\ufeffa"');
  });

  test('is printable of the JSON text of the id: a quote and a backslash are escaped, every control or format character is written out once', () => {
    for (const id of ['a"b', 'a\\b', 'a\nb', 'a\u007fb', 'a\u202eb', 'é']) {
      expect(shownId(id)).toBe(printable(JSON.stringify(id)));
    }
  });

  test('works as the function of a map, which hands it the position as a second argument', () => {
    expect(['a', 'b'].map(shownId)).toEqual(['"a"', '"b"']);
  });
});

describe('shownIdInSingleQuotes', () => {
  test('is the id in single quotes with every control character written out, and nothing else changed', () => {
    expect(shownIdInSingleQuotes('email')).toBe("'email'");
    expect(shownIdInSingleQuotes('a\u001bb')).toBe("'a\\u001bb'");
    expect(shownIdInSingleQuotes('a"b\\c')).toBe("'a\"b\\c'");
    expect(shownIdInSingleQuotes('a\u202eb')).toBe("'a\\u202eb'");
  });
});

describe('shownName', () => {
  test('a name of up to 128 characters is shown whole, as printable shows it', () => {
    expect(SHOWN_NAME_LENGTH).toBe(128);
    expect(shownName('email')).toBe('email');
    expect(shownName('a\u001bb\u202ec')).toBe(printable('a\u001bb\u202ec'));
    expect(shownName('x'.repeat(128))).toBe('x'.repeat(128));
  });

  test('a longer name is cut after 128 characters and ends in three dots', () => {
    expect(shownName('x'.repeat(129))).toBe(`${'x'.repeat(128)}...`);
    expect(shownName('y'.repeat(10000))).toBe(`${'y'.repeat(128)}...`);
  });

  test('a character that is written out counts as what it is written as, and is never cut in two', () => {
    // a text direction control is written as the six characters \u202e
    expect(shownName(`${'x'.repeat(122)}\u202e`)).toBe(
      `${'x'.repeat(122)}\\u202e`
    );
    expect(shownName(`${'x'.repeat(123)}\u202e`)).toBe(
      `${'x'.repeat(123)}...`
    );
    expect(shownName(`${'x'.repeat(200)}\u202e`)).not.toContain('\\u2');
  });

  test('a character beyond U+FFFF counts as the two units of a string that it is, and is never split', () => {
    const emoji = '\u{1F600}';
    expect(shownName(`${'x'.repeat(126)}${emoji}${emoji}`)).toBe(
      `${'x'.repeat(126)}${emoji}...`
    );
    expect(shownName(`${'x'.repeat(127)}${emoji}`)).toBe(
      `${'x'.repeat(127)}...`
    );
  });

  test('a value that is no text is written out, not an error', () => {
    expect(shownName(7)).toBe('7');
    expect(shownName(null)).toBe('null');
  });

  test('the length is a parameter', () => {
    expect(shownName('abcdef', 3)).toBe('abc...');
    expect(shownName('abc', 3)).toBe('abc');
  });
});
