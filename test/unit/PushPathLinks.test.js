import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from '@jest/globals';
import ts from 'typescript';

/**
 * A push must not take a link that leads nowhere or round in a loop for something that is not there
 * (https://github.com/rockcarver/frodo-cli/issues/1646). `fs.existsSync` answers `false` for such a link, and the
 * `Dirent` of any link says that it is no folder, so a push asks `src/utils/configtree/TreeLinks.ts` instead
 * (`isThere`, `isThereOrBrokenLink`, `folderNamesOf`, `filesBelow`).
 *
 * This test reads every module of `src` (a new module is read without being listed here) and counts, in each, the calls
 * of `existsSync` and the listings that ask for the entries with their types (`withFileTypes`). Each one must be in
 * the table below, with the reason why it is not part of a push. A new one fails here: ask TreeLinks, or, when the
 * code is not on the way of a push, add it to the table and say why.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

const HELPER = 'src/utils/configtree/TreeLinks.ts';

/** Module, what is counted, how often, and why that is not a push that could leave something out. */
const NOT_OF_A_PUSH = [
  [HELPER, 'existsSync', 2, 'the helper itself'],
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
    'withFileTypes',
    2,
    'config migrate, which moves files of a tree and pushes nothing',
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
  ['src/ops/ShellHistoryOps.ts', 'existsSync', 2, 'the history of the shell'],
  [
    'src/ops/configManager/ConfigFileStep.ts',
    'existsSync',
    1,
    'the optional config file of a pull',
  ],
  [
    'src/ops/configManager/FrConfigSamlOps.ts',
    'existsSync',
    1,
    'the config file of a pull',
  ],
  [
    'src/utils/Config.ts',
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
    'src/utils/settings/Version.ts',
    'existsSync',
    1,
    'the cache of the version check',
  ],
];

/**
 * What a source asks in one of the two ways that do not see a link. It looks at the syntax, not at the text, so a
 * reformatted call is still found and a word in a comment is not one.
 * @param {string} source the text of a module
 * @returns {{ existsSync: number, withFileTypes: number }} how often
 */
function asked(source) {
  const counts = { existsSync: 0, withFileTypes: 0 };
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : undefined;
      if (name === 'existsSync') counts.existsSync++;
    }
    // another name for the function would hide its calls
    if (
      ts.isImportSpecifier(node) &&
      node.propertyName?.getText() === 'existsSync'
    ) {
      counts.existsSync++;
    }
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
  test('the scan sees each form of the two questions, and no comment', () => {
    expect(
      asked(`
        import fs from 'fs';
        import { existsSync as there } from 'node:fs';
        // fs.existsSync(x) and { withFileTypes: true } in a comment are not calls
        if (!fs.existsSync(a)) there(b);
        if (existsSync
          (c)) fs.readdirSync(d, { withFileTypes: true });
        await fs.promises.readdir(e, { withFileTypes: true });
      `)
    ).toEqual({ existsSync: 3, withFileTypes: 2 });
  });

  test('no module asks existsSync or a Dirent but the ones that are no push', () => {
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
