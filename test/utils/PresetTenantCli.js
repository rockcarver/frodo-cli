import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { stepNameOfLine } from './ConfigDeleteTenant.js';
import { readRequests } from './FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from './ShellPty.js';
import { startFakeAm } from './StartFakeAm.js';

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');

let jwk;
/** To call in `beforeAll`: the build and a key of this run. */
export function prepareCli() {
  ensureFrodoArtifact();
  jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
}

/**
 * A fake tenant for one test, `run('config delete --all -d')` for the real CLI of this checkout against it with a
 * service account and no terminal, and `preset(members)` for a preset file of the test. The commands run `dist/`.
 */
export function usePresetTenant(data) {
  const tenant = {};
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...data(),
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  tenant.preset = (members, name = 'my.preset.json') => {
    fs.writeFileSync(
      path.join(tenant.home, name),
      typeof members === 'string'
        ? members
        : JSON.stringify({ kind: 'preset', schema: 1, ...members })
    );
    return `./${name}`;
  };
  tenant.run = (line) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...line.split(' ').filter(Boolean),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        '--type',
        'cloud',
      ],
      {
        cwd: tenant.home,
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
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  /** The steps that a run or a plan announced. */
  tenant.steps = (output) =>
    new Set(
      [...output.matchAll(/Step \d+\/\d+ [^\n]+/g)].map((match) =>
        stepNameOfLine(match[0])
      )
    );
  return tenant;
}
