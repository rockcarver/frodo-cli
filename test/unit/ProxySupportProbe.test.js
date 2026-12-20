import cp from 'child_process';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import tls from 'tls';
import { fileURLToPath } from 'url';
import { selfSignedCertificate } from '../utils/SelfSignedCertificate.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

// TEMPORARY probe of the intermittent `socket hang up` of ProxySupport.test.js.
// Not meant to be merged.
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const SEA = path.join(ROOT, 'dist-sea', 'frodo');
const LAUNCH = path.join(ROOT, 'dist/launch.cjs');
const RUNS = Number(process.env.PROBE_RUNS || 40);

let trace = [];
let t0 = Date.now();
const log = (message) => trace.push(`${Date.now() - t0}ms ${message}`);

async function startTracedFront({ key, cert }, targetPort, tlsOptions = {}) {
  const sockets = new Set();
  let ids = 0;
  const server = tls.createServer({ key, cert, ...tlsOptions }, (socket) => {
    const id = `f${++ids}`;
    log(
      `${id} secureConnection reused=${socket.isSessionReused()} proto=${socket.getProtocol()}`
    );
    const upstream = net.connect(targetPort, '127.0.0.1');
    for (const s of [socket, upstream]) {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      s.on('error', (e) => {
        log(`${id} ${s === socket ? 'client' : 'upstream'} error ${e.code} ${e.message}`);
        socket.destroy();
        upstream.destroy();
      });
    }
    socket.on('data', (d) =>
      log(
        `${id} <-client ${d.length}B ${JSON.stringify(d.toString('latin1').split('\r\n')[0].slice(0, 50))}`
      )
    );
    socket.on('end', () => log(`${id} client end`));
    socket.on('close', (e) => log(`${id} client close err=${e}`));
    upstream.on('data', (d) => log(`${id} <-fakeam ${d.length}B`));
    upstream.on('end', () => log(`${id} fakeam end`));
    upstream.on('close', (e) => log(`${id} fakeam close err=${e}`));
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  server.on('tlsClientError', (e) =>
    log(`tlsClientError ${e.code} ${e.message}`)
  );
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    stop: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

async function startTracedProxy({ credentials, delayMs = 0 } = {}) {
  const requests = [];
  const sockets = new Set();
  let ids = 0;
  const expected = credentials
    ? `Basic ${Buffer.from(credentials).toString('base64')}`
    : undefined;
  const server = http.createServer((req, res) => {
    res.writeHead(400);
    res.end();
  });
  server.on('connect', (req, client, head) => {
    const id = `p${++ids}`;
    log(`${id} CONNECT ${req.url} head=${head.length}B`);
    sockets.add(client);
    client.on('close', (e) => {
      sockets.delete(client);
      log(`${id} client close err=${e}`);
    });
    client.on('error', (e) => log(`${id} client error ${e.code} ${e.message}`));
    client.on('end', () => log(`${id} client end`));
    requests.push({
      via: 'connect',
      target: req.url,
      authorization: req.headers['proxy-authorization'],
    });
    if (expected && req.headers['proxy-authorization'] !== expected) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\n\r\n'
      );
      return;
    }
    const [host, port] = req.url.split(':');
    const target = net.connect(Number(port), host, () => {
      log(`${id} target connected, 200 sent`);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) target.write(head);
      target.pipe(client);
      if (delayMs > 0) {
        // hold back what the client sends first (the TLS ClientHello)
        setTimeout(() => client.pipe(target), delayMs);
      } else {
        client.pipe(target);
      }
    });
    sockets.add(target);
    target.on('data', (d) => log(`${id} <-front ${d.length}B`));
    target.on('end', () => log(`${id} front end`));
    target.on('close', (e) => {
      sockets.delete(target);
      log(`${id} front close err=${e}`);
    });
    target.on('error', (e) => {
      log(`${id} target error ${e.code} ${e.message}`);
      client.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    requests,
    stop: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

const CERT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'));
const CERTIFICATE = selfSignedCertificate(CERT_DIR);
afterAll(() => fs.rmSync(CERT_DIR, { recursive: true, force: true }));

// Mutation: node:tls proxies `hasPendingRead` of a TLS handle to the raw TCP handle
// beneath it (Node 26.15.0), and the client of node:http asks it before it writes the
// request. Shadow it on each TLS handle with a function that answers false.
const PRELOAD = path.join(CERT_DIR, 'preload.cjs');
fs.writeFileSync(
  PRELOAD,
  `const tls = require('tls');
const wrap = tls.TLSSocket.prototype._wrapHandle;
let announced = false;
tls.TLSSocket.prototype._wrapHandle = function (...args) {
  const handle = wrap.apply(this, args);
  if (handle && typeof handle.hasPendingRead === 'function') {
    Object.defineProperty(handle, 'hasPendingRead', { value: () => false, configurable: true });
    if (!announced) { announced = true; process.stderr.write('PRELOAD patched\\n'); }
  }
  return handle;
};
`
);
const patchedOptions = () =>
  `${process.env.NODE_OPTIONS ?? ''} --require ${PRELOAD}`.trim();

const environment = (home, extra) => {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/proxy/i.test(name))
  );
  return {
    ...inherited,
    HOME: home,
    USERPROFILE: home,
    FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
    FRODO_NO_CACHE: 'true',
    FRODO_NO_UPDATE_CHECK: '1',
    FRODO_NO_PROMPT: '1',
    NO_COLOR: '1',
    FRODO_HOST: '',
    FRODO_REALM: '',
    FRODO_USERNAME: '',
    FRODO_PASSWORD: '',
    FRODO_SA_ID: '',
    FRODO_SA_JWK: '',
    FRODO_CREDENTIAL: '',
    ...extra,
  };
};

async function runCli(artifact, port, extraEnv) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-home-'));
  const started = Date.now();
  try {
    const [command, prefix] =
      artifact === 'sea' ? [SEA, []] : [process.execPath, [LAUNCH]];
    const child = cp.spawn(
      command,
      [
        ...prefix,
        'realm',
        'list',
        `https://127.0.0.1:${port}/am`,
        'alpha',
        'someone',
        'secret',
        '--insecure',
      ],
      {
        cwd: home,
        env: environment(home, extraEnv),
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );
    let output = '';
    child.stdout.on('data', (c) => (output += c));
    child.stderr.on('data', (c) => (output += c));
    const status = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    return { status, output, ms: Date.now() - started };
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const summaries = [];

describe('probe', () => {
  let scratch;
  let fakeAm;
  let recordPath;

  beforeAll(async () => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-am-'));
    recordPath = path.join(scratch, 'requests.jsonl');
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'password',
      realms: ['alpha', 'bravo'],
    });
  });

  afterAll(() => {
    fakeAm?.stop();
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  const variants = [
    { name: 'tunnel', artifact: 'launch', runs: 60 },
    { name: 'tunnel-patched', artifact: 'launch', runs: 60, patched: true },
    { name: 'tunnel-delay25', artifact: 'launch', runs: 60, delayMs: 25 },
    { name: 'tunnel-delay100', artifact: 'launch', runs: 60, delayMs: 100 },
    { name: 'tunnel-again', artifact: 'launch', runs: 60 },
    { name: 'tunnel-sea', artifact: 'sea', runs: 40 },
    { name: 'tunnel-sea-delay100', artifact: 'sea', runs: 40, delayMs: 100 },
  ];

  for (const variant of variants) {
    test(`variant ${variant.name}`, async () => {
      if (variant.artifact === 'sea' && !fs.existsSync(SEA)) return;
      const front = await startTracedFront(
        CERTIFICATE,
        fakeAm.port,
        variant.tls
      );
      let failures = 0;
      let guardRuns = 0;
      const guardCounts = {};
      const detail = [];
      const times = [];
      const runs = Number(process.env.PROBE_RUNS) || variant.runs || RUNS;
      let patchedRuns = 0;
      for (let i = 0; i < runs; i++) {
        fs.writeFileSync(recordPath, '');
        trace = [];
        t0 = Date.now();
        const proxy = variant.direct
          ? undefined
          : await startTracedProxy({ delayMs: variant.delayMs });
        const result = await runCli(variant.artifact, front.port, {
          ...(variant.env ?? {}),
          ...(variant.patched ? { NODE_OPTIONS: patchedOptions() } : {}),
          ...(proxy
            ? { HTTPS_PROXY: `http://127.0.0.1:${proxy.port}` }
            : {}),
        });
        times.push(result.ms);
        if (result.output.includes('PRELOAD patched')) patchedRuns++;
        const guards = result.output
          .split('\n')
          .filter((line) => /poisoned|PENDING DATA|READ on FREE|ERROR on FREE|BUFFERED DATA/.test(line));
        if (guards.length > 0) guardRuns++;
        for (const line of guards) {
          const key = line.replace(/^HTTP \d+: /, '').slice(0, 80);
          guardCounts[key] = (guardCounts[key] ?? 0) + 1;
        }
        const ok =
          result.output.includes('/alpha\n/bravo') && result.status === 0;
        if (!ok) {
          failures++;
          if (detail.length < 3) {
            detail.push(
              [
                `run ${i}: status=${result.status} ms=${result.ms} output=${JSON.stringify(variant.env?.NODE_DEBUG ? result.output.split('\n').slice(-60).join('\n') : result.output.slice(0, 200))}`,
                ...trace,
              ].join('\n')
            );
          }
        }
        await proxy?.stop();
      }
      await front.stop();
      times.sort((a, b) => a - b);
      summaries.push(
        `variant ${variant.name} node=${process.version} runs=${runs} patchedRuns=${patchedRuns} failures=${failures} guardRuns=${guardRuns} guards=${JSON.stringify(guardCounts)} median=${times[times.length >> 1]}ms max=${times[times.length - 1]}ms\n${detail.join('\n---\n')}`
      );
      if (failures > 0 || process.env.PROBE_ALWAYS_REPORT) {
        throw new Error(`PROBE ${summaries[summaries.length - 1]}`);
      }
    }, 900000);
  }

  test('report', () => {
    throw new Error(`PROBE SUMMARY\n${summaries.join('\n=====\n')}`);
  });
});
