#!/usr/bin/env node
/**
 * Checks that a build which is published holds no record and replay of HTTP
 * traffic (FRODO_MOCK) and refuses it (core record 0038):
 *
 *   node tools/check-release-build.mjs dist-sea/frodo     a release binary
 *   node tools/check-release-build.mjs dist/launch.cjs    the npm package (dist/)
 *
 * 1. No file of the build holds a text that only a package of record and replay
 *    holds.
 * 2. With FRODO_MOCK set, to replay and to record, a command that logs in sends
 *    nothing, fails and says why.
 * 3. The same command without FRODO_MOCK reaches the server, so that 2 shows
 *    something.
 *
 * The server is one on 127.0.0.1 that answers 404, so nothing leaves the
 * machine. dist/ is copied to a temporary folder first, so that the packages of
 * the checkout are not beside it. It needs nothing but Node.js: the release jobs
 * run it from the build artifact. A binary is built with FRODO_RELEASE_BUILD=1
 * (tsdown.sea.config.mts); the pinned library has to leave record and replay out
 * too, or this check fails.
 */
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** A text that only this package of record and replay holds. */
export const MARKERS = {
  '@pollyjs/core': 'Polly instance configured.',
  '@pollyjs/adapter': 'Recording for the following request is not found',
  '@pollyjs/adapter-node-http':
    'Running concurrent node-http adapters is unsupported',
  '@pollyjs/persister': 'Cannot save a request with no response.',
};

/** What the library says when FRODO_MOCK is set and it cannot record or replay. */
export const REFUSAL = 'record and replay is not available';

/**
 * The packages whose marker a file holds.
 * @param {Buffer} bytes the bytes of the file
 * @returns {string[]} package names
 */
export function packagesIn(bytes) {
  return Object.entries(MARKERS)
    .filter(([, text]) => bytes.includes(text))
    .map(([name]) => name);
}

/** The environment of a run: nothing of frodo, no proxy, a home of its own. */
function environment(home, mock) {
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^(frodo_|https?_proxy$|all_proxy$|no_proxy$|node_path$)/i.test(name))
      continue;
    env[name] = value;
  }
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    FRODO_NO_UPDATE_CHECK: '1',
    FRODO_NO_CACHE: '1',
    FRODO_NO_PROMPT: '1',
    ...(mock ? { FRODO_MOCK: mock, FRODO_MOCK_DIR: join(home, 'mocks') } : {}),
  };
}

/** Runs the build once and resolves with what it wrote. */
function run(command, args, env, cwd) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      env,
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000);
    child.on('error', fail);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      done({ status, signal, output });
    });
  });
}

/**
 * @param {string} target a release binary, or the launch.cjs of a built dist/
 * @returns {Promise<string[]>} what is wrong; empty when the build is right
 */
export async function checkReleaseBuild(target) {
  const path = resolve(target);
  if (!existsSync(path)) return [`${target} does not exist`];
  const problems = [];
  const folder = mkdtempSync(join(tmpdir(), 'frodo-release-check-'));
  let server;
  try {
    let command = path;
    let lead = [];
    let files = [path];
    if (path.endsWith('.cjs')) {
      const copy = join(folder, 'dist');
      cpSync(dirname(path), copy, { recursive: true });
      command = process.execPath;
      lead = [join(copy, basename(path))];
      files = readdirSync(copy, { recursive: true })
        .filter((file) => String(file).endsWith('.cjs'))
        .map((file) => join(copy, String(file)));
    }

    const held = new Set(
      files.flatMap((file) => packagesIn(readFileSync(file)))
    );
    if (held.size > 0) {
      problems.push(
        `the build holds record and replay: ${[...held].join(', ')}`
      );
    }

    let requests = 0;
    server = createServer((request, response) => {
      requests++;
      request.resume();
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end('{"code":404,"reason":"Not Found"}');
    });
    await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
    const host = `http://127.0.0.1:${server.address().port}/am`;
    const args = [...lead, 'info', host, 'user@example.com', 'not-a-password'];

    for (const mock of ['1', 'record', undefined]) {
      const how = mock ? `with FRODO_MOCK=${mock}` : 'without FRODO_MOCK';
      const before = requests;
      const result = await run(
        command,
        args,
        environment(folder, mock),
        folder
      );
      const sent = requests - before;
      const said = result.output.slice(-2000);
      if (result.signal) {
        problems.push(`${how}: ended by ${result.signal}\n${said}`);
      } else if (mock) {
        if (sent !== 0) problems.push(`${how}: ${sent} requests were sent`);
        if (result.status === 0) problems.push(`${how}: the command succeeded`);
        if (!result.output.includes(REFUSAL)) {
          problems.push(`${how}: it does not say "${REFUSAL}"\n${said}`);
        }
      } else if (sent === 0) {
        problems.push(
          `${how}: no request reached the server, the check shows nothing\n${said}`
        );
      }
    }
  } finally {
    server?.closeAllConnections();
    server?.close();
    rmSync(folder, { recursive: true, force: true });
  }
  return problems;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const target = process.argv[2];
  if (!target) {
    console.error(
      'usage: node tools/check-release-build.mjs <binary|launch.cjs>'
    );
    process.exit(2);
  }
  const problems = await checkReleaseBuild(target);
  for (const problem of problems) console.error(`::error::${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(`${target}: no record and replay, and FRODO_MOCK is refused`);
}
