/**
 * The requirement for post-quantum TLS in the requests that the command line makes itself (`src/ops/PqcOps.ts`): they go
 * out with `fetch`, which the library does not see, among them the ones of the MCP server for an external identity
 * provider. Local servers and `fetch` itself stand for the outside world; nothing leaves the machine.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import http from 'http';
import tls from 'tls';
import { state } from '@rockcarver/frodo-lib';
import { fetchExternalIdpMetadata } from '../../src/ops/McpServerOps.ts';
import {
  applyPqcSwitchToState,
  fetchWithPqcRequirement,
} from '../../src/ops/PqcOps.ts';
import {
  startHelloRecorder,
  TLS_1_3,
  X25519,
  X25519MLKEM768,
} from '../utils/ClientHello.js';

const VARIABLES = [
  'FRODO_REQUIRE_PQC',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'NODE_USE_ENV_PROXY',
  'HTTP_PROXY',
  'http_proxy',
];

let saved;
let servers = [];

beforeEach(() => {
  saved = VARIABLES.map((name) => [name, process.env[name]]);
  for (const name of VARIABLES) delete process.env[name];
});

afterEach(async () => {
  state.setRequirePqc(false);
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await Promise.all(servers.splice(0).map((server) => server.stop()));
});

/** A plain HTTP server on the loopback address. */
async function serve(handler) {
  const asked = [];
  const server = http.createServer((request, response) => {
    asked.push(`${request.method} ${request.url}`);
    handler(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const started = {
    url: `http://127.0.0.1:${server.address().port}`,
    asked,
    stop: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
  servers.push(started);
  return started;
}

const json = (response, body) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
};

describe('applyPqcSwitchToState', () => {
  test('does nothing without the option and the variable', () => {
    const before = tls.DEFAULT_ECDH_CURVE;
    expect(applyPqcSwitchToState(['node', 'frodo', 'info'])).toBe(false);
    expect(process.env.FRODO_REQUIRE_PQC).toBeUndefined();
    expect(tls.DEFAULT_ECDH_CURVE).toBe(before);
  });

  test('with the option requires it, for the processes that are started too', () => {
    expect(
      applyPqcSwitchToState(['node', 'frodo', 'info', '--require-pqc'])
    ).toBe(true);
    expect(state.getRequirePqc()).toBe(true);
    // the web console builds the environment of its engines from this one
    expect(process.env.FRODO_REQUIRE_PQC).toBe('1');
    expect(tls.DEFAULT_ECDH_CURVE).toBe('X25519MLKEM768');
    expect(tls.DEFAULT_MIN_VERSION).toBe('TLSv1.3');
  });

  test('with the variable alone applies the TLS settings before any request of the library', () => {
    process.env.FRODO_REQUIRE_PQC = 'yes';
    expect(applyPqcSwitchToState(['node', 'frodo', 'info'])).toBe(true);
    expect(tls.DEFAULT_ECDH_CURVE).toBe('X25519MLKEM768');
    expect(tls.DEFAULT_MIN_VERSION).toBe('TLSv1.3');
  });
});

describe('fetchWithPqcRequirement', () => {
  afterEach(() => jest.restoreAllMocks());

  test('is fetch without the requirement, plain HTTP to another computer included', async () => {
    const answered = new Response('ok');
    const spy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(answered);
    const init = { method: 'POST', body: 'x' };
    await expect(
      fetchWithPqcRequirement('http://idp.frodo.invalid/token', init)
    ).resolves.toBe(answered);
    expect(spy).toHaveBeenCalledWith('http://idp.frodo.invalid/token', init);
  });

  test.each([
    ['plain HTTP to another computer', 'http://idp.frodo.invalid/token', {}],
    [
      'a connection that checks no certificate',
      'https://idp.frodo.invalid/token',
      { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    ],
    [
      'plain HTTP to this computer through a proxy',
      'http://127.0.0.1:8080/token',
      { NODE_USE_ENV_PROXY: '1', HTTP_PROXY: 'http://proxy.frodo.invalid:3128' },
    ],
  ])('under the requirement sends nothing for %s', async (_case, url, env) => {
    Object.assign(process.env, env);
    state.setRequirePqc(true);
    const spy = jest.spyOn(globalThis, 'fetch');
    await expect(fetchWithPqcRequirement(url)).rejects.toThrow(
      /Post-quantum TLS is required/
    );
    expect(spy).not.toHaveBeenCalled();
  });

  test('accepts plain HTTP to this computer, and follows a redirect that stays there', async () => {
    const server = await serve((request, response) => {
      if (request.url === '/from') {
        response.writeHead(302, { location: '/to' });
        return response.end();
      }
      json(response, { at: request.url });
    });
    state.setRequirePqc(true);
    const response = await fetchWithPqcRequirement(`${server.url}/from`);
    await expect(response.json()).resolves.toEqual({ at: '/to' });
    expect(server.asked).toEqual(['GET /from', 'GET /to']);
  });

  test('does not follow a redirect to plain HTTP on another computer', async () => {
    const server = await serve((_request, response) => {
      response.writeHead(302, { location: 'http://elsewhere.frodo.invalid/' });
      response.end();
    });
    state.setRequirePqc(true);
    await expect(
      fetchWithPqcRequirement(`${server.url}/from`)
    ).rejects.toThrow('http://elsewhere.frodo.invalid is not encrypted');
  });

  test('does not repeat a write at the address of a redirect', async () => {
    const server = await serve((request, response) => {
      response.writeHead(307, { location: '/to' });
      response.end();
    });
    state.setRequirePqc(true);
    await expect(
      fetchWithPqcRequirement(`${server.url}/from`, {
        method: 'POST',
        body: 'x',
      })
    ).rejects.toThrow('answered with a redirect, which is not followed');
    expect(server.asked).toEqual(['POST /from']);
  });

  test('offers only the hybrid group over TLS 1.3 under the requirement', async () => {
    const recorder = await startHelloRecorder();
    servers.push(recorder);
    const url = `https://127.0.0.1:${recorder.port}/`;

    await fetchWithPqcRequirement(url).catch(() => undefined);
    expect(recorder.hellos[0].groups).toContain(X25519);

    process.env.FRODO_REQUIRE_PQC = '1';
    applyPqcSwitchToState(['node', 'frodo']);
    await fetchWithPqcRequirement(url).catch(() => undefined);
    expect(recorder.hellos.at(-1).groups).toEqual([X25519MLKEM768]);
    expect(recorder.hellos.at(-1).versions).toEqual([TLS_1_3]);
  });
});

describe('the metadata of an external identity provider (mcp server start)', () => {
  test('is not read over plain HTTP from another computer', async () => {
    state.setRequirePqc(true);
    await expect(
      fetchExternalIdpMetadata('http://idp.frodo.invalid')
    ).rejects.toThrow('http://idp.frodo.invalid is not encrypted');
  });

  test('does not send for a key set whose address is plain HTTP on another computer', async () => {
    const server = await serve((_request, response) =>
      json(response, { jwks_uri: 'http://keys.frodo.invalid/jwks' })
    );
    state.setRequirePqc(true);
    await expect(fetchExternalIdpMetadata(server.url)).rejects.toThrow(
      'http://keys.frodo.invalid is not encrypted'
    );
  });

  test('is read from this computer under the requirement', async () => {
    const server = await serve((request, response) =>
      json(
        response,
        request.url === '/keys'
          ? { keys: [] }
          : { jwks_uri: `http://${request.headers.host}/keys` }
      )
    );
    state.setRequirePqc(true);
    await expect(fetchExternalIdpMetadata(server.url)).resolves.toMatchObject({
      jwks: { keys: [] },
    });
  });
});
