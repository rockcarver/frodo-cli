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

/** The lines (0 is the import, the first snippet is line 1) of `lines` that the compiler reports an error on, each snippet one line. */
function failingLines(lines) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'part-types-'));
  try {
    const file = path.join(folder, 'snippet.ts');
    const text = [
      `import type { DocumentPart } from '${MODULE}';`,
      // through a variable: a part that is not a literal is not checked for extra
      // properties, so only the type itself can reject a mixed part
      ...lines.map(
        (line, i) =>
          `const raw${i} = ${line} as const; export const part${i}: DocumentPart = raw${i};`
      ),
    ].join('\n');
    fs.writeFileSync(file, text);
    const { options } = ts.convertCompilerOptionsFromJson(
      {
        strict: true,
        noEmit: true,
        target: 'es2022',
        module: 'esnext',
        moduleResolution: 'bundler',
        skipLibCheck: true,
        types: [],
      },
      folder
    );
    const program = ts.createProgram([file], options);
    const source = program.getSourceFile(file);
    return ts
      .getPreEmitDiagnostics(program, source)
      .filter((d) => d.category === ts.DiagnosticCategory.Error)
      .map(
        (d) => source.getLineAndCharacterOfPosition(d.start ?? 0).line // 0 is the import, 1 the first snippet
      );
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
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
  ];
  const WRONG = [
    "{ section: 's' }",
    '{ heading: 5 }',
    "{ block: 'text' }",
    "{ section: 5, text: 't' }",
    "{ section: 's', rows: 'x' }",
    "{ text: 't' }",
  ];

  it('accepts each of the five shapes', () => {
    expect(failingLines(GOOD)).toEqual([]);
  });

  it('rejects a part that mixes two shapes, line by line', () => {
    expect(failingLines(MIXED)).toEqual(MIXED.map((_, i) => i + 1));
  });

  it('rejects a part of the wrong type, line by line', () => {
    expect(failingLines(WRONG)).toEqual(WRONG.map((_, i) => i + 1));
  });
});
