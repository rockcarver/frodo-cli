#!/usr/bin/env node
// Makes new rows of platform defaults from two reads of a new tenant, and says
// where they differ from the rows that the CLI ships. It runs the other tools of
// this folder in their order and stops at the first one that does not end well.
// It writes below --out only and never into src/: a person reads the result and
// copies it.
//
//   node tools/baseline/baseline-refresh.mjs --take1 <tree> --take2 <tree>
//        --deny <file> --harvested-on <YYYY-MM-DD> --out <dir> [--shipped <dir>]
//        [--other <tree>] [--volatile <file>] [--keep <file>] [--allow <file>]
//        [--platform-ids <file>]
//
// <tree> is what a read of the tenant wrote (the input of baseline-extract).
// Writes below --out (which must not exist or be empty):
//   private/                         the extracted objects and both redact runs,
//                                    as private as the trees
//   candidate/manifest.json          { harvestedOn }
//   candidate/settings/<type>.json   the rows, without the types that have none
//
// Exit status: the first stage that does not end with 0 ends the run with its
// exit code: 2 bad command line or input, 3 a rule of the redaction or of the
// scan (a row that holds the name of a file is one), 4 take 1 differs from take
// 2, or the run with the takes swapped gives other rows, 5 a tree holds nothing.
// Rows that differ from the shipped ones are not a failure: that is the answer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as extractMain } from './baseline-extract.mjs';
import {
  consoleIo,
  EXIT,
  listTree,
  main as scanMain,
  parseCli,
  prepareOut,
  readTreeJson,
  readTreeText,
  realDir,
  runTool,
  stableJson,
  ToolError,
  writeOut,
} from './baseline-leakscan.mjs';
import { diffLeaves, main as redactMain } from './baseline-redact.mjs';

/**
 * The settings types that no row is shipped for: the default of `cors` is the
 * filter that its step holds, and no default is known for `config-metadata`
 * (the table of the reset says both, and a test compares).
 */
export const NO_ROW = ['config-metadata', 'cors'];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHIPPED = path.join(ROOT, 'src/ops/configDeleteBaseline/cloud');

const OPTIONS = {
  take1: { type: 'string' },
  take2: { type: 'string' },
  other: { type: 'string' },
  deny: { type: 'string' },
  out: { type: 'string' },
  'harvested-on': { type: 'string' },
  shipped: { type: 'string' },
  volatile: { type: 'string' },
  keep: { type: 'string' },
  allow: { type: 'string' },
  'platform-ids': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

const USAGE = `usage: baseline-refresh.mjs --take1 <tree> --take2 <tree> --deny <file> --harvested-on <YYYY-MM-DD> --out <dir>
         [--shipped <dir>] [--other <tree>] [--volatile <file>] [--keep <file>] [--allow <file>] [--platform-ids <file>]
exit: 0 done, 2 usage or unreadable input, 3 a rule stopped the run, 4 the takes or the two runs differ, 5 a tree holds nothing`;

/** `YYYY-MM-DD` of a real day that is not after today (UTC). */
function isPastDay(text, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const day = new Date(`${text}T00:00:00Z`);
  return (
    !Number.isNaN(day.getTime()) &&
    day.toISOString().slice(0, 10) === text &&
    text <= today
  );
}

/** Runs one tool of this folder; a run that does not end with 0 ends this one with the same code. */
function stage(name, main, argv, io) {
  const code = main(argv, io);
  if (code !== EXIT.OK) throw new ToolError('STAGE-FAILED', [name], code);
}

/** The rows of a folder `settings/`, by file name. */
function rowsIn(dir) {
  return new Map(
    listTree(dir).map((name) => [name, readTreeJson(dir, name)])
  );
}

/** True if a key or a text of a value holds the name of a file, which the export writes where a script was. */
function namesAFile(value) {
  if (typeof value === 'string') return value.includes('file://');
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(
      ([key, member]) => namesAFile(key) || namesAFile(member)
    );
  }
  return false;
}

/**
 * The two folders of rows have to be equal byte for byte: the order of the takes decides nothing.
 * @throws {ToolError} with exit code 4 if they are not
 */
export function assertSameRows(first, second) {
  const names = listTree(first);
  const others = listTree(second);
  if (
    names.join('\n') !== others.join('\n') ||
    names.some(
      (name) => readTreeText(first, name) !== readTreeText(second, name)
    )
  ) {
    throw new ToolError(
      'SWAPPED-RUN-DIFFERS',
      ['private/redact-swapped'],
      EXIT.UNSTABLE
    );
  }
}

/**
 * The command line of the refresh tool.
 * @param {string[]} argv the arguments after the script name
 * @param {{out: Function, err: Function}} io where lines go
 * @returns {number} the exit code
 */
export function main(argv, io = consoleIo) {
  return runTool('baseline-refresh', io, () => {
    const args = parseCli(argv, OPTIONS);
    if (args.help) {
      io.out(USAGE);
      return EXIT.OK;
    }
    for (const name of ['take1', 'take2', 'deny', 'out', 'harvested-on']) {
      if (!args[name]) throw new ToolError('USAGE', [`--${name} is required`]);
    }
    const harvestedOn = args['harvested-on'];
    if (!isPastDay(harvestedOn, new Date().toISOString().slice(0, 10))) {
      throw new ToolError('USAGE', ['--harvested-on']);
    }
    const trees = ['take1', 'take2', 'other']
      .filter((name) => args[name])
      .map((name) => [name, realDir(args[name], `--${name}`)]);
    // the shipped rows are read before anything is made: a folder that was named has to be there
    let shipped = new Map();
    if (args.shipped || fs.existsSync(SHIPPED)) {
      const dir = realDir(args.shipped ?? SHIPPED, '--shipped');
      shipped = rowsIn(realDir(path.join(dir, 'settings'), '--shipped'));
    }
    const out = prepareOut(args.out, [
      ...trees.map(([, dir]) => dir),
      path.join(ROOT, 'src'),
    ]);
    const below = (...segments) => path.join(out, ...segments);
    const passed = (names) =>
      names.flatMap((name) => (args[name] ? [`--${name}`, args[name]] : []));

    for (const [name, dir] of trees) {
      stage(
        `extract ${name}`,
        extractMain,
        ['--tree', dir, '--out', below('private', name)],
        io
      );
    }
    const redact = (first, second, folder, extra) =>
      stage(
        folder,
        redactMain,
        [
          '--take1',
          below('private', first),
          '--take2',
          below('private', second),
          '--deny',
          args.deny,
          '--out',
          below('private', folder),
          ...extra,
          ...passed(['volatile', 'keep', 'allow', 'platform-ids']),
        ],
        io
      );
    redact(
      'take1',
      'take2',
      'redact',
      args.other ? ['--other', below('private', 'other')] : []
    );
    redact('take2', 'take1', 'redact-swapped', []);
    assertSameRows(
      below('private', 'redact', 'settings'),
      below('private', 'redact-swapped', 'settings')
    );

    const rows = rowsIn(below('private', 'redact', 'settings'));
    const candidate = new Map(
      [...rows].filter(([, row]) => !NO_ROW.includes(row.type))
    );
    for (const [name, row] of candidate) {
      if (namesAFile(row.default)) {
        throw new ToolError('FILE-REFERENCE', ['settings', name], EXIT.LEAK);
      }
      writeOut(out, ['candidate', 'settings', name], stableJson(row));
    }
    writeOut(
      out,
      ['candidate', 'manifest.json'],
      stableJson({ harvestedOn })
    );
    // the scan reads the folder that would be committed, rows and manifest
    stage(
      'scan',
      scanMain,
      [
        '--in',
        below('candidate'),
        '--deny',
        args.deny,
        ...passed(['allow', 'platform-ids']),
      ],
      io
    );

    const counts = { same: 0, differ: 0, new: 0, missing: 0 };
    for (const name of [
      ...new Set([...candidate.keys(), ...shipped.keys()]),
    ].sort()) {
      let answer;
      if (!shipped.has(name)) {
        counts.new++;
        answer = 'new';
      } else if (!candidate.has(name)) {
        counts.missing++;
        answer = 'missing from the new read';
      } else {
        // a count and never a path: a key can be a name that a person gave
        const paths = diffLeaves(shipped.get(name), candidate.get(name)).length;
        counts[paths === 0 ? 'same' : 'differ']++;
        answer = paths === 0 ? 'same' : `${paths} key path(s) differ`;
      }
      io.out(`refresh: ${name}: ${answer}`);
    }
    io.out(
      `refresh: ${candidate.size} rows in candidate/, harvested on ${harvestedOn}; against the shipped rows: ` +
        `${counts.same} the same, ${counts.differ} differ, ${counts.new} new, ${counts.missing} missing; exit 0`
    );
    io.out(
      'refresh: nothing was written to src/. Read candidate/ and private/redact/redact-report.json, then copy candidate/ over src/ops/configDeleteBaseline/cloud/'
    );
    return EXIT.OK;
  });
}

if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) ===
    fs.realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = main(process.argv.slice(2));
}
