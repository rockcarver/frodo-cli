import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

/**
 * `config pull` and `config push` of `managed-objects` and `cors` run the file-set functions of the library through
 * `pullToFolder` and `pushIntoFolder`, and answer false when the library function THROWS (the error is printed). The fake
 * tenant of ConfigManagerManagedObjectsFakeTenant.test.js and ConfigManagerCorsFakeTenant.test.js turns every answer of the
 * tenant into what the library makes of it, so a throw of the library that is not an answer of the tenant never reaches the
 * commands there; here the library is a stub that throws, and what the commands do with it is pinned:
 *
 * - a pull that threw writes nothing and fails the command, whatever `--allow-failures` says;
 * - a push that threw fails the command, whatever `--allow-failures` says;
 * - the library is asked for exactly what the command line says (`customRelationships`, `replaceAll`, the type that `-i`
 *   names), nothing more;
 * - the CLI never asks the tenant for anything itself: every call of the stub is a call of the library's file-set functions.
 *
 * The library is a deep stub (the bundled ESM of frodo-lib cannot load under jest's ESM runtime); everything of the CLI is
 * real, and the files are real, in a temporary folder that the working directory points to.
 */

/** A function that is a spy and, for any property read, another such function. */
function deepStub() {
  const children = new Map();
  return new Proxy(jest.fn(), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (!children.has(prop)) children.set(prop, deepStub());
      return children.get(prop);
    },
  });
}

class FrodoError extends Error {}
const frodo = deepStub();
const state = deepStub();
// read when the modules under test are loaded
frodo.utils.constants.DEFAULT_REALM_KEY = '__default__realm__';
frodo.utils.constants.CLOUD_DEPLOYMENT_TYPE_KEY = 'cloud';
frodo.utils.constants.CLASSIC_DEPLOYMENT_TYPE_KEY = 'classic';
// the fill of a push is the library's: the reader of a named push reads each file as the push will
const realLib = await import('@rockcarver/frodo-lib');
frodo.utils.fillFileSetPlaceholders = (content) =>
  realLib.frodo.utils.fillFileSetPlaceholders(content);
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo,
  state,
  FrodoError,
}));

/** What the commands printed, one text for each call. */
let printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (message) => printed.push(String(message)),
  printError: (error, message) =>
    printed.push(`${message ?? ''} ${error?.message ?? error}`.trim()),
  debugMessage: (message) => printed.push(String(message)),
  verboseMessage: (message) => printed.push(String(message)),
  createProgressIndicator: () => 'indicator',
  stopProgressIndicator: (_id, message) => printed.push(String(message)),
}));

const managed =
  await import('../../src/ops/configManager/FrConfigManagedObjectsOps.ts');
const cors = await import('../../src/ops/configManager/FrConfigCorsOps.ts');

let tmp;

const exists = (relative) => fs.existsSync(path.join(tmp, relative));
const write = (relative, content) => {
  const file = path.join(tmp, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};

/** What a pull of the library gives: a file set of one file and no finding. */
const pulled = (file, content) => ({
  fileSet: { files: [{ path: file, content }], ownedFolders: [] },
  findings: [],
});

const pullManaged = () => frodo.idm.managed.schema.pullManagedObjectsConfig;
const pushManaged = () => frodo.idm.managed.schema.pushManagedObjectsConfig;
const pullCors = () => frodo.service.pullCorsConfig;
const pushCors = () => frodo.service.pushCorsConfig;

/**
 * Makes a library function answer with `answer` (a value, or a function of the arguments) and returns the list of its calls,
 * one array of arguments for each: the stub is a Proxy, so a call is not read from the spy.
 * @param {() => Function} fn the library function, as a getter
 * @param {*} answer what it resolves to, or a function that gives it
 * @returns {Array<Array<*>>} the calls
 */
function answering(fn, answer) {
  const calls = [];
  fn()
    .mockReset()
    .mockImplementation(async (...args) => {
      calls.push(args);
      if (answer instanceof Error) throw answer;
      return typeof answer === 'function' ? answer(...args) : answer;
    });
  return calls;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-throws-'));
  printed = [];
  frodo.utils.getWorkingDirectory.mockReset().mockReturnValue(tmp);
  frodo.utils.getFilePath
    .mockReset()
    .mockImplementation((relative) => path.join(tmp, relative));
  state.getDeploymentType.mockReset().mockReturnValue('forgeops');
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('managed-objects', () => {
  test.each([[false], [true]])(
    'a pull whose library function throws writes nothing and fails the command (--allow-failures %s)',
    async (allowFailures) => {
      answering(pullManaged, new Error('the library threw'));

      expect(
        await managed.configManagerExportManagedObjects(
          undefined,
          false,
          allowFailures
        )
      ).toBe(false);

      expect(exists('managed-objects')).toBe(false);
      expect(printed.join('\n')).toContain('the library threw');
    }
  );

  test.each([[false], [true]])(
    'a pull of one named object whose library function throws fails the command too (--allow-failures %s)',
    async (allowFailures) => {
      answering(pullManaged, new Error('the library threw'));

      expect(
        await managed.configManagerExportManagedObjects(
          'alpha_user',
          false,
          allowFailures
        )
      ).toBe(false);

      expect(printed.join('\n')).toContain('the library threw');
      expect(printed.join('\n')).not.toContain('not found');
    }
  );

  test.each([
    [false, false],
    [true, true],
  ])(
    'the library is asked for the custom relationships only when the command line says so (%s)',
    async (custom, expected) => {
      const calls = answering(
        pullManaged,
        pulled('managed-objects/o1/o1.json', '{"name":"o1"}\n')
      );

      expect(
        await managed.configManagerExportManagedObjects(undefined, custom)
      ).toBe(true);

      expect(calls).toEqual([[expected, undefined]]);
      expect(exists('managed-objects/o1/o1.json')).toBe(true);
    }
  );

  test.each([[false], [true]])(
    'a push whose library function throws fails the command (--allow-failures %s), and replaces the whole configuration only without a name',
    async (allowFailures) => {
      write('managed-objects/o1/o1.json', '{"name":"o1"}\n');
      const calls = answering(pushManaged, new Error('the library threw'));

      expect(
        await managed.configManagerImportManagedObjects(
          undefined,
          allowFailures
        )
      ).toBe(false);
      expect(
        await managed.configManagerImportManagedObjects('o1', allowFailures)
      ).toBe(false);

      // the whole folder replaces the configuration; a named object is merged into it
      expect(calls.map(([, replaceAll]) => replaceAll)).toEqual([true, false]);
      expect(printed.join('\n')).toContain('the library threw');
    }
  );

  test('a push that finds no folder says so in its own words, and never calls the library', async () => {
    const calls = answering(pushManaged, []);

    expect(await managed.configManagerImportManagedObjects()).toBe(false);
    const heritage = `No managed objects to import: the folder '${path.join(tmp, 'managed-objects')}' does not exist.`;
    expect(printed).toContain(heritage);
    printed = [];
    // a named object that cannot be in a folder that is not there is said as the object that is not there
    expect(await managed.configManagerImportManagedObjects('o1', true)).toBe(
      false
    );

    expect(calls).toEqual([]);
    expect(printed).toEqual([
      `Managed object 'o1' not found: '${path.join(tmp, 'managed-objects/o1/o1.json')}' does not exist.`,
    ]);
  });

  test('a push of an empty folder sends nothing, says so and fails', async () => {
    fs.mkdirSync(path.join(tmp, 'managed-objects'));
    const calls = answering(pushManaged, []);

    expect(await managed.configManagerImportManagedObjects()).toBe(false);

    expect(calls).toEqual([]);
    expect(printed).toEqual([
      'The managed-objects folder holds no managed object: nothing was sent, because pushing it would write an empty list of managed objects to the tenant.',
    ]);
  });
});

describe('managed-objects: what the wrapper says that the library does not', () => {
  test('a push says at debug level, by the name it has in its folder, which entries of a schema folder are not schema files', async () => {
    write('managed-objects/o1/o1.json', '{"name":"o1"}\n');
    write('managed-objects/o1/schema/o1.schema.manager.json', '{}\n');
    write('managed-objects/o1/schema/notes.txt', 'x\n');
    write('managed-objects/o1/schema/o1.schema.json', '{}\n');
    fs.mkdirSync(
      path.join(tmp, 'managed-objects/o1/schema/o1.schema.dir.json')
    );
    answering(pushManaged, async (reader) => {
      await reader.listDirectory('managed-objects/o1/schema');
      return [{ id: 'o1' }];
    });

    expect(await managed.configManagerImportManagedObjects()).toBe(true);

    expect(printed).toEqual([
      'Ignored in o1/schema, which are not files named o1.schema.<property>.json: notes.txt, o1.schema.dir.json, o1.schema.json',
    ]);
  });

  test('a schema folder in which every file is a schema file says nothing, and so does a folder of a type that has none', async () => {
    write('managed-objects/o1/o1.json', '{"name":"o1"}\n');
    write('managed-objects/o1/schema/o1.schema.manager.json', '{}\n');
    write('managed-objects/o2/o2.json', '{"name":"o2"}\n');
    answering(pushManaged, async (reader) => {
      await reader.listDirectory('managed-objects/o1/schema');
      await reader.listDirectory('managed-objects/o2/schema');
      return [{ id: 'o1' }, { id: 'o2' }];
    });

    expect(await managed.configManagerImportManagedObjects()).toBe(true);

    expect(printed).toEqual([]);
  });

  test.each([[false], [true]])(
    'a pull of one named object that the tenant does not have says so and fails whatever --allow-failures says (%s)',
    async (allowFailures) => {
      const calls = answering(pullManaged, {
        fileSet: { files: [], ownedFolders: [] },
        findings: [
          {
            kind: 'unreadable',
            name: 'zzz',
            message: 'the list holds no managed object type with this name',
          },
        ],
      });

      expect(
        await managed.configManagerExportManagedObjects(
          'zzz',
          false,
          allowFailures
        )
      ).toBe(false);

      // the library selects the type, and the command says in its own words that it is not there
      expect(calls).toEqual([[false, { name: 'zzz' }]]);
      expect(printed).toEqual(['Managed object zzz not found.']);
      expect(exists('managed-objects')).toBe(false);
    }
  );

  test('a pull of one named object asks the library for it, writes what it gives, and says the findings of that object only', async () => {
    const calls = answering(pullManaged, {
      fileSet: {
        files: [
          { path: 'managed-objects/o2/o2.json', content: '{"name":"o2"}\n' },
          {
            path: 'managed-objects/o2/o2.onCreate.js',
            content: 'return 1;\n',
          },
        ],
        ownedFolders: [],
      },
      findings: [
        { kind: 'refused', id: 'o2', message: 'something of o2' },
        { kind: 'collision', id: 'o1', firstId: 'o2', message: 'of o1' },
      ],
    });

    expect(await managed.configManagerExportManagedObjects('o2')).toBe(false);

    expect(calls).toEqual([[false, { name: 'o2' }]]);
    expect(exists('managed-objects/o2/o2.json')).toBe(true);
    expect(exists('managed-objects/o2/o2.onCreate.js')).toBe(true);
    expect(printed.join('\n')).toContain('something of o2');
    expect(printed.join('\n')).not.toContain('of o1');
  });

  test('a named push asks the library for the type, gives it every folder, and never replaces the configuration', async () => {
    write('managed-objects/f1/f1.json', '{"name":"o1"}\n');
    write('managed-objects/f2/f2.json', '{"name":"o2"}\n');
    const listed = [];
    const calls = answering(pushManaged, async (reader) => {
      listed.push(
        (await reader.listDirectory('managed-objects')).map(({ name }) => name)
      );
      return [{ id: 'o2' }];
    });

    expect(await managed.configManagerImportManagedObjects('o2')).toBe(true);

    expect(listed).toEqual([['f1', 'f2']]);
    expect(calls.map(([, replaceAll, select]) => [replaceAll, select])).toEqual(
      [[false, { name: 'o2' }]]
    );
  });

  test('a named push whose object is in no folder says that it is not there, and fails whatever --allow-failures says', async () => {
    write('managed-objects/f1/f1.json', '{"name":"o1"}\n');
    answering(pushManaged, [
      {
        id: 'o2',
        error: new Error(
          'No folder of the folder managed-objects holds the managed object type that was selected.'
        ),
      },
    ]);

    expect(await managed.configManagerImportManagedObjects('o2', true)).toBe(
      false
    );

    expect(printed).toEqual([
      `Managed object 'o2' not found: '${path.join(tmp, 'managed-objects/o2/o2.json')}' does not exist.`,
    ]);
  });
});

describe('cors', () => {
  test.each([[false], [true]])(
    'a pull whose library function throws writes nothing and fails the command (%s)',
    async () => {
      answering(pullCors, new Error('the library threw'));

      expect(await cors.configManagerExportCors()).toBe(false);

      expect(exists('cors')).toBe(false);
      expect(printed.join('\n')).toContain('the library threw');
    }
  );

  test('a push whose library function throws fails the command', async () => {
    write('cors/cors-config.json', '{}\n');
    const calls = answering(pushCors, new Error('the library threw'));

    expect(await cors.configManagerImportCors()).toBe(false);

    expect(calls).toHaveLength(1);
    expect(printed.join('\n')).toContain('the library threw');
  });

  test('a push of a folder that holds no file says so in the words of this command and never calls the library', async () => {
    const calls = answering(pushCors, []);

    expect(await cors.configManagerImportCors()).toBe(false);

    expect(calls).toEqual([]);
    expect(printed).toEqual([
      `No CORS file found: ${path.join(tmp, 'cors/cors-config.json')} does not exist.`,
    ]);
  });

  test('a push where one part failed and one was written fails the command and prints the error of the part', async () => {
    write('cors/cors-config.json', '{}\n');
    answering(pushCors, [
      { id: 'servletfilter/cors', error: new Error('the filter is refused') },
      { id: 'CorsService' },
    ]);

    expect(await cors.configManagerImportCors()).toBe(false);

    expect(printed.join('\n')).toContain('the filter is refused');
  });

  test('a push that skipped the IDM part (a classic deployment) is a success and a warning', async () => {
    write('cors/cors-config.json', '{}\n');
    answering(pushCors, [
      { id: 'servletfilter/cors', skipped: 'this deployment has no IDM' },
      { id: 'CorsService' },
    ]);

    expect(await cors.configManagerImportCors()).toBe(true);

    expect(printed.join('\n')).toContain('this deployment has no IDM');
  });
});
