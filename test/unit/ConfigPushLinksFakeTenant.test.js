import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  APPLICATION,
  CLIENT,
  NODE_LINKS,
  OWNER_MARKER,
  REALMS,
  TREES,
} from '../utils/PushLinkTrees.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * What a push does with a link in the tree that it reads (https://github.com/rockcarver/frodo-cli/issues/1646), with
 * the REAL CLI of this checkout against a fake AM (test/utils/FakeAm.mjs, in a separate process, which accepts every
 * write) through the real library. A link that leads nowhere or round in a loop is never taken for a name that is not
 * there: the run names it, does everything else, and exits with 1
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).
 * A link that resolves is followed, and the run sends what it sends without the link.
 *
 * No tenant, no secrets, no terminal; a temporary HOME and working directory keep it away from real profiles and files.
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const WORDS = {
  dangling: 'leads nowhere',
  loop: 'leads round in a loop',
  out: 'leads out of the folder of the file set',
};

const isLogin = ({ url }) =>
  /authenticate|oauth2\/access_token|serverinfo|sessions|environment\/scopes|\/json\/realms\?|_action=logout/.test(
    url
  );

/** The requests that change a tenant, with the ids that the fake makes up written as `<id>`, in an order of their own. */
const writesOf = (record) =>
  readRequests(record)
    .filter(
      (request) =>
        ['PUT', 'PATCH', 'DELETE', 'POST'].includes(request.method) &&
        !isLogin(request) &&
        !request.url.includes('_action=nextdescendents')
    )
    .map(
      ({ method, url }) =>
        `${method} ${url
          .split('?')[0]
          .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<id>')}`
    )
    .sort();

const at = (root, relative) => path.join(root, ...relative.split('/'));

/** Writes the files of a tree. */
const write = (root, files) => {
  for (const [relative, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(at(root, relative)), { recursive: true });
    fs.writeFileSync(
      at(root, relative),
      typeof content === 'string' ? content : JSON.stringify(content)
    );
  }
};

/**
 * Puts a link in the place of a file or a folder of the tree: to a name that is not there, to itself, to the file or
 * folder that was there (moved to another place in the tree), or to it moved out of the tree.
 */
const link = (root, outside, relative, kind) => {
  const target = relative === '.' ? root : at(root, relative);
  const name = path.basename(target);
  if (kind === 'dangling' || kind === 'loop') {
    fs.rmSync(target, { recursive: true, force: true });
    fs.symlinkSync(kind === 'loop' ? name : 'nowhere-at-all', target);
    return;
  }
  const moved =
    kind === 'out' ? path.join(outside, name) : path.join(root, '.moved', name);
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(target, moved);
  fs.symlinkSync(path.relative(path.dirname(target), moved), target);
};

suite('a link in the tree of a push', () => {
  let base;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-push-links-'))
    );
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(base, { recursive: true, force: true });
  });

  /**
   * Makes the tree of a row, with its link, and runs the CLI once against the fake, without a terminal.
   * @returns {Promise<{ code: number, output: string, writes: string[] }>} the exit code, what was printed and the
   * requests that change the tenant
   */
  async function run(treeName, relative, kind) {
    const tree = TREES[treeName];
    const work = path.join(base, 'work');
    const home = path.join(base, 'home');
    const outside = path.join(base, 'outside');
    for (const folder of [work, home, outside]) fs.mkdirSync(folder);
    write(work, tree.files);
    if (kind) link(work, outside, relative, kind);
    const record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      acceptWrites: true,
      emptyCollections: true,
      realms: REALMS,
      idmEntities: { 'ui/themerealm': { _id: 'ui/themerealm', realm: {} } },
      variables: ['esv-example-proxy-host'],
      secrets: ['esv-example-proxy'],
      ...tree.fake,
    });
    const [command, args] = [tree.command ?? ['config', 'push'], tree.args];
    const argv = [
      ...command,
      ...args,
      '-D',
      work,
      `http://127.0.0.1:${fakeAm.port}/am`,
      ...(tree.realm ? [tree.realm] : []),
      '--type',
      'cloud',
    ];
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, argv, {
        cwd: base,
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
      });
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
    return { ...result, writes: writesOf(record) };
  }

  /**
   * A link that cannot be followed: exit code 1, the link named with what is wrong with it, and the writes of the rest
   * of the tree only.
   */
  async function fails(treeName, relative, kind, rest) {
    const { code, output, writes } = await run(treeName, relative, kind);
    expect(output).toContain(
      `The link '${relative === '.' ? path.join(base, 'work') : relative}' ${WORDS[kind]}.`
    );
    expect(writes).toEqual([...rest].sort());
    expect(code).toBe(1);
  }

  // one row for each folder (or file) that a push of a type reads
  const rows = Object.entries(TREES).flatMap(([treeName, tree]) =>
    (tree.links ?? []).map(([relative, rest]) => [
      treeName,
      relative,
      rest,
      tree.writes,
    ])
  );

  test.each(rows)(
    '%s: %s leads nowhere',
    (treeName, relative, rest) => fails(treeName, relative, 'dangling', rest),
    TIMEOUT
  );

  test.each(rows)(
    '%s: %s leads round in a loop',
    (treeName, relative, rest) => fails(treeName, relative, 'loop', rest),
    TIMEOUT
  );

  test.each(rows)(
    '%s: %s is a link that resolves',
    async (treeName, relative, rest, all) => {
      const { code, writes } = await run(treeName, relative, 'inside');
      expect(writes).toEqual([...all].sort());
      expect(code).toBe(0);
    },
    TIMEOUT
  );

  test.each([
    // the clients are read by the CLI itself: the folder of a realm is followed as the file set follows it
    ['oauth-clients', 'realms/alpha', [CLIENT('bravo')]],
    ['agents', 'realms/alpha', TREES.agents.links[0][1]],
    ['aiagents', 'realms/alpha', TREES.aiagents.links[0][1]],
    ['journeys', 'realms/alpha/journeys/j1', TREES.journeys.links[0][1]],
    ['telemetry', 'telemetry/otlp', TREES.telemetry.links[1][1]],
    // the folder of the nodes inside a page node, with and without validation, and the scripts that a journey needs
    ['journeys-nodes-without-validation', ...NODE_LINKS[0]],
    ['journeys-nodes', ...NODE_LINKS[0]],
    ['journeys-nodes', ...NODE_LINKS[1]],
    ['journeys-nodes', ...NODE_LINKS[5]],
    ['raw', 'raw/openidm', []],
    // a link to a file is not followed out of the tree either, and neither is the folder that a push starts from
    ['raw', 'raw/openidm/config/cluster.json', []],
    ['raw', 'raw', []],
    // what an application owns is read by the CLI itself: without it the clients of the realm are not sent
    ['owned-client', OWNER_MARKER, []],
    ['owned-client', 'realms/alpha/applications', [CLIENT('bravo')]],
    [
      'owned-client',
      `realms/alpha/applications/${APPLICATION}`,
      [CLIENT('bravo')],
    ],
    [
      'owned-client',
      `realms/alpha/applications/${APPLICATION}/application.json`,
      [CLIENT('bravo')],
    ],
    // the file of a client is read to ask who owns it, and then by the push, which refuses it
    [
      'owned-client',
      'realms/alpha/realm-config/agents/OAuth2Client/client-alpha.json',
      [CLIENT('bravo')],
    ],
    // an import of a directory reads it as a whole before it writes: nothing is sent
    ['config-import', 'global', []],
    ['config-import', 'global/emailTemplate/welcome.template.email.json', []],
    ['config-import', 'realm', []],
    ['config-import', 'realm/root-alpha', []],
    ['config-import', 'realm/root-alpha/script/s1.script.json', []],
  ])(
    '%s: %s leads out of the tree and is not followed',
    (treeName, relative, rest) => fails(treeName, relative, 'out', rest),
    TIMEOUT
  );

  test.each(['kba', 'email-templates', 'applications', 'all-static'])(
    '%s: a tree folder that is itself a link that leads nowhere is named',
    (treeName) => fails(treeName, '.', 'dangling', []),
    TIMEOUT
  );

  // an application of realm alpha owns a client: a link that hides that must not have the client pushed by the
  // standalone command. Without the marker the run cannot tell how the tree is kept and sends nothing; without the
  // records of the realm it sends nothing of that realm, and does the other one.
  test.each([
    [OWNER_MARKER, []],
    ['realms/alpha/applications', [CLIENT('bravo')]],
    [`realms/alpha/applications/${APPLICATION}`, [CLIENT('bravo')]],
    [
      `realms/alpha/applications/${APPLICATION}/application.json`,
      [CLIENT('bravo')],
    ],
  ])(
    'owned-client: %s leads nowhere, so what is owned cannot be known and is not sent',
    async (relative, rest) => {
      const { code, output, writes } = await run(
        'owned-client',
        relative,
        'dangling'
      );
      expect(output).toContain(`The link '${relative}' leads nowhere.`);
      expect(writes).toEqual(rest);
      expect(code).toBe(1);
    },
    TIMEOUT
  );

  test.each([
    ['owned-client', `realms/alpha/applications/${APPLICATION}`],
    ['owned-client', 'realms/alpha'],
    ['owned-client', OWNER_MARKER],
  ])(
    '%s: %s is a link that resolves, and the client of the application is still left to it',
    async (treeName, relative) => {
      const { code, writes } = await run(treeName, relative, 'inside');
      expect(writes).toEqual(TREES[treeName].writes);
      expect(code).toBe(0);
    },
    TIMEOUT
  );

  test(
    'the id of one exporter is not found behind a link: the link is named, not the exporter',
    async () => {
      const { code, output, writes } = await run(
        'named-telemetry',
        'telemetry/otlp',
        'dangling'
      );
      expect(output).toContain("The link 'telemetry/otlp' leads nowhere.");
      expect(output).not.toContain('No matching telemetry exporter');
      expect(writes).toEqual([]);
      expect(code).toBe(1);
    },
    TIMEOUT
  );
});
