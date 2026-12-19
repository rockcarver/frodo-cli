'use strict';
/**
 * A Jest test environment that fails a test file which leaves process.stdin,
 * process.stdout or process.stderr changed.
 *
 * Why: the three streams are ONE object each for every test file of a Jest
 * worker (a file's `process` is a copy, but `process.stdout` is the real
 * stream). A file that defines `isTTY` read-only, changes `columns` or replaces
 * `write` and does not put it back breaks the next file of that worker, and
 * which file that is depends on the order and the timing of the run: a flake
 * that names the victim, not the leaker (the order-dependent `isTTY` failure of
 * https://github.com/rockcarver/frodo-cli/pull/1740 was the first one).
 *
 * What it does, per test file in the folders of GUARDED_FOLDERS:
 * - `setup()` keeps the own property descriptors of `isTTY` and the other
 *   STREAM_PROPERTIES of the three streams.
 * - `teardown()` runs after the last hook of the file (its own `afterAll`
 *   included), compares them, puts the differences back, and throws an error
 *   that names the stream, the property and the change. Jest reports it as a
 *   failure of that file only: the next file of the worker starts from the
 *   state this file found, so a leak is never a victim's failure.
 * - A descriptor is compared whole (value, getter, setter, writable,
 *   enumerable, configurable), not only the value: a property that is back to
 *   the old value but read-only now is the leak of that pull request.
 * - The number in `columns` and `rows` of a real terminal is not compared: it
 *   follows the window, and a resize cannot be told from an assignment. Whether
 *   the property is there and its flags still are, and on a pipe (CI) the
 *   number is compared too.
 *
 * What it does not cover: listeners added to a stream, its paused or flowing
 * state, its encoding, other properties, and a `process` that a file replaces
 * on its own copy (that copy goes away with the file). Test files outside
 * GUARDED_FOLDERS (the help snapshots and the recorded end-to-end tests) are
 * not measured; add a folder to the list to measure it.
 *
 * It needs no package of its own: `jest-environment-node` is the environment
 * that Jest uses when no `testEnvironment` is set, and comes with Jest.
 *
 * Where it is documented: docs/CONTRIBUTE.md, "Before submitting a PR".
 */
const path = require('node:path');
const { TestEnvironment: NodeEnvironment } = require('jest-environment-node');

/** The streams that are measured. */
const STREAMS = ['stdin', 'stdout', 'stderr'];
/** The own properties of each stream that are measured: what a test sets to look like (or not like) a terminal. */
const STREAM_PROPERTIES = [
  'isTTY',
  'columns',
  'rows',
  'write',
  'isRaw',
  'setRawMode',
];
/** The properties that hold the size of a terminal window. */
const WINDOW_SIZE_KEYS = ['columns', 'rows'];
/** The test files that are measured: folders of the repository, posix, with the trailing slash. */
const GUARDED_FOLDERS = ['test/unit/', 'src/'];

/** The path of a test file relative to the root of the project, posix. */
function relativeTestPath(rootDir, testPath) {
  return path.relative(rootDir, testPath).split(path.sep).join('/');
}

/** Whether a test file is measured. */
function isGuarded(rootDir, testPath) {
  const relative = relativeTestPath(rootDir, testPath);
  return GUARDED_FOLDERS.some((folder) => relative.startsWith(folder));
}

/** One of the three streams of a process, or undefined when it cannot be had. */
function readStream(source, name) {
  try {
    const stream = source[name];
    return stream !== null &&
      (typeof stream === 'object' || typeof stream === 'function')
      ? stream
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The state of the streams of `source` (the real process; the tests pass a fake
 * one): one entry per stream and property, with the own descriptor as it is now
 * (undefined when the property is not an own one). The entry holds the stream,
 * so it can be compared and put back later.
 */
function takeSnapshot(source = process) {
  const entries = [];
  for (const name of STREAMS) {
    const stream = readStream(source, name);
    if (!stream) continue;
    for (const key of STREAM_PROPERTIES) {
      entries.push({
        name,
        key,
        stream,
        // only a real terminal (tty.WriteStream) has getWindowSize
        terminal: typeof stream.getWindowSize === 'function',
        descriptor: Object.getOwnPropertyDescriptor(stream, key),
      });
    }
  }
  return entries;
}

/** Whether two own descriptors (or two absences) are the same property in every respect. */
function sameDescriptor(a, b) {
  if (a === undefined || b === undefined) return a === b;
  return (
    Object.is(a.value, b.value) &&
    a.get === b.get &&
    a.set === b.set &&
    a.writable === b.writable &&
    a.enumerable === b.enumerable &&
    a.configurable === b.configurable
  );
}

/**
 * Whether only the number of `columns` or `rows` of a real terminal differs.
 * That number follows the window: a resize while the file runs changes it, and
 * Node has no query for the real size (`getWindowSize()` answers with the same
 * two properties), so a resize cannot be told from an assignment. On a
 * terminal the number is therefore not compared (the property itself, its
 * absence and its flags are); on a pipe, which is what CI has, it is.
 */
function isWindowResize(entry, now) {
  return (
    entry.terminal &&
    WINDOW_SIZE_KEYS.includes(entry.key) &&
    now !== undefined &&
    sameDescriptor({ ...entry.descriptor, value: now.value }, now)
  );
}

/** Whether the property of an entry is not as the snapshot found it. */
function hasChanged(entry) {
  const now = Object.getOwnPropertyDescriptor(entry.stream, entry.key);
  return !sameDescriptor(entry.descriptor, now) && !isWindowResize(entry, now);
}

/** A descriptor in words, without printing anything but flags and simple values. */
function describeDescriptor(descriptor) {
  if (descriptor === undefined) return 'absent';
  const where = descriptor.configurable ? '' : ', not configurable';
  if ('value' in descriptor) {
    const { value } = descriptor;
    const shown =
      typeof value === 'function'
        ? 'a function'
        : value !== null && typeof value === 'object'
          ? 'an object'
          : typeof value === 'string'
            ? 'a string'
            : String(value);
    return `an own ${descriptor.writable ? 'writable' : 'read-only'} property with the value ${shown}${where}`;
  }
  return `an own accessor property${where}`;
}

/**
 * The properties of the streams that differ from the snapshot, one entry per
 * property: the stream, the property, and the change in words.
 */
function findChanges(snapshot) {
  const changes = [];
  for (const entry of snapshot) {
    if (!hasChanged(entry)) continue;
    const now = Object.getOwnPropertyDescriptor(entry.stream, entry.key);
    changes.push({
      name: entry.name,
      key: entry.key,
      text: `process.${entry.name}.${entry.key}: was ${describeDescriptor(entry.descriptor)}, is now ${describeDescriptor(now)}`,
    });
  }
  return changes;
}

/**
 * Puts every changed property back as the snapshot found it (deletes it when
 * there was none). Returns the entries that could not be put back (a property
 * that is not configurable stays as it is).
 */
function putBack(snapshot) {
  const failed = [];
  for (const entry of snapshot) {
    if (!hasChanged(entry)) continue;
    try {
      if (entry.descriptor === undefined) {
        delete entry.stream[entry.key];
      } else {
        Object.defineProperty(entry.stream, entry.key, entry.descriptor);
      }
    } catch {
      failed.push(`process.${entry.name}.${entry.key}`);
    }
  }
  return failed;
}

/** The text of the failure of a file. */
function failureMessage(changes, failed) {
  const lines = [
    `This test file left the standard streams changed for the next file of its Jest worker:`,
    ...changes.map((change) => `  ${change.text}`),
    ``,
    `Put back what the file changed, in its own afterAll or afterEach: keep the descriptor (Object.getOwnPropertyDescriptor) before the first change and restore it with Object.defineProperty, or delete the property when there was none; undo a spy with mockRestore().`,
    `The guard put the properties back so that no other file fails because of this one${failed.length ? `, except ${failed.join(', ')}, which cannot be put back` : ''}. How it works: docs/CONTRIBUTE.md ("Before submitting a PR"), tools/StreamGuardEnvironment.cjs.`,
  ];
  return lines.join('\n');
}

class StreamGuardEnvironment extends NodeEnvironment {
  constructor(config, context) {
    super(config, context);
    this.guarded = isGuarded(config.projectConfig.rootDir, context.testPath);
    this.snapshot = undefined;
  }

  async setup() {
    await super.setup();
    if (this.guarded) this.snapshot = takeSnapshot();
  }

  async teardown() {
    await super.teardown();
    if (!this.snapshot) return;
    const snapshot = this.snapshot;
    this.snapshot = undefined;
    const changes = findChanges(snapshot);
    if (changes.length === 0) return;
    const failed = putBack(snapshot);
    throw new Error(failureMessage(changes, failed));
  }
}

module.exports = StreamGuardEnvironment;
module.exports.GUARDED_FOLDERS = GUARDED_FOLDERS;
module.exports.STREAMS = STREAMS;
module.exports.STREAM_PROPERTIES = STREAM_PROPERTIES;
module.exports.isGuarded = isGuarded;
module.exports.takeSnapshot = takeSnapshot;
module.exports.findChanges = findChanges;
module.exports.putBack = putBack;
module.exports.failureMessage = failureMessage;
module.exports.describeDescriptor = describeDescriptor;
