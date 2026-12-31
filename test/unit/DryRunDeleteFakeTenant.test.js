import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The dry run (`-d`) of the deletes that can remove more than the one object
 * they name, through the real CLI against a fake tenant that records every
 * request, with no terminal:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md
 * (a delete of many offers a preview) and
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md
 * (a dry run gives the exit code of the run it previews). A dry run names what
 * the delete with `-y` then removes and writes nothing; one that names a single
 * object that the tenant does not hold exits with 1.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');

let jwk;
beforeAll(() => {
  ensureFrodoArtifact();
  jwk = JSON.stringify(
    generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
  );
});

/**
 * Runs the built CLI against a fake tenant of its own.
 * @param {object} config the fake (`startFakeAm`) and how to log in: `login`
 * (`service-account`, `classic`, `forgeops` or `user`), `realm` (the operand,
 * `null` for a command without a realm)
 */
async function useFake(config, use) {
  const home = createShellTestHome();
  const record = path.join(home, 'requests.jsonl');
  const { login = 'service-account', realm = 'alpha', ...options } = config;
  const fake = await startFakeAm({
    recordPath: record,
    journey: login === 'service-account' ? 'service-account' : 'password',
    ...options,
  });
  const byUser = login !== 'service-account';
  const type = { classic: 'classic', forgeops: 'forgeops' }[login] ?? 'cloud';
  const run = (line) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...line.split(' ').filter(Boolean),
        '--type',
        type,
        `http://127.0.0.1:${fake.port}/am`,
        ...(realm ? [realm] : []),
      ],
      {
        cwd: home,
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: byUser ? 'admin' : '',
          FRODO_PASSWORD: byUser ? 'secret' : '',
          FRODO_SA_ID: byUser ? '' : 'test-account',
          FRODO_SA_JWK: byUser ? '' : jwk,
          FRODO_CREDENTIAL: '',
        },
      }
    );
    return { ...result, output: result.stdout + result.stderr };
  };
  const writes = () =>
    readRequests(record)
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  const requests = () => readRequests(record);
  try {
    await use({ run, writes, requests });
  } finally {
    fake.stop();
    removeShellTestHome(home);
  }
}

const agent = (type, _id) => ({ _id, _type: { _id: type, name: type } });
const AGENTS = () => ({
  alpha: {
    IdentityGatewayAgent: [
      agent('IdentityGatewayAgent', 'gateway-a'),
      agent('IdentityGatewayAgent', 'gateway-b'),
    ],
    J2EEAgent: [agent('J2EEAgent', 'java-a'), agent('J2EEAgent', 'java-b')],
    WebAgent: [agent('WebAgent', 'web-a'), agent('WebAgent', 'web-b')],
    // listed with the agents and left alone by a delete of all agents
    SoftwarePublisher: [agent('SoftwarePublisher', 'publisher-a')],
  },
});
const AI_AGENTS = () => [
  { _id: 'ai-a', _type: { _id: 'AIAgent' } },
  { _id: 'ai-b', _type: { _id: 'AIAgent' } },
];
const AUTHZ = () => ({
  alpha: {
    policies: [
      { _id: 'policy-a', applicationName: 'set-a' },
      { _id: 'policy-b', applicationName: 'set-b' },
    ],
    policySets: [{ name: 'set-a' }, { name: 'set-b' }],
    resourceTypes: [
      { uuid: 'type-a', name: 'Type A' },
      { uuid: 'type-b', name: 'Type B' },
    ],
  },
});
const SECRET_STORES = () => ({
  stores: [
    { _id: 'store-a', type: 'KeyStoreSecretStore' },
    { _id: 'store-b', type: 'KeyStoreSecretStore' },
  ],
  mappings: {
    'store-a': [{ secretId: 'am.secret', aliases: ['new', 'old', 'older'] }],
  },
});

/**
 * One command each: the fake, the arguments of the delete of all and of one, the
 * names the dry run of all names, the name the dry run of one names and one the
 * tenant does not hold.
 */
const CASES = [
  {
    command: 'agent delete',
    fake: { agents: AGENTS() },
    one: '-i web-a',
    missing: '-i no-such',
    names: ['gateway-a', 'gateway-b', 'java-a', 'java-b', 'web-a', 'web-b'],
    named: 'web-a',
  },
  {
    command: 'agent gateway delete',
    fake: { agents: AGENTS() },
    one: '-i gateway-a',
    missing: '-i no-such',
    names: ['gateway-a', 'gateway-b'],
    named: 'gateway-a',
  },
  {
    command: 'agent java delete',
    fake: { agents: AGENTS() },
    one: '-i java-a',
    missing: '-i no-such',
    names: ['java-a', 'java-b'],
    named: 'java-a',
  },
  {
    command: 'agent web delete',
    fake: { agents: AGENTS() },
    one: '-i web-a',
    missing: '-i no-such',
    names: ['web-a', 'web-b'],
    named: 'web-a',
  },
  {
    command: 'aiagent delete',
    fake: { login: 'classic', aiAgents: AI_AGENTS() },
    one: '-i ai-a',
    missing: '-i no-such',
    names: ['ai-a', 'ai-b'],
    named: 'ai-a',
  },
  {
    command: 'agent ai delete',
    fake: { login: 'classic', aiAgents: AI_AGENTS() },
    one: '-i ai-a',
    missing: '-i no-such',
    names: ['ai-a', 'ai-b'],
    named: 'ai-a',
  },
  {
    command: 'authz policy delete',
    fake: { authz: AUTHZ() },
    one: '-i policy-a',
    missing: '-i no-such',
    names: ['policy-a', 'policy-b'],
    named: 'policy-a',
  },
  {
    command: 'authz set delete',
    fake: { authz: AUTHZ() },
    one: '-i set-a',
    missing: '-i no-such',
    names: ['set-a', 'set-b', 'policy-a', 'policy-b'],
    named: 'set-a',
  },
  {
    command: 'authz type delete',
    fake: { authz: AUTHZ() },
    one: '-i type-a',
    missing: '-i no-such',
    names: ['type-a', 'type-b'],
    named: 'type-a',
  },
  {
    command: 'idm remote-proxy delete',
    fake: {
      realm: null,
      idmEntities: {
        'external.idm/proxy-a': { _id: 'external.idm/proxy-a' },
        'external.idm/proxy-b': { _id: 'external.idm/proxy-b' },
      },
    },
    one: '-i proxy-a',
    missing: '-i no-such',
    names: ['proxy-a', 'proxy-b'],
    named: 'proxy-a',
  },
  {
    command: 'iga workflow delete',
    fake: {
      igaWorkflows: [
        { id: 'flow-a', status: 'draft', mutable: true },
        { id: 'flow-b', status: 'published', mutable: true },
      ],
    },
    one: '-i flow-a',
    missing: '-i no-such',
    names: ['flow-a', 'flow-b'],
    named: 'flow-a',
  },
  {
    command: 'log key delete',
    fake: {
      login: 'user',
      realm: null,
      logApiKeys: [
        { api_key_id: 'key-a', name: 'first' },
        { api_key_id: 'key-b', name: 'second' },
      ],
      answerRequests: [{ method: 'DELETE', path: '/keys/', body: {} }],
    },
    one: '-i key-a',
    missing: '-i no-such',
    names: ['key-a', 'key-b'],
    named: 'key-a',
  },
  {
    command: 'oauth client delete',
    fake: {
      agents: {
        alpha: {
          OAuth2Client: [
            agent('OAuth2Client', 'client-a'),
            agent('OAuth2Client', 'client-b'),
          ],
        },
      },
    },
    one: '-i client-a',
    missing: '-i no-such',
    names: ['client-a', 'client-b'],
    named: 'client-a',
  },
  {
    command: 'saml delete',
    fake: {
      samlProviders: [
        { location: 'hosted', entityId: 'sp-a', config: {} },
        { location: 'remote', entityId: 'idp-b', config: {} },
      ],
    },
    one: '-i sp-a',
    missing: '-i no-such',
    names: ['sp-a', 'idp-b'],
    named: 'sp-a',
  },
  {
    command: 'secretstore delete',
    fake: {
      login: 'classic',
      secretStores: SECRET_STORES(),
      answerRequests: [
        { method: 'DELETE', path: '/secrets/stores/', body: {} },
      ],
    },
    one: '-i store-a',
    missing: '-i no-such',
    names: ['store-a', 'store-b'],
    named: 'store-a',
  },
];

/** The names of the `Dry run: Deleting <kind>: <name>` lines of an output, sorted. */
const previewed = (output) =>
  [...output.matchAll(/^Dry run: Deleting [^:\n]+: (.+)$/gm)]
    .map((match) => match[1].trim())
    .sort();

/** Whether a request names the object: the name as it is, or in base64 (SAML). */
const names = (request, name) =>
  decodeURIComponent(request).includes(name) ||
  request.includes(Buffer.from(name).toString('base64url'));

describe.each(CASES)('frodo $command', (row) => {
  test('-a -d names what -a -y deletes, and writes nothing', async () => {
    await useFake(row.fake, async ({ run, writes }) => {
      const preview = run(`${row.command} -a -d`);
      expect({ status: preview.status, writes: writes() }).toEqual({
        status: 0,
        writes: [],
      });
      // every object that the delete takes and no other one (a workflow is
      // listed with its status)
      expect(
        previewed(preview.output).map((name) => name.replace(/ \(.*\)$/, ''))
      ).toEqual([...row.names].sort());

      const deletion = run(`${row.command} -a -y`);
      expect(deletion.status).toBe(0);
      const deletes = writes().filter((line) => line.startsWith('DELETE '));
      expect(deletes).toHaveLength(row.names.length);
      for (const name of row.names) {
        expect({
          name,
          deletes: deletes.filter((request) => names(request, name)).length,
        }).toEqual({ name, deletes: 1 });
      }
    });
  });

  test('with one object -d names it and writes nothing', async () => {
    await useFake(row.fake, async ({ run, writes }) => {
      const preview = run(`${row.command} ${row.one} -d`);
      expect({ status: preview.status, writes: writes() }).toEqual({
        status: 0,
        writes: [],
      });
      expect(preview.output).toMatch(
        new RegExp(`Dry run: Deleting [^\\n]*${row.named}`)
      );
      for (const other of row.names.filter((name) => name !== row.named)) {
        // a policy set names the policies that go with it
        if (row.command !== 'authz set delete') {
          expect(preview.output).not.toContain(other);
        }
      }
    });
  });

  test('with an object that the tenant does not hold -d exits 1, also with --allow-failures', async () => {
    await useFake(row.fake, async ({ run, writes }) => {
      for (const extra of ['', ' --allow-failures']) {
        const preview = run(`${row.command} ${row.missing} -d${extra}`);
        expect({ extra, status: preview.status }).toEqual({
          extra,
          status: 1,
        });
      }
      expect(writes()).toEqual([]);
    });
  });

  test('-a without -y or -d is refused before the login, and names --dry-run', async () => {
    await useFake(row.fake, async ({ run, requests }) => {
      const refused = run(`${row.command} -a`);
      expect(refused.status).toBe(1);
      expect(refused.output).toContain('Refusing to delete');
      expect(refused.output).toContain('--dry-run');
      expect(requests()).toEqual([]);
    });
  });
});

describe('frodo secretstore mapping alias delete', () => {
  const fake = () => ({
    login: 'classic',
    secretStores: SECRET_STORES(),
    answerRequests: [
      {
        method: 'GET',
        path: '/secrets/stores/KeyStoreSecretStore/store-a/mappings/am.secret',
        body: { secretId: 'am.secret', aliases: ['new', 'old', 'older'] },
      },
    ],
  });
  const at = '-i store-a -t KeyStoreSecretStore -s am.secret';

  test('--all -d names every alias but the active one, and writes nothing', async () => {
    await useFake(fake(), async ({ run, writes }) => {
      const preview = run(`secretstore mapping alias delete ${at} --all -d`);
      expect({ status: preview.status, writes: writes() }).toEqual({
        status: 0,
        writes: [],
      });
      expect(preview.output).toMatch(/Dry run: Deleting [^\n]*'old'/);
      expect(preview.output).toMatch(/Dry run: Deleting [^\n]*'older'/);
      expect(preview.output).not.toContain("'new'");
    });
  });

  test('-a -d names that alias, and one that is not there exits 1', async () => {
    await useFake(fake(), async ({ run, writes }) => {
      const preview = run(`secretstore mapping alias delete ${at} -a old -d`);
      expect(preview.status).toBe(0);
      expect(preview.output).toMatch(/Dry run: Deleting [^\n]*'old'/);
      const missing = run(`secretstore mapping alias delete ${at} -a gone -d`);
      expect(missing.status).toBe(1);
      expect(writes()).toEqual([]);
    });
  });
});

describe('frodo iga workflow delete, with read only workflows and both versions', () => {
  const fake = () => ({
    igaWorkflows: [
      { id: 'flow-a', status: 'draft', mutable: true },
      { id: 'flow-a', status: 'published', mutable: true },
      { id: 'flow-b', status: 'published', mutable: true },
      { id: 'fixed', status: 'draft', mutable: false },
      { id: 'fixed', status: 'published', mutable: false },
    ],
  });

  test.each([
    ['', ['flow-a/draft', 'flow-a/published', 'flow-b/published']],
    [' --draft-only', ['flow-a/draft']],
    [' -p', ['flow-a/published', 'flow-b/published']],
  ])(
    '-a%s: the dry run names the versions that the delete takes',
    async (only, versions) => {
      await useFake(fake(), async ({ run, writes }) => {
        const preview = run(`iga workflow delete -a -d${only}`);
        expect({ status: preview.status, writes: writes() }).toEqual({
          status: 0,
          writes: [],
        });
        expect(previewed(preview.output)).toEqual(
          versions.map((version) => version.replace(/\/(\w+)$/, ' ($1)'))
        );

        expect(run(`iga workflow delete -a -y${only}`).status).toBe(0);
        expect(
          writes()
            .filter((line) => line.startsWith('DELETE '))
            .map((line) => line.replace(/^.*\/workflow\//, ''))
            .sort()
        ).toEqual(versions);
      });
    }
  );
});

describe('frodo journey prune', () => {
  const fake = () => ({
    journeys: { Login: { kept: 'PasswordCollectorNode' } },
    nodes: {
      'orphan-a': 'PasswordCollectorNode',
      'orphan-b': 'UsernameCollectorNode',
    },
  });

  test('-d names the orphaned nodes that -y deletes, and writes nothing', async () => {
    await useFake(fake(), async ({ run, writes }) => {
      const preview = run('journey prune -d');
      expect({ status: preview.status, writes: writes() }).toEqual({
        status: 0,
        writes: [],
      });
      expect(preview.output).toMatch(/Dry run: Deleting [^\n]*orphan-a/);
      expect(preview.output).toMatch(/Dry run: Deleting [^\n]*orphan-b/);
      expect(preview.output).not.toContain('kept');

      const prune = run('journey prune -y');
      expect(prune.status).toBe(0);
      expect(
        writes().filter((line) => line.startsWith('DELETE '))
      ).toHaveLength(2);
    });
  });

  test('-d refuses the orphaned node that the delete refuses, with the same exit code', async () => {
    const refused = fake();
    // a node whose id is not a plain name is never put into a request
    refused.nodes['orphan/c'] = 'UsernameCollectorNode';
    for (const [extra, status] of [
      ['', 1],
      [' --allow-failures', 0],
    ]) {
      await useFake(refused, async ({ run, writes }) => {
        const preview = run(`journey prune -d${extra}`);
        expect({ status: preview.status, writes: writes() }).toEqual({
          status,
          writes: [],
        });
        expect(previewed(preview.output).join('\n')).not.toContain('orphan/c');
        expect(previewed(preview.output)).toHaveLength(2);
        expect(preview.output).toContain('orphan/c');

        expect(run(`journey prune -y${extra}`).status).toBe(status);
        const deletes = writes().filter((line) => line.startsWith('DELETE '));
        expect(deletes).toHaveLength(2);
        expect(deletes.join('\n')).not.toMatch(/orphan(\/|%2F)c/);
      });
    }
  });

  test('without -y or -d and without a terminal it is refused before the login', async () => {
    await useFake(fake(), async ({ run, requests }) => {
      const refused = run('journey prune');
      expect(refused.status).toBe(1);
      expect(refused.output).toContain('Refusing to delete');
      expect(refused.output).toContain('-y/--yes');
      expect(refused.output).toContain('--dry-run');
      expect(requests()).toEqual([]);
    });
  });
});

describe('a dry run of a list that cannot be read', () => {
  test('exits 1, also with --allow-failures, and deletes nothing', async () => {
    await useFake(
      {
        authz: AUTHZ(),
        failRequests: [{ method: 'GET', path: '/resourcetypes' }],
      },
      async ({ run, writes }) => {
        for (const extra of ['', ' --allow-failures']) {
          expect(run(`authz type delete -a -d${extra}`).status).toBe(1);
        }
        expect(writes()).toEqual([]);
      }
    );
  });
});

// the delete itself, not its dry run: https://github.com/rockcarver/frodo-cli/issues/1829
describe('authz set delete of a set with a policy that cannot be deleted', () => {
  const failRequests = [{ method: 'DELETE', path: '/policies/policy-a' }];

  it.each([
    ['-i set-a', 1],
    ['-i set-a --allow-failures', 0],
    ['-a -y', 1],
    ['-a -y --allow-failures', 0],
  ])(
    '%s sends no delete of the set and exits with %i',
    (flags, status) =>
      useFake({ authz: AUTHZ(), failRequests }, async ({ run, writes }) => {
        const result = run(`authz set delete ${flags}`);

        expect(result.output).toContain('Policy set set-a was not deleted');
        expect(result.status).toBe(status);
        expect(result.output.includes('--allow-failures was given')).toBe(
          status === 0
        );
        expect(writes().filter((w) => /applications\/set-a/.test(w))).toEqual(
          []
        );
      }),
    60000
  );

  it.each(['-i no-such', '-i no-such --allow-failures'])(
    '%s, a set that the tenant does not hold, exits with 1 as its dry run does',
    (flags) =>
      useFake({ authz: AUTHZ() }, async ({ run }) => {
        const preview = run(`authz set delete ${flags} -d`);
        const result = run(`authz set delete ${flags}`);

        expect(preview.status).toBe(1);
        expect(result.status).toBe(1);
        expect(result.output).not.toContain('--allow-failures was given');
      }),
    60000
  );
});
