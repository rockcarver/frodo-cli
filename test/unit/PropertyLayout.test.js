import { describe, expect, it, jest } from '@jest/globals';
import {
  displayWidth,
  neutralise,
  partsOfObject,
  renderDocument,
  renderProperties,
  wrapToWidth,
} from '../../src/utils/terminal/PropertyLayout';
import {
  EXPECTED,
  FINDING,
  findingParts,
  FLAT,
  NESTED,
} from './PropertyLayoutSamples.js';

/**
 * `src/utils/terminal/PropertyLayout.ts`: one layout for "a set of properties
 * or an object". The tests are the contract of the text it prints: the three
 * samples of the research byte for byte, every rule of the layout, one test
 * for each class of hostile input and a property test for the one promise that
 * matters most (nothing a value says is lost).
 */

const ESC = String.fromCharCode(27);
const COLOUR = /\u001b\[[0-9;]*m/g;
const strip = (text) => text.replace(COLOUR, '');
const paint = {
  heading: (text) => `${ESC}[1;94m${text}${ESC}[0m`,
  muted: (text) => `${ESC}[90m${text}${ESC}[39m`,
};
const lines = (text) => text.split('\n');
const widest = (text) => Math.max(...lines(text).map(displayWidth));

describe('the samples of the research, at width 80, width 120 and with no width', () => {
  const samples = {
    a: (options) => renderDocument([{ block: FLAT }], options),
    bProps: (options) => renderProperties(NESTED, options),
    bParts: (options) => renderDocument(partsOfObject(NESTED), options),
    c: (options) => renderDocument(findingParts(), options),
  };
  const widths = [
    ['80', 80],
    ['120', 120],
    ['pipe', undefined],
  ];

  for (const [name, render] of Object.entries(samples)) {
    for (const [label, width] of widths) {
      it(`sample ${name} at ${label} prints exactly the expected text`, () => {
        expect(render({ width })).toBe(EXPECTED[`${name}${label}`]);
      });

      it(`sample ${name} at ${label} prints the same text twice`, () => {
        expect(render({ width })).toBe(render({ width }));
      });

      it(`sample ${name} at ${label} has the same layout with colour: only the codes differ`, () => {
        const coloured = render({ width, paint });
        expect(coloured).toContain(ESC);
        expect(strip(coloured)).toBe(EXPECTED[`${name}${label}`]);
        expect(strip(render({ width }))).toBe(render({ width }));
      });
    }
  }

  it('keeps every line one column short of the terminal, except a word that is wider than its column', () => {
    for (const name of ['a', 'bProps', 'bParts', 'c']) {
      for (const width of [80, 120]) {
        for (const line of lines(EXPECTED[`${name}${width}`])) {
          if (displayWidth(line) <= width - 1) continue;
          // the one line that runs past the edge holds a URL that is kept whole
          expect(line).toContain('https://');
          expect(
            line.split(' ').filter((word) => word.includes('https://'))
          ).toHaveLength(1);
        }
      }
    }
    expect(widest(EXPECTED.c80)).toBeLessThanOrEqual(79);
    expect(widest(EXPECTED.a120)).toBeLessThanOrEqual(119);
  });

  it('keeps a URL whole on a line of its own where the research cut it at the column', () => {
    const url = NESTED.metadataUrl;
    for (const width of [80, 120]) {
      const out = EXPECTED[`bParts${width}`];
      expect(lines(out).some((line) => line.endsWith(`│${url}`))).toBe(true);
    }
  });

  it('prints one line per value with no width, whatever its length', () => {
    const out = EXPECTED.cpipe;
    expect(lines(out).some((line) => line.includes(FINDING.explanation))).toBe(
      true
    );
  });
});

describe('the rules of a block', () => {
  it('shows false, 0, NaN and the digits of a big integer, and an empty cell for null, undefined and an empty string', () => {
    const rows = {
      no: false,
      zero: 0,
      nan: NaN,
      negative: -0,
      big: 10n,
      empty: '',
      nothing: null,
      missing: undefined,
      text: 'a',
    };
    expect(renderProperties(rows)).toBe(
      [
        'no      │false',
        'zero    │0',
        'nan     │NaN',
        'negative│0',
        'big     │10',
        'empty   │',
        'nothing │',
        'missing │',
        'text    │a',
      ].join('\n')
    );
  });

  it('leaves out the rows of empty values with empty: omit, and a group that has only empty values', () => {
    const rows = {
      no: false,
      empty: '',
      nothing: null,
      group: { a: null, b: '' },
      list: [],
      text: 'a',
    };
    expect(renderProperties(rows, { empty: 'omit' })).toBe(
      ['no  │false', 'text│a'].join('\n')
    );
  });

  it('keeps the line breaks of a text (LF and CRLF), writes a lone CR out as in a heading, and strips the trailing blanks', () => {
    expect(renderProperties({ a: 'one\r\ntwo  \nthree\rfour\n\nsix' })).toBe(
      ['a│one', ' │two', ' │three\\x0dfour', ' │', ' │six'].join('\n')
    );
    // the same character reads the same in a heading, a label, a row, a text and an item
    expect(
      renderDocument([
        { heading: 'h\rh' },
        { block: { 'l\rl': 'v\rv' } },
        { section: 's', text: 't\rt' },
        { section: 'i', items: ['i\ri'] },
      ])
    ).toBe(
      [
        'h\\x0dh',
        'l\\x0dl│v\\x0dv',
        '',
        's',
        '  t\\x0dt',
        '',
        'i',
        '  i\\x0di',
      ].join('\n')
    );
  });

  it('turns a tab into a space', () => {
    expect(renderProperties({ a: 'x\ty' })).toBe('a│x y');
  });

  it('prints a list of scalars one line per item with the label on the first line', () => {
    expect(
      renderProperties({
        list: ['x', 'y'],
        none: [],
        gap: ['a', null, 'b'],
        k: 1,
      })
    ).toBe(
      ['list│x', '    │y', 'none│', 'gap │a', '    │', '    │b', 'k   │1'].join(
        '\n'
      )
    );
  });

  it('prints scalars first, then each nested object as a group after a blank line, labels indented two columns a level', () => {
    expect(
      renderProperties({ group: { x: 1, deep: { y: 2 } }, top: 'a' })
    ).toBe(
      ['top   │a', '', 'group │', '  x   │1', '  deep│', '    y │2'].join('\n')
    );
  });

  it('prints an array of objects as one group per element, headed with the label and the number', () => {
    expect(renderProperties({ items: [{ n: 1 }, { n: 2 }] })).toBe(
      ['items 1│', '  n    │1', '', 'items 2│', '  n    │2'].join('\n')
    );
  });

  it('numbers the elements of an array that mixes scalars and objects by position', () => {
    expect(renderProperties({ m: ['s', { a: 1 }] })).toBe(
      ['m 1│s', '', 'm 2│', '  a│1'].join('\n')
    );
  });

  it('prints an empty object, and an object of empty objects, as nothing: not even a heading', () => {
    expect(renderProperties({ a: {} })).toBe('');
    expect(renderProperties({ a: {}, b: { c: {} }, d: [{}], e: [] })).toBe(
      'e│'
    );
    expect(renderDocument([{ heading: 'H' }, { section: 'S', rows: {} }])).toBe(
      'H'
    );
  });

  it('prints a date as ISO text, an invalid date as such, a function and a symbol as a word', () => {
    expect(
      renderProperties({
        at: new Date(Date.UTC(2026, 11, 18, 10, 30)),
        bad: new Date(NaN),
        fn: () => 1,
        sym: Symbol('s'),
      })
    ).toBe(
      [
        'at │2026-12-18T10:30:00.000Z',
        'bad│Invalid Date',
        'fn │[function]',
        'sym│Symbol(s)',
      ].join('\n')
    );
  });

  it('takes a list of pairs as rows: order and repeated labels are kept, and a label may be any value', () => {
    const rows = [
      ['b', 1],
      ['a', 2],
      ['a', 3],
      [7, 'n'],
      [Symbol('x'), 's'],
      [null, 'z'],
    ];
    expect(renderProperties(rows)).toBe(
      [
        'b        │1',
        'a        │2',
        'a        │3',
        '7        │n',
        'Symbol(x)│s',
        'null     │z',
      ].join('\n')
    );
  });

  it('numbers the elements of a list of lists, each one a row of its own', () => {
    expect(renderProperties({ grid: [[1, 2], [3]] })).toBe(
      ['grid 1│1', '      │2', 'grid 2│3'].join('\n')
    );
  });
});

describe('the rules of a document', () => {
  it('separates the parts with a blank line, and one label column serves all blocks', () => {
    const doc = [
      { heading: 'Title' },
      { block: { a: 1 } },
      { block: { bb: 2 } },
      { section: 'Sec', text: 'hello' },
      { section: 'List', items: ['one', 'two'] },
    ];
    expect(renderDocument(doc)).toBe(
      [
        'Title',
        'a │1',
        '',
        'bb│2',
        '',
        'Sec',
        '  hello',
        '',
        'List',
        '  one',
        '  two',
      ].join('\n')
    );
  });

  it('puts a blank line between a heading and a section, but none between a heading and a block', () => {
    expect(
      renderDocument([{ heading: 'H' }, { section: 'S', text: 't' }])
    ).toBe('H\n\nS\n  t');
    expect(renderDocument([{ heading: 'H' }, { block: { a: 1 } }])).toBe(
      'H\na│1'
    );
  });

  it('has no leading or trailing blank line and no trailing blanks, and prints nothing for nothing', () => {
    expect(renderDocument([])).toBe('');
    expect(
      renderDocument([
        { block: {} },
        { section: 'S', text: '' },
        { section: 'T', items: [] },
      ])
    ).toBe('');
    const out = renderDocument(findingParts(), { width: 80 });
    expect(out.startsWith('\n') || out.endsWith('\n')).toBe(false);
    for (const line of lines(out)) expect(line).toBe(line.replace(/ +$/, ''));
  });

  it('prints the paragraph of a section indented two columns, keeps its line breaks and wraps it', () => {
    const out = renderDocument(
      [
        {
          section: 'Why',
          text: 'one two three\n\nfour five six seven eight nine ten',
        },
      ],
      { width: 20 }
    );
    expect(out).toBe(
      [
        'Why',
        '  one two three',
        '',
        '  four five six',
        '  seven eight nine',
        '  ten',
      ].join('\n')
    );
  });

  it('prints the items of a list on their own lines, the continuation of an item indented two more', () => {
    const out = renderDocument(
      [
        {
          section: 'L',
          items: [
            'one two three four five six seven eight nine ten eleven twelve',
            'u',
          ],
        },
      ],
      { width: 30 }
    );
    expect(out).toBe(
      [
        'L',
        '  one two three four five',
        '    six seven eight nine ten',
        '    eleven twelve',
        '  u',
      ].join('\n')
    );
  });

  it('takes the rows of a section as pairs as well', () => {
    expect(renderDocument([{ section: 'S', rows: [['k', 'v']] }])).toBe(
      'S\nk│v'
    );
  });

  it('wraps a heading at the width and keeps a long word of it whole', () => {
    const out = renderDocument(
      [{ heading: 'SEC-0001: a title that is long enough to wrap' }],
      { width: 20 }
    );
    expect(out).toBe(
      ['SEC-0001: a title', 'that is long enough', 'to wrap'].join('\n')
    );
  });

  it('skips a part of the wrong shape and any value that is no document', () => {
    for (const bad of [undefined, null, 'x', 5, {}, { 0: { heading: 'x' } }]) {
      expect(renderDocument(bad)).toBe('');
    }
    expect(
      renderDocument([
        null,
        1,
        'x',
        {},
        { foo: 1 },
        { heading: 5 },
        [],
        { section: 'S' },
        { block: 5 },
      ])
    ).toBe('');
    expect(renderDocument([null, { heading: 'ok' }])).toBe('ok');
  });
});

describe('width', () => {
  it('shares one label column, as wide as the longest label with its indent', () => {
    const out = renderDocument(findingParts(), { width: 80 });
    const bars = lines(out)
      .filter((line) => line.includes('│'))
      .map((line) => line.indexOf('│'));
    expect(new Set(bars)).toEqual(new Set([16]));
  });

  it('caps the label column at 40% of the width and wraps a longer label inside it, breaking a word that is wider than the column', () => {
    const rows = {
      'accountlockout.loginFailureLockoutMode': 'off',
      short: 'x',
    };
    expect(renderProperties(rows, { width: 80 })).toBe(
      [
        'accountlockout.loginFailureLocko│off',
        `${'utMode'.padEnd(32)}│`,
        `${'short'.padEnd(32)}│x`,
      ].join('\n')
    );
    expect(renderProperties(rows)).toBe(
      [
        'accountlockout.loginFailureLockoutMode│off',
        `${'short'.padEnd(38)}│x`,
      ].join('\n')
    );
  });

  it('wraps a label of several words at its spaces', () => {
    const out = renderProperties(
      { 'first second third fourth fifth sixth': 'v' },
      { width: 40 }
    );
    expect(out).toBe(
      [
        `${'first second'.padEnd(16)}│v`,
        `${'third fourth'.padEnd(16)}│`,
        `${'fifth sixth'.padEnd(16)}│`,
      ].join('\n')
    );
  });

  it('keeps a word that is wider than the value column whole, on a line of its own', () => {
    const url =
      'https://example.org/a/very/long/path/that/does/not/fit/in/the/column/at/all/ok';
    expect(renderProperties({ url: `see ${url} now` }, { width: 40 })).toBe(
      ['url│see', `   │${url}`, '   │now'].join('\n')
    );
    expect(renderProperties({ url }, { width: 40 })).toBe(`url│${url}`);
  });

  it('breaks no word of a value and no grapheme of a label, and never ends a line with an ellipsis', () => {
    const word = 'x'.repeat(300);
    const out = renderProperties({ [word]: word }, { width: 60 });
    expect(out).not.toContain('…');
    expect(out.replace(/[│\s]/g, '')).toBe(word + word);
  });

  it('treats a width that is no positive finite number as no width', () => {
    const plain = renderDocument(findingParts());
    for (const width of [
      undefined,
      NaN,
      0,
      -5,
      Infinity,
      '80',
      null,
      {},
      0.5,
    ]) {
      expect(renderDocument(findingParts(), { width })).toBe(plain);
    }
    expect(renderDocument(findingParts(), { width: 80.9 })).toBe(
      renderDocument(findingParts(), { width: 80 })
    );
  });

  it('leaves a line that fits as it is, with or without a width: spaces inside it, blanks before it', () => {
    expect(renderProperties({ a: 'x   y' })).toBe('a│x   y');
    expect(renderProperties({ a: 'x   y' }, { width: 40 })).toBe('a│x   y');
    const code = 'function f() {\n    return  a  +  1;\n}';
    expect(renderProperties({ a: code }, { width: 80 })).toBe(
      renderProperties({ a: code })
    );
    expect(renderProperties({ a: code }, { width: 80 })).toBe(
      ['a│function f() {', ' │    return  a  +  1;', ' │}'].join('\n')
    );
    expect(renderDocument([{ section: 'S', text: code }], { width: 80 })).toBe(
      renderDocument([{ section: 'S', text: code }])
    );
  });

  it('breaks a line that does not fit at its spaces: its runs of spaces and its leading blanks become single spaces', () => {
    expect(
      renderProperties({ a: '    aaaa   bbbb   cccc' }, { width: 16 })
    ).toBe(['a│aaaa bbbb', ' │cccc'].join('\n'));
    // the same line without a width is kept as it is
    expect(renderProperties({ a: '    aaaa   bbbb   cccc' })).toBe(
      'a│    aaaa   bbbb   cccc'
    );
  });

  it('leaves a line that fills its column exactly as it is, and breaks it one column more', () => {
    // width 13: the label column is 1 wide and the value column 10
    expect(renderProperties({ a: 'ab  cd  ef' }, { width: 13 })).toBe(
      'a│ab  cd  ef'
    );
    expect(renderProperties({ a: 'ab  cd  efg' }, { width: 13 })).toBe(
      'a│ab cd efg'
    );
    expect(renderProperties({ a: 'ab  cd  efghi' }, { width: 13 })).toBe(
      ['a│ab cd', ' │efghi'].join('\n')
    );
  });

  it('keeps a leading blank line of a value, and drops only the trailing ones', () => {
    expect(renderProperties({ k: '\nx' })).toBe('k│\n │x');
    expect(renderProperties({ k: '\nx\n\n' }, { width: 40 })).toBe('k│\n │x');
  });

  it('strips the spaces at the end of a line, with or without a width', () => {
    expect(renderProperties({ a: 'x   ' })).toBe('a│x');
    expect(renderProperties({ a: 'x   ' }, { width: 40 })).toBe('a│x');
  });

  it('takes no time for a long run of spaces in front of a letter (no regular expression with ` +$`)', () => {
    const value = `x${' '.repeat(200000)}y`;
    const started = Date.now();
    expect(renderProperties({ a: value })).toBe(`a│${value}`);
    expect(renderProperties({ a: value }, { width: 80 })).toBe('a│x y');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('keeps the label column readable at the deepest level of a nesting', () => {
    let deep = { leaf: 'v' };
    for (let i = 0; i < 6; i += 1) deep = { [`level${i}`]: deep };
    const out = renderProperties(deep, { width: 40 });
    expect(out).toContain('leaf');
    expect(lines(out).every((line) => line.includes('│'))).toBe(true);
    expect(new Set(lines(out).map((line) => line.indexOf('│'))).size).toBe(1);
  });
});

describe('wide characters', () => {
  it('measures what the terminal draws', () => {
    expect(displayWidth('')).toBe(0);
    expect(displayWidth('abc')).toBe(3);
    expect(displayWidth('日本語')).toBe(6);
    expect(displayWidth('ａｂ')).toBe(4); // full width letters
    expect(displayWidth('한글')).toBe(4);
    expect(displayWidth('😀')).toBe(2);
    expect(displayWidth('e\u0301')).toBe(1); // a letter and its accent
    expect(displayWidth('\u0301')).toBe(0);
    expect(displayWidth('👨\u200D👩\u200D👧')).toBe(2); // one family
    expect(displayWidth('🇩🇪')).toBe(2); // one flag
    expect(displayWidth('❤\uFE0F')).toBe(2);
    expect(displayWidth('a\u200Bb')).toBe(2); // a zero width space
  });

  it('aligns the bar by display width, in labels of any width', () => {
    const out = renderProperties({
      日本語: 'x',
      ab: 'y',
      '😀': 'z',
      'e\u0301': 'w',
    });
    expect(
      lines(out).map((line) => displayWidth(line.slice(0, line.indexOf('│'))))
    ).toEqual([6, 6, 6, 6]);
    expect(out).toBe(
      ['日本語│x', 'ab    │y', '😀    │z', 'e\u0301     │w'].join('\n')
    );
  });

  it('wraps values by display width, not by length', () => {
    // each word is four characters and eight columns wide: two of them never fit a column of ten
    const value = '日本語日 日本語日 日本語日';
    expect(renderProperties({ a: value }, { width: 12 })).toBe(
      ['a│日本語日', ' │日本語日', ' │日本語日'].join('\n')
    );
    // the same words in narrow letters share a line
    expect(renderProperties({ a: 'abcd abcd abcd' }, { width: 12 })).toBe(
      ['a│abcd abcd', ' │abcd'].join('\n')
    );
  });

  it('never splits an emoji or a letter with its accent when it breaks a label', () => {
    const label = '😀'.repeat(20);
    const out = renderProperties({ [label]: 'v' }, { width: 40 });
    expect(out.replace(/[│\s]|v/g, '')).toBe(label);
    for (const line of lines(out))
      expect(displayWidth(line.slice(0, line.indexOf('│')))).toBe(16);
  });
});

describe('what a value may not do to the terminal', () => {
  const NO_RAW_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

  it('prints control characters, escape sequences and C1 controls as \\xNN', () => {
    const out = renderProperties({
      a: `${ESC}[31mred${ESC}[0m\u0007\u0000\u007f\u0085end`,
    });
    expect(out).toBe('a│\\x1b[31mred\\x1b[0m\\x07\\x00\\x7f\\x85end');
    expect(NO_RAW_CONTROL.test(out)).toBe(false);
  });

  it('prints an escape sequence in a label, a heading, a section title, a paragraph and a list item as text', () => {
    const out = renderDocument([
      { heading: `${ESC}[2Jhead` },
      { block: { [`${ESC}[1mlabel`]: 'v' } },
      { section: `${ESC}[0msection`, text: `${ESC}]0;title\u0007text` },
      { section: 'list', items: [`${ESC}[31mitem`] },
    ]);
    expect(out).not.toContain(ESC);
    expect(NO_RAW_CONTROL.test(out.replace(/\n/g, ''))).toBe(false);
    expect(out).toContain('\\x1b[2Jhead');
    expect(out).toContain('\\x1b[1mlabel');
    expect(out).toContain('\\x1b]0;title\\x07text');
  });

  it('prints a line break inside a label as text, so that a label stays one line', () => {
    expect(renderProperties({ 'a\r\nb': 'v' })).toBe('a\\x0d\\x0ab│v');
    expect(renderProperties({ 'a\nb': 'v' })).toBe('a\\x0ab│v');
  });

  it('prints line and paragraph separators, zero width and bidi characters, the byte order mark and tags as \\u{...}', () => {
    expect(
      neutralise('a\u200Bb\u202Ec\u2066d\uFEFFe\u2028f\u2029g\u00ADh\u{E0041}')
    ).toBe(
      'a\\u{200b}b\\u{202e}c\\u{2066}d\\u{feff}e\\u{2028}f\\u{2029}g\\xadh\\u{e0041}'
    );
    expect(neutralise('\u200Ex\u061Cy\u2069')).toBe(
      '\\u{200e}x\\u{61c}y\\u{2069}'
    );
    expect(renderProperties({ a: 'x\u202Ey' })).toBe('a│x\\u{202e}y');
    expect(renderProperties({ 'x\u200Dy': 'v' })).toBe('x\\u{200d}y│v');
  });

  it('prints a lone surrogate as text', () => {
    expect(neutralise('a\ud800b')).toBe('a\\u{d800}b');
  });

  it('keeps what is only unusual: accents, combining marks, an emoji with a joiner, a skin tone, a selector', () => {
    for (const text of [
      'e\u0301',
      '👨\u200D👩\u200D👧',
      '👍🏽',
      '❤\uFE0F',
      '日本語',
      'ñ',
      '\u00A0',
    ]) {
      expect(neutralise(text)).toBe(text);
    }
    expect(neutralise('a\u200Db')).toBe('a\\u{200d}b'); // a joiner between letters is invisible, so it is shown
  });

  it('neutralises the JSON of a value too', () => {
    expect(renderProperties({ a: { 'k\u202E': 1 } }, { maxDepth: 0 })).toBe(
      'a│{"k\\u{202e}": 1}'
    );
  });

  it('wraps a neutralised text by what is printed, so an escape never spills over a line', () => {
    const out = renderProperties(
      { a: `${ESC}${ESC}${ESC}${ESC}${ESC}${ESC} x` },
      { width: 14 }
    );
    expect(out).toBe(['a│\\x1b\\x1b\\x1b\\x1b\\x1b\\x1b', ' │x'].join('\n'));
  });
});

describe('hostile input', () => {
  it('reads a __proto__ key from JSON.parse as a normal key and changes nothing', () => {
    const parsed = JSON.parse('{"__proto__": {"polluted": 1}, "a": 2}');
    expect(renderProperties(parsed)).toBe(
      ['a        │2', '', '__proto__│', '  polluted│1']
        .join('\n')
        .replace('a        │', 'a         │')
        .replace('__proto__│', '__proto__ │')
    );
    expect({}.polluted).toBeUndefined();
    expect(Object.prototype.polluted).toBeUndefined();
  });

  it('keeps a __proto__ key as a section and a row in partsOfObject, and in a pair', () => {
    const parsed = JSON.parse(
      '{"__proto__": {"x": 1}, "y": {"__proto__": "z"}}'
    );
    const parts = partsOfObject(parsed);
    expect(parts.map((part) => part.section)).toEqual(['__proto__', 'y']);
    const out = renderDocument(parts);
    expect(out).toBe(
      ['__proto__', 'x        │1', '', 'y', '__proto__│z'].join('\n')
    );
    expect(renderProperties([['__proto__', 'v']])).toBe('__proto__│v');
  });

  it('reads own properties only: nothing inherited is printed', () => {
    class Base {
      get hidden() {
        return 'inherited getter';
      }
    }
    const object = Object.assign(new Base(), { own: 'x' });
    Object.getPrototypeOf(object).inheritedField = 'inherited field';
    const viaCreate = Object.assign(Object.create({ inherited: 'no' }), {
      own: 'y',
    });
    expect(renderProperties(object)).toBe('own│x');
    expect(renderProperties(viaCreate)).toBe('own│y');
    expect(renderProperties({ a: viaCreate })).toBe(
      ['a    │', '  own│y'].join('\n')
    );
    // a part reads its own heading, block and section only
    const inheriting = Object.assign(
      Object.create({ heading: 'inherited', section: 'inherited' }),
      { block: { a: 1 } }
    );
    expect(renderDocument([inheriting])).toBe('a│1');
    expect(renderDocument([Object.create({ heading: 'inherited' })])).toBe('');
    delete Object.getPrototypeOf(object).inheritedField;
  });

  it('prints a cycle as [circular] and stops: through an object, a list, or both', () => {
    const loop = { name: 'n' };
    loop.self = loop;
    expect(renderProperties(loop)).toBe(
      ['name│n', 'self│[circular]'].join('\n')
    );
    const inner = { name: 'n', outer: null };
    inner.outer = { name: 'o', inner };
    expect(renderProperties(inner)).toBe(
      ['name   │n', '', 'outer  │', '  name │o', '  inner│[circular]'].join(
        '\n'
      )
    );
    const list = [{}];
    list.push(list);
    expect(renderProperties({ list })).toContain('[circular]');
    const parent = { child: [] };
    parent.child.push(parent);
    expect(renderProperties(parent)).toContain('[circular]');
    expect(renderDocument(partsOfObject(loop))).toContain('[circular]');
    const twin = { a: 1 };
    // the same object twice is no cycle
    expect(renderProperties({ x: twin, y: twin })).toBe(
      ['x  │', '  a│1', '', 'y  │', '  a│1'].join('\n')
    );
  });

  it('prints the rest of a structure that is deeper than maxDepth as one JSON value, wrapped, never as an ellipsis', () => {
    expect(renderProperties({ a: { b: { c: 1 } } }, { maxDepth: 1 })).toBe(
      ['a  │', '  b│{"c": 1}'].join('\n')
    );
    expect(renderProperties({ a: { b: 1 } }, { maxDepth: 0 })).toBe(
      'a│{"b": 1}'
    );
    let deep = { end: 'e' };
    for (let i = 0; i < 12; i += 1) deep = { n: deep };
    const out = renderProperties(deep);
    expect(lines(out).filter((line) => /^ *n *│$/.test(line))).toHaveLength(8);
    expect(out).toContain('n│{"n": {"n": {"n": {"end": "e"}}}}');
    expect(out).not.toContain('…');
    const wrapped = renderProperties(
      { a: { b: { word: 'one two three four five six seven' } } },
      { maxDepth: 1, width: 24 }
    );
    expect(wrapped).toBe(
      [
        'a  │',
        '  b│{"word": "one two',
        '   │three four five six',
        '   │seven"}',
      ].join('\n')
    );
  });

  it('wraps the JSON of the rest of a structure at its commas and colons, and keeps the text of its strings', () => {
    const value = {
      a: {
        b: {
          c: 'one',
          d: [1, 2, 3],
          e: { f: 'x', g: null },
          h: true,
          i: 'two words',
        },
      },
    };
    const out = renderProperties(value, { width: 30, maxDepth: 1 });
    expect(out).toBe(
      [
        'a  │',
        '  b│{"c": "one", "d": [1, 2,',
        '   │3], "e": {"f": "x", "g":',
        '   │null}, "h": true, "i":',
        '   │"two words"}',
      ].join('\n')
    );
    for (const line of lines(out)) {
      expect(displayWidth(line)).toBeLessThanOrEqual(29);
    }
    // a comma or a colon inside a string gets no space
    expect(
      renderProperties({ a: { b: ['x,y', 'p:q "z"'] } }, { maxDepth: 1 })
    ).toBe(['a  │', '  b│x,y', '   │p:q "z"'].join('\n'));
    expect(
      renderProperties({ a: { b: [{ c: 'x,y' }, 'p:q'] } }, { maxDepth: 0 })
    ).toBe('a│{"b": [{"c": "x,y"}, "p:q"]}');
    // an escaped quote does not end the string
    expect(
      renderProperties(
        { a: { b: 'say "hi, there": ok, yes' } },
        { maxDepth: 0 }
      )
    ).toBe('a│{"b": "say \\"hi, there\\": ok, yes"}');
  });

  it('survives a nesting of a hundred thousand levels, in objects and in arrays', () => {
    let nested = {};
    let cursor = nested;
    for (let i = 0; i < 100000; i += 1) {
      cursor.n = {};
      cursor = cursor.n;
    }
    expect(() => renderProperties(nested)).not.toThrow();
    let lists = [];
    cursor = lists;
    for (let i = 0; i < 100000; i += 1) {
      const next = [{ v: 1 }];
      cursor.push(next);
      cursor = next;
    }
    expect(() => renderProperties({ lists })).not.toThrow();
    expect(() =>
      renderDocument(partsOfObject({ nested, lists }))
    ).not.toThrow();
  });

  it('prints a property whose getter throws as [cannot be shown] and still prints the others', () => {
    const object = { before: 1 };
    Object.defineProperty(object, 'bad', {
      enumerable: true,
      get() {
        throw new Error('boom');
      },
    });
    object.after = 2;
    expect(renderProperties(object)).toBe(
      ['before│1', 'bad   │[cannot be shown]', 'after │2'].join('\n')
    );
    expect(renderProperties({ list: [1, 2] })).toBe('list│1\n    │2');
    const throwing = [1];
    Object.defineProperty(throwing, 1, {
      enumerable: true,
      get() {
        throw new Error('boom');
      },
    });
    expect(renderProperties({ throwing })).toBe(
      'throwing│1\n        │[cannot be shown]'
    );
  });

  it('prints a revoked Proxy as [cannot be shown], and as nothing where rows or a part were expected', () => {
    const revoked = () => {
      const { proxy, revoke } = Proxy.revocable({ a: 1 }, {});
      revoke();
      return proxy;
    };
    expect(renderProperties({ p: revoked(), q: 1 })).toBe(
      'p│[cannot be shown]\nq│1'
    );
    expect(renderProperties({ list: [revoked(), 'x'] })).toBe(
      'list│[cannot be shown]\n    │x'
    );
    expect(renderProperties(revoked())).toBe('');
    expect(renderDocument([revoked(), { heading: 'ok' }])).toBe('ok');
    expect(renderDocument(revoked())).toBe('');
    expect(
      renderDocument([{ block: revoked() }, { section: 'S', rows: revoked() }])
    ).toBe('');
    expect(
      renderDocument([{ heading: 'ok' }], {
        paint: revoked(),
        width: revoked(),
        empty: revoked(),
        maxDepth: revoked(),
      })
    ).toBe('ok');
    expect(partsOfObject(revoked())).toEqual([]);
    expect(
      renderDocument(
        partsOfObject({ p: revoked(), o: { a: 1 }, l: [revoked(), { b: 2 }] })
      )
    ).toBe(
      [
        'p  │[cannot be shown]',
        'l 1│[cannot be shown]',
        '',
        'o',
        'a  │1',
        '',
        'l 2',
        'b  │2',
      ].join('\n')
    );
  });

  it('prints a sparse array by what it holds, and a huge empty one at once', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(renderProperties({ a: ['x', , 'z'] })).toBe('a│x\n │z');
    // eslint-disable-next-line no-sparse-arrays
    expect(renderProperties({ a: [{ n: 1 }, , { n: 3 }] })).toBe(
      ['a 1│', '  n│1', '', 'a 3│', '  n│3'].join('\n')
    );
    const started = Date.now();
    expect(renderProperties({ a: new Array(1e9) })).toBe('a│');
    expect(renderProperties({ a: new Array(1e9) }, { empty: 'omit' })).toBe('');
    expect(Date.now() - started).toBeLessThan(2000);
    // eslint-disable-next-line no-sparse-arrays
    expect(renderDocument([, { heading: 'ok' }, ,])).toBe('ok');
    expect(
      renderProperties(
        Object.assign(['x'], { extra: 'not an element' }).concat([])
      )
    ).toBe('');
  });

  it('prints a value that JSON.stringify rejects as [cannot be shown]: a BigInt, a cycle, a toJSON that throws', () => {
    expect(renderProperties({ a: { b: 1n } }, { maxDepth: 0 })).toBe(
      'a│[cannot be shown]'
    );
    const loop = {};
    loop.me = loop;
    expect(renderProperties({ a: { loop } }, { maxDepth: 0 })).toBe(
      'a│[cannot be shown]'
    );
    const throwing = {
      toJSON() {
        throw new Error('no');
      },
    };
    expect(renderProperties({ a: throwing }, { maxDepth: 0 })).toBe(
      'a│[cannot be shown]'
    );
    expect(
      renderProperties({ a: { toJSON: () => undefined } }, { maxDepth: 0 })
    ).toBe('a│[cannot be shown]');
  });

  it('prints properties whose keys are numbers as their text, ignores symbol keys, and takes any label of a pair', () => {
    expect(renderProperties({ 2: 'b', 1: 'a', [Symbol('hidden')]: 'x' })).toBe(
      '1│a\n2│b'
    );
    const throwingLabel = {
      toString() {
        throw new Error('no');
      },
    };
    expect(
      renderProperties([
        [throwingLabel, 'v'],
        [{}, 'w'],
        [undefined, 'u'],
      ])
    ).toBe(
      [
        `${' '.repeat(15)}│v`,
        '[object Object]│w',
        `${'undefined'.padEnd(15)}│u`,
      ].join('\n')
    );
  });

  it('lays out a text of millions of characters without losing one, and a word of five million characters whole', () => {
    const started = Date.now();
    const words = 'ab '.repeat(1e6);
    const out = renderProperties({ a: words }, { width: 80 });
    expect(out.replace(/[│\s]|^a/gm, '')).toHaveLength(2e6);
    const token = 'x'.repeat(5e6);
    const single = renderProperties({ a: token }, { width: 80 });
    expect(single).toBe(`a│${token}`);
    expect(
      renderDocument([{ section: 'S', text: token }, { heading: token }], {
        width: 80,
      })
    ).toContain(token);
    expect(Date.now() - started).toBeLessThan(10000);
  });

  it('prints an empty label as an empty label, and a document of empty labels', () => {
    expect(renderProperties({ '': 'x', a: 'y' })).toBe(' │x\na│y');
    expect(renderProperties({ '': 'x' })).toBe('│x');
    expect(renderProperties({ '': { '': 'x' } })).toBe('  │\n  │x');
  });

  it('prints a label that is longer than the cap inside the cap, whatever the width', () => {
    const label = 'long label '.repeat(8).trim();
    const out = renderProperties({ [label]: 'v', k: 'w' }, { width: 50 });
    expect(new Set(lines(out).map((line) => line.indexOf('│'))).size).toBe(1);
    expect(lines(out)[0].indexOf('│')).toBe(20);
    // the label comes back whole once the values (v, w) and the label of the second row (k) are taken out
    expect(out.replace(/[│\svkw]/g, '')).toBe(label.replace(/\s/g, ''));
  });

  it('never throws, whatever it is given', () => {
    const things = [
      undefined,
      null,
      0,
      1,
      NaN,
      10n,
      '',
      'text',
      true,
      Symbol('s'),
      () => 1,
      [],
      [[]],
      {},
      new Date(NaN),
      /re/,
      new Map([[1, 2]]),
      new Set([1]),
      new Error('e'),
      Buffer.from('ab'),
      new Uint8Array(3),
      Promise.resolve(1),
      Object.create(null),
      new (class X {})(),
    ];
    for (const thing of things) {
      expect(() => renderDocument(thing)).not.toThrow();
      expect(() =>
        renderDocument(
          [
            thing,
            { block: thing },
            { section: 's', rows: thing },
            { section: thing, text: thing },
            { heading: thing },
            { section: 't', items: [thing] },
          ],
          { width: 40 }
        )
      ).not.toThrow();
      expect(() => renderProperties(thing, { width: 40 })).not.toThrow();
      expect(() =>
        renderProperties(
          { thing, list: [thing, { thing }] },
          { width: 40, empty: 'omit' }
        )
      ).not.toThrow();
      expect(() => partsOfObject(thing)).not.toThrow();
      expect(() =>
        renderDocument(partsOfObject({ thing, list: [thing, { thing }] }))
      ).not.toThrow();
    }
  });
});

describe('partsOfObject', () => {
  it('puts the scalars into one block, and each nested object into a section headed with its key', () => {
    expect(
      partsOfObject({
        a: 1,
        b: 'x',
        c: { d: 2 },
        list: ['p', 'q'],
        e: { f: 3 },
      })
    ).toEqual([
      {
        block: [
          ['a', 1],
          ['b', 'x'],
          ['list', ['p', 'q']],
        ],
      },
      { section: 'c', rows: { d: 2 } },
      { section: 'e', rows: { f: 3 } },
    ]);
  });

  it('makes one section for each element of an array of objects, headed key 1, key 2', () => {
    expect(partsOfObject({ maps: [{ k: 1 }, { k: 2 }] })).toEqual([
      { section: 'maps 1', rows: { k: 1 } },
      { section: 'maps 2', rows: { k: 2 } },
    ]);
  });

  it('gives no part for an empty object, an object without own properties, and anything that is no object', () => {
    expect(partsOfObject({})).toEqual([]);
    expect(partsOfObject({ a: {}, b: [{}] })).toEqual([]);
    for (const thing of [null, undefined, 'x', 5, true, () => 1])
      expect(partsOfObject(thing)).toEqual([]);
  });

  it('leaves a document alone: a list of parts is never wrapped again', () => {
    const parts = findingParts();
    expect(partsOfObject(parts)).toBe(parts);
    expect(partsOfObject(partsOfObject(NESTED))).toEqual(partsOfObject(NESTED));
    expect(renderDocument(partsOfObject(parts), { width: 80 })).toBe(
      EXPECTED.c80
    );
    expect(partsOfObject([{ heading: 'a' }, { notAPart: 1 }])).not.toEqual([
      { heading: 'a' },
      { notAPart: 1 },
    ]);
    expect(partsOfObject([])).toEqual([]);
  });

  it('shows a list that is no document by position', () => {
    expect(renderDocument(partsOfObject(['a', { k: 1 }]))).toBe(
      ['1│a', '', '2', 'k│1'].join('\n')
    );
  });

  it('puts the scalars of a list that mixes scalars and objects into the block', () => {
    expect(partsOfObject({ m: ['s', { a: 1 }, ['x']] })).toEqual([
      {
        block: [
          ['m 1', 's'],
          ['m 3', ['x']],
        ],
      },
      { section: 'm 2', rows: { a: 1 } },
    ]);
  });

  it('prints like the samples of the research', () => {
    expect(renderDocument(partsOfObject(NESTED), { width: 80 })).toBe(
      EXPECTED.bParts80
    );
  });
});

describe('edges of the document', () => {
  it('prints nothing for a heading with no text, and no heading line for a section with no title', () => {
    expect(renderDocument([{ heading: '' }, { block: { a: 1 } }])).toBe('a│1');
    expect(
      renderDocument([{ heading: 'H' }, { heading: '' }, { block: { a: 1 } }])
    ).toBe('H\na│1');
    expect(renderDocument([{ section: '', text: 'x' }])).toBe('  x');
    expect(renderDocument([{ section: '', rows: { a: 1 } }])).toBe('a│1');
  });

  it('leaves an empty item out of a list, and a list of nothing but empty items prints nothing', () => {
    expect(
      renderDocument([{ section: 'L', items: ['a', '', null, undefined, 'b'] }])
    ).toBe('L\n  a\n  b');
    expect(renderDocument([{ section: 'L', items: ['', null] }])).toBe('');
    expect(
      renderDocument([{ section: 'L', items: [{ k: 1 }, 2, true, 0] }])
    ).toBe('L\n  {"k": 1}\n  2\n  true\n  0');
  });

  it('reads only the elements of an array, not its other properties or an index that is not canonical', () => {
    expect(
      renderProperties({
        a: Object.assign(['x'], { extra: 'no', '01': 'no', '-1': 'no' }),
      })
    ).toBe('a│x');
  });

  it('prints the text of a colour function that throws as it is, and uses the theme for a value that is no function', () => {
    const throwing = () => {
      throw new Error('no colour');
    };
    expect(
      renderDocument([{ heading: 'H' }, { block: { a: 1 } }], {
        paint: { heading: throwing, muted: throwing },
      })
    ).toBe('H\na│1');
    expect(
      renderDocument([{ heading: 'H' }, { block: { a: 1 } }], {
        paint: { heading: 'red', muted: 5 },
      })
    ).toBe('H\na│1');
    expect(
      renderDocument([{ heading: 'H' }], {
        paint: { heading: () => undefined },
      })
    ).toBe('undefined');
  });

  it('keeps the label column at least fourteen wide, however narrow the terminal', () => {
    const out = renderProperties(
      { 'fourteen chars': 'v', 'a longer label too': 'w' },
      { width: 20 }
    );
    expect(new Set(lines(out).map((line) => line.indexOf('│')))).toEqual(
      new Set([14])
    );
    expect(out).toBe(
      ['fourteen chars│v', 'a longer label│w', 'too           │'].join('\n')
    );
  });

  it('cuts no word of the labels that the commands have today, at 20 and 30 columns: Configuration and Preconditions are 13 characters', () => {
    for (const width of [20, 30]) {
      const out = renderProperties(
        { 'Configuration source': 'oauth2-clients', Preconditions: 'confirm' },
        { width }
      );
      expect(out).toBe(
        [
          'Configuration │oauth2-clients',
          'source        │',
          'Preconditions │confirm',
        ].join('\n')
      );
    }
  });

  it('leaves room for a readable label at the deepest level of a nesting', () => {
    let deep = { leaf: 'v' };
    for (let i = 0; i < 8; i += 1) deep = { abcdefgh: deep };
    const out = renderProperties(deep, { width: 40 });
    expect(lines(out).filter((line) => line.includes('abcdefgh'))).toHaveLength(
      8
    );
    expect(out).toContain('leaf');
  });

  it('prints a list that holds objects as JSON at the depth limit, like an object', () => {
    expect(renderProperties({ a: [{ b: 1 }, 'x'] }, { maxDepth: 0 })).toBe(
      'a│[{"b": 1}, "x"]'
    );
    expect(renderProperties({ a: [{ b: 1 }, 'x'] }, { maxDepth: 1 })).toBe(
      ['a 1│', '  b│1', 'a 2│x'].join('\n')
    );
  });

  it('keeps the bar in one column when the label of a nested row is wrapped', () => {
    const out = renderProperties(
      { g: { 'abcdefghijklmno pqr': 'v' } },
      { width: 40 }
    );
    expect(new Set(lines(out).map((line) => line.indexOf('│')))).toEqual(
      new Set([16])
    );
    expect(out.replace(/[│\sv]/g, '')).toBe('gabcdefghijklmnopqr');
  });

  it('prints no blank line at the start or the end of a text, none for a heading of blanks, and no bar-only line for a value that ends in a line break', () => {
    expect(renderDocument([{ section: 'S', text: 'para\n\n' }])).toBe(
      'S\n  para'
    );
    expect(
      renderDocument([{ section: 'S', text: '\n\n  para\nmore\n \n' }])
    ).toBe('S\n    para\n  more');
    expect(
      renderDocument([{ heading: '   ' }, { section: 'S', rows: { a: 1 } }])
    ).toBe('S\na│1');
    expect(renderProperties({ k: 'x\n' })).toBe('k│x');
    expect(renderProperties({ k: '   ' })).toBe('k│');
    expect(renderProperties({ k: ' \n \n' }, { width: 40 })).toBe('k│');
    expect(renderProperties({ k: 'x\n\n  \n' }, { width: 40 })).toBe('k│x');
    expect(renderProperties({ k: 'x\n\ny' })).toBe('k│x\n │\n │y');
    expect(renderDocument([{ section: 'L', items: ['a\n', 'b'] }])).toBe(
      'L\n  a\n  b'
    );
    // an item of nothing but blanks is no item
    expect(
      renderDocument([{ section: 'L', items: ['a', ' ', '\n', '  \n ', 'b'] }])
    ).toBe('L\n  a\n  b');
    expect(renderDocument([{ section: 'L', items: [' ', '\n'] }])).toBe('');
  });

  it('keeps a label column of at least 14 and a value column of at least 10 columns, so that a row is never narrower than that', () => {
    expect(
      renderProperties({ 'fourteen chars': 'ab cd ef gh ij' }, { width: 20 })
    ).toBe(['fourteen chars│ab cd ef', '              │gh ij'].join('\n'));
    expect(
      renderProperties({ 'fourteen chars': 'ab cd ef gh ij' }, { width: 20 })
    ).not.toContain('ab cd ef gh');
    // a line of exactly 10 columns fits the value column; of 11, it does not
    expect(
      renderProperties({ 'fourteen chars': 'abcd efghi jk' }, { width: 20 })
    ).toBe(['fourteen chars│abcd efghi', '              │jk'].join('\n'));
  });

  it('prints the same text at every width from 1 to 24: the floors decide, nothing is lost, no line is wider than 14 + bar + 10', () => {
    const pairs = { name: 'one two three', 'other label': 'four five' };
    const narrowest = renderProperties(pairs, { width: 1 });
    expect(narrowest).toBe(
      [
        'name       │one two',
        '           │three',
        'other label│four five',
      ].join('\n')
    );
    for (let width = 2; width <= 24; width += 1) {
      expect(renderProperties(pairs, { width })).toBe(narrowest);
    }
    // from 25 columns on, the value column grows with the width
    expect(renderProperties(pairs, { width: 40 })).toBe(
      ['name       │one two three', 'other label│four five'].join('\n')
    );
    for (const width of [1, 3, 8, 15, 23]) {
      const out = renderProperties(
        { 'a long label of words': 'one two three four five six seven' },
        { width }
      );
      expect(widest(out)).toBeLessThanOrEqual(14 + 1 + 10);
      const values = lines(out).map((line) =>
        line.slice(line.indexOf('│') + 1)
      );
      expect(values.join(' ')).toBe('one two three four five six seven');
    }
  });

  it('escapes a zero-width joiner next to a letter, on either side, and keeps it between two emoji', () => {
    expect(neutralise('\u{1F600}\u200Dx')).toBe('\u{1F600}\\u{200d}x');
    expect(neutralise('x\u200D\u{1F600}')).toBe('x\\u{200d}\u{1F600}');
    expect(neutralise('a\u200Db')).toBe('a\\u{200d}b');
    expect(neutralise('\u{1F468}\u200D\u{1F469}')).toBe(
      '\u{1F468}\u200D\u{1F469}'
    );
  });

  it('takes a list of data objects that have a text, rows or items key for data, not for parts of a document', () => {
    expect(renderDocument(partsOfObject([{ text: 'a' }, { text: 'b' }]))).toBe(
      '1\ntext│a\n\n2\ntext│b'
    );
    expect(
      renderDocument(partsOfObject([{ rows: { x: 1 } }, { items: [1] }]))
    ).toBe('1\nrows │\n  x  │1\n\n2\nitems│1');
    // a list of parts that has one real part and one data object is data too
    const mixed = [{ heading: 'H' }, { text: 'b' }];
    expect(partsOfObject(mixed)).not.toBe(mixed);
  });

  it('measures a control character as nothing, and a plain character as one column', () => {
    expect(displayWidth('a\u0007b\u007f')).toBe(2);
    expect(displayWidth('~')).toBe(1);
    expect(displayWidth(' ')).toBe(1);
  });

  it('makes a label of a cell that is only a grapheme wider than the column stand alone', () => {
    const out = renderProperties({ 日本: 'v', abc: 'w' }, { width: 20 });
    expect(out).toBe('日本│v\nabc │w');
    const narrow = renderProperties(
      { 日日日日日日日日日日日日日日: 'v' },
      { width: 20 }
    );
    expect(narrow.split('\n').length).toBeGreaterThan(1);
    expect(narrow.replace(/[│\sv]/g, '')).toBe('日日日日日日日日日日日日日日');
  });
});

describe('colour', () => {
  it('paints the labels, the bar, the heading and the titles of the sections, and nothing else', () => {
    expect(renderProperties({ a: 1, bb: 'x' }, { paint })).toBe(
      [
        `${paint.heading('a')} ${paint.muted('│')}1`,
        `${paint.heading('bb')}${paint.muted('│')}x`,
      ].join('\n')
    );
    expect(
      renderDocument(
        [
          { heading: 'H one' },
          { section: 'S', text: 't' },
          { section: 'L', items: ['i'] },
        ],
        { paint }
      )
    ).toBe(
      [
        paint.heading('H one'),
        '',
        paint.heading('S'),
        '  t',
        '',
        paint.heading('L'),
        '  i',
      ].join('\n')
    );
  });

  it('paints the lines of a value and of the items of a section, and only those, when the caller gives paint.value: each line after the layout, with its label and its index', () => {
    const value = jest.fn(
      (line, label, index) => `<${label}:${index}:${line}>`
    );
    expect(
      renderDocument(
        [
          { heading: 'H' },
          { block: { a: 'x', bb: ['y', 'z'], c: '', g: { k: 'v' } } },
          { section: 'T', text: 'not a row' },
          { section: 'L', items: ['an item\nits second line', 'another'] },
        ],
        { paint: { value } }
      )
    ).toBe(
      [
        'H',
        'a  │<a:0:x>',
        'bb │<bb:0:y>',
        '   │<bb:1:z>',
        'c  │',
        '',
        'g  │',
        '  k│<k:0:v>',
        '',
        'T',
        '  not a row',
        '',
        'L',
        '  <L:0:an item>',
        '    <L:1:its second line>',
        '  <L:0:another>',
      ].join('\n')
    );
    // an empty cell, a group and the text of a section are not painted: their lines are not given to it
    expect(value.mock.calls).toEqual([
      ['x', 'a', 0],
      ['y', 'bb', 0],
      ['z', 'bb', 1],
      ['v', 'k', 0],
      ['an item', 'L', 0],
      ['its second line', 'L', 1],
      ['another', 'L', 0],
    ]);
  });

  it('does not give paint.value an empty line of an item or of a row, whatever its place', () => {
    const value = jest.fn((line) => `<${line}>`);
    renderDocument(
      [
        { block: { a: 'first\n\nlast' } },
        { section: 'L', items: ['first\n\nlast', '\nsecond', 'x\n'] },
      ],
      { paint: { value } }
    );
    // the lines of the texts above, in order, without one empty line
    expect(value.mock.calls.map(([line]) => line)).toEqual([
      'first',
      'last',
      'first',
      'last',
      'second',
      'x',
    ]);
    expect(value.mock.calls.filter(([line]) => line === '')).toEqual([]);
  });

  it('gives paint.value the text as the layout wraps it, and paints each line of a wrapped value by itself', () => {
    const value = (line) => `${ESC}[31m${line}${ESC}[39m`;
    const out = renderProperties(
      { risk: 'one two three four five six seven eight' },
      { paint: { value }, width: 24 }
    );
    expect(lines(out).length).toBeGreaterThan(1);
    for (const line of lines(out)) {
      expect((line.match(/\u001b\[31m/g) ?? []).length).toBe(1);
      expect((line.match(/\u001b\[39m/g) ?? []).length).toBe(1);
    }
    expect(strip(out).replace(/\u001b\[39m/g, '')).toBe(
      renderProperties(
        { risk: 'one two three four five six seven eight' },
        { width: 24 }
      )
    );
  });

  it('writes what a tenant says as text before paint.value sees it, so that a value cannot paint itself', () => {
    const seen = [];
    renderProperties(
      { a: `x${ESC}[31mred\u202e` },
      {
        paint: {
          value: (line) => {
            seen.push(line);
            return line;
          },
        },
      }
    );
    expect(seen).toEqual(['x\\x1b[31mred\\u{202e}']);
  });

  it('prints the text as it is when paint.value throws, is no function, or gives anything but a string', () => {
    const throwing = () => {
      throw new Error('no colour');
    };
    const as = (value) =>
      renderProperties({ a: 'x', b: ['y', 'z'] }, { paint: { value } });
    const plain = renderProperties({ a: 'x', b: ['y', 'z'] });
    expect(plain).toBe(['a│x', 'b│y', ' │z'].join('\n'));
    for (const given of [
      throwing,
      'red',
      undefined,
      () => undefined,
      () => null,
      () => 5,
      () => true,
      () => Symbol('s'),
      () => ({ toString: () => 'object' }),
      () => ['array'],
      () => Promise.resolve('x'),
      async (line) => line,
    ])
      expect(as(given)).toBe(plain);
    // a string replaces the line, even the empty one, and so does one with a line break (the contract says to add only colour)
    expect(as(() => '')).toBe(['a│', 'b│', ' │'].join('\n'));
    expect(as((line) => `<${line}>`)).toBe(
      ['a│<x>', 'b│<y>', ' │<z>'].join('\n')
    );
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    expect(renderProperties({ a: 'x' }, { paint: revoked.proxy })).toBe('a│x');
    // a getter that throws is no hook
    expect(
      renderProperties(
        { a: 'x' },
        {
          paint: {
            get value() {
              throw new Error('no hook');
            },
          },
        }
      )
    ).toBe('a│x');
  });

  it('paints each line of a wrapped label and heading by itself, so that a colour never spans a line break', () => {
    const out = renderDocument(
      [
        { heading: 'one two three four five six' },
        { block: { 'first second third fourth fifth': 'v' } },
      ],
      { paint, width: 20 }
    );
    for (const line of lines(out)) {
      const opened = (line.match(/\u001b\[1;94m/g) ?? []).length;
      const closed = (line.match(/\u001b\[0m/g) ?? []).length;
      expect(opened).toBe(closed);
    }
    expect(strip(out)).toBe(
      renderDocument(
        [
          { heading: 'one two three four five six' },
          { block: { 'first second third fourth fifth': 'v' } },
        ],
        { width: 20 }
      )
    );
  });
});

describe('the property: nothing a value says is lost', () => {
  // a small generator with a fixed seed, so that a failure can be replayed
  function random(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const WORDS = [
    'alpha',
    'b',
    'c1',
    'zzzzzzzzzz',
    '日本語',
    '😀',
    'e\u0301',
    'ñandú',
    'x-y_z.w',
    '(parenthesised)',
    'a|b',
    'q?r=s&t=u',
    '…',
  ];
  const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];

  function randomText(rnd) {
    const parts = [];
    const count = 1 + Math.floor(rnd() * 40);
    for (let i = 0; i < count; i += 1) {
      const roll = rnd();
      if (roll < 0.05)
        parts.push(
          `https://example.org/${'p'.repeat(1 + Math.floor(rnd() * 90))}`
        );
      else if (roll < 0.08) parts.push(`${ESC}[31m`);
      else parts.push(pick(rnd, WORDS));
      const gap = rnd();
      parts.push(
        gap < 0.7
          ? ' '
          : gap < 0.8
            ? '   '
            : gap < 0.9
              ? '\n'
              : gap < 0.95
                ? '\r\n'
                : '\t'
      );
    }
    return parts.join('');
  }

  const expectedOf = (text) =>
    text
      .split(/\r\n|\n/)
      .map(neutralise)
      .join('')
      .replace(/ /g, '');

  it('keeps every character of a text, in order, at any width', () => {
    const rnd = random(20261218);
    for (let round = 0; round < 300; round += 1) {
      const value = randomText(rnd);
      const width = 20 + Math.floor(rnd() * 100);
      const out = renderProperties({ k: value }, { width });
      const got = lines(out)
        .map((line) => line.slice(2))
        .join('')
        .replace(/ /g, '');
      expect(got).toBe(expectedOf(value));
      // every line is within the column unless it is one word
      const valueWidth = Math.max(10, width - 3);
      for (const line of lines(out)) {
        const text = line.slice(2);
        if (text.includes(' '))
          expect(displayWidth(text)).toBeLessThanOrEqual(valueWidth);
      }
      expect(out).not.toMatch(/ +$/m);
      // no width: one line for each line of the text
      const written = value.split(/\r\n|\n/);
      while (written.length > 1 && written[written.length - 1].trim() === '') {
        written.pop();
      }
      expect(renderProperties({ k: value }).split('\n')).toHaveLength(
        written.length
      );
    }
  });

  it('keeps every value of a random object, in order within a list, at any width', () => {
    const rnd = random(1812);
    let counter = 0;
    const leaves = [];
    function make(depth) {
      const object = {};
      const size = 1 + Math.floor(rnd() * 5);
      for (let i = 0; i < size; i += 1) {
        const key = `K${(counter += 1)}`;
        const roll = rnd();
        if (roll < 0.45 || depth >= 3) {
          const text = `v${counter}${randomWords(rnd)}`;
          leaves.push([text]);
          object[key] = text;
        } else if (roll < 0.6) {
          const items = Array.from(
            { length: 1 + Math.floor(rnd() * 4) },
            () => {
              counter += 1;
              return `w${counter}${randomWords(rnd)}`;
            }
          );
          leaves.push(items);
          object[key] = items;
        } else if (roll < 0.8) {
          object[key] = make(depth + 1);
        } else {
          object[key] = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () =>
            make(depth + 1)
          );
        }
      }
      return object;
    }
    function randomWords(rand) {
      return Array.from(
        { length: Math.floor(rand() * 12) },
        () =>
          ` ${pick(rand, ['alpha', 'beta', 'gamma', 'delta', 'oo', 'epsilon', 'zeta'])}`
      ).join('');
    }
    for (let round = 0; round < 200; round += 1) {
      leaves.length = 0;
      const object = make(0);
      const width = 60 + Math.floor(rnd() * 80);
      for (const options of [{ width }, {}]) {
        const outputs = [
          renderProperties(object, options),
          renderDocument(partsOfObject(object), options),
        ];
        for (const out of outputs) {
          const plain = lines(out)
            .map((line) => line.replace(/K\d+(?: \d+)?/g, ''))
            .join('')
            .replace(/[│\s]/g, '');
          for (const items of leaves) {
            let from = 0;
            for (const item of items) {
              const at = plain.indexOf(item.replace(/\s/g, ''), from);
              expect(at).toBeGreaterThanOrEqual(0);
              from = at;
            }
          }
          expect(out).not.toContain('…');
        }
      }
    }
  });

  // the one promise about the width: a line holds at most width - 1 columns,
  // except one word that cannot be broken (it runs past the edge)
  function overWide(out, width) {
    const bad = [];
    for (const line of lines(out)) {
      if (displayWidth(line) <= width - 1) continue;
      const after = line.includes('\u2502')
        ? line.slice(line.indexOf('\u2502') + 1)
        : line;
      if (after.trim().includes(' ')) bad.push(line);
    }
    return bad;
  }

  it('never prints a line wider than the width minus one, except one word that cannot be broken: headings, rows, texts and items', () => {
    const rnd = random(1218);
    for (let round = 0; round < 300; round += 1) {
      const width = 40 + Math.floor(rnd() * 100);
      const value = () => randomText(rnd);
      const document = [
        { heading: value() },
        { block: { [`k${round}`]: value(), other: value() } },
        { section: value(), text: value() },
        { section: value(), items: [value(), value(), value()] },
        {
          section: value(),
          rows: {
            first: value(),
            nested: { second: value() },
            list: [value()],
          },
        },
      ];
      const out = renderDocument(document, { width });
      expect(overWide(out, width)).toEqual([]);
      // and nothing is lost: every word of every value is there, in order
      const plain = out.replace(/[\u2502\s]/g, '');
      let from = 0;
      const expectedTexts = [
        neutralise(document[0].heading),
        document[2].text
          .split(/\r\n|\n/)
          .map(neutralise)
          .join(''),
      ];
      for (const text of expectedTexts) {
        const at = plain.indexOf(text.replace(/\s/g, ''), from);
        expect(at).toBeGreaterThanOrEqual(0);
        from = at;
      }
    }
  });

  it('does the same for the items of a list at any width down to 6 (they have no label column)', () => {
    const rnd = random(77);
    for (let round = 0; round < 200; round += 1) {
      const width = 6 + Math.floor(rnd() * 60);
      const out = renderDocument(
        [{ section: 'L', items: [randomText(rnd), randomText(rnd)] }],
        { width }
      );
      expect(overWide(out, width)).toEqual([]);
    }
  });
});

describe('what the mutants of the second review showed that no test pinned', () => {
  it('ends a string of the JSON at its quote when the string ends in an escaped backslash', () => {
    // the JSON text is {"p":"end\\","q":1}: the second backslash escapes the first, so the quote after it ends the string
    expect(renderProperties({ a: { p: 'end\\', q: 1 } }, { maxDepth: 0 })).toBe(
      'a│{"p": "end\\\\", "q": 1}'
    );
    // a backslash and then a quote inside a string: the quote is escaped and does not end it
    expect(
      renderProperties({ a: { p: 'x\\"y, z', q: 1 } }, { maxDepth: 0 })
    ).toBe('a│{"p": "x\\\\\\"y, z", "q": 1}');
  });

  it('leaves 8 columns of text for a label at the deepest level of a nesting, however narrow the terminal', () => {
    let deep = { abcdefghijklmnop: 'v' };
    for (let i = 0; i < 8; i += 1) deep = { g: deep };
    const out = lines(renderProperties(deep, { width: 40 }));
    // the deepest label starts at column 16; the 40% of 40 columns would end the column at 16, the 8 columns of text end it at 24
    expect(out.slice(-2)).toEqual([
      `${' '.repeat(16)}abcdefgh│v`,
      `${' '.repeat(16)}ijklmnop│`,
    ]);
    expect(new Set(out.map((line) => line.indexOf('│')))).toEqual(
      new Set([24])
    );
  });

  it('reads a fractional maxDepth as its whole part', () => {
    const value = { a: { b: { c: { d: 1 } } } };
    expect(renderProperties(value, { maxDepth: 2.5 })).toBe(
      renderProperties(value, { maxDepth: 2 })
    );
    expect(renderProperties(value, { maxDepth: 2.5 })).toBe(
      ['a    │', '  b  │', '    c│{"d": 1}'].join('\n')
    );
  });

  it('fits an item that is exactly as wide as its room, and wraps one that is a column wider', () => {
    // width 30: a line is at most 29 columns, an item is indented by 2 and its continuation by 4, so its room is 25
    const fits = `${'a'.repeat(12)} ${'b'.repeat(12)}`;
    const wider = `${'a'.repeat(12)} ${'b'.repeat(13)}`;
    expect(
      renderDocument([{ section: 'L', items: [fits] }], { width: 30 })
    ).toBe(`L\n  ${fits}`);
    expect(
      renderDocument([{ section: 'L', items: [wider] }], { width: 30 })
    ).toBe(`L\n  ${'a'.repeat(12)}\n    ${'b'.repeat(13)}`);
  });

  it('keeps a blank item of a list in a row as an empty line, the last one too', () => {
    expect(renderProperties({ b: ['\n', ' '] })).toBe('b│\n │');
    expect(renderProperties({ b: [' '] })).toBe('b│');
    expect(renderProperties({ b: [' ', 'x', ' '] })).toBe('b│\n │x\n │');
  });
});

describe('wrapToWidth: a line of a message, broken the way the layout breaks a value', () => {
  const url = `https://docs.example.org/${'x'.repeat(40)}`;

  it('leaves every line as it is without a width, or with one that is no positive finite number', () => {
    const text = `a line ${'word '.repeat(40)}end\nsecond line`;
    for (const width of [undefined, 0, -5, NaN, Infinity, '80', null]) {
      expect(wrapToWidth(text, width)).toEqual(text.split('\n'));
    }
  });

  it('breaks at spaces so that no line is wider than the width minus one', () => {
    const text = 'one two three four five six seven eight nine ten eleven';
    const lines = wrapToWidth(text, 20);
    expect(lines).toEqual([
      'one two three four',
      'five six seven',
      'eight nine ten',
      'eleven',
    ]);
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThan(20);
    expect(lines.join(' ')).toBe(text);
  });

  it('never cuts a word: a URL longer than the width stands on a line of its own', () => {
    expect(wrapToWidth(`see ${url} now`, 30)).toEqual(['see', url, 'now']);
  });

  it('keeps the line breaks of the text and breaks each line on its own', () => {
    expect(wrapToWidth('aaa bbb ccc\n\nddd eee', 8)).toEqual([
      'aaa bbb',
      'ccc',
      '',
      'ddd eee',
    ]);
  });

  it('writes out control characters as the layout does, so that none reaches the terminal', () => {
    expect(wrapToWidth('bad \u001b[31mred\u001b[0m text', 80)).toEqual([
      'bad \\x1b[31mred\\x1b[0m text',
    ]);
  });

  it('puts each word on a line of its own at a width of 1 or 2, and loops on none', () => {
    expect(wrapToWidth('ab cd ef', 1)).toEqual(['ab', 'cd', 'ef']);
    expect(wrapToWidth('ab cd ef', 2)).toEqual(['ab', 'cd', 'ef']);
  });

  it('reads what is no string as the layout reads the value of a row, and throws for none', () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    const hostile = {
      toString() {
        throw new Error('no text');
      },
    };
    expect(wrapToWidth(undefined, 40)).toEqual(['']);
    expect(wrapToWidth(null, 40)).toEqual(['']);
    expect(wrapToWidth(12, 40)).toEqual(['12']);
    expect(wrapToWidth(true)).toEqual(['true']);
    expect(wrapToWidth(Symbol('s'), 40)).toEqual(['Symbol(s)']);
    expect(wrapToWidth(proxy, 40)).toEqual(['[cannot be shown]']);
    expect(wrapToWidth(hostile, 40)).toEqual(['{}']);
    expect(wrapToWidth({ a: 1 }, 40)).toEqual(['{"a": 1}']);
    // the same text as a row has for a value that is one line
    for (const value of [undefined, null, 12, proxy]) {
      expect(`a│${wrapToWidth(value).join('')}`).toBe(
        renderProperties({ a: value })
      );
    }
  });

  it('keeps the blank lines at the end of a string, as it keeps every line break of it', () => {
    expect(wrapToWidth('a\n\n', 40)).toEqual(['a', '', '']);
  });

  it('returns the one empty line of an empty text', () => {
    expect(wrapToWidth('', 40)).toEqual(['']);
  });
});

describe('a table', () => {
  const table = (head, rows, extra = {}) => ({
    section: 'T',
    table: { head, rows, narrow: ['item one\nits detail'], ...extra },
  });
  const render = (part, options) => renderDocument([part], options);
  const NARROW = ['T', '  item one', '    its detail'].join('\n');

  it('is a box with vertical dividers and one rule under the header, none between the rows, its columns as wide as their widest cell', () => {
    expect(
      render(
        table(
          ['#', 'Name'],
          [
            ['1', 'a'],
            ['2', 'a longer name'],
          ]
        )
      )
    ).toBe(
      [
        'T',
        '  ┌───┬───────────────┐',
        '  │ # │ Name          │',
        '  ├───┼───────────────┤',
        '  │ 1 │ a             │',
        '  │ 2 │ a longer name │',
        '  └───┴───────────────┘',
      ].join('\n')
    );
  });

  it('paints the header as a heading and the lines of the box as muted, and the cells not at all, only when there is a width', () => {
    const part = table(['#', 'Name'], [['1', 'a']]);
    const bar = paint.muted('│');
    expect(render(part, { width: 40, paint })).toBe(
      [
        paint.heading('T'),
        `  ${paint.muted('┌───┬──────┐')}`,
        `  ${bar} ${paint.heading('#')} ${bar} ${paint.heading('Name')} ${bar}`,
        `  ${paint.muted('├───┼──────┤')}`,
        `  ${bar} 1 ${bar} a    ${bar}`,
        `  ${paint.muted('└───┴──────┘')}`,
      ].join('\n')
    );
    // no width is stdout that is no terminal: the table has no colour, the title of the section has its own
    expect(
      render(part, { paint }).split('\n').slice(1).join('\n')
    ).not.toContain(ESC);
  });

  it('wraps at their spaces the cells of the columns that may wrap, so that the table is one column short of the terminal', () => {
    const part = table(
      ['K', 'Comment'],
      [['ab', 'reached with no proof of who is asking']],
      { wraps: [1] }
    );
    expect(render(part, { width: 35 })).toBe(
      [
        'T',
        '  ┌────┬─────────────────────────┐',
        '  │ K  │ Comment                 │',
        '  ├────┼─────────────────────────┤',
        '  │ ab │ reached with no proof   │',
        '  │    │ of who is asking        │',
        '  └────┴─────────────────────────┘',
      ].join('\n')
    );
    // the widest table that fits is not wrapped
    expect(widest(render(part, { width: 50 }))).toBe(49);
    expect(render(part, { width: 50 })).toContain(
      '│ reached with no proof of who is asking │'
    );
    expect(widest(render(part, { width: 49 }))).toBeLessThanOrEqual(48);
  });

  it('gives way in the first column of `wraps` before the next one', () => {
    const words = 'aaaa bbbb cccc dddd eeee ffff';
    const part = table(['A', 'B'], [[words, words]], { wraps: [1, 0] });
    // 29 + 29 + 7 columns: only the second column gives way
    const [, , , , first, second] = render(part, { width: 58 }).split('\n');
    expect(first).toBe(`  │ ${words} │ aaaa bbbb cccc dddd │`);
    expect(second).toBe(`  │ ${' '.repeat(29)} │ eeee ffff${' '.repeat(10)} │`);
  });

  it.each([
    [
      'the columns are at their floor of 16',
      'reached with no proof of who is asking',
      27,
    ],
    ['a word would be cut', 'x'.repeat(30), 41],
  ])(
    'is the narrow list when it cannot fit because %s',
    (_why, cell, width) => {
      const part = table(['K', 'Comment'], [['ab', cell]], { wraps: [1] });
      expect(render(part, { width })).toBe(NARROW);
      expect(render(part, { width: width + 1 })).toContain('│ K  │');
    }
  );

  it('is never wrapped without a width, and is the narrow list when it is wider than any terminal', () => {
    const at = (length) =>
      render(table(['N'], [['y'.repeat(length)]], { wraps: [0] }));
    expect(widest(at(490))).toBe(496);
    expect(at(500)).toBe(NARROW);
  });

  it('writes out what a cell holds, aligns wide characters and takes a missing cell as an empty one', () => {
    const rows = [
      [`a${ESC}[31m\n\tb`, '中文'],
      [undefined],
      [null, 'x', 'no column for this'],
    ];
    expect(
      render(table(['A', 'B'], rows))
        .split('\n')
        .slice(4, -1)
    ).toEqual([
      '  │ a\\x1b[31m\\x0a b │ 中文 │',
      `  │ ${' '.repeat(15)} │      │`,
      `  │ ${' '.repeat(15)} │ x    │`,
    ]);
  });

  it('prints nothing without rows or without columns, and never throws', () => {
    const { proxy, revoke } = Proxy.revocable([], {});
    revoke();
    const unreadable = {};
    Object.defineProperty(unreadable, '0', {
      enumerable: true,
      get() {
        throw new Error('no');
      },
    });
    for (const part of [
      table(['A'], []),
      table([], [['a']]),
      table(proxy, [['a']]),
      table(['A'], proxy),
      { section: 'T', table: proxy },
      { section: 'T', table: 'text' },
    ])
      expect(render(part)).toBe('');
    expect(() => render(table(['A'], [unreadable, proxy]))).not.toThrow();
  });
});

describe('the lines of a section of rows', () => {
  const command =
    'frodo security mitigate -i SEC-ATH-0123ABCD --level 1 matrix';
  const part = (lines) => ({ section: 'S', rows: [['a', 'b']], lines });

  it('are printed under the rows and are never wrapped, whatever the width', () => {
    const out = renderDocument([part([`Run: ${command}`])], { width: 20 });
    expect(out.split('\n')).toContain(`  Run: ${command}`);
  });

  it('cannot move the cursor, and a value that is no list of lines adds nothing', () => {
    expect(renderDocument([part(['a\u001b[2Jb'])])).not.toContain('\u001b[2J');
    const plain = renderDocument([part([])]);
    for (const lines of [undefined, null, 'text', 5, {}])
      expect(renderDocument([part(lines)])).toBe(plain);
  });
});
