import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';
import ts from 'typescript';
import { LEGACY_CALLERS_OF_THE_OLD_PROPERTY_HELPERS } from './PropertyLayoutLegacyCallers.js';

/**
 * Keeps new commands on the one layout for a set of properties or an object.
 * No file under `src` outside LEGACY_CALLERS_OF_THE_OLD_PROPERTY_HELPERS may
 * use `createKeyValueTable`, `createObjectTable` or `getTableRowsFromArray`
 * (the table helpers that wrap nothing, share no label column and cannot be
 * told the width of the terminal): a command prints what it describes with
 * `printDocument` of `src/utils/terminal/Console.ts`. The check reads the
 * identifiers of the source, so a comment or a string that names a helper is
 * no use of it.
 *
 * The list only shrinks (see PropertyLayoutLegacyCallers.js):
 * - NEVER add a file to it. Print with `printDocument`.
 * - When a file no longer uses a helper, delete its line. The test fails until
 *   you do, so the list cannot go stale.
 *
 * The companion rule, that only `src/utils/terminal/` imports `cli-table3`, is
 * rule 4 of test/unit/UtilsLayout.test.js and has its negative control there.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const GUIDANCE = '.github/instructions/cli-commands.instructions.md';
const THIS_TEST = 'test/unit/PropertyLayoutGuard.test.js';
const LIST = 'test/unit/PropertyLayoutLegacyCallers.js';
/** The file that defines the helpers: it is not a use of them. */
const DEFINITION = 'src/utils/terminal/Console.ts';
const OLD_HELPERS = [
  'createKeyValueTable',
  'createObjectTable',
  'getTableRowsFromArray',
];

/** Whether a file name is source that can call a helper: TypeScript, JavaScript, in every module flavour. */
const isSourceFile = (name) => /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name);

/** The source files below `src` as paths of the repository, with `/`, sorted. */
function sourceFiles() {
  return fs
    .readdirSync(path.join(ROOT, 'src'), {
      recursive: true,
      withFileTypes: true,
    })
    .filter((entry) => entry.isFile() && isSourceFile(entry.name))
    .map((entry) =>
      path
        .relative(ROOT, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join('/')
    )
    .sort();
}

/**
 * Whether a node names a helper: an identifier, or a string that is used as a
 * name (`C['createObjectTable']`, `const { 'createObjectTable': t } = C`,
 * `const { ['createObjectTable']: t } = C`, `import { 'createObjectTable' as t }`,
 * `export { 'createObjectTable' as t } from 'x'`). A string anywhere else is only
 * text: a default value (`const { a = 'createObjectTable' } = C`) and the name
 * that something is exported as (`export { y as 'createObjectTable' }`) use no helper.
 */
function namesAHelper(node) {
  if (ts.isIdentifier(node)) return OLD_HELPERS.includes(node.text);
  if (!ts.isStringLiteralLike(node) || !OLD_HELPERS.includes(node.text)) {
    return false;
  }
  const parent = node.parent;
  if (ts.isElementAccessExpression(parent)) {
    return parent.argumentExpression === node;
  }
  // `{ [expression]: name }` of a destructuring is the property that is read
  if (ts.isComputedPropertyName(parent)) {
    return (
      ts.isBindingElement(parent.parent) &&
      parent.parent.propertyName === parent
    );
  }
  if (ts.isBindingElement(parent) || ts.isImportSpecifier(parent)) {
    return parent.propertyName === node;
  }
  if (ts.isExportSpecifier(parent)) {
    // `export { 'x' as y }` reads x; `export { 'x' }` too; in `export { y as 'x' }` the string is the new name
    return parent.propertyName === node || parent.propertyName === undefined;
  }
  return false;
}

/**
 * The old helpers that the names in a source text use, in the order of first
 * use. The file name says how to read the text: `.tsx` and `.jsx` have markup,
 * where the words between tags are text and not names.
 */
function helpersUsedBy(text, file = 'file.ts') {
  // a cheap look first: the parser only reads the few files that name a helper
  if (!OLD_HELPERS.some((helper) => text.includes(helper))) return [];
  const used = [];
  const visit = (node) => {
    if (namesAHelper(node) && !used.includes(node.text)) used.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  return used;
}

/** `files` maps a path of the repository to the text of the file. */
function problemsOf(
  files,
  legacy = LEGACY_CALLERS_OF_THE_OLD_PROPERTY_HELPERS
) {
  const problems = [];
  const users = new Set();
  for (const [file, text] of Object.entries(files)) {
    if (file === DEFINITION) continue;
    const used = helpersUsedBy(text, file);
    if (used.length === 0) continue;
    users.add(file);
    if (!legacy.includes(file)) {
      problems.push(
        `${file} uses ${used.join(' and ')}. Print what a command describes with printDocument of src/utils/terminal/Console.ts (a heading, a block of label and value rows, headed sections; the parts are in src/utils/terminal/PropertyLayout.ts) and never add a file to ${LIST} (see ${GUIDANCE}).`
      );
    }
  }
  for (const file of legacy) {
    if (!users.has(file)) {
      problems.push(
        `${LIST} lists ${file}, which uses none of ${OLD_HELPERS.join(', ')} any more (or is gone): delete its line. The list only shrinks (see ${THIS_TEST}).`
      );
    }
  }
  return problems;
}

const tree = Object.fromEntries(
  sourceFiles().map((file) => [
    file,
    fs.readFileSync(path.join(ROOT, file), 'utf8'),
  ])
);

/**
 * The negative controls run on this small tree, not on the real one, so that a
 * real violation in `src` fails only the first test (the one with the
 * sentence that says what to do), not every control.
 */
const SYNTHETIC_LEGACY = ['src/ops/OldOps.ts'];
const SYNTHETIC = {
  [DEFINITION]: 'export function createKeyValueTable() {}\n',
  'src/ops/OldOps.ts': 'createKeyValueTable();\n',
  'src/ops/FineOps.ts': 'printDocument(parts);\n',
};
const problemsOfSynthetic = (extra, legacy = SYNTHETIC_LEGACY) =>
  problemsOf({ ...SYNTHETIC, ...extra }, legacy);

describe('the old property helpers of Console.ts', () => {
  it('are used only by the files of the list that only shrinks', () => {
    expect(problemsOf(tree)).toEqual([]);
  });

  it('are defined where the guard looks, and the guard has files to look at', () => {
    expect(Object.keys(tree)).toContain(DEFINITION);
    expect(helpersUsedBy(tree[DEFINITION])).toEqual(OLD_HELPERS);
    expect(Object.keys(tree).length).toBeGreaterThan(300);
  });

  it('are listed in a sorted list of source files of src, each once', () => {
    const list = LEGACY_CALLERS_OF_THE_OLD_PROPERTY_HELPERS;
    expect(list.length).toBeGreaterThan(0);
    expect(new Set(list).size).toBe(list.length);
    expect(list).toEqual([...list].sort());
    for (const file of list) {
      expect(file).toMatch(/^src\/.+\.ts$/);
    }
  });

  it('start from a clean synthetic tree for the controls below', () => {
    expect(problemsOfSynthetic({})).toEqual([]);
  });

  it('fail a new file that calls one, with the sentence that names printDocument and the guidance', () => {
    for (const helper of OLD_HELPERS) {
      const problems = problemsOfSynthetic({
        'src/ops/NewThingOps.ts': `const t = ${helper}();\n`,
      });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`src/ops/NewThingOps.ts uses ${helper}`);
      expect(problems[0]).toContain('printDocument');
      expect(problems[0]).toContain(GUIDANCE);
    }
  });

  it('fail a new file that only imports one, or uses it as a value, or in a test', () => {
    const imports = `import { createObjectTable } from '../utils/terminal/Console';\n`;
    expect(
      problemsOfSynthetic({ 'src/cli/new/new-describe.ts': imports })
    ).toHaveLength(1);
    expect(
      problemsOfSynthetic({
        'src/cli/new/new.ts': 'export const f = createKeyValueTable;\n',
      })
    ).toHaveLength(1);
    expect(
      problemsOfSynthetic({
        'src/ops/Thing.test.ts': 'getTableRowsFromArray(table, "a", []);\n',
      })
    ).toHaveLength(1);
    const both = problemsOfSynthetic({
      'src/ops/B.ts': 'createKeyValueTable(); createObjectTable({});\n',
    });
    expect(both).toHaveLength(1);
    expect(both[0]).toContain('uses createKeyValueTable and createObjectTable');
  });

  it('fail a helper that is named by a string used as a name: element access, a destructured or an imported name', () => {
    const named = {
      'src/ops/A.ts': "const t = C['createKeyValueTable']();\n",
      'src/ops/B.ts': "const t = (await import('x'))['createObjectTable']();\n",
      'src/ops/C.ts': 'const t = C[`getTableRowsFromArray`](a, b, c);\n',
      'src/ops/D.ts': "const { 'createObjectTable': t } = C;\n",
      'src/ops/E.ts': "import { 'createKeyValueTable' as t } from 'x';\n",
      'src/ops/F.ts': "export { 'getTableRowsFromArray' as t } from 'x';\n",
    };
    for (const [file, text] of Object.entries(named)) {
      const problems = problemsOfSynthetic({ [file]: text });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`${file} uses`);
    }
  });

  it('fail a helper that is named by a computed string key of a destructuring', () => {
    const computed = {
      'src/ops/A.ts': "const { ['createObjectTable']: t } = C;\n",
      'src/ops/B.ts': 'const { [`createKeyValueTable`]: t } = C;\n',
      'src/ops/C.ts': "function f({ ['getTableRowsFromArray']: t }) {}\n",
    };
    for (const [file, text] of Object.entries(computed)) {
      const problems = problemsOfSynthetic({ [file]: text });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`${file} uses`);
    }
  });

  it('do not fail a string that is a default value, the name that something is exported as, or the key of an object that is made', () => {
    const quiet = [
      "const { a = 'createObjectTable' } = C;",
      "const [b = 'createKeyValueTable'] = C;",
      "function f({ c = 'getTableRowsFromArray' }) {}",
      "const y = 1; export { y as 'createObjectTable' };",
      "const made = { ['createKeyValueTable']: 1, 'getTableRowsFromArray': 2 };",
      "class K { ['createObjectTable']() {} }",
    ].join('\n');
    expect(problemsOfSynthetic({ 'src/ops/Quiet.ts': quiet })).toEqual([]);
    // a name that is read from a module is still a use
    expect(
      problemsOfSynthetic({
        'src/ops/Reexport.ts': "export { 'createObjectTable' } from 'x';\n",
      })
    ).toHaveLength(1);
  });

  it('read the words between the tags of a .tsx or .jsx file as text, and still see a call inside them', () => {
    const markup = 'export const view = <div>createObjectTable</div>;\n';
    expect(problemsOfSynthetic({ 'src/ui/View.tsx': markup })).toEqual([]);
    expect(problemsOfSynthetic({ 'src/ui/View.jsx': markup })).toEqual([]);
    expect(
      problemsOfSynthetic({
        'src/ui/Real.tsx':
          'export const view = <div>{createObjectTable({})}</div>;\n',
      })
    ).toHaveLength(1);
  });

  it('read a .mts, .cts, .tsx, .jsx, .mjs and .cjs file as source, and no other file', () => {
    for (const name of [
      'a.ts',
      'a.tsx',
      'a.mts',
      'a.cts',
      'a.js',
      'a.jsx',
      'a.mjs',
      'a.cjs',
    ]) {
      expect(isSourceFile(name)).toBe(true);
    }
    for (const name of ['a.json', 'a.md', 'a.txt', 'a.d.ts.map', 'ts']) {
      expect(isSourceFile(name)).toBe(false);
    }
  });

  it('fail an entry of the list that no file uses any more, or that is gone', () => {
    const gone = problemsOfSynthetic({}, [
      ...SYNTHETIC_LEGACY,
      'src/ops/Gone.ts',
    ]);
    expect(gone).toHaveLength(1);
    expect(gone[0]).toContain('lists src/ops/Gone.ts');
    expect(gone[0]).toContain('delete its line');

    const migrated = problemsOfSynthetic({
      'src/ops/OldOps.ts': 'printDocument(parts);\n',
    });
    expect(migrated).toHaveLength(1);
    expect(migrated[0]).toContain('lists src/ops/OldOps.ts');
  });

  it('are not used by a comment, a string, a longer name or the file that defines them', () => {
    const quiet = [
      '// createKeyValueTable was here',
      '/** use printDocument, not createObjectTable */',
      "const hint = 'getTableRowsFromArray';",
      "log('createObjectTable');",
      "import x from 'createKeyValueTable';",
      'const createKeyValueTableOfTheDay = 1;',
      'const xcreateObjectTable = 2;',
      'obj.other.getTableRowsFromArrays();',
      "obj['getTableRowsFromArrays']();",
      "'createObjectTable'[0];",
    ].join('\n');
    expect(problemsOfSynthetic({ 'src/ops/Quiet.ts': quiet })).toEqual([]);
    expect(
      problemsOf(
        { [DEFINITION]: 'export function createKeyValueTable() {}\n' },
        []
      )
    ).toEqual([]);
    // a method of another object with the same name is still the helper by name: say so, do not pass it
    expect(
      problemsOf({ 'src/ops/Member.ts': 'table.createObjectTable();\n' }, [])
    ).toHaveLength(1);
  });

  it('read every file of src, not only the ones of today', () => {
    const files = sourceFiles();
    for (const folder of [
      'src/cli',
      'src/ops',
      'src/utils',
      'src/configManagerOps',
    ]) {
      expect(files.some((file) => file.startsWith(`${folder}/`))).toBe(true);
    }
  });
});
