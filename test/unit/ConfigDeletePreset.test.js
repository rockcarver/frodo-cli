import cp from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';
import { withPollution } from '../utils/ObjectPrototypePollution.js';

/**
 * The preset of `frodo config delete --preset <built-in|file>` (src/ops/ConfigDeletePreset.ts): what a file may hold,
 * how it sits on top of a built-in, what the built-ins are, and how a name matches. A preset file is hostile data: it
 * is read once, only a regular file of at most 1 MiB, and a mistake in it refuses the run.
 */
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {},
  state: {},
}));

const {
  BUILT_IN_PRESETS,
  PRESET_OBJECT_TYPES,
  PRESET_SETTINGS_TYPES,
  PRESET_TYPE_NAMES,
  PRESET_VALUE_TYPES,
  isBareStar,
  loadPreset,
  matchesPattern,
  objectPatterns,
  offeredTypes,
  valuePaths,
} = await import('../../src/ops/ConfigDeletePreset.ts');
const { DELETE_STEPS } = await import('../../src/ops/ConfigDeleteSteps.ts');

let directory;
beforeAll(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-preset-'));
});
afterAll(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

let files = 0;
/** Writes a file of the preset directory and gives its path. */
function written(content, name = `p${++files}.preset.json`) {
  const file = path.join(directory, name);
  fs.writeFileSync(file, content);
  return file;
}
const doc = (extra = {}) => ({ kind: 'preset', schema: 1, ...extra });
const load = (document) => loadPreset(written(JSON.stringify(document)));
const refusalOf = (document) => load(document).refusal;
const presetOf = (document) => {
  const loaded = load(document);
  expect(loaded.refusal).toBeUndefined();
  return loaded.preset;
};
const patterns = (preset, type, realm) =>
  objectPatterns(preset, type, realm).map((entry) => entry.pattern);

describe('the type names', () => {
  test('the objects of a realm and of the tenant are the delete steps', () => {
    expect(PRESET_OBJECT_TYPES.realm).toEqual([
      'apps',
      'authz-policies',
      'oauth-clients',
      'agents',
      'saml',
      'oauth-cimd-profiles',
      'oauth-issuers',
      'oauth-software-publishers',
      'themes',
      'services',
      'journeys',
      'scripts',
      'secretstore-mappings',
    ]);
    expect(PRESET_OBJECT_TYPES.tenant).toEqual([
      'iga-workflows',
      'schedules',
      'connector-mappings',
      'connectors',
      'connector-servers',
      'remote-proxies',
      'nodes',
      'email-templates',
      'endpoints',
      'locales',
      'terms-and-conditions',
      'cors',
      'telemetry',
      'internal-roles',
      'variables',
      'secrets',
    ]);
    expect([
      ...PRESET_OBJECT_TYPES.realm,
      ...PRESET_OBJECT_TYPES.tenant,
    ]).toEqual(DELETE_STEPS.map((step) => step.name));
  });

  test('the settings of a realm and of the tenant are the table of the reset', () => {
    expect([...PRESET_SETTINGS_TYPES.realm].sort()).toEqual([
      'authn',
      'org-privileges',
      'password-policy',
    ]);
    expect([...PRESET_SETTINGS_TYPES.tenant].sort()).toEqual([
      'access-config',
      'audit',
      'config-metadata',
      'cookie-domains',
      'cors',
      'csp',
      'email-provider',
      'idm-authentication',
      'kba',
      'ui-config',
    ]);
    // no value of the type that has no default can be kept
    expect(PRESET_VALUE_TYPES).not.toContain('config-metadata');
    expect(PRESET_VALUE_TYPES).toContain('cors');
  });

  test('include and exclude take each type once', () => {
    expect(new Set(PRESET_TYPE_NAMES).size).toBe(PRESET_TYPE_NAMES.length);
    expect(PRESET_TYPE_NAMES).toContain('secrets');
    expect(PRESET_TYPE_NAMES).toContain('cors');
  });

  test('a deployment offers its steps and its settings types', () => {
    expect(offeredTypes('cloud').has('telemetry')).toBe(true);
    expect(offeredTypes('cloud').has('csp')).toBe(true);
    expect(offeredTypes('classic').has('apps')).toBe(false);
    expect(offeredTypes('classic').has('csp')).toBe(false);
    expect(offeredTypes('classic').has('journeys')).toBe(true);
  });
});

describe('the built-in presets', () => {
  test('are standard and sandbox', () => {
    expect([...BUILT_IN_PRESETS]).toEqual(['standard', 'sandbox']);
  });

  test('standard says nothing', () => {
    const { preset } = loadPreset('standard');
    expect(preset.builtIn).toBe(true);
    expect([...preset.include]).toEqual([]);
    expect([...preset.exclude]).toEqual([]);
    expect([...preset.keep.objects]).toEqual([]);
    expect([...preset.keep.values]).toEqual([]);
    expect([...preset.keep.require]).toEqual([]);
    expect([...preset.realms]).toEqual([]);
    expect(preset.extends).toBeUndefined();
    expect(preset.digest).toBeUndefined();
  });

  test('sandbox keeps the plumbing: the log exporters, CORS, the cookie domains, the email provider and the baseurl service', () => {
    const { preset } = loadPreset('sandbox');
    expect([...preset.exclude].sort()).toEqual([
      'cookie-domains',
      'cors',
      'email-provider',
      'telemetry',
    ]);
    expect([...preset.include]).toEqual([]);
    expect(patterns(preset, 'services', 'alpha')).toEqual(['baseurl']);
    expect(preset.extends).toBe('standard');
    expect(preset.title).toBe('Sandbox: empty the tenant, keep the plumbing');
    // what a built-in keeps may be missing on a tenant, which is no mistake
    expect(preset.keep.objects.get('services')).toEqual([
      { pattern: 'baseurl', own: false },
    ]);
    expect(preset.ownTypes.size).toBe(0);
  });

  test('a file called sandbox is ./sandbox; the bare name is the built-in', () => {
    written(JSON.stringify(doc({ title: 'a file' })), 'sandbox');
    const read = jest.fn(() => {
      throw new Error('not read');
    });
    expect(loadPreset('sandbox', { read }).preset.builtIn).toBe(true);
    expect(read).not.toHaveBeenCalled();
    const { preset } = loadPreset(path.join(directory, 'sandbox'));
    expect(preset.builtIn).toBe(false);
    expect(preset.title).toBe('a file');
  });

  test('a preset that is changed by one caller does not change the next one', () => {
    const first = loadPreset('sandbox').preset;
    first.keep.objects.get('services').push({ pattern: '*', own: true });
    first.exclude.add('journeys');
    const second = loadPreset('sandbox').preset;
    expect(patterns(second, 'services', 'alpha')).toEqual(['baseurl']);
    expect(second.exclude.has('journeys')).toBe(false);
  });
});

describe('a preset file on top of what it extends', () => {
  test('without extends it extends standard', () => {
    const preset = presetOf(doc({ exclude: ['themes'] }));
    expect(preset.extends).toBe('standard');
    expect([...preset.exclude]).toEqual(['themes']);
    expect(preset.builtIn).toBe(false);
  });

  test('include and exclude of the file win over the built-in name by name, and keeps add up', () => {
    const preset = presetOf(
      doc({
        extends: 'sandbox',
        include: ['cors', 'authn'],
        exclude: ['themes'],
        keep: {
          objects: { services: ['validation', 'baseurl'] },
          values: { cors: ['initParams.allowedOrigins'] },
        },
      })
    );
    expect([...preset.exclude].sort()).toEqual([
      'cookie-domains',
      'email-provider',
      'telemetry',
      'themes',
    ]);
    expect([...preset.include].sort()).toEqual(['authn', 'cors']);
    // the keep of the built-in stays; the same entry in the file counts as one of the file
    expect(preset.keep.objects.get('services')).toEqual([
      { pattern: 'baseurl', own: true },
      { pattern: 'validation', own: true },
    ]);
    expect([...preset.ownTypes].sort()).toEqual([
      'authn',
      'cors',
      'services',
      'themes',
    ]);
  });

  test('the file has a digest of its bytes, and its title', () => {
    const file = written(JSON.stringify(doc({ title: 'Ours' })));
    const { preset } = loadPreset(file);
    expect(preset.digest).toBe(
      createHash('sha256')
        .update(fs.readFileSync(file))
        .digest('hex')
        .slice(0, 8)
    );
    expect(preset.title).toBe('Ours');
    expect(preset.argument).toBe(file);
  });

  test('entries of one realm add to the ones of every realm', () => {
    const preset = presetOf(
      doc({
        keep: {
          objects: { services: ['a'], schedules: ['nightly'] },
          values: { authn: ['general.x'], 'ui-config': ['configuration.y'] },
          realms: {
            alpha: {
              objects: { services: ['b'] },
              values: { authn: ['general.z', 'general.x'] },
            },
          },
        },
      })
    );
    expect(patterns(preset, 'services', 'alpha')).toEqual(['a', 'b']);
    expect(patterns(preset, 'services', 'bravo')).toEqual(['a']);
    expect(patterns(preset, 'schedules')).toEqual(['nightly']);
    expect(valuePaths(preset, 'authn', 'alpha').map((p) => p.path)).toEqual([
      'general.x',
      'general.z',
    ]);
    expect(valuePaths(preset, 'authn', 'bravo').map((p) => p.path)).toEqual([
      'general.x',
    ]);
    expect(valuePaths(preset, 'ui-config')[0].segments).toEqual([
      'configuration',
      'y',
    ]);
  });

  test('require has the shape of keep.objects, with realms for one realm, and its names are kept too', () => {
    const preset = presetOf(
      doc({
        require: {
          services: ['validation'],
          schedules: ['nightly'],
          realms: { alpha: { journeys: ['Login'] } },
        },
      })
    );
    expect([...preset.keep.require.keys()].sort()).toEqual([
      'schedules',
      'services',
    ]);
    expect(patterns(preset, 'services', 'bravo')).toEqual(['validation']);
    expect(patterns(preset, 'journeys', 'alpha')).toEqual(['Login']);
    expect(patterns(preset, 'journeys', 'bravo')).toEqual([]);
    expect([...preset.ownTypes].sort()).toEqual([
      'journeys',
      'schedules',
      'services',
    ]);
  });

  test('a dot in a key is written \\.', () => {
    const preset = presetOf(
      doc({ keep: { values: { 'ui-config': ['a\\.b.c'] } } })
    );
    expect(valuePaths(preset, 'ui-config')[0].segments).toEqual(['a.b', 'c']);
  });

  test('a byte order mark is not part of the JSON', () => {
    const file = written(`\uFEFF${JSON.stringify(doc({ title: 't' }))}`);
    expect(loadPreset(file).preset.title).toBe('t');
  });
});

describe('a mistake in the file refuses the run', () => {
  test.each([
    ['not an object', '[1]', 'it is not a JSON object'],
    ['a text', '"sandbox"', 'it is not a JSON object'],
    ['null', 'null', 'it is not a JSON object'],
    ['not JSON', '{"kind":', 'it is not valid JSON'],
    ['another kind', '{"kind":"profile","schema":1}', 'so it is no preset'],
    ['no kind', '{"schema":1}', 'so it is no preset'],
    ['no schema', '{"kind":"preset"}', 'its schema is not 1'],
    ['schema 0', '{"kind":"preset","schema":0}', 'its schema is not 1'],
    ['a text schema', '{"kind":"preset","schema":"1"}', 'its schema is not 1'],
    ['schema 1.5', '{"kind":"preset","schema":1.5}', 'its schema is not 1'],
    [
      'a newer schema, whatever else it holds',
      '{"kind":"preset","schema":2,"new":true}',
      'it needs a newer frodo: its schema is 2',
    ],
  ])('%s', (_, content, problem) => {
    const { refusal } = loadPreset(written(content));
    expect(refusal).toContain('cannot be used');
    expect(refusal).toContain(problem);
  });

  test.each([
    ['a member of the top', { keeps: {} }, "'keeps'"],
    ['a member of keep', { keep: { object: {} } }, "'object'"],
    [
      'a member of a realm',
      { keep: { realms: { alpha: { require: {} } } } },
      "'require'",
    ],
    ['a __proto__ member', JSON.parse('{"__proto__": {}}'), "'__proto__'"],
    ['a constructor member', { constructor: 1 }, "'constructor'"],
    ['a toString member', { toString: 'x' }, "'toString'"],
  ])('%s that a preset does not have', (_, extra, name) => {
    const content = `{"kind":"preset","schema":1,${JSON.stringify(extra).slice(1)}`;
    const { refusal } = loadPreset(written(content));
    expect(refusal).toContain('a member that a preset does not have');
    expect(refusal).toContain(name);
  });

  test.each([
    ['include', { include: ['jurneys'] }, 'which is no type'],
    ['exclude', { exclude: ['__proto__'] }, 'which is no type'],
    ['exclude', { exclude: ['constructor'] }, 'which is no type'],
    [
      'objects',
      { keep: { objects: { csp: ['a'] } } },
      'no type whose objects can be kept',
    ],
    [
      'objects of a toString type',
      { keep: { objects: { toString: ['a'] } } },
      'no type whose objects can be kept',
    ],
    [
      'values',
      { keep: { values: { journeys: ['a'] } } },
      'no settings type whose values',
    ],
    [
      'values of config-metadata, which has no reset',
      { keep: { values: { 'config-metadata': ['a'] } } },
      'no settings type whose values',
    ],
    [
      'a type of the tenant under a realm',
      { keep: { realms: { alpha: { objects: { schedules: ['a'] } } } } },
      'does not go under a realm',
    ],
    [
      'a setting of the tenant under a realm',
      { keep: { realms: { alpha: { values: { 'ui-config': ['a'] } } } } },
      'goes under keep.values',
    ],
    [
      'a type of the tenant under a realm of require',
      { require: { realms: { alpha: { variables: ['a'] } } } },
      'does not go under a realm',
    ],
    [
      'an unknown type of require',
      { require: { jurneys: ['a'] } },
      "'jurneys'",
    ],
  ])('an unknown type name under %s', (_, extra, problem) => {
    expect(refusalOf(doc(extra))).toContain(problem);
  });

  test('secrets cannot be included by a file', () => {
    expect(refusalOf(doc({ include: ['secrets'] }))).toContain(
      'only when --include secrets is typed'
    );
    // leaving them alone is fine
    expect(presetOf(doc({ exclude: ['secrets'] })).exclude.has('secrets')).toBe(
      true
    );
  });

  test('a name in include and exclude of one file', () => {
    expect(
      refusalOf(doc({ include: ['themes'], exclude: ['themes'] }))
    ).toContain('in include and in exclude');
  });

  test.each([
    ['an empty name', { keep: { objects: { services: [''] } } }, 'empty name'],
    [
      'a control character',
      { keep: { objects: { services: ['a\u001b[31m'] } } },
      'control character',
    ],
    [
      'a line separator',
      { keep: { objects: { services: ['a\u2028b'] } } },
      'control character',
    ],
    [
      'a number',
      { keep: { objects: { services: [1] } } },
      'a value that is not text',
    ],
    [
      'a list that is no list',
      { keep: { objects: { services: 'baseurl' } } },
      'is not a list',
    ],
    ['an object in include', { include: {} }, 'include is not a list'],
    ['keep as a list', { keep: [] }, 'keep is not a JSON object'],
    [
      'an empty realm name',
      { keep: { realms: { '': {} } } },
      'holds an empty name',
    ],
    [
      'a realm name with a control character',
      { require: { realms: { 'a\u0000': {} } } },
      'control character',
    ],
    ['a title of two lines', { title: 'a\nb' }, 'title is not one line'],
    ['a title that is no text', { title: 1 }, 'title is not one line'],
    [
      'extends of a file',
      { extends: './other.json' },
      'extends takes the name of a built-in',
    ],
    [
      'extends of nothing known',
      { extends: 'constructor' },
      'extends takes the name of a built-in',
    ],
  ])('%s', (_, extra, problem) => {
    expect(refusalOf(doc(extra))).toContain(problem);
  });

  test.each([
    ['a *', 'configuration.*', 'which holds a *'],
    ['a list item', 'rules.0.name', 'names an item of a list'],
    ['an empty part', 'a..b', 'has an empty part'],
    ['a trailing dot', 'a.', 'has an empty part'],
    ['a _rev', '_rev', 'which is no setting'],
    ['__proto__', 'a.__proto__', 'which no setting has'],
    ['a backslash before nothing', 'a\\', 'which is no key path'],
    ['an escape of another letter', 'a\\b', 'which is no key path'],
    ['too deep', 'a.'.repeat(300) + 'a', 'which is too deep'],
  ])('a value path with %s', (_, value, problem) => {
    expect(
      refusalOf(doc({ keep: { values: { 'ui-config': [value] } } }))
    ).toContain(problem);
  });

  test.each(['initParams', 'initParams.a.b', 'urlPatterns.x', 'filterClass'])(
    'a cors value path %s',
    (value) => {
      expect(refusalOf(doc({ keep: { values: { cors: [value] } } }))).toContain(
        'cors keeps only urlPatterns and initParams.<name>'
      );
    }
  );

  test('more than 1000 entries, counted over every list and every realm', () => {
    const names = (count) => Array.from({ length: count }, (_, i) => `n${i}`);
    expect(
      presetOf(doc({ keep: { objects: { services: names(1000) } } }))
    ).toBeDefined();
    expect(
      refusalOf(doc({ keep: { objects: { services: names(1001) } } }))
    ).toContain('more than 1000 entries');
    expect(
      refusalOf(
        doc({
          exclude: ['themes'],
          keep: { objects: { services: names(600) } },
          require: { realms: { alpha: { journeys: names(400) } } },
        })
      )
    ).toContain('more than 1000 entries');
  });

  test('a long name is cut in a refusal, and a value of the file is never said', () => {
    const { refusal } = load(doc({ ['k'.repeat(5000)]: 'a-secret-value' }));
    expect(refusal.length).toBeLessThan(500);
    expect(refusal).not.toContain('a-secret-value');
    const broken = loadPreset(written('{"password": "a-secret-value" oops'));
    expect(broken.refusal).not.toContain('a-secret-value');
  });

  test('a polluted Object.prototype adds nothing to a preset', () => {
    const file = written(JSON.stringify(doc()));
    const planted = (value) => ({ value, writable: true, enumerable: true });
    const preset = withPollution(
      {
        include: planted(['secrets']),
        exclude: planted(['journeys']),
        keep: planted({ objects: { services: ['*'] } }),
        require: planted({ services: ['nothing'] }),
        title: planted('polluted'),
      },
      () => loadPreset(file).preset
    );
    expect([...preset.include]).toEqual([]);
    expect([...preset.exclude]).toEqual([]);
    expect(patterns(preset, 'services', 'alpha')).toEqual([]);
    expect(preset.title).toBeUndefined();
  });
});

describe('what --preset is given and how the file is read', () => {
  test.each([[undefined], [''], [1], [['sandbox']]])(
    'refuses %j',
    (argument) => {
      expect(loadPreset(argument).refusal).toContain(
        '--preset needs the name of a built-in preset'
      );
    }
  );

  test('a control character in the argument', () => {
    expect(loadPreset('a\nb').refusal).toBe(
      '--preset holds a control character.'
    );
  });

  test('a name that is neither a built-in nor a file, and nothing falls back to another preset', () => {
    const { refusal, preset } = loadPreset('Sandbox');
    expect(preset).toBeUndefined();
    expect(refusal).toContain(
      "'Sandbox' is no built-in preset (standard, sandbox), and there is no file of that name."
    );
  });

  test('a folder is not a file', () => {
    expect(loadPreset(directory).refusal).toContain('it is not a file');
  });

  const onPosix = process.platform === 'win32' ? test.skip : test;
  onPosix('a pipe is not read: it is refused without waiting', () => {
    const fifo = path.join(directory, 'pipe');
    cp.execFileSync('mkfifo', [fifo]);
    expect(loadPreset(fifo).refusal).toContain('it is not a file');
  });

  onPosix('a device is not read', () => {
    expect(loadPreset('/dev/zero').refusal).toContain('it is not a file');
  });

  test('a file larger than 1 MiB', () => {
    const file = written(`${JSON.stringify(doc())}${' '.repeat(1024 * 1024)}`);
    expect(loadPreset(file).refusal).toContain('it is larger than 1 MiB');
  });

  test('a file that is not UTF-8', () => {
    const file = written(Buffer.from([0xff, 0xfe, 0x7b, 0x00]));
    expect(loadPreset(file).refusal).toContain('it is not UTF-8 text');
  });

  test('the path is the one of the working directory', () => {
    written(
      JSON.stringify(doc({ title: 'from the folder' })),
      'in-folder.json'
    );
    const resolvePath = jest.fn((name) => path.join(directory, name));
    expect(loadPreset('in-folder.json', { resolvePath }).preset.title).toBe(
      'from the folder'
    );
    expect(resolvePath).toHaveBeenCalledWith('in-folder.json');
  });
});

describe('a pattern', () => {
  test.each([
    ['baseurl', 'baseurl', true],
    ['baseurl', 'BaseUrl', false],
    ['baseurl', 'baseurl2', false],
    ['custom-ui-*', 'custom-ui-web', true],
    ['custom-ui-*', 'custom-ui-', true],
    ['custom-ui-*', 'x-custom-ui-web', false],
    ['*', '', true],
    ['*', 'anything / at all: here', true],
    ['a*b*c', 'abc', true],
    ['a*b*c', 'axxbyyc', true],
    ['a*b*c', 'acb', false],
    ['a*a', 'a', false],
    ['*ab*ab*', 'xabab', true],
    ['*ab*ab*', 'xabx', false],
    ['*-web', 'ui-web2', false],
    ['a*c', 'abcx', false],
    ['a.c', 'abc', false],
    ['a+', 'aa', false],
    ['(x)', '(x)', true],
    ['https://sp.example.com/saml', 'https://sp.example.com/saml', true],
  ])('%j matches %j: %s', (pattern, name, expected) => {
    expect(matchesPattern(pattern, name)).toBe(expected);
  });

  test('many stars cost no more than the name', () => {
    const before = Date.now();
    expect(matchesPattern(`${'*a'.repeat(5000)}b`, 'a'.repeat(5000))).toBe(
      false
    );
    expect(Date.now() - before).toBeLessThan(2000);
  });

  test('a bare star is a pattern of stars only', () => {
    expect(isBareStar('*')).toBe(true);
    expect(isBareStar('**')).toBe(true);
    expect(isBareStar('a*')).toBe(false);
    expect(isBareStar('')).toBe(false);
  });
});
