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

/** The source files below `src` as paths of the repository, with `/`, sorted. */
function sourceFiles() {
  return fs
    .readdirSync(path.join(ROOT, 'src'), {
      recursive: true,
      withFileTypes: true,
    })
    .filter(
      (entry) => entry.isFile() && /\.(ts|tsx|js|mjs|cjs)$/.test(entry.name)
    )
    .map((entry) =>
      path
        .relative(ROOT, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join('/')
    )
    .sort();
}

/** The old helpers that the identifiers of a source text name, in the order of first use. */
function helpersUsedBy(text) {
  // a cheap look first: the parser only reads the few files that name a helper
  if (!OLD_HELPERS.some((helper) => text.includes(helper))) return [];
  const used = [];
  const visit = (node) => {
    if (
      ts.isIdentifier(node) &&
      OLD_HELPERS.includes(node.text) &&
      !used.includes(node.text)
    ) {
      used.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('file.ts', text, ts.ScriptTarget.Latest, true));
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
    const used = helpersUsedBy(text);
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

describe('the old property helpers of Console.ts', () => {
  it('are used only by the files of the list that only shrinks', () => {
    expect(problemsOf(tree)).toEqual([]);
  });

  it('are defined where the guard looks, and the guard has files to look at', () => {
    expect(Object.keys(tree)).toContain(DEFINITION);
    expect(helpersUsedBy(tree[DEFINITION])).toEqual(OLD_HELPERS);
    expect(Object.keys(tree).length).toBeGreaterThan(300);
  });

  it('are named by the list as they are used today: a sorted list of files that exist, each once', () => {
    const list = LEGACY_CALLERS_OF_THE_OLD_PROPERTY_HELPERS;
    expect(list.length).toBeGreaterThan(0);
    expect(new Set(list).size).toBe(list.length);
    expect(list).toEqual([...list].sort());
    for (const file of list) {
      expect(file).toMatch(/^src\/.+\.ts$/);
      expect(Object.keys(tree)).toContain(file);
    }
  });

  it('fail a new file that calls one, with the sentence that names printDocument and the guidance', () => {
    for (const helper of OLD_HELPERS) {
      const files = {
        ...tree,
        'src/ops/NewThingOps.ts': `const t = ${helper}();\n`,
      };
      const problems = problemsOf(files);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`src/ops/NewThingOps.ts uses ${helper}`);
      expect(problems[0]).toContain('printDocument');
      expect(problems[0]).toContain(GUIDANCE);
    }
  });

  it('fail a new file that only imports one, or uses it as a value, or in a test', () => {
    const imports = `import { createObjectTable } from '../utils/terminal/Console';\n`;
    expect(
      problemsOf({ ...tree, 'src/cli/new/new-describe.ts': imports })
    ).toHaveLength(1);
    expect(
      problemsOf({
        ...tree,
        'src/cli/new/new.ts': 'export const f = createKeyValueTable;\n',
      })
    ).toHaveLength(1);
    expect(
      problemsOf({
        ...tree,
        'src/ops/Thing.test.ts': 'getTableRowsFromArray(table, "a", []);\n',
      })
    ).toHaveLength(1);
    const both = problemsOf({
      ...tree,
      'src/ops/B.ts': 'createKeyValueTable(); createObjectTable({});\n',
    });
    expect(both).toHaveLength(1);
    expect(both[0]).toContain('uses createKeyValueTable and createObjectTable');
  });

  it('fail an entry of the list that no file uses any more, or that is gone', () => {
    const stale = [
      ...LEGACY_CALLERS_OF_THE_OLD_PROPERTY_HELPERS,
      'src/ops/Gone.ts',
    ];
    const gone = problemsOf(tree, stale);
    expect(gone).toHaveLength(1);
    expect(gone[0]).toContain('lists src/ops/Gone.ts');
    expect(gone[0]).toContain('delete its line');

    const migrated = {
      ...tree,
      'src/ops/RealmOps.ts': tree['src/ops/RealmOps.ts'].replaceAll(
        /createKeyValueTable|createObjectTable|getTableRowsFromArray/g,
        'printDocument'
      ),
    };
    const problems = problemsOf(migrated);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('lists src/ops/RealmOps.ts');
  });

  it('are not used by a comment, a string, a longer name or the file that defines them', () => {
    const quiet = [
      '// createKeyValueTable was here',
      '/** use printDocument, not createObjectTable */',
      "const hint = 'getTableRowsFromArray';",
      'const createKeyValueTableOfTheDay = 1;',
      'const xcreateObjectTable = 2;',
      'obj.other.getTableRowsFromArrays();',
    ].join('\n');
    expect(problemsOf({ ...tree, 'src/ops/Quiet.ts': quiet })).toEqual([]);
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
