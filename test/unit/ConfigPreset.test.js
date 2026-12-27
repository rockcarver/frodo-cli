import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { jest } from '@jest/globals';
import { prepareCli, usePresetTenant } from '../utils/PresetTenantCli.js';
import { tenantData } from '../utils/ConfigDeleteTenant.js';

/**
 * `frodo config preset`: what helps to write a preset of `frodo config delete`. The type lists and the schema come from
 * the tables that the check of a preset reads (the tests fail when they drift), the commands without a tenant read and
 * write nothing, and the ones with a tenant list the objects and values that a delete would match. The commands run
 * `dist/`.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const SCHEMA = path.join(ROOT, 'schemas/config-preset.schema.json');

beforeAll(prepareCli);

/** A run without a tenant: a temporary HOME, no login variables. */
function offline(args, cwd) {
  const home = cwd ?? fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-pset-'));
  const result = spawnSync(
    process.execPath,
    [path.join(ROOT, 'dist/launch.cjs'), ...args.split(' ')],
    {
      cwd: home,
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: home,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_HOST: '',
        FRODO_SA_ID: '',
        FRODO_SA_JWK: '',
        FRODO_NO_PROMPT: '1',
        NO_COLOR: '1',
      },
    }
  );
  return { ...result, output: result.stdout + result.stderr, home };
}

describe('the schema of a preset file', () => {
  test('is the one that the type tables give: regenerate the file when a type changes', async () => {
    jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
      frodo: {},
      state: {},
    }));
    const { presetJsonSchema } =
      await import('../../src/ops/ConfigPresetSchema.ts');
    const { PRESET_OBJECT_TYPES, PRESET_TYPE_NAMES, PRESET_VALUE_TYPES } =
      await import('../../src/ops/ConfigDeletePreset.ts');
    const { PRESET_MATCHED_BY } =
      await import('../../src/ops/ConfigDeletePresetObjects.ts');
    const schema = presetJsonSchema();
    expect(JSON.parse(fs.readFileSync(SCHEMA, 'utf8'))).toEqual(schema);
    const objectTypes = [
      ...PRESET_OBJECT_TYPES.realm,
      ...PRESET_OBJECT_TYPES.tenant,
    ];
    // every type whose objects can be kept says what it is matched by, and has a lister
    expect(Object.keys(PRESET_MATCHED_BY).sort()).toEqual(
      [...objectTypes].sort()
    );
    expect(
      Object.keys(schema.properties.keep.properties.objects.properties)
    ).toEqual(objectTypes);
    expect(
      Object.keys(schema.properties.keep.properties.values.properties)
    ).toEqual([...PRESET_VALUE_TYPES]);
    expect(schema.properties.exclude.items.enum).toEqual([
      ...PRESET_TYPE_NAMES,
    ]);
    expect(schema.properties.include.items.enum).not.toContain('secrets');
  });
});

describe('without a tenant', () => {
  test('list names the built-in presets', () => {
    const result = offline('config preset list --json');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).map((preset) => preset.name)).toEqual([
      'standard',
      'sandbox',
    ]);
  });

  test('describe says what sandbox keeps, and --json is a preset file that says the same', () => {
    const table = offline('config preset describe --preset sandbox');
    expect(table.status).toBe(0);
    expect(table.stdout).toContain('keep services: baseurl');
    const json = offline('config preset describe --preset sandbox --json');
    const document = JSON.parse(json.stdout);
    expect(document).toEqual({
      kind: 'preset',
      schema: 1,
      title: 'Sandbox: empty the tenant, keep the plumbing',
      exclude: ['telemetry', 'cors', 'cookie-domains', 'email-provider'],
      keep: { objects: { services: ['baseurl'] } },
    });
    // the printed file is a preset that means the same
    const home = json.home;
    fs.writeFileSync(path.join(home, 'again.json'), json.stdout);
    const again = offline(
      'config preset describe --preset ./again.json --json',
      home
    );
    expect(JSON.parse(again.stdout)).toEqual({
      ...document,
    });
  });

  test('type list names every type with what a delete does with it', () => {
    const result = offline('config preset type list --json');
    expect(result.status).toBe(0);
    const rows = Object.fromEntries(
      JSON.parse(result.stdout).map((row) => [row.type, row])
    );
    expect(rows.journeys).toMatchObject({
      place: 'realm',
      kind: 'objects',
      delete: 'deleted',
      matchedBy: 'name',
    });
    expect(rows.telemetry.delete).toBe('deleted only with --include');
    expect(rows.csp).toMatchObject({
      place: 'tenant',
      kind: 'settings',
      delete: 'reset with --reset and --include',
      deployments: ['cloud'],
    });
    expect(rows.kba.delete).toBe('reset with --reset');
    expect(rows.cors.kind).toBe('objects and settings');
    expect(rows['config-metadata'].delete).toBe('never reset');
  });

  test('check says that a file is well formed, or what is wrong, with exit code 1', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-pchk-'));
    fs.writeFileSync(
      path.join(home, 'good.json'),
      JSON.stringify({
        $schema: 'https://example.test/schema.json',
        kind: 'preset',
        schema: 1,
        keep: { objects: { journeys: ['Login'] } },
      })
    );
    fs.writeFileSync(
      path.join(home, 'bad.json'),
      JSON.stringify({ kind: 'preset', schema: 1, keeps: {} })
    );
    const good = offline('config preset check -f ./good.json', home);
    expect(good.status).toBe(0);
    expect(good.output).toContain('is well formed');
    const bad = offline('config preset check -f ./bad.json', home);
    expect(bad.status).toBe(1);
    expect(bad.output).toContain("'keeps'");
    const missing = offline('config preset check -f ./none.json', home);
    expect(missing.status).toBe(1);
  });

  test('a $schema member that is not text is refused', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-pchk-'));
    fs.writeFileSync(
      path.join(home, 'bad.json'),
      JSON.stringify({ $schema: 1, kind: 'preset', schema: 1 })
    );
    const bad = offline('config preset check -f ./bad.json', home);
    expect(bad.status).toBe(1);
    expect(bad.output).toContain('its $schema is not text');
  });
});

describe('with a tenant', () => {
  const data = () => {
    const tenant = tenantData({ clients: [{ _id: 'rp-a' }] });
    tenant.idmEntities['ui/configuration'] = {
      _id: 'ui/configuration',
      configuration: {
        lang: 'en',
        platformSettings: { loginUrl: 'https://login.example.test' },
        list: ['a'],
      },
    };
    tenant.idmEntities['external.email'] = {
      _id: 'external.email',
      host: 'mail.example.test',
      auth: { password: 'not-to-be-printed' },
    };
    return tenant;
  };
  const tenant = usePresetTenant(data);
  const stdoutJson = (line) => {
    const result = tenant.run(line);
    expect(result.status).toBe(0);
    return JSON.parse(result.stdout);
  };

  test('object list names what a delete matches, and --json prints a keep block', () => {
    expect(stdoutJson('config preset object list --object-type journeys --json')).toEqual({
      keep: {
        realms: {
          alpha: { objects: { journeys: ['Checkout', 'Login', 'Payment'] } },
        },
      },
    });
    expect(stdoutJson('config preset object list --object-type schedules --json')).toEqual(
      { keep: { objects: { schedules: ['s1'] } } }
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('value list names the key paths of a setting, with secrets masked', () => {
    const block = stdoutJson('config preset value list --setting ui-config --json');
    expect(block.keep.values['ui-config']).toEqual([
      'configuration.lang',
      'configuration.platformSettings.loginUrl',
      'configuration.list',
    ]);
    const table = tenant.run('config preset value list --setting email-provider');
    expect(table.status).toBe(0);
    expect(table.stdout).toContain('auth.password');
    expect(table.output).not.toContain('not-to-be-printed');
    expect(tenant.writes()).toEqual([]);
  });

  test('check says what each entry matches and what is not found, and writes nothing', () => {
    const file = tenant.preset({
      keep: {
        objects: { journeys: ['Log*'], services: ['gone'] },
        values: { 'ui-config': ['configuration.lang', 'nothing'] },
      },
    });
    const result = tenant.run(`config preset check -f ${file}`);

    expect(result.status).toBe(0);
    expect(result.output).toContain('Login');
    expect(result.output).toContain("'gone' (keep.objects.services)");
    expect(result.output).toContain('value nothing of ui-config');
    expect(tenant.writes()).toEqual([]);
  });

  test('check exits 1 for a require that the tenant does not meet', () => {
    const file = tenant.preset({ require: { journeys: ['Nope'] } });
    const result = tenant.run(`config preset check -f ${file}`);

    expect(result.status).toBe(1);
    expect(result.output).toContain("'Nope' (require.journeys)");
    expect(tenant.writes()).toEqual([]);
  });
});
