import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The delete commands that find the object by an id or a name that is typed (frodo-lib 5.0.0-63, https://github.com/rockcarver/frodo-lib/pull/1221):
 * the REAL CLI of this checkout against a fake AM, through the real library. The fake answers every object of the type for
 * any filter, as a server that matches a name in another case does, so what keeps the other object from being deleted is the
 * comparison of the library. A typed id or name that differs in case from the stored one ends in the "not found" error of the
 * library, exit code 1, and no delete request; the stored spelling still sends the delete.
 *
 * The second part pins the list in MIGRATION.md: the paragraph names these commands and the same commands as the rows, so
 * that a command that is added to or dropped from one of them is seen in the other. `frodo app delete -n` and `frodo authz
 * type delete -n` are in the paragraph and cannot be run here, because the fake has no name filter for applications and
 * resource types; they are named in `NOT_RUN`.
 *
 * Every id and name below is a made-up one. A temporary HOME keeps the run away from real profiles. Skipped on Windows: the CLI
 * binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/**
 * `documented` is the command as MIGRATION.md writes it, `args` what is run (the typed text is added), `typed` the text in
 * another case, `stored` the spelling that the fake holds, `lines` what the error says (each line in stderr), and
 * `quoted` whether the paragraph of MIGRATION.md quotes the last of those lines.
 */
/** An AI agent as the fake serves it: the library takes the type of the agent to delete from the answer. */
const AI_AGENT = {
  _id: 'MyAiAgent',
  _type: { _id: 'AIAgent', name: 'AIAgent', collection: true },
};

const COMMANDS = [
  {
    documented: 'frodo agent web delete -i',
    args: ['agent', 'web', 'delete', '-i'],
    typed: 'mywebagent',
    stored: 'MyWebAgent',
    fake: { agents: { alpha: { WebAgent: [{ _id: 'MyWebAgent' }] } } },
    lines: [
      'Error deleting alpha realm web agent mywebagent',
      "alpha realm web agent 'mywebagent' not found!",
    ],
    quoted: true,
  },
  {
    documented: 'frodo agent java delete -i',
    args: ['agent', 'java', 'delete', '-i'],
    typed: 'myjavaagent',
    stored: 'MyJavaAgent',
    fake: { agents: { alpha: { J2EEAgent: [{ _id: 'MyJavaAgent' }] } } },
    lines: [
      'Error deleting alpha realm java agent myjavaagent',
      "alpha realm java agent 'myjavaagent' not found!",
    ],
  },
  {
    documented: 'frodo agent gateway delete -i',
    args: ['agent', 'gateway', 'delete', '-i'],
    typed: 'mygatewayagent',
    stored: 'MyGatewayAgent',
    fake: {
      agents: { alpha: { IdentityGatewayAgent: [{ _id: 'MyGatewayAgent' }] } },
    },
    lines: [
      'Error deleting alpha realm identity gateway agent mygatewayagent',
      "alpha realm identity gateway agent 'mygatewayagent' not found!",
    ],
  },
  {
    documented: 'frodo aiagent delete -i',
    args: ['aiagent', 'delete', '-i'],
    typed: 'myaiagent',
    stored: 'MyAiAgent',
    fake: { aiAgents: [AI_AGENT] },
    lines: [
      'Error deleting alpha realm AI agent myaiagent',
      "alpha realm AI agent 'myaiagent' not found!",
    ],
  },
  {
    documented: 'frodo agent ai delete -i',
    args: ['agent', 'ai', 'delete', '-i'],
    typed: 'myaiagent',
    stored: 'MyAiAgent',
    fake: { aiAgents: [AI_AGENT] },
    lines: [
      'Error deleting alpha realm AI agent myaiagent',
      "alpha realm AI agent 'myaiagent' not found!",
    ],
  },
  {
    documented: 'frodo saml delete -i',
    args: ['saml', 'delete', '-i'],
    typed: 'urn:matrix:sp',
    stored: 'urn:Matrix:SP',
    fake: {
      samlProviders: [
        {
          location: 'hosted',
          entityId: 'urn:Matrix:SP',
          config: { serviceProvider: {} },
        },
      ],
    },
    lines: [
      'Error deleting alpha realm saml2 provider urn:matrix:sp',
      "No alpha realm provider with entity id 'urn:matrix:sp' found",
    ],
    quoted: true,
  },
  {
    documented: 'frodo script delete -n',
    args: ['script', 'delete', '-n'],
    typed: 'myscript',
    stored: 'MyScript',
    fake: { scripts: ['MyScript'] },
    lines: ['Script with name myscript does not exist.'],
  },
];

/** Named in the paragraph of MIGRATION.md and not run here: the fake answers no name filter for these. */
const NOT_RUN = ['frodo app delete -n', 'frodo authz type delete -n'];

/** Named in the paragraph as not affected. */
const NOT_AFFECTED = ['frodo app delete -i'];

suite('the delete commands that find the object by a typed id or name', () => {
  let home;
  let fakes;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-exact-home-'));
    fakes = [];
  });

  afterEach(() => {
    for (const fake of fakes) fake.stop();
    fs.rmSync(home, { recursive: true, force: true });
  });

  /** Runs the command once against a fake tenant that holds the objects, and answers what it did. */
  async function run({ args, fake: options }, typedText) {
    const record = path.join(home, `requests-${fakes.length}.jsonl`);
    const fake = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      ...options,
    });
    fakes.push(fake);
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          ...args,
          typedText,
          `http://127.0.0.1:${fake.port}/am`,
          '--type',
          'cloud',
        ],
        {
          cwd: home,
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
        }
      );
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
    const methods = readRequests(record).map(({ method }) => method);
    return { ...result, deletes: methods.filter((m) => m === 'DELETE').length };
  }

  describe.each(COMMANDS.map((command) => [command.documented, command]))(
    '%s',
    (_documented, command) => {
      it(
        'with the id or name in another case than the stored one: exit 1, the error of the library, and no delete request',
        async () => {
          const { code, stderr, deletes } = await run(command, command.typed);

          expect(code).toBe(1);
          for (const line of command.lines) expect(stderr).toContain(line);
          expect(deletes).toBe(0);
        },
        TIMEOUT
      );

      it(
        'with the id or name as it is stored: the delete request is sent',
        async () => {
          const { deletes } = await run(command, command.stored);

          expect(deletes).toBeGreaterThan(0);
        },
        TIMEOUT
      );
    }
  );

  describe('the paragraph of MIGRATION.md', () => {
    const migration = fs
      .readFileSync(new URL('../../MIGRATION.md', import.meta.url), 'utf8')
      .replace(/\s+/g, ' ');
    const START =
      '**A `delete` command that finds the object by an id or a name';
    const paragraph = migration.slice(
      migration.indexOf(START),
      migration.indexOf('### Node.js version matrix changes in 5.x')
    );
    /** The part that names the affected commands and the error that a user sees. */
    const affected = paragraph.slice(
      paragraph.indexOf('These commands are affected:'),
      paragraph.indexOf('When more than one object has')
    );

    it('is there', () => {
      expect(migration.indexOf(START)).toBeGreaterThan(-1);
      expect(affected.length).toBeGreaterThan(200);
    });

    it('names the commands of the rows and the two that cannot be run, and no other delete command', () => {
      const named = new Set(
        [...affected.matchAll(/`(frodo [a-z ]+ delete -[in])`/g)].map(
          (match) => match[1]
        )
      );
      for (const command of NOT_AFFECTED) {
        expect(affected).toContain(`\`${command}\` is not affected`);
        named.delete(command);
      }
      expect([...named].sort()).toEqual(
        [...COMMANDS.map(({ documented }) => documented), ...NOT_RUN].sort()
      );
    });

    it.each(
      COMMANDS.filter(({ quoted }) => quoted).map((command) => [
        command.documented,
        command,
      ])
    )('quotes the error that %s prints', (_documented, command) => {
      expect(affected).toContain(command.lines.at(-1));
      expect(affected).toContain(command.lines[0]);
    });
  });
});
