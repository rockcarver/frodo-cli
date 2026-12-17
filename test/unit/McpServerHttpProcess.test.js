import fs from 'fs';
import path from 'path';
import { makeHome, removeHome, startFrodo } from '../utils/WebShell.js';

/**
 * `frodo mcp server start --transport http` as a real process of the
 * executable: the native binary under FRODO_TEST_BINARY=sea (what `npm run
 * test:binary` and the Test job of CI run), else node and `dist/launch.cjs`.
 * Every other test of the HTTP server runs the code in the process of the
 * test, so none showed that the server answers a client over the wire, one
 * request after the other, from the artifact that is shipped. The profile file
 * is empty: no tenant is involved, the listener comes up without one. Run
 * `npx tsdown` first, the test scripts do not rebuild `dist/`.
 */
const run = process.platform === 'win32' ? describe.skip : describe;

run('the HTTP MCP server, as a process of the executable', () => {
  let home;
  let server;

  beforeEach(() => {
    home = makeHome('frodo-mcp-http-process-');
  });

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = undefined;
    }
    removeHome(home);
  });

  /** The port in the line that announces the listener. */
  async function listeningPort(started, timeoutMs = 60_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const match = /listening on http:\/\/127\.0\.0\.1:(\d+)\/mcp/.exec(
        started.output()
      );
      if (match) return Number(match[1]);
      if (started.exited) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(
      `no listening line; the process ${started.exited ? 'ended' : 'was still running'}; output: ${started.output().slice(0, 500)}`
    );
  }

  /** The JSON-RPC message of an answer: the one event of a stream, or the body. */
  async function messageOf(response) {
    const text = await response.text();
    const data = text
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length);
    return JSON.parse(data ?? text);
  }

  test('serves a client from the handshake to the list of tools, a request after the other, in both protocol eras', async () => {
    const profiles = path.join(home, 'Connections.json');
    fs.writeFileSync(profiles, '{}');
    server = startFrodo({
      args: ['mcp', 'server', 'start', '--transport', 'http', '--port', 'auto'],
      homeDir: home,
      env: { FRODO_CONNECTION_PROFILES_PATH: profiles, NO_COLOR: '1' },
    });
    const port = await listeningPort(server);

    const post = (body, headers = {}) =>
      fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...headers,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });

    // the 2025 era: three requests of one client
    const initialized = await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      },
    });
    expect(initialized.status).toBe(200);
    expect((await messageOf(initialized)).result.serverInfo.name).toBe(
      'frodo-mcp'
    );

    const notified = await post({
      jsonrpc: '2.0',
      method: 'notifications/initialized',
    });
    expect(notified.status).toBe(202);
    await notified.text();

    const listed = await post({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    });
    expect(listed.status).toBe(200);
    expect(
      (await messageOf(listed)).result.tools.map((tool) => tool.name)
    ).toContain('frodo_discover');

    // the 2026 era: the same call again, with the headers and the envelope
    const modernVersion = '2026-07-28';
    const modernList = await post(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/list',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': modernVersion,
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      },
      { 'mcp-protocol-version': modernVersion, 'mcp-method': 'tools/list' }
    );
    expect(modernList.status).toBe(200);
    expect(
      (await messageOf(modernList)).result.tools.map((tool) => tool.name)
    ).toContain('frodo_discover');

    expect(await server.stop()).toBe(true);
  }, 120_000);
});
