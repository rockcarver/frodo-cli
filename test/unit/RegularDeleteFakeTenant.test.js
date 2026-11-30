import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The regular delete commands that are at par with their `config delete` leaf
 * (cli records 0037, 0040 and 0033), the real CLI against a fake tenant that
 * records every request, with no terminal: what a command line reached is what
 * the fake saw. A dry run (`-d`) and a refusal send no DELETE, a named delete
 * deletes exactly the object it names, a delete of everything deletes exactly
 * what the tenant holds, and a delete in one realm sends no request for another.
 * What the commands do with a mocked operation is in RegularDeleteCommands.test.js.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const REFUSED = 'Refusing to delete';

let jwk;
beforeAll(() => {
  ensureFrodoArtifact();
  jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
});

/**
 * A fake Cloud tenant for a group of tests; `run('esv secret delete -a -d')`
 * runs the built CLI against it with a service account and no terminal (a list
 * of words instead of a line says an empty word too).
 * @param {object} options what the fake tenant holds (`startFakeAm`)
 * @param {{ realm?: string }} [config] the realm operand of the command line; none for a command that has no realm
 */
function useTenant(options, { realm } = {}) {
  const tenant = {};
  beforeAll(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...options,
    });
  });
  afterAll(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  beforeEach(() => {
    fs.writeFileSync(tenant.record, '');
  });
  tenant.run = (line, { stdin = '' } = {}) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...(Array.isArray(line) ? line : line.split(' ').filter(Boolean)),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        ...(realm ? [realm] : []),
        '--type',
        'cloud',
      ],
      {
        cwd: tenant.home,
        input: stdin,
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: tenant.home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(
            tenant.home,
            'Connections.json'
          ),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          FRODO_CREDENTIAL: '',
        },
      }
    );
    return { ...result, output: result.stdout + result.stderr };
  };
  tenant.requests = () => readRequests(tenant.record);
  tenant.urls = (method) =>
    tenant
      .requests()
      .filter((request) => !method || request.method === method)
      .map((request) => request.url);
  /** Requests that change the tenant. */
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  /** True once the command has logged in. */
  tenant.loggedIn = () =>
    tenant.requests().some((request) => request.url.includes('/access_token'));
  return tenant;
}

describe('esv secret delete', () => {
  const tenant = useTenant({ secrets: ['esv-a', 'esv-b'] });

  test('-a -d lists the secrets, names them, deletes none and exits 0', () => {
    const result = tenant.run('esv secret delete -a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting secret: esv-a');
    expect(result.output).toContain('Dry run: Deleting secret: esv-b');
    expect(tenant.urls('GET')).toContain('/environment/secrets');
    expect(tenant.writes()).toEqual([]);
  });

  test('-i esv-a -d names that secret, deletes none and exits 0', () => {
    const result = tenant.run('esv secret delete -i esv-a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting secret: esv-a');
    expect(result.output).not.toContain('esv-b');
    expect(tenant.writes()).toEqual([]);
  });

  test('-i missing -d exits 1, also with --allow-failures, and deletes none', () => {
    for (const extra of ['', ' --allow-failures']) {
      const result = tenant.run(`esv secret delete -i missing -d${extra}`);
      expect(result.status).toBe(1);
      expect(result.output).toContain("Secret 'missing' not found.");
      expect(tenant.writes()).toEqual([]);
    }
  });

  test('-a without -y or -d is refused before the login, and names --dry-run', () => {
    const result = tenant.run('esv secret delete -a');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });

  test('-a -y deletes exactly the listed secrets', () => {
    const result = tenant.run('esv secret delete -a -y');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([
      'DELETE /environment/secrets/esv-a',
      'DELETE /environment/secrets/esv-b',
    ]);
  });

  test('-i esv-b deletes that secret and no other, without reading the list', () => {
    const result = tenant.run('esv secret delete -i esv-b');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual(['DELETE /environment/secrets/esv-b']);
    expect(tenant.urls('GET')).not.toContain('/environment/secrets');
  });

  test("-i '' is refused while the command line is parsed, with a message that says why", () => {
    const result = tenant.run(['esv', 'secret', 'delete', '-i', '']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('An empty value never selects all objects');
    expect(tenant.requests()).toEqual([]);
  });
});
