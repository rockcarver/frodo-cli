import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';

/**
 * tools/StreamGuardEnvironment.cjs is the Jest environment (`testEnvironment` of
 * package.json) that fails a test file which leaves process.stdin, process.stdout
 * or process.stderr changed: the streams are one object for all the files of a
 * Jest worker, so a leak breaks whichever file runs next (the order-dependent
 * `isTTY` failure of https://github.com/rockcarver/frodo-cli/pull/1740).
 *
 * The first half tests the comparison on fake streams (nothing here touches the
 * real ones). The second half runs a real Jest over fixture files, because the
 * parts that only Jest can show are: the check runs after the last hook of the
 * file, only for the folders that are guarded, and the next file is not a victim.
 */

const require = createRequire(import.meta.url);
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const ENVIRONMENT = path.join(ROOT, 'tools/StreamGuardEnvironment.cjs');
const Guard = require('../../tools/StreamGuardEnvironment.cjs');
const {
  STREAMS,
  STREAM_PROPERTIES,
  takeSnapshot,
  findChanges,
  putBack,
  failureMessage,
  describeDescriptor,
  isGuarded,
  GUARDED_FOLDERS,
} = Guard;
/** The environment that the guard extends: what `super.teardown()` of the guard is. */
const NodeEnvironment = require('jest-environment-node').TestEnvironment;

/** The three streams of a fake `process`: a pipe has none of the terminal properties. */
function pipes() {
  return { stdin: {}, stdout: {}, stderr: {} };
}

/** A fake terminal, as a tty.WriteStream is: own `isTTY`, `columns` and `rows`, and a `getWindowSize`. */
function terminal(size = [80, 24]) {
  const stream = { isTTY: true, columns: size[0], rows: size[1] };
  stream.getWindowSize = () => [stream.columns, stream.rows];
  return stream;
}

/** A pipe that carries the numbers of a window: the number is compared, as it is in CI. */
function sizedPipe(size = [80, 24]) {
  return { columns: size[0], rows: size[1] };
}

const own = (value, flags = {}) => ({
  value,
  writable: true,
  enumerable: true,
  configurable: true,
  ...flags,
});

const textOf = (snapshot) => findChanges(snapshot).map((c) => c.text);

describe('what the guard measures', () => {
  it('measures the three streams, the six properties that a test sets to look like a terminal, and whether the stream can still get new properties', () => {
    expect(STREAMS).toEqual(['stdin', 'stdout', 'stderr']);
    expect(STREAM_PROPERTIES).toEqual([
      'isTTY',
      'columns',
      'rows',
      'write',
      'isRaw',
      'setRawMode',
    ]);
    expect(takeSnapshot(pipes())).toHaveLength(21);
  });

  it('finds nothing when nothing changed', () => {
    const proc = { ...pipes(), stdout: terminal() };
    expect(findChanges(takeSnapshot(proc))).toEqual([]);
  });

  it('measures what a stream has when the file starts, whatever it is', () => {
    const proc = { stdin: terminal(), stdout: terminal(), stderr: pipes() };
    const snapshot = takeSnapshot(proc);
    proc.stdout.columns = 80;
    expect(findChanges(snapshot)).toEqual([]);
  });

  it('skips a stream that cannot be had, and the others are still measured', () => {
    const proc = {
      get stdin() {
        throw new Error('no stdin here');
      },
      stdout: {},
      stderr: null,
    };
    const snapshot = takeSnapshot(proc);
    expect(snapshot.map((e) => e.name)).toEqual(Array(7).fill('stdout'));
  });

  it('skips a stream that is no object: nothing to measure on a string, a number or nothing', () => {
    expect(
      takeSnapshot({ stdin: undefined, stdout: 'text', stderr: 42 })
    ).toEqual([]);
  });

  it('measures a stream that is a function, as it measures an object', () => {
    const stdout = () => {};
    stdout.columns = 80;
    const proc = { ...pipes(), stdout };
    const snapshot = takeSnapshot(proc);
    expect(snapshot.filter((e) => e.name === 'stdout')).toHaveLength(7);
    stdout.columns = 33;
    expect(textOf(snapshot)).toEqual([
      'process.stdout.columns: was an own writable property with the value 80, is now an own writable property with the value 33',
    ]);
  });

  it('is not made to fail by a stream that throws when it is looked at: that stream is not measured, the others are', () => {
    const hostile = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('hostile');
        },
      }
    );
    const snapshot = takeSnapshot({ stdin: hostile, stdout: {}, stderr: {} });
    expect(snapshot.map((e) => e.name)).toEqual([
      ...Array(7).fill('stdout'),
      ...Array(7).fill('stderr'),
    ]);
  });

  it('takes a getWindowSize that throws for no terminal: the next file does not fail for what a file left behind', () => {
    const stdout = { columns: 80 };
    Object.defineProperty(stdout, 'getWindowSize', {
      get() {
        throw new Error('hostile');
      },
      configurable: true,
    });
    const proc = { ...pipes(), stdout };
    const snapshot = takeSnapshot(proc);
    expect(snapshot.filter((e) => e.name === 'stdout')).toHaveLength(7);
    // not a terminal: the number of columns is compared
    stdout.columns = 120;
    expect(textOf(snapshot)).toEqual([
      'process.stdout.columns: was an own writable property with the value 80, is now an own writable property with the value 120',
    ]);
  });
});

describe('what counts as a change', () => {
  const cases = STREAMS.flatMap((stream) =>
    STREAM_PROPERTIES.map((key) => [stream, key])
  );

  it.each(cases)(
    'process.%s.%s defined by a file and not removed is named',
    (stream, key) => {
      const proc = pipes();
      const snapshot = takeSnapshot(proc);
      Object.defineProperty(proc[stream], key, own(7, { writable: false }));
      expect(textOf(snapshot)).toEqual([
        `process.${stream}.${key}: was absent, is now an own read-only property with the value 7`,
      ]);
    }
  );

  it.each(cases)(
    'process.%s.%s that a file deleted is named',
    (stream, key) => {
      const proc = pipes();
      Object.defineProperty(proc[stream], key, own(7));
      const snapshot = takeSnapshot(proc);
      delete proc[stream][key];
      expect(textOf(snapshot)).toEqual([
        `process.${stream}.${key}: was an own writable property with the value 7, is now absent`,
      ]);
    }
  );

  it('names the leak behind the order-dependent isTTY failure: the value is back, but the property cannot be assigned any more', () => {
    const proc = pipes();
    Object.defineProperty(proc.stdout, 'isTTY', own(undefined));
    const snapshot = takeSnapshot(proc);
    Object.defineProperty(proc.stdout, 'isTTY', {
      value: undefined,
      writable: false,
    });
    expect(textOf(snapshot)).toEqual([
      'process.stdout.isTTY: was an own writable property with the value undefined, is now an own read-only property with the value undefined',
    ]);
  });

  it('compares the descriptor, not only the value: enumerable, configurable and writable each count', () => {
    for (const change of [
      { enumerable: false },
      { configurable: false },
      { writable: false },
    ]) {
      const proc = pipes();
      Object.defineProperty(proc.stdout, 'isTTY', own(true));
      const snapshot = takeSnapshot(proc);
      Object.defineProperty(proc.stdout, 'isTTY', change);
      expect(findChanges(snapshot)).toHaveLength(1);
    }
  });

  it('finds a changed value, a replaced function and a data property made an accessor', () => {
    const proc = { ...pipes(), stdout: sizedPipe() };
    const write = () => true;
    proc.stdout.write = write;
    const snapshot = takeSnapshot(proc);
    proc.stdout.columns = 33;
    proc.stdout.write = () => false;
    Object.defineProperty(proc.stdout, 'rows', { get: () => 1, set: () => {} });
    expect(textOf(snapshot)).toEqual([
      'process.stdout.columns: was an own writable property with the value 80, is now an own writable property with the value 33',
      'process.stdout.rows: was an own writable property with the value 24, is now an own accessor property',
      'process.stdout.write: was an own writable property with the value a function, is now an own writable property with the value a function',
    ]);
  });

  it('finds a getter that was swapped for another', () => {
    const proc = pipes();
    const get = () => 1;
    Object.defineProperty(proc.stdin, 'isTTY', {
      get,
      configurable: true,
    });
    const snapshot = takeSnapshot(proc);
    Object.defineProperty(proc.stdin, 'isTTY', {
      get: () => 1,
      configurable: true,
    });
    expect(findChanges(snapshot)).toHaveLength(1);
  });

  it('finds a setter that was swapped for another, the getter kept', () => {
    const proc = pipes();
    const get = () => 1;
    Object.defineProperty(proc.stdin, 'isTTY', {
      get,
      set: () => {},
      configurable: true,
    });
    const snapshot = takeSnapshot(proc);
    expect(findChanges(snapshot)).toEqual([]);
    Object.defineProperty(proc.stdin, 'isTTY', {
      get,
      set: () => {},
      configurable: true,
    });
    expect(textOf(snapshot)).toEqual([
      'process.stdin.isTTY: was an own accessor property, is now an own accessor property',
    ]);
  });

  it('compares a value as Object.is does: a NaN that is still NaN is no change, 0 and -0 are one', () => {
    const proc = pipes();
    Object.defineProperty(proc.stdout, 'columns', own(NaN));
    Object.defineProperty(proc.stdout, 'rows', own(0));
    const snapshot = takeSnapshot(proc);
    proc.stdout.columns = NaN;
    expect(findChanges(snapshot)).toEqual([]);
    proc.stdout.rows = -0;
    expect(textOf(snapshot)).toEqual([
      'process.stdout.rows: was an own writable property with the value 0, is now an own writable property with the value 0',
    ]);
    proc.stdout.rows = 0;
    proc.stdout.columns = 80;
    expect(textOf(snapshot)).toEqual([
      'process.stdout.columns: was an own writable property with the value NaN, is now an own writable property with the value 80',
    ]);
  });

  it('measures a property that was not configurable when the file started: a changed value is found and put back, and the text says it is not configurable', () => {
    const proc = pipes();
    Object.defineProperty(
      proc.stdout,
      'isTTY',
      own(true, { configurable: false })
    );
    const snapshot = takeSnapshot(proc);
    expect(findChanges(snapshot)).toEqual([]);
    proc.stdout.isTTY = 5;
    expect(textOf(snapshot)).toEqual([
      'process.stdout.isTTY: was an own writable property with the value true, not configurable, is now an own writable property with the value 5, not configurable',
    ]);
    expect(putBack(snapshot)).toEqual([]);
    expect(proc.stdout.isTTY).toBe(true);
  });

  it('finds a stream that can no longer get new properties, and says so', () => {
    for (const close of [
      Object.preventExtensions,
      Object.seal,
      Object.freeze,
    ]) {
      const proc = pipes();
      const snapshot = takeSnapshot(proc);
      close(proc.stderr);
      expect(textOf(snapshot)).toEqual([
        'process.stderr: was extensible, is now not extensible (frozen, sealed or closed)',
      ]);
    }
  });

  it('finds the properties that a frozen stream lost the flags of, as well as the closed stream', () => {
    const proc = { ...pipes(), stdout: sizedPipe() };
    const snapshot = takeSnapshot(proc);
    Object.freeze(proc.stdout);
    expect(textOf(snapshot)).toEqual([
      'process.stdout.columns: was an own writable property with the value 80, is now an own read-only property with the value 80, not configurable',
      'process.stdout.rows: was an own writable property with the value 24, is now an own read-only property with the value 24, not configurable',
      'process.stdout: was extensible, is now not extensible (frozen, sealed or closed)',
    ]);
  });

  it('does not find a stream that was closed before the file started and still is', () => {
    const proc = pipes();
    Object.preventExtensions(proc.stdout);
    expect(findChanges(takeSnapshot(proc))).toEqual([]);
  });

  it('does not find a property that was defined again with the same descriptor', () => {
    const proc = { ...pipes(), stdout: terminal() };
    const snapshot = takeSnapshot(proc);
    Object.defineProperty(proc.stdout, 'isTTY', {
      value: true,
      writable: true,
      enumerable: true,
      configurable: true,
    });
    expect(findChanges(snapshot)).toEqual([]);
  });

  it('does not print the value of a string or an object, only that there is one', () => {
    expect(describeDescriptor(own('a secret'))).toBe(
      'an own writable property with the value a string'
    );
    expect(describeDescriptor(own({ a: 1 }))).toBe(
      'an own writable property with the value an object'
    );
    expect(describeDescriptor(own(null))).toBe(
      'an own writable property with the value null'
    );
    expect(describeDescriptor(own(1, { configurable: false }))).toBe(
      'an own writable property with the value 1, not configurable'
    );
  });
});

describe('the size of a terminal follows its window', () => {
  it('does not compare the number of columns and rows of a terminal: a resize changes it', () => {
    const proc = { ...pipes(), stdout: terminal([80, 24]) };
    const snapshot = takeSnapshot(proc);
    proc.stdout.columns = 120;
    proc.stdout.rows = 50;
    expect(findChanges(snapshot)).toEqual([]);
    expect(putBack(snapshot)).toEqual([]);
    expect([proc.stdout.columns, proc.stdout.rows]).toEqual([120, 50]);
  });

  it('compares the number of a stream that is no terminal: CI has pipes', () => {
    const proc = pipes();
    proc.stdout.columns = 80;
    proc.stdout.rows = 24;
    const snapshot = takeSnapshot(proc);
    proc.stdout.columns = 120;
    proc.stdout.rows = 50;
    expect(textOf(snapshot)).toEqual([
      'process.stdout.columns: was an own writable property with the value 80, is now an own writable property with the value 120',
      'process.stdout.rows: was an own writable property with the value 24, is now an own writable property with the value 50',
    ]);
  });

  it('still finds a terminal whose columns or rows are gone', () => {
    const proc = { ...pipes(), stdout: terminal() };
    const snapshot = takeSnapshot(proc);
    delete proc.stdout.columns;
    expect(textOf(snapshot)).toEqual([
      'process.stdout.columns: was an own writable property with the value 80, is now absent',
    ]);
  });

  it.each([
    [
      'read-only',
      { value: 120, writable: false, enumerable: true, configurable: true },
    ],
    [
      'not enumerable',
      { value: 120, writable: true, enumerable: false, configurable: true },
    ],
    [
      'not configurable',
      { value: 120, writable: true, enumerable: true, configurable: false },
    ],
    ['an accessor', { get: () => 120, configurable: true }],
  ])('still finds a terminal whose columns became %s', (_, descriptor) => {
    const proc = { ...pipes(), stdout: terminal() };
    const snapshot = takeSnapshot(proc);
    Object.defineProperty(proc.stdout, 'columns', descriptor);
    expect(findChanges(snapshot)).toHaveLength(1);
  });

  it('finds the other properties of a terminal as ever, whatever number they get', () => {
    const proc = { ...pipes(), stdout: terminal([80, 24]) };
    const snapshot = takeSnapshot(proc);
    proc.stdout.isTTY = 24;
    expect(textOf(snapshot)).toEqual([
      'process.stdout.isTTY: was an own writable property with the value true, is now an own writable property with the value 24',
    ]);
  });

  it('judges a stream by what it is when the file starts: a pipe that is made to look like a terminal is still a pipe', () => {
    const proc = pipes();
    const snapshot = takeSnapshot(proc);
    Object.assign(proc.stdout, { isTTY: true, columns: 80 });
    proc.stdout.getWindowSize = () => [80, 24];
    expect(textOf(snapshot)).toEqual([
      'process.stdout.isTTY: was absent, is now an own writable property with the value true',
      'process.stdout.columns: was absent, is now an own writable property with the value 80',
    ]);
  });
});

describe('putBack: the next file must not be a victim', () => {
  it('deletes a property that was absent and puts a descriptor back as it was', () => {
    const proc = { ...pipes(), stdout: sizedPipe() };
    const write = () => true;
    proc.stdout.write = write;
    const snapshot = takeSnapshot(proc);
    Object.defineProperty(proc.stderr, 'isTTY', own(true, { writable: false }));
    proc.stdout.columns = 33;
    proc.stdout.write = () => false;
    delete proc.stdout.rows;
    expect(putBack(snapshot)).toEqual([]);
    expect('isTTY' in proc.stderr).toBe(false);
    expect(proc.stdout.columns).toBe(80);
    expect(proc.stdout.rows).toBe(24);
    expect(proc.stdout.write).toBe(write);
    expect(findChanges(snapshot)).toEqual([]);
  });

  it('puts back a read-only property so that it can be assigned again', () => {
    const proc = pipes();
    const snapshot = takeSnapshot(proc);
    Object.defineProperty(proc.stdout, 'isTTY', {
      value: true,
      configurable: true,
    });
    putBack(snapshot);
    expect(() => {
      'use strict';
      proc.stdout.isTTY = true;
    }).not.toThrow();
  });

  it('names what cannot be put back (not configurable) and still puts back the rest', () => {
    const proc = pipes();
    const snapshot = takeSnapshot(proc);
    Object.defineProperty(proc.stdout, 'isTTY', {
      value: true,
      configurable: false,
    });
    proc.stdout.columns = 5;
    expect(putBack(snapshot)).toEqual(['process.stdout.isTTY']);
    expect('columns' in proc.stdout).toBe(false);
  });

  it('names a stream that was closed (it cannot be made extensible again) and still puts back the rest', () => {
    const proc = pipes();
    const snapshot = takeSnapshot(proc);
    proc.stdin.isRaw = true;
    Object.preventExtensions(proc.stdout);
    expect(putBack(snapshot)).toEqual(['process.stdout (extensibility)']);
    expect('isRaw' in proc.stdin).toBe(false);
  });

  it('does nothing to what did not change', () => {
    const proc = { ...pipes(), stdout: terminal() };
    const columns = Object.getOwnPropertyDescriptor(proc.stdout, 'columns');
    expect(putBack(takeSnapshot(proc))).toEqual([]);
    expect(Object.getOwnPropertyDescriptor(proc.stdout, 'columns')).toEqual(
      columns
    );
  });
});

describe('the message', () => {
  it('names the stream, the property and the change, says what to do, and says what the guard did', () => {
    const proc = pipes();
    const snapshot = takeSnapshot(proc);
    Object.defineProperty(proc.stderr, 'isTTY', own(true, { writable: false }));
    const message = failureMessage(findChanges(snapshot), []);
    expect(message).toContain(
      'process.stderr.isTTY: was absent, is now an own read-only property with the value true'
    );
    expect(message).toContain('Object.getOwnPropertyDescriptor');
    expect(message).toContain('assigning the old value back');
    expect(message).toContain('docs/CONTRIBUTE.md');
    expect(message).not.toContain('cannot be put back');
  });

  it('names a stream that cannot be put back', () => {
    const proc = pipes();
    const snapshot = takeSnapshot(proc);
    Object.freeze(proc.stdin);
    const message = failureMessage(findChanges(snapshot), putBack(snapshot));
    expect(message).toContain(
      'process.stdin: was extensible, is now not extensible (frozen, sealed or closed)'
    );
    expect(message).toContain(
      'except process.stdin (extensibility), which cannot be put back'
    );
  });

  it('lists every change and names what could not be put back', () => {
    const proc = pipes();
    const snapshot = takeSnapshot(proc);
    proc.stdout.columns = 1;
    proc.stdin.isRaw = true;
    const message = failureMessage(findChanges(snapshot), [
      'process.stdin.isRaw',
    ]);
    expect(message).toContain('process.stdout.columns');
    expect(message).toContain('process.stdin.isRaw');
    expect(message).toContain(
      'except process.stdin.isRaw, which cannot be put back'
    );
  });
});

describe('which test files are measured', () => {
  const root = path.join(path.sep, 'repo');
  const at = (...parts) => path.join(root, ...parts);

  it.each([
    ['test/unit/AccessNotice.test.js', true],
    ['test/unit/deep/er/Thing.test.js', true],
    ['src/utils/interactive/TransientFrame.test.ts', true],
    ['src/mcp/server/mcp-server.test.js', true],
    ['test/e2e/journey-list.e2e.test.js', false],
    ['test/client_cli/en/journey-list.test.js', false],
    ['test/utils/Helper.test.js', false],
    ['test/unitary/Thing.test.js', false],
    ['srcs/Thing.test.js', false],
    ['tools/Thing.test.js', false],
    ['test/e2e/src/Thing.test.js', false],
    ['tools/test/unit/Thing.test.js', false],
  ])('%s: measured %s', (file, measured) => {
    expect(isGuarded(root, at(...file.split('/')))).toBe(measured);
  });

  it('judges the path under the root of the project, not anywhere in it', () => {
    expect(
      isGuarded(
        path.join(path.sep, 'test', 'unit'),
        path.join(path.sep, 'test', 'unit', 'e2e', 'x.test.js')
      )
    ).toBe(false);
  });
});

describe('the environment around the base environment of Jest', () => {
  let base;
  afterEach(() => {
    base.mockRestore();
  });
  /** An environment without the base constructor (which wants a whole Jest project config), the guard's own parts on it. */
  const environment = (fields) =>
    Object.assign(Object.create(Guard.prototype), fields);

  it('still tears the base environment down when the file leaks, puts the properties back and then throws', async () => {
    base = jest
      .spyOn(NodeEnvironment.prototype, 'teardown')
      .mockResolvedValue();
    const proc = pipes();
    const guard = environment({ snapshot: takeSnapshot(proc) });
    Object.defineProperty(proc.stdout, 'isTTY', own(true, { writable: false }));
    await expect(guard.teardown()).rejects.toThrow(
      'process.stdout.isTTY: was absent, is now an own read-only property with the value true'
    );
    expect(base).toHaveBeenCalledTimes(1);
    expect('isTTY' in proc.stdout).toBe(false);
  });

  it('tears the base environment down for a file that leaves the streams as they were, and for a file that is not measured', async () => {
    base = jest
      .spyOn(NodeEnvironment.prototype, 'teardown')
      .mockResolvedValue();
    await expect(
      environment({ snapshot: takeSnapshot(pipes()) }).teardown()
    ).resolves.toBeUndefined();
    await expect(
      environment({ snapshot: undefined }).teardown()
    ).resolves.toBeUndefined();
    expect(base).toHaveBeenCalledTimes(2);
  });

  it('takes the snapshot of the streams after the base setup, for a measured file only', async () => {
    base = jest.spyOn(NodeEnvironment.prototype, 'setup').mockResolvedValue();
    const measured = environment({ guarded: true, snapshot: undefined });
    await measured.setup();
    expect(measured.snapshot).toHaveLength(21);
    const unmeasured = environment({ guarded: false, snapshot: undefined });
    await unmeasured.setup();
    expect(unmeasured.snapshot).toBeUndefined();
    expect(base).toHaveBeenCalledTimes(2);
  });
});

describe('the test files that the guard cannot measure', () => {
  // Jest takes the environment of a file from the first comment of the file when it has a pragma for it; the guard is not used for such a file, so a leak of it would go through. The pattern is the one of jest-docblock.
  const DOCBLOCK = /^\s*(\/\*\*?[\s\S]*?\*\/)/;
  const setsEnvironment = (source) => {
    const docblock = DOCBLOCK.exec(source);
    return docblock !== null && /@jest-environment\b/.test(docblock[1]);
  };

  it.each([
    ['/** @jest-environment node */\nit();', true],
    ['\n\n/**\n * Text.\n *\n * @jest-environment jsdom\n */\nit();', true],
    ['/* @jest-environment node */', true],
    ["import x from 'y';\n/** @jest-environment node */", false],
    ['// @jest-environment node\nit();', false],
    ['/** one */\n/** @jest-environment node */', false],
    ['/** only text */\nit();', false],
    ['', false],
  ])('knows a docblock with the pragma: %j is %s', (source, expected) => {
    expect(setsEnvironment(source)).toBe(expected);
  });

  it('is true of no test file in the guarded folders today: none starts with a @jest-environment docblock', () => {
    const found = [];
    for (const folder of GUARDED_FOLDERS) {
      const dir = path.join(ROOT, folder);
      for (const entry of fs.readdirSync(dir, { recursive: true })) {
        if (!/(^|[/\\.])test\.(js|ts)$/.test(entry)) continue;
        if (entry.split(path.sep).includes('node_modules')) continue;
        const file = path.join(dir, entry);
        if (setsEnvironment(fs.readFileSync(file, 'utf8'))) {
          found.push(path.relative(ROOT, file));
        }
      }
    }
    expect(found).toEqual([]);
  });
});

describe('Jest runs it', () => {
  it('is what package.json tells Jest to use, and the environment it extends is a devDependency at the exact version of Jest', () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
    );
    expect(pkg.jest.testEnvironment).toBe(
      '<rootDir>/tools/StreamGuardEnvironment.cjs'
    );
    expect(fs.existsSync(ENVIRONMENT)).toBe(true);
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.devDependencies['jest-environment-node']).toMatch(
      /^\d+\.\d+\.\d+$/
    );
    expect(pkg.devDependencies['jest-environment-node']).toBe(
      pkg.devDependencies.jest
    );
  });

  describe('over fixture files, one worker, in this order', () => {
    // `'use strict'` at the top of each fixture: a read-only property must THROW when a later file assigns it.
    const STRICT = `'use strict';\n`;
    /** file (path under the fixture root) -> source */
    const FIXTURES = {
      // outside the folders that are measured: leaves a property changed and passes
      'test/e2e/unmeasured.test.js': `${STRICT}it('leaves rows', () => { Object.defineProperty(process.stdout, 'rows', { value: 5, configurable: true }); });\n`,
      // measured, in src/: stderr
      'src/leaks-stderr.test.js': `${STRICT}it('leaves stderr.isTTY read-only', () => { Object.defineProperty(process.stderr, 'isTTY', { value: false, configurable: true }); });\n`,
      // the order-dependent isTTY failure: a read-only isTTY that the file does not remove
      'test/unit/a-leaks-is-tty.test.js': `${STRICT}it('defines isTTY and leaves it', () => { Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true }); });\n`,
      // the victim: assigns isTTY, which throws when a-leaks-is-tty is still there
      'test/unit/b-assigns-is-tty.test.js': `${STRICT}const saved = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
afterAll(() => { if (saved) Object.defineProperty(process.stdout, 'isTTY', saved); else delete process.stdout.isTTY; });
it('assigns isTTY', () => { process.stdout.isTTY = true; });\n`,
      'test/unit/c-leaks-columns.test.js': `${STRICT}it('sets columns', () => { process.stdout.columns = 33; });\n`,
      'test/unit/d-leaks-write.test.js': `${STRICT}it('replaces write', () => { process.stderr.write = () => true; });\n`,
      'test/unit/e-leaks-stdin.test.js': `${STRICT}it('replaces setRawMode', () => { process.stdin.setRawMode = () => process.stdin; });\n`,
      // restored in the last hook of the file: after the tests, in a top-level afterAll declared after others
      'test/unit/f-restores-after-all.test.js': `${STRICT}const saved = Object.getOwnPropertyDescriptor(process.stdout, 'columns');
afterAll(() => { /* a hook declared first */ });
beforeAll(() => { process.stdout.columns = 99; });
afterAll(() => { if (saved) Object.defineProperty(process.stdout, 'columns', saved); else delete process.stdout.columns; });
it('uses columns', () => { expect(process.stdout.columns).toBe(99); });\n`,
      'test/unit/g-spies-and-restores.test.js': `${STRICT}it('spies on write', () => { const spy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true); process.stdout.write('x'); spy.mockRestore(); });\n`,
      'test/unit/h-touches-nothing.test.js': `${STRICT}it('does nothing', () => { expect(1).toBe(1); });\n`,
      // leaves a getWindowSize that throws (the guard does not measure it): the file passes, the NEXT file must not fail in its setup for it
      'test/unit/i-leaves-hostile-getter.test.js': `${STRICT}it('leaves getWindowSize that throws', () => { Object.defineProperty(process.stdout, 'getWindowSize', { get() { throw new Error('hostile'); }, configurable: true }); });\n`,
      'test/unit/j-runs-after-hostile.test.js': `${STRICT}afterAll(() => { delete process.stdout.getWindowSize; });
it('does nothing', () => { expect(1).toBe(1); });\n`,
      // the last file: a stream that is closed cannot be opened again, so no file runs after it
      'test/unit/z-closes-stdin.test.js': `${STRICT}it('closes stdin', () => { Object.preventExtensions(process.stdin); });\n`,
    };

    let dir;
    let report;
    let result;

    beforeAll(() => {
      // the real path: where the temp folder is a link (macOS), Jest reports the real one
      dir = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'stream-guard-'))
      );
      for (const [file, source] of Object.entries(FIXTURES)) {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), source);
      }
      // the files run in the order of their paths, in the one process of --runInBand
      fs.writeFileSync(
        path.join(dir, 'sequencer.cjs'),
        `const Sequencer = require(${JSON.stringify(require.resolve('@jest/test-sequencer'))}).default;
module.exports = class extends Sequencer { sort(tests) { return [...tests].sort((a, b) => a.path.localeCompare(b.path)); } };\n`
      );
      fs.writeFileSync(
        path.join(dir, 'jest.config.json'),
        JSON.stringify({
          rootDir: dir,
          testEnvironment: ENVIRONMENT,
          testMatch: ['**/*.test.js'],
          testSequencer: path.join(dir, 'sequencer.cjs'),
          // not 'default': that reporter wraps process.stdout.write and process.stderr.write for its status line (and Jest picks another one when it runs under a coding agent), so the fixtures would not start from the same streams everywhere
          reporters: ['summary'],
          testTimeout: 60000,
        })
      );
      const run = spawnSync(
        process.execPath,
        [
          path.join(ROOT, 'node_modules/jest/bin/jest.js'),
          '--config',
          path.join(dir, 'jest.config.json'),
          '--ci',
          '--runInBand',
          '--json',
          '--outputFile',
          path.join(dir, 'report.json'),
        ],
        {
          cwd: dir,
          encoding: 'utf8',
          timeout: 120000,
          env: { ...process.env, NO_COLOR: '1' },
        }
      );
      if (
        run.error ||
        run.signal ||
        !fs.existsSync(path.join(dir, 'report.json'))
      ) {
        throw new Error(
          `The Jest run over the fixture files did not finish (${run.error?.message ?? run.signal ?? 'it wrote no report'}). Its output:\n${String(run.stderr).slice(-3000)}`
        );
      }
      result = run;
      report = JSON.parse(
        fs.readFileSync(path.join(dir, 'report.json'), 'utf8')
      );
    }, 150000);

    afterAll(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    const fileResult = (file) =>
      report.testResults.find((r) => r.name === path.join(dir, file));

    it('ran every fixture, one process, in order', () => {
      expect(report.numTotalTestSuites).toBe(Object.keys(FIXTURES).length);
      expect(report.testResults.map((r) => path.relative(dir, r.name))).toEqual(
        Object.keys(FIXTURES).sort((a, b) => a.localeCompare(b))
      );
    });

    it('fails the run (exit code 1) and does not fail for a reason other than the leaks', () => {
      expect(result.status).toBe(1);
      expect(report.numFailedTests).toBe(0);
      expect(report.numFailedTestSuites).toBe(6);
    });

    it.each([
      [
        'src/leaks-stderr.test.js',
        'process.stderr.isTTY: was absent, is now an own read-only property with the value false',
      ],
      [
        'test/unit/a-leaks-is-tty.test.js',
        'process.stdout.isTTY: was absent, is now an own read-only property with the value true',
      ],
      [
        'test/unit/c-leaks-columns.test.js',
        'process.stdout.columns: was absent, is now an own writable property with the value 33',
      ],
      [
        'test/unit/d-leaks-write.test.js',
        'process.stderr.write: was absent, is now an own writable property with the value a function',
      ],
      [
        'test/unit/e-leaks-stdin.test.js',
        'process.stdin.setRawMode: was absent, is now an own writable property with the value a function',
      ],
      [
        'test/unit/z-closes-stdin.test.js',
        'process.stdin: was extensible, is now not extensible (frozen, sealed or closed)',
      ],
    ])(
      'fails %s and names the stream, the property and the change',
      (file, text) => {
        const r = fileResult(file);
        expect(r.status).toBe('failed');
        expect(r.message).toContain('left the standard streams changed');
        expect(r.message).toContain(text);
      }
    );

    it('fails only the file that leaks: the next file is not a victim', () => {
      expect(fileResult('test/unit/b-assigns-is-tty.test.js').status).toBe(
        'passed'
      );
    });

    it.each([
      'test/e2e/unmeasured.test.js',
      'test/unit/b-assigns-is-tty.test.js',
      'test/unit/f-restores-after-all.test.js',
      'test/unit/g-spies-and-restores.test.js',
      'test/unit/h-touches-nothing.test.js',
      'test/unit/i-leaves-hostile-getter.test.js',
      'test/unit/j-runs-after-hostile.test.js',
    ])('passes %s', (file) => {
      expect(fileResult(file).status).toBe('passed');
    });
  });
});
