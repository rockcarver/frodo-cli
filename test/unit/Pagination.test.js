import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';

// The owned paging hook (src/utils/interactive/Pagination.ts), a copy of the
// hook that `@inquirer/core` 12 exported. Every expected page below was worked
// out by hand from the rule, not read from the output: the pointer walks to the
// middle row (`floor(pageSize / 2)`), stays there while the list moves, and
// walks on to the last row when the list ends; a list that loops keeps its
// pointer where it is when it wraps. The paging on a terminal is pinned by
// PickerScroll.pty.test.js.

let refs;
let refIndex;

jest.unstable_mockModule('@inquirer/core', () => ({
  useRef: (initial) => {
    const index = refIndex++;
    refs[index] ??= { current: initial };
    return refs[index];
  },
}));

const { usePagination } =
  await import('../../src/utils/interactive/Pagination.ts');

const savedColumns = Object.getOwnPropertyDescriptor(process.stdout, 'columns');
const savedCliWidth = process.env.CLI_WIDTH;

function setColumns(columns) {
  Object.defineProperty(process.stdout, 'columns', {
    configurable: true,
    value: columns,
  });
}

beforeEach(() => {
  refs = [];
  refIndex = 0;
  delete process.env.CLI_WIDTH;
  setColumns(80);
});

afterEach(() => {
  if (savedColumns)
    Object.defineProperty(process.stdout, 'columns', savedColumns);
  else delete process.stdout.columns;
  if (savedCliWidth === undefined) delete process.env.CLI_WIDTH;
  else process.env.CLI_WIDTH = savedCliWidth;
});

const names = (count) => Array.from({ length: count }, (_, i) => `item ${i}`);
const draw = ({ item, isActive }) => `${isActive ? '>' : ' '}${item}`;
/** One render of the prompt (the same prompt as the render before it). */
function page(options) {
  refIndex = 0;
  return usePagination({ renderItem: draw, ...options }).split('\n');
}
/** The items on the page, by number, and the one that is active marked with a star. */
function rows(lines) {
  return lines.map((line) =>
    line.replace(/^(.)item (\d+)$/, (_, mark, n) =>
      mark === '>' ? `*${n}` : n
    )
  );
}
/** A new prompt: its pointer starts again. */
function newPrompt() {
  refs = [];
}

describe('a list that fits on the page', () => {
  it.each([true, false])(
    'shows every row from the top, whatever is active (loop %s)',
    (loop) => {
      for (const active of [0, 1, 2]) {
        newPrompt();
        const lines = page({ items: names(3), active, pageSize: 5, loop });
        expect(rows(lines)).toEqual(
          ['0', '1', '2'].map((n, i) => (i === active ? `*${n}` : n))
        );
      }
    }
  );
});

describe('a list that exactly fills the page', () => {
  it.each([true, false])(
    'shows every row, whatever is active and wherever the user came from (loop %s)',
    (loop) => {
      for (const active of [2, 3, 0, 4, 1]) {
        expect(
          rows(page({ items: names(5), active, pageSize: 5, loop }))
        ).toEqual(
          ['0', '1', '2', '3', '4'].map((n, i) => (i === active ? `*${n}` : n))
        );
      }
    }
  );
});

describe('a list that is one row longer than the page (page of 5, 6 items: the shortest list that pages)', () => {
  // The page shows 5 of the 6 rows, never all of them: the pointer walks to the
  // middle row (row 2) and the list moves under it, as it does for any longer list.
  const doesNotLoop = [
    [0, ['*0', '1', '2', '3', '4']],
    [1, ['0', '*1', '2', '3', '4']],
    [2, ['0', '1', '*2', '3', '4']], // the middle row
    [3, ['1', '2', '*3', '4', '5']], // the list moves under the pointer
    [4, ['1', '2', '3', '*4', '5']], // the end of the list: the pointer walks on
    [5, ['1', '2', '3', '4', '*5']],
  ];
  const loops = [
    [0, ['*0', '1', '2', '3', '4']],
    [1, ['0', '*1', '2', '3', '4']],
    [2, ['0', '1', '*2', '3', '4']], // the middle row
    [3, ['1', '2', '*3', '4', '5']], // the list moves under the pointer
    [4, ['2', '3', '*4', '5', '0']], // the list goes round
    [5, ['3', '4', '*5', '0', '1']],
    [0, ['4', '5', '*0', '1', '2']], // the pointer stays where it was
  ];
  it.each([
    [false, doesNotLoop],
    [true, loops],
  ])(
    'pages the list, one active item after the other (loop %s)',
    (loop, walk) => {
      for (const [active, shown] of walk) {
        const lines = page({ items: names(6), active, pageSize: 5, loop });
        expect(lines).toHaveLength(5);
        expect(rows(lines)).toEqual(shown);
      }
    }
  );
});

describe('a blank row inside an item', () => {
  it('is a row of the page like any other: it is not dropped', () => {
    const lines = page({
      items: ['a', 'b'],
      active: 0,
      pageSize: 6,
      renderItem: ({ item, isActive }) =>
        `${isActive ? '>' : ' '}${item}\n\n  more of ${item}`,
    });
    expect(lines).toEqual(['>a', '', '  more of a', ' b', '', '  more of b']);
  });
});

describe('a list that does not loop (page of 5, 12 items: the pointer walks to row 2, stays, and walks on to row 4)', () => {
  const expected = [
    [0, ['*0', '1', '2', '3', '4']], // the pointer is on row 0
    [1, ['0', '*1', '2', '3', '4']],
    [2, ['0', '1', '*2', '3', '4']], // the middle row
    [3, ['1', '2', '*3', '4', '5']], // the list moves under the pointer
    [6, ['4', '5', '*6', '7', '8']],
    [9, ['7', '8', '*9', '10', '11']], // the last row of the list is at the bottom of the page
    [10, ['7', '8', '9', '*10', '11']], // the pointer walks on
    [11, ['7', '8', '9', '10', '*11']],
  ];
  it.each(expected)('active %i', (active, shown) => {
    expect(
      rows(page({ items: names(12), active, pageSize: 5, loop: false }))
    ).toEqual(shown);
  });

  it('does not depend on how the pointer got there: going down one at a time and going back up give the same pages', () => {
    for (const active of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
      page({ items: names(12), active, pageSize: 5, loop: false });
    for (const [active, shown] of [...expected].reverse()) {
      expect(
        rows(page({ items: names(12), active, pageSize: 5, loop: false }))
      ).toEqual(shown);
    }
  });

  it('opens on an item below the first page with the pointer on the middle row', () => {
    expect(
      rows(page({ items: names(12), active: 5, pageSize: 5, loop: false }))
    ).toEqual(['3', '4', '*5', '6', '7']);
  });
});

describe('a list that loops (page of 5, 12 items)', () => {
  const down = (from, to) => {
    let lines;
    for (let active = from; active <= to; active++)
      lines = page({ items: names(12), active, pageSize: 5, loop: true });
    return rows(lines);
  };

  it('moves the pointer down one row at a time to the middle row, and keeps it there', () => {
    expect(down(0, 0)).toEqual(['*0', '1', '2', '3', '4']);
    newPrompt();
    expect(down(0, 1)).toEqual(['0', '*1', '2', '3', '4']);
    newPrompt();
    expect(down(0, 2)).toEqual(['0', '1', '*2', '3', '4']);
    newPrompt();
    expect(down(0, 3)).toEqual(['1', '2', '*3', '4', '5']);
    newPrompt();
    expect(down(0, 8)).toEqual(['6', '7', '*8', '9', '10']);
  });

  it('shows the start of the list below the end, and the end above the start', () => {
    expect(down(0, 11)).toEqual(['9', '10', '*11', '0', '1']);
  });

  it('keeps the pointer where it is when the list wraps, going down past the end and going up past the start', () => {
    down(0, 11);
    expect(
      rows(page({ items: names(12), active: 0, pageSize: 5, loop: true }))
    ).toEqual(['10', '11', '*0', '1', '2']);
    expect(
      rows(page({ items: names(12), active: 11, pageSize: 5, loop: true }))
    ).toEqual(['9', '10', '*11', '0', '1']);
    expect(
      rows(page({ items: names(12), active: 10, pageSize: 5, loop: true }))
    ).toEqual(['8', '9', '*10', '11', '0']);
  });

  it('keeps the pointer when the user goes back up, and walks it down again only when the user goes down', () => {
    down(0, 3);
    expect(
      rows(page({ items: names(12), active: 2, pageSize: 5, loop: true }))
    ).toEqual(['0', '1', '*2', '3', '4']);
    expect(
      rows(page({ items: names(12), active: 1, pageSize: 5, loop: true }))
    ).toEqual(['11', '0', '*1', '2', '3']);
  });

  it('jumps: a move down of more than one item moves the pointer by the distance, up to the middle row', () => {
    page({ items: names(12), active: 0, pageSize: 5, loop: true });
    expect(
      rows(page({ items: names(12), active: 2, pageSize: 5, loop: true }))
    ).toEqual(['0', '1', '*2', '3', '4']);
    expect(
      rows(page({ items: names(12), active: 7, pageSize: 5, loop: true }))
    ).toEqual(['5', '6', '*7', '8', '9']);
  });

  it('keeps the pointer when the user jumps by a whole page or more, as it does for any move that is not down within the page', () => {
    page({ items: names(12), active: 0, pageSize: 5, loop: true });
    expect(
      rows(page({ items: names(12), active: 5, pageSize: 5, loop: true }))
    ).toEqual(['*5', '6', '7', '8', '9']);
  });

  it('loops when nothing is said about it: the start of the list is shown below the last item', () => {
    page({ items: names(12), active: 2, pageSize: 5 });
    expect(rows(page({ items: names(12), active: 11, pageSize: 5 }))).toEqual([
      '9',
      '10',
      '*11',
      '0',
      '1',
    ]);
  });

  it('opens on an item below the first page with the pointer on the last row', () => {
    expect(
      rows(page({ items: names(12), active: 5, pageSize: 5, loop: true }))
    ).toEqual(['1', '2', '3', '4', '*5']);
  });

  it('the page of the journey debug list (15 rows of 40) keeps the pointer on row 7', () => {
    let lines;
    for (let active = 0; active <= 20; active++)
      lines = page({ items: names(40), active, pageSize: 15, loop: true });
    expect(rows(lines)).toEqual([
      '13',
      '14',
      '15',
      '16',
      '17',
      '18',
      '19',
      '*20',
      '21',
      '22',
      '23',
      '24',
      '25',
      '26',
      '27',
    ]);
  });
});

describe('rows that take more than one line', () => {
  const tall = (count, height) =>
    Array.from({ length: count }, (_, i) =>
      Array.from({ length: height }, (_, line) => `r${i}.${line}`).join('\n')
    );
  const drawTall = ({ item, isActive }) =>
    item
      .split('\n')
      .map((line) => `${isActive ? '>' : ' '}${line}`)
      .join('\n');

  it('counts lines, not items: a page of 6 lines holds three items of two lines', () => {
    const lines = page({
      items: tall(8, 2),
      active: 0,
      pageSize: 6,
      loop: false,
      renderItem: drawTall,
    });
    expect(lines).toEqual([
      '>r0.0',
      '>r0.1',
      ' r1.0',
      ' r1.1',
      ' r2.0',
      ' r2.1',
    ]);
  });

  it('loops: a step down moves the pointer by the height of the item it leaves, up to the middle row', () => {
    const show = (active) =>
      page({
        items: tall(8, 2),
        active,
        pageSize: 6,
        loop: true,
        renderItem: drawTall,
      });
    show(0);
    expect(show(1)).toEqual([
      ' r0.0',
      ' r0.1',
      '>r1.0',
      '>r1.1',
      ' r2.0',
      ' r2.1',
    ]);
    expect(show(2)).toEqual([
      ' r0.1',
      ' r1.0',
      ' r1.1',
      '>r2.0',
      '>r2.1',
      ' r3.0',
    ]);
  });

  it('puts the pointer on the middle row of the page and cuts the item that no longer fits, at the top and at the bottom', () => {
    const lines = page({
      items: tall(8, 2),
      active: 3,
      pageSize: 6,
      loop: false,
      renderItem: drawTall,
    });
    // the active item starts on row 3; above it the item before takes two rows and the one before that only its last
    expect(lines).toEqual([
      ' r1.1',
      ' r2.0',
      ' r2.1',
      '>r3.0',
      '>r3.1',
      ' r4.0',
    ]);
  });

  it('cuts the active item at the page when it is taller than the page', () => {
    const lines = page({
      items: tall(3, 5),
      active: 1,
      pageSize: 3,
      loop: true,
      renderItem: drawTall,
    });
    expect(lines).toEqual(['>r1.0', '>r1.1', '>r1.2']);
  });
});

describe('the width rows are wrapped at', () => {
  const long = (length) => 'x'.repeat(length);

  it('breaks a row that is wider than the terminal at the terminal width, in the middle of a word', () => {
    setColumns(20);
    expect(
      page({
        items: [long(45)],
        active: 0,
        pageSize: 10,
        renderItem: ({ item }) => item,
      })
    ).toEqual([long(20), long(20), long(5)]);
  });

  it('does not count escape codes towards the width', () => {
    setColumns(20);
    const coloured = `\u001b[31m${long(20)}\u001b[39m`;
    expect(
      page({
        items: [coloured],
        active: 0,
        pageSize: 10,
        renderItem: ({ item }) => item,
      })
    ).toEqual([coloured]);
  });

  it('drops the spaces at the end of a row', () => {
    expect(
      page({
        items: ['ab   '],
        active: 0,
        pageSize: 10,
        renderItem: ({ item }) => item,
      })
    ).toEqual(['ab']);
  });

  it.each([
    ['the columns of the terminal', 30, undefined, 2],
    ['the columns win over CLI_WIDTH', 30, '100', 2],
    ['CLI_WIDTH when the output has no columns', undefined, '30', 2],
    ['80 when there is neither', undefined, undefined, 1],
    ['80 when CLI_WIDTH is not a number', undefined, 'wide', 1],
    ['80 when CLI_WIDTH is 0', undefined, '0', 1],
  ])('takes the width from %s', (_name, columns, cliWidth, rowCount) => {
    setColumns(columns);
    if (cliWidth !== undefined) process.env.CLI_WIDTH = cliWidth;
    expect(
      page({
        items: [long(60)],
        active: 0,
        pageSize: 10,
        renderItem: ({ item }) => item,
      })
    ).toHaveLength(rowCount);
  });
});

describe('what is not a row', () => {
  it.each([true, false])('an empty list is an empty page (loop %s)', (loop) => {
    expect(page({ items: [], active: 0, pageSize: 5, loop })).toEqual(['']);
  });

  it('an item that is null takes no row', () => {
    expect(
      rows(
        page({
          items: ['item 0', null, 'item 2'],
          active: 0,
          pageSize: 5,
          loop: false,
        })
      )
    ).toEqual(['*0', '2']);
  });

  it('a page of one row shows the active item', () => {
    expect(
      rows(page({ items: names(5), active: 3, pageSize: 1, loop: false }))
    ).toEqual(['*3']);
  });
});
