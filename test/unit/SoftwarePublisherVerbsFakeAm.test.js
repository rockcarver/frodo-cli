import cp from 'child_process';
import { randomBytes } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `oauth publisher list`, `export` and `import` through the REAL CLI of this checkout,
 * against the fake tenant of test/utils/FakeAm.mjs, which serves the software
 * publishers as a collection of agents (a list answers them plain, a write is stored)
 * next to a web agent that none of these commands may touch. No tenant, no terminal;
 * a temporary HOME keeps the run away from real profiles, and the export key is one
 * of the test.
 *
 * Skipped on Windows: the CLI is started through its launcher script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const TIMEOUT = 120000;
const EXPORT_KEY = randomBytes(32).toString('base64');

/** A private key of a key set, which no file may hold in the clear. */
const PRIVATE_PART = 'zion-private-exponent-of-the-test';
const KEY_SET = JSON.stringify({
  keys: [{ kty: 'RSA', kid: 'k1', n: 'n', e: 'AQAB', d: PRIVATE_PART }],
});

const publisher = (id, more = {}) => ({
  _id: id,
  issuer: `https://${id}.example.com`,
  jwksUri: `https://${id}.example.com/jwks`,
  jwkSet: null,
  softwareStatementSigningAlgorithm: 'RS256',
  publicKeyLocation: 'jwks_uri',
  ...more,
});

const tenantAgents = () => ({
  alpha: {
    SoftwarePublisher: [
      publisher('zion-publisher'),
      publisher('matrix-publisher', { jwkSet: KEY_SET, jwksUri: null }),
    ],
    WebAgent: [{ _id: 'zion-web' }],
  },
});

suite('frodo oauth publisher, through the CLI against a fake tenant', () => {
  let fakeAm;
  let home;
  let work;
  let recordPath;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-publisher-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-publisher-work-'));
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'password',
      agents: tenantAgents(),
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Runs `frodo oauth publisher <args>` against the fake in the working directory, with no terminal. */
  function run(args) {
    fs.rmSync(recordPath, { force: true });
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        'oauth',
        'publisher',
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        'someone',
        'secret',
        '-m',
        'classic',
      ],
      {
        cwd: work,
        input: '',
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_EXPORT_KEY: EXPORT_KEY,
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_SA_ID: '',
          FRODO_SA_JWK: '',
          FRODO_CREDENTIAL: '',
        },
      }
    );
    return {
      status: result.status,
      stdout: result.stdout,
      output: result.stdout + result.stderr,
    };
  }

  const read = (name) => fs.readFileSync(path.join(work, name), 'utf8');
  const write = (name, data) =>
    fs.writeFileSync(path.join(work, name), JSON.stringify(data));
  const written = () =>
    readRequests(recordPath)
      .filter(
        (request) =>
          ['PUT', 'DELETE'].includes(request.method) &&
          request.url.includes('/realm-config/agents/')
      )
      .map(
        (request) =>
          `${request.method} ${request.url.split('/realm-config/agents/')[1]}`
      )
      .sort();

  test(
    'list prints the ids sorted, and --long the issuer, the algorithm and the JWKS URI',
    () => {
      const short = run(['list']);
      expect(short.status).toBe(0);
      expect(short.stdout.trim().split('\n')).toEqual([
        'matrix-publisher',
        'zion-publisher',
      ]);

      const long = run(['list', '--long']);
      expect(long.status).toBe(0);
      for (const text of [
        'Issuer',
        'Signing algorithm',
        'https://zion-publisher.example.com/jwks',
        'RS256',
      ]) {
        expect(long.output).toContain(text);
      }
      expect(long.output).not.toContain(PRIVATE_PART);

      const json = run(['list', '--json']);
      expect(json.status).toBe(0);
      expect(JSON.parse(json.stdout).map((item) => item._id)).toEqual([
        'matrix-publisher',
        'zion-publisher',
      ]);
      expect(json.output).not.toContain(PRIVATE_PART);
    },
    TIMEOUT
  );

  test(
    'export writes one, all to one file and all to separate files, with a private key encrypted',
    () => {
      expect(run(['export', '-i', 'zion-publisher']).status).toBe(0);
      const one = JSON.parse(read('zion-publisher.oauth2.publisher.json'));
      expect(Object.keys(one.softwarePublisher)).toEqual(['zion-publisher']);

      expect(run(['export', '-a']).status).toBe(0);
      const all = read('allAlphaPublishers.oauth2.publisher.json');
      expect(Object.keys(JSON.parse(all).softwarePublisher)).toEqual([
        'matrix-publisher',
        'zion-publisher',
      ]);
      expect(all).toContain('$frodoSecret');
      expect(all).not.toContain(PRIVATE_PART);

      fs.rmSync(path.join(work, 'zion-publisher.oauth2.publisher.json'));
      expect(run(['export', '-A']).status).toBe(0);
      expect(read('matrix-publisher.oauth2.publisher.json')).not.toContain(
        PRIVATE_PART
      );
      expect(
        Object.keys(
          JSON.parse(read('zion-publisher.oauth2.publisher.json'))
            .softwarePublisher
        )
      ).toEqual(['zion-publisher']);
      expect(written()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'export of an id that no publisher has fails and writes no file',
    () => {
      const result = run(['export', '-i', 'zion-web']);
      expect(result.status).toBe(1);
      expect(result.output).toContain('not found');
      expect(fs.readdirSync(work)).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'import -a writes every publisher of an exported file, with the key set opened again',
    () => {
      expect(run(['export', '-a']).status).toBe(0);
      const result = run([
        'import',
        '-a',
        '-f',
        'allAlphaPublishers.oauth2.publisher.json',
      ]);
      expect(result.status).toBe(0);
      expect(written()).toEqual([
        'PUT SoftwarePublisher/matrix-publisher',
        'PUT SoftwarePublisher/zion-publisher',
      ]);
      const sent = readRequests(recordPath).find(
        (request) =>
          request.method === 'PUT' && request.url.endsWith('/matrix-publisher')
      );
      expect(JSON.stringify(sent.body)).toContain(PRIVATE_PART);
    },
    TIMEOUT
  );

  test(
    'import -f writes the first publisher only, and -i the one that is named, from an agent export of an earlier version',
    () => {
      write('old.agent.json', {
        agent: {
          'zion-web': { _id: 'zion-web', _type: { _id: 'WebAgent' } },
          'new-publisher': {
            ...publisher('new-publisher'),
            _type: { _id: 'SoftwarePublisher' },
          },
          'other-publisher': {
            ...publisher('other-publisher'),
            _type: { _id: 'SoftwarePublisher' },
          },
        },
      });

      expect(run(['import', '-f', 'old.agent.json']).status).toBe(0);
      expect(written()).toEqual(['PUT SoftwarePublisher/new-publisher']);

      expect(
        run(['import', '-i', 'other-publisher', '-f', 'old.agent.json']).status
      ).toBe(0);
      expect(written()).toEqual(['PUT SoftwarePublisher/other-publisher']);

      const missing = run(['import', '-i', 'zion-web', '-f', 'old.agent.json']);
      expect(missing.status).toBe(1);
      expect(written()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'import -A reads the files of this command, of a full export and of agent export of an earlier version',
    () => {
      write('a.oauth2.publisher.json', {
        softwarePublisher: { a: publisher('a') },
      });
      write('b.softwarePublisher.json', {
        softwarePublisher: { b: publisher('b') },
      });
      write('c.publisher.agent.json', {
        agent: {
          c: { ...publisher('c'), _type: { _id: 'SoftwarePublisher' } },
        },
      });
      write('d.web.agent.json', {
        agent: { d: { _id: 'd', _type: { _id: 'WebAgent' } } },
      });

      const result = run(['import', '-A']);
      expect(result.status).toBe(0);
      expect(written()).toEqual([
        'PUT SoftwarePublisher/a',
        'PUT SoftwarePublisher/b',
        'PUT SoftwarePublisher/c',
      ]);
    },
    TIMEOUT
  );

  test(
    'a file without publishers is a failure, an empty section is not',
    () => {
      write('web.json', {
        agent: { d: { _id: 'd', _type: { _id: 'WebAgent' } } },
      });
      for (const args of [
        ['import', '-a', '-f', 'web.json'],
        ['import', '-f', 'web.json'],
      ]) {
        const result = run(args);
        expect(result.status).toBe(1);
        expect(result.output).toContain('No software publishers found');
      }
      write('empty.json', { softwarePublisher: {} });
      expect(run(['import', '-a', '-f', 'empty.json']).status).toBe(0);
      expect(written()).toEqual([]);
    },
    TIMEOUT
  );
});
