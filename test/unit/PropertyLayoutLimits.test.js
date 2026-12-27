import { describe, expect, it } from '@jest/globals';
import {
  displayWidth,
  partsOfObject,
  renderDocument,
  renderProperties,
} from '../../src/utils/terminal/PropertyLayout';

/**
 * `PropertyLayout.ts` promises that hostile input never throws. These tests
 * give it the SIZES that once ended in `RangeError: Maximum call stack size
 * exceeded` (the lines of a part were spread into a call, which V8 refuses
 * above about 125,000) and the other limits of the same promise: the depth,
 * the label column without a width, an object that is reached twice. Every
 * test has real sizes and must finish in seconds.
 */

const lines = (text) => text.split('\n');
const SECONDS = 20000;

/** Plain tenant-shaped data (as `JSON.parse` gives it) with `count` keys. */
const keys = (count, prefix = 'k') => {
  const object = {};
  for (let i = 0; i < count; i += 1) object[`${prefix}${i}`] = i;
  return object;
};

describe('output of a size that once overflowed the stack', () => {
  for (const width of [80, undefined]) {
    const where = width === undefined ? 'with no width' : `at width ${width}`;

    it(`draws a block of 200,000 rows ${where}`, () => {
      const out = renderDocument([{ block: keys(200000) }], { width });
      const rows = lines(out);
      expect(rows).toHaveLength(200000);
      expect(rows[0]).toBe('k0     │0');
      expect(rows[199999]).toBe('k199999│199999');
    });

    it(`draws a text of 1,000,000 lines ${where}`, () => {
      const out = renderDocument(
        [{ section: 'Text', text: 'line\n'.repeat(1000000) }],
        { width }
      );
      const rows = lines(out);
      // the title, and a line for each line of the text (the last, empty one is dropped)
      expect(rows).toHaveLength(1000001);
      expect(rows[1]).toBe('  line');
      expect(rows[1000000]).toBe('  line');
    });

    it(`draws a value of 1,000,000 lines ${where}`, () => {
      const out = renderProperties({ k: 'x\n'.repeat(1000000) }, { width });
      expect(lines(out)).toHaveLength(1000000);
    });

    it(`draws a list of 200,000 items, and a row that holds 200,000 scalars ${where}`, () => {
      const list = Array.from({ length: 200000 }, (_, i) => `i${i}`);
      expect(
        lines(renderDocument([{ section: 'L', items: list }], { width }))
      ).toHaveLength(200001);
      expect(lines(renderProperties({ k: list }, { width }))).toHaveLength(
        200000
      );
    });

    it(`draws a nested object of 200,000 keys, with renderProperties and with partsOfObject ${where}`, () => {
      const object = { top: keys(200000) };
      const nested = lines(renderProperties(object, { width }));
      expect(nested).toHaveLength(200001);
      const parts = lines(renderDocument(partsOfObject(object), { width }));
      // the title of the section, and a row for each key
      expect(parts).toHaveLength(200001);
    });

    it(`draws an array of 100,000 objects ${where}`, () => {
      const list = Array.from({ length: 100000 }, (_, i) => ({ i }));
      const out = renderProperties({ list }, { width });
      // one group line and one row for each element, and a blank line between
      expect(lines(out)).toHaveLength(100000 * 2 + 99999);
      expect(
        lines(renderDocument(partsOfObject({ list }), { width }))
      ).toHaveLength(100000 * 2 + 99999);
    });

    it(`draws a document of 200,000 parts ${where}`, () => {
      const parts = Array.from({ length: 200000 }, (_, i) => ({
        heading: `h${i}`,
      }));
      expect(lines(renderDocument(parts, { width }))).toHaveLength(
        200000 + 199999
      );
    });
  }

  it('draws a typed array of a million numbers (it has keys, like an object)', () => {
    const typed = new Uint8Array(1000000);
    expect(() => renderProperties({ k: typed })).not.toThrow();
    expect(lines(renderProperties({ k: typed }))).toHaveLength(1000001);
  });
});

describe('an object that is reached twice is no cycle', () => {
  it('prints a shared sub-object twice, as the same tree without sharing prints it', () => {
    let shared = { leaf: 1 };
    for (let i = 0; i < 8; i += 1) {
      shared = { a: shared, b: shared, c: shared, d: shared };
    }
    // 9 objects in memory, 4 to the power of 8 leaves on paper
    const copy = JSON.parse(JSON.stringify(shared));
    const out = renderProperties(shared, { maxDepth: 64 });
    expect(out).toBe(renderProperties(copy, { maxDepth: 64 }));
    expect(out).not.toContain('[circular]');
    expect(lines(out).length).toBeGreaterThan(100000);
  });

  it('prints an object that 10,000 keys share, and a list that holds the same object 10,000 times', () => {
    const shared = { x: 1, y: { z: 2 } };
    const wide = {};
    for (let i = 0; i < 10000; i += 1) wide[`k${i}`] = shared;
    const out = renderProperties(wide, { width: 80 });
    expect(out).not.toContain('[circular]');
    expect(out).toBe(
      renderProperties(JSON.parse(JSON.stringify(wide)), { width: 80 })
    );
    const list = Array.from({ length: 10000 }, () => shared);
    expect(renderProperties({ list })).not.toContain('[circular]');
  });
});

describe('the depth limit', () => {
  const nest = (levels) => {
    let object = { end: 'e' };
    for (let i = 0; i < levels; i += 1) object = { n: object };
    return object;
  };
  const groups = (out) => lines(out).filter((line) => /^ *n *│$/.test(line));

  it('counts a maxDepth above 64 as 64, whatever it is and however deep the data is', () => {
    const deep = nest(100000);
    for (const maxDepth of [65, 1000, 1e9, Infinity]) {
      const out = renderProperties(deep, { width: 80, maxDepth });
      expect(groups(out)).toHaveLength(64);
    }
    expect(groups(renderProperties(deep, { maxDepth: 64 }))).toHaveLength(64);
    expect(
      groups(renderProperties(nest(100), { maxDepth: 1000 }))
    ).toHaveLength(64);
    expect(groups(renderProperties(nest(30), { maxDepth: 1000 }))).toHaveLength(
      30
    );
  });

  it('uses the default of 8 for a maxDepth that is no usable number', () => {
    for (const maxDepth of [NaN, -1, '5', null, {}]) {
      expect(groups(renderProperties(nest(30), { maxDepth }))).toHaveLength(8);
    }
  });
});

describe('the label column with no width', () => {
  it('breaks a label that is wider than 80 columns at 80, so that rows are not padded to a million characters', () => {
    const object = { ['L'.repeat(1000000)]: 'v' };
    for (let i = 0; i < 2000; i += 1) object[`k${i}`] = i;
    const out = renderProperties(object);
    // the label takes 12,500 lines of 80 columns, then the 2,000 short rows
    expect(lines(out)).toHaveLength(12500 + 2000);
    expect(new Set(lines(out).map((line) => line.indexOf('│')))).toEqual(
      new Set([80])
    );
    expect(out.length).toBeLessThan(2000000);
    expect(lines(out)[0]).toBe(`${'L'.repeat(80)}│v`);
  });

  it('breaks a label of words at its spaces, at 80 columns, with no width', () => {
    const label = `${'word '.repeat(30)}end`;
    const out = renderProperties({ [label]: 'v', short: 1 });
    expect(Math.max(...lines(out).map((line) => line.indexOf('│')))).toBe(80);
    expect(
      lines(out)
        .map((line) => line.slice(0, line.indexOf('│')).trim())
        .join(' ')
        .replace(/ +/g, ' ')
        .trim()
    ).toBe(`${label} short`);
  });

  it('leaves a label of up to 80 columns whole, with no width', () => {
    const label = 'x'.repeat(80);
    expect(renderProperties({ [label]: 'v' })).toBe(`${label}│v`);
    expect(widthOfFirstColumn(renderProperties({ [`${label}y`]: 'v' }))).toBe(
      80
    );
  });

  it('makes room for the indentation of a deep nesting before it cuts a label', () => {
    // 20 levels of indentation (2 columns each): the column holds 80 or the indentation and 8, whichever is more
    let deep = { ['q'.repeat(100)]: 1 };
    for (let i = 0; i < 20; i += 1) deep = { [`level${i}`]: deep };
    const out = renderProperties(deep, { maxDepth: 64 });
    const width = widthOfFirstColumn(out);
    expect(width).toBe(Math.max(80, 2 * 20 + 8));
    for (const line of lines(out)) {
      expect(displayWidth(line.slice(0, line.indexOf('│')))).toBe(width);
    }
  });

  function widthOfFirstColumn(out) {
    return lines(out)[0].indexOf('│');
  }
});

describe('the label column with an absurd width', () => {
  // the width comes from the terminal or from a command author, never from a tenant, but a finite number is a width:
  // a label column of 40% of it and every row padded to it was a string longer than a string can be
  const object = () => {
    const rows = { ['L'.repeat(1000000)]: 'v' };
    for (let i = 0; i < 2000; i += 1) rows[`k${i}`] = i;
    return rows;
  };

  it('never throws, for a width of a million or more, a label of a million characters and 2,000 rows', () => {
    for (const width of [1e6, 1e7, 1e9, Number.MAX_SAFE_INTEGER, 1e300]) {
      expect(() => renderProperties(object(), { width })).not.toThrow();
    }
  });

  it('breaks the label at 200 columns, however wide the terminal is said to be', () => {
    const out = renderProperties(object(), { width: 1e9 });
    expect(lines(out)).toHaveLength(5000 + 2000);
    expect(new Set(lines(out).map((line) => line.indexOf('│')))).toEqual(
      new Set([200])
    );
    expect(lines(out)[0]).toBe(`${'L'.repeat(200)}│v`);
  });

  it('leaves the column at 40% of the width up to a width of 500, as it was', () => {
    const label = 'x'.repeat(300);
    for (const [width, column] of [
      [100, 40],
      [183, 73],
      [500, 200],
      [501, 200],
      [5000, 200],
    ]) {
      const first = renderProperties({ [label]: 'v' }, { width }).split('\n')[0];
      expect(first.indexOf('│')).toBe(column);
    }
  });
});

describe('the classes of hostile input that the layout covers', () => {
  it('never throws, whatever it is given: sizes, depth, sharing, labels, options', () => {
    const inputs = [
      () => renderDocument([{ block: keys(130000) }]),
      () => renderDocument([{ section: 'S', text: 'x\n'.repeat(130000) }]),
      () =>
        renderDocument([{ section: 'S', items: new Array(130000).fill('i') }]),
      () => renderProperties({ k: new Array(130000).fill('i') }, { width: 40 }),
      () => renderProperties({ k: 'a '.repeat(500000) }, { width: 40 }),
      () => renderProperties({ k: 'x'.repeat(5000000) }, { width: 40 }),
      () => renderProperties({ ['L'.repeat(5000000)]: 'v' }),
      () => renderProperties({ ['L'.repeat(5000000)]: 'v' }, { width: 40 }),
      () => renderProperties({ a: 1 }, { maxDepth: Infinity }),
      () => renderProperties({ a: 1 }, { maxDepth: 1e300 }),
    ];
    for (const render of inputs) expect(render).not.toThrow();
  });

  it('finishes each of the large cases in seconds', () => {
    const started = Date.now();
    renderDocument([{ block: keys(200000) }], { width: 80 });
    renderDocument([{ section: 'S', text: 'x\n'.repeat(1000000) }], {
      width: 80,
    });
    renderProperties({ k: 'x'.repeat(5000000) }, { width: 80 });
    expect(Date.now() - started).toBeLessThan(SECONDS);
  });
});
