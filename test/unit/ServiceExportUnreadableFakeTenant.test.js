import cp from 'child_process';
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
 * `frodo service export -a` and `-A`, the REAL CLI of this checkout against a fake tenant
 * (test/utils/FakeAm.mjs) and the real library, when a realm lists a service that cannot be read
 * (https://github.com/rockcarver/frodo-cli/issues/1780): the library refuses an id that is not a plain id
 * before it sends a request. The services that can be read are written, the other one is a failed item of
 * one summary, and the exit code is 1, or 0 with `--allow-failures`
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md,
 * a command that runs many operations runs them all).
 *
 * No tenant, no secrets, no recordings; a temporary HOME and working directory keep it away from real
 * profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const service = (id) => ({ _id: id, nextDescendents: [] });

suite('service export when a service cannot be read (fake tenant)', () => {
  let home;
  let work;
  let record;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-svcexp-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-svcexp-work-'));
    record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      recordPath: record,
      journey: 'password',
      logApiKeys: [],
      realms: ['alpha'],
      realmServices: {
        realms: {
          alpha: [service('email'), service('x/y'), service('session')],
        },
      },
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Runs `frodo service export <args>` once, without a terminal, into the folder `out` of the working directory. */
  function runCli(args) {
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'service',
          'export',
          ...args,
          '-D',
          'out',
          `http://127.0.0.1:${fakeAm.port}/am`,
          'alpha',
          '-m',
          'forgeops',
        ],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: '',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_USERNAME: 'admin',
            FRODO_PASSWORD: 'secret',
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
  }

  /** The files of the folder `out`. */
  const written = () => fs.readdirSync(path.join(work, 'out')).sort();
  /** The services that the export file of `-a` holds. */
  const exported = (file) =>
    Object.keys(
      JSON.parse(fs.readFileSync(path.join(work, 'out', file), 'utf8')).service
    ).sort();
  /** A request that names the service that cannot be read. */
  const readsOfTheRefused = () =>
    readRequests(record).filter(({ url }) => /services\/x(%2F|\/)y/i.test(url));

  test.each([
    [[], 1],
    [['--allow-failures'], 0],
  ])(
    '-a %j writes the services that can be read, names the other one and exits %i',
    async (more, expected) => {
      const { code, output } = await runCli(['-a', ...more]);

      expect(code).toBe(expected);
      expect(written()).toEqual(['allAlphaServices.service.json']);
      expect(exported('allAlphaServices.service.json')).toEqual([
        'email',
        'session',
      ]);
      expect(output).toContain('1 of 3 services failed:');
      expect(output).toContain('- x/y: The service id is not a plain id');
      expect(readsOfTheRefused()).toEqual([]);
    },
    TIMEOUT
  );

  test.each([
    [[], 1],
    [['--allow-failures'], 0],
  ])(
    '-A %j writes a file for each service that can be read, names the other one and exits %i',
    async (more, expected) => {
      const { code, output } = await runCli(['-A', ...more]);

      expect(code).toBe(expected);
      expect(written()).toEqual([
        'email.service.json',
        'session.service.json',
      ]);
      expect(output).toContain('1 of 3 services failed:');
      expect(output).toContain('- x/y: The service id is not a plain id');
      expect(readsOfTheRefused()).toEqual([]);
    },
    TIMEOUT
  );
});
