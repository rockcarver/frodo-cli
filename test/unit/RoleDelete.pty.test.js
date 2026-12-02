import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { answerReady } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo role delete` on a real terminal against a fake tenant (a command that
 * can delete more than the one object it names asks first:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md;
 * an entity named by -i or -n gets its picker from the framework:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md).
 * The plan of a delete of all of them, with the internal system roles it
 * keeps, appears BEFORE the question; a "no" deletes nothing and exits 1; a
 * "yes" deletes exactly the roles that are not system roles; the pickers of -i
 * and -n do not offer a system role. The request log of the fake tenant is the
 * proof of what was deleted, and the fake serves and deletes a system role like
 * any other, so a DELETE of one in the log would be what the CLI sent. The
 * commands run `dist/`: build with `npx tsdown` first.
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
const finish = [
  { type: 'wait_exit', timeoutMs: 30000 },
  { type: 'sleep', ms: 300 },
];
const answer = (letter) => [
  waitFor('Continue\\?'),
  settle,
  { type: 'send', text: letter },
  { type: 'key', name: 'enter' },
  ...finish,
];
/** The last frame a capture holds. */
const lastFrame = (plain) => plain.split('┌ Navigate').pop();
/** The command as the footer of a frame shows it. */
const footer = (frame) => frame.split('└').pop();

const SYSTEM_IDS = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];
const OPERATORS = {
  _id: 'f2c8a1de-6b3a-4a7e-9d51-0c2b7e8a4d13',
  name: 'zion-operators',
  privileges: [{ path: 'managed/alpha_user', permissions: ['VIEW'] }],
};
const AUDITORS = {
  _id: '0a7e5b3c-91d2-4c46-8f1b-7d3e2a9c6b54',
  name: 'zion-auditors',
  privileges: [],
};
const NAVIGATORS = {
  _id: '9b4d2e71-3c58-4e0a-a6f9-1e8c5d7b3a20',
  name: 'zion-navigators',
  privileges: [],
};
const CUSTOM = [OPERATORS, AUDITORS, NAVIGATORS];
const url = (role) => `DELETE /openidm/internal/role/${role._id}`;

suite('role delete on a terminal', () => {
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

  beforeEach(async () => {
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      internalRoles: [
        ...SYSTEM_IDS.map((_id) => ({ _id, name: _id, privileges: [] })),
        ...CUSTOM.map((role) => ({ ...role })),
      ],
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
  });

  /** Runs the command on a terminal against the fake tenant with these actions. */
  const run = (args, actions) =>
    runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
      },
      args: [
        'role',
        'delete',
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        '--type',
        'cloud',
      ],
      actions,
    });
  const writes = () =>
    readRequests(recordPath)
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);

  /** The plan lines that the question of a delete of all of them follows. */
  const PLAN = [
    'Plan (nothing is deleted yet):',
    ...SYSTEM_IDS.map((id) => `Keeping internal system role: ${id}`),
    'Dry run: Deleting internal role: zion-auditors',
    'Dry run: Deleting internal role: zion-navigators',
    'Dry run: Deleting internal role: zion-operators',
  ];
  const QUESTION =
    'Delete all internal roles except the internal system roles?';

  test(
    '-a: the plan with the roles it keeps is shown, then the question; n deletes nothing and exits 1',
    () => {
      const result = run(['-a'], answer('n'));
      const plain = result.plainOutput;
      expect(result.exitCode).toBe(1);
      for (const line of PLAN) {
        expect(plain).toContain(line);
        expect(plain.indexOf(line)).toBeLessThan(plain.indexOf(QUESTION));
      }
      // the heading comes first, so that the lines of a dry run read as a plan
      expect(plain.indexOf(PLAN[0])).toBeLessThan(plain.indexOf(PLAN[1]));
      // the question says that the system roles stay, names the host and no realm
      expect(plain).toContain(
        `This permanently deletes all internal roles except the internal system roles from http://127.0.0.1:${fakeAm.port}/am.`
      );
      expect(plain).not.toMatch(/\(realm /);
      expect(plain).toContain('Delete aborted.');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    '-a: y deletes exactly the roles that are not system roles, and no system role',
    () => {
      const result = run(['-a'], answer('y'));
      expect(result.exitCode).toBe(0);
      expect([...writes()].sort()).toEqual(CUSTOM.map(url).sort());
      expect(result.plainOutput).toContain('Deleting internal role: zion-operators');
    },
    TIMEOUT
  );

  test(
    '-a -d: the plan is the whole output, no question, no write',
    () => {
      const result = run(['-a', '-d'], finish);
      expect(result.exitCode).toBe(0);
      for (const line of PLAN.slice(1)) {
        expect(result.plainOutput).toContain(line);
      }
      expect(result.plainOutput).not.toContain('Continue?');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  /** The pick: choose `-i` or `-n` in the menu, choose a role of the list, and run. */
  const pick = (menuRows, down = 0) => [
    waitFor('Choose what to delete'),
    settle,
    ...Array.from({ length: menuRows }, () => ({ type: 'key', name: 'down' })),
    { type: 'key', name: 'enter' },
    waitFor('Select role to act on'),
    settle,
    { type: 'capture', label: 'picker' },
    ...Array.from({ length: down }, () => ({ type: 'key', name: 'down' })),
    { type: 'key', name: 'enter' },
    waitFor('Ready to run\\?'),
    settle,
    { type: 'capture', label: 'ready' },
    ...answerReady(),
    ...finish,
  ];

  test(
    'the pick of -i offers the roles that are not system roles, and the one chosen is deleted by its id',
    () => {
      // the rows are sorted by name: zion-auditors, zion-navigators, zion-operators
      const result = run([], pick(1, 2));
      const picker = lastFrame(result.captures.picker.plain);
      for (const role of CUSTOM) expect(picker).toContain(role.name);
      for (const id of SYSTEM_IDS) expect(picker).not.toContain(id);
      expect(footer(lastFrame(result.captures.ready.plain))).toContain(
        `--role-id ${OPERATORS._id}`
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([url(OPERATORS)]);
    },
    TIMEOUT
  );

  test(
    'the pick of -n offers the same roles, and the one chosen is deleted by the id the tenant listed, not by its name',
    () => {
      const result = run([], pick(2, 0));
      const picker = lastFrame(result.captures.picker.plain);
      for (const role of CUSTOM) expect(picker).toContain(role.name);
      for (const id of SYSTEM_IDS) expect(picker).not.toContain(id);
      expect(footer(lastFrame(result.captures.ready.plain))).toContain(
        '--role-name zion-auditors'
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([url(AUDITORS)]);
    },
    TIMEOUT
  );

  /**
   * Replaces the tenant by one that holds roles that -n cannot take: a name that
   * two roles have, and a role with an id of its own that is named like a system role.
   */
  const NAMED_LIKE_ADMIN = {
    _id: 'cccccccc-0000-4000-8000-000000000003',
    name: 'openidm-admin',
    privileges: [],
  };
  const TWINS = [
    { _id: 'dddddddd-0000-4000-8000-000000000004', name: 'zion-twin' },
    { _id: 'dddddddd-0000-4000-8000-000000000005', name: 'zion-twin' },
  ];
  const withAwkwardRoles = async () => {
    fakeAm.stop();
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      internalRoles: [
        ...SYSTEM_IDS.map((_id) => ({ _id, name: _id, privileges: [] })),
        { ...OPERATORS },
        { ...AUDITORS },
        { ...NAMED_LIKE_ADMIN },
        ...TWINS.map((role) => ({ ...role })),
      ],
    });
  };

  test(
    'the pick of -n does not offer a name that -n would refuse, so what it offers can be deleted',
    async () => {
      await withAwkwardRoles();
      // the rows are sorted by name: zion-auditors, zion-operators
      const result = run([], pick(2, 1));
      const picker = lastFrame(result.captures.picker.plain);
      expect(picker).toContain('zion-auditors');
      expect(picker).toContain('zion-operators');
      expect(picker).not.toContain('zion-twin');
      expect(picker).not.toContain('openidm-admin');
      expect(footer(lastFrame(result.captures.ready.plain))).toContain(
        '--role-name zion-operators'
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([url(OPERATORS)]);
    },
    TIMEOUT
  );

  test(
    'the pick of -i offers those roles all the same, and a role named like a system role is deleted by its id',
    async () => {
      await withAwkwardRoles();
      // the rows are sorted by name: openidm-admin, zion-auditors, zion-operators, zion-twin, zion-twin
      const result = run([], pick(1, 0));
      const picker = lastFrame(result.captures.picker.plain);
      expect(picker).toContain('openidm-admin');
      expect(picker).toContain('zion-twin');
      expect(footer(lastFrame(result.captures.ready.plain))).toContain(
        `--role-id ${NAMED_LIKE_ADMIN._id}`
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([url(NAMED_LIKE_ADMIN)]);
    },
    TIMEOUT
  );

  test(
    'the pick of -n has nothing to offer when no name can select a role: the run says so and does not say that there is no role',
    async () => {
      // two roles, one name: -n cannot select either, -i takes both
      fakeAm.stop();
      fakeAm = await startFakeAm({
        recordPath,
        journey: 'service-account',
        internalRoles: [
          ...SYSTEM_IDS.map((_id) => ({ _id, name: _id, privileges: [] })),
          ...TWINS.map((role) => ({ ...role })),
        ],
      });
      const result = run([], [
        waitFor('Choose what to delete'),
        settle,
        { type: 'key', name: 'down' },
        { type: 'key', name: 'down' },
        { type: 'key', name: 'enter' },
        waitFor('Ready to run\\?'),
        settle,
        ...answerReady(),
        ...finish,
      ]);
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).toContain(
        'No internal role can be picked. A role is picked by name only if its name is not empty, is not the name of another role and is not the name or id of an internal system role: delete any other role with -i and its id.'
      );
      expect(result.plainOutput).not.toContain('No internal roles found to delete.');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'with -d the pick shows the role and deletes nothing',
    () => {
      const result = run(['-d'], pick(1, 1));
      expect(result.plainOutput).toContain(
        'Dry run: Deleting internal role: zion-navigators'
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a system role typed with -i on a terminal is refused all the same, and nothing is deleted',
    () => {
      const result = run(['-i', 'openidm-admin'], finish);
      expect(result.exitCode).toBe(1);
      expect(result.plainOutput).toContain(
        "Internal role 'openidm-admin' is an internal system role and is not deleted by this command."
      );
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );
});
