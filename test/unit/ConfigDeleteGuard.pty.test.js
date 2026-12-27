import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  objectLines,
  stepLines,
  stepNameOfLine,
  stepOfWrite,
  tenantData,
} from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The question of `frodo config delete` on a real terminal against a fake
 * tenant: the plan comes first, then a text to type, the host name of the
 * tenant. Any other text, an empty answer and Escape delete nothing and exit 1,
 * and only the host name lets the delete go ahead. The commands run `dist/`:
 * build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 180000;
const HOST_NAME = '127.0.0.1';
const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: '',
  FRODO_PASSWORD: '',
  FRODO_SA_ID: '',
  FRODO_SA_JWK: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  NO_COLOR: '__FRODO_PTY_DELETE__',
};
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 60000 });
const settle = { type: 'sleep', ms: 500 };
const typeText = (text) => [
  waitFor('Type the host name'),
  settle,
  { type: 'send', text },
  { type: 'key', name: 'enter' },
];
const finish = [
  { type: 'wait_exit', timeoutMs: 120000 },
  { type: 'sleep', ms: 300 },
];

suite(
  'the delete of the whole configuration asks for the host name after it shows the plan',
  () => {
    let home;
    let recordPath;
    let fakeAm;
    let jwk;

    beforeAll(() => {
      ensureFrodoArtifact();
      jwk = JSON.stringify(
        generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
          format: 'jwk',
        })
      );
    });

    beforeEach(() => {
      home = createShellTestHome();
      recordPath = path.join(home, 'requests.jsonl');
    });

    afterEach(() => {
      fakeAm?.stop();
      fakeAm = undefined;
      removeShellTestHome(home);
    });

    /**
     * Runs `frodo config delete --all` on a terminal against the fake tenant and plays `actions`.
     * @param {object[]} actions what the terminal does
     * @param {object} [options] `extra`: more options of the command; `realm`: the realm after the host
     */
    async function run(actions, { extra = [], realm, failRequests } = {}) {
      fakeAm = await startFakeAm({
        recordPath,
        journey: 'service-account',
        ...tenantData({ realms: ['/', 'alpha', 'bravo'] }),
        ...(failRequests ? { failRequests } : {}),
      });
      return runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: {
          ...noCredentials,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
        },
        args: [
          'config',
          'delete',
          '--all',
          ...extra,
          `http://127.0.0.1:${fakeAm.port}/am`,
          ...(realm ? [realm] : []),
          '--type',
          'cloud',
        ],
        actions,
      });
    }

    const writes = () =>
      readRequests(recordPath).filter((request) =>
        ['DELETE', 'PUT', 'PATCH'].includes(request.method)
      );

    test.each([
      ['y', typeText('y')],
      ['yes', typeText('yes')],
      ['a part of the host name', typeText('127.0')],
      ['nothing', typeText('')],
      [
        'Escape',
        [
          waitFor('Type the host name'),
          settle,
          { type: 'key', name: 'escape' },
        ],
      ],
    ])(
      'typing %s deletes nothing and exits 1',
      async (_what, answer) => {
        const result = await run([...answer, ...finish]);
        const plain = result.plainOutput;

        expect(result.exitCode).toBe(1);
        expect(plain).toContain('Delete aborted');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the plan and the warning come before the question, and the question names the host',
      async () => {
        const result = await run([...typeText('n'), ...finish]);
        const plain = result.plainOutput;

        expect(plain).toContain('Plan (nothing is deleted yet):');
        expect(plain).toContain(
          'Whole-configuration delete: 127.0.0.1 (cloud)'
        );
        expect(plain).toContain('INCOMPLETE');
        expect(plain).toContain('cannot be recovered');
        expect(plain.indexOf('Plan (nothing is deleted yet):')).toBeLessThan(
          plain.indexOf('Type the host name')
        );
        expect(plain.indexOf('INCOMPLETE')).toBeLessThan(
          plain.indexOf('Type the host name')
        );
        expect(plain).toContain(
          `Type the host name to delete the configuration in the plan above: ${HOST_NAME}`
        );
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the host name lets the delete go ahead, and the exit code is 0: the ESV variables are deleted and the ESV secrets are left',
      async () => {
        const result = await run([...typeText(HOST_NAME), ...finish]);

        expect(result.exitCode).toBe(0);
        expect(result.plainOutput).not.toContain('Delete aborted');
        const deleted = writes().map((request) => request.url);
        expect(
          deleted.some((url) => url.includes('/environment/variables/var-a'))
        ).toBe(true);
        expect(
          deleted.some((url) => url.includes('/environment/secrets/'))
        ).toBe(false);
        expect(deleted.some((url) => url.includes('/trees/Login'))).toBe(true);
      },
      TIMEOUT
    );

    test(
      'with --include secrets the host name lets the delete go ahead, and the ESV secrets are deleted too',
      async () => {
        const result = await run([...typeText(HOST_NAME), ...finish], {
          extra: ['--include', 'secrets'],
        });

        expect(result.exitCode).toBe(0);
        const deleted = writes().map((request) => request.url);
        for (const secret of ['esv-a', 'esv-b']) {
          expect(
            deleted.some((url) =>
              url.endsWith(`/environment/secrets/${secret}`)
            )
          ).toBe(true);
        }
      },
      TIMEOUT
    );

    /** The invocation editor (--prompt): filter the list down to --include, pick it, type its value, commit, and run. */
    const chooseInclude = (name) => [
      waitFor('Optional options for'),
      settle,
      { type: 'send', text: '--include' },
      settle,
      { type: 'key', name: 'space' },
      waitFor('Value for --include'),
      settle,
      { type: 'send', text: name },
      { type: 'key', name: 'enter' },
      settle,
      { type: 'key', name: 'enter' },
      waitFor('Ready to run'),
      settle,
      { type: 'key', name: 'enter' },
    ];

    test(
      '--include secrets chosen in the invocation editor is a name that the command accepts: the question names the secrets and the delete removes them',
      async () => {
        const result = await run(
          [...chooseInclude('secrets'), ...typeText(HOST_NAME), ...finish],
          { extra: ['--prompt'] }
        );

        expect(result.plainOutput).not.toContain('not a list of names');
        expect(result.plainOutput).toContain(
          'The values of ESV secrets and variables cannot be recovered'
        );
        expect(result.exitCode).toBe(0);
        const deleted = writes().map((request) => request.url);
        for (const secret of ['esv-a', 'esv-b']) {
          expect(
            deleted.some((url) =>
              url.endsWith(`/environment/secrets/${secret}`)
            )
          ).toBe(true);
        }
      },
      TIMEOUT
    );

    test(
      'a name that is typed in the invocation editor and that the option does not take is refused as on the command line: exit 1, nothing is deleted',
      async () => {
        const result = await run([...chooseInclude('bogus'), ...finish], {
          extra: ['--prompt'],
        });

        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain('does not take that name');
        expect(result.plainOutput).not.toContain('bogus--');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    /** The question of the terminal and what is under it, as one line of words: the frame and the line breaks of the box are gone. */
    const questionOf = (plain) =>
      plain
        .slice(plain.indexOf('This permanently deletes'))
        .replace(/[\u2500-\u257f]/g, ' ')
        .replace(/\s+/g, ' ');

    test(
      'the question names the ESV secrets only when they are included: without the name it says what the plan deletes, the variables, and its footer has no --include',
      async () => {
        const result = await run([...typeText('n'), ...finish]);
        const question = questionOf(result.plainOutput);

        expect(question).toContain(
          'The values of ESV variables cannot be recovered from the tenant once they are deleted.'
        );
        expect(question).not.toMatch(/secret/i);
        expect(question).not.toContain('--include');
        expect(question).toMatch(
          /frodo config delete --all --yes http:\/\/127\.0\.0\.1:\d+\/am/
        );
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the question names the ESV secrets when they are included, and its footer is the command with --include secrets, so that a copy deletes what the plan shows',
      async () => {
        const result = await run([...typeText('n'), ...finish], {
          extra: ['--include', 'secrets'],
        });
        const question = questionOf(result.plainOutput);

        expect(question).toContain(
          'The values of ESV secrets and variables cannot be recovered, and an export never holds the values of secrets.'
        );
        expect(question).toMatch(
          /frodo config delete --all --include secrets --yes http:\/\/127\.0\.0\.1:\d+\/am/
        );
        // the plan above the question has the step of the secrets, and no line that says that they are left
        const plan = result.plainOutput.slice(
          0,
          result.plainOutput.indexOf('Type the host name')
        );
        expect(plan).toContain('environment secrets');
        expect(plan).not.toContain('--include secrets adds them');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'with --reset the question names what the run overwrites and the guarded types that were included, and its footer has --reset and every --include, so that a copy does what the plan shows',
      async () => {
        const result = await run([...typeText('n'), ...finish], {
          extra: [
            '--reset',
            '--include',
            'audit',
            '--include',
            'secrets',
            '--include',
            'authn',
          ],
        });
        const question = questionOf(result.plainOutput);

        expect(question).toContain(
          'The guarded types that were included: authn, audit.'
        );
        expect(question).toContain(
          '--reset overwrites these settings objects with their verified default, and what they hold now cannot be recovered from the tenant: cors, authn, kba, ui-config, audit.'
        );
        expect(question).toMatch(
          /frodo config delete --all --reset --include secrets --include audit --include authn --yes http:\/\/127\.0\.0\.1:\d+\/am/
        );
        // the plan above the question: every type has its line, nothing is written, and what no reset touches is named
        const plan = result.plainOutput.slice(
          0,
          result.plainOutput.indexOf('Type the host name')
        );
        expect(plan).toContain('Settings audit: would reset: ');
        expect(plan).toContain('Settings authn (realm alpha): would reset: ');
        expect(plan).toContain(
          'Settings config-metadata: no verified default: kept'
        );
        expect(plan).toContain('custom domains');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'a plan that cannot tell what it has to keep for --reset asks nothing and deletes nothing: exit 1',
      async () => {
        const result = await run(finish, {
          extra: ['--reset', '--include', 'authn'],
          failRequests: [{ method: 'GET', path: '/authenticationtrees/nodes/' }],
        });

        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain('cannot be read');
        expect(result.plainOutput).toContain('Nothing was deleted.');
        expect(result.plainOutput).not.toContain('Type the host name');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'with --reset and no name the question names only what the run overwrites, and its footer has --reset and no --include',
      async () => {
        const result = await run([...typeText('n'), ...finish], {
          extra: ['--reset'],
        });
        const question = questionOf(result.plainOutput);

        expect(question).not.toContain('The guarded types');
        expect(question).toMatch(
          /frodo config delete --all --reset --yes http:\/\/127\.0\.0\.1:\d+\/am/
        );
        expect(question).not.toContain('--include');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '--reset on a terminal goes on with the host name: the CORS filter is reset after the question, and only then',
      async () => {
        const result = await run([...typeText('127.0.0.1'), ...finish], {
          extra: ['--reset'],
        });

        expect(result.exitCode).toBe(0);
        const puts = writes().filter((request) =>
          request.url.endsWith('/openidm/config/servletfilter/cors')
        );
        expect(puts).toHaveLength(1);
        expect(result.plainOutput).toContain('Reset IDM CORS filter');
      },
      TIMEOUT
    );

    test(
      'the plan says in the line of what is never touched that the ESV secrets and the log exporters are left, and what adds them',
      async () => {
        const result = await run([...typeText('n'), ...finish]);
        const plan = result.plainOutput.slice(
          0,
          result.plainOutput.indexOf('Type the host name')
        );

        expect(plan).toContain(
          'the values of ESV secrets (--include secrets adds them)'
        );
        expect(plan).toContain(
          'the log exporters (--include telemetry adds them)'
        );
        expect(plan).not.toContain('environment secrets');
        expect(plan).toContain('Step 27/27 environment variables');
      },
      TIMEOUT
    );

    test(
      'no step leaves its progress line on the screen: a spinner is drawn only inside the step that started it, and nothing is drawn after the summary',
      async () => {
        const result = await run([...finish], { extra: ['--yes'] });
        const plain = result.plainOutput;

        expect(result.exitCode).toBe(0);
        expect(plain).toContain('Summary:');
        const spinner = /Deleting all trusted JWT issuers\.\.\./;
        // the step that shows it draws it, and no other step has it on its screen
        const blocks = plain.split(/^(?=Step \d+\/\d+ )/m).slice(1);
        const drawing = blocks.filter((block) => spinner.test(block));
        expect(drawing.length).toBeGreaterThan(0);
        expect(
          drawing.every((block) =>
            /^Step \d+\/\d+ trusted JWT issuers/.test(block)
          )
        ).toBe(true);
        // and the screen after the summary is the end of the run
        expect(plain.slice(plain.lastIndexOf('Summary:'))).not.toMatch(spinner);
      },
      TIMEOUT
    );

    test(
      'a run with --yes has no plan and no question, so it names the identity it uses before its first step',
      async () => {
        const result = await run([...finish], { extra: ['--yes'] });
        const plain = result.plainOutput;

        expect(result.exitCode).toBe(0);
        expect(plain).not.toContain('Plan (nothing is deleted yet)');
        const identity = plain.indexOf('the identity this run uses');
        expect(identity).toBeGreaterThan(-1);
        expect(identity).toBeLessThan(plain.indexOf('Step 1/'));
        // and it is said once, not again at the end
        expect(plain.match(/the identity this run uses/g)).toHaveLength(1);
      },
      TIMEOUT
    );

    /** What the plan before the question and the run after it announce, in the order they were printed. */
    const planAndRun = (plain) => ({
      plan: stepLines(plain.slice(0, plain.indexOf('Type the host name'))),
      run: stepLines(plain.slice(plain.lastIndexOf('Type the host name'))),
    });

    test.each([
      ['all', [], undefined],
      ['--static', ['--static'], undefined],
      ['--dynamic', ['--dynamic'], undefined],
      ['--global-only', ['--global-only'], undefined],
      ['--realm-only alpha', ['--realm-only'], 'alpha'],
      ['--static --realm-only bravo', ['--static', '--realm-only'], 'bravo'],
      ['--include secrets', ['--include', 'secrets'], undefined],
      [
        '--dynamic --include secrets',
        ['--dynamic', '--include', 'secrets'],
        undefined,
      ],
      [
        '--static --include secrets',
        ['--static', '--include', 'secrets'],
        undefined,
      ],
    ])(
      '%s: the plan before the question is the plan of this run, and the run does what was planned and no more',
      async (_scope, extra, realm) => {
        const result = await run([...typeText(HOST_NAME), ...finish], {
          extra,
          realm,
        });
        const { plan, run: ran } = planAndRun(result.plainOutput);

        expect(result.exitCode).toBe(0);
        expect(plan.length).toBeGreaterThan(0);
        expect(ran).toEqual(plan);
        // the writes after the question belong to the planned steps
        const planned = new Set(plan.map(stepNameOfLine));
        const written = writes().map((request) =>
          stepOfWrite(`${request.method} ${request.url}`)
        );
        expect(written.length).toBeGreaterThan(0);
        expect(written.filter((name) => !planned.has(name))).toEqual([]);
        // the secrets are in the plan, and in the run, when they are included and the scope reaches them
        expect(plan.join('\n').includes('environment secrets')).toBe(
          extra.includes('--include') && !extra.includes('--static')
        );
        if (extra.includes('--static')) {
          expect(plan.join('\n')).not.toMatch(
            /environment secrets|applications/
          );
        }
        if (extra.includes('--dynamic')) {
          expect(plan.join('\n')).not.toMatch(/journeys|scripts/);
        }
        if (extra.includes('--global-only')) {
          expect(plan.join('\n')).not.toContain('(realm');
        }
        if (realm) {
          expect(
            plan.every(
              (line) =>
                !line.includes('(realm') || line.endsWith(`(realm ${realm})`)
            )
          ).toBe(true);
          const other = realm === 'alpha' ? 'bravo' : 'alpha';
          expect(
            readRequests(recordPath).filter((request) =>
              request.url.includes(`/realms/${other}/`)
            )
          ).toEqual([]);
        }
      },
      TIMEOUT
    );

    test(
      'the objects that the plan names before the question are the objects that the run deletes after it, for the steps that select what to delete',
      async () => {
        // one realm: the fake tenant keeps the SAML providers and the AI agents of every realm in one place
        const result = await run([...typeText(HOST_NAME), ...finish], {
          extra: ['--realm-only'],
          realm: 'alpha',
        });
        const plain = result.plainOutput;
        const question = plain.indexOf('Type the host name');
        const plan = objectLines(plain.slice(0, question));
        const ran = objectLines(
          plain.slice(plain.lastIndexOf('Type the host name'))
        );

        expect(result.exitCode).toBe(0);
        // two policies, a policy set, a resource type, a client, an agent, an AI agent, a SAML provider and what is kept
        expect(plan.length).toBeGreaterThanOrEqual(9);
        expect(ran).toEqual(plan);
        expect(plan).toEqual(
          expect.arrayContaining([
            "policy 'pol-a' in realm 'alpha'.",
            "OAuth2 client 'rp-a' in realm 'alpha'.",
            "SAML provider 'urn:example:sp-a' in realm 'alpha'.",
            "circle of trust 'cot-a' in realm 'alpha' (trusted providers: urn:example:sp-a).",
          ])
        );
        // and what was written is what was named
        const deleted = writes().map((request) => request.url);
        expect(deleted.some((url) => url.endsWith('/policies/pol-a'))).toBe(
          true
        );
        expect(deleted.some((url) => url.endsWith('/OAuth2Client/rp-a'))).toBe(
          true
        );
        expect(
          deleted.some((url) => url.endsWith('/circlesoftrust/cot-a'))
        ).toBe(true);
      },
      TIMEOUT
    );

    test(
      'the footer of the question is the command of this run, not the command of the whole tenant',
      async () => {
        const result = await run([...typeText('n'), ...finish], {
          extra: ['--static', '--realm-only'],
          realm: 'alpha',
        });
        const plain = result.plainOutput;

        expect(plain).toMatch(
          /frodo config delete --all --static --realm-only --yes http:\/\/127\.0\.0\.1:\d+\/am alpha/
        );
        expect(plain).not.toMatch(/frodo config delete --all --yes /);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );
  }
);
