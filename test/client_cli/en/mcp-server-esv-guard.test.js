/**
 * The ESV placeholder guard and the MCP server (core 0030, frodo-cli#1625).
 *
 * frodo-lib refuses to write a script text that names an ESV placeholder for an ESV that the tenant does not hold.
 * The person who starts the server can switch that off with `frodo mcp server start --allow-unresolved-esv`, and
 * nothing else can: the library carries the setting from the process to the instance that it makes for a request,
 * and no tool has an argument for it. The real server process (stdio) runs against the fake AM of
 * test/utils/FakeAm.mjs, which holds no ESVs, and is called the way an agent calls it, with every spelling of the
 * argument that an agent might try.
 *
 * A placeholder is built from parts: it is never a literal of this source.
 */
import cp from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { readRequests } from '../../utils/FakeAmLog.js';
import { startFakeAm } from '../../utils/StartFakeAm.js';

const cliPath = path.resolve('dist/launch.cjs');
const placeholder = (name) => `&${'{'}esv.${name}}`;
const MISSING = placeholder('example.name');
const SCRIPT_ID = 'aaaaaaaa-0000-0000-0000-000000000001';
const ALPHA = '/am/json/realms/root/realms/alpha';
const BRAVO = '/am/json/realms/root/realms/bravo';
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

let testDirectory;
let fakeAm;
let client;
let record;

beforeEach(() => {
  testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mcp-esv-'));
  record = path.join(testDirectory, 'requests.jsonl');
});

afterEach(async () => {
  await client?.close();
  client = undefined;
  fakeAm?.stop();
  fakeAm = undefined;
  fs.rmSync(testDirectory, { recursive: true, force: true });
});

const environment = () => ({
  ...process.env,
  FRODO_TEST: '0',
  NO_COLOR: '1',
  FRODO_NO_CACHE: 'true',
  FRODO_SA_ID: 'test-account',
  FRODO_SA_JWK: serviceAccountJwk,
  FRODO_TOKEN_CACHE_PATH: path.join(testDirectory, 'TokenCache.json'),
  FRODO_MASTER_KEY_PATH: path.join(testDirectory, 'masterkey.key'),
  FRODO_CONNECTION_PROFILES_PATH: path.join(testDirectory, 'Connections.json'),
});

/** Starts the fake tenant, which holds no ESVs and takes every write. */
async function startTenant() {
  fakeAm = await startFakeAm({
    journey: 'service-account',
    recordPath: record,
    acceptWrites: true,
    emptyCollections: true,
    realms: ['alpha', 'bravo'],
    variables: [],
    secrets: [],
  });
  return `http://127.0.0.1:${fakeAm.port}/am`;
}

/** Starts the server against the fake tenant and answers a connected client. */
async function startServer(extraArguments = [], stderr = []) {
  const host = await startTenant();
  const connected = new Client(
    { name: 'frodo-cli-test', version: '1.0.0' },
    { supportedProtocolVersions: ['2025-11-25'] }
  );
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      cliPath,
      'mcp',
      'server',
      'start',
      host,
      '--type',
      'cloud',
      ...extraArguments,
      '--policy',
      'admin',
      '--profile',
      'all',
    ],
    env: environment(),
    cwd: testDirectory,
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (chunk) => stderr.push(chunk.toString()));
  await connected.connect(transport);
  client = connected;
  return connected;
}

/** Every character of a tool result, as the client receives it. */
const textOf = (result) =>
  result.content.map((part) => part.text ?? '').join('\n');

/** What an agent sends to write a script that names a missing ESV, with the extra things it might try. */
const updateScript = (connected, { extra = {}, namedExtra = {}, realm } = {}) =>
  connected.callTool({
    name: 'frodo_dispatch',
    arguments: {
      capabilityId: 'script.updateScript',
      ...(realm ? { realm } : {}),
      namedArgs: {
        scriptId: SCRIPT_ID,
        scriptData: {
          name: 'a script',
          context: 'AUTHENTICATION_TREE_DECISION_NODE',
          language: 'JAVASCRIPT',
          script: `// uses ${MISSING}\noutcome = "true";`,
        },
        ...namedExtra,
      },
      ...extra,
    },
  });

/** Whether the tenant received the write of the script, in a realm. */
const wrote = (realmPath) =>
  readRequests(record).some(
    ({ method, url }) =>
      method === 'PUT' &&
      url.split('?')[0] === `${realmPath}/scripts/${SCRIPT_ID}`
  );

describe('the guard on the tools of the MCP server', () => {
  test('refuses the script by default, and no argument of a tool call changes that', async () => {
    const connected = await startServer();
    const REFUSED = /does not exist in this tenant/;
    // an argument of the capability that it does not have is rejected before it is invoked
    const NOT_ACCEPTED = /does not accept named argument/;
    const attempts = [
      { attempt: {}, outcome: REFUSED },
      // an argument of the call itself that no tool has: the guard still refuses
      {
        attempt: { extra: { allowUnresolvedEsvPlaceholders: true } },
        outcome: REFUSED,
      },
      { attempt: { extra: { allowUnresolvedEsv: true } }, outcome: REFUSED },
      {
        attempt: {
          extra: { options: { allowUnresolvedEsvPlaceholders: true } },
        },
        outcome: REFUSED,
      },
      {
        attempt: { realm: 'bravo', extra: { allowUnresolvedEsv: true } },
        outcome: REFUSED,
      },
      // an argument of the capability that it does not have
      {
        attempt: { namedExtra: { allowUnresolvedEsvPlaceholders: true } },
        outcome: NOT_ACCEPTED,
      },
      {
        attempt: { namedExtra: { options: { allowUnresolvedEsv: true } } },
        outcome: NOT_ACCEPTED,
      },
      {
        attempt: {
          namedExtra: { state: { allowUnresolvedEsvPlaceholders: true } },
        },
        outcome: NOT_ACCEPTED,
      },
    ];

    for (const { attempt, outcome } of attempts) {
      const result = await updateScript(connected, attempt);
      expect({
        attempt,
        error: result.isError,
        outcome: outcome.test(textOf(result)),
      }).toEqual({ attempt, error: true, outcome: true });
    }

    // whichever way it was answered, nothing was written
    expect(wrote(ALPHA)).toBe(false);
    expect(wrote(BRAVO)).toBe(false);
  }, 120000);

  test('tells the agent how to repair the text, and that a tool call cannot set the override', async () => {
    const connected = await startServer();

    const result = await updateScript(connected);

    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text).toContain('(id esv-example-name)');
    expect(text).toContain('Create the ESV first');
    expect(text).toContain('no tool call can set it');
  }, 120000);

  test('no tool of the server, and no capability it describes, has an argument for it', async () => {
    const connected = await startServer();

    const { tools } = await connected.listTools();
    const described = await connected.callTool({
      name: 'frodo_describe_capability',
      arguments: { capabilityId: 'script.updateScript' },
    });

    expect(tools.length).toBeGreaterThan(2);
    const names = [];
    const collect = (value, trail) => {
      if (!value || typeof value !== 'object') return;
      for (const [key, inner] of Object.entries(value)) {
        names.push(`${trail}.${key}`);
        collect(inner, `${trail}.${key}`);
      }
    };
    for (const tool of tools) collect(tool.inputSchema, tool.name);
    expect(
      names.filter((name) => /unresolved|esvplaceholder/i.test(name))
    ).toEqual([]);
    // what the description of the capability says about its arguments
    const argumentNames = textOf(described).match(/"[A-Za-z]+":/g) ?? [];
    expect(argumentNames.filter((name) => /unresolved/i.test(name))).toEqual(
      []
    );
  }, 120000);

  test('the person who starts the server can switch the guard off: the tool call then writes, for the realm of the server and for another', async () => {
    const connected = await startServer(['--allow-unresolved-esv']);

    const own = textOf(await updateScript(connected));
    const other = textOf(await updateScript(connected, { realm: 'bravo' }));

    expect(own).not.toContain('does not exist in this tenant');
    expect(other).not.toContain('does not exist in this tenant');
    expect(wrote(ALPHA)).toBe(true);
    expect(wrote(BRAVO)).toBe(true);
  }, 120000);
});

describe('what the log of the server says about the guard', () => {
  const WARNING =
    'ESV placeholder guard is OFF (--allow-unresolved-esv): the tools can write script text that names an ESV that does not exist';

  test('the person who reads it sees a warning at startup when the guard is off', async () => {
    const stderr = [];
    await startServer(['--allow-unresolved-esv'], stderr);

    // the pipe is read by this process a moment after the server wrote it: the time is only the guard against a hang
    const deadline = Date.now() + 10000;
    while (!stderr.join('').includes(WARNING) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(stderr.join('')).toContain(
      `[frodo-mcp] warning: startup: ${WARNING}`
    );
  }, 120000);

  test('and nothing about it by default', async () => {
    const stderr = [];
    const connected = await startServer([], stderr);
    // a round trip, so that the startup lines of the server have been written
    await connected.listTools();

    expect(stderr.join('')).not.toContain('ESV placeholder guard');
  }, 120000);
});

describe('mcp server start --dry-run', () => {
  const dryRun = (...extra) => {
    const out = cp.spawnSync(
      process.execPath,
      [
        cliPath,
        'mcp',
        'server',
        'start',
        '--policy',
        'read-only',
        '--profile',
        'authentication',
        ...extra,
        '--dry-run',
        '--json',
      ],
      { encoding: 'utf8', cwd: testDirectory, env: environment() }
    );
    return JSON.parse(out.stdout.slice(out.stdout.indexOf('{')));
  };

  test('says that the guard is off when the option is given', () => {
    expect(dryRun('--allow-unresolved-esv').allowUnresolvedEsv).toBe(true);
  });

  test('says nothing about it by default, so the summary stays as it was', () => {
    expect(dryRun()).not.toHaveProperty('allowUnresolvedEsv');
  });

  /** The text of the startup summary that a person reads: the dry run without --json. */
  const dryRunText = (...extra) => {
    const out = cp.spawnSync(
      process.execPath,
      [
        cliPath,
        'mcp',
        'server',
        'start',
        '--policy',
        'read-only',
        '--profile',
        'authentication',
        ...extra,
        '--dry-run',
      ],
      { encoding: 'utf8', cwd: testDirectory, env: environment() }
    );
    // the messages of a command go to the error stream
    return `${out.stdout}${out.stderr}`;
  };

  test('the text of the summary says that the guard is OFF, and what that lets the tools do, when the option is given', () => {
    const text = dryRunText('--allow-unresolved-esv');
    expect(text).toContain(
      'ESV placeholder guard: OFF (--allow-unresolved-esv). The tools can write script text that names an ESV that does not exist, which can stop AM from starting.'
    );
    // one line of the summary, indented like the others
    expect(
      text.split('\n').filter((line) => line.includes('ESV placeholder guard'))
    ).toHaveLength(1);
  });

  test('the text of the summary says nothing about the guard by default', () => {
    expect(dryRunText()).not.toContain('ESV placeholder guard');
  });
});
