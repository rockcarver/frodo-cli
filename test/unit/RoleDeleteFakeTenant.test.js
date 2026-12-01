import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo role delete`, the real CLI against a fake tenant that records every
 * request, with no terminal (a command that can delete more than the one object
 * it names asks first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md; a command that runs many operations runs them all,
 * then fails if any failed: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; code sets the exit code and returns instead of
 * exiting: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md). The command has no recording: nothing here ran on a tenant, so
 * what a command line reached is what the fake saw.
 *
 * The fake tenant serves and deletes every internal role alike, the built-in
 * ones too, and keeps no rule of its own about which may go. A DELETE of an
 * internal system role in the request log is therefore what the CLI sent, and
 * the tests assert that it sent none. The roles of the custom kind have ids of
 * their own (uuids) that differ from their names, so a command that deleted by
 * the text it was given would send a DELETE for a role that does not exist.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const REFUSED = 'Refusing to delete';

/** The internal system roles of a tenant: the ids that IDM defines when it first starts. */
const SYSTEM_IDS = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];
const systemRoles = (ids = SYSTEM_IDS) =>
  ids.map((_id) => ({
    _id,
    name: _id,
    description: `The built-in role ${_id}`,
    privileges: [],
    condition: null,
    temporalConstraints: [],
  }));

const OPERATORS = {
  _id: 'f2c8a1de-6b3a-4a7e-9d51-0c2b7e8a4d13',
  name: 'zion-operators',
  description: 'Operators of Zion',
  privileges: [
    {
      name: 'zion-users',
      path: 'managed/alpha_user',
      permissions: ['VIEW'],
      actions: [],
      filter: null,
    },
  ],
  condition: null,
  temporalConstraints: [],
};
const AUDITORS = {
  _id: '0a7e5b3c-91d2-4c46-8f1b-7d3e2a9c6b54',
  name: 'zion-auditors',
  description: 'Auditors of Zion, a role that grants no privileges',
  privileges: [],
  condition: null,
  temporalConstraints: [],
};
const NAVIGATORS = {
  _id: '9b4d2e71-3c58-4e0a-a6f9-1e8c5d7b3a20',
  name: 'zion-navigators',
  description: 'Navigators of Zion',
  privileges: [],
  condition: null,
  temporalConstraints: [],
};
const CUSTOM = [OPERATORS, AUDITORS, NAVIGATORS];
const customUrl = (role) => `DELETE /openidm/internal/role/${role._id}`;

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
 * A fake tenant for a group of tests; `tenant.run('role delete -a -d')` runs
 * the built CLI against it with a service account and no terminal (a list of
 * words instead of a line says an empty word too).
 * @param {() => object} options what the fake tenant holds (`startFakeAm`), called for every test, because a delete changes it
 */
function useTenant(options) {
  const tenant = {};
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...options(),
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  tenant.run = (line) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...(Array.isArray(line) ? line : line.split(' ').filter(Boolean)),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        '--type',
        'cloud',
      ],
      {
        cwd: tenant.home,
        input: '',
        encoding: 'utf8',
        env: {
          ...process.env,
          HOME: tenant.home,
          FRODO_CONNECTION_PROFILES_PATH: path.join(
            tenant.home,
            'Connections.json'
          ),
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          NO_COLOR: '1',
          FRODO_HOST: '',
          FRODO_REALM: '',
          FRODO_USERNAME: '',
          FRODO_PASSWORD: '',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          FRODO_CREDENTIAL: '',
        },
      }
    );
    return { ...result, output: result.stdout + result.stderr };
  };
  tenant.requests = () => readRequests(tenant.record);
  /** The requests that change the tenant, as `METHOD url`. */
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  /** The lists of internal roles the command read. */
  tenant.reads = () =>
    tenant
      .requests()
      .filter(
        (request) =>
          request.method === 'GET' &&
          request.url.startsWith('/openidm/internal/role')
      ).length;
  return tenant;
}

const lines = (output) => output.split('\n').map((line) => line.trim());
const sorted = (list) => [...list].sort();

describe('role delete -a', () => {
  const tenant = useTenant(() => ({
    internalRoles: [...systemRoles(), ...CUSTOM.map((role) => ({ ...role }))],
  }));

  test('-a -d: lists the roles it would delete and the system roles it keeps, and sends no write', () => {
    const result = tenant.run('role delete -a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting internal role: zion-operators');
    expect(result.output).toContain('Dry run: Deleting internal role: zion-auditors');
    expect(result.output).toContain('Dry run: Deleting internal role: zion-navigators');
    expect(sorted(lines(result.output).filter((line) => line.startsWith('Keeping')))).toEqual(
      sorted(SYSTEM_IDS.map((id) => `Keeping internal system role: ${id}`))
    );
    // the system roles are not on the list of what would be deleted
    for (const id of SYSTEM_IDS) {
      expect(result.output).not.toContain(`Deleting internal role: ${id}`);
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('-a -y: deletes exactly the roles that are not system roles, the ones with privileges and the ones without, each by its id', () => {
    const result = tenant.run('role delete -a -y');
    expect(result.status).toBe(0);
    expect(sorted(tenant.writes())).toEqual(sorted(CUSTOM.map(customUrl)));
    expect(result.output).toContain('Deleting internal role: zion-operators');
    expect(result.output).toContain('Deleting internal role: zion-auditors');
    // said before and after, so that nobody wonders what happened to the others
    expect(
      lines(result.output).filter((line) => line.startsWith('Keeping'))
    ).toHaveLength(SYSTEM_IDS.length);
  });

  test('-a -y reads both lists once and sends no request for a system role', () => {
    tenant.run('role delete -a -y');
    expect(tenant.reads()).toBe(2);
    expect(tenant.requests().map((request) => request.url).join('\n')).not.toMatch(
      /internal\/role\/(openidm|platform)-/
    );
  });

  test('-a -d with --allow-failures and -a --dry-run behave the same', () => {
    expect(tenant.run('role delete -a --dry-run --allow-failures').status).toBe(0);
    expect(tenant.writes()).toEqual([]);
  });

  test('no terminal and -a without -y or -d: refused before the login, exit 1, nothing requested', () => {
    const result = tenant.run('role delete -a');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain('-y/--yes');
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });

  test('-a with --allow-failures and no -y is refused as well', () => {
    const result = tenant.run('role delete -a --allow-failures');
    expect(result.status).toBe(1);
    expect(tenant.requests()).toEqual([]);
  });
});

describe('role delete -a when a delete fails', () => {
  const tenant = useTenant(() => ({
    internalRoles: [...systemRoles(), ...CUSTOM.map((role) => ({ ...role }))],
    failRequests: [
      { method: 'DELETE', path: `/openidm/internal/role/${AUDITORS._id}` },
    ],
  }));

  test('the other roles are deleted, the summary names the one that failed, exit 1', () => {
    const result = tenant.run('role delete -a -y');
    expect(result.status).toBe(1);
    expect(sorted(tenant.writes())).toEqual(sorted(CUSTOM.map(customUrl)));
    expect(result.output).toContain('1 of 3 internal roles failed');
    expect(result.output).toContain('zion-auditors');
    // the roles that went through are still named as deleted
    expect(result.output).toContain('Deleting internal role: zion-operators');
    expect(result.output).toContain('Deleting internal role: zion-navigators');
  });

  test('--allow-failures keeps the exit code at 0 and still names the failure', () => {
    const result = tenant.run('role delete -a -y --allow-failures');
    expect(result.status).toBe(0);
    expect(result.output).toContain('1 of 3 internal roles failed');
    expect(result.output).toContain('--allow-failures');
  });
});

describe('role delete -a when the roles cannot be read', () => {
  const tenant = useTenant(() => ({
    internalRoles: [...systemRoles(), ...CUSTOM.map((role) => ({ ...role }))],
    failRequests: [{ method: 'GET', path: '/openidm/internal/role' }],
  }));

  test.each([[['role', 'delete', '-a', '-y']], [['role', 'delete', '-a', '-y', '--allow-failures']], [['role', 'delete', '-a', '-d']]])(
    '%j: exit 1, nothing deleted, whatever --allow-failures says',
    (words) => {
      const result = tenant.run(words);
      expect(result.status).toBe(1);
      expect(result.output).toContain('Error reading internal roles');
      expect(tenant.writes()).toEqual([]);
    }
  );
});

describe('role delete -a when there is nothing to delete', () => {
  const tenant = useTenant(() => ({ internalRoles: systemRoles() }));

  test('only system roles: exit 0, "No internal roles found to delete.", the system roles are kept, nothing deleted', () => {
    const result = tenant.run('role delete -a -y');
    expect(result.status).toBe(0);
    expect(result.output).toContain('No internal roles found to delete.');
    expect(
      lines(result.output).filter((line) => line.startsWith('Keeping'))
    ).toHaveLength(SYSTEM_IDS.length);
    expect(tenant.writes()).toEqual([]);
  });

  test('-d shows the same, exit 0', () => {
    const result = tenant.run('role delete -a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('No internal roles found to delete.');
    expect(tenant.writes()).toEqual([]);
  });
});

describe('role delete -a on a tenant without internal roles', () => {
  const tenant = useTenant(() => ({ internalRoles: [] }));

  test('an empty store: exit 0 with the message, no Keeping line, nothing deleted', () => {
    const result = tenant.run('role delete -a -y');
    expect(result.status).toBe(0);
    expect(result.output).toContain('No internal roles found to delete.');
    expect(result.output).not.toContain('Keeping');
    expect(tenant.writes()).toEqual([]);
  });
});

describe('role delete -a on a tenant that has some of the system roles', () => {
  const tenant = useTenant(() => ({
    // a Cloud tenant without openidm-prometheus
    internalRoles: [
      ...systemRoles(SYSTEM_IDS.filter((id) => id !== 'openidm-prometheus')),
      { ...OPERATORS },
    ],
  }));

  test('keeps and names the ones the tenant has, and no others', () => {
    const result = tenant.run('role delete -a -y');
    expect(result.status).toBe(0);
    expect(
      sorted(lines(result.output).filter((line) => line.startsWith('Keeping')))
    ).toEqual(
      sorted(
        SYSTEM_IDS.filter((id) => id !== 'openidm-prometheus').map(
          (id) => `Keeping internal system role: ${id}`
        )
      )
    );
    expect(tenant.writes()).toEqual([customUrl(OPERATORS)]);
  });
});

describe('role delete -i and -n of a role that is not a system role', () => {
  const tenant = useTenant(() => ({
    internalRoles: [...systemRoles(), ...CUSTOM.map((role) => ({ ...role }))],
  }));

  test('-i deletes that role by its id, never asks, and says nothing about the system roles', () => {
    const result = tenant.run(['role', 'delete', '-i', OPERATORS._id]);
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([customUrl(OPERATORS)]);
    expect(result.output).toContain('Deleting internal role: zion-operators');
    expect(result.output).not.toContain('Keeping');
  });

  test('-n deletes the role of that name by the id that the tenant lists, not by the name', () => {
    const result = tenant.run(['role', 'delete', '-n', 'zion-auditors']);
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([customUrl(AUDITORS)]);
  });

  test('-i -d: shows the role and sends no write', () => {
    const result = tenant.run(['role', 'delete', '-i', OPERATORS._id, '-d']);
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting internal role: zion-operators');
    expect(tenant.writes()).toEqual([]);
  });

  test('-n -d: shows the role and sends no write', () => {
    const result = tenant.run(['role', 'delete', '-n', 'zion-navigators', '--dry-run']);
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting internal role: zion-navigators');
    expect(tenant.writes()).toEqual([]);
  });

  test('-i is matched exactly: the name of a role, a part of an id and another case are roles that do not exist', () => {
    for (const typed of ['zion-operators', OPERATORS._id.slice(0, 8), OPERATORS._id.toUpperCase()]) {
      const result = tenant.run(['role', 'delete', '-i', typed]);
      expect(result.status).toBe(1);
      expect(result.output).toContain(`Internal role '${typed}' not found.`);
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('-n is matched exactly: the id of a role, a prefix of a name and another case are roles that do not exist', () => {
    for (const typed of [OPERATORS._id, 'zion-op', 'ZION-OPERATORS']) {
      const result = tenant.run(['role', 'delete', '-n', typed]);
      expect(result.status).toBe(1);
      expect(result.output).toContain(`Internal role '${typed}' not found.`);
    }
    expect(tenant.writes()).toEqual([]);
  });

  test.each([
    ['-i'],
    ['-n'],
  ])('%s of a role that is not there: exit 1, also with -d and with --allow-failures, nothing deleted', (option) => {
    for (const extra of [[], ['-d'], ['--allow-failures'], ['-d', '--allow-failures']]) {
      const result = tenant.run(['role', 'delete', option, 'nope', ...extra]);
      expect(result.status).toBe(1);
      expect(result.output).toContain("Internal role 'nope' not found.");
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('-i and -n with -a, and -i with -n, cannot be combined: exit 1 at parse time, nothing requested', () => {
    for (const words of [
      ['-a', '-i', OPERATORS._id],
      ['-a', '-n', 'zion-operators'],
      ['-i', OPERATORS._id, '-n', 'zion-operators'],
    ]) {
      const result = tenant.run(['role', 'delete', ...words, '-y']);
      expect(result.status).toBe(1);
      expect(result.output).toContain('cannot be used with');
    }
    expect(tenant.requests()).toEqual([]);
  });

  test('no -i, -n or -a: exit 1 before the login (nothing to choose from without a terminal), nothing requested', () => {
    const result = tenant.run(['role', 'delete']);
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });

  test.each([['-i'], ['-n']])(
    '%s with an empty value: exit 1 while the command line is parsed, nothing requested',
    (option) => {
      const result = tenant.run(['role', 'delete', option, '']);
      expect(result.status).toBe(1);
      expect(result.output).toContain('An empty value never selects all objects');
      expect(tenant.requests()).toEqual([]);
    }
  );

  test('-i with a value of blanks: exit 1, nothing deleted', () => {
    const result = tenant.run(['role', 'delete', '-i', '   ']);
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });
});

describe('role delete -i and -n of an internal system role', () => {
  const tenant = useTenant(() => ({
    internalRoles: [...systemRoles(), ...CUSTOM.map((role) => ({ ...role }))],
  }));
  const REFUSAL = (typed) =>
    `Internal role '${typed}' is an internal system role and is not deleted by this command`;

  test.each(SYSTEM_IDS.flatMap((id) => [['-i', id], ['-n', id]]))(
    '%s %s: exit 1 with the refusal, no DELETE',
    (option, id) => {
      const result = tenant.run(['role', 'delete', option, id]);
      expect(result.status).toBe(1);
      expect(result.output).toContain(REFUSAL(id));
      expect(tenant.writes()).toEqual([]);
    }
  );

  test.each([['-i'], ['-n']])(
    '%s of a system role is refused also with -d, with --allow-failures and with -y, and is never forgiven',
    (option) => {
      for (const extra of [
        ['-d'],
        ['--allow-failures'],
        ['-d', '--allow-failures'],
        ['-y'],
        ['-y', '--allow-failures'],
      ]) {
        const result = tenant.run(['role', 'delete', option, 'openidm-admin', ...extra]);
        expect(result.status).toBe(1);
        expect(result.output).toContain(REFUSAL('openidm-admin'));
        // not an item that failed: nothing was attempted, so there is no summary to forgive
        expect(result.output).not.toContain('The exit code stays 0');
      }
      expect(tenant.writes()).toEqual([]);
    }
  );

  test.each([['-i'], ['-n']])(
    '%s of a system role in another case is refused as well, and the refusal names what was typed',
    (option) => {
      const result = tenant.run(['role', 'delete', option, 'OpenIDM-Admin']);
      expect(result.status).toBe(1);
      expect(result.output).toContain(REFUSAL('OpenIDM-Admin'));
      expect(tenant.writes()).toEqual([]);
    }
  );

  test('the refusal is not an error of the library: the system roles are known from their own list', () => {
    const result = tenant.run(['role', 'delete', '-i', 'platform-provisioning']);
    expect(result.output).not.toContain('Use the internal system role functions');
    expect(result.output).not.toContain('Error deleting');
  });
});

describe('role delete -n of a name that more than one role has', () => {
  const tenant = useTenant(() => ({
    internalRoles: [
      ...systemRoles(),
      { ...OPERATORS },
      { ...AUDITORS, _id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'zion-operators' },
    ],
  }));

  test('refuses, names the ids, and deletes nothing, also with -d and --allow-failures', () => {
    for (const extra of [[], ['-d'], ['--allow-failures']]) {
      const result = tenant.run(['role', 'delete', '-n', 'zion-operators', ...extra]);
      expect(result.status).toBe(1);
      expect(result.output).toContain("2 internal roles are named 'zion-operators'");
      expect(result.output).toContain(OPERATORS._id);
      expect(result.output).toContain('aaaaaaaa-0000-4000-8000-000000000001');
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('each of them is deleted by its id', () => {
    const result = tenant.run(['role', 'delete', '-i', 'aaaaaaaa-0000-4000-8000-000000000001']);
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([
      'DELETE /openidm/internal/role/aaaaaaaa-0000-4000-8000-000000000001',
    ]);
  });
});

describe('role delete when a role that is not a system role is named like one', () => {
  const NAMED_LIKE_ADMIN = {
    ...NAVIGATORS,
    name: 'openidm-admin',
    description: 'A custom role that has the name of a built-in role',
  };
  const tenant = useTenant(() => ({
    internalRoles: [...systemRoles(), { ...NAMED_LIKE_ADMIN }],
  }));

  test('-n openidm-admin is refused: the name is the one of a system role, and nothing is deleted', () => {
    const result = tenant.run(['role', 'delete', '-n', 'openidm-admin']);
    expect(result.status).toBe(1);
    expect(result.output).toContain('is an internal system role and is not deleted by this command');
    expect(tenant.writes()).toEqual([]);
  });

  test('-i with the id of that role deletes it, and it alone', () => {
    const result = tenant.run(['role', 'delete', '-i', NAMED_LIKE_ADMIN._id]);
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([customUrl(NAMED_LIKE_ADMIN)]);
  });

  test('-a deletes it and keeps the system roles', () => {
    const result = tenant.run('role delete -a -y');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([customUrl(NAMED_LIKE_ADMIN)]);
  });
});

describe('role delete -i of a role that has no name', () => {
  const tenant = useTenant(() => ({
    internalRoles: [
      ...systemRoles(),
      { _id: 'bbbbbbbb-0000-4000-8000-000000000002', privileges: [] },
    ],
  }));

  test('the line and the plan name it by its id', () => {
    const plan = tenant.run('role delete -a -d');
    expect(plan.output).toContain(
      'Dry run: Deleting internal role: bbbbbbbb-0000-4000-8000-000000000002'
    );
    const result = tenant.run('role delete -a -y');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([
      'DELETE /openidm/internal/role/bbbbbbbb-0000-4000-8000-000000000002',
    ]);
  });
});
