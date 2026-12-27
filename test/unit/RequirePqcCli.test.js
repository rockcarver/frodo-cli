/**
 * `--require-pqc` and `FRODO_REQUIRE_PQC` with the REAL CLI of this checkout, against a fake tenant on a loopback port
 * that offers one thing only, and what `frodo info` says about TLS. The same runs log in with an EC (P-256) service
 * account key from `--sa-jwk-file`.
 *
 * The CLI runs with a temporary HOME, no profiles, no token cache and no proxy of the machine; the certificate and the
 * key are made when the file starts. Nothing leaves the machine: the proxy that the update check is pointed at connects
 * to nothing.
 *
 * Skipped on Windows (the CLI is started through its launcher script) and without the openssl command.
 */
import cp from 'child_process';
import { generateKeyPairSync, verify } from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import os from 'os';
import path from 'path';
import {
  ensureFrodoArtifact,
  getTestBinaryPath,
} from '../e2e/utils/FrodoBinary.cjs';
import {
  startHelloProxy,
  TLS_1_3,
  X25519,
  X25519MLKEM768,
} from '../utils/ClientHello.js';
import { selfSignedCertificate } from '../utils/SelfSignedCertificate.js';

const TIMEOUT = 120000;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-require-pqc-'));
const CERTIFICATE =
  process.platform === 'win32'
    ? undefined
    : selfSignedCertificate(DIR, { verifiable: true });
const suite = CERTIFICATE ? describe : describe.skip;
// outside the suite: the directory is made also where the suite is skipped
afterAll(() => {
  fs.rmSync(DIR, { recursive: true, force: true });
});

const { publicKey, privateKey } = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
});
const JWK_FILE = path.join(DIR, 'service-account.jwk');

/** What the fake tenant answers, by a part of the path. */
function answer(url) {
  if (url.includes('/oauth2/access_token')) {
    return {
      access_token: 'fake-token',
      scope: 'fr:am:* fr:idm:*',
      token_type: 'Bearer',
      expires_in: 899,
    };
  }
  if (url.includes('serverinfo/version')) {
    return { version: '7.5.0', fullVersion: 'PingAM 7.5.0' };
  }
  if (url.includes('/environment/scopes')) {
    return [{ scope: 'fr:am:*' }, { scope: 'fr:idm:*' }];
  }
  return {};
}

/** A fake tenant with the TLS options of a case; it keeps what was asked of it. */
async function startTenant(options = {}) {
  const requests = [];
  const server = https.createServer(
    { ...CERTIFICATE, ...options },
    (request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        requests.push({ method: request.method, url: request.url, body });
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(answer(request.url)));
      });
    }
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    host: `https://127.0.0.1:${server.address().port}/am`,
    requests,
    stop: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

const PROXY_VARIABLES = /^(https?|no)_proxy$/i;

/** Runs the built CLI without a terminal, with a HOME of its own for every run. */
function frodo(args, env = {}) {
  const home = fs.mkdtempSync(path.join(DIR, 'home-'));
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith('FRODO_') && !PROXY_VARIABLES.test(name)
    )
  );
  return new Promise((resolve) => {
    const child = cp.spawn('frodo', args, {
      cwd: home,
      stdio: ['ignore', 'pipe', 'pipe'],
      // a command that starts a server and was expected to refuse is ended
      timeout: TIMEOUT / 2,
      env: {
        ...clean,
        PATH: getTestBinaryPath(),
        HOME: home,
        USERPROFILE: home,
        NODE_EXTRA_CA_CERTS: path.join(DIR, 'cert.pem'),
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_NO_CACHE: 'true',
        FRODO_NO_PROMPT: '1',
        FRODO_NO_UPDATE_CHECK: '1',
        NO_COLOR: '1',
        ...env,
      },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

/** `frodo info` of a fake tenant, logged in with the EC key. */
const info = (host, ...more) => [
  'info',
  host,
  '-m',
  'cloud',
  '--sa-id',
  'fake-service-account',
  '--sa-jwk-file',
  JWK_FILE,
  ...more,
];

suite('frodo and post-quantum TLS', () => {
  const tenants = [];
  const tenant = async (options) => {
    const started = await startTenant(options);
    tenants.push(started);
    return started;
  };

  beforeAll(() => {
    ensureFrodoArtifact();
    fs.writeFileSync(
      JWK_FILE,
      JSON.stringify(privateKey.export({ format: 'jwk' }))
    );
  });

  afterEach(async () => {
    await Promise.all(tenants.splice(0).map((started) => started.stop()));
  });

  test(
    'an EC key of --sa-jwk-file logs in with ES256, and info says what TLS negotiated',
    async () => {
      const fake = await tenant();
      const run = await frodo(info(fake.host, '--require-pqc', '--json'));
      expect(run.stderr).toBe('');
      expect(run.status).toBe(0);
      expect(JSON.parse(run.stdout).tls).toEqual({
        host: new URL(fake.host).host,
        protocol: 'TLSv1.3',
        cipher: expect.stringMatching(/^TLS_/),
        keyExchangeGroup: 'X25519MLKEM768',
      });

      const login = fake.requests.find((request) =>
        request.url.includes('/oauth2/access_token')
      );
      const [header, payload, signature] = new URLSearchParams(login.body)
        .get('assertion')
        .split('.');
      expect(JSON.parse(Buffer.from(header, 'base64url').toString()).alg).toBe(
        'ES256'
      );
      expect(
        verify(
          'sha256',
          Buffer.from(`${header}.${payload}`),
          { key: publicKey, dsaEncoding: 'ieee-p1363' },
          Buffer.from(signature, 'base64url')
        )
      ).toBe(true);
    },
    TIMEOUT
  );

  test(
    'the text of info has a row for the version, the cipher and the group',
    async () => {
      const fake = await tenant();
      const run = await frodo(info(fake.host));
      expect(run.status).toBe(0);
      expect(run.stderr).toMatch(/TLS Version\s*│TLSv1\.3/);
      expect(run.stderr).toMatch(/TLS Cipher\s*│TLS_/);
      expect(run.stderr).toMatch(/Key Exchange Group\s*│X25519MLKEM768/);
    },
    TIMEOUT
  );

  test.each([
    [
      'a server with classical groups only, by the option',
      ['--require-pqc'],
      {},
    ],
    [
      'a server with classical groups only, by the variable',
      [],
      { FRODO_REQUIRE_PQC: '1' },
    ],
  ])(
    'refuses %s before anything is sent',
    async (_case, args, env) => {
      const fake = await tenant({ ecdhCurve: 'X25519:P-256:P-384' });
      const run = await frodo(info(fake.host, ...args), env);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('The TLS handshake failed.');
      expect(run.stderr).toContain('key exchange group X25519MLKEM768');
      expect(fake.requests).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'without the requirement the same server is accepted, and info names the classical group',
    async () => {
      const fake = await tenant({ ecdhCurve: 'X25519:P-256:P-384' });
      const run = await frodo(info(fake.host, '--json'), {
        FRODO_REQUIRE_PQC: 'false',
      });
      expect(run.status).toBe(0);
      expect(JSON.parse(run.stdout).tls.keyExchangeGroup).toBe('X25519');
    },
    TIMEOUT
  );

  test(
    'refuses a server without TLS 1.3',
    async () => {
      const fake = await tenant({ maxVersion: 'TLSv1.2' });
      const run = await frodo(info(fake.host, '--require-pqc'));
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('The TLS handshake failed.');
      expect(fake.requests).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'refuses an insecure connection, and says what to leave out',
    async () => {
      const fake = await tenant();
      const run = await frodo(info(fake.host, '--require-pqc', '-k'));
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(
        'does not check the certificate of the server is refused'
      );
      expect(run.stderr).toContain('Leave out -k (--insecure)');
      expect(fake.requests).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'refuses plain HTTP to another computer before it looks the name up',
    async () => {
      const run = await frodo(
        info('http://tenant.frodo.invalid/am', '--require-pqc')
      );
      expect(run.status).toBe(1);
      expect(run.stderr).toContain('is plain HTTP, which is not encrypted');
      expect(run.stderr).toContain('Use the https: address.');
      expect(run.stderr).not.toContain('ENOTFOUND');
    },
    TIMEOUT
  );

  test(
    'does not start an MCP server that would read its identity provider over plain HTTP through a proxy',
    async () => {
      // the proxy keeps what reaches it and answers nothing of use
      const reached = [];
      const proxy = http.createServer((request, response) => {
        reached.push(`${request.method} ${request.url}`);
        response.writeHead(502);
        response.end();
      });
      proxy.on('connect', (request, socket) => {
        reached.push(`CONNECT ${request.url}`);
        socket.destroy();
      });
      await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
      const free = await new Promise((resolve) => {
        const server = net.createServer().listen(0, '127.0.0.1', () => {
          const { port } = server.address();
          server.close(() => resolve(port));
        });
      });
      const claims = path.join(DIR, 'claims.json');
      fs.writeFileSync(
        claims,
        JSON.stringify({
          claimName: 'sub',
          mappings: [{ claimValue: 'someone', serviceAccount: 'some-account' }],
        })
      );
      try {
        const run = await frodo(
          [
            ...['mcp', 'server', 'start', 'https://tenant.frodo.invalid/am'],
            ...['--type', 'cloud', '--transport', 'http'],
            ...['--port', String(free), '--oauth-resource-server'],
            ...['--external-idp-issuer', 'http://127.0.0.1:9/idp'],
            ...['--external-idp-audience', 'some-audience'],
            ...['--claims-config', claims],
            ...['--registered-client-id', 'some-client', '--require-pqc'],
          ],
          {
            HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`,
            // the native binary ignores it, and refuses all the same
            NODE_OPTIONS: '--use-env-proxy',
          }
        );
        expect(run.status).toBe(1);
        expect(run.stderr).toContain('http://127.0.0.1:9 is not encrypted');
        expect(run.stderr).toContain('name 127.0.0.1 in NO_PROXY');
        expect(reached).toEqual([]);
      } finally {
        proxy.closeAllConnections();
        await new Promise((resolve) => proxy.close(resolve));
      }
    },
    TIMEOUT
  );

  describe('the update check, which a start makes before the command line is parsed', () => {
    /** What the update check offers to the two hosts that it asks. */
    async function offeredByTheUpdateCheck(args, env = {}) {
      const fake = await tenant();
      const proxy = await startHelloProxy();
      try {
        const run = await frodo(info(fake.host, ...args), {
          FRODO_NO_UPDATE_CHECK: '',
          HTTPS_PROXY: `http://127.0.0.1:${proxy.port}`,
          NO_PROXY: '127.0.0.1,localhost',
          ...env,
        });
        expect(run.status).toBe(0);
        return proxy.hellos;
      } finally {
        await proxy.stop();
      }
    }

    test.each([
      ['the option', ['--require-pqc'], {}],
      ['the variable', [], { FRODO_REQUIRE_PQC: '1' }],
    ])(
      'offers only the hybrid group over TLS 1.3 with %s',
      async (_case, args, env) => {
        const hellos = await offeredByTheUpdateCheck(args, env);
        expect(
          [...new Set(hellos.map((hello) => hello.target))].sort()
        ).toEqual(['api.github.com:443', 'registry.npmjs.org:443']);
        for (const hello of hellos) {
          expect(hello.groups).toEqual([X25519MLKEM768]);
          expect(hello.versions).toEqual([TLS_1_3]);
        }
      },
      TIMEOUT
    );

    test(
      'offers classical groups as well without the requirement',
      async () => {
        const hellos = await offeredByTheUpdateCheck([]);
        expect(hellos.length).toBeGreaterThan(0);
        for (const hello of hellos) expect(hello.groups).toContain(X25519);
      },
      TIMEOUT
    );
  });
});
