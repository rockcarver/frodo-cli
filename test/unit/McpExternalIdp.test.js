/**
 * The external identity provider of `frodo mcp server start --oauth-resource-server`: its addresses must use https
 * (plain http only to this computer), its discovery document must name the configured issuer, and no redirect is
 * followed. Local servers stand for the provider; nothing leaves the machine.
 *
 * The last suite runs the built CLI (run `npx tsdown` first) against a provider over TLS, with a certificate that is
 * made when the file starts. It is skipped on Windows and without the openssl command.
 */
import { generateKeyPairSync, sign } from 'crypto';
import fs from 'fs';
import http from 'http';
import https from 'https';
import net from 'net';
import path from 'path';
import {
  afterAll,
  afterEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import {
  assertExternalIdpUrl,
  buildExternalIdpVerifier,
  fetchExternalIdpMetadata,
} from '../../src/ops/McpServerOps.ts';
import { selfSignedCertificate } from '../utils/SelfSignedCertificate.js';
import { makeHome, removeHome, startFrodo } from '../utils/WebShell.js';

const DISCOVERY = '/.well-known/openid-configuration';

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const JWKS = {
  keys: [
    {
      ...publicKey.export({ format: 'jwk' }),
      kid: 'key-1',
      alg: 'RS256',
      use: 'sig',
    },
  ],
};

/** A token of the provider, signed with its key. */
function signToken(claims) {
  const data = [{ alg: 'RS256', typ: 'JWT', kid: 'key-1' }, claims]
    .map((part) => Buffer.from(JSON.stringify(part)).toString('base64url'))
    .join('.');
  return `${data}.${sign('sha256', Buffer.from(data), privateKey).toString('base64url')}`;
}

const servers = [];

afterEach(async () => {
  jest.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.stop()));
});

/**
 * A provider on the loopback address, at `<its address>/idp`.
 *
 * @param {(issuer: string) => object} changes members of the discovery document that differ from the right ones
 * @param {{ tls?: object, redirected?: string[] }} options `redirected` are paths that answer with a redirect to
 *   another path, which answers as the path itself would
 */
async function provider(changes = () => ({}), { tls, redirected = [] } = {}) {
  const asked = [];
  let issuer;
  const handler = (request, response) => {
    asked.push(request.url);
    if (redirected.includes(request.url)) {
      response.writeHead(302, { location: `/moved${request.url}` });
      return response.end();
    }
    const url = request.url.replace(/^\/moved/, '');
    const body =
      url === '/idp/keys'
        ? JWKS
        : {
            issuer,
            jwks_uri: `${issuer}/keys`,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            response_types_supported: ['code'],
            ...changes(issuer),
          };
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  const server = tls
    ? https.createServer(tls, handler)
    : http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  issuer = `${tls ? 'https' : 'http'}://127.0.0.1:${server.address().port}/idp`;
  servers.push({
    stop: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  });
  return { issuer, asked };
}

describe('the address of an external identity provider', () => {
  test.each([
    'https://login.example.com/tenant/v2.0',
    'https://10.0.0.1:8443/idp',
    'http://localhost:8080/idp',
    'http://LOCALHOST/idp',
    'http://127.0.0.1:8080/idp',
    'http://127.9.9.9/idp',
    'http://[::1]:8080/idp',
  ])('%s is accepted', (address) => {
    expect(() => assertExternalIdpUrl(address, 'issuer')).not.toThrow();
  });

  test.each([
    'http://idp.frodo.invalid',
    'http://10.0.0.1/idp',
    'http://0.0.0.0/idp',
    'http://localhost.frodo.invalid/idp',
    'http://127.0.0.1.frodo.invalid/idp',
    'ftp://idp.frodo.invalid/idp',
    'file:///etc/idp',
  ])('%s is refused', (address) => {
    expect(() => assertExternalIdpUrl(address, 'issuer')).toThrow(
      /is not encrypted\. The issuer of the external identity provider must use https/
    );
  });

  test.each(['idp.example.com', '/keys', '', undefined, 42, ['https://a.b']])(
    '%j is refused as no address',
    (address) => {
      expect(() => assertExternalIdpUrl(address, 'jwks_uri')).toThrow(
        'The jwks_uri of the external identity provider is not an absolute URL'
      );
    }
  );

  /** The message of the refusal of an address. */
  function refusalOf(address) {
    try {
      assertExternalIdpUrl(address, 'issuer');
    } catch (error) {
      return error.message;
    }
    return undefined;
  }

  test.each([
    'https://me:hunter2@idp.frodo.invalid/idp',
    'https://hunter2@idp.frodo.invalid/idp',
    'https://:hunter2@idp.frodo.invalid/idp',
    'http://me:hunter2@127.0.0.1/idp',
    'http://me:hunter2@idp.frodo.invalid/idp',
    // what stands before the @ is not the host
    'http://127.0.0.1@idp.frodo.invalid/idp',
  ])('%s is refused without repeating what it holds', (address) => {
    expect(refusalOf(address)).toBe(
      'The issuer of the external identity provider must not hold a user name or a password. Nothing was sent to it.'
    );
  });

  test.each([
    'https://me:hunter2@[not-a-host/idp',
    'me:hunter2@idp.frodo.invalid',
  ])(
    'the password of %s, which is no web address, is not repeated',
    (address) => {
      expect(refusalOf(address)).toEqual(expect.any(String));
      expect(refusalOf(address)).not.toContain('hunter2');
    }
  );
});

describe('the metadata of an external identity provider', () => {
  test('of this computer over plain http is read, and its keys verify a token', async () => {
    const { issuer, asked } = await provider();
    const { oauthMetadata, jwks } = await fetchExternalIdpMetadata(issuer);
    expect(asked).toEqual([`/idp${DISCOVERY}`, '/idp/keys']);
    const token = signToken({
      iss: oauthMetadata.issuer,
      aud: 'audience',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    await expect(
      buildExternalIdpVerifier(
        oauthMetadata,
        jwks,
        'audience'
      ).verifyAccessToken(token)
    ).resolves.toMatchObject({ clientId: 'audience' });
  });

  test.each([
    ['the document has a slash at the end', (issuer) => `${issuer}/`, ''],
    ['the configured one has a slash at the end', (issuer) => issuer, '/'],
  ])('is read when only %s', async (_case, named, slash) => {
    const { issuer } = await provider((own) => ({ issuer: named(own) }));
    await expect(
      fetchExternalIdpMetadata(`${issuer}${slash}`)
    ).resolves.toMatchObject({ jwks: JWKS });
  });

  test.each([
    ['another provider', () => 'https://login.frodo.invalid/idp'],
    ['another path', (issuer) => `${issuer}/v2.0`],
    ['the path in another case', (issuer) => issuer.replace('/idp', '/IDP')],
    ['another scheme', (issuer) => issuer.replace('http:', 'https:')],
    ['two slashes at the end', (issuer) => `${issuer}//`],
  ])(
    'is refused when the document names %s, and no keys are asked for',
    async (_case, named) => {
      const { issuer, asked } = await provider((own) => ({
        issuer: named(own),
      }));
      await expect(fetchExternalIdpMetadata(issuer)).rejects.toThrow(
        `OIDC discovery document at ${issuer}${DISCOVERY} names the issuer ${named(issuer)}, not the configured one, ${issuer}.`
      );
      expect(asked).toEqual([`/idp${DISCOVERY}`]);
    }
  );

  test.each([[undefined], [['http://127.0.0.1']]])(
    'is refused when the document names no issuer (%j)',
    async (value) => {
      const { issuer, asked } = await provider(() => ({ issuer: value }));
      await expect(fetchExternalIdpMetadata(issuer)).rejects.toThrow(
        'names no issuer'
      );
      expect(asked).toEqual([`/idp${DISCOVERY}`]);
    }
  );

  // what common and organizations of Entra ID publish
  test('is refused when the document names a template as its issuer, without offering it', async () => {
    const { issuer, asked } = await provider((own) => ({
      issuer: own.replace('/idp', '/{tenantid}/v2.0'),
    }));
    const refusal = await fetchExternalIdpMetadata(issuer).catch(
      (error) => error.message
    );
    expect(refusal).toContain('names no single issuer');
    expect(refusal).toContain('<tenant-id>');
    expect(refusal).not.toContain('{tenantid}');
    expect(asked).toEqual([`/idp${DISCOVERY}`]);
  });

  test.each(['jwks_uri', 'authorization_endpoint', 'token_endpoint'])(
    'is refused when its %s is plain http to another computer, and no keys are asked for',
    async (member) => {
      const { issuer, asked } = await provider(() => ({
        [member]: 'http://elsewhere.frodo.invalid/x',
      }));
      await expect(fetchExternalIdpMetadata(issuer)).rejects.toThrow(
        `http://elsewhere.frodo.invalid is not encrypted. The ${member} of the external identity provider must use https`
      );
      expect(asked).toEqual([`/idp${DISCOVERY}`]);
    }
  );

  test.each([
    ['discovery document', `/idp${DISCOVERY}`, 'OIDC discovery document'],
    ['key set', '/idp/keys', 'JWKS'],
  ])(
    'is refused when the %s answers with a redirect, which is not followed',
    async (_case, redirected, what) => {
      const { issuer, asked } = await provider(undefined, {
        redirected: [redirected],
      });
      await expect(fetchExternalIdpMetadata(issuer)).rejects.toThrow(
        new RegExp(
          `^Failed to fetch ${what} from .*: HTTP 302, a redirect, which is not followed$`
        )
      );
      expect(asked.at(-1)).toBe(redirected);
    }
  );

  test('sends nothing to a plain http issuer of another computer', async () => {
    const sent = jest.spyOn(globalThis, 'fetch');
    await expect(
      fetchExternalIdpMetadata('http://idp.frodo.invalid')
    ).rejects.toThrow(
      'The issuer (--external-idp-issuer) of the external identity provider must use https'
    );
    expect(sent).not.toHaveBeenCalled();
  });

  test('over https may name its keys on another host', async () => {
    const issuer = 'https://login.frodo.invalid';
    const sent = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async (url) =>
          new Response(
            JSON.stringify(
              String(url).endsWith(DISCOVERY)
                ? { issuer, jwks_uri: 'https://keys.frodo.invalid/certs' }
                : JWKS
            )
          )
      );
    await expect(fetchExternalIdpMetadata(issuer)).resolves.toMatchObject({
      jwks: JWKS,
    });
    expect(sent.mock.calls).toEqual([
      [`${issuer}${DISCOVERY}`, { redirect: 'manual' }],
      ['https://keys.frodo.invalid/certs', { redirect: 'manual' }],
    ]);
  });
});

/** A port that is free now: the server wants its own public address before it binds. */
function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const DIR = makeHome('frodo-mcp-external-idp-');
const CERTIFICATE =
  process.platform === 'win32'
    ? undefined
    : selfSignedCertificate(DIR, { verifiable: true });
const run = CERTIFICATE ? describe : describe.skip;
// outside the suite: the directory is made also where the suite is skipped
afterAll(() => removeHome(DIR));

run('mcp server start with an external identity provider over TLS', () => {
  let server;

  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });

  /** Starts the server, with a scratch home and no profile, for the provider. */
  function start(issuer, port, ...more) {
    const claims = path.join(DIR, 'claims.json');
    fs.writeFileSync(
      claims,
      JSON.stringify({
        claimName: 'sub',
        mappings: [{ claimValue: 'someone', serviceAccount: 'some-account' }],
      })
    );
    server = startFrodo({
      args: [
        ...['mcp', 'server', 'start', 'https://tenant.frodo.invalid/am'],
        ...['--type', 'cloud', '--transport', 'http'],
        ...['--port', String(port), '--oauth-resource-server'],
        ...['--external-idp-issuer', issuer],
        ...['--external-idp-audience', 'audience'],
        ...['--claims-config', claims],
        ...more,
      ],
      homeDir: DIR,
      env: {
        FRODO_CONNECTION_PROFILES_PATH: path.join(DIR, 'Connections.json'),
        FRODO_CONFIG_PATH: path.join(DIR, '.frodo'),
        FRODO_MCP_AUTH_TOKEN: '',
        FRODO_NO_PROMPT: '1',
        NODE_EXTRA_CA_CERTS: path.join(DIR, 'cert.pem'),
        NODE_USE_ENV_PROXY: '',
        NO_COLOR: '1',
      },
    });
    return server;
  }

  async function until(condition) {
    const deadline = Date.now() + 60_000;
    while (!condition()) {
      if (Date.now() > deadline) {
        throw new Error(`timed out; output: ${server.output().slice(0, 1000)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  test('serves, and verifies a token with the keys of the provider', async () => {
    const idp = await provider(undefined, { tls: CERTIFICATE });
    const port = await freePort();
    start(idp.issuer, port);
    await until(
      () => server.exited || server.output().includes('listening on http://')
    );
    expect(server.exited).toBe(false);

    const statusOf = async (token) => {
      const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        signal: AbortSignal.timeout(30_000),
      });
      await response.text();
      return response.status;
    };
    const token = signToken({
      iss: idp.issuer,
      aud: 'audience',
      sub: 'nobody',
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    // a token of the provider that no mapping matches, and one that it did not sign
    expect(await statusOf(token)).toBe(403);
    expect(await statusOf(`${token.slice(0, -8)}AAAAAAAA`)).toBe(401);
    expect(idp.asked).toEqual([`/idp${DISCOVERY}`, '/idp/keys']);
  }, 120_000);

  test('does not start when the document names another issuer', async () => {
    const idp = await provider(() => ({ issuer: 'https://other.invalid' }), {
      tls: CERTIFICATE,
    });
    start(idp.issuer, await freePort());
    await until(() => server.exited);
    expect(server.child.exitCode).toBe(1);
    expect(server.output()).toContain(
      `names the issuer https://other.invalid, not the configured one, ${idp.issuer}`
    );
    expect(server.output()).not.toContain('listening on');
    expect(idp.asked).toEqual([`/idp${DISCOVERY}`]);
  }, 120_000);

  test('does not repeat a password of the issuer URL, a dry run neither', async () => {
    start(
      'https://me:hunter2@idp.frodo.invalid/idp',
      await freePort(),
      '--dry-run'
    );
    await until(() => server.exited);
    expect(server.child.exitCode).toBe(1);
    expect(server.output()).toContain(
      'must not hold a user name or a password'
    );
    expect(server.output()).not.toContain('hunter2');
  }, 120_000);

  test('refuses a plain http issuer of another computer, a dry run too', async () => {
    start('http://idp.frodo.invalid', await freePort(), '--dry-run');
    await until(() => server.exited);
    expect(server.child.exitCode).toBe(1);
    expect(server.output()).toContain(
      'http://idp.frodo.invalid is not encrypted'
    );
    expect(server.output()).not.toContain('Dry run completed');
  }, 120_000);
});
