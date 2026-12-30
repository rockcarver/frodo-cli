import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { binaryPath, ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * How the pickers that page a long list scroll it, on a real terminal. Three
 * pickers share one paging rule (the `usePagination` hook of
 * `src/utils/interactive/Pagination.ts`, our own copy of the hook that
 * `@inquirer/core` had up to version 12):
 * the single select, the multi-select of the options editor, and the journey
 * debug list. A page is `pageSize` rows. A list that is shorter shows whole;
 * a longer one keeps its pointer on a row of the page and scrolls the list
 * under it: the pointer walks down to the middle row, stays there while the list
 * moves, and walks on to the last row when the list ends. The unit tests of the
 * pickers replace the hook by one that renders every row, so nothing else
 * sees this (`test/unit/Pagination.test.js` tests the hook itself, row by row).
 * These tests record what the pickers do today (the pointer row and
 * the first row of the page after every key, past both ends, filtered, and in a
 * narrow window where rows wrap), so that a change below them, such as a change
 * of our own paging hook or a new version of a package it builds on
 * (`@inquirer/core`, `fast-wrap-ansi`), shows up as a difference here and not
 * in a person's terminal. The pickers
 * draw no page counter and no scroll hint: where the pointer sits, and which
 * rows are around it, is the whole of what a person sees of the paging.
 *
 * A frame is read from the output a key leaves behind: the output is cleared
 * before the key, and the terminal is waited for until it has been quiet for
 * a moment, so the last frame in it is the whole answer to that key. The
 * commands run `dist/`: build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 240000;
const PAGE = 20;
const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: '',
  FRODO_PASSWORD: '',
  FRODO_SA_ID: '',
  FRODO_SA_JWK: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  NO_COLOR: '__FRODO_PTY_DELETE__',
  // the key is given, so it is held elsewhere: a save without a sign-in is not
  // refused (the rule on upper environments, see CredentialStorage.test.js)
  FRODO_MASTER_KEY: 'made-up-test-master-key',
};

const waitFor = (regex, timeoutMs = 30000) => ({
  type: 'wait_plain',
  regex,
  timeoutMs,
});
const settle = { type: 'sleep', ms: 500 };
const key = (name, times = 1) =>
  Array.from({ length: times }, () => ({ type: 'key', name }));
/** Keys, then the frame they leave: the output is cleared first and read once the terminal is quiet. */
const press = (label, keys) => [
  { type: 'clear_output' },
  ...keys,
  { type: 'wait_quiet', quietMs: 250, timeoutMs: 30000 },
  { type: 'capture', label },
];

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const plainOf = (text) => text.replace(ANSI, '');

/**
 * The last frame of a capture, read from the raw output: the rows of the
 * list panel (their text without the walls, and whether the picker drew the
 * row as the highlighted one: in a color of its own, right after the wall),
 * the title of the panel and the lines under it.
 */
function frameOf(capture) {
  const lines = capture.raw.split(/\r?\n/);
  const start = lines
    .map((line) => line.includes('Navigate'))
    .lastIndexOf(true);
  const frame = lines.slice(start);
  const top = frame.findIndex((line) => plainOf(line).startsWith('┌ ?'));
  const bottom = frame.findIndex(
    (line, index) => index > top && plainOf(line).startsWith('└')
  );
  if (start < 0 || top < 0 || bottom < 0) {
    throw new Error(`No frame in the capture:\n${plainOf(capture.raw)}`);
  }
  const rows = frame.slice(top + 1, bottom).map((line) => ({
    text: plainOf(line).replace(/^│ /, '').replace(/ *│$/, ''),
    highlighted: /│ \x1b\[\d+m/.test(line),
  }));
  return { title: plainOf(frame[top]), rows };
}

/** The first rows of a frame, `PAGE` of them: a page, without the description under it. */
const pageOf = (capture) => frameOf(capture).rows.slice(0, PAGE);
/** The rows of a list that is shorter than a page: those before the blank row that the description of the highlighted row follows. */
const listOf = (capture) => {
  const rows = frameOf(capture).rows;
  const blank = rows.findIndex((row) => row.text.trim() === '');
  return blank < 0 ? rows : rows.slice(0, blank);
};
const pointerOf = (rows) => rows.findIndex((row) => row.highlighted);

/**
 * Where the page starts and where the pointer sits for the row `active` of a
 * list of `total` rows of one line each, in a picker that does not loop: the
 * pointer walks to the middle row and stays, and walks on to the last row
 * when fewer than half a page is left under it.
 */
function windowOf(active, total) {
  const middle = PAGE / 2;
  const left = total - active;
  const pointer = left < PAGE - middle ? PAGE - left : Math.min(active, middle);
  return { start: active - pointer, pointer };
}

/** The offline `conn save` of the Ready step tests, which opens the options editor with no tenant. */
const CONN_SAVE = [
  'conn',
  'save',
  'https://ready-probe.example.com/am',
  'someone',
  '--alias',
  'x',
  '--no-validate',
  '--no-sa',
  '--no-log-api',
];

suite('the single select on a terminal, a list longer than the page', () => {
  const ROLES = 45;
  const role = (n) => `zion-role-${String(n).padStart(2, '0')}`;
  const roleId = (n) =>
    `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
  const roles = (longNames) =>
    Array.from({ length: ROLES }, (_, index) => ({
      _id: roleId(index + 1),
      // every third name is longer than a 40 column window
      name:
        longNames && index % 3 === 1
          ? `${role(index + 1)}-with-a-name-that-is-longer-than-forty-columns`
          : role(index + 1),
      privileges: [],
    }));

  let home;
  let fakeAm;
  let jwk;

  beforeAll(() => {
    ensureFrodoArtifact();
    jwk = JSON.stringify(
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        format: 'jwk',
      })
    );
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  /**
   * `role delete` with no option, the menu of what to delete answered with -i,
   * and the picker of the roles of the fake tenant: the list that is paged.
   */
  async function inPicker(actions, { longNames = false, size } = {}) {
    home = createShellTestHome();
    fakeAm = await startFakeAm({
      recordPath: path.join(home, 'requests.jsonl'),
      journey: 'service-account',
      internalRoles: roles(longNames),
    });
    return runShellScenario({
      homeDir: home,
      allowPrompting: true,
      size,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
      },
      args: [
        'role',
        'delete',
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        '--type',
        'cloud',
      ],
      actions: [
        waitFor('Choose what to delete'),
        settle,
        ...key('down'),
        ...key('enter'),
        waitFor('Select role to act on'),
        settle,
        { type: 'capture', label: 'open' },
        ...actions,
      ],
    });
  }

  /** The number of the role a row names, `zion-role-07` is 7. */
  const numberOf = (row) => Number(/zion-role-(\d+)/.exec(row.text)[1]);

  test(
    'opens on the first row with a full page, and the pointer walks to the middle row, stays there while the list moves, and walks on to the last row',
    async () => {
      const downs = Array.from({ length: ROLES - 1 }, (_, index) => index + 1);
      const result = await inPicker(
        downs.flatMap((count) => press(`down${count}`, key('down')))
      );
      const open = pageOf(result.captures.open);
      expect(open).toHaveLength(PAGE);
      expect(open.map(numberOf)).toEqual(
        Array.from({ length: PAGE }, (_, i) => i + 1)
      );
      expect(pointerOf(open)).toBe(0);
      // the glyph and the highlight are the same row: the pointer is both
      expect(open.findIndex((row) => row.text.startsWith('›'))).toBe(0);
      expect(frameOf(result.captures.open).title).toContain(
        'Select role to act on:'
      );

      // what it did, key by key: the row that is under the pointer is the row
      // `count` keys down, and the page around it is as the rule says
      for (const count of downs) {
        const page = pageOf(result.captures[`down${count}`]);
        const { start, pointer } = windowOf(count, ROLES);
        expect(page.map(numberOf)).toEqual(
          Array.from({ length: PAGE }, (_, i) => start + i + 1)
        );
        expect(pointerOf(page)).toBe(pointer);
        expect(page[pointer].text.startsWith('›')).toBe(true);
        expect(numberOf(page[pointer])).toBe(count + 1);
      }
      // the rule, as numbers (key count, first role of the page, row of the pointer)
      for (const [count, first, row] of [
        [9, 1, 9],
        [10, 1, 10],
        [11, 2, 10],
        [25, 16, 10],
        [35, 26, 10],
        [36, 26, 11],
        [40, 26, 15],
        [44, 26, 19],
      ]) {
        const page = pageOf(result.captures[`down${count}`]);
        expect([numberOf(page[0]), pointerOf(page)]).toEqual([first, row]);
      }
    },
    TIMEOUT
  );

  test(
    'does not loop: past the last row the pointer stays, and past the first row too; going back up mirrors going down',
    async () => {
      const ups = Array.from({ length: ROLES - 1 }, (_, index) => index + 1);
      const result = await inPicker([
        // far past the end: the keys have no effect, and one Up proves where the pointer is
        ...key('down', ROLES + 5),
        ...press('past-end', key('up')),
        ...press('end', key('down')),
        ...ups.flatMap((count) => press(`up${count}`, key('up'))),
        // one more Up at the top has no effect, and one Down proves where the pointer is
        ...key('up', 3),
        ...press('after-top', key('down')),
      ]);
      const at = (label) => {
        const page = pageOf(result.captures[label]);
        return {
          first: numberOf(page[0]),
          row: pointerOf(page),
          role: numberOf(page[pointerOf(page)]),
        };
      };
      // 5 extra Downs at the end changed nothing: one Up is the second to last row
      expect(at('past-end')).toEqual({ first: 26, row: 18, role: ROLES - 1 });
      expect(at('end')).toEqual({ first: 26, row: 19, role: ROLES });
      for (const count of ups) {
        const active = ROLES - 1 - count;
        const { start, pointer } = windowOf(active, ROLES);
        expect(at(`up${count}`)).toEqual({
          first: start + 1,
          row: pointer,
          role: active + 1,
        });
      }
      // three extra Ups at the top changed nothing: one Down is the second row
      expect(at('after-top')).toEqual({ first: 1, row: 1, role: 2 });
    },
    TIMEOUT
  );

  test(
    'typing filters the list and puts the pointer on the first match, one ESC clears the query and the pointer goes back to the first row of the whole list',
    async () => {
      const result = await inPicker([
        ...press('scrolled', key('down', 30)),
        // every name has an r: the list stays as long, and the pointer goes to its first row
        ...press('same-list', [{ type: 'send', text: 'r' }]),
        ...press('narrowed', [{ type: 'send', text: 'ole-4' }]),
        ...press('narrowed-down', key('down', 3)),
        ...press('cleared', key('escape')),
      ]);
      const at = (label) => {
        const frame = frameOf(result.captures[label]);
        const page = frame.rows.slice(0, PAGE);
        return {
          title: frame.title.replace(/[─┐]+$/, '').trim(),
          roles: page.map(numberOf),
          row: pointerOf(page),
        };
      };
      expect(at('scrolled')).toMatchObject({
        roles: Array.from({ length: PAGE }, (_, i) => i + 21),
        row: 10,
      });
      expect(at('same-list')).toEqual({
        title: '┌ ? Select role to act on: query: r',
        roles: Array.from({ length: PAGE }, (_, i) => i + 1),
        row: 0,
      });
      // zion-role-40 to zion-role-45 are the names with a 4 after the dash: fewer rows than a page
      expect(at('narrowed')).toEqual({
        title: '┌ ? Select role to act on: query: role-4',
        roles: [40, 41, 42, 43, 44, 45],
        row: 0,
      });
      expect(at('narrowed-down').row).toBe(3);
      expect(at('cleared')).toEqual({
        title: '┌ ? Select role to act on:',
        roles: Array.from({ length: PAGE }, (_, i) => i + 1),
        row: 0,
      });
    },
    TIMEOUT
  );

  test(
    'Enter chooses the row under the pointer, whatever the page shows',
    async () => {
      const result = await inPicker([
        ...press('scrolled', key('down', 30)),
        ...key('enter'),
        waitFor('Ready to run\\?'),
        { type: 'sleep', ms: 800 },
        { type: 'capture', label: 'ready' },
      ]);
      expect(numberOf(pageOf(result.captures.scrolled)[10])).toBe(31);
      // the command the step shows names the role of the pointer, by its id
      expect(result.captures.ready.plain).toContain(`--role-id ${roleId(31)}`);
    },
    TIMEOUT
  );

  test(
    'in a window of 40 columns a name that does not fit takes the lines it needs, and the page still holds as many rows as it did',
    async () => {
      const positions = [1, 4, 14, 15, 16, 28, 40, 44];
      const keys = [];
      let pressed = 0;
      for (const position of positions) {
        keys.push(...press(`at${position}`, key('down', position - pressed)));
        pressed = position;
      }
      const result = await inPicker(keys, {
        longNames: true,
        size: { cols: 40 },
      });
      const screens = {};
      for (const position of [0, ...positions]) {
        const rows = frameOf(
          result.captures[position ? `at${position}` : 'open']
        ).rows;
        screens[`down ${position}`] = {
          pointer: pointerOf(rows),
          rows: rows.map((row) => row.text),
        };
      }
      expect(screens).toMatchSnapshot();
    },
    TIMEOUT
  );
});

suite(
  'the multi-select of the options editor on a terminal, a list with section headers longer than the page',
  () => {
    let home;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = createShellTestHome();
    });

    afterEach(() => {
      removeShellTestHome(home);
    });

    /**
     * `conn save` with no password: the Connection page opens, then the Ready
     * step, whose second row opens the editor of the options of the command. It
     * needs no tenant. `actions` start with the editor open.
     */
    function inEditor(actions) {
      return runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: {
          ...noCredentials,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        },
        args: CONN_SAVE,
        actions: [
          waitFor('Connection:'),
          settle,
          ...key('enter'),
          { type: 'send', text: 'secretpw' },
          ...key('enter'),
          waitFor('password: ••••••••', 8000),
          { type: 'sleep', ms: 400 },
          ...key('down'),
          { type: 'sleep', ms: 300 },
          ...key('enter'),
          waitFor('Ready to run\\?', 15000),
          settle,
          ...key('down'),
          { type: 'clear_output' },
          ...key('enter'),
          waitFor("Optional options for 'save'", 15000),
          { type: 'sleep', ms: 500 },
          { type: 'capture', label: 'closed' },
          ...actions,
        ],
      });
    }

    // The rows of the editor are the options of `conn save`: its own, then a
    // header for each section of the shared options. What they are is not what
    // the tests are about, so they read the list from the editor itself: the
    // closed list says where the headers are and how many options each holds.
    const headersOf = (rows) =>
      rows
        .map((row, index) => ({
          index,
          label: row.text,
          count: Number(/\((\d+)\)/.exec(row.text)?.[1]),
        }))
        .filter(({ label }) => label.startsWith('▸ '));

    let closed;
    let headers;
    let total;
    let result;
    let lastHeader;

    /** The editor with every section open, the pointer scrolled down to the end and back up, and a section folded and opened again while scrolled. */
    beforeAll(() => {
      home = createShellTestHome();
      try {
        closed = inEditor([]).captures.closed;
        headers = headersOf(listOf(closed));
        total =
          listOf(closed).length +
          headers.reduce((sum, { count }) => sum + count, 0);
        // the index of a header once the sections above it are open
        let open = 0;
        for (const header of headers) {
          header.opened = header.index + open;
          open += header.count;
        }
        lastHeader = headers.at(-1);
        const keys = [];
        // open the sections from the last to the first, so that each header is still where the closed list had it
        let at = 0;
        for (const header of [...headers].reverse()) {
          keys.push(
            ...key(
              at < header.index ? 'down' : 'up',
              Math.abs(header.index - at)
            )
          );
          keys.push(...key('space'));
          at = header.index;
        }
        keys.push(...key('up', at));
        const actions = [...keys, ...press('top', [])];
        for (let active = 1; active < total; active++) {
          actions.push(...press(`down${active}`, key('down')));
        }
        // far past the end: no effect, and one Up proves where the pointer is
        actions.push(...key('down', 5), ...press('past-end', key('up')));
        for (let active = total - 3; active >= 0; active--) {
          actions.push(...press(`up${active}`, key('up')));
        }
        // the last section, folded and opened again with the pointer on its header
        actions.push(...key('down', lastHeader.opened));
        actions.push(
          ...press('folded', key('space')),
          ...press('unfolded', key('space'))
        );
        result = inEditor(actions);
      } finally {
        removeShellTestHome(home);
      }
    }, TIMEOUT);

    test('the closed editor is a list shorter than the page: every row is shown, the sections are collapsed', () => {
      const rows = listOf(closed);
      expect(rows.length).toBeLessThan(PAGE);
      expect(headers.length).toBeGreaterThan(1);
      expect(headers.every(({ count }) => count > 0)).toBe(true);
      // own options first, then the headers, one row each
      expect(headers[0].index).toBeGreaterThan(0);
      expect(headers.map(({ index }) => index)).toEqual(
        Array.from(
          { length: headers.length },
          (_, i) => rows.length - headers.length + i
        )
      );
      expect(total).toBeGreaterThan(PAGE);
    });

    test('with every section open the page holds as many rows as it did, and the pointer follows the rule: to the middle row, along with the list, then to the last row; past the end it stays', () => {
      const list = [];
      const seen = (label, active) => {
        const rows = pageOf(result.captures[label]);
        const { start, pointer } = windowOf(active, total);
        expect(rows).toHaveLength(PAGE);
        // the row that is highlighted is the one the pointer rule says
        expect(pointerOf(rows)).toBe(pointer);
        rows.forEach((row, index) => {
          const slot = start + index;
          // a row is the same row in every frame it appears in
          expect(list[slot] ?? row.text.replace('›', ' ')).toBe(
            row.text.replace('›', ' ')
          );
          list[slot] = row.text.replace('›', ' ');
        });
        return rows;
      };
      seen('top', 0);
      for (let active = 1; active < total; active++)
        seen(`down${active}`, active);
      // the 5 Downs after the end had no effect: one Up is the second to last row
      seen('past-end', total - 2);
      // every row of the list was in a frame, and the headers are where the sections put them
      expect(list).toHaveLength(total);
      expect(list.every((row) => typeof row === 'string')).toBe(true);
      for (const header of headers) {
        expect(list[header.opened]).toMatch(/^▾ /);
        expect(list[header.opened]).toContain(`(${header.count})`);
      }
      expect(list.filter((row) => /^[▸▾] /.test(row))).toHaveLength(
        headers.length
      );
    });

    test('going back up from the end mirrors going down, and Up at the top stays at the top', () => {
      for (let active = total - 3; active >= 0; active--) {
        const rows = pageOf(result.captures[`up${active}`]);
        const { start, pointer } = windowOf(active, total);
        expect(pointerOf(rows)).toBe(pointer);
        // the first row of the page is the row the first frame of that position showed
        expect(rows[0].text).toBe(
          pageOf(result.captures[active ? `down${active}` : 'top'])[0].text
        );
        expect(start).toBe(active - pointer);
      }
    });

    test('folding the last section while the pointer is on its header shortens the list under the pointer, and opening it again gives the same page back', () => {
      const before = pageOf(result.captures[`down${lastHeader.opened}`]);
      const folded = pageOf(result.captures.folded);
      const shorter = total - lastHeader.count;
      const { start, pointer } = windowOf(lastHeader.opened, shorter);
      // the header is still under the pointer, now closed, and the page ends with it
      expect(pointerOf(folded)).toBe(pointer);
      expect(folded[pointer].text).toMatch(/^▸ /);
      expect(folded.at(-1).text).toBe(folded[pointer].text);
      expect(folded).toHaveLength(PAGE);
      expect(start).toBe(lastHeader.opened - pointer);
      const unfolded = pageOf(result.captures.unfolded);
      expect(unfolded.map((row) => row.text)).toEqual(
        before.map((row) => row.text)
      );
      expect(pointerOf(unfolded)).toBe(pointerOf(before));
    });
  }
);

suite('the journey debug list on a terminal, a list that loops', () => {
  const SESSIONS = 40;
  const JOURNEY_PAGE = 15;
  const MIDDLE = Math.floor(JOURNEY_PAGE / 2);
  const journey = (n) => `Login-${String(n).padStart(2, '0')}`;
  // one event that starts a session each: the first poll of the log tail finds them all
  const events = Array.from({ length: SESSIONS }, (_, index) => ({
    source: 'am-authentication',
    timestamp: `2026-12-20T07:00:${String(index).padStart(2, '0')}.000Z`,
    type: 'application/json',
    payload: {
      component: 'Authentication',
      eventName: 'AM-NODE-LOGIN-COMPLETED',
      transactionId: `00000000-0000-4000-8000-0000000000${String(index + 1).padStart(2, '0')}/0`,
      principal: [`user-${index + 1}`],
      entries: [
        {
          info: {
            treeName: journey(index + 1),
            nodeType: 'UsernameCollectorNode',
            displayName: 'Username',
            nodeOutcome: 'outcome',
            nodeId: `node-${index + 1}`,
          },
        },
      ],
    },
  }));

  let home;
  let fakeAm;
  let jwk;

  beforeAll(() => {
    ensureFrodoArtifact();
    jwk = JSON.stringify(
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        format: 'jwk',
      })
    );
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    removeShellTestHome(home);
  });

  /**
   * `debug journey` on a fake tenant whose log tail holds the starts of 40
   * sessions. The command needs a saved connection profile with a log API key,
   * which `conn save` writes without a login. `actions` start with the list
   * showing its tracked sessions.
   */
  async function inList(actions) {
    home = createShellTestHome();
    fakeAm = await startFakeAm({
      recordPath: path.join(home, 'requests.jsonl'),
      journey: 'service-account',
      logEvents: events,
      authnSettings: {
        alpha: {
          authenticationSessionsMaxDuration: 5,
          suspendedAuthenticationTimeout: 5,
        },
      },
    });
    const host = `http://127.0.0.1:${fakeAm.port}/am`;
    const profiles = path.join(home, 'Connections.json');
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      FRODO_CONNECTION_PROFILES_PATH: profiles,
      FRODO_NO_CACHE: 'true',
      FRODO_NO_PROMPT: '1',
      FRODO_TEST: '',
      FRODO_HOST: '',
      FRODO_REALM: '',
      FRODO_USERNAME: '',
      FRODO_PASSWORD: '',
      FRODO_SA_ID: '',
      FRODO_SA_JWK: '',
      FRODO_CREDENTIAL: '',
      FRODO_MASTER_KEY: noCredentials.FRODO_MASTER_KEY,
    };
    const saved = cp.spawnSync(
      binaryPath,
      [
        'conn',
        'save',
        host,
        'someone',
        'secret',
        '-m',
        'cloud',
        '--no-validate',
        '--no-sa',
        '--log-api-key',
        'key-id',
        '--log-api-secret',
        'key-secret',
      ],
      { input: '', encoding: 'utf8', env }
    );
    expect(saved.stdout + saved.stderr).toContain('Saved connection profile');
    return runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: profiles,
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
      },
      args: ['debug', 'journey', host, 'alpha', '--type', 'cloud'],
      actions: [
        waitFor(`\\(${SESSIONS} tracked\\)`),
        { type: 'wait_quiet', quietMs: 500, timeoutMs: 30000 },
        { type: 'capture', label: 'open' },
        ...actions,
      ],
    });
  }

  /** The rows of the sessions in a frame, in the order drawn (the header and the warnings of the panel are not rows of the list). */
  const sessionsOf = (capture) =>
    frameOf(capture)
      .rows.filter((row) => /Login-\d{2}/.test(row.text))
      .slice(0, JOURNEY_PAGE);
  const nameOf = (row) => /Login-\d{2}/.exec(row.text)[0];

  /**
   * Where the pointer is after each of these keys, and which session is
   * active, as the rule of a list that loops has it: Down moves the pointer
   * one row down until the middle row and the pointer then stays, whatever
   * the keys do; Up never moves it; a wrap from the last session to the first
   * and back does not either. The page is the sessions around the active one,
   * from the end of the list to its beginning and round.
   */
  function replay(moves) {
    let active = 0;
    let pointer = 0;
    const states = [{ active, pointer }];
    for (const move of moves) {
      const lastActive = active;
      const lastPointer = pointer;
      active = (active + (move === 'down' ? 1 : -1) + SESSIONS) % SESSIONS;
      if (lastActive < active && active - lastActive < JOURNEY_PAGE) {
        pointer = Math.min(
          MIDDLE,
          Math.min(lastPointer + 1, Math.max(active, lastPointer))
        );
      }
      states.push({ active, pointer });
    }
    return states;
  }

  // down the whole list and round to the first, further down, back up a little,
  // down, up past the first and round to the last
  const MOVES = [
    ...Array(SESSIONS).fill('down'),
    ...Array(9).fill('down'),
    ...Array(4).fill('up'),
    ...Array(2).fill('down'),
    ...Array(8).fill('up'),
    ...Array(2).fill('up'),
  ];

  test(
    'a looping list keeps the pointer where it is at the ends: it wraps from the last session to the first and back, and the page shows the end of the list above the first session',
    async () => {
      const result = await inList(
        MOVES.flatMap((move, index) => press(`move${index}`, key(move)))
      );
      const states = replay(MOVES);
      const open = sessionsOf(result.captures.open);
      expect(frameOf(result.captures.open).title).toContain(
        `(${SESSIONS} tracked)`
      );
      // the sessions are listed by their last event, which the poll stamps one at a time: the order is read, not assumed
      const list = open.map(nameOf);
      expect(open).toHaveLength(JOURNEY_PAGE);
      expect(pointerOf(open)).toBe(0);
      expect(open[0].text).toContain('›');
      const slots = [...list];
      MOVES.forEach((move, index) => {
        const { active, pointer } = states[index + 1];
        const rows = sessionsOf(result.captures[`move${index}`]);
        expect(rows).toHaveLength(JOURNEY_PAGE);
        // the highlighted row is the row of the pointer, and the one that has the glyph
        expect(pointerOf(rows)).toBe(pointer);
        expect(rows[pointer].text).toContain('›');
        rows.forEach((row, offset) => {
          const slot = (active - pointer + offset + SESSIONS * 2) % SESSIONS;
          // a session is the same session in every frame it appears in
          expect(slots[slot] ?? nameOf(row)).toBe(nameOf(row));
          slots[slot] = nameOf(row);
        });
      });
      // every session was in a frame, once
      expect(slots).toHaveLength(SESSIONS);
      expect(new Set(slots).size).toBe(SESSIONS);
      expect([...slots].sort()).toEqual(
        Array.from({ length: SESSIONS }, (_, index) => journey(index + 1))
      );
      // the rule, as rows: at the last session the page runs on into the first
      // ones, at the first session (after the wrap) the end of the list is above it
      const rowsAt = (index) =>
        sessionsOf(result.captures[`move${index}`]).map(nameOf);
      const last = rowsAt(SESSIONS - 2);
      expect(states[SESSIONS - 1]).toEqual({
        active: SESSIONS - 1,
        pointer: MIDDLE,
      });
      expect(last[MIDDLE]).toBe(slots[SESSIONS - 1]);
      expect(last.slice(MIDDLE + 1)).toEqual(
        slots.slice(0, JOURNEY_PAGE - MIDDLE - 1)
      );
      const wrapped = rowsAt(SESSIONS - 1);
      expect(states[SESSIONS]).toEqual({ active: 0, pointer: MIDDLE });
      expect(wrapped.slice(0, MIDDLE)).toEqual(slots.slice(SESSIONS - MIDDLE));
      expect(wrapped[MIDDLE]).toBe(slots[0]);
    },
    TIMEOUT
  );

  test(
    'Enter opens the session under the pointer, not the one at the top of the page',
    async () => {
      const result = await inList([
        ...press('scrolled', key('down', 20)),
        ...press('detail', key('enter')),
      ]);
      const rows = sessionsOf(result.captures.scrolled);
      const picked = nameOf(rows[pointerOf(rows)]);
      expect(rows[0].text).not.toContain(picked);
      expect(result.captures.detail.plain).toContain('Journey detail');
      expect(result.captures.detail.plain).toMatch(
        new RegExp(`Journey:\\s+${picked}`)
      );
    },
    TIMEOUT
  );
});
