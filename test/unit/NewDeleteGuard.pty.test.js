import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The question of a delete of everything by a command that has no `config
 * delete` leaf of its own name any more, on a real terminal against a fake
 * tenant (a command that can delete more than the one object it names asks
 * first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md): the plan appears BEFORE the question, a "no"
 * deletes nothing and exits 1, the question of a command whose objects belong
 * to the tenant names the host and no realm, and the request log of the fake
 * tenant shows no write. The commands run on a complete command line, so the
 * pass adds no prompt of its own and the only prompt is the question of the
 * command. The commands run `dist/`: build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 120000;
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
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const settle = { type: 'sleep', ms: 500 };
const answerNo = [
  waitFor('Continue\\?'),
  settle,
  { type: 'send', text: 'n' },
  { type: 'key', name: 'enter' },
  { type: 'wait_exit', timeoutMs: 30000 },
  { type: 'sleep', ms: 300 },
];

/**
 * One row per command: what the tenant holds, the command line, a line of the
 * plan, the question, and whether the objects belong to the tenant (the
 * question then names the host and no realm).
 */
const ROWS = [
  {
    args: ['idm', 'locale', 'delete', '-a'],
    heading: true,
    fake: {
      idmEntities: {
        'uilocale/en': { _id: 'uilocale/en' },
        'uilocale/fr': { _id: 'uilocale/fr' },
      },
    },
    plan: ['Dry run: Deleting uilocale: en', 'Dry run: Deleting uilocale: fr'],
    question: 'Delete all locales?',
    warning: 'This permanently deletes all locales from',
    tenantWide: true,
  },
  {
    args: ['idm', 'schedule', 'delete', '-a'],
    heading: true,
    fake: {
      idmEntities: {
        'schedule/zion-cleanup': { _id: 'schedule/zion-cleanup' },
        'schedule/zion-sync': { _id: 'schedule/zion-sync' },
      },
    },
    plan: [
      'Dry run: Deleting schedule: zion-cleanup',
      'Dry run: Deleting schedule: zion-sync',
    ],
    question: 'Delete all schedules?',
    warning: 'This permanently deletes all schedules from',
    tenantWide: true,
  },
  {
    args: ['idm', 'endpoint', 'delete', '-a'],
    heading: true,
    fake: {
      idmEntities: {
        'endpoint/zion-health': { _id: 'endpoint/zion-health' },
        'endpoint/zion-report': { _id: 'endpoint/zion-report' },
        'endpoint/linkedView': { _id: 'endpoint/linkedView' },
      },
    },
    plan: [
      'Dry run: Deleting endpoint: zion-health',
      'Dry run: Deleting endpoint: zion-report',
    ],
    question: 'Delete all custom endpoints?',
    warning: 'This permanently deletes all custom endpoints from',
    tenantWide: true,
  },
  {
    args: ['idm', 'terms-and-conditions', 'delete', '-a'],
    heading: true,
    fake: {
      idmEntities: {
        'selfservice.terms': {
          _id: 'selfservice.terms',
          active: '0.2',
          versions: [{ version: '0.1' }, { version: '0.2' }],
        },
      },
    },
    plan: [
      'Dry run: Deleting terms and conditions version: 0.1',
      'Dry run: Deleting terms and conditions version: 0.2',
    ],
    question: 'Delete all versions of the terms and conditions?',
    warning:
      'This permanently deletes all versions of the terms and conditions from',
    tenantWide: true,
  },
  {
    args: ['service', 'cors', 'delete', '-a'],
    fake: {
      realms: ['alpha', 'bravo'],
      realmServices: {
        realms: {},
        global: [
          {
            _id: 'CorsService',
            singleton: true,
            nextDescendents: ['cors', 'test'].map((id) => ({
              _id: id,
              _type: { _id: 'configuration' },
            })),
          },
        ],
      },
    },
    plan: [
      'Plan: Deleting CORS configuration: cors',
      'Plan: Deleting CORS configuration: test',
    ],
    question: 'Delete all CORS configurations?',
    warning: 'This permanently deletes all CORS configurations from',
    tenantWide: true,
  },
  {
    args: ['log', 'exporter', 'delete', '-a'],
    heading: true,
    fake: {
      telemetry: {
        otlp: [{ id: 'zion-otlp' }],
        splunk: [{ id: 'zion-splunk' }],
      },
    },
    plan: [
      'Dry run: Deleting telemetry exporter: otlp/zion-otlp',
      'Dry run: Deleting telemetry exporter: splunk/zion-splunk',
    ],
    question: 'Delete all telemetry exporters?',
    warning: 'This permanently deletes all telemetry exporters from',
    tenantWide: true,
  },
  {
    args: ['oauth', 'publisher', 'delete', '-a'],
    heading: true,
    fake: {
      realms: ['alpha', 'bravo'],
      agents: {
        alpha: {
          SoftwarePublisher: [
            { _id: 'zion-partner' },
            { _id: 'zion-publisher' },
          ],
          WebAgent: [{ _id: 'zion-web' }],
        },
      },
    },
    plan: [
      'Dry run: Deleting software publisher: alpha/zion-partner',
      'Dry run: Deleting software publisher: alpha/zion-publisher',
    ],
    question: 'Delete all software publishers of the realm?',
    warning:
      'This permanently deletes all software publishers of the realm from',
    // the publishers belong to a realm: the question names it
    tenantWide: false,
  },
  {
    args: ['agent', 'delete', '-a'],
    fake: {
      realms: ['alpha', 'bravo'],
      agents: {
        alpha: {
          WebAgent: [{ _id: 'zion-web' }],
          SoftwarePublisher: [{ _id: 'zion-publisher' }],
        },
      },
    },
    // the note before the question says where the publishers go
    plan: [
      'Software publishers are skipped: delete them with frodo oauth publisher delete.',
    ],
    question: 'Delete all agents except the software publishers?',
    warning:
      'This permanently deletes all agents except the software publishers from',
    tenantWide: false,
  },
];

suite('a delete of everything asks after it shows the plan', () => {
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

  /** Runs the command on a terminal against a fake cloud tenant that holds `options`. */
  async function run(options, args, actions) {
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      ...options,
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
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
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

  test.each(ROWS)(
    '$args: the plan is shown, then the question; n deletes nothing and exits 1',
    async (row) => {
      const result = await run(row.fake, row.args, answerNo);
      const plain = result.plainOutput;
      expect(result.exitCode).toBe(1);
      // the plan says that it is a plan, names what a delete removes, and comes
      // before the question
      if (row.heading) {
        expect(plain).toContain('Plan (nothing is deleted yet):');
        expect(plain.indexOf('Plan (nothing is deleted yet):')).toBeLessThan(
          plain.indexOf(row.plan[0])
        );
      }
      for (const line of row.plan) {
        expect(plain).toContain(line);
        expect(plain.indexOf(line)).toBeLessThan(plain.indexOf(row.question));
      }
      expect(plain).toContain(row.warning);
      if (row.tenantWide) {
        // the objects belong to the tenant: the question names the host and no realm
        expect(plain).toContain(`http://127.0.0.1:${fakeAm.port}/am.`);
        expect(plain).not.toMatch(/\(realm /);
      } else {
        // the objects belong to a realm: the question names it
        expect(plain).toContain(
          `http://127.0.0.1:${fakeAm.port}/am (realm alpha)`
        );
      }
      expect(plain).toContain('Delete aborted.');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );
});
