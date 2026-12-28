import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from '@jest/globals';
import ts from 'typescript';

/**
 * A push must not take a link that leads nowhere or round in a loop for something that is not there
 * (https://github.com/rockcarver/frodo-cli/issues/1646). `fs.existsSync` answers `false` for such a link, `fs.statSync`
 * and `fs.accessSync` throw for it what they throw for a name that is not there (which a `try` around them takes for
 * one), and the `Dirent` of any link says that it is no folder. So a push asks `src/utils/configtree/TreeLinks.ts`
 * instead (`isThere`, `isThereOrBrokenLink`, `folderNamesOf`, `filesBelow`).
 *
 * This test reads every module of `src` (a new module is read without being listed here) and counts, in each, the
 * uses of `existsSync`, `statSync` and `accessSync` (a call, a name in brackets, and the function taken under another
 * name) and the listings that ask for the entries with their types (`withFileTypes`). Each one must be in the table
 * below, with the reason why a push leaves nothing out there. A new one fails here: ask TreeLinks, or, when the code
 * is not on the way of a push, add it to the table and say why.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

const HELPER = 'src/utils/configtree/TreeLinks.ts';

const QUESTIONS = ['existsSync', 'statSync', 'accessSync'];

/** Module, what is counted, how often, and why a push leaves nothing out there. */
const NOT_OF_A_PUSH = [
  [HELPER, 'existsSync', 2, 'the helper itself'],
  [HELPER, 'statSync', 2, 'the helper itself'],
  [HELPER, 'withFileTypes', 3, 'the helper itself'],
  [
    'src/configManagerOps/FrConfigRawOps.ts',
    'existsSync',
    1,
    'the list of what a pull of raw configuration exports',
  ],
  [
    'src/ops/ApplicationMigrateOps.ts',
    'existsSync',
    2,
    'config migrate, which moves files of a tree and pushes nothing',
  ],
  [
    'src/ops/ApplicationMigrateOps.ts',
    'statSync',
    1,
    'config migrate, which moves files of a tree and pushes nothing',
  ],
  [
    'src/ops/ApplicationMigrateOps.ts',
    'withFileTypes',
    2,
    'config migrate, which moves files of a tree and pushes nothing',
  ],
  [
    'src/ops/ApplicationOwnedObjects.ts',
    'statSync',
    1,
    'asked after isThere, which fails on a link that cannot be followed',
  ],
  [
    'src/ops/ApplicationTemplateOps.ts',
    'existsSync',
    1,
    'the cache of the application templates',
  ],
  [
    'src/ops/ConfigOps.ts',
    'existsSync',
    3,
    'an export makes its folders when they are not there',
  ],
  [
    'src/ops/ConnectionProfileOps.ts',
    'existsSync',
    2,
    'the connection profiles in ~/.frodo',
  ],
  ['src/ops/IdmOps.ts', 'existsSync', 1, 'an export makes its folder'],
  ['src/ops/McpServerToken.ts', 'existsSync', 1, 'the token file of a server'],
  ['src/ops/McpServerToken.ts', 'statSync', 1, 'the token file of a server'],
  ['src/ops/ShellHistoryOps.ts', 'existsSync', 2, 'the history of the shell'],
  [
    'src/ops/ThemeOps.ts',
    'statSync',
    3,
    'theme import -A, which fails on a link that cannot be followed',
  ],
  [
    'src/ops/configManager/ConfigFileStep.ts',
    'existsSync',
    1,
    'the optional config file of a pull',
  ],
  [
    'src/ops/configManager/ConfigFileStep.ts',
    'statSync',
    1,
    'the config folder, of which a push has asked isThere before',
  ],
  [
    'src/ops/configManager/FrConfigSamlOps.ts',
    'existsSync',
    1,
    'the config file of a pull',
  ],
  [
    'src/utils/configtree/ExportFiles.ts',
    'existsSync',
    1,
    'the guard of what an export writes',
  ],
  ['src/utils/configtree/FrConfig.ts', 'existsSync', 1, 'no command calls it'],
  [
    'src/utils/configtree/FsFileSetReader.ts',
    'withFileTypes',
    2,
    'the file-set reader, which refuses a link that it cannot follow',
  ],
  [
    'src/utils/configtree/FsFileSetWriter.ts',
    'withFileTypes',
    1,
    'the file-set writer of a pull',
  ],
  [
    'src/utils/domain/SecurityCatalogue.ts',
    'existsSync',
    1,
    'the catalogue that ships with frodo and the layers of the user',
  ],
  [
    'src/utils/domain/SecurityCatalogue.ts',
    'withFileTypes',
    1,
    'the catalogue that ships with frodo and the layers of the user',
  ],
  [
    'src/utils/interactive/FileSystemPaths.ts',
    'statSync',
    1,
    'the file picker of a prompt',
  ],
  [
    'src/utils/interactive/FileSystemPaths.ts',
    'withFileTypes',
    1,
    'the file picker of a prompt',
  ],
  [
    'src/utils/settings/ThemeConfig.ts',
    'existsSync',
    1,
    'the color themes in ~/.frodo',
  ],
  [
    'src/utils/settings/ThemeConfig.ts',
    'statSync',
    2,
    'the color themes in ~/.frodo',
  ],
  [
    'src/utils/settings/TreeLayout.ts',
    'statSync',
    1,
    'what layout a tree has, for a pull and config migrate',
  ],
  [
    'src/utils/settings/Version.ts',
    'existsSync',
    1,
    'the cache of the version check',
  ],
];

/**
 * The name that a node takes a function by: of `fs.existsSync`, `fs['existsSync']`, `existsSync`,
 * `{ existsSync: there }` of a destructuring and `existsSync as there` of an import. The name in a plain import is not
 * a use (its uses are), and neither is the name of a property that is declared.
 * @param {ts.Node} node a node of a module
 * @returns {string | undefined} the name, if the node takes a function by name
 */
function nameTaken(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) {
    return ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : undefined;
  }
  if (ts.isImportSpecifier(node)) return node.propertyName?.getText();
  if (ts.isBindingElement(node)) return node.propertyName?.getText();
  if (!ts.isIdentifier(node)) return undefined;
  const parent = node.parent;
  if (
    ts.isImportSpecifier(parent) ||
    (ts.isBindingElement(parent) && parent.propertyName !== undefined) ||
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node)
  ) {
    return undefined;
  }
  return node.text;
}

/**
 * What a source asks in the ways that do not see a link. It looks at the syntax, not at the text, so a reformatted use
 * is still found and a word in a comment or in a text is not one.
 * @param {string} source the text of a module
 * @returns {Record<string, number>} how often, for each way
 */
function asked(source) {
  const counts = {
    existsSync: 0,
    statSync: 0,
    accessSync: 0,
    withFileTypes: 0,
  };
  const visit = (node) => {
    const name = nameTaken(node);
    if (QUESTIONS.includes(name)) counts[name]++;
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText() === 'withFileTypes'
    ) {
      counts.withFileTypes++;
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile('m.ts', source, ts.ScriptTarget.Latest, true));
  return counts;
}

/** @returns {string[]} every module of `src` that ships, relative to the root of the repository */
function modules(folder = 'src') {
  return fs
    .readdirSync(path.join(root, folder), { withFileTypes: true })
    .flatMap((entry) => {
      const name = `${folder}/${entry.name}`;
      if (entry.isDirectory()) return modules(name);
      return name.endsWith('.ts') && !/\.test\.ts$/.test(name) ? [name] : [];
    });
}

describe('a push asks TreeLinks what is there', () => {
  test('the scan sees each form of the questions, and no comment or text', () => {
    expect(
      asked(`
        import fs from 'fs';
        import { existsSync as there, statSync } from 'node:fs';
        // fs.existsSync(x) and { withFileTypes: true } in a comment are not uses
        const words = 'fs.statSync';
        if (!fs.existsSync(a)) there(b);
        if (existsSync
          (c)) fs.readdirSync(d, { withFileTypes: true });
        await fs.promises.readdir(e, { withFileTypes: true });
        const later = fs.existsSync;
        fs['existsSync'](f);
        const { existsSync: other } = fs;
        try { fs.statSync(g).isDirectory(); } catch {}
        statSync(h);
        fs.accessSync(i);
      `)
    ).toEqual({
      existsSync: 6,
      statSync: 2,
      accessSync: 1,
      withFileTypes: 2,
    });
  });

  test('no module asks in one of these ways but the ones of the table', () => {
    const found = modules().flatMap((name) =>
      Object.entries(asked(fs.readFileSync(path.join(root, name), 'utf8')))
        .filter(([, count]) => count > 0)
        .map(([what, count]) => `${name}: ${count} ${what}`)
    );
    const allowed = NOT_OF_A_PUSH.map(
      ([name, what, count]) => `${name}: ${count} ${what}`
    );
    expect(found.sort()).toEqual(allowed.sort());
  });
});
