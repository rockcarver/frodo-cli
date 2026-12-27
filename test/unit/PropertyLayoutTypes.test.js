import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@jest/globals';
import ts from 'typescript';

/**
 * A part of a document has exactly ONE shape, and the TYPE says so: a part
 * that mixes two (`{ section, rows, text }`, `{ heading, block }`) compiles to
 * nothing but a loss at run time (one half is printed, the other dropped
 * without a word), so `DocumentPart` rejects it. This test compiles snippets
 * against the real type, with the compiler of the repository.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const MODULE = path
  .join(ROOT, 'src/utils/terminal/PropertyLayout')
  .split(path.sep)
  .join('/');

/**
 * The compiler options of the snippets: `strict`, with and without `strictNullChecks`. The repository itself compiles
 * with `strictNullChecks: false` (tsconfig.json), where the compiler widens the `undefined` that it adds to a list of
 * mixed shapes to `any`, which a `never` does not take. A user of the type is in one case or the other.
 */
const OPTION_SETS = [{}, { strictNullChecks: false }];

/**
 * Compiles the lines of `lines` as statements, below an import of `DocumentPart` (line 0), and returns the lines (the
 * first statement is line 1) that the compiler reports an error on, each statement one line, under any of the option
 * sets.
 */
function errorLines(lines) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'part-types-'));
  try {
    const file = path.join(folder, 'snippet.ts');
    const text = [
      `import type { DocumentPart } from '${MODULE}';`,
      ...lines,
    ].join('\n');
    fs.writeFileSync(file, text);
    const failing = new Set();
    for (const extra of OPTION_SETS) {
      const { options } = ts.convertCompilerOptionsFromJson(
        {
          strict: true,
          noEmit: true,
          target: 'es2022',
          module: 'esnext',
          moduleResolution: 'bundler',
          skipLibCheck: true,
          types: [],
          ...extra,
        },
        folder
      );
      const program = ts.createProgram([file], options);
      const source = program.getSourceFile(file);
      for (const d of ts.getPreEmitDiagnostics(program, source)) {
        if (d.category !== ts.DiagnosticCategory.Error) continue;
        // 0 is the import, 1 the first snippet
        failing.add(source.getLineAndCharacterOfPosition(d.start ?? 0).line);
      }
    }
    return [...failing].sort((a, b) => a - b);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

/** The lines of the part expressions that the compiler rejects as a `DocumentPart`, each held in a variable. */
function failingLines(lines) {
  // through a variable: a part that is not a literal is not checked for extra
  // properties, so only the type itself can reject a mixed part
  return errorLines(
    lines.map(
      (line, i) =>
        `const raw${i} = ${line} as const; export const part${i}: DocumentPart = raw${i};`
    )
  );
}

describe('the type of a part of a document', () => {
  const GOOD = [
    "{ heading: 'h' }",
    '{ block: { a: 1 } }',
    "{ block: [['a', 1]] }",
    "{ section: 's', rows: { a: 1 } }",
    "{ section: 's', rows: [['a', 1]] }",
    "{ section: 's', text: 't' }",
    "{ section: 's', items: [1, 'x'] }",
    "{ section: 's', table: { head: ['a'], rows: [['1']], narrow: ['n'] } }",
  ];
  const MIXED = [
    "{ section: 's', rows: {}, text: 't' }",
    "{ section: 's', rows: {}, items: [] }",
    "{ section: 's', text: 't', items: [] }",
    "{ heading: 'h', block: {} }",
    "{ heading: 'h', section: 's', text: 't' }",
    "{ block: {}, section: 's', rows: {} }",
    '{ block: {}, rows: {} }',
    "{ heading: 'h', text: 't' }",
    "{ section: 's', table: { head: [], rows: [], narrow: [] }, rows: {} }",
    '{ block: {}, table: { head: [], rows: [], narrow: [] } }',
  ];
  const WRONG = [
    "{ section: 's' }",
    '{ heading: 5 }',
    "{ block: 'text' }",
    "{ section: 5, text: 't' }",
    "{ section: 's', rows: 'x' }",
    "{ text: 't' }",
  ];

  it('accepts each of the six shapes', () => {
    expect(failingLines(GOOD)).toEqual([]);
  });

  it('rejects a part that mixes two shapes, line by line', () => {
    expect(failingLines(MIXED)).toEqual(MIXED.map((_, i) => i + 1));
  });

  it('rejects a part of the wrong type, line by line', () => {
    expect(failingLines(WRONG)).toEqual(WRONG.map((_, i) => i + 1));
  });

  it('accepts a list of parts that is held in a variable or returned from a function, with no annotation', () => {
    // each line is one statement: the list keeps the type that the compiler infers for it, a union of the shapes
    const NATURAL = [
      "const a = [{ heading: 'h' }, { block: { a: 1 } }]; export const ok0: readonly DocumentPart[] = a;",
      "function b() { return [{ heading: 'h' }, { section: 's', text: 't' }]; } export const ok1: DocumentPart[] = b();",
      "const c = [1, 2].map((n) => (n > 1 ? { heading: 'h' } : { block: { n } })); export const ok2: DocumentPart[] = c;",
      "const d = [{ section: 's', rows: { a: 1 } }, { section: 's', items: ['x'] }]; export const ok3: DocumentPart[] = d;",
      "const e = { list: () => { const parts = [{ heading: 'h' }, { block: {} }]; return parts; } }; export const ok4: Record<string, () => DocumentPart[]> = e;",
    ];
    expect(errorLines(NATURAL)).toEqual([]);
  });

  it('still rejects a mixed part or a part of the wrong type inside such a list', () => {
    const BAD = [
      "const a = [{ heading: 'h' }, { heading: 'h', block: {} }]; export const bad0: DocumentPart[] = a;",
      "function b() { return [{ heading: 'h' }, { section: 's', rows: {}, text: 't' }]; } export const bad1: DocumentPart[] = b();",
      "const c = [{ heading: 'h' }, { block: 'text' }]; export const bad2: DocumentPart[] = c;",
      'const d = [{ heading: 5 }]; export const bad3: DocumentPart[] = d;',
    ];
    expect(errorLines(BAD)).toEqual(BAD.map((_, i) => i + 1));
  });
});
