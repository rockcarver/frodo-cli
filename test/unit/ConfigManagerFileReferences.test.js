import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';

/**
 * A file reference in a file of the config tree (the `file` of a script, a theme field, an email
 * template, a mapping, a schedule, an endpoint, a workflow step) names a file of the folder it is
 * relative to, and a value that a file gives as the name of another object of the tree (a script id
 * in a journey node, the id of a circle of trust, the language and version of terms and conditions)
 * names a file of its own folder. The push commands are run here, one row for each of the places
 * that read such a file, on a real temporary tree with the library a fake that records what it is
 * asked to send. The functions of the library that rewrite a path (`getFilePath` reads `\` as `/` and
 * removes every `C:`) and read a file (`readJsonFile`) are the real ones, so a path that the library
 * changes after the check is judged as it is read:
 *
 * - a reference that goes up out of the folder (by `/`, by `\`, or by `..C:` that the library reads as `..`) is refused before the file
 *   is looked at: the decoy files that it would have reached, one and two levels above the folder,
 *   are never opened, and nothing the decoys hold is sent to the library;
 * - a refused reference ends like a file that cannot be read (the object is not sent, the run goes
 *   on with the other objects, `--allow-failures` acts as for an unreadable file), and the message
 *   names the reference;
 * - the same row with a reference as pull writes it imports the object and sends the text of the
 *   file; a reference to a file that is missing is skipped where it was skipped before.
 *
 * The decision: a file reference must stay inside the config folder (the new record of this change).
 * The helper itself is in ConfigTreePath.test.js, that every read of a `file` goes through it is in
 * ConfigManagerFileReferenceSites.test.js, the real CLI against a fake tenant is in
 * ConfigManagerFileReferencesFakeTenant.test.js. The scripts of a managed object (S3: `push managed-objects` runs through the file-set functions of the library, which reads a script file from the folder of the type through the reader of the folder; the CLI refuses a reference that leaves the folder before the library reads it, with the same helper as `push connector-mappings`, and the table of ConfigManagerManagedObjectsFakeTenant.test.js runs the references of S3 against the real command: one that goes up, with a slash and with a backslash, one with a drive letter, an absolute one, one in the hook of a property and in an action, whole folder and named type, and one that stays inside the folder or is not there), the pages of themes (S4 and S5), the scripts of schedules and endpoints (S12 to S14) and the pages, messages and
 * style sheets of email templates (S6 to S8) are not rows here: `push themes` runs through the file-set functions of the library, and the table of
 * ConfigManagerThemesFakeTenant.test.js runs a reference that leaves the folder, and one to a file that is not there, against the real command; `push schedules`, `push endpoints` and `push email-templates`
 * run through the file-set functions of the library, and the table of ConfigManagerObjectFoldersFakeTenant.test.js (and, for the
 * email templates, ConfigManagerStaticTypesFakeTenant.test.js) runs a reference that leaves the folder, and one to a file that
 * is not there, against the real command. The scripts of a folder of scripts (S10, `push scripts`) are not a row here either: `push scripts` runs through the file-set functions of the library, and the table of ConfigManagerScriptsFakeTenant.test.js runs a reference that leaves the folder, an absolute one, a placeholder, ten spellings of one that goes up (with a file planted where a read of each would land) and one to a file that is not there, against the real command. The scripts of the mappings (S1 and S2 of `push connector-mappings`) are rows here again: the
 * library reads them, and the CLI refuses a reference that leaves the folder before the library reads it, so the library's push
 * is a fake that reads the folders through the reader it is given, as the real one does (the real library is run in
 * ConfigManagerFileReferencesFakeTenant.test.js and ConfigManagerConnectorSideFakeTenant.test.js). The script of a step of a workflow (S9) is not a row here either: `push iga-workflows` runs through the file-set functions of the library, and the table of ConfigManagerIgaWorkflowsFakeTenant.test.js runs the references of S9 against the real command (ones that go up, with a slash and with a backslash, the ones with a drive letter, an absolute one, a placeholder, one to a file that is not there, a link out of the folder, and one that stays). The places of `push apps` (the scripts and mappings of an application and the names of their files) are not rows here either: it runs through the file-set functions of the library, and the table of ConfigManagerApplicationsFakeTenant.test.js runs references and names that leave their folder against the real command. The script of a journey node (S15), the id of the script of a node (S17) and the name of an inner journey (S18) are not rows here: `push journeys` runs
 * through the file-set functions of the library, and the table of ConfigManagerJourneysFakeTenant.test.js runs them against the real command (a content file above the folder of scripts, by an absolute path, with a drive letter, a script file that is missing or
 * not JSON, an inner journey with another folder than its id or in another realm only, and the ids that are not one name).
 */

const printed = [];
/** What was printed, as text. */
const messages = () => printed.map((entry) => entry.msg).join('\n');

/** Every call of the facade: the path of the function and its arguments. */
const libCalls = [];
/** Everything the library was asked to send, as text. */
const sent = () =>
  JSON.stringify(
    libCalls.map((call) => call.args),
    (key, value) => (typeof value === 'function' ? undefined : value)
  );

const deep = (impl = {}, trail = 'frodo') =>
  new Proxy(function () {}, {
    get: (target, key) => {
      if (key in impl) return impl[key];
      if (typeof key === 'symbol') return undefined;
      return (impl[key] = deep({}, `${trail}.${String(key)}`));
    },
    apply: async (target, thisArg, args) => {
      libCalls.push({ trail, args });
      return undefined;
    },
  });

/** A library function that records its call and answers as the real one does when it succeeds. */
const recorded =
  (trail, impl) =>
  async (...args) => {
    libCalls.push({ trail, args });
    return impl(...args);
  };

/** The working directory, which is `<root>/tree`. */
let tree;
let root;
let currentRealm;

// the library as it is: the functions that rewrite a path are the ones the commands use
const realLib = await import('@rockcarver/frodo-lib');

const decode = (value) => Buffer.from(value, 'base64').toString();

const lib = {
  utils: {
    constants: {
      DEFAULT_REALM_KEY: '__default__realm__',
      CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
      FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
    },
    // the REAL functions of the library: `getFilePath` reads a backslash as a slash, removes every `C:`
    // and puts the working directory (the state of the library, set for every test) in front
    getFilePath: (file, mkdirs = false) =>
      realLib.frodo.utils.getFilePath(file, mkdirs),
    getWorkingDirectory: () => realLib.frodo.utils.getWorkingDirectory(),
    readJsonFile: (file) => realLib.frodo.utils.readJsonFile(file),
    // the fill of a push is the library's: the narrowing of a named push reads each file as the push will
    fillFileSetPlaceholders: (content) =>
      realLib.frodo.utils.fillFileSetPlaceholders(content),
    // the reader of the file set (what the library's push of the mappings reads through) checks every path it is given
    assertFileSetPath: (setPath) =>
      realLib.frodo.utils.assertFileSetPath(setPath),
    saveJsonToFile: (data, file) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data));
    },
    escapePlaceholders: (content) => content,
    json: { mergeDeep: (a, b) => ({ ...a, ...b }) },
  },
  app: deep(
    {
      // what the library reads out of the record of an application, without a tenant
      getApplicationRecordReferences: (record) => {
        const references = [];
        const sso = record.ssoEntities ?? {};
        if (sso.oidcId) {
          references.push({
            kind: 'oauth2Client',
            id: sso.oidcId,
            ownership: 'owned',
            from: 'ssoEntities.oidcId',
          });
        }
        if (sso.idpPrivateId) {
          references.push({
            kind: 'saml2Provider',
            id: decode(sso.idpPrivateId),
            ownership: 'owned',
            from: 'ssoEntities.idpPrivateId',
          });
        }
        for (const mapping of record.mappingNames ?? []) {
          references.push({
            kind: 'mapping',
            id: mapping,
            ownership: 'owned',
            from: 'mappingNames',
          });
        }
        return references;
      },
      readApplications: async () => [],
    },
    'frodo.app'
  ),
  idm: deep(
    {
      mapping: deep(
        {
          // the push of the mappings as far as the references go: each folder of `sync/mappings` is read through the reader, a
          // script with a plain file name is put in the place of its reference (a file that is not there fails the mapping), a
          // reference with a path is kept as it is, and a reader that throws fails the mapping, or the whole replacement. Given a
          // selection by name, only the mapping of that name is used, and a script of it whose reference leaves its folder is
          // refused, as the library does
          pushConnectorMappingsConfig: recorded(
            'frodo.idm.mapping.pushConnectorMappingsConfig',
            async (reader, replaceAll, select) => {
              const folders = (
                (await reader.listDirectory('sync/mappings')) ?? []
              ).filter((entry) => entry.isDirectory);
              const outcomes = [];
              const mappings = [];
              for (const folder of folders) {
                const file = `sync/mappings/${folder.name}/${folder.name}.json`;
                try {
                  const mapping = JSON.parse(await reader.readFile(file));
                  if (select && mapping.name !== select.name) continue;
                  const inline = async (node) => {
                    for (const value of Object.values(node)) {
                      if (typeof value !== 'object' || value === null) continue;
                      if (value.type === 'text/javascript' && value.file) {
                        if (select && leaves(folder.name, value.file)) {
                          throw new Error(LEAVES_THE_FOLDER);
                        }
                        if (/[\\/]/.test(value.file)) continue;
                        const text = await reader.readFile(
                          `sync/mappings/${folder.name}/${value.file}`
                        );
                        if (text === undefined) {
                          throw new Error(
                            `The file of the script in "${value.file}" does not exist.`
                          );
                        }
                        value.source = text;
                        delete value.file;
                      } else {
                        await inline(value);
                      }
                    }
                  };
                  await inline(mapping);
                  mappings.push(mapping);
                  outcomes.push({ id: mapping.name });
                } catch (error) {
                  outcomes.push({ id: file, error });
                }
              }
              // a replacement is refused as a whole when a folder cannot be used: nothing is sent
              if (!replaceAll || !outcomes.some((outcome) => outcome.error)) {
                for (const mapping of mappings) {
                  libCalls.push({
                    trail: 'frodo.idm.mapping.putMapping',
                    args: [mapping],
                  });
                }
              }
              return outcomes;
            }
          ),
        },
        'frodo.idm.mapping'
      ),
    },
    'frodo.idm'
  ),
  authn: deep(
    {
      journey: deep(
        {
          createSingleTreeExportTemplate: () => ({
            tree: {},
            nodes: {},
            innerNodes: {},
            scripts: {},
          }),
          // every journey of the batch is reported to the callback as imported
          importJourneys: recorded(
            'frodo.authn.journey.importJourneys',
            async ({ trees }, options, callback) => {
              for (const name of Object.keys(trees)) callback(undefined, name);
            }
          ),
        },
        'frodo.authn.journey'
      ),
    },
    'frodo.authn'
  ),
};

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: deep(lib),
  state: {
    getDeploymentType: () => 'classic',
    getRealm: () => currentRealm,
    setRealm: (realm) => {
      currentRealm = realm;
    },
    getEnv: () => undefined,
    getEnvs: () => ({}),
    setEnv: () => {},
    setEnvs: () => {},
    getUseProcessEnvironmentForPlaceholders: () => true,
  },
  FrodoError: class FrodoError extends Error {},
}));
// the console: what the commands print is kept, everything else the module offers does nothing
const consoleNames = [
  ...fs
    .readFileSync(
      new URL('../../src/utils/terminal/Console.ts', import.meta.url),
      'utf8'
    )
    .matchAll(/^export (?:async )?(?:function|const) (\w+)/gm),
].map((match) => match[1]);
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...Object.fromEntries(consoleNames.map((name) => [name, () => {}])),
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, message) =>
    printed.push({
      msg: `${message ?? ''} ${error?.message ?? error}`.trim(),
      type: 'error',
    }),
}));
// the colours of the messages: the text as it is
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));
jest.unstable_mockModule('../../src/utils/Config', () => ({
  extractFrConfigDataToFile: jest.fn(),
}));

const { configManagerImportMappings } =
  await import('../../src/ops/configManager/FrConfigConnectorMappingOps.ts');
const { referencedFilePath } =
  await import('../../src/utils/ConfigTreePath.ts');

/** What the library says of a mapping that a push names whose script refers to a file outside its folder. */
const LEAVES_THE_FOLDER =
  'a script of the mapping refers to a file outside the folder of the mapping';

/** Whether a reference of a script of a mapping leaves the folder of the mapping, as the library judges it. */
const leaves = (folder, reference) => {
  try {
    referencedFilePath(`sync/mappings/${folder}`, reference);
    return false;
  } catch {
    return true;
  }
};

/** The calls of the file system that look at a path (the first argument), recorded. */
const touched = [];
const SPIED = [
  'existsSync',
  'readFileSync',
  'readdirSync',
  'statSync',
  'lstatSync',
  'accessSync',
  'openSync',
  'readlinkSync',
  'realpathSync',
];
let spies;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-file-references-'));
  tree = path.join(root, 'tree');
  fs.mkdirSync(tree);
  realLib.state.setDirectory(tree);
  printed.length = 0;
  libCalls.length = 0;
  touched.length = 0;
  currentRealm = undefined;
  spies = SPIED.map((name) => {
    const real = fs[name];
    return jest.spyOn(fs, name).mockImplementation((target, ...rest) => {
      if (typeof target === 'string') touched.push(path.resolve(target));
      return real.call(fs, target, ...rest);
    });
  });
});

afterEach(() => {
  for (const spy of spies) spy.mockRestore();
  fs.rmSync(root, { recursive: true, force: true });
});

/** What a decoy file holds: if any call of the library carries it, a file outside the folder was read. */
const MARKER = 'DECOY-MARKER-5b0c';

/** Writes files into the tree: `{ 'relative/path': text or an object that becomes JSON }`. */
function write(files) {
  for (const [relative, content] of Object.entries(files)) {
    const target = path.join(tree, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(
      target,
      typeof content === 'string' ? content : JSON.stringify(content)
    );
  }
}

/** `../` n times, then a file name: a reference that reaches the decoy of that level. */
const up = (levels, name = `decoy-${levels}.txt`) =>
  `${'../'.repeat(levels)}${name}`;
/**
 * References that the library reads as references that go up if the check lets them through: it
 * removes every `C:` from a path after the check, and a backslash is a slash. `a:b.js` starts with a
 * drive letter, and `ABC:x` holds a `C:`: both are refused as well.
 */
const colon = (levels) => [
  `${'..C:/'.repeat(levels)}decoy-c${levels}.txt`,
  `${'.C:./'.repeat(levels)}decoy-d${levels}.txt`,
  `${'..C:\\'.repeat(levels)}decoy-e${levels}.txt`,
  `C:${'..\\'.repeat(levels)}decoy-f${levels}.txt`,
  `c:${'..\\'.repeat(levels)}decoy-g${levels}.txt`,
  'a:b.js',
  `ABC:x${levels}.js`,
];
/** The same, with the backslash. */
const upBackslash = (levels, name = `decoy-b${levels}.txt`) =>
  `${'..\\'.repeat(levels)}${name}`;

/** Whether the path is one of the decoys, or is in a folder that is one. */
const inDecoys = (decoyRoots) => (target) =>
  decoyRoots.some(
    (decoy) => target === decoy || target.startsWith(`${decoy}${path.sep}`)
  );

/** Runs the operation: what it returned, or what it rejected with. */
async function attempt(operation) {
  try {
    return { value: await operation() };
  } catch (error) {
    return { error };
  }
}
/** What the user is shown: what was printed, and the message of an error that was thrown. */
const shown = (outcome) =>
  `${messages()}\n${outcome.error ? outcome.error.message : ''}`;

/** The decoys of a reference of a row: a file where the old code would have read it, and what it holds. */
const defaultDecoys = (row, reference) => ({
  [path
    .relative(
      tree,
      path.resolve(
        tree,
        row.container,
        `${reference.replaceAll('\\', '/')}${row.suffix ?? ''}`
      )
    )
    .split(path.sep)
    .join('/')]: row.decoyContent ?? MARKER,
});

const refused = (reference) =>
  `The file reference '${reference}' must stay inside the config folder.`;

/**
 * The places. A row says
 * - `site`, `what`: the place and what is read there;
 * - `container`: the folder (relative to the working directory) that the reference is joined to;
 * - `tree(ref)`: the files of the tree, with `ref` as the reference or the name;
 * - `run()`: the operation;
 * - `hostile`: the references (or names) that must be refused, and `decoys(ref)`: the files that the old code reads for them (default: the file the reference reaches, in the folder it is joined to);
 * - `outcome`: what the operation does with a refused reference (`false`, `rejects`, or `message` for a place that says it is not there and goes on);
 * - `control`: a reference as pull writes it, the files it needs, and the text that the library must then receive;
 * - `missing`: a reference to a file that is not there, and what happens (`skipped` where it was skipped before, `unreadable` elsewhere);
 * - `keepsPaths`: the library keeps a reference with a path as it is (a file of the IDM server) and reads none: such a reference that stays inside the folder is sent as it is.
 */
const ROW_LIST = [
  {
    site: 'S1',
    what: 'the script of a mapping, `push connector-mappings -i`',
    container: 'sync/mappings/m1',
    tree: (ref) => ({
      'sync/mappings/m1/m1.json': {
        name: 'm1',
        onCreate: { type: 'text/javascript', file: ref },
      },
    }),
    run: () => configManagerImportMappings('m1'),
    hostile: [up(1), up(2), upBackslash(2), ...colon(1)],
    outcome: false,
    // the library selects the mapping that is named, and refuses a reference that leaves its folder in its own words
    says: () => LEAVES_THE_FOLDER,
    control: {
      ref: 'm1.onCreate.js',
      files: ['sync/mappings/m1/m1.onCreate.js'],
    },
    // the library fails a mapping whose script file is not there (it was sent with the reference, exit 0, before)
    missing: { ref: 'not-there.js', result: 'unreadable' },
    keepsPaths: true,
  },
  {
    site: 'S2',
    what: 'the script of a mapping, `file` of the mapping itself, `push connector-mappings`',
    container: 'sync/mappings/m2',
    tree: (ref) => ({ 'sync/mappings/m2/m2.json': { name: 'm2', file: ref } }),
    run: () => configManagerImportMappings(),
    hostile: [up(2), up(3), upBackslash(2), ...colon(2)],
    outcome: false,
    // the library reads no `file` of the mapping itself: a reference that stays inside the folder is sent as it is
    control: { ref: 'm2.js', files: [], text: 'm2.js' },
  },
];

const ROWS = ROW_LIST.map((row) => ({
  // the message of a refused reference, unless the row says what is looked for instead
  says: (reference) => refused(reference),
  ...row,
}));

/** Plants what the old code would have read for a reference that goes up; the roots are what must stay untouched. */
function plantDecoys(row, reference) {
  const files = defaultDecoys(row, reference);
  // the files are where the old code read them, and where the library reads them once it has removed every `C:`
  const planted = {};
  for (const [relative, content] of Object.entries(files)) {
    planted[relative] = content;
    planted[relative.replaceAll('C:', '')] = content;
  }
  write(planted);
  const roots = Object.keys(planted).map((relative) =>
    path.resolve(tree, relative)
  );
  return roots;
}

/** The text is in what the library was asked to send (as JSON text, so a quote is escaped). */
const sentHas = (text) => sent().includes(JSON.stringify(text).slice(1, -1));

describe.each(ROWS.map((row) => [`${row.site} ${row.what}`, row]))(
  '%s',
  (title, row) => {
    const runRow = () => row.run();

    test.each(row.hostile.map((reference) => [reference]))(
      'the reference %j is refused: the decoy is never opened and nothing it holds is sent',
      async (reference) => {
        write(row.tree(reference));
        const decoys = plantDecoys(row, reference);

        const outcome = await attempt(runRow);

        // the decoy was never looked at, and nothing it holds went to the library
        expect(touched.filter(inDecoys(decoys))).toEqual([]);
        expect(sent()).not.toContain(MARKER);
        // the object is refused, the way an unreadable file is refused
        if (row.outcome === 'rejects') {
          expect(outcome.error).toBeDefined();
        } else if (row.outcome === 'message') {
          expect(outcome).toEqual({ value: true });
        } else {
          expect(outcome).toEqual({ value: row.outcome });
        }
        // and the user is told which reference, or which file was looked for
        expect(shown(outcome)).toContain(row.says(reference));
      }
    );

    test('the reference as pull writes it is read, and its text is sent', async () => {
      const { control } = row;
      const text = control.text ?? `CONTROL-${row.site}`;
      write(row.tree(control.ref));
      write(Object.fromEntries(control.files.map((file) => [file, text])));
      write(control.extra ?? {});

      const outcome = await attempt(runRow);

      expect(outcome.error).toBeUndefined();
      expect(sentHas(text)).toBe(true);
      expect(shown(outcome)).not.toContain('must stay inside');
    });

    if (row.control.files.length > 0) {
      test('a colon that is not a drive letter or `C:` is an ordinary character of a reference: the file is read', async () => {
        const reference = 'sub/a:b.js';
        const file =
          row.colonFile ?? path.posix.join(row.container, 'sub/a:b.js');
        write(row.tree(reference));
        write({ [file]: 'CONTROL-COLON' });

        const outcome = await attempt(runRow);

        expect(outcome.error).toBeUndefined();
        // a reference with a path is a file of the IDM server for the library: it is sent as it is and nothing is read
        expect(sentHas(row.keepsPaths ? reference : 'CONTROL-COLON')).toBe(
          true
        );
        expect(shown(outcome)).not.toContain('must stay inside');
      });
    }

    if (row.missing?.result === 'skipped') {
      test('a reference to a file that is not there is skipped, as before: the object is still imported', async () => {
        write(row.tree(row.missing.ref));

        const outcome = await attempt(runRow);

        expect(outcome).toEqual({ value: true });
        expect(libCalls.length).toBeGreaterThan(0);
        expect(shown(outcome)).not.toContain('must stay inside');
      });
    }

    if (row.missing?.result === 'unreadable') {
      test('a reference to a file that is not there ends as a refused reference does', async () => {
        write(row.tree(row.missing.ref));

        const outcome = await attempt(runRow);

        if (row.outcome === 'rejects') {
          expect(outcome.error).toBeDefined();
        } else {
          expect(outcome).toEqual({ value: row.outcome });
        }
        expect(shown(outcome)).not.toContain('must stay inside');
      });
    }
  }
);
