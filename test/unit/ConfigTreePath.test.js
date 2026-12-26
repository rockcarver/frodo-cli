import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';
import {
  assertInside,
  encodedName,
  fileNameOf,
  idPath,
  isOneSafeSegment,
  nameInFolder,
  nameInStem,
  objectFilePath,
  objectFolderPath,
  pulledFilePath,
  PulledPaths,
  realmFolderOf,
  referencedFilePath,
  safeFileName,
  trimRealmSlashes,
} from '../../src/utils/ConfigTreePath.ts';

/**
 * A selector (-i, -n, --name) is an id or a name, never a path. The functions of
 * src/utils/ConfigTreePath.ts turn a selector into the name of a file or a folder of a
 * configuration tree, and a realm into the folder of that realm, without touching the file
 * system: whatever the value says, the result is one name inside the folder it is asked for, or
 * an error.
 *
 * The expected names are the file names of ids (`/` becomes `%2F`), checked against
 * sanitize-filename 1.6.5: `/ \ ? < > : | "` and control characters become `%XX`, `*` is removed,
 * a name that is only dots or a device name of Windows becomes empty, trailing dots go, and the
 * name is cut at 255 bytes.
 */

const FOLDER = '/work/tree/sync/connectors';

/** The value of a row is a string, or `[character, count]` for a long one. */
const value = (v) => (Array.isArray(v) ? v[0].repeat(v[1]) : v);

/** [selector, the file name of that id, without the extension] */
const FILE_NAMES = [
  ['x', 'x'],
  ['zion-a', 'zion-a'],
  ['a b', 'a b'],
  ['..', ''],
  ['.', ''],
  ['...', ''],
  ['../x', '..%2Fx'],
  ['x/../../y', 'x%2F..%2F..%2Fy'],
  ['/etc/passwd', '%2Fetc%2Fpasswd'],
  ['a/b', 'a%2Fb'],
  ['a%2Fb', 'a%2Fb'],
  ['a%2fb', 'a%2fb'],
  ['..%2Fx', '..%2Fx'],
  ['..foo', '..foo'],
  ['%2e%2e', '%2e%2e'],
  ['..\\x', '..%5Cx'],
  ['a\\b', 'a%5Cb'],
  ['C:\\x', 'C%3A%5Cx'],
  ['C:x', 'C%3Ax'],
  ['aC:b', 'aC%3Ab'],
  ['a\u0000b', 'a%00b'],
  ['a\nb', 'a%0Ab'],
  ['a\u0085b', 'a%C2%85b'], // a control character of the C1 block
  ['a?b', 'a%3Fb'],
  ['a<b>c', 'a%3Cb%3Ec'],
  ['a*b', 'ab'],
  ['a|b', 'a%7Cb'],
  ['a"b', 'a%22b'],
  ['a:b', 'a%3Ab'],
  ['a.', 'a'],
  ['a ', 'a%20'],
  [' a', ' a'],
  ['.hidden', '.hidden'],
  ['.json', '.json'],
  ['con', ''],
  ['CON', ''],
  ['nul.txt', ''],
  ['com1', ''],
  ['lpt9', ''],
  ['e\u0301', 'e\u0301'], // decomposed stays decomposed: nothing is normalised
  ['\u00e9', '\u00e9'],
  ['\uff0f', '\uff0f'], // a full width slash is not a separator
  ['\uff0e\uff0e', '\uff0e\uff0e'],
  ['a\u202eb', 'a\u202eb'], // the right-to-left override stays as typed
  // an id that does not fit in the 255 bytes of a file name with `.json` is cut at 241 bytes, at a whole character, and
  // gets `~` and the checksum of the complete id: 250 bytes, which leaves room for `.json`
  [['a', 300], 'a'.repeat(241) + '~e8722168'],
  [['é', 200], 'é'.repeat(120) + '~bf52c47b'],
  [['😀', 70], '😀'.repeat(60) + '~4a62e2af'],
  // a name of 250 bytes fits, and one of 251 does not: what the cut leaves at the end does not matter, the checksum ends the name
  ['a'.repeat(250), 'a'.repeat(250)],
  ['a'.repeat(249) + '.b', 'a'.repeat(241) + '~d5d42e11'],
  ['a'.repeat(249) + ' b', 'a'.repeat(241) + '~5c1f4232'],
  ['a'.repeat(248) + '. b', 'a'.repeat(241) + '~5d9f484c'],
];

describe('safeFileName', () => {
  it.each([
    ['plain', 'plain'],
    ['a/b', 'a%2Fb'],
    ['a*b', 'ab'],
    ['con', ''],
    ['..', ''],
    ['a.', 'a'],
    [['a', 300], 'a'.repeat(255)],
  ])('%j gives %j', (selector, expected) => {
    expect(safeFileName(value(selector))).toBe(expected);
  });
});

describe('fileNameOf', () => {
  it.each(FILE_NAMES)('%j is written by pull as %j', (selector, expected) => {
    const name = fileNameOf(value(selector));

    expect(name).toBe(expected);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(250);
  });

  it('never leaves a separator, and is the same name when applied again', () => {
    for (const [selector] of FILE_NAMES) {
      const name = fileNameOf(value(selector));

      expect(name).not.toMatch(/[/\\]/);
      expect(fileNameOf(name)).toBe(name);
    }
  });
});

describe('assertInside', () => {
  it.each([
    ['/w/dir', '/w/dir/x.json'],
    ['/w/dir', '/w/dir/a/b.json'],
    // two dots that do not make a segment of their own are a name
    ['/w/dir', '/w/dir/..foo'],
    ['/w/dir', '/w/dir/..%2Fx.json'],
    ['/w/dir', '/w/dir/.hidden'],
    ['sync/mappings', 'sync/mappings/x/x.json'],
    ['/w/dir/', '/w/dir/x'],
  ])('%s holds %s', (root, target) => {
    expect(() => assertInside(root, target)).not.toThrow();
  });

  it.each([
    ['the root itself', '/w/dir', '/w/dir'],
    ['the root with a slash', '/w/dir', '/w/dir/'],
    ['the parent', '/w/dir', '/w'],
    ['a sibling', '/w/dir', '/w/other/x.json'],
    ['a sibling that starts with the same letters', '/w/dir', '/w/dir-evil/x'],
    ['a sibling that continues the name', '/w/dir', '/w/dirs'],
    ['one level up', '/w/dir', '/w/dir/../x.json'],
    ['two levels up', '/w/dir', '/w/dir/../../x.json'],
    ['into and out of the folder', '/w/dir', '/w/dir/a/../../x'],
    ['an absolute path', '/w/dir', '/etc/passwd'],
    ['a relative root, one level up', 'sync/mappings', 'sync/x.json'],
    ['a relative root itself', 'sync/mappings', 'sync/mappings/.'],
  ])('refuses %s', (_, root, target) => {
    expect(() => assertInside(root, target)).toThrow(/not inside/);
  });
});

describe('objectFilePath', () => {
  // a plain name is found as before when it is one safe segment, else the file name of an id
  // is looked for
  it.each([
    ['csv', `${FOLDER}/csv.json`],
    ['a b', `${FOLDER}/a b.json`],
    ['con', `${FOLDER}/con.json`],
    ['a*b', `${FOLDER}/a*b.json`],
    ['a?b', `${FOLDER}/a?b.json`],
    ['a%2Fb', `${FOLDER}/a%2Fb.json`],
    ['..foo', `${FOLDER}/..foo.json`],
    ['...', `${FOLDER}/....json`],
    // an id that is one name but does not fit in a file name gets a shortened name
    [['a', 300], `${FOLDER}/${'a'.repeat(241)}~e8722168.json`],
    ['a/b', `${FOLDER}/a%2Fb.json`],
    ['../x', `${FOLDER}/..%2Fx.json`],
    ['../../x', `${FOLDER}/..%2F..%2Fx.json`],
    ['x/../../y', `${FOLDER}/x%2F..%2F..%2Fy.json`],
    ['/etc/passwd', `${FOLDER}/%2Fetc%2Fpasswd.json`],
    ['..\\x', `${FOLDER}/..%5Cx.json`],
    ['C:\\x', `${FOLDER}/C%3A%5Cx.json`],
    ['a\u0000b', `${FOLDER}/a%00b.json`],
    ['a\nb', `${FOLDER}/a%0Ab.json`],
    // a control character of the C1 block is not part of a plain name either
    ['a\u0085b', `${FOLDER}/a%C2%85b.json`],
    ['a\u009fb', `${FOLDER}/a%C2%9Fb.json`],
  ])('%j is the file %s', (selector, expected) => {
    expect(objectFilePath(FOLDER, value(selector))).toBe(expected);
  });

  it.each([['..'], ['.']])(
    '%j is not the name of an object, as it is not for a folder',
    (selector) => {
      expect(() => objectFilePath(FOLDER, selector)).toThrow(
        `'${selector}' does not name an object: an id or a name is not a path`
      );
    }
  );

  it('puts every file directly into its folder, whatever the selector says', () => {
    for (const [selector] of FILE_NAMES) {
      if (selector === '..' || selector === '.') continue;
      const file = objectFilePath(FOLDER, value(selector));

      expect(path.dirname(file)).toBe(FOLDER);
      expect(() => assertInside(FOLDER, file)).not.toThrow();
    }
  });

  it('finds the file name of an id when the caller makes the name first (the agent types)', () => {
    for (const [selector, expected] of FILE_NAMES) {
      expect(objectFilePath(FOLDER, fileNameOf(value(selector)))).toBe(
        `${FOLDER}/${expected}.json`
      );
    }
    // `a/b` is found as a%2Fb, a plain `a*b` as ab, and a device name as the file with no name
    expect(objectFilePath(FOLDER, fileNameOf('a/b'))).toBe(
      `${FOLDER}/a%2Fb.json`
    );
    expect(objectFilePath(FOLDER, fileNameOf('a*b'))).toBe(`${FOLDER}/ab.json`);
    expect(objectFilePath(FOLDER, fileNameOf('con'))).toBe(`${FOLDER}/.json`);
  });

  it('keeps a relative folder relative', () => {
    expect(objectFilePath('org-privileges', 'alphaOrgPrivileges')).toBe(
      'org-privileges/alphaOrgPrivileges.json'
    );
    expect(objectFilePath('org-privileges', '../x')).toBe(
      'org-privileges/..%2Fx.json'
    );
  });
});

describe('objectFolderPath', () => {
  const MAPPINGS = '/work/tree/sync/mappings';

  it.each([
    ['UserToUserJavascriptSync', `${MAPPINGS}/UserToUserJavascriptSync`],
    ['con', `${MAPPINGS}/con`],
    ['...', `${MAPPINGS}/...`],
    ['..foo', `${MAPPINGS}/..foo`],
    ['a/b', `${MAPPINGS}/a%2Fb`],
    ['../x', `${MAPPINGS}/..%2Fx`],
    ['../../x', `${MAPPINGS}/..%2F..%2Fx`],
    ['/etc/passwd', `${MAPPINGS}/%2Fetc%2Fpasswd`],
    ['..\\x', `${MAPPINGS}/..%5Cx`],
    ['a\u0000b', `${MAPPINGS}/a%00b`],
    ['a\u0085b', `${MAPPINGS}/a%C2%85b`],
    ['a\u009fb', `${MAPPINGS}/a%C2%9Fb`],
  ])('%j is the folder %s', (selector, expected) => {
    expect(objectFolderPath(MAPPINGS, selector)).toBe(expected);
  });

  it.each([['..'], ['.']])(
    '%j is not a folder of the tree: it would be the folder itself or its parent',
    (selector) => {
      expect(() => objectFolderPath(MAPPINGS, selector)).toThrow(
        `'${selector}' does not name an object: an id or a name is not a path`
      );
    }
  );

  it('a name that does not fit gets its shortened name as a folder, and a longer suffix leaves less room for it', () => {
    expect(objectFolderPath(MAPPINGS, 'a'.repeat(300))).toBe(
      `${MAPPINGS}/${'a'.repeat(241)}~e8722168`
    );
    // a type makes the name once, with the longest suffix of the object, and every file of the object has that name
    expect(objectFolderPath(MAPPINGS, 'a'.repeat(300), '.onCreate.js')).toBe(
      `${MAPPINGS}/${'a'.repeat(234)}~e8722168`
    );
    expect(objectFilePath(MAPPINGS, 'a'.repeat(300), '.onCreate.js')).toBe(
      `${MAPPINGS}/${'a'.repeat(234)}~e8722168.json`
    );
  });

  it('a file in the folder of an object is found with the same name', () => {
    for (const selector of ['x', 'a/b', '../x', 'con', 'a*b']) {
      const folder = objectFolderPath(MAPPINGS, selector);

      expect(path.dirname(objectFilePath(folder, selector))).toBe(folder);
      expect(path.basename(objectFilePath(folder, selector))).toBe(
        `${path.basename(folder)}.json`
      );
    }
  });
});

describe('trimRealmSlashes', () => {
  it.each([
    ['alpha', 'alpha'],
    ['/alpha', 'alpha'],
    ['alpha/', 'alpha'],
    ['//alpha//', 'alpha'],
    ['/parent/child', 'parent/child'],
    ['parent/child/', 'parent/child'],
    ['/', '/'],
    ['///', '/'],
    ['', ''],
    // only the slashes around it go: what is no realm stays one that is refused
    ['/..', '..'],
    ['parent//child', 'parent//child'],
    ['\\alpha', '\\alpha'],
    [' /alpha', ' /alpha'],
  ])('%j is the realm %j', (realm, expected) => {
    expect(trimRealmSlashes(realm)).toBe(expected);
  });
});

describe('realmFolderOf', () => {
  it.each([
    ['/', 'root'],
    ['alpha', 'alpha'],
    ['/alpha', 'alpha'],
    ['bravo', 'bravo'],
    ['/parent/child', 'parent/child'],
    ['parent/child', 'parent/child'],
    ['/a//b', 'a/b'],
    ['alpha/', 'alpha'],
    ['zion realm', 'zion realm'],
    ['..foo', '..foo'],
    ['a.b', 'a.b'],
    // a colon is an ordinary character, as long as it is not the `C:` that the library removes
    ['a:b', 'a:b'],
    ['c:x', 'c:x'],
    ['Login:SSO', 'Login:SSO'],
    ['/parent/urn:x:y', 'parent/urn:x:y'],
    ['a::b', 'a::b'],
  ])('the realm %j is the folder %j', (realm, expected) => {
    expect(realmFolderOf(realm)).toBe(expected);
  });

  it.each([
    [''],
    ['//'],
    ['..'],
    ['/..'],
    ['../alpha'],
    ['../../alpha'],
    ['alpha/..'],
    ['alpha/../bravo'],
    ['.'],
    ['./alpha'],
    ['a\\b'],
    ['..\\alpha'],
    ['C:\\x'],
    ['a?b'],
    ['a#b'],
    ['a%2e%2e'],
    ['%2e%2e'],
    ['a\u0000b'],
    ['a\tb'],
    ['a\u007fb'],
    ['..C:'],
    ['.C:.'],
    ['a/..C:'],
    ['/..C:/alpha'],
    ['C:'],
    ['ABC:x'],
    ['CC::'],
  ])('the realm %j is refused', (realm) => {
    expect(() => realmFolderOf(realm)).toThrow(
      `The realm '${realm}' is not '/', a name or a path of names.`
    );
  });
});

describe('isOneSafeSegment', () => {
  it.each([
    ['x'],
    ['zion-a'],
    ['a b'],
    ['a.b'],
    ['..foo'],
    ['foo..'],
    ['a..b'],
    ['...'],
    ['%2e%2e'],
    ['a%2Fb'],
    ['2.2_Agent'],
    ['a?b'],
    ['\u00e9'],
    // a colon is an ordinary character, as long as it is not the `C:` that the library removes
    ['a:b'],
    ['Login:SSO'],
    ['urn:x:y'],
    ['x:'],
    [':x'],
    ['a::b'],
    ['c:x'],
    ['CC'],
    ['C'],
  ])('%j is one safe segment', (candidate) => {
    expect(isOneSafeSegment(candidate)).toBe(true);
  });

  it.each([
    [''],
    ['.'],
    ['..'],
    ['a/b'],
    ['/a'],
    ['a/'],
    ['../x'],
    ['x/..'],
    ['a\\b'],
    ['..\\x'],
    ['a\u0000b'],
    ['a\tb'],
    ['a\nb'],
    ['a\u007fb'],
    ['a\u0085b'],
    // the library removes every `C:` from a path after the check
    ['C:'],
    ['..C:'],
    ['.C:.'],
    ['ABC:x'],
    ['CC::'],
    ['x.C:'],
  ])('%j is not', (candidate) => {
    expect(isOneSafeSegment(candidate)).toBe(false);
  });
});

describe('referencedFilePath', () => {
  // the folder a file reference is relative to, as a mapping keeps its files
  const BASE = '/w/tree/sync/mappings/m';

  /** [reference, the path that is read] */
  const INSIDE = [
    ['x.js', `${BASE}/x.js`],
    ['./x.js', `${BASE}/x.js`],
    ['sub/x.js', `${BASE}/sub/x.js`],
    ['sub/../x.js', `${BASE}/x.js`],
    ['a/b/../c.js', `${BASE}/a/c.js`],
    // a path that goes above the folder and comes back is the file that it names
    ['../m/x.js', `${BASE}/x.js`],
    ['sub/../../m/x.js', `${BASE}/x.js`],
    // two dots that do not make a segment of their own are a name
    ['a..b.js', `${BASE}/a..b.js`],
    ['..foo.js', `${BASE}/..foo.js`],
    ['foo..', `${BASE}/foo..`],
    ['...', `${BASE}/...`],
    ['.hidden', `${BASE}/.hidden`],
    ['%2e%2e/x', `${BASE}/%2e%2e/x`],
    ['..%2Fx.js', `${BASE}/..%2Fx.js`],
    // a backslash separates on every platform
    ['sub\\x.js', `${BASE}/sub/x.js`],
    ['.\\x.js', `${BASE}/x.js`],
    // what pull writes
    ['m.source.js', `${BASE}/m.source.js`],
    [
      'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/a%2Fb.js',
      `${BASE}/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/a%2Fb.js`,
    ],
    ['logo/en.html', `${BASE}/logo/en.html`],
    ['welcome.en.html', `${BASE}/welcome.en.html`],
    ['0.1/en.html', `${BASE}/0.1/en.html`],
    // the result is the folder joined to the reference, as before
    ['é.js', `${BASE}/é.js`],
    ['a b.js', `${BASE}/a b.js`],
    // a colon is an ordinary character, as long as the reference does not start with a drive letter and
    // holds no `C:` that the library removes
    ['ab:c.js', `${BASE}/ab:c.js`],
    ['sub/a:b.js', `${BASE}/sub/a:b.js`],
    ['Login:SSO.onCreate.js', `${BASE}/Login:SSO.onCreate.js`],
    ['xy:', `${BASE}/xy:`],
    [':x', `${BASE}/:x`],
    ['x.js:stream', `${BASE}/x.js:stream`],
    ['urn:x:y.js', `${BASE}/urn:x:y.js`],
    ['sub\\a:b.js', `${BASE}/sub/a:b.js`],
    ['sub/c:x.js', `${BASE}/sub/c:x.js`],
    ['Cx.js', `${BASE}/Cx.js`],
  ];

  it.each(INSIDE)('the reference %j is the file %s', (reference, expected) => {
    expect(referencedFilePath(BASE, reference)).toBe(expected);
  });

  it('gives what path.join gave for a reference that has no backslash', () => {
    for (const [reference] of INSIDE.filter(([r]) => !r.includes('\\'))) {
      expect(referencedFilePath(BASE, reference)).toBe(
        path.join(BASE, reference)
      );
    }
  });

  it('keeps a relative folder relative, and a folder with a trailing slash', () => {
    expect(
      referencedFilePath('email-templates/welcome', 'welcome.en.html')
    ).toBe('email-templates/welcome/welcome.en.html');
    expect(referencedFilePath(`${BASE}/`, 'x.js')).toBe(`${BASE}/x.js`);
    expect(() => referencedFilePath('email-templates/welcome', '../x')).toThrow(
      "The file reference '../x' must stay inside the config folder."
    );
  });

  /** [what is wrong with the reference, the reference] */
  const REFUSED = [
    ['one level up', '../x.js'],
    ['two levels up', '../../x.js'],
    ['many levels up', '../../../../../../etc/passwd'],
    ['up, after going down', 'a/../../x.js'],
    ['a sibling folder', '../m2/x.js'],
    ['the parent', '..'],
    ['the parent with a slash', '../'],
    ['the folder itself', '.'],
    ['the folder itself with a slash', './'],
    ['the folder itself by way of a sub folder', 'sub/..'],
    ['a backslash for the slash', '..\\x.js'],
    ['two backslashes', '..\\..\\x.js'],
    ['a backslash that starts the path', '\\..\\x.js'],
    ['a backslash after a folder', 'a\\..\\..\\x.js'],
    ['both separators', '..\\../x.js'],
    ['an absolute path', '/etc/passwd'],
    ['an absolute path that names a file of the folder', `${BASE}/x.js`],
    ['a path of the root', '/'],
    ['a network path', '\\\\server\\share\\x.js'],
    ['a network path with slashes', '//server/share/x.js'],
    ['a drive letter and a backslash', 'C:\\x.js'],
    ['a drive letter and a slash', 'C:/x.js'],
    ['a drive letter and a relative name', 'c:x.js'],
    // the library removes every `C:` from a path after the check (and `\\` becomes `/`)
    ['a letter and a colon at the start is a drive letter', 'a:b.js'],
    ['`C:` in a name', 'ABC:x.js'],
    ['`C:` in a folder after a colon', 'a:b/C:x.js'],
    ['`C:` that the removal of another `C:` would leave', 'CC::x.js'],
    ['two dots that become a segment when `C:` is removed', '..C:/x.js'],
    ['the same, three levels deep', '..C:/..C:/..C:/canary.txt'],
    ['one dot, `C:`, one dot', '.C:./x.js'],
    ['`C:` and a backslash', '..C:\\x.js'],
    ['a drive letter before two dots', 'C:..\\x.js'],
    ['a lower case drive letter before two dots', 'c:..\\x.js'],
    ['after a folder', 'a/..C:/x.js'],
    ['an empty reference', ''],
    ['a NUL character', 'x\u0000.js'],
    ['a NUL character after a folder that goes up', '../x\u0000'],
    ['a line feed', 'a\nb.js'],
    ['a tab', 'a\tb.js'],
    ['an escape character', '\u001b[31mx.js'],
    ['a DEL character', 'a\u007fb.js'],
    ['a control character of the C1 block', 'a\u0085b.js'],
  ];

  it.each(REFUSED)('refuses %s: %j', (_, reference) => {
    expect(() => referencedFilePath(BASE, reference)).toThrow(
      /^The file reference '.*' must stay inside the config folder\.$/
    );
  });

  it.each([[undefined], [null], [5], [true], [{ file: 'x.js' }], [['x.js']]])(
    'refuses a reference that is not a string: %j',
    (reference) => {
      expect(() => referencedFilePath(BASE, reference)).toThrow(
        /^The file reference '.*' must stay inside the config folder\.$/
      );
    }
  );

  it('says what it refused: the message holds the reference as it was written', () => {
    expect(() => referencedFilePath(BASE, '../../x.js')).toThrow(
      "The file reference '../../x.js' must stay inside the config folder."
    );
    expect(() => referencedFilePath(BASE, '..\\x.js')).toThrow(
      "The file reference '..\\x.js' must stay inside the config folder."
    );
    expect(() => referencedFilePath(BASE, '')).toThrow(
      "The file reference '' must stay inside the config folder."
    );
    expect(() => referencedFilePath(BASE, undefined)).toThrow(
      "The file reference 'undefined' must stay inside the config folder."
    );
  });

  it('shows a control character as an escape, so that the message cannot carry one', () => {
    let message = '';
    try {
      referencedFilePath(BASE, '../x\u001b[2Jy\u0000');
    } catch (error) {
      message = error.message;
    }

    expect(message).toBe(
      "The file reference '../x\\u001b[2Jy\\u0000' must stay inside the config folder."
    );
    // eslint-disable-next-line no-control-regex
    expect(message).not.toMatch(/[\u0000-\u001f]/);
  });

  it('answers a path inside the folder for every reference it does not refuse', () => {
    const references = [
      ...INSIDE.map(([reference]) => reference),
      'a/./b.js',
      'a//b.js',
      'a/b/c/d/../../e.js',
    ];
    for (const reference of references) {
      expect(() =>
        assertInside(BASE, referencedFilePath(BASE, reference))
      ).not.toThrow();
    }
  });

  it('never answers a path that is outside the folder, for any reference made of these parts', () => {
    const parts = ['..', '.', 'a', '..a', 'a..', '', '\\', '/', 'C:', '%2e%2e'];
    const outside = [];
    let answered = 0;
    let refused = 0;
    for (const first of parts) {
      for (const second of parts) {
        for (const third of parts) {
          for (const separator of ['/', '\\']) {
            const reference = [first, second, third].join(separator);
            let answer;
            try {
              answer = referencedFilePath(BASE, reference);
            } catch {
              refused++;
              continue;
            }
            answered++;
            const relative = path.relative(BASE, answer);
            if (
              relative === '' ||
              path.isAbsolute(relative) ||
              relative.split(path.sep)[0] === '..'
            ) {
              outside.push(reference);
            }
          }
        }
      }
    }

    expect(outside).toEqual([]);
    // the table is not empty on either side
    expect(answered).toBeGreaterThan(100);
    expect(refused).toBeGreaterThan(100);
  });
});

/**
 * The library rewrites a path AFTER the check: `getFilePath` turns every `\\` into `/`, removes every
 * `C:` (so `..C:` becomes `..`, and `.C:.` becomes `..`) and puts the working directory in front. A
 * check that judges the text before the rewrite is judged here on the text after it, with the real
 * function of the library: whatever a helper answers, or lets through, must stay inside the
 * folder, folder and answer both put through `getFilePath`.
 */
describe('the paths after the library has rewritten them', () => {
  const WORK = '/w/tree';
  let before;
  beforeAll(() => {
    before = state.getDirectory();
    state.setDirectory(WORK);
  });
  afterAll(() => {
    state.setDirectory(before);
  });

  const real = (file) => frodo.utils.getFilePath(file);
  /** The names of the files that the answer and the folder are in the end, and whether the answer is inside. */
  const staysInside = (folder, answer) => {
    try {
      assertInside(real(folder), real(answer));
      return true;
    } catch {
      return false;
    }
  };

  it('is what the rows below take it to be: `\\` is `/`, `C:` goes, the working directory comes first', () => {
    expect(real('a\\b')).toBe(`${WORK}/a/b`);
    expect(real('a/..C:/b')).toBe(`${WORK}/a/../b`);
    expect(real('.C:./b')).toBe(`${WORK}/../b`);
    expect(real('x:y')).toBe(`${WORK}/x:y`);
    expect(real('c:x')).toBe(`${WORK}/c:x`);
  });

  describe('referencedFilePath', () => {
    const FOLDERS = [
      'email-templates/t1',
      'realms/alpha/scripts',
      `${WORK}/endpoints/e1`,
      'terms-conditions',
    ];
    const REFERENCES = [
      '..C:/x.js',
      '..C:/..C:/x.js',
      '..C:/..C:/..C:/canary.txt',
      '..C:/..C:/..C:/..C:/..C:/canary.txt',
      '.C:./x.js',
      '.C:./.C:./x.js',
      '..C:\\x.js',
      'C:..\\x.js',
      'c:..\\x.js',
      'a/..C:/..C:/x.js',
      'sub/..C:/x.js',
      '..C:',
      '.C:.',
      'C:',
      'a:b.js',
      'ABC:x.js',
      'sub/ABC:x.js',
      'CC::x.js',
    ];

    it.each(FOLDERS.flatMap((folder) => REFERENCES.map((r) => [folder, r])))(
      'in %s the reference %j is refused, so what the library makes of it is never read',
      (folder, reference) => {
        expect(() => referencedFilePath(folder, reference)).toThrow(
          `The file reference '${reference}' must stay inside the config folder.`
        );
      }
    );

    it('answers a path that is inside the folder in the end, for every reference made of these parts', () => {
      const parts = [
        '..',
        '.',
        'a',
        '..a',
        '',
        'C:',
        '..C:',
        '.C:.',
        'c:',
        ':',
        '\\',
        '%2e%2e',
      ];
      const outside = [];
      let answered = 0;
      for (const folder of FOLDERS) {
        for (const first of parts) {
          for (const second of parts) {
            for (const third of parts) {
              for (const separator of ['/', '\\']) {
                const reference = [first, second, third].join(separator);
                let answer;
                try {
                  answer = referencedFilePath(folder, reference);
                } catch {
                  continue;
                }
                answered++;
                if (!staysInside(folder, answer)) {
                  outside.push(`${folder} + ${reference} = ${answer}`);
                }
              }
            }
          }
        }
      }

      expect(outside).toEqual([]);
      expect(answered).toBeGreaterThan(500);
    });
  });

  describe('the names of objects (objectFilePath, objectFolderPath, fileNameOf)', () => {
    const FOLDERS = [
      'sync/mappings',
      `${WORK}/realms/alpha/journeys`,
      'mappings',
    ];
    const NAMES = [
      '..C:',
      '.C:.',
      '..C:..C:',
      'C:',
      'c:',
      'a:b',
      'x..C:',
      '..C:x',
      'C:\\x',
      '..C:/x',
      '../x',
      '..',
      '.',
      'a/b',
    ];

    it.each(FOLDERS.flatMap((folder) => NAMES.map((n) => [folder, n])))(
      'in %s the name %j is a file and a folder of that folder in the end',
      (folder, name) => {
        let folderOfName;
        try {
          folderOfName = objectFolderPath(folder, name);
          expect(staysInside(folder, folderOfName)).toBe(true);
          expect(
            staysInside(folderOfName, objectFilePath(folderOfName, name))
          ).toBe(true);
        } catch (error) {
          // `.` and `..` do not name an object
          expect(error.message).toContain('does not name an object');
        }
        if (name === '..' || name === '.') {
          expect(() => objectFilePath(folder, name)).toThrow(
            'does not name an object'
          );
          return;
        }
        const file = objectFilePath(folder, name);
        expect(staysInside(folder, file)).toBe(true);
        expect(path.dirname(real(file))).toBe(real(folder).replace(/\/$/, ''));
      }
    );

    it('a name that holds `C:` is looked up as the file name of an id: the colon is written as %3A', () => {
      expect(objectFilePath('sync/mappings', '..C:')).toBe(
        'sync/mappings/..C%3A.json'
      );
      expect(objectFolderPath('sync/mappings', '..C:')).toBe(
        'sync/mappings/..C%3A'
      );
      expect(objectFilePath('sync/mappings', 'ABC:x')).toBe(
        'sync/mappings/ABC%3Ax.json'
      );
    });

    it('any other colon is an ordinary character of a name: the file is the name as it is', () => {
      for (const name of ['a:b', 'Login:SSO', 'urn:x:y', 'x:', ':x', 'c:x']) {
        expect(objectFilePath('sync/mappings', name)).toBe(
          `sync/mappings/${name}.json`
        );
        expect(objectFolderPath('sync/mappings', name)).toBe(
          `sync/mappings/${name}`
        );
        expect(real(objectFilePath('sync/mappings', name))).toBe(
          `${WORK}/sync/mappings/${name}.json`
        );
      }
    });

    it('a file name of an id is the same after the library has rewritten the path', () => {
      for (const value of [
        ...NAMES,
        'a'.repeat(300),
        'é:',
        '\\..C:\\',
        'C:C:C:',
      ]) {
        const name = fileNameOf(value);

        expect(name).not.toMatch(/[:\\/]/);
        expect(real(`d/${name}.json`)).toBe(`${WORK}/d/${name}.json`);
      }
    });
  });

  describe('realmFolderOf', () => {
    it.each([
      ['..C:'],
      ['.C:.'],
      ['a/..C:'],
      ['/..C:/alpha'],
      ['C:'],
      ['ABC:x'],
    ])('the realm %j is refused: the library would make it %s', (realm) => {
      expect(() => realmFolderOf(realm)).toThrow(
        `The realm '${realm}' is not '/', a name or a path of names.`
      );
    });

    it('the folder of every realm that is not refused is a folder of the realms folder in the end', () => {
      const parts = [
        '..',
        '.',
        'a',
        '..a',
        'C:',
        '..C:',
        '.C:.',
        '',
        'b',
        '\\',
      ];
      const outside = [];
      let answered = 0;
      for (const first of parts) {
        for (const second of parts) {
          for (const lead of ['', '/']) {
            const realm = `${lead}${first}/${second}`;
            let folder;
            try {
              folder = realmFolderOf(realm);
            } catch {
              continue;
            }
            answered++;
            if (!staysInside('realms', `realms/${folder}/x`))
              outside.push(realm);
          }
        }
      }

      expect(outside).toEqual([]);
      expect(answered).toBeGreaterThan(10);
    });
  });
});

/**
 * The safety argument as a test, not as a comment. `getFilePath` of the library rewrites a path after
 * a helper has judged it: it reads `\` as `/` and removes every `C:` (case-sensitive), and nothing
 * else. The helpers refuse exactly that, and a plain colon is an ordinary character. A systematic
 * corpus (every concatenation of up to five of the pieces below) is put through the helpers and,
 * for everything that a helper ACCEPTS, through the real function with a temporary folder as the
 * working directory: the library must leave the path as the helper built it (what the helper
 * judged is what is read), and the path must be inside the folder. A change of the library that
 * rewrites more, or a helper that forgets one of the two rewrites, shows up here.
 */
describe('what a helper accepts is what the library reads (the real getFilePath over a corpus)', () => {
  const PIECES = [
    '..',
    '.',
    'C:',
    'c:',
    ':',
    '\\',
    '/',
    '%3A',
    '\uff1a',
    'a',
    'x.js',
    'CC::',
    'C',
  ];
  const MAX_PIECES = 5;

  let dir;
  let before;
  beforeAll(() => {
    before = state.getDirectory();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-tree-path-'));
    state.setDirectory(dir);
  });
  afterAll(() => {
    state.setDirectory(before);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Every concatenation of up to `max` pieces, the empty string first. */
  const corpus = function* (max = MAX_PIECES) {
    const walk = function* (prefix, depth) {
      yield prefix;
      if (depth === max) return;
      for (const piece of PIECES) yield* walk(prefix + piece, depth + 1);
    };
    yield* walk('', 0);
  };

  const real = (file) => frodo.utils.getFilePath(file);
  /** Whether the target is strictly inside the folder (relative to the working directory). */
  const insideOf = (folder, target) => {
    const relative = path.relative(path.join(dir, folder), target);
    return (
      relative !== '' &&
      !path.isAbsolute(relative) &&
      relative.split(path.sep)[0] !== '..'
    );
  };
  /** Whether the library reads the path as it was built, and that path is inside the folder. */
  const readAsBuilt = (folder, built) =>
    real(built) === path.join(dir, built) && insideOf(folder, real(built));

  /** The accepted and the refused references, and the ones that the library would read differently. */
  const referencesOf = (helper, folder, max = MAX_PIECES) => {
    const violations = [];
    let accepted = 0;
    let refused = 0;
    for (const reference of corpus(max)) {
      let built;
      try {
        built = helper(folder, reference);
      } catch {
        refused++;
        continue;
      }
      accepted++;
      if (!readAsBuilt(folder, built)) violations.push(reference);
    }
    return { accepted, refused, violations };
  };

  it('references: what referencedFilePath accepts is read as it was judged, inside the folder', () => {
    const { accepted, refused, violations } = referencesOf(
      referencedFilePath,
      'email-templates/t1'
    );

    expect(violations.slice(0, 5)).toEqual([]);
    // the corpus has both kinds in it
    expect(accepted).toBeGreaterThan(50000);
    expect(refused).toBeGreaterThan(50000);
  });

  it('references: the same in a deeper folder, up to four pieces', () => {
    const { accepted, violations } = referencesOf(
      referencedFilePath,
      'realms/alpha/themes/t1',
      4
    );

    expect(violations.slice(0, 5)).toEqual([]);
    expect(accepted).toBeGreaterThan(1000);
  });

  it('the corpus can fail: a helper that forgets `C:`, one that forgets the backslash and one that only joins are found', () => {
    /** The helper as it is, without one of its tests. */
    const helperWithout =
      ({ backslash, c }) =>
      (folder, reference) => {
        const text = backslash ? reference.replaceAll('\\', '/') : reference;
        if (/\p{Cc}|^[A-Za-z]:/u.test(text) || text.startsWith('/')) {
          throw new Error('refused');
        }
        if (c && text.includes('C:')) throw new Error('refused');
        const built = path.join(folder, text);
        assertInside(folder, built);
        return built;
      };
    const folder = 'email-templates/t1';
    const complete = helperWithout({ backslash: true, c: true });

    expect(referencesOf(complete, folder, 3).violations).toEqual([]);
    expect(
      referencesOf(helperWithout({ backslash: true, c: false }), folder, 3)
        .violations
    ).toContain('..C:');
    expect(
      referencesOf(helperWithout({ backslash: false, c: true }), folder, 3)
        .violations
    ).toContain('..\\');
    expect(
      referencesOf((f, r) => path.join(f, r), folder, 3).violations
    ).toEqual(expect.arrayContaining(['..C:', '..\\']));
  });

  it('names: what isOneSafeSegment accepts is read as it is, and so is every file and folder of objectFilePath and objectFolderPath', () => {
    const folder = 'realms/alpha/scripts/scripts-config';
    const violations = [];
    let safe = 0;
    for (const name of corpus()) {
      if (isOneSafeSegment(name)) {
        safe++;
        if (real(name) !== path.join(dir, name)) violations.push(name);
      }
    }
    // the file names of ids are slower to make: up to four pieces
    let objects = 0;
    for (const name of corpus(4)) {
      let objectFolder;
      try {
        const file = objectFilePath(folder, name);
        objects++;
        if (!readAsBuilt(folder, file)) violations.push(`file ${name}`);
        objectFolder = objectFolderPath(folder, name);
      } catch {
        // `.` and `..` do not name an object
        continue;
      }
      if (!readAsBuilt(folder, objectFolder)) violations.push(`folder ${name}`);
      // the file in the folder of the object (a journey, a mapping)
      if (!readAsBuilt(objectFolder, objectFilePath(objectFolder, name))) {
        violations.push(`file in folder ${name}`);
      }
    }

    expect(violations.slice(0, 5)).toEqual([]);
    expect(safe).toBeGreaterThan(50000);
    expect(objects).toBeGreaterThan(20000);
  });

  it('realms: the folder of a realm that realmFolderOf accepts is read as it is, inside the realms folder', () => {
    const violations = [];
    let accepted = 0;
    for (const realm of corpus()) {
      let folder;
      try {
        folder = realmFolderOf(realm);
      } catch {
        continue;
      }
      accepted++;
      const built = `realms/${folder}/scripts/scripts-config/x.json`;
      if (!readAsBuilt('realms', built)) violations.push(realm);
      if (folder.split('/').some((part) => part === '.' || part === '..')) {
        violations.push(`dot part ${realm}`);
      }
    }

    expect(violations.slice(0, 5)).toEqual([]);
    expect(accepted).toBeGreaterThan(50000);
  });
});

/**
 * The one gate that every file of a pull passes before `getFilePath(..., true)` creates the folders of
 * the path: the file is inside the config folder, or the pull of that object stops.
 */
describe('pulledFilePath', () => {
  it.each([
    ['realms/alpha/journeys/Login/Login.json'],
    ['custom-nodes/nodes/My Node/My Node.js'],
    ['raw//openidm/config/cluster.json'],
    ['a:b.json'],
    ['..foo.json'],
    ['foo..'],
    ['.hidden/x.json'],
    ['a/./b.json'],
    ['x'],
    [`${'n'.repeat(250)}.json`],
    [`${'é'.repeat(125)}.json`],
  ])('lets %j through, unchanged', (relative) => {
    expect(pulledFilePath(relative)).toBe(relative);
  });

  it.each([
    ['../x', "goes up with '..'"],
    ['a/../../x', "goes up with '..'"],
    ['..', "goes up with '..'"],
    ['a/..', "goes up with '..'"],
    ['/x', 'is an absolute path'],
    ['/', 'is an absolute path'],
    ['a\\b', 'holds a backslash'],
    ['..\\x', 'holds a backslash'],
    ['C:/x', "holds 'C:'"],
    ['..C:/x', "holds 'C:'"],
    ['.C:./x', "holds 'C:'"],
    ['ABC:x.json', "holds 'C:'"],
    ['c:/x', 'is an absolute path'],
    ['c:', 'is an absolute path'],
    ['a\u0000b', 'holds a control character'],
    ['a\nb', 'holds a control character'],
    ['a\u0085b', 'holds a control character'],
    ['a/\tb', 'holds a control character'],
  ])('refuses %j: it %s', (relative, why) => {
    expect(() => pulledFilePath(relative)).toThrow(
      new RegExp(`must stay inside the config folder: it ${why}\\.$`)
    );
  });

  it.each([[''], ['.'], ['./'], [undefined], [null], [42], [{}], [['a']]])(
    'refuses %j: a file needs a path',
    (relative) => {
      expect(() => pulledFilePath(relative)).toThrow(
        'A file of the config folder needs a path.'
      );
    }
  );

  it('writes a control character in the message as text, so that it cannot change what the terminal shows', () => {
    expect(() => pulledFilePath('a\u001b[31mb/..')).toThrow(
      "The path 'a\\u001b[31mb/..' must stay inside"
    );
  });

  it('refuses a name of more than 255 bytes, naming it, and lets 255 through', () => {
    expect(pulledFilePath(`d/${'n'.repeat(255)}`)).toBe(`d/${'n'.repeat(255)}`);
    expect(() => pulledFilePath(`d/${'n'.repeat(256)}`)).toThrow(
      `The file name '${'n'.repeat(100)}...' is longer than 255 bytes, extension included, so it cannot be the name of a file.`
    );
    // bytes, not characters
    expect(() => pulledFilePath(`d/${'é'.repeat(128)}`)).toThrow(
      'is longer than 255 bytes'
    );
    expect(pulledFilePath(`d/${'é'.repeat(127)}`)).toBe(`d/${'é'.repeat(127)}`);
  });

  describe('with the files of the pull so far', () => {
    it('lets the same file through twice: it is the same file', () => {
      const written = new PulledPaths();

      expect(pulledFilePath('themes/A/A.json', written)).toBe(
        'themes/A/A.json'
      );
      expect(pulledFilePath('themes/A/A.json', written)).toBe(
        'themes/A/A.json'
      );
      expect(pulledFilePath('themes//A/./A.json', written)).toBe(
        'themes//A/./A.json'
      );
    });

    it.each([
      ['a file that differs in case', 'themes/A/A.json', 'themes/a/a.json'],
      [
        'a folder that differs in case',
        'themes/Login/n.json',
        'themes/login/x.json',
      ],
      [
        'a name in two Unicode forms',
        'themes/\u00e9/x.json',
        'themes/e\u0301/x.json',
      ],
      ['an upper case letter with an accent', 'x/\u00c9.json', 'x/\u00e9.json'],
    ])(
      'refuses %s, so that the later object does not replace the earlier one',
      (_what, first, second) => {
        const written = new PulledPaths();
        pulledFilePath(first, written);

        expect(() => pulledFilePath(second, written)).toThrow(
          /is the same as .* on a file system that ignores case or Unicode form \(or reads a character that is not text as another one\), and that one was pulled already\.$/
        );
        // nothing of the refused path was kept: the first one is still the one that was pulled
        expect(() => pulledFilePath(first, written)).not.toThrow();
      }
    );

    it('shows the two names of a collision with their escapes, so that names that look alike are told apart', () => {
      const written = new PulledPaths();
      pulledFilePath('esvs/variables/\u00e9.json', written);

      expect(() =>
        pulledFilePath('esvs/variables/e\u0301.json', written)
      ).toThrow(
        'The path "esvs/variables/e\\u0301.json" is the same as "esvs/variables/\\u00e9.json" on a file system'
      );
    });

    it('takes two lone surrogates for one name: a file system writes both as U+FFFD', () => {
      const written = new PulledPaths();
      pulledFilePath('esvs/variables/\ud800.json', written);

      expect(() =>
        pulledFilePath('esvs/variables/\ud801.json', written)
      ).toThrow('is the same as');
    });

    it('keeps no state between two pulls: a pull without the map checks nothing of the sort', () => {
      const first = new PulledPaths();
      pulledFilePath('themes/A/A.json', first);

      expect(pulledFilePath('themes/a/a.json', new PulledPaths())).toBe(
        'themes/a/a.json'
      );
      expect(pulledFilePath('themes/a/a.json')).toBe('themes/a/a.json');
    });

    it('refuses a second object whose name becomes the same file name, naming both', () => {
      const written = new PulledPaths();
      written.owner = 'a/b';
      pulledFilePath('esvs/variables/a%2Fb.json', written);

      written.owner = 'a%2Fb';
      expect(() =>
        pulledFilePath('esvs/variables/a%2Fb.json', written)
      ).toThrow(
        'The file "esvs/variables/a%2Fb.json" is the file of "a%2Fb" and of "a/b", which was pulled already: two names that become one file name.'
      );
      // the same object writes its file again (a check before the write, and the write itself)
      written.owner = 'a/b';
      expect(() =>
        pulledFilePath('esvs/variables/a%2Fb.json', written)
      ).not.toThrow();
    });

    it('lets two objects share a folder: only a file belongs to one object', () => {
      const written = new PulledPaths();
      written.owner = 'one';
      pulledFilePath('esvs/variables/one.json', written);
      written.owner = 'two';

      expect(() =>
        pulledFilePath('esvs/variables/two.json', written)
      ).not.toThrow();
    });

    it('does not compare owners when one of them is not known', () => {
      const written = new PulledPaths();
      pulledFilePath('x/a.json', written);
      written.owner = 'late';

      expect(() => pulledFilePath('x/a.json', written)).not.toThrow();
      written.owner = 'other';
      // the first owner that is known is kept: 'late' wrote it first
      expect(() => pulledFilePath('x/a.json', written)).toThrow(
        'two names that become one file name'
      );
    });

    it('lets different names through that only look alike', () => {
      const written = new PulledPaths();
      pulledFilePath('themes/a/a.json', written);

      for (const other of [
        'themes/b/b.json',
        'themes/a_/a_.json',
        'themes/a%2Fb/a%2Fb.json',
        'Themes2/a/a.json',
      ]) {
        expect(() => pulledFilePath(other, written)).not.toThrow();
      }
    });
  });
});

describe('nameInFolder and nameInStem', () => {
  it.each([
    ['Login', 'Login'],
    ['My Theme', 'My Theme'],
    ['alpha_user', 'alpha_user'],
    ['ünï', 'ünï'],
    ['a:b', 'a:b'],
    ['Login:SSO', 'Login:SSO'],
    ['..foo', '..foo'],
    ['.hidden', '.hidden'],
    ['a.b', 'a.b'],
    ['-x', '-x'],
    ['con', 'con'],
    ['a.', 'a.'],
    ['a/b', 'a%2Fb'],
    ['a\\b', 'a%5Cb'],
    ['../x', '..%2Fx'],
    ['..\\..\\x', '..%5C..%5Cx'],
    ['/etc/x', '%2Fetc%2Fx'],
    ['C:\\x', 'C%3A%5Cx'],
    ['ABC:x', 'ABC%3Ax'],
    ['a\nb', 'a%0Ab'],
    ['a\tb', 'a%09b'],
    ['a\u0000b', 'a%00b'],
    ['a*b/c', 'ab%2Fc'],
  ])('the name %j is the name %j in a folder', (value, expected) => {
    expect(nameInFolder(value)).toBe(expected);
  });

  it.each([[''], ['.'], ['..']])(
    '%j leaves no name: it is refused, naming it',
    (value) => {
      expect(() => nameInFolder(value)).toThrow(
        `'${value}' does not name an object: an id or a name is not a path`
      );
      expect(() => nameInStem(value)).toThrow('does not name an object');
    }
  );

  it('does not cut a long name silently: it keeps the start and adds the checksum, so that two long names never become one', () => {
    // one safe name, as typed, of 255 bytes: it fits with no suffix and not with `.json`
    expect(nameInFolder('n'.repeat(250))).toBe('n'.repeat(250));
    expect(nameInFolder('n'.repeat(300))).toBe(`${'n'.repeat(241)}~cd5124b3`);
    // a name of 255 bytes that holds a slash is 257 bytes once the slash is written as %2F
    expect(nameInFolder(`a/${'n'.repeat(253)}`)).toBe(
      `a%2F${'n'.repeat(237)}~0c8bfa62`
    );
    // 250 bytes fit, 251 do not
    expect(nameInFolder(`a/${'n'.repeat(246)}`)).toBe(`a%2F${'n'.repeat(246)}`);
    expect(nameInFolder(`a/${'n'.repeat(247)}`)).toBe(
      `a%2F${'n'.repeat(237)}~6878efc3`
    );
    // the two ids that the old cut made one name are two names now
    expect(nameInFolder(`a/${'n'.repeat(251)}`)).not.toBe(
      nameInFolder(`a/${'n'.repeat(252)}`)
    );
  });

  it('counts the bytes of the encoded name, and the `*` that the sanitizer sees before it takes it out', () => {
    // 126 characters of two bytes and a slash written as %2F: 256 bytes
    expect(nameInFolder(`a/${'é'.repeat(126)}`)).toBe(
      `a%2F${'é'.repeat(118)}~86870cac`
    );
    // 4 + 123 * 2 = 250 bytes fit
    expect(nameInFolder(`a/${'é'.repeat(123)}`)).toBe(`a%2F${'é'.repeat(123)}`);
    // the sanitizer cuts before it removes a `*`, so a `*` counts as a byte when it decides whether anything is cut
    expect(nameInFolder(`a/${'n'.repeat(251)}*`)).toBe(
      `a%2F${'n'.repeat(237)}~691e0621`
    );
    // the sanitizer cuts nothing of 251 bytes, and what is left of the name is 250 bytes: the name that it had before
    expect(nameInFolder(`a/${'n'.repeat(246)}*`)).toBe(
      `a%2F${'n'.repeat(246)}`
    );
    expect(nameInFolder(`a/${'n'.repeat(245)}*`)).toBe(
      `a%2F${'n'.repeat(245)}`
    );
  });

  it('shows a control character of a refused name as an escape', () => {
    let message = '';
    try {
      nameInFolder('\u001b[31m');
      nameInFolder('.');
    } catch (error) {
      message = error.message;
    }
    expect(message).toBe(
      "'.' does not name an object: an id or a name is not a path"
    );
  });

  it('a long name made of control characters is shortened at a whole escape', () => {
    const name = nameInFolder(`/${'n\u0001'.repeat(200)}`);

    expect(name).toMatch(/^%2Fn%01n%01.*~[0-9a-f]{8}$/);
    expect(name).not.toMatch(/%[0-9A-F]?~/);
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(250);
  });

  it('turns a number into its text, as a template does', () => {
    expect(nameInFolder(1.5)).toBe('1.5');
    expect(nameInFolder(7)).toBe('7');
  });

  it.each([
    ['Login', 'Login'],
    ['Login:SSO', 'Login:SSO'],
    ['a:b', 'a%3Ab'],
    ['C:', 'C%3A'],
    ['x:y:z', 'x%3Ay:z'],
    ['a/b', 'a%2Fb'],
    ['1:2', '1:2'],
  ])(
    'the stem of a file that a file refers to: %j is %j',
    (value, expected) => {
      expect(nameInStem(value)).toBe(expected);
    }
  );

  it('a file that is named by a stem is a reference that referencedFilePath accepts, for every name', () => {
    for (const value of [
      'Login',
      'a:b',
      'Login:SSO',
      'C:',
      'z:',
      'a/b',
      '..C:',
      '../x',
      'x\\y',
      'é',
      '.hidden',
    ]) {
      const reference = `${nameInStem(value)}.onCreate.js`;

      expect(() => referencedFilePath('/w/folder', reference)).not.toThrow();
    }
  });
});

describe('encodedName', () => {
  it.each([
    ['Login', 'Login'],
    ['My Script', 'My Script'],
    ['a/b', 'a%2Fb'],
    ['a:b', 'a%3Ab'],
    ['a?b', 'a%3Fb'],
    ['a*b', 'ab'],
    ['a\u0000b', 'a%00b'],
    ['é', 'é'],
    ['..foo', '..foo'],
  ])(
    'the file name of %j is %j: every character of a path is written as %%XX',
    (selector, expected) => {
      expect(encodedName(selector)).toBe(expected);
    }
  );

  it.each([[''], ['.'], ['..'], ['...'], ['con'], ['CON'], ['nul.txt']])(
    '%j leaves no name: it is refused, naming it',
    (selector) => {
      expect(() => encodedName(selector)).toThrow(
        `'${selector}' does not name an object: an id or a name is not a path`
      );
    }
  );

  it('does not cut a name silently: 250 bytes fit with `.json`, more get a checksum', () => {
    expect(encodedName('n'.repeat(250))).toBe('n'.repeat(250));
    expect(encodedName('n'.repeat(251))).toBe(`${'n'.repeat(241)}~3720803a`);
    expect(encodedName('n'.repeat(256))).toBe(`${'n'.repeat(241)}~fda476ec`);
    // bytes, not characters
    expect(encodedName('é'.repeat(125))).toBe('é'.repeat(125));
    expect(encodedName('é'.repeat(128))).toBe(`${'é'.repeat(120)}~79c2c47d`);
    // a slash is three bytes once encoded
    expect(encodedName(`a/${'n'.repeat(253)}`)).toBe(
      `a%2F${'n'.repeat(237)}~0c8bfa62`
    );
  });

  it('is nameInFolder for a name that is not one safe name, and differs for one that is (it always encodes)', () => {
    expect(encodedName('a/b')).toBe(nameInFolder('a/b'));
    expect(encodedName('Login:SSO')).toBe('Login%3ASSO');
    expect(nameInFolder('Login:SSO')).toBe('Login:SSO');
  });
});

/**
 * The safety argument for the gate as a test: `getFilePath` of the library rewrites a path after it
 * was judged (`\` is `/`, every `C:` goes), so whatever the gate lets through must be read as it was
 * judged, and must be inside the working directory.
 */
describe('what the gate lets through is what the library reads (the real getFilePath over a corpus)', () => {
  const PIECES = [
    '..',
    '.',
    'C:',
    'c:',
    ':',
    '\\',
    '/',
    'a',
    'x.json',
    'C',
    '\n',
    '.json',
  ];
  let dir;
  let before;
  beforeAll(() => {
    before = state.getDirectory();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-tree-gate-'));
    state.setDirectory(dir);
  });
  afterAll(() => {
    state.setDirectory(before);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const corpus = function* (max = 5) {
    const walk = function* (prefix, depth) {
      yield prefix;
      if (depth === max) return;
      for (const piece of PIECES) yield* walk(prefix + piece, depth + 1);
    };
    yield* walk('', 0);
  };

  it('is inside the working directory, and the library reads the path as it was judged', () => {
    const violations = [];
    let accepted = 0;
    let refused = 0;
    for (const relative of corpus()) {
      let passed;
      try {
        passed = pulledFilePath(relative);
      } catch {
        refused++;
        continue;
      }
      accepted++;
      const read = frodo.utils.getFilePath(passed);
      const inside = path.relative(dir, read);
      if (
        path.normalize(read) !== path.join(dir, passed) ||
        inside === '' ||
        path.isAbsolute(inside) ||
        inside.split(path.sep)[0] === '..'
      ) {
        violations.push(relative);
      }
    }

    expect(violations.slice(0, 5)).toEqual([]);
    expect(accepted).toBeGreaterThan(20000);
    expect(refused).toBeGreaterThan(50000);
  });

  it('can fail: a gate that only looks for `..` lets a path through that the library reads as one that goes up', () => {
    const lax = (relative) => {
      if (relative.split('/').includes('..')) throw new Error('refused');
      return relative;
    };
    const violations = [];
    for (const relative of corpus(3)) {
      let passed;
      try {
        passed = lax(relative);
      } catch {
        continue;
      }
      const inside = path.relative(dir, frodo.utils.getFilePath(passed));
      if (inside.split(path.sep)[0] === '..') violations.push(relative);
    }

    expect(violations).toEqual(expect.arrayContaining(['..C:', '..\\']));
  });
});

describe('idPath: the folders and the name of an id with slashes', () => {
  it.each([
    ['endpoint/name', 'endpoint/name'],
    ['provisioner.openicf/zion', 'provisioner.openicf/zion'],
    ['sync', 'sync'],
    ['endpoint/a b:c', 'endpoint/a b:c'],
    ['endpoint/..C:', 'endpoint/..C%3A'],
    ['..C:/x', '..C%3A/x'],
    ['endpoint/a\\..\\b', 'endpoint/a%5C..%5Cb'],
  ])('%j is %j', (id, expected) => {
    expect(idPath(id)).toBe(expected);
  });

  it.each([
    '..',
    '.',
    '',
    'endpoint/..',
    '../x',
    'endpoint/../../x',
    '/etc/x',
    'endpoint//x',
    'endpoint/',
  ])('%j names no object', (id) => {
    expect(() => idPath(id)).toThrow('does not name an object');
  });
});
