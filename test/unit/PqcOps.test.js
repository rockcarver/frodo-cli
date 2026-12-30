/**
 * The requirement for post-quantum TLS in the requests that the command line makes itself (`src/ops/PqcOps.ts`): they go
 * out with `fetch`, which the library does not see, among them the ones of the MCP server for an external identity
 * provider. Local servers and `fetch` itself stand for the outside world; nothing leaves the machine.
 */
import http from 'http';
import tls from 'tls';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { frodo, FrodoError, state } from '@rockcarver/frodo-lib';
import { fetchExternalIdpMetadata } from '../../src/ops/McpServerOps.ts';
import {
  applyPqcSwitchToState,
  fetchWithPqcRequirement,
  readNegotiatedTls,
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
  'NO_PROXY',
  'no_proxy',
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
    const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(answered);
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
      {
        NODE_USE_ENV_PROXY: '1',
        HTTP_PROXY: 'http://proxy.frodo.invalid:3128',
      },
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
    await expect(fetchWithPqcRequirement(`${server.url}/from`)).rejects.toThrow(
      'http://elsewhere.frodo.invalid is not encrypted'
    );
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
    const server = await serve((request, response) =>
      json(response, {
        issuer: `http://${request.headers.host}`,
        jwks_uri: 'http://keys.frodo.invalid/jwks',
      })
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
          : {
              issuer: `http://${request.headers.host}`,
              jwks_uri: `http://${request.headers.host}/keys`,
            }
      )
    );
    state.setRequirePqc(true);
    await expect(fetchExternalIdpMetadata(server.url)).resolves.toMatchObject({
      jwks: { keys: [] },
    });
  });
});

describe('plain HTTP to this computer while the environment names a proxy', () => {
  let sent;

  beforeEach(() => {
    sent = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('ok'));
    state.setRequirePqc(true);
  });

  afterEach(() => sent.mockRestore());

  // whether Node.js sends through it depends on how it was started, which the process cannot reliably tell
  test.each([['HTTP_PROXY'], ['http_proxy']])(
    'is not sent with %s, however Node.js was started',
    async (name) => {
      process.env[name] = 'http://proxy.frodo.invalid:3128';
      await expect(
        fetchWithPqcRequirement('http://127.0.0.1:8080/token')
      ).rejects.toThrow('name 127.0.0.1 in NO_PROXY');
      expect(sent).not.toHaveBeenCalled();
    }
  );

  test.each([['127.0.0.1'], ['tenant.example.com, 127.0.0.1:8080'], ['*']])(
    'is sent when NO_PROXY is %s',
    async (value) => {
      process.env.HTTP_PROXY = 'http://proxy.frodo.invalid:3128';
      process.env.NO_PROXY = value;
      await fetchWithPqcRequirement('http://127.0.0.1:8080/token');
      expect(sent).toHaveBeenCalledTimes(1);
    }
  );

  test.each([['localhost'], ['127.0.0.1:9090'], ['127.0.0.10']])(
    'is not sent when NO_PROXY is %s, which does not name the address',
    async (value) => {
      process.env.HTTP_PROXY = 'http://proxy.frodo.invalid:3128';
      process.env.NO_PROXY = value;
      await expect(
        fetchWithPqcRequirement('http://127.0.0.1:8080/token')
      ).rejects.toThrow('is not encrypted');
      expect(sent).not.toHaveBeenCalled();
    }
  );

  // the two names are one variable on Windows
  (process.platform === 'win32' ? test.skip : test)(
    'is not sent when an empty no_proxy stands before NO_PROXY, as fetch reads them',
    async () => {
      process.env.HTTP_PROXY = 'http://proxy.frodo.invalid:3128';
      process.env.no_proxy = '';
      process.env.NO_PROXY = '127.0.0.1';
      await expect(
        fetchWithPqcRequirement('http://127.0.0.1:8080/token')
      ).rejects.toThrow('is not encrypted');
      expect(sent).not.toHaveBeenCalled();
    }
  );
});

describe('which address is this computer, and where a redirect leads', () => {
  let sent;

  beforeEach(() => {
    state.setRequirePqc(true);
  });

  afterEach(() => sent.mockRestore());

  test.each([['127.0.0.1.frodo.invalid'], ['127.frodo.invalid']])(
    'a name that only starts like a loopback address (%s) is another computer',
    async (name) => {
      sent = jest.spyOn(globalThis, 'fetch');
      await expect(
        fetchWithPqcRequirement(`http://${name}/token`)
      ).rejects.toThrow(`http://${name} is not encrypted`);
      expect(sent).not.toHaveBeenCalled();
    }
  );

  test('a redirect from https to plain HTTP on another computer is not followed', async () => {
    sent = jest.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://keys.frodo.invalid/jwks' },
        })
    );
    await expect(
      fetchWithPqcRequirement('https://idp.frodo.invalid/jwks')
    ).rejects.toThrow('http://keys.frodo.invalid is not encrypted');
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });
});

describe('what TLS negotiated, when it cannot be read', () => {
  let written;
  let spies;

  beforeEach(() => {
    written = '';
    const keep = (text) => {
      written += String(text);
      return true;
    };
    spies = [
      jest.spyOn(console, 'error').mockImplementation(keep),
      jest.spyOn(console, 'log').mockImplementation(keep),
      jest.spyOn(process.stderr, 'write').mockImplementation(keep),
      jest.spyOn(process.stdout, 'write').mockImplementation(keep),
      jest
        .spyOn(frodo.info, 'getTlsInfo')
        .mockRejectedValue(
          new FrodoError('Error reading TLS info', new Error('socket hang up'))
        ),
    ];
  });

  afterEach(() => {
    state.setVerbose(false);
    for (const spy of spies) spy.mockRestore();
  });

  test('is said with its cause under the requirement', async () => {
    state.setRequirePqc(true);
    await expect(readNegotiatedTls()).resolves.toBeUndefined();
    expect(written).toContain('Error reading TLS info');
    expect(written).toContain('socket hang up');
  });

  test('is silent without the requirement, and --verbose says why', async () => {
    await expect(readNegotiatedTls()).resolves.toBeUndefined();
    expect(written).toBe('');

    state.setVerbose(true);
    await readNegotiatedTls();
    expect(written).toContain('Cannot read the TLS settings');
    expect(written).toContain('socket hang up');
  });
});
