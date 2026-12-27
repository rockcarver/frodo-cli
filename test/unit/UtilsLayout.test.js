import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';
import ts from 'typescript';

/**
 * Keeps `src/utils` grouped by area, so that a shared helper has an obvious
 * home and the folder does not grow into a heap again. Four rules; each
 * failure says what to do and names the guidance file:
 *
 * 1. The root of `src/utils` holds only the files of HELD_AT_THE_ROOT (and
 *    the `.DS_Store` of macOS). A new file goes into the folder that names
 *    its area.
 * 2. Every folder of `src/utils` is a row of FOLDERS with one line of purpose,
 *    so that a new folder is a decision and not an accident. A folder inside
 *    a folder is not allowed: the folders are one level deep.
 * 3. A folder imports only the folders that ALLOWED_IMPORTS lists for it.
 *    The imports that go "up" into `interactive/` today (UP_EDGES) and the
 *    imports of `interactive/` into `src/ops` and `src/cli`
 *    (INTERACTIVE_REACHES_OUT) are named one by one.
 * 4. Only `src/utils/terminal/` imports `cli-table3`.
 *
 * Three lists name exceptions: HELD_AT_THE_ROOT, UP_EDGES and
 * INTERACTIVE_REACHES_OUT. They only shrink:
 * - NEVER add a line to one of them. Put the new file into its folder, or
 *   change the code so that the import is not needed.
 * - When the file moved or the import is gone, delete its line. The test fails
 *   until you do, so the lists cannot go stale.
 *
 * Tests (`*.test.ts`) are not judged for imports: they may reach across
 * folders to build their subject. The rules read the source text only; they
 * need no build.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const UTILS = path.join(ROOT, 'src/utils');
const GUIDANCE = '.github/instructions/utils-layout.instructions.md';
const THIS_TEST = 'test/unit/UtilsLayout.test.js';
const DECISIONS =
  'https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/';

// The decision records that name a file of src/utils by its exact path in
// `applies-to`. The Record Keeper fails a pull request that leaves such a path
// without a file, and a sealed record is never edited, so each file stays where
// its record says until a new record supersedes that one.
const STDIN = `${DECISIONS}0003-synchronous-stdin-reads-go-through-one-helper.md (synchronous stdin reads go through one helper)`;
const FRAME_WIDTH = `${DECISIONS}0004-prompt-frames-follow-the-terminal-width.md (prompt frames follow the terminal width)`;
const ACCESS_PROFILE = `${DECISIONS}0050-the-command-line-says-what-an-interactive-login-can-do-in-one-wording-from-the-access-profile-of-the-library.md (one wording for what an interactive login can do)`;
const CONFIRMATION = `${DECISIONS}0058-confirmation-and-the-experimental-label.md (confirmation and the experimental label)`;
const SELECTOR = `${DECISIONS}0059-a-selector-is-an-id-or-a-name-never-a-path.md (a selector is an id or a name, never a path)`;
const FILE_REFERENCE = `${DECISIONS}0061-a-file-reference-must-stay-inside-the-config-folder.md (a file reference must stay inside the config folder)`;
const ONE_NAME = `${DECISIONS}0063-a-name-that-a-tenant-gives-is-one-name-in-the-config-folder.md (a name that a tenant gives is one name in the config folder)`;
const PLAIN_ID = `${DECISIONS}0067-an-id-selector-is-a-plain-name-in-every-command.md (an id selector is a plain name in every command)`;

/**
 * The files that stay at the root of `src/utils`. `folder` is where the file
 * will go when its records are superseded; until then the import rules judge
 * the file as if it sat there. `heldBy` names the records that hold it.
 */
const HELD_AT_THE_ROOT = {
  'AccessCommandAreas.ts': { folder: 'connection', heldBy: [ACCESS_PROFILE] },
  'AccessErrorAdvice.ts': { folder: 'advice', heldBy: [ACCESS_PROFILE] },
  'AccessProfileText.ts': { folder: 'connection', heldBy: [ACCESS_PROFILE] },
  'BulkDeleteGuard.ts': { folder: 'operation', heldBy: [CONFIRMATION] },
  'Config.ts': { folder: 'settings', heldBy: [ONE_NAME] },
  'ConfigTreePath.ts': {
    folder: 'configtree',
    heldBy: [SELECTOR, FILE_REFERENCE, ONE_NAME],
  },
  'ListedId.ts': { folder: 'operation', heldBy: [PLAIN_ID] },
  'OperationRun.ts': { folder: 'operation', heldBy: [ONE_NAME] },
  'PlainName.ts': { folder: 'operation', heldBy: [PLAIN_ID] },
  'Prompt.ts': { folder: 'terminal', heldBy: [STDIN] },
  'StdinSync.ts': { folder: 'terminal', heldBy: [STDIN] },
  'TextLayout.ts': { folder: 'terminal', heldBy: [FRAME_WIDTH] },
};

/** Every folder of `src/utils`, with what belongs in it. */
const FOLDERS = {
  terminal:
    'What the CLI prints and reads at the terminal: output, colours, text layout, standard input, the synchronous prompt.',
  advice: 'The advice text that is printed together with an error.',
  connection: 'Words and data about a login and the saved connection profiles.',
  settings:
    'The files under ~/.frodo that hold CLI settings, the config folder path and the version.',
  configtree:
    'The config tree on disk: path rules, the file-set reader and the file-set writer.',
  operation:
    'Rules for a command that runs several operations or deletes: the run, the guard, the plain name of an id.',
  domain:
    'Code that only one command area uses; it moves next to its command when that area gets a folder of its own.',
  interactive:
    'All prompt code. It imports src/ops and src/cli only in the places of INTERACTIVE_REACHES_OUT.',
};

/**
 * Which folder may import which, as measured when the folders were made.
 * `interactive` sits on top and imports the folders below it; nothing here
 * lets a folder import `interactive` (see UP_EDGES) or `settings`.
 */
const ALLOWED_IMPORTS = {
  terminal: ['advice'],
  advice: ['connection'],
  connection: [],
  settings: ['terminal', 'configtree'],
  configtree: ['operation'],
  operation: ['terminal', 'advice'],
  domain: [],
  interactive: ['terminal', 'advice', 'connection', 'domain', 'operation'],
};

/**
 * The imports that go from a lower folder up into `interactive/`. They make
 * the one cycle of the folders (interactive, terminal, operation). Paths are
 * relative to src/utils.
 */
const UP_EDGES = [
  'BulkDeleteGuard.ts -> interactive/PromptGate.ts',
  'BulkDeleteGuard.ts -> interactive/PromptGateState.ts',
  'Prompt.ts -> interactive/TransientFrame.ts',
  'operation/UnresolvedEsvOption.ts -> interactive/DefaultsStore.ts',
  'terminal/Console.ts -> interactive/TransientFrame.ts',
];

/**
 * The imports of `interactive/` into `src/ops` and `src/cli`. Three load the
 * module lazily; `JourneyDebugPrompt` importing `JourneyDebugAggregator` is the
 * one exception that the layering record names
 * (${DECISIONS}0005-interactive-layering.md, interactive layering).
 */
const INTERACTIVE_REACHES_OUT = [
  'interactive/EntityPickers.ts -> src/cli/ResolveInteractiveInputs',
  'interactive/JourneyDebugPrompt.ts -> src/ops/JourneyDebugAggregator',
  'interactive/RealmPickers.ts -> src/cli/ResolveInteractiveInputs',
  'interactive/RealmPickers.ts -> src/ops/RealmOps',
];
const OUTSIDE_LAYERS = ['src/ops/', 'src/cli/', 'src/configManagerOps/'];

/**
 * Files that the root rule does not judge: exactly these names. macOS creates
 * `.DS_Store` in a folder that the Finder opened; git ignores it, so it is no
 * part of the tree, and it must not fail the test on a Mac. Any other hidden
 * file at the root is still refused.
 */
const NOT_JUDGED_AT_THE_ROOT = ['.DS_Store'];

// ---- reading the source text

/** The extensions of a source file, in the order in which an import is tried. The one place that names them. */
const SOURCE_EXTENSIONS = [
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs',
];
const SOURCE_EXTENSION = new RegExp(`\\.(?:${SOURCE_EXTENSIONS.join('|')})$`);

/** A TypeScript or JavaScript source file, a test or not. */
const isSource = (file) => SOURCE_EXTENSION.test(file);

const isTest = (file) =>
  new RegExp(`\\.test\\.(?:${SOURCE_EXTENSIONS.join('|')})$`).test(file);

/** A source file that the import rules read for the folders of src/utils: not a test. */
const isModule = (file) => isSource(file) && !isTest(file);

/** The source files below `dir` as paths relative to it, with `/`, sorted. */
function filesBelow(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(dir, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join('/')
    )
    .sort();
}

/**
 * Every module specifier of a file: `import`, `export ... from` (also
 * `export * as ns from`), `import()`, `require()`, `import x = require()` and
 * `import('x').T` in a type. The TypeScript parser reads the text, so a
 * comment, a string or a regular expression that looks like an import is not
 * one, and none of them hides the code after it. `fileName` tells the parser
 * which language the text is (TypeScript, JavaScript, JSX).
 */
function specifiersOf(text, fileName = 'module.ts') {
  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    false
  );
  const specifiers = [];
  const add = (node) => {
    if (node !== undefined && ts.isStringLiteralLike(node)) {
      specifiers.push(node.text);
    }
  };
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined
    ) {
      add(node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression);
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length > 0 &&
      ['import', 'require'].includes(node.expression.getText(source))
    ) {
      add(node.arguments[0]);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument)
    ) {
      add(node.argument.literal);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

/** The file that a relative specifier names (`.js` for `.ts` is the way the sources spell it), as an absolute path, or undefined. */
function resolveSpecifier(fromFile, specifier) {
  if (!specifier.startsWith('.')) return undefined;
  const target = path.resolve(path.dirname(fromFile), specifier);
  const stem = target.replace(SOURCE_EXTENSION, '');
  return [
    ...SOURCE_EXTENSIONS.map((extension) => `${stem}.${extension}`),
    target,
    path.join(stem, 'index.ts'),
  ].find(
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()
  );
}

/**
 * What the modules of src/utils import: `imports` are the ones that stay in
 * src/utils (`from -> to`, relative to it), `leaving` the ones that go to
 * another place of `src` (`from -> src/...` without the extension).
 */
function readImports(modules) {
  const imports = [];
  const leaving = [];
  for (const module of modules) {
    const file = path.join(UTILS, module);
    for (const specifier of specifiersOf(fs.readFileSync(file, 'utf8'), file)) {
      const target = resolveSpecifier(file, specifier);
      if (target === undefined) continue;
      const inUtils = path.relative(UTILS, target).split(path.sep).join('/');
      if (!inUtils.startsWith('..')) {
        imports.push({ from: module, to: inUtils });
        continue;
      }
      const inRepo = path
        .relative(ROOT, target)
        .split(path.sep)
        .join('/')
        .replace(/\.ts$/, '');
      leaving.push({ from: module, to: inRepo });
    }
  }
  return { imports, leaving };
}

/** The folder that judges a file: its own, or, for a file held at the root, the one it will move to. */
const folderOf = (file, held = HELD_AT_THE_ROOT) =>
  file.includes('/') ? file.split('/')[0] : held[file]?.folder;

// ---- the rules; each returns the list of problems, empty when all is well

function rootProblems(rootFiles, held = HELD_AT_THE_ROOT) {
  const problems = [];
  for (const file of rootFiles) {
    if (NOT_JUDGED_AT_THE_ROOT.includes(file)) continue;
    if (held[file] === undefined) {
      problems.push(
        `src/utils/${file} is at the root of src/utils. Put the file into the folder of src/utils that names its area (see ${GUIDANCE}). The root keeps only the files that an accepted decision record names by path (HELD_AT_THE_ROOT in ${THIS_TEST}); never add one.`
      );
    }
  }
  for (const [file, { heldBy }] of Object.entries(held)) {
    if (!rootFiles.includes(file)) {
      problems.push(
        `HELD_AT_THE_ROOT lists ${file}, which is not at the root of src/utils any more: delete its line (it was held by ${heldBy.join(' and ')}). The list only shrinks.`
      );
    }
  }
  return problems;
}

function folderProblems(folders, known = FOLDERS) {
  const problems = [];
  for (const folder of folders) {
    if (known[folder] === undefined) {
      problems.push(
        `src/utils/${folder}/ is a new folder. A folder is a decision: add a row with its purpose to FOLDERS and its imports to ALLOWED_IMPORTS in ${THIS_TEST}, and say in the pull request why no folder of the table fits (see ${GUIDANCE}).`
      );
    }
  }
  for (const folder of Object.keys(known)) {
    if (!folders.includes(folder)) {
      problems.push(
        `FOLDERS lists ${folder}, which is not a folder of src/utils: delete its row from FOLDERS and ALLOWED_IMPORTS.`
      );
    }
  }
  return problems;
}

/** `directories` are the folders below src/utils at any depth, relative to it. */
function nestedProblems(directories) {
  return directories
    .filter((directory) => directory.includes('/'))
    .map(
      (directory) =>
        `src/utils/${directory}/ is a folder inside a folder. The folders of src/utils are one level deep: put the file into src/utils/${directory.split('/')[0]}/, or add a folder of its own with a row in FOLDERS (see ${GUIDANCE}).`
    );
}

function importProblems(
  { imports, leaving },
  {
    allowed = ALLOWED_IMPORTS,
    upEdges = UP_EDGES,
    reachesOut = INTERACTIVE_REACHES_OUT,
    held = HELD_AT_THE_ROOT,
  } = {}
) {
  const problems = [];
  const usedUpEdges = new Set();
  for (const { from, to } of imports) {
    const fromFolder = folderOf(from, held);
    const toFolder = folderOf(to, held);
    // A file at the root that is not held is reported by the rule for the root.
    if (fromFolder === undefined || toFolder === undefined) continue;
    if (fromFolder === toFolder) continue;
    if (allowed[fromFolder]?.includes(toFolder)) continue;
    const edge = `${from} -> ${to}`;
    if (upEdges.includes(edge)) {
      usedUpEdges.add(edge);
      continue;
    }
    problems.push(
      `src/utils/${from} imports src/utils/${to}, and the folder ${fromFolder} does not import the folder ${toFolder}. Move the code to a folder that may be imported, or, if the dependency is right, add ${toFolder} to ALLOWED_IMPORTS.${fromFolder} with the reason in ${THIS_TEST} (see ${GUIDANCE}).`
    );
  }
  for (const edge of upEdges) {
    if (!usedUpEdges.has(edge)) {
      problems.push(
        `UP_EDGES lists '${edge}', which is not an import that goes up into interactive any more: delete its line. The list only shrinks.`
      );
    }
  }
  const usedReaches = new Set();
  for (const { from, to } of leaving) {
    if (folderOf(from, held) !== 'interactive') continue;
    if (!OUTSIDE_LAYERS.some((layer) => to.startsWith(layer))) continue;
    const edge = `${from} -> ${to}`;
    if (reachesOut.includes(edge)) {
      usedReaches.add(edge);
      continue;
    }
    problems.push(
      `src/utils/${from} imports ${to}. Prompt code in src/utils/interactive imports src/ops and src/cli only in the places of INTERACTIVE_REACHES_OUT, and no place is added (see ${GUIDANCE}): take the loader as a parameter and let the command file inject it.`
    );
  }
  for (const edge of reachesOut) {
    if (!usedReaches.has(edge)) {
      problems.push(
        `INTERACTIVE_REACHES_OUT lists '${edge}', which is not an import of interactive any more: delete its line. The list only shrinks.`
      );
    }
  }
  return problems;
}

/** `files` maps a path of the repository to the text of the file. */
function tableProblems(files) {
  const problems = [];
  for (const [file, text] of Object.entries(files)) {
    if (file.startsWith('src/utils/terminal/')) continue;
    const imports = specifiersOf(text, file).some(
      (specifier) =>
        specifier === 'cli-table3' || specifier.startsWith('cli-table3/')
    );
    if (imports) {
      problems.push(
        `${file} imports cli-table3. Only src/utils/terminal/ draws tables: print through src/utils/terminal/Console.ts (see ${GUIDANCE}).`
      );
    }
  }
  return problems;
}

// ---- the tree as it is

const entries = fs.readdirSync(UTILS, { withFileTypes: true });
const rootFiles = entries
  .filter((entry) => !entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const directories = fs
  .readdirSync(UTILS, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) =>
    path
      .relative(UTILS, path.join(entry.parentPath, entry.name))
      .split(path.sep)
      .join('/')
  )
  .sort();
const folders = directories.filter((directory) => !directory.includes('/'));
const modules = filesBelow(UTILS).filter(isModule);

describe('the root of src/utils', () => {
  const held = Object.keys(HELD_AT_THE_ROOT);

  it('holds only the files that a decision record names by path', () => {
    expect(rootProblems(rootFiles)).toEqual([]);
  });

  it('fails a new file with the sentence that names the guidance', () => {
    const problems = rootProblems([...held, 'NewThing.ts']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('src/utils/NewThing.ts is at the root');
    expect(problems[0]).toContain(
      `Put the file into the folder of src/utils that names its area (see ${GUIDANCE})`
    );
  });

  it('fails a test file at the root as well', () => {
    expect(rootProblems([...held, 'Thing.test.ts'])).toHaveLength(1);
  });

  it('does not judge the .DS_Store of macOS, and judges any other hidden file', () => {
    expect(rootProblems([...held, '.DS_Store'])).toEqual([]);
    for (const hidden of ['.hidden', '.env', '.DS_Store.bak', '.ds_store']) {
      const problems = rootProblems([...held, hidden]);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`src/utils/${hidden} is at the root`);
    }
  });

  it('fails a held file that is not at the root any more, so that the list only shrinks', () => {
    const problems = rootProblems(held.filter((f) => f !== 'Prompt.ts'));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('HELD_AT_THE_ROOT lists Prompt.ts');
    expect(problems[0]).toContain(STDIN);
  });

  it('names a record for every held file, and a folder of FOLDERS to judge it in', () => {
    for (const [file, { folder, heldBy }] of Object.entries(HELD_AT_THE_ROOT)) {
      expect(heldBy.length).toBeGreaterThan(0);
      for (const record of heldBy) expect(record).toContain(DECISIONS);
      expect(Object.keys(FOLDERS)).toContain(folder);
      expect(file).toMatch(/^[A-Z][A-Za-z0-9]*\.ts$/);
    }
  });
});

describe('the folders of src/utils', () => {
  const known = Object.keys(FOLDERS);

  it('are all in the table with a line of purpose', () => {
    expect(folderProblems(folders)).toEqual([]);
    for (const purpose of Object.values(FOLDERS)) {
      expect(purpose.trim().length).toBeGreaterThan(0);
    }
  });

  it('fail a new folder with the sentence that names the guidance', () => {
    const problems = folderProblems([...known, 'helpers']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('src/utils/helpers/ is a new folder');
    expect(problems[0]).toContain(GUIDANCE);
  });

  it('fail a row for a folder that is gone', () => {
    const problems = folderProblems(known.filter((f) => f !== 'domain'));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('FOLDERS lists domain');
  });

  it('have no folder inside them', () => {
    expect(nestedProblems(directories)).toEqual([]);
  });

  it('fail a folder inside a folder, and name the folder to use', () => {
    const problems = nestedProblems([...directories, 'terminal/deep']);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      'src/utils/terminal/deep/ is a folder inside a folder'
    );
    expect(problems[0]).toContain('put the file into src/utils/terminal/');
    expect(problems[0]).toContain(GUIDANCE);
  });

  it('have an import row each, and name only folders of the table', () => {
    expect(Object.keys(ALLOWED_IMPORTS).sort()).toEqual(
      Object.keys(FOLDERS).sort()
    );
    for (const targets of Object.values(ALLOWED_IMPORTS)) {
      for (const target of targets)
        expect(Object.keys(FOLDERS)).toContain(target);
    }
  });
});

describe('what the folders import', () => {
  const found = readImports(modules);

  it('stays inside the table, apart from the imports that go up', () => {
    expect(importProblems(found)).toEqual([]);
  });

  it('sees the imports that it is meant to judge', () => {
    // A rule that reads nothing passes for the wrong reason.
    expect(found.imports.length).toBeGreaterThan(50);
    expect(found.imports).toContainEqual({
      from: 'terminal/Console.ts',
      to: 'terminal/ColorTheme.ts',
    });
    expect(found.leaving).toContainEqual({
      from: 'interactive/RealmPickers.ts',
      to: 'src/ops/RealmOps',
    });
  });

  // The rules below run on made-up imports, with the exception lists emptied, so
  // that they say the same whatever the tree holds.
  const none = { imports: [], leaving: [] };
  const noExceptions = { upEdges: [], reachesOut: [] };

  it('fails an import between folders that the table does not list', () => {
    const problems = importProblems(
      {
        ...none,
        imports: [{ from: 'advice/AirGapHint.ts', to: 'terminal/Console.ts' }],
      },
      noExceptions
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      'src/utils/advice/AirGapHint.ts imports src/utils/terminal/Console.ts, and the folder advice does not import the folder terminal'
    );
    expect(problems[0]).toContain(GUIDANCE);
  });

  it('lets a folder import the folders that the table lists, and its own', () => {
    expect(
      importProblems(
        {
          ...none,
          imports: [
            { from: 'terminal/Console.ts', to: 'advice/AirGapHint.ts' },
            { from: 'terminal/Console.ts', to: 'terminal/ColorTheme.ts' },
            {
              from: 'interactive/PromptGate.ts',
              to: 'operation/PlanHeading.ts',
            },
          ],
        },
        noExceptions
      )
    ).toEqual([]);
  });

  it('judges a file that is held at the root in the folder it will move to', () => {
    const problems = importProblems(
      {
        ...none,
        imports: [{ from: 'TextLayout.ts', to: 'settings/SettingsStore.ts' }],
      },
      noExceptions
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      'the folder terminal does not import the folder settings'
    );
  });

  it('fails a new import that goes up into interactive', () => {
    const problems = importProblems(
      {
        ...none,
        imports: [
          { from: 'terminal/ColorTheme.ts', to: 'interactive/PromptGate.ts' },
        ],
      },
      noExceptions
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      'the folder terminal does not import the folder interactive'
    );
  });

  it('lets an import that UP_EDGES names go up, and fails the line of one that is gone', () => {
    const edge = {
      from: 'terminal/Console.ts',
      to: 'interactive/TransientFrame.ts',
    };
    const upEdges = ['terminal/Console.ts -> interactive/TransientFrame.ts'];
    expect(
      importProblems({ ...none, imports: [edge] }, { ...noExceptions, upEdges })
    ).toEqual([]);
    const problems = importProblems(none, { ...noExceptions, upEdges });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      "UP_EDGES lists 'terminal/Console.ts -> interactive/TransientFrame.ts'"
    );
  });

  it('fails a new import of src/ops or src/cli from interactive', () => {
    for (const to of [
      'src/ops/JourneyOps',
      'src/cli/FrodoCommand',
      'src/ops/configManager/FrConfigAllOps',
    ]) {
      const problems = importProblems(
        { ...none, leaving: [{ from: 'interactive/PromptGate.ts', to }] },
        noExceptions
      );
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(
        `src/utils/interactive/PromptGate.ts imports ${to}`
      );
      expect(problems[0]).toContain(GUIDANCE);
    }
  });

  it('leaves the other folders and the other places of src alone', () => {
    expect(
      importProblems(
        {
          ...none,
          leaving: [
            { from: 'settings/TreeLayout.ts', to: 'src/ops/AgentFamilies' },
            { from: 'interactive/PromptGate.ts', to: 'src/help/SampleData' },
          ],
        },
        noExceptions
      )
    ).toEqual([]);
  });

  it('lets an import that INTERACTIVE_REACHES_OUT names through, and fails the line of one that is gone', () => {
    const leaving = [
      { from: 'interactive/RealmPickers.ts', to: 'src/ops/RealmOps' },
    ];
    const reachesOut = ['interactive/RealmPickers.ts -> src/ops/RealmOps'];
    expect(
      importProblems({ ...none, leaving }, { ...noExceptions, reachesOut })
    ).toEqual([]);
    const problems = importProblems(none, { ...noExceptions, reachesOut });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(
      "INTERACTIVE_REACHES_OUT lists 'interactive/RealmPickers.ts -> src/ops/RealmOps'"
    );
  });

  it('is not fooled by a block-comment opener inside a string', () => {
    const text = [
      "const pattern = 'a/*';",
      "const lazy = await import('../terminal/Console');",
      "const closer = '*/';",
    ].join('\n');
    expect(specifiersOf(text)).toEqual(['../terminal/Console']);
  });

  it('does not read an import that a string only quotes', () => {
    expect(
      specifiersOf(
        'const code = \'const rl = require("node:readline");\'; const a = 1;'
      )
    ).toEqual([]);
  });

  it('reads the source files of a folder: every TypeScript and JavaScript extension, not tests', () => {
    for (const file of [
      'advice/Zzz.ts',
      'advice/Zzz.d.ts',
      'advice/Zzz.mts',
      'advice/Zzz.cts',
      'advice/Zzz.tsx',
      'advice/Zzz.js',
      'advice/Zzz.mjs',
      'advice/Zzz.cjs',
      'advice/Zzz.jsx',
      'Zzz.mjs',
    ]) {
      expect(isSource(file)).toBe(true);
      expect(isModule(file)).toBe(true);
    }
    for (const file of [
      'advice/Zzz.test.ts',
      'advice/Zzz.test.js',
      'advice/Zzz.test.mts',
      'advice/Zzz.unit.test.tsx',
    ]) {
      expect(isSource(file)).toBe(true);
      expect(isModule(file)).toBe(false);
    }
    for (const file of [
      'advice/Zzz.json',
      'advice/Zzz.md',
      'advice/.DS_Store',
    ]) {
      expect(isSource(file)).toBe(false);
      expect(isModule(file)).toBe(false);
    }
  });

  it.each([
    ['import', "import a from '../terminal/Console';"],
    ['import type', "import type { A } from '../terminal/Console';"],
    [
      'import with an inline type',
      "import { type A, B } from '../terminal/Console';",
    ],
    ['import of nothing but the effect', "import '../terminal/Console';"],
    [
      'import in the stage-3 defer form',
      "import defer * as ns from '../terminal/Console';",
    ],
    ['export from', "export { a } from '../terminal/Console';"],
    ['export type from', "export type { A } from '../terminal/Console';"],
    ['export star', "export * from '../terminal/Console';"],
    ['export star as a name', "export * as ns from '../terminal/Console';"],
    ['export type star', "export type * from '../terminal/Console';"],
    [
      'export type star as a name',
      "export type * as ns from '../terminal/Console';",
    ],
    ['dynamic import', "const m = await import('../terminal/Console');"],
    [
      'dynamic import without a substitution',
      'const m = await import(`../terminal/Console`);',
    ],
    ['require', "const m = require('../terminal/Console');"],
    ['import equals require', "import m = require('../terminal/Console');"],
    ['import in a type', "let m: import('../terminal/Console').A;"],
    [
      'import after a regular expression with a quote',
      "const re = /'/; const m = await import('../terminal/Console');",
    ],
    [
      'import after a regular expression with a backtick',
      "const re = /`/;\nconst m = await import('../terminal/Console');\nconst t = `a`;",
    ],
    [
      'import after a regular expression with two slashes',
      "const re = /\\//; const m = await import('../terminal/Console');",
    ],
  ])('reads %s', (_name, text) => {
    expect(specifiersOf(text)).toEqual(['../terminal/Console']);
  });

  it('reads JavaScript and JSX as what they are', () => {
    expect(specifiersOf("const a = require('./A');", 'advice/Zzz.cjs')).toEqual(
      ['./A']
    );
    expect(
      specifiersOf(
        "import B from './B';\nexport const x = <B prop='it&apos;s' />;",
        'advice/Zzz.jsx'
      )
    ).toEqual(['./B']);
  });

  it('reads an import in each of the forms that the sources use', () => {
    const text = [
      "import a from './A';",
      "import type { B } from '../b/B.js';",
      "import { type C,\n  D } from './C';",
      "export * from './E';",
      "import './F';",
      "const g = await import('./G');",
      "const h = require('./H');",
      "import i = require('./I');",
      "let j: import('./J').J;",
      "// import ignored from './Comment';",
      "/* import ignoredToo from './Block'; */",
    ].join('\n');
    expect(specifiersOf(text).sort()).toEqual(
      [
        '../b/B.js',
        './A',
        './C',
        './E',
        './F',
        './G',
        './H',
        './I',
        './J',
      ].sort()
    );
  });
});

describe('cli-table3', () => {
  const sources = Object.fromEntries(
    filesBelow(path.join(ROOT, 'src'))
      .filter(isSource)
      .map((file) => [
        `src/${file}`,
        fs.readFileSync(path.join(ROOT, 'src', file), 'utf8'),
      ])
  );

  it('is imported only from src/utils/terminal', () => {
    expect(tableProblems(sources)).toEqual([]);
  });

  it('is imported there, so that the rule reads something', () => {
    const importers = Object.entries(sources)
      .filter(([file, text]) => specifiersOf(text, file).includes('cli-table3'))
      .map(([file]) => file);
    expect(importers.length).toBeGreaterThan(0);
    expect(
      importers.every((file) => file.startsWith('src/utils/terminal/'))
    ).toBe(true);
  });

  it('fails an import from another place, in each form, and names the guidance', () => {
    const problems = tableProblems({
      'src/ops/FooOps.ts': "import Table from 'cli-table3';",
      'src/cli/foo/foo-list.ts': "const t = await import('cli-table3');",
      'src/utils/domain/Bar.ts': "const T = require('cli-table3/src/table');",
      'src/utils/terminal/Console.ts': "import Table from 'cli-table3';",
    });
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).not.toContain(
      'src/utils/terminal/Console.ts imports'
    );
    for (const problem of problems) expect(problem).toContain(GUIDANCE);
  });
});
