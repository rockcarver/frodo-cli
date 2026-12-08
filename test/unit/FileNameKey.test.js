import { describe, expect, it } from '@jest/globals';
import {
  fileNameOf,
  nameInFolder,
  nameInStem,
  objectFilePath,
  pulledFilePath,
  PulledPaths,
  sameOnAnyFileSystem,
} from '../../src/utils/ConfigTreePath.ts';
import { GOLDEN_NAMES } from './FileNameKeyGolden.js';

/**
 * The key that tells whether two names are one file or one folder on a disk that ignores case (`sameOnAnyFileSystem`,
 * src/utils/ConfigTreePath.ts) has to fold case in full, as such a disk does: a sharp s and `ss`, the ligature of `f` and `i` and
 * `fi`, the `n` with a leading apostrophe and its two letters, a final sigma and a sigma were not reported as a collision when the
 * key only lower-cased, and one file silently replaced the other
 * (https://github.com/rockcarver/frodo-lib/issues/1159). The library has the same key and does not export it, so the command line
 * keeps one copy (the function above, used by every place that asks the question) and this file pins it to the library.
 *
 * - "The rows of the library tests" is the block `describe('sameOnAnyFileSystem', ...)` of `src/utils/FileSetPathUtils.unit.test.ts`
 *   of frodo-lib at commit 830825e00 (the merge of pull request 1265), copied unchanged except for the type annotations (this file
 *   is JavaScript) and the name of the block: the rows of the three tables, the 104 letters whose full case folding is longer than
 *   one code point and the 21 sets that the lower case splits (both made by another implementation: the full case folding of Python,
 *   with the names in NFD, kept to a fixpoint), the checks over every code point, and the check that the key is only ever coarser
 *   than the lower case form that it replaced.
 * - "The pairs of the issue" has one row for each pair that the issue names, in both orders, as a key, as two paths of one pull
 *   (`pulledFilePath`: the later one is refused and names the first) and as two paths of a folder.
 * - "The golden table" is 200 ids (mixed case, accents in one and in two Unicode forms, emoji, long ids that get a checksum, the
 *   Turkish dotted I and dotless i, and the letters of the issue on their own) with the file name that origin/main gives for each
 *   (045ae2154, run from the code of that commit and not from the code under test): a name that is no collision is written exactly
 *   as it was, and a key only changes where a letter is folded in full.
 */

// The next two tables are copied unchanged from the library tests (see above), and moved out of the block that holds the rows so
// that the golden table can use them too.
// The next two tables were made by another implementation: the full case folding of Python (`str.casefold`, which is the C and F
// entries of CaseFolding.txt), with the names in NFD, kept to a fixpoint. They are the letters of Unicode 13 that a file system
// that ignores case takes for one name. `python3 -c` over `unicodedata`: every code point whose casefold is more than one code point
// (104 of them), and every set of code points with one folded form that the lower case form splits (21 sets).
const FOLDS_TO_MORE_THAN_ONE = [
  ['\u00df', '\u0073\u0073'],
  ['\u0130', '\u0069\u0307'],
  ['\u0149', '\u02bc\u006e'],
  ['\u01f0', '\u006a\u030c'],
  ['\u0390', '\u03b9\u0308\u0301'],
  ['\u03b0', '\u03c5\u0308\u0301'],
  ['\u0587', '\u0565\u0582'],
  ['\u1e96', '\u0068\u0331'],
  ['\u1e97', '\u0074\u0308'],
  ['\u1e98', '\u0077\u030a'],
  ['\u1e99', '\u0079\u030a'],
  ['\u1e9a', '\u0061\u02be'],
  ['\u1e9e', '\u0073\u0073'],
  ['\u1f50', '\u03c5\u0313'],
  ['\u1f52', '\u03c5\u0313\u0300'],
  ['\u1f54', '\u03c5\u0313\u0301'],
  ['\u1f56', '\u03c5\u0313\u0342'],
  ['\u1f80', '\u1f00\u03b9'],
  ['\u1f81', '\u1f01\u03b9'],
  ['\u1f82', '\u1f02\u03b9'],
  ['\u1f83', '\u1f03\u03b9'],
  ['\u1f84', '\u1f04\u03b9'],
  ['\u1f85', '\u1f05\u03b9'],
  ['\u1f86', '\u1f06\u03b9'],
  ['\u1f87', '\u1f07\u03b9'],
  ['\u1f88', '\u1f00\u03b9'],
  ['\u1f89', '\u1f01\u03b9'],
  ['\u1f8a', '\u1f02\u03b9'],
  ['\u1f8b', '\u1f03\u03b9'],
  ['\u1f8c', '\u1f04\u03b9'],
  ['\u1f8d', '\u1f05\u03b9'],
  ['\u1f8e', '\u1f06\u03b9'],
  ['\u1f8f', '\u1f07\u03b9'],
  ['\u1f90', '\u1f20\u03b9'],
  ['\u1f91', '\u1f21\u03b9'],
  ['\u1f92', '\u1f22\u03b9'],
  ['\u1f93', '\u1f23\u03b9'],
  ['\u1f94', '\u1f24\u03b9'],
  ['\u1f95', '\u1f25\u03b9'],
  ['\u1f96', '\u1f26\u03b9'],
  ['\u1f97', '\u1f27\u03b9'],
  ['\u1f98', '\u1f20\u03b9'],
  ['\u1f99', '\u1f21\u03b9'],
  ['\u1f9a', '\u1f22\u03b9'],
  ['\u1f9b', '\u1f23\u03b9'],
  ['\u1f9c', '\u1f24\u03b9'],
  ['\u1f9d', '\u1f25\u03b9'],
  ['\u1f9e', '\u1f26\u03b9'],
  ['\u1f9f', '\u1f27\u03b9'],
  ['\u1fa0', '\u1f60\u03b9'],
  ['\u1fa1', '\u1f61\u03b9'],
  ['\u1fa2', '\u1f62\u03b9'],
  ['\u1fa3', '\u1f63\u03b9'],
  ['\u1fa4', '\u1f64\u03b9'],
  ['\u1fa5', '\u1f65\u03b9'],
  ['\u1fa6', '\u1f66\u03b9'],
  ['\u1fa7', '\u1f67\u03b9'],
  ['\u1fa8', '\u1f60\u03b9'],
  ['\u1fa9', '\u1f61\u03b9'],
  ['\u1faa', '\u1f62\u03b9'],
  ['\u1fab', '\u1f63\u03b9'],
  ['\u1fac', '\u1f64\u03b9'],
  ['\u1fad', '\u1f65\u03b9'],
  ['\u1fae', '\u1f66\u03b9'],
  ['\u1faf', '\u1f67\u03b9'],
  ['\u1fb2', '\u1f70\u03b9'],
  ['\u1fb3', '\u03b1\u03b9'],
  ['\u1fb4', '\u03ac\u03b9'],
  ['\u1fb6', '\u03b1\u0342'],
  ['\u1fb7', '\u03b1\u0342\u03b9'],
  ['\u1fbc', '\u03b1\u03b9'],
  ['\u1fc2', '\u1f74\u03b9'],
  ['\u1fc3', '\u03b7\u03b9'],
  ['\u1fc4', '\u03ae\u03b9'],
  ['\u1fc6', '\u03b7\u0342'],
  ['\u1fc7', '\u03b7\u0342\u03b9'],
  ['\u1fcc', '\u03b7\u03b9'],
  ['\u1fd2', '\u03b9\u0308\u0300'],
  ['\u1fd3', '\u03b9\u0308\u0301'],
  ['\u1fd6', '\u03b9\u0342'],
  ['\u1fd7', '\u03b9\u0308\u0342'],
  ['\u1fe2', '\u03c5\u0308\u0300'],
  ['\u1fe3', '\u03c5\u0308\u0301'],
  ['\u1fe4', '\u03c1\u0313'],
  ['\u1fe6', '\u03c5\u0342'],
  ['\u1fe7', '\u03c5\u0308\u0342'],
  ['\u1ff2', '\u1f7c\u03b9'],
  ['\u1ff3', '\u03c9\u03b9'],
  ['\u1ff4', '\u03ce\u03b9'],
  ['\u1ff6', '\u03c9\u0342'],
  ['\u1ff7', '\u03c9\u0342\u03b9'],
  ['\u1ffc', '\u03c9\u03b9'],
  ['\ufb00', '\u0066\u0066'],
  ['\ufb01', '\u0066\u0069'],
  ['\ufb02', '\u0066\u006c'],
  ['\ufb03', '\u0066\u0066\u0069'],
  ['\ufb04', '\u0066\u0066\u006c'],
  ['\ufb05', '\u0073\u0074'],
  ['\ufb06', '\u0073\u0074'],
  ['\ufb13', '\u0574\u0576'],
  ['\ufb14', '\u0574\u0565'],
  ['\ufb15', '\u0574\u056b'],
  ['\ufb16', '\u057e\u0576'],
  ['\ufb17', '\u0574\u056d'],
];
const SETS_THAT_THE_LOWER_CASE_SPLITS = [
  ['\u0053', '\u017f'],
  ['\u00b5', '\u039c'],
  ['\u0345', '\u0399'],
  ['\u0392', '\u03d0'],
  ['\u0395', '\u03f5'],
  ['\u0398', '\u03d1'],
  ['\u039a', '\u03f0'],
  ['\u03a0', '\u03d6'],
  ['\u03a1', '\u03f1'],
  ['\u03a3', '\u03c2'],
  ['\u03a6', '\u03d5'],
  ['\u0412', '\u1c80'],
  ['\u0414', '\u1c81'],
  ['\u041e', '\u1c82'],
  ['\u0421', '\u1c83'],
  ['\u0422', '\u1c84', '\u1c85'],
  ['\u042a', '\u1c86'],
  ['\u0462', '\u1c87'],
  ['\u1c88', '\ua64a'],
  ['\u1e60', '\u1e9b'],
  ['\ufb05', '\ufb06'],
];

describe('sameOnAnyFileSystem: the rows of the library tests', () => {
  it.each([
    ['a case', 'A.json', 'a.json'],
    ['a folder case', 'Themes/Login', 'themes/login'],
    ['two Unicode forms', '\u00e9', 'e\u0301'],
    ['an upper case letter with an accent', '\u00c9', '\u00e9'],
    [
      'two lone surrogates, which a file system writes as U+FFFD',
      '\ud800',
      '\ud801',
    ],
    ['a lone surrogate and U+FFFD', '\ud800', '\ufffd'],
    // the capital sharp s has the sharp s for its lower case form
    ['a capital sharp s and a sharp s', '\u1e9e', '\u00df'],
    // lower casing a T with a diaeresis (two code points) leaves a form that only a second normalisation turns into U+1E97
    [
      'a T with a combining diaeresis and the t with a diaeresis',
      'T\u0308',
      '\u1e97',
    ],
  ])('takes %s for one name', (_what, one, other) => {
    expect(sameOnAnyFileSystem(one)).toBe(sameOnAnyFileSystem(other));
  });

  // the full case folding of a file system that ignores case (lib#1159): a letter that folds to two (the sharp s is `ss`), a
  // ligature, a final sigma, a long s
  it.each([
    ['a sharp s and two s', '\u00df', 'ss'],
    ['a long s and an s', '\u017f', 's'],
    ['a final sigma and a sigma', '\u03c2', '\u03c3'],
    ['the fi ligature and fi', '\ufb01', 'fi'],
    ['the ffi ligature and ffi', '\ufb03', 'ffi'],
    [
      'the n with a leading apostrophe and its two letters',
      '\u0149',
      '\u02bcn',
    ],
    ['a capital sharp s, a sharp s and two s', '\u1e9e', 'SS'],
    ['a capital sharp s and a sharp s', '\u1e9e', '\u00df'],
    ['a sharp s in upper case spelling', '\u00df', 'SS'],
    ['a final sigma and a capital sigma', '\u03c2', '\u03a3'],
    ['the micro sign and the Greek mu', '\u00b5', '\u03bc'],
    [
      'a name that holds a sharp s, in a path',
      'Stra\u00dfe/a.json',
      'strasse/A.json',
    ],
    [
      'a name that holds a ligature, in a path',
      'o\ufb03ce.json',
      'OFFICE.json',
    ],
    ['a letter with a dot above and its two code points', '\u0130', 'i\u0307'],
    // the folded letters can join the mark that follows them: a file system that ignores Unicode form takes both for one name
    [
      'a sharp s with an acute accent, and the letters joined',
      '\u00df\u0301',
      's\u015b',
    ],
    [
      'an n with a leading apostrophe and an acute accent, and the letters joined',
      '\u0149\u0301',
      '\u02bc\u0144',
    ],
  ])('takes %s for one name', (_what, one, other) => {
    expect(sameOnAnyFileSystem(one)).toBe(sameOnAnyFileSystem(other));
  });

  it.each([
    ['a different letter', 'a', 'b'],
    ['a name that only looks alike', 'a%2Fb', 'a/b'],
    ['an underscore', 'a_', 'a'],
    ['a folder and a file', 'a/b', 'a_b'],
    ['a character and its full width form', 'a', '\uff41'],
    // the dotless i is a letter of its own: a file system that folds case keeps it apart from i and from I
    ['the dotless i and i', '\u0131', 'i'],
    ['the dotless i and I', '\u0131', 'I'],
    ['the dotless i and the dotted capital I', '\u0131', '\u0130'],
    ['a sharp s and one s', '\u00df', 's'],
    ['a sharp s and three s', '\u00df', 'sss'],
    [
      'two s and a long s and an s that are not next to each other',
      's-s',
      '\u00df',
    ],
    ['a sigma and a different Greek letter', '\u03c3', '\u03c4'],
    ['a ligature and one of its letters', '\ufb01', 'f'],
  ])('keeps %s apart', (_what, one, other) => {
    expect(sameOnAnyFileSystem(one)).not.toBe(sameOnAnyFileSystem(other));
  });

  it('gives the same name when applied again', () => {
    for (const name of ['A', '\u00c9', 'e\u0301', '\ud800x', 'a/B', '']) {
      const once = sameOnAnyFileSystem(name);

      expect(sameOnAnyFileSystem(once)).toBe(once);
    }
  });

  it('gives the same name when applied again, for every code point and for names that hold several', () => {
    const names = [
      'A',
      '\u00c9',
      'e\u0301',
      '\ud800x',
      'a/B',
      '',
      'Stra\u00dfe',
      '\ufb03ce',
      '\u03a3\u03c2',
    ];
    for (let codePoint = 0; codePoint < 0x110000; codePoint += 1) {
      // a lone surrogate is written as U+FFFD, which is a code point that is tried itself
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
      names.push(String.fromCodePoint(codePoint));
    }
    const notIdempotent = [];
    for (const name of names) {
      const once = sameOnAnyFileSystem(name);
      if (sameOnAnyFileSystem(once) !== once) {
        notIdempotent.push(JSON.stringify(name));
      }
    }
    expect(notIdempotent).toEqual([]);
  });

  it('is the lower case form for a name of ASCII characters, as it was', () => {
    for (let code = 0; code < 128; code += 1) {
      const character = String.fromCharCode(code);
      expect(sameOnAnyFileSystem(character)).toBe(character.toLowerCase());
    }
    expect(sameOnAnyFileSystem('Realms/Alpha/Login.JSON')).toBe(
      'realms/alpha/login.json'
    );
  });

  // The old key was the lower case form of the name. The new key is made from the old one, so two names that the old key took for
  // one are still one: this checks it on every pair of code points whose lower case forms are the same.
  it('leaves every ASCII character of a name that also holds a letter that is not ASCII as the lower case form gives it', () => {
    for (let code = 0; code < 128; code += 1) {
      const character = String.fromCharCode(code);
      expect(sameOnAnyFileSystem(`\u00e9${character}x`)).toBe(
        `\u00e9${character.toLowerCase()}x`
      );
      expect(sameOnAnyFileSystem(`\u00df${character}`)).toBe(
        `ss${character.toLowerCase()}`
      );
    }
  });

  it('takes for one name everything that the lower case form took for one name', () => {
    const lowerCaseKey = (name) =>
      name.toWellFormed().normalize('NFC').toLowerCase().normalize('NFC');
    const seen = new Map();
    const split = [];
    for (let codePoint = 0; codePoint < 0x110000; codePoint += 1) {
      if (codePoint >= 0xd800 && codePoint <= 0xdfff) continue;
      const character = String.fromCodePoint(codePoint);
      const old = lowerCaseKey(character);
      const first = seen.get(old);
      if (first === undefined) seen.set(old, character);
      else if (sameOnAnyFileSystem(first) !== sameOnAnyFileSystem(character)) {
        split.push(
          `${codePoint.toString(16)} and ${first.codePointAt(0)?.toString(16)}`
        );
      }
    }
    expect(split).toEqual([]);
    // and the same for names of several characters
    for (const [one, other] of [
      ['Themes/Login', 'themes/LOGIN'],
      ['\u00c9cole', 'e\u0301cole'],
      ['X\u1e9eY', 'x\u00dfy'],
    ]) {
      expect(lowerCaseKey(one)).toBe(lowerCaseKey(other));
      expect(sameOnAnyFileSystem(one)).toBe(sameOnAnyFileSystem(other));
    }
  });

  it.each(FOLDS_TO_MORE_THAN_ONE)(
    'takes the letter %j and its full case folding %j for one name',
    (letter, folded) => {
      expect(sameOnAnyFileSystem(letter)).toBe(sameOnAnyFileSystem(folded));
      expect(sameOnAnyFileSystem(`a/${letter}.json`)).toBe(
        sameOnAnyFileSystem(`A/${folded.toUpperCase()}.json`)
      );
    }
  );

  it.each(SETS_THAT_THE_LOWER_CASE_SPLITS)(
    'takes the letters %j, %j for one name',
    (...letters) => {
      const keys = new Set(
        letters.map((letter) => sameOnAnyFileSystem(letter))
      );
      expect(keys.size).toBe(1);
    }
  );

  it('takes two letters of the table for one name exactly when their folded forms are the same, and the sets of the other table for different names', () => {
    const wrong = [];
    for (let i = 0; i < FOLDS_TO_MORE_THAN_ONE.length; i += 1) {
      for (let j = i + 1; j < FOLDS_TO_MORE_THAN_ONE.length; j += 1) {
        const [one, foldedOne] = FOLDS_TO_MORE_THAN_ONE[i];
        const [other, foldedOther] = FOLDS_TO_MORE_THAN_ONE[j];
        const sameFolding =
          foldedOne.normalize('NFD') === foldedOther.normalize('NFD');
        const sameKey = sameOnAnyFileSystem(one) === sameOnAnyFileSystem(other);
        if (sameFolding !== sameKey) wrong.push(`${one} ${other}`);
      }
    }
    expect(wrong).toEqual([]);
    const representatives = SETS_THAT_THE_LOWER_CASE_SPLITS.map((letters) =>
      sameOnAnyFileSystem(letters[0])
    );
    expect(new Set(representatives).size).toBe(representatives.length);
  });
});

/** The pairs of https://github.com/rockcarver/frodo-lib/issues/1159: [one name, the other, what they are]. */
const PAIRS = [
  ['\u00df', 'ss', 'a sharp s and two s'],
  ['\ufb01', 'fi', 'the ligature of f and i and fi'],
  ['\ufb03', 'ffi', 'the ligature of f, f and i and ffi'],
  ['\u0149', '\u02bcn', 'an n with a leading apostrophe and its two letters'],
  ['\u03c2', '\u03c3', 'a final sigma and a sigma'],
];

describe('the pairs of the issue', () => {
  it.each(PAIRS)('%j and %j (%s) have one key, in a name, a file and a path', (one, other) => {
    expect(sameOnAnyFileSystem(one)).toBe(sameOnAnyFileSystem(other));
    expect(sameOnAnyFileSystem(`${one}.json`)).toBe(sameOnAnyFileSystem(`${other}.json`));
    expect(sameOnAnyFileSystem(`realms/alpha/scripts/${one}.js`)).toBe(
      sameOnAnyFileSystem(`realms/alpha/scripts/${other}.js`)
    );
    // upper case spelling of either side is the same name as well
    expect(sameOnAnyFileSystem(`${one.toUpperCase()}.JSON`)).toBe(sameOnAnyFileSystem(`${other}.json`));
  });

  it.each(PAIRS)('%j and %j (%s): a pull that has written one refuses the other, in both orders, and names both', (one, other) => {
    for (const [first, second] of [
      [one, other],
      [other, one],
    ]) {
      const written = new PulledPaths();
      pulledFilePath(`esvs/variables/${first}.json`, written);

      expect(() => pulledFilePath(`esvs/variables/${second}.json`, written)).toThrow(
        /is the same as .* on a file system that ignores case or Unicode form \(or reads a character that is not text as another one\), and that one was pulled already\.$/
      );
      // nothing of the refused path was kept: the first one is still the one that was pulled
      expect(() => pulledFilePath(`esvs/variables/${first}.json`, written)).not.toThrow();
    }
  });

  it('shows the two paths of a collision with their escapes, so that a sharp s and `ss` are told apart', () => {
    const written = new PulledPaths();
    pulledFilePath('esvs/variables/\u00df.json', written);

    expect(() => pulledFilePath('esvs/variables/ss.json', written)).toThrow(
      'The path "esvs/variables/ss.json" is the same as "esvs/variables/\\u00df.json" on a file system'
    );
  });

  it.each(PAIRS)('%j and %j (%s): a folder of one is the folder of the other', (one, other) => {
    const written = new PulledPaths();
    pulledFilePath(`themes/${one}/x.json`, written);

    expect(() => pulledFilePath(`themes/${other}/y.json`, written)).toThrow(
      /is the same as .* on a file system that ignores case or Unicode form/
    );
  });

  it.each(PAIRS)('%j and %j (%s): each is a file on its own, and two paths that differ in more than the pair are two files', (one, other) => {
    expect(pulledFilePath(`esvs/variables/${one}.json`, new PulledPaths())).toBe(`esvs/variables/${one}.json`);
    expect(pulledFilePath(`esvs/variables/${other}.json`, new PulledPaths())).toBe(`esvs/variables/${other}.json`);
    const written = new PulledPaths();
    pulledFilePath(`esvs/variables/${one}.json`, written);

    expect(pulledFilePath(`esvs/variables/${other}-two.json`, written)).toBe(`esvs/variables/${other}-two.json`);
    expect(pulledFilePath(`esvs/secrets/${other}.json`, written)).toBe(`esvs/secrets/${other}.json`);
  });

  it('keeps the Turkish letters apart, as a disk that folds case does', () => {
    for (const [one, other] of [
      ['\u0131', 'i'],
      ['\u0131', 'I'],
      ['\u0131', '\u0130'],
      ['K\u0131rm\u0131z\u0131', 'kirmizi'],
    ]) {
      const written = new PulledPaths();
      pulledFilePath(`x/${one}.json`, written);

      expect(pulledFilePath(`x/${other}.json`, written)).toBe(`x/${other}.json`);
    }
  });
});

describe('names that only the last normalisation before the fold brings together', () => {
  // The key puts the name in NFC, lower-cases it, puts it in NFC again, and only then folds each letter. A capital Greek letter
  // with an iota below, followed by another mark, is lower-cased to the letter with an iota below followed by the mark, and it is
  // the second NFC that puts the marks in their canonical order (the perispomeni before the iota below) and composes them. A key
  // without that step splits the letter in the fold and leaves the iota in front of the mark, so it takes these names for two.
  it.each([
    ['\u1fbc\u0342', '\u1fb6\u03b9', 'a capital alpha with an iota below and a perispomeni, and the alpha with a perispomeni and an iota'],
    ['\u1fcc\u0342', '\u1fc6\u03b9', 'a capital eta with an iota below and a perispomeni, and the eta with a perispomeni and an iota'],
    ['\u1ffc\u0342', '\u1ff6\u03b9', 'a capital omega with an iota below and a perispomeni, and the omega with a perispomeni and an iota'],
  ])('%j and %j (%s) have one key, in both orders, and are one file of a pull', (one, other) => {
    expect(sameOnAnyFileSystem(one)).toBe(sameOnAnyFileSystem(other));
    expect(sameOnAnyFileSystem(`${one}.json`)).toBe(sameOnAnyFileSystem(`${other}.json`));
    for (const [first, second] of [
      [one, other],
      [other, one],
    ]) {
      const written = new PulledPaths();
      pulledFilePath(`esvs/variables/${first}.json`, written);

      expect(() => pulledFilePath(`esvs/variables/${second}.json`, written)).toThrow(
        /is the same as .* on a file system that ignores case or Unicode form/
      );
    }
  });
});


/** The letters that a full case folding changes: the first column of the first table and every member of the second. */
const FOLDED_LETTERS = new Set([
  ...FOLDS_TO_MORE_THAN_ONE.map(([letter]) => letter),
  ...SETS_THAT_THE_LOWER_CASE_SPLITS.flat(),
]);
const holdsAFoldedLetter = (text) => [...text].some((character) => FOLDED_LETTERS.has(character));
/** The key as origin/main made it: the name in NFC, lower case, in NFC again. */
const oldKey = (name) => name.toWellFormed().normalize('NFC').toLowerCase().normalize('NFC');
const valueOf = (id) => (Array.isArray(id) ? id[0].repeat(id[1]) : id);

describe('the golden table: 200 ids and the names that origin/main gave them', () => {
  it('has 200 rows, and the groups that the table is for', () => {
    expect(GOLDEN_NAMES).toHaveLength(200);
    const ids = GOLDEN_NAMES.map(([id]) => valueOf(id));
    // mixed case, a name in two Unicode forms, emoji, the Turkish letters, a lone surrogate and the letters of the issue
    expect(ids).toEqual(
      expect.arrayContaining(['Login', 'login', '\u00e9', 'e\u0301', '\ud83d\ude00', '\u0130', '\u0131', '\u00df', '\ufb01', '\ufb03', '\u0149', '\u03c2', '\ud800'])
    );
    // long ids, which get the checksum
    expect(ids.filter((id) => Buffer.byteLength(id) > 255).length).toBeGreaterThan(20);
    expect(GOLDEN_NAMES.filter(([, , name]) => name.includes('~')).length).toBeGreaterThan(20);
    // names that a full case folding changes and names that it does not touch
    expect(GOLDEN_NAMES.filter(([, , name]) => holdsAFoldedLetter(name)).length).toBeGreaterThan(30);
    expect(GOLDEN_NAMES.filter(([, , name]) => !holdsAFoldedLetter(name)).length).toBeGreaterThan(100);
  });

  it('gives every id the file name that origin/main gave it', () => {
    const changed = GOLDEN_NAMES.filter(([id, suffix, name]) => nameInFolder(valueOf(id), suffix) !== name).map(([id]) => id);

    expect(changed).toEqual([]);
  });

  it('gives every id the path of its file that origin/main gave it', () => {
    const changed = GOLDEN_NAMES.filter(
      ([id, suffix, name]) => objectFilePath('realms/alpha/scripts', valueOf(id), suffix) !== `realms/alpha/scripts/${name}.json`
    ).map(([id]) => id);

    expect(changed).toEqual([]);
  });

  it('holds the key that origin/main gave each name, which is the lower case form', () => {
    expect(GOLDEN_NAMES.filter(([, , name, key]) => oldKey(name) !== key)).toEqual([]);
  });

  it('gives a name that holds no letter of a full case folding the key that origin/main gave it', () => {
    const changed = GOLDEN_NAMES.filter(([, , name, key]) => !holdsAFoldedLetter(name) && sameOnAnyFileSystem(name) !== key).map(
      ([, , name]) => name
    );

    expect(changed).toEqual([]);
  });

  it('joins two names of the table that were two only when one of them holds a letter that folds, and keeps every other pair as it was', () => {
    const names = [...new Set(GOLDEN_NAMES.map(([, , name]) => name))];
    const newlyOne = [];
    const nowTwo = [];
    for (let i = 0; i < names.length; i += 1) {
      for (let j = i + 1; j < names.length; j += 1) {
        const wasOne = oldKey(names[i]) === oldKey(names[j]);
        const isOne = sameOnAnyFileSystem(names[i]) === sameOnAnyFileSystem(names[j]);
        if (!wasOne && isOne) newlyOne.push([names[i], names[j]]);
        if (wasOne && !isOne) nowTwo.push([names[i], names[j]]);
      }
    }

    // the names that were one are still one: the key is only ever coarser
    expect(nowTwo).toEqual([]);
    expect(newlyOne.length).toBeGreaterThan(10);
    expect(newlyOne.filter(([one, other]) => !holdsAFoldedLetter(one) && !holdsAFoldedLetter(other))).toEqual([]);
    // among them the pairs of the issue
    const has = (one, other) => newlyOne.some((pair) => pair.includes(one) && pair.includes(other));
    expect(has('\u00df', 'ss')).toBe(true);
    expect(has('Stra\u00dfe', 'Strasse')).toBe(true);
    expect(has('\ufb01', 'fi')).toBe(true);
    expect(has('\ufb03', 'ffi')).toBe(true);
    expect(has('\u0149', '\u02bcn')).toBe(true);
    expect(has('\u03c2', '\u03c3')).toBe(true);
    // and not the Turkish letters, which a disk that folds case keeps apart
    expect(has('\u0131', 'i')).toBe(false);
    expect(has('\u0131', 'I')).toBe(false);
    expect(has('\u0130', 'i')).toBe(false);
  });
});
