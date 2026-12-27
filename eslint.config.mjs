import js from '@eslint/js';
import importX from 'eslint-plugin-import-x';
import tseslint from 'typescript-eslint';

const frodoLibRootRestriction = {
  name: '@rockcarver/frodo-lib',
  allowImportNames: ['frodo', 'state', 'FrodoError'],
  allowTypeImports: true,
  message:
    "Import library values through the 'frodo' facade; only 'frodo', 'state', 'FrodoError', and type imports may come from the package root.",
};
const frodoLibSubpathRestriction = {
  group: ['@rockcarver/frodo-lib/*'],
  message:
    "Import library values through the 'frodo' facade instead of importing from a package subpath.",
};

// Every synchronous read of standard input goes through src/utils/StdinSync.ts,
// which knows that fd 0 may be non-blocking (EAGAIN means "no input yet").
const stdinHelperHint =
  "Read standard input through 'readStdinChunkSync' or 'readStdinToEndSync' in src/utils/StdinSync.ts: once anything touches process.stdin, fd 0 is non-blocking and a direct synchronous read throws EAGAIN when no data has arrived yet.";
const stdinRestrictions = [
  {
    selector:
      "MemberExpression[property.name='fd'][object.type='MemberExpression'][object.property.name='stdin'][object.object.name='process']",
    message: stdinHelperHint,
  },
  {
    selector:
      'CallExpression[callee.name=/^(readSync|readFileSync)$/][arguments.0.value=0]',
    message: stdinHelperHint,
  },
  {
    selector:
      'CallExpression[callee.property.name=/^(readSync|readFileSync)$/][arguments.0.value=0]',
    message: stdinHelperHint,
  },
  {
    selector: "Literal[value='/dev/stdin']",
    message: stdinHelperHint,
  },
];
// Every prompt frame follows the terminal (src/utils/interactive/TerminalWidth.ts):
// the renderers default to 120 columns, so a call that leaves the width out
// silently draws a fixed-width frame.
const frameWidthHint =
  'A prompt frame follows the terminal: call useTerminalWidth() (src/utils/interactive/TerminalWidth.ts) in the prompt, pass its width to renderNavigationMenu, renderFramedBox and descriptionPanelLines, and size rows with frameInnerWidth(width). Do not rely on the 120-column default.';
const frameWidthRestrictions = [
  {
    selector:
      "CallExpression[callee.name='renderNavigationMenu'][arguments.length<2]",
    message: frameWidthHint,
  },
  {
    selector:
      "CallExpression[callee.name='descriptionPanelLines'][arguments.length<2]",
    message: frameWidthHint,
  },
  {
    selector:
      "CallExpression[callee.name='frameInnerWidth'][arguments.length=0]",
    message: frameWidthHint,
  },
  {
    selector:
      "CallExpression[callee.name='renderFramedBox'] > ObjectExpression:not(:has(> Property[key.name='width']))",
    message: frameWidthHint,
  },
];
// A failure sets process.exitCode and returns (record 0033): process.exit() ends the
// process with output still being written and skips cleanup. The command framework's
// help path and the MCP server's crash handler are the two exceptions; each carries an
// eslint-disable comment on the line with its reason.
const exitHint =
  'Set process.exitCode to a non-zero value and return instead of calling process.exit(): the call can cut off pending output and skips cleanup (record 0033). A fatal-condition handler may disable this rule on the line, with the reason.';
const exitRestrictions = [
  {
    selector:
      "CallExpression[callee.object.name='process'][callee.property.name='exit']",
    message: exitHint,
  },
];
// An alias is added with FrodoStubCommand.withAlias(name, kind) (src/cli/FrodoCommand.ts),
// which records why it exists: the help names it at the end of the description
// ("(alias: add)", "(formerly: old)") and the old name of a renamed command prints a
// notice when typed. A plain .alias() or .aliases() records nothing. withAlias is the one
// call that disables this rule on its line, with the reason.
const aliasHint =
  "Add an alias with withAlias(name, kind) instead of .alias() or .aliases(): withAlias(name) for a second spelling that stays, withAlias(name, 'transition') for the old name of a renamed command. It records the kind, so the help can say '(alias: add)' or '(formerly: old)' and the old name prints a notice when typed.";
const aliasRestrictions = [
  {
    selector:
      'CallExpression[callee.property.name=/^alias(es)?$/][arguments.length>0]',
    message: aliasHint,
  },
];
const syntaxRestrictions = [
  'LabeledStatement',
  'WithStatement',
  "ImportExpression[source.value='@rockcarver/frodo-lib']",
];
const commonRestrictions = [
  ...syntaxRestrictions,
  ...stdinRestrictions,
  ...frameWidthRestrictions,
  ...exitRestrictions,
];

export default tseslint.config(
  {
    ignores: [
      'src/**/*.test.ts',
      'src/**/*.test_.ts',
      'test/**/*.test.ts',
      'test/**/*.test_.ts',
      'tsdown.config.ts',
      'tsdown.sea.config.mts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'import-x': importX,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-deprecated': 'warn',
      'dot-notation': 'off',
      'no-console': 'warn',
      'no-underscore-dangle': 'off',
      'no-restricted-syntax': ['error', ...commonRestrictions],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            frodoLibRootRestriction,
            {
              name: 'tinyrainbow',
              message:
                "Import color from './utils/terminal/ColorTheme' (relative path may vary) instead of 'tinyrainbow' directly, so the color palette stays centralized in one place.",
            },
          ],
          patterns: [frodoLibSubpathRestriction],
        },
      ],
      'no-multi-str': 'off',
      'import-x/first': 'error',
      'import-x/no-duplicates': 'error',
    },
  },
  {
    files: ['src/cli/**/*.ts'],
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      // the restrictions of every file, plus the alias rule
      'no-restricted-syntax': [
        'error',
        ...commonRestrictions,
        ...aliasRestrictions,
      ],
    },
  },
  {
    // The one module that reads fd 0 directly.
    files: ['src/utils/StdinSync.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...syntaxRestrictions,
        ...exitRestrictions,
      ],
    },
  },
  {
    files: ['src/utils/terminal/ColorTheme.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [frodoLibRootRestriction],
          patterns: [frodoLibSubpathRestriction],
        },
      ],
    },
  }
);
