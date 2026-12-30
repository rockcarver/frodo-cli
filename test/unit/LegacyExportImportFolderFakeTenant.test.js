import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The exports of the first generation name their files after what the tenant answers, and their imports
 * read the files that a `file://` reference names. Here the REAL CLI of this checkout runs against a fake
 * AM (test/utils/FakeAm.mjs, in a separate process), through the real library:
 *
 * - an export writes nothing outside its folder, whatever the names of the tenant are, and what it writes
 *   for such a name is imported again;
 * - an import reads nothing outside the folder of the file that holds a reference.
 *
 * No tenant, no secrets, no master key, no terminal; a temporary HOME and working directory keep it away
 * from real profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** A text that no request may carry: it is only in files that no reference may name. */
const OUTSIDE = 'TEXT-OF-A-FILE-OUTSIDE';

const js = (source) => ({ type: 'text/javascript', source });

/** IDM configuration objects, each with the `_id` that IDM answers. */
const entities = (objects) =>
  Object.fromEntries(
    Object.entries(objects).map(([_id, body]) => [_id, { _id, ...body }])
  );

/** Entities whose ids, keys and names are not the name of a file as they are. */
const ENTITIES = entities({
  'endpoint/plain': js('// plain endpoint'),
  'endpoint/keys': { ...js('// endpoint'), 'by/slash': js('// by slash') },
  '..C:/up-by-colon': js('// by colon'),
  sync: {
    mappings: [
      {
        name: '../../../up-map',
        source: 'managed/alpha_user',
        target: 'system/x/y',
        properties: [
          {
            source: '../../../../up-source',
            target: 't',
            transform: js('// by source'),
          },
        ],
      },
      {
        name: 'plainMapping',
        source: 'managed/alpha_user',
        target: 'system/x/y',
        properties: [
          { source: 'mail', target: 'mail', transform: js('// by mail') },
        ],
        onCreate: js('// on create of the mapping'),
      },
    ],
  },
  'mapping/newer': {
    name: '../../../../up-newer',
    source: 'managed/alpha_user',
    target: 'system/x/y',
    onUpdate: js('// on update of the newer mapping'),
  },
  'mapping/newerPlain': {
    name: 'newerPlain',
    source: 'managed/alpha_user',
    target: 'system/x/y',
    onUpdate: js('// on update of the plain newer mapping'),
  },
  managed: {
    objects: [
      {
        name: '../../../../up-object',
        onCreate: js('// on create of the object'),
      },
      { name: 'alpha_plain', onRead: js('// on read') },
    ],
  },
  'ui/themerealm': {
    realm: {
      alpha: [
        { _id: 'theme-up', name: '../../../../up-theme', logo: '' },
        {
          _id: 'theme-plain',
          name: 'Plain Theme',
          journeyFooter: '<p>footer</p>',
        },
      ],
    },
  },
});

/**
 * An entity with a key that goes up. The script of a key with a dot is written and the object then
 * fails (the key is not found again by its path), and nothing is written outside the folder.
 */
const UP_KEYS = entities({
  'endpoint/dots': {
    ...js('// endpoint'),
    '../../../../../up-by-key': js('// by key'),
  },
});

/** An entity that answers with an `_id` that names no file. */
const ANSWERED = {
  list: 'endpoint/answered',
  answer: {
    method: 'GET',
    path: '/openidm/config/endpoint/answered',
    body: { _id: '../../../../../up-by-id', ...js('// by id') },
  },
};

suite('the folder of an export and of an import (fake tenant)', () => {
  let home;
  let outer;
  let work;
  let record;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-folder-home-'));
    outer = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-folder-outer-'))
    );
    // the folder is deep inside a folder where a name that goes up would land
    work = path.join(outer, '1', '2', '3', '4', '5', '6', 'tree');
    fs.mkdirSync(work, { recursive: true });
    record = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(outer, { recursive: true, force: true });
  });

  /** Every file and folder below a folder, except below `skip`. */
  const snapshot = (folder, skip) => {
    const found = [];
    const walk = (current) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (full === skip) continue;
        found.push(path.relative(folder, full));
        if (entry.isDirectory()) walk(full);
      }
    };
    walk(folder);
    return found.sort();
  };

  const filesOf = (folder) =>
    snapshot(folder).filter((file) =>
      fs.statSync(path.join(folder, file)).isFile()
    );

  async function frodo(
    args,
    fakeOptions = {},
    cwd = work,
    connection = ['--type', 'cloud'],
    stdout = 'pipe'
  ) {
    fakeAm?.stop();
    fs.rmSync(record, { force: true });
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      realms: ['alpha'],
      ...fakeOptions,
    });
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [...args, `http://127.0.0.1:${fakeAm.port}/am`, ...connection],
        {
          cwd,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: '',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', stdout, 'pipe'],
        }
      );
      let output = '';
      child.stdout?.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
  }

  /** The bodies of the writes that the tenant got, with each base64 script read. */
  const written = () =>
    readRequests(record)
      .filter(({ method }) => method === 'PUT' || method === 'POST')
      .filter(({ url }) => !url.includes('/access_token'))
      .map(({ body }) => {
        let text = body;
        try {
          const script = JSON.parse(body).script;
          if (typeof script === 'string') {
            text += Buffer.from(script, 'base64').toString('utf8');
          }
        } catch {
          // a body that is not JSON is looked at as it is
        }
        return text;
      })
      .join('\n');

  const file = (relative, content) => {
    const full = path.join(work, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(
      full,
      typeof content === 'string' ? content : JSON.stringify(content)
    );
    return full;
  };

  describe('export: nothing is written outside the folder', () => {
    test(
      'idm export -A: keys, names and ids that go up, and it is imported again',
      async () => {
        const before = snapshot(outer, work);

        const { code, output } = await frodo(
          ['idm', 'export', '-A', '-D', work],
          {
            idmEntities: {
              ...ENTITIES,
              ...UP_KEYS,
              ...entities({ [ANSWERED.list]: {} }),
            },
            answerRequests: [ANSWERED.answer],
          }
        );

        expect(snapshot(outer, work)).toEqual(before);
        // the `_id` that names no file is a failure of its object only
        expect(output).toContain('does not name an object');
        expect(code).toBe(1);
        expect(filesOf(work)).toEqual(
          expect.arrayContaining([
            'endpoint/plain/plain.idm.json',
            'endpoint/plain/plain.js',
            'endpoint/keys/keys.idm.json',
            'endpoint/keys/by%2Fslash.js',
            'endpoint/dots/..%2F..%2F..%2F..%2F..%2Fup-by-key.js',
            '..C%3A/up-by-colon/up-by-colon.idm.json',
            '..C%3A/up-by-colon/up-by-colon.js',
            'sync/sync.idm.json',
            'sync/plainMapping/plainMapping.sync.json',
            'sync/plainMapping/mail.mail.transform.js',
            'sync/plainMapping/onCreate.js',
            'sync/..%2F..%2F..%2Fup-map/..%2F..%2F..%2F..%2Fup-source.t.transform.js',
            'mapping/..%2F..%2F..%2F..%2Fup-newer/onUpdate.js',
            'managed/managed.idm.json',
            'managed/alpha_plain/alpha_plain.managed.json',
            'managed/alpha_plain/onRead.js',
            'managed/..%2F..%2F..%2F..%2Fup-object/onCreate.js',
          ])
        );

        const imported = await frodo(['idm', 'import', '-A', '-D', work], {
          idmEntities: { ...ENTITIES },
        });

        expect(imported.output).not.toContain('must stay inside');
        const sent = written();
        for (const source of [
          '// plain endpoint',
          '// by slash',
          '// by colon',
          '// by source',
          '// by mail',
          '// on create of the mapping',
          '// on create of the object',
          '// on read',
        ]) {
          expect(sent).toContain(source);
        }
        expect(sent).not.toContain('file://');
      },
      TIMEOUT
    );

    test(
      'idm export -A: a property of a managed object with a name that goes up',
      async () => {
        const before = snapshot(outer, work);

        await frodo(['idm', 'export', '-A', '-D', work], {
          idmEntities: entities({
            managed: {
              objects: [
                {
                  name: 'alpha_dots',
                  schema: {
                    properties: {
                      '../../../../up-property': {
                        onValidate: js('// by property'),
                      },
                    },
                  },
                },
              ],
            },
          }),
        });

        expect(snapshot(outer, work)).toEqual(before);
        expect(filesOf(work)).toContain(
          'managed/alpha_dots/..%2F..%2F..%2F..%2Fup-property.onValidate.js'
        );
      },
      TIMEOUT
    );

    test(
      'mapping export -A: a mapping name and a property that go up, and it is imported again',
      async () => {
        const before = snapshot(outer, work);

        const { output } = await frodo(
          ['mapping', 'export', '-A', '-D', work],
          {
            idmEntities: ENTITIES,
          }
        );

        expect(output).not.toContain('Error');
        expect(snapshot(outer, work)).toEqual(before);
        expect(filesOf(work)).toEqual(
          expect.arrayContaining([
            'sync/sync.idm.json',
            'sync/..%2F..%2F..%2Fup-map/..%2F..%2F..%2F..%2Fup-source.t.transform.js',
            'mapping/..%2F..%2F..%2F..%2Fup-newer/onUpdate.js',
          ])
        );

        const imported = await frodo(['mapping', 'import', '-A', '-D', work], {
          idmEntities: { ...ENTITIES },
          acceptWrites: true,
        });

        expect(imported.output).not.toContain('must stay inside');
        const sent = written();
        for (const source of [
          '// by source',
          '// by mail',
          '// on create of the mapping',
          '// on update of the plain newer mapping',
        ]) {
          expect(sent).toContain(source);
        }
        expect(sent).not.toContain('file://');
      },
      TIMEOUT
    );

    test(
      'config export -A: the same names below global/',
      async () => {
        const before = snapshot(outer, work);

        await frodo(['config', 'export', '-A', '-D', work], {
          idmEntities: { ...ENTITIES, ...UP_KEYS },
          emptyCollections: true,
        });

        expect(snapshot(outer, work)).toEqual(before);
        expect(filesOf(work)).toEqual(
          expect.arrayContaining([
            'global/idm/endpoint/dots/..%2F..%2F..%2F..%2F..%2Fup-by-key.js',
            'global/sync/..%2F..%2F..%2Fup-map/..%2F..%2F..%2F..%2Fup-source.t.transform.js',
          ])
        );
      },
      TIMEOUT
    );

    test(
      'theme export -A: a theme name that goes up',
      async () => {
        const before = snapshot(outer, work);

        await frodo(['theme', 'export', '-A', '-D', work], {
          idmEntities: ENTITIES,
        });

        expect(snapshot(outer, work)).toEqual(before);
        const files = filesOf(work);
        expect(files).toEqual(
          expect.arrayContaining([
            'Plain Theme/Plain-Theme.theme.json',
            'Plain Theme/journeyFooter.theme.html',
          ])
        );
        expect(
          files.filter((name) =>
            name.startsWith('..%2F..%2F..%2F..%2Fup-theme/')
          )
        ).not.toEqual([]);
      },
      TIMEOUT
    );

    // the ids of these two go up once the library has taken `C:` out of a path
    test(
      'server export -A: a server id that goes up',
      async () => {
        const before = snapshot(outer, work);

        const { output } = await frodo(
          ['server', 'export', '-A', '-D', work],
          {
            journey: 'password',
            answerRequests: [
              {
                method: 'GET',
                path: '/global-config/servers?_queryFilter=true',
                body: { result: [{ _id: '..C:', url: 'http://one' }] },
              },
              {
                method: 'GET',
                path: '/properties/',
                body: { _id: 'general', setting: 'one' },
              },
            ],
          },
          work,
          ['/', 'user', 'password', '--type', 'classic']
        );

        expect(snapshot(outer, work)).toEqual(before);
        expect(output).not.toContain('must stay inside');
        expect(filesOf(work)).toContain(
          '..C%3A/general.properties.server.json'
        );
      },
      TIMEOUT
    );

    test(
      'iga workflow export -A: a workflow id that goes up',
      async () => {
        const before = snapshot(outer, work);
        const workflow = {
          id: '..C:',
          name: 'up',
          status: 'published',
          mutable: true,
          staticNodes: {},
          steps: [
            {
              name: 'one step',
              type: 'scriptTask',
              scriptTask: {
                language: 'javascript',
                script: '// of the step',
              },
            },
          ],
        };

        await frodo(
          ['iga', 'workflow', 'export', '-A', '--no-deps', '-D', work],
          {
            igaWorkflows: [workflow],
            answerRequests: [
              {
                method: 'GET',
                path: '/iga/governance/workflow/..C:/published',
                body: workflow,
              },
            ],
          }
        );

        expect(snapshot(outer, work)).toEqual(before);
        expect(filesOf(work)).toContain(
          '..C%3A/published/one-step.workflow.js'
        );

        // the reference holds `%XX`, and the import reads the file that it names
        await frodo(
          // -y: without it the command reads the request forms first, to say which assignments the import removes
          [
            'iga',
            'workflow',
            'import',
            '-y',
            '--no-deps',
            '-f',
            '..C.workflow.json',
          ],
          { igaWorkflows: [], acceptWrites: true }
        );

        expect(written()).toContain('// of the step');
        expect(written()).not.toContain('file://');
      },
      TIMEOUT
    );

    test(
      'idm export -A: a folder that is a link out of the export folder is not written into',
      async () => {
        const elsewhere = path.join(outer, 'elsewhere');
        fs.mkdirSync(elsewhere);
        fs.symlinkSync(elsewhere, path.join(work, 'endpoint'));

        const { code, output } = await frodo(
          ['idm', 'export', '-A', '-D', work],
          { idmEntities: { 'endpoint/plain': ENTITIES['endpoint/plain'] } }
        );

        expect(code).toBe(1);
        expect(output).toContain('leads out of the export folder');
        expect(fs.readdirSync(elsewhere)).toEqual([]);
      },
      TIMEOUT
    );

    /** A file of someone else, outside the export folder, and a link to it at a place of the export folder. */
    const linkAt = (relative) => {
      const target = path.join(outer, 'target.json');
      fs.writeFileSync(target, OUTSIDE);
      const link = path.join(work, relative);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(target, link);
      return target;
    };

    test.each([
      [
        'idm export -A: managed.idm.json, the file of all managed objects',
        ['idm', 'export', '-A', '-D', '.'],
        'managed/managed.idm.json',
      ],
      [
        'idm export -A: sync.idm.json, the file of all mappings',
        ['idm', 'export', '-A', '-D', '.'],
        'sync/sync.idm.json',
      ],
      [
        'idm export -a: the one file of everything, named by -f',
        ['idm', 'export', '-a', '-f', 'all.idm.json', '-D', '.'],
        'all.idm.json',
      ],
      [
        'idm export -i: the file that -f names, without -D',
        ['idm', 'export', '-i', 'endpoint/plain', '-x', '-f', 'one.json'],
        'one.json',
      ],
    ])(
      '%s is not written through a link',
      async (_what, args, relative) => {
        const target = linkAt(relative);

        const { code, output } = await frodo(args, {
          idmEntities: { ...ENTITIES },
        });

        expect(fs.readFileSync(target, 'utf8')).toBe(OUTSIDE);
        expect(fs.lstatSync(path.join(work, relative)).isSymbolicLink()).toBe(
          true
        );
        expect(output).toContain('is a link');
        expect(code).toBe(1);
      },
      TIMEOUT
    );

    test(
      'idm export -A: the other files are written when one place is a link, also one that stays in the folder',
      async () => {
        fs.writeFileSync(path.join(work, 'other.json'), OUTSIDE);
        fs.mkdirSync(path.join(work, 'managed'));
        fs.symlinkSync(
          '../other.json',
          path.join(work, 'managed', 'managed.idm.json')
        );

        const { code, output } = await frodo(
          ['idm', 'export', '-A', '-D', '.'],
          { idmEntities: { ...ENTITIES } }
        );

        expect(fs.readFileSync(path.join(work, 'other.json'), 'utf8')).toBe(
          OUTSIDE
        );
        expect(output).toContain('is a link');
        expect(code).toBe(1);
        expect(
          fs.existsSync(path.join(work, 'endpoint/plain/plain.idm.json'))
        ).toBe(true);
      },
      TIMEOUT
    );

    test(
      'idm export -i -f /dev/stdout: a link that the system makes is written to',
      async () => {
        // standard output is a file here: on Linux a pipe of a child process is a socket, which has no path to open
        const captured = path.join(outer, 'stdout.txt');
        const descriptor = fs.openSync(captured, 'w');
        let result;
        try {
          result = await frodo(
            [
              'idm',
              'export',
              '-i',
              'endpoint/plain',
              '-x',
              '-f',
              '/dev/stdout',
            ],
            { idmEntities: { ...ENTITIES } },
            work,
            ['--type', 'cloud'],
            descriptor
          );
        } finally {
          fs.closeSync(descriptor);
        }

        expect(result.output).not.toContain('is a link');
        expect(fs.readFileSync(captured, 'utf8')).toContain(
          '// plain endpoint'
        );
        expect(result.code).toBe(0);
      },
      TIMEOUT
    );
  });

  describe('import: nothing outside the folder of a file is read', () => {
    const script = (reference) => ({
      script: {
        's-1': {
          _id: 's-1',
          name: 'one',
          description: '',
          default: false,
          script: reference,
          language: 'JAVASCRIPT',
          context: 'AUTHENTICATION_TREE_DECISION_NODE',
        },
      },
    });

    const importScript = (reference) => {
      file('in/x.script.json', script(reference));
      return frodo(
        ['script', 'import', '-f', path.join(work, 'in', 'x.script.json')],
        { acceptWrites: true, scriptStore: [] }
      );
    };

    test.each([['file://../secret.js'], ['file://sub/../../secret.js']])(
      'script import: %s is refused and not sent',
      async (reference) => {
        file('secret.js', `// ${OUTSIDE}`);

        const { code, output } = await importScript(reference);

        expect(output).toContain('must stay inside');
        expect(code).toBe(1);
        expect(written()).not.toContain(OUTSIDE);
      },
      TIMEOUT
    );

    test(
      'script import: a link that leads out of the folder is refused',
      async () => {
        const secret = file('secret.js', `// ${OUTSIDE}`);
        fs.mkdirSync(path.join(work, 'in'));
        fs.symlinkSync(secret, path.join(work, 'in', 'link.js'));

        const { code, output } = await importScript('file://link.js');

        expect(output).toContain('must stay inside');
        expect(code).toBe(1);
        expect(written()).not.toContain(OUTSIDE);
      },
      TIMEOUT
    );

    test(
      'script import: a file of the folder, also through a link that stays in it, is sent',
      async () => {
        file('in/sub/real.js', '// inside the folder');
        fs.symlinkSync('sub/real.js', path.join(work, 'in', 'link.js'));

        const { code } = await importScript('file://link.js');

        expect(code).toBe(0);
        expect(written()).toContain('// inside the folder');
      },
      TIMEOUT
    );

    /** A file outside the folder of the import, as the path of it from the root. */
    const outsideFromRoot = (name, content) => {
      const full = path.join(outer, name);
      fs.writeFileSync(full, content);
      return full.slice(1).split('/');
    };

    test(
      'idm import -i managed -f <file without a folder>: the name of an object does not move its folder',
      async () => {
        const [first, ...rest] = outsideFromRoot('secret.js', `// ${OUTSIDE}`);
        file('in/managed.idm.json', {
          idm: {
            managed: {
              _id: 'managed',
              objects: ['file://one.managed.json'],
            },
          },
        });
        file('in/one.managed.json', {
          name: first,
          onCreate: js(`file://${rest.join('/')}`),
        });

        const { code } = await frodo(
          ['idm', 'import', '-i', 'managed', '-f', 'managed.idm.json'],
          { idmEntities: entities({ managed: { objects: [] } }) },
          path.join(work, 'in')
        );

        expect(code).toBe(1);
        expect(written()).not.toContain(OUTSIDE);
      },
      TIMEOUT
    );

    test.each([
      ['idm', 'import', '-i', 'sync', '-f', 'sync.idm.json'],
      ['mapping', 'import', '-a', '-f', 'sync.idm.json'],
    ])(
      '%s %s %s: a file that is named without a folder is read from its own folder',
      async (...args) => {
        const parts = outsideFromRoot(
          'secret.json',
          JSON.stringify({ _id: 'sync/x', name: 'x', note: OUTSIDE })
        );
        file('in/sync.idm.json', {
          idm: {
            sync: {
              _id: 'sync',
              mappings: [`file://${parts.join('/')}`],
            },
          },
        });

        const { code } = await frodo(
          args,
          {
            idmEntities: entities({ sync: { mappings: [] } }),
            acceptWrites: true,
          },
          path.join(work, 'in')
        );

        expect(code).toBe(1);
        expect(written()).not.toContain(OUTSIDE);
      },
      TIMEOUT
    );

    test(
      'mapping import -A: a tree of an older export, with a folder for each part of a name, is imported',
      async () => {
        file('in/sync/sync.idm.json', {
          idm: {
            sync: {
              _id: 'sync',
              mappings: ['file://a/b/ab.sync.json'],
            },
          },
        });
        file('in/sync/a/b/ab.sync.json', {
          _id: 'sync/a/b',
          name: 'a/b',
          onCreate: js('file://onCreate.js'),
        });
        file('in/sync/a/b/onCreate.js', '// of a nested folder');

        const { output } = await frodo(
          ['mapping', 'import', '-A', '-D', path.join(work, 'in')],
          {
            idmEntities: entities({ sync: { mappings: [] } }),
            acceptWrites: true,
          }
        );

        expect(output).not.toContain('must stay inside');
        expect(written()).toContain('// of a nested folder');
      },
      TIMEOUT
    );

    test.each([[['idm', 'import', '-A']], [['config', 'import', '-A']]])(
      '%j: a reference of an entity that leaves its folder is not sent',
      async (args) => {
        file('secret.js', `// ${OUTSIDE}`);
        file('in/global/idm/endpoint/one/one.idm.json', {
          idm: {
            'endpoint/one': {
              _id: 'endpoint/one',
              ...js('file://../../../../../secret.js'),
            },
          },
        });

        const { code, output } = await frodo(
          [...args, '-D', path.join(work, 'in')],
          { idmEntities: {}, acceptWrites: true }
        );

        expect(output).toContain('must stay inside');
        expect(code).toBe(1);
        expect(written()).not.toContain(OUTSIDE);
      },
      TIMEOUT
    );
  });
});
