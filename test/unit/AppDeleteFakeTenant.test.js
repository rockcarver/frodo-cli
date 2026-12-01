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
 * `frodo app delete`, the REAL CLI of this checkout against a fake tenant
 * (test/utils/FakeAm.mjs, in a separate process, with the IDM store of its
 * configuration objects and the application records of two realms) and the real
 * library. The fake serves the reads of the application records and of the
 * connectors as a list of all of them (not one by name or id), and no delete of a
 * managed object, so this suite only sends commands that read or are refused: a
 * named delete is proven against a stub of the library in
 * ApplicationConfigDelete.test.js and ApplicationConfigDeleteCommand.test.js, and
 * the command line of the new regular command in AppDeleteCommand.test.js. What
 * this suite shows in the log of the requests the tenant received:
 *
 * - `-a -d` reads and sends no request that changes the tenant, and says how a
 *   real run would end;
 * - an application whose connector is active is refused, naming `frodo app
 *   disable`, with exit code 1, and nothing is written, also with `-d`;
 *   `--allow-failures` forgives it as it does a failed operation;
 * - a realm without applications says so and exits 0;
 * - `-a` without a terminal and without `-y` or `-d` is refused before the
 *   login, naming both, and sends no request at all; `-d` cannot be used with
 *   `--no-deep`, which is the delete of the record alone.
 *
 * No tenant, no secrets, no recordings, no terminal; a temporary HOME and working
 * directory keep it away from real profiles and files. Skipped on Windows: the
 * CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const connector = (name, enabled) => ({
  _id: `provisioner.openicf/${name}`,
  name,
  enabled,
  connectorRef: { connectorName: 'org.identityconnectors.ldap.LdapConnector' },
});

/** The connectors of the tenant: one that is switched off, one that is active. */
const STORE = () => ({
  'provisioner.openicf/Idle': connector('Idle', false),
  'provisioner.openicf/Busy': connector('Busy', true),
  'provisioner.openicf.connectorinfoprovider': {
    _id: 'provisioner.openicf.connectorinfoprovider',
    remoteConnectorClients: [],
  },
});

/** Three applications of realm alpha: two that share the connector `Idle`, one whose connector `Busy` is active. */
const APPLICATIONS = () => ({
  alpha_application: [
    { _id: 'app-1', _rev: '1', name: 'Zion Portal', connectorId: 'Idle' },
    { _id: 'app-2', _rev: '1', name: 'Zion Mobile', connectorId: 'Idle' },
    { _id: 'app-3', _rev: '1', name: 'Matrix Portal', connectorId: 'Busy' },
  ],
});

suite('frodo app delete (fake tenant)', () => {
  let home;
  let work;
  let record;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-appdel-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-appdel-work-'));
    record = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Starts a Cloud tenant and runs `frodo app delete <args>` once against it, without a terminal. */
  async function appDelete(args, { applications = APPLICATIONS() } = {}) {
    fakeAm?.stop();
    fs.rmSync(record, { force: true });
    fakeAm = await startFakeAm({
      recordPath: record,
      journey: 'service-account',
      realms: ['alpha', 'bravo'],
      idmEntities: STORE(),
      managedObjects: applications,
    });
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'app',
          'delete',
          ...args,
          `http://127.0.0.1:${fakeAm.port}/am`,
          '-m',
          'cloud',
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
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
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

  const requests = () => readRequests(record);
  /** What the tenant was asked to change: every request that is not a read, a login or a session lookup. */
  const changes = () =>
    requests()
      .filter(
        ({ method, url }) =>
          method !== 'GET' &&
          !/\/authenticate|\/sessions|\/oauth2\/|_action=/.test(url)
      )
      .map(({ method, url }) => `${method} ${decodeURIComponent(url)}`);

  describe('a dry run', () => {
    test(
      '-a -d lists every application with what it owns, refuses the application whose connector is active (so it exits 1, as a real run does), and sends no write',
      async () => {
        const { code, output } = await appDelete(['-a', '-d']);

        for (const name of ['Zion Portal', 'Zion Mobile', 'Matrix Portal']) {
          expect(output).toContain(name);
        }
        // the connector that two applications share is kept with the first and deleted with the last
        expect(output).toMatch(/also used by application "Zion/);
        // the one that is active would be refused, and the preview says how a real run ends
        expect(output).toContain('frodo app disable');
        expect(code).toBe(1);
        expect(changes()).toEqual([]);
      },
      TIMEOUT
    );
  });

  describe('an application whose connector is active', () => {
    const ACTIVE = () => ({
      alpha_application: [
        { _id: 'app-3', _rev: '1', name: 'Matrix Portal', connectorId: 'Busy' },
      ],
    });

    test(
      'is refused by -a -y with exit 1, naming the command that switches it off, and nothing is written; --allow-failures keeps the exit code at 0',
      async () => {
        const refused = await appDelete(['-a', '-y'], {
          applications: ACTIVE(),
        });

        expect(refused.code).toBe(1);
        expect(refused.output).toContain('is not deleted');
        expect(refused.output).toContain(
          'frodo app disable -n "Matrix Portal"'
        );
        expect(changes()).toEqual([]);

        const forgiven = await appDelete(['-a', '-y', '--allow-failures'], {
          applications: ACTIVE(),
        });
        expect(forgiven.code).toBe(0);
        expect(forgiven.output).toContain('is not deleted');
        expect(changes()).toEqual([]);
      },
      TIMEOUT * 2
    );

    test(
      '-a -d exits 1 as a real run would, and with --allow-failures exits 0 and says so; nothing is written',
      async () => {
        const preview = await appDelete(['-a', '-d'], {
          applications: ACTIVE(),
        });
        expect(preview.code).toBe(1);
        expect(preview.output).toContain(
          '1 application would be refused because the connector is active'
        );
        expect(changes()).toEqual([]);

        const forgiven = await appDelete(['-a', '-d', '--allow-failures'], {
          applications: ACTIVE(),
        });
        expect(forgiven.code).toBe(0);
        expect(forgiven.output).toContain(
          'The exit code stays 0 because --allow-failures was given.'
        );
        expect(changes()).toEqual([]);
      },
      TIMEOUT * 2
    );
  });

  describe('nothing to delete', () => {
    test(
      'a realm without applications says so and exits 0, for -a -y and for -a -d',
      async () => {
        for (const extra of [['-y'], ['-d']]) {
          const { code, output } = await appDelete(['-a', ...extra], {
            applications: { alpha_application: [] },
          });

          expect([extra, code]).toEqual([extra, 0]);
          expect(output).toContain('No applications found to delete.');
          expect(changes()).toEqual([]);
        }
      },
      TIMEOUT * 2
    );
  });

  describe('what is refused before the login sends no request at all', () => {
    test.each([
      [['-a'], 'Refusing to delete all applications and the objects they own'],
      [['-a', '--no-deep'], 'Refusing to delete all applications'],
      [['-a', '-d', '--no-deep'], 'cannot be used with option'],
    ])(
      '%j',
      async (args, message) => {
        const { code, output } = await appDelete(args);

        expect(code).toBe(1);
        expect(output).toContain(message);
        expect(requests()).toEqual([]);
        if (!args.includes('--no-deep')) {
          // the refusal names both ways out
          expect(output).toContain('-y/--yes');
          expect(output).toContain('--dry-run');
        }
      },
      TIMEOUT
    );

    test(
      '-d and --no-deep: the delete of the record alone has no plan, so the two cannot be used together',
      async () => {
        const { code, output } = await appDelete([
          '-i',
          'app-1',
          '-d',
          '--no-deep',
        ]);

        expect(code).toBe(1);
        expect(output).toContain('cannot be used with');
        expect(requests()).toEqual([]);
      },
      TIMEOUT
    );
  });
});
