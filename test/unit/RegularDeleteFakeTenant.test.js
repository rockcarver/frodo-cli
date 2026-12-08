import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The regular delete commands
 * (they ask first: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md; it runs every operation and then fails if any failed: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; the code sets the exit code: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md), the real CLI against a fake tenant that
 * records every request, with no terminal: what a command line reached is what
 * the fake saw. A dry run (`-d`) and a refusal send no DELETE, a named delete
 * deletes exactly the object it names, a delete of everything deletes exactly
 * what the tenant holds, and a delete in one realm sends no request for another.
 * What the commands do with a mocked operation is in RegularDeleteCommands.test.js.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const launch = path.join(ROOT, 'dist/launch.cjs');
const REFUSED = 'Refusing to delete';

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
 * A fake Cloud tenant for a group of tests; `run('esv secret delete -a -d')`
 * runs the built CLI against it with a service account and no terminal (a list
 * of words instead of a line says an empty word too).
 * @param {object} options what the fake tenant holds (`startFakeAm`)
 * @param {{ realm?: string, classic?: boolean }} [config] the realm operand of the command line (none for a command that has no realm), and whether the tenant is a classic deployment (a user name and a password, `-m classic`) instead of a Cloud tenant (a service account)
 */
function useTenant(options, { realm, classic = false } = {}) {
  const tenant = {};
  // a tenant of its own for every test: a delete changes what it holds
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: classic ? 'password' : 'service-account',
      ...options,
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  tenant.run = (line, { stdin = '' } = {}) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...(Array.isArray(line) ? line : line.split(' ').filter(Boolean)),
        ...(classic ? ['-m', 'classic'] : []),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        ...(realm ? [realm] : []),
        ...(classic ? [] : ['--type', 'cloud']),
      ],
      {
        cwd: tenant.home,
        input: stdin,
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
          FRODO_USERNAME: classic ? 'admin' : '',
          FRODO_PASSWORD: classic ? 'secret' : '',
          FRODO_SA_ID: classic ? '' : 'test-account',
          FRODO_SA_JWK: classic ? '' : jwk,
          FRODO_CREDENTIAL: '',
        },
      }
    );
    return { ...result, output: result.stdout + result.stderr };
  };
  tenant.requests = () => readRequests(tenant.record);
  tenant.urls = (method) =>
    tenant
      .requests()
      .filter((request) => !method || request.method === method)
      .map((request) => request.url);
  /** Requests that change the tenant. */
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  /** True once the command has logged in. */
  tenant.loggedIn = () =>
    tenant.requests().some((request) => request.url.includes('/access_token'));
  return tenant;
}

describe('esv secret delete', () => {
  const tenant = useTenant({ secrets: ['esv-a', 'esv-b'] });

  test('-a -d lists the secrets, names them, deletes none and exits 0', () => {
    const result = tenant.run('esv secret delete -a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting secret: esv-a');
    expect(result.output).toContain('Dry run: Deleting secret: esv-b');
    expect(tenant.urls('GET')).toContain('/environment/secrets');
    expect(tenant.writes()).toEqual([]);
  });

  test('-i esv-a -d names that secret, deletes none and exits 0', () => {
    const result = tenant.run('esv secret delete -i esv-a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting secret: esv-a');
    expect(result.output).not.toContain('esv-b');
    expect(tenant.writes()).toEqual([]);
  });

  test('-i missing -d exits 1, also with --allow-failures, and deletes none', () => {
    for (const extra of ['', ' --allow-failures']) {
      const result = tenant.run(`esv secret delete -i missing -d${extra}`);
      expect(result.status).toBe(1);
      expect(result.output).toContain("Secret 'missing' not found.");
      expect(tenant.writes()).toEqual([]);
    }
  });

  test('-a without -y or -d is refused before the login, and names --dry-run', () => {
    const result = tenant.run('esv secret delete -a');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });

  test('-a -y deletes exactly the listed secrets', () => {
    const result = tenant.run('esv secret delete -a -y');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([
      'DELETE /environment/secrets/esv-a',
      'DELETE /environment/secrets/esv-b',
    ]);
  });

  test('-i esv-b deletes that secret and no other, without reading the list', () => {
    const result = tenant.run('esv secret delete -i esv-b');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual(['DELETE /environment/secrets/esv-b']);
    expect(tenant.urls('GET')).not.toContain('/environment/secrets');
  });

  test("-i of blanks is refused by the check of the selectors of every command, before the login: it is never 'all', and nothing is written", () => {
    const result = tenant.run(['esv', 'secret', 'delete', '-i', '  ', '-d']);
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "error: option '-i, --secret-id <secret-id>' argument is invalid."
    );
    expect(tenant.writes()).toEqual([]);
    expect(tenant.requests()).toEqual([]);
  });

  test("-i '' is refused before the login, with the one message that says why and names -a", () => {
    const result = tenant.run(['esv', 'secret', 'delete', '-i', '']);
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'The value must not be empty or blank: an empty value never selects all objects, so use -a to select all.'
    );
    expect(tenant.requests()).toEqual([]);
  });
});

// the ids that the tenant lists are put into the path of a delete as they are, so a listed id that is not a plain name is
// a failed item of the run: named, counted, not sent, while the plain ids are deleted (the same in the plan and in the run)
describe.each([
  [
    'esv secret delete',
    'secret',
    'Secret',
    'secrets',
    '/environment/secrets/',
    'secrets',
  ],
  [
    'esv variable delete',
    'variable',
    'Variable',
    'variables',
    '/environment/variables/',
    'variables',
  ],
])(
  '%s -a, when the tenant lists an id that is not a plain name',
  (command, noun, subject, plural, route, listed) => {
    const tenant = useTenant({
      [listed]: ['esv-a', 'esv-a?b', 'esv-a;c', 'esv-b'],
    });

    test('the plan names the id and fails, sends no delete, and plans the plain ids', () => {
      const plan = tenant.run(`${command} -a -d`);

      expect(plan.status).toBe(1);
      expect(plan.output).toContain(
        `${subject} 'esv-a?b' is listed with an id that is not a plain name`
      );
      expect(plan.output).toContain(
        `${subject} 'esv-a;c' is listed with an id that is not a plain name`
      );
      expect(plan.output).toContain(`Dry run: Deleting ${noun}: esv-a`);
      expect(plan.output).toContain(`Dry run: Deleting ${noun}: esv-b`);
      expect(plan.output).not.toContain(`Dry run: Deleting ${noun}: esv-a?b`);
      expect(plan.output).not.toContain(`Dry run: Deleting ${noun}: esv-a;c`);
      expect(plan.output).toMatch(new RegExp(`2 of \\d+ ${plural} failed`));
      expect(plan.output).toContain(
        `  - ${noun} esv-a?b: its id is not a plain name`
      );
      expect(plan.output).toContain(
        `  - ${noun} esv-a;c: its id is not a plain name`
      );
      expect(tenant.writes()).toEqual([]);
    });

    test('the run names the same ids, exits 1, deletes the plain ids and sends nothing for the others', () => {
      const run = tenant.run(`${command} -a -y`);

      expect(run.status).toBe(1);
      expect(run.output).toContain(
        `${subject} 'esv-a?b' is listed with an id that is not a plain name`
      );
      expect(run.output).toContain(
        `${subject} 'esv-a;c' is listed with an id that is not a plain name`
      );
      expect(run.output).toContain(
        `  - ${noun} esv-a?b: its id is not a plain name`
      );
      expect(run.output).toContain(
        `  - ${noun} esv-a;c: its id is not a plain name`
      );
      expect(run.output).toMatch(new RegExp(`2 of 4 ${plural} failed`));
      expect(tenant.writes()).toEqual([
        `DELETE ${route}esv-a`,
        `DELETE ${route}esv-b`,
      ]);
    });

    test('--allow-failures reports the ids and exits 0, with the same deletes', () => {
      const run = tenant.run(`${command} -a -y --allow-failures`);

      expect(run.status).toBe(0);
      expect(run.output).toContain(
        `${subject} 'esv-a?b' is listed with an id that is not a plain name`
      );
      expect(tenant.writes()).toEqual([
        `DELETE ${route}esv-a`,
        `DELETE ${route}esv-b`,
      ]);
    });
  }
);

describe('email template delete', () => {
  const entity = (id) => ({ _id: `emailTemplate/${id}`, enabled: true });
  const tenant = useTenant(
    {
      idmEntities: {
        'emailTemplate/welcome': entity('welcome'),
        'emailTemplate/resetPassword': entity('resetPassword'),
      },
    },
    { realm: 'alpha' }
  );

  test('-a -d lists the templates, names them, deletes none and exits 0', () => {
    const result = tenant.run('email template delete -a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting emailTemplate: welcome');
    expect(result.output).toContain(
      'Dry run: Deleting emailTemplate: resetPassword'
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('-i welcome -d names that template only and deletes none', () => {
    const result = tenant.run('email template delete -i welcome -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Dry run: Deleting emailTemplate: welcome');
    expect(result.output).not.toContain('resetPassword');
    expect(tenant.writes()).toEqual([]);
  });

  test('-i missing exits 1 with and without -d, also with --allow-failures, and deletes none', () => {
    for (const extra of ['', ' -d', ' -d --allow-failures']) {
      const result = tenant.run(`email template delete -i missing${extra}`);
      expect(result.status).toBe(1);
      expect(result.output).toContain("Email template 'missing' not found.");
      expect(tenant.writes()).toEqual([]);
    }
  });

  test('-a without -y or -d is refused before the login, and names --dry-run', () => {
    const result = tenant.run('email template delete -a');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });

  test('-a -y deletes every template, and only the templates', () => {
    const result = tenant.run('email template delete -a -y');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([
      'DELETE /openidm/config/emailTemplate/welcome',
      'DELETE /openidm/config/emailTemplate/resetPassword',
    ]);
  });

  test('-i welcome deletes that template and no other', () => {
    const result = tenant.run('email template delete -i welcome');
    expect(result.status).toBe(0);
    expect(result.output).toContain('Deleting emailTemplate: welcome');
    expect(tenant.writes()).toEqual([
      'DELETE /openidm/config/emailTemplate/welcome',
    ]);
  });
});

describe('email template delete when a delete fails', () => {
  const failing = [{ method: 'DELETE', path: 'emailTemplate/resetPassword' }];
  const tenant = useTenant(
    {
      failRequests: failing,
      idmEntities: {
        'emailTemplate/welcome': { _id: 'emailTemplate/welcome' },
        'emailTemplate/resetPassword': { _id: 'emailTemplate/resetPassword' },
      },
    },
    { realm: 'alpha' }
  );

  test('-a -y tries both, summarises and exits 1; --allow-failures exits 0', () => {
    const failed = tenant.run('email template delete -a -y');
    expect(failed.status).toBe(1);
    expect(tenant.writes()).toEqual([
      'DELETE /openidm/config/emailTemplate/welcome',
      'DELETE /openidm/config/emailTemplate/resetPassword',
    ]);
    fs.writeFileSync(tenant.record, '');
    const forgiven = tenant.run('email template delete -a -y --allow-failures');
    expect(forgiven.status).toBe(0);
    expect(forgiven.output).toContain('resetPassword');
  });

  test('-d never fails because of a delete that would fail: it sends none', () => {
    const result = tenant.run('email template delete -a -d');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
  });
});

describe('theme delete', () => {
  const themeRealm = (realms) => ({
    'ui/themerealm': { _id: 'ui/themerealm', realm: realms },
  });
  const theme = (_id, name) => ({ _id, name, isDefault: false });
  const two = {
    alpha: [theme('t1', 'Zion'), theme('t2', 'Matrix')],
    bravo: [theme('t3', 'Bravo One')],
  };
  /** The themes of each realm that a PUT left. */
  const stored = (tenant) =>
    JSON.parse(
      tenant
        .requests()
        .filter((request) => request.method === 'PUT')
        .pop().body
    ).realm;

  describe('with themes in two realms', () => {
    const tenant = useTenant(
      { idmEntities: themeRealm(two) },
      { realm: 'alpha' }
    );

    test('-a -d names the themes of the realm and writes nothing', () => {
      const result = tenant.run('theme delete -a -d');
      expect(result.status).toBe(0);
      expect(result.output).toContain(
        "Dry run: Deleting theme 'Zion' in realm 'alpha'"
      );
      expect(result.output).toContain(
        "Dry run: Deleting theme 'Matrix' in realm 'alpha'"
      );
      expect(result.output).not.toContain('Bravo One');
      expect(tenant.writes()).toEqual([]);
    });

    test('-n and -i with -d name that theme and write nothing', () => {
      for (const [select, name] of [
        ['-n Zion', 'Zion'],
        ['-i t2', 'Matrix'],
      ]) {
        const result = tenant.run(`theme delete ${select} -d`);
        expect(result.status).toBe(0);
        expect(result.output).toContain(
          `Dry run: Deleting theme '${name}' in realm 'alpha'`
        );
      }
      expect(tenant.writes()).toEqual([]);
    });

    test('a theme that is not there fails -d, also with --allow-failures, and writes nothing', () => {
      for (const select of ['-n Nope', '-i nope']) {
        for (const extra of ['', ' --allow-failures']) {
          const result = tenant.run(`theme delete ${select} -d${extra}`);
          expect(result.status).toBe(1);
        }
      }
      expect(tenant.writes()).toEqual([]);
    });

    test('-a -y in alpha leaves the themes of bravo', () => {
      const result = tenant.run('theme delete -a -y');
      expect(result.status).toBe(0);
      expect(tenant.writes()).toEqual(['PUT /openidm/config/ui/themerealm']);
      // the one write holds bravo as it was; alpha has none left
      expect(stored(tenant).bravo).toEqual(two.bravo);
      expect(stored(tenant).alpha ?? []).toEqual([]);
    });

    test('-a without -y or -d is refused before the login, and names --dry-run', () => {
      const result = tenant.run('theme delete -a');
      expect(result.status).toBe(1);
      expect(result.output).toContain(REFUSED);
      expect(result.output).toContain('--dry-run');
      expect(tenant.requests()).toEqual([]);
    });
  });

  describe('with no themes in the realm', () => {
    const tenant = useTenant(
      { idmEntities: themeRealm({ bravo: two.bravo }) },
      { realm: 'alpha' }
    );

    test('-a -y says so, writes nothing and exits 0', () => {
      const result = tenant.run('theme delete -a -y');
      expect(result.status).toBe(0);
      expect(result.output).toContain(
        "No themes found to delete in realm 'alpha'"
      );
      expect(tenant.writes()).toEqual([]);
    });

    test('-a -d says so and exits 0', () => {
      const result = tenant.run('theme delete -a -d');
      expect(result.status).toBe(0);
      expect(result.output).toContain(
        "No themes found to delete in realm 'alpha'"
      );
    });
  });

  describe('when the write fails', () => {
    const tenant = useTenant(
      {
        idmEntities: themeRealm(two),
        failRequests: [{ method: 'PUT', path: 'ui/themerealm' }],
      },
      { realm: 'alpha' }
    );

    test('-a -y exits 1 with one summary, and --allow-failures exits 0', () => {
      const failed = tenant.run('theme delete -a -y');
      expect(failed.status).toBe(1);
      expect(failed.output).toContain('1 of 1 realm failed');
      const forgiven = tenant.run('theme delete -a -y --allow-failures');
      expect(forgiven.status).toBe(0);
      expect(forgiven.output).toContain('--allow-failures');
    });

    test('-a -d sends no write, so it cannot fail because of one', () => {
      const result = tenant.run('theme delete -a -d');
      expect(result.status).toBe(0);
      expect(tenant.writes()).toEqual([]);
    });
  });
});

describe('script delete', () => {
  const scripts = [
    { name: 'Zion Login', _id: 'z-1' },
    { name: 'Zion Groovy Helper', language: 'GROOVY', _id: 'z-2' },
    {
      name: 'Matrix Check',
      context: 'AUTHENTICATION_TREE_DECISION_NODE',
      _id: 'm-1',
    },
    { name: 'Built In', default: true, _id: 'd-1' },
  ];
  const deletes = (tenant) => tenant.writes();

  describe('against a realm with scripts', () => {
    const tenant = useTenant({ scriptStore: scripts }, { realm: 'alpha' });

    test('-a -d lists every non-default script in any language, with the counts, and deletes none', () => {
      const result = tenant.run('script delete -a -d');
      expect(result.status).toBe(0);
      expect(result.output).toContain(
        'Dry run: Deleting script Zion Login (z-1)'
      );
      expect(result.output).toContain('Zion Groovy Helper (z-2)');
      expect(result.output).toContain('Matrix Check (m-1)');
      expect(result.output).not.toContain('Built In');
      expect(result.output).toContain('Scripts Deletion Summary by Type');
      expect(deletes(tenant)).toEqual([]);
    });

    test('-a -d -p Zion lists only the scripts with that prefix (the Groovy one too)', () => {
      const result = tenant.run('script delete -a -d -p Zion');
      expect(result.status).toBe(0);
      expect(result.output).toContain('Zion Login');
      expect(result.output).toContain('Zion Groovy Helper');
      expect(result.output).not.toContain('Matrix Check');
      expect(deletes(tenant)).toEqual([]);
    });

    test('-a -p Zion -y deletes exactly those scripts', () => {
      const result = tenant.run('script delete -a -p Zion -y');
      expect(result.status).toBe(0);
      expect(deletes(tenant).sort()).toEqual([
        expect.stringContaining('DELETE'),
        expect.stringContaining('DELETE'),
      ]);
      expect(deletes(tenant).join('\n')).toContain('/scripts/z-1');
      expect(deletes(tenant).join('\n')).toContain('/scripts/z-2');
      expect(deletes(tenant).join('\n')).not.toContain('m-1');
      expect(deletes(tenant).join('\n')).not.toContain('d-1');
    });

    test('-a --language groovy -d lists the Groovy scripts only', () => {
      const result = tenant.run('script delete -a -d --language groovy');
      expect(result.output).toContain('Zion Groovy Helper');
      expect(result.output).not.toContain('Zion Login');
    });

    test('-n and -i with -d name that script, deletes none; a miss and a default script exit 1', () => {
      const byName = tenant.run([
        'script',
        'delete',
        '-n',
        'Matrix Check',
        '-d',
      ]);
      expect(byName.status).toBe(0);
      expect(byName.output).toContain(
        'Dry run: Deleting script Matrix Check (m-1)'
      );
      const byId = tenant.run('script delete -i z-1 -d');
      expect(byId.status).toBe(0);
      expect(byId.output).toContain('Zion Login');
      for (const line of [
        '-n Nope -d',
        '-n Nope -d --allow-failures',
        '-i nope -d',
        '-i d-1 -d',
      ]) {
        expect(tenant.run(`script delete ${line}`).status).toBe(1);
      }
      expect(deletes(tenant)).toEqual([]);
    });

    test('-p without -a, and -p with -i or -n, are rejected before the login', () => {
      for (const line of ['-p Zion', '-p Zion -i z-1', '-p Zion -n x -y']) {
        const result = tenant.run(`script delete ${line}`);
        expect(result.status).toBe(1);
        expect(tenant.requests()).toEqual([]);
      }
    });

    test('-p with an empty value is refused', () => {
      const result = tenant.run(['script', 'delete', '-a', '-p', '', '-y']);
      expect(result.status).toBe(1);
      expect(result.output).toContain(
        'An empty value never selects all objects'
      );
      expect(tenant.requests()).toEqual([]);
    });

    test('-a without -y or -d is refused before the login, and names --dry-run', () => {
      const result = tenant.run('script delete -a');
      expect(result.status).toBe(1);
      expect(result.output).toContain(REFUSED);
      expect(result.output).toContain('--dry-run');
      expect(tenant.requests()).toEqual([]);
    });
  });

  // The delete by name of the library deletes the script whose name is exactly the typed
  // one (from library 5.0.0-63 on, library pull request 1221); before, it deleted the
  // first script that the lookup answered, and the lookup of a server matches either case.
  describe('on a library whose delete by name is exact', () => {
    const tenant = useTenant(
      {
        scriptStore: [
          { name: 'Zion', _id: 'z-upper' },
          { name: 'zion', _id: 'z-lower' },
        ],
      },
      { realm: 'alpha' }
    );

    test('-n zion deletes the script named zion and not the one named Zion', () => {
      const result = tenant.run(['script', 'delete', '-n', 'zion']);
      expect(result.status).toBe(0);
      expect(tenant.writes()).toEqual([
        expect.stringContaining('/scripts/z-lower'),
      ]);
    });
  });

  describe('a realm other than the selected one', () => {
    const tenant = useTenant({ scriptStore: scripts }, { realm: 'alpha' });

    test('gets no request, in the dry run and in the delete', () => {
      tenant.run('script delete -a -d');
      tenant.run('script delete -a -p Zion -y');
      tenant.run(['script', 'delete', '-n', 'Matrix Check', '-d']);
      const urls = tenant.urls();
      expect(urls.some((url) => url.includes('/scripts'))).toBe(true);
      expect(urls.filter((url) => /bravo/.test(url))).toEqual([]);
    });
  });
});

describe('secretstore mapping delete', () => {
  const TYPE = 'GoogleSecretManagerSecretStoreProvider';
  const stores = {
    stores: [
      { _id: 'ESV', type: TYPE },
      { _id: 'ESV2', type: TYPE },
    ],
    mappings: {
      ESV: [
        { secretId: 'am.a', aliases: ['a1'] },
        { secretId: 'am.b', aliases: ['b1'] },
      ],
      ESV2: [{ secretId: 'am.other', aliases: ['o1'] }],
    },
  };
  const tenant = useTenant({ secretStores: stores }, { realm: 'alpha' });

  test('-i ESV -a -d names the mappings of that store only and deletes none', () => {
    const result = tenant.run('secretstore mapping delete -i ESV -a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain(
      "Dry run: Deleting secret store mapping 'am.a' from secret store 'ESV'"
    );
    expect(result.output).toContain("'am.b'");
    expect(result.output).not.toContain('am.other');
    expect(tenant.writes()).toEqual([]);
    // the plan reads the mappings of the store that was named and no other
    expect(tenant.urls().filter((url) => url.includes('/ESV2'))).toEqual([]);
  });

  test('-i ESV -s am.a -d names that mapping and deletes none', () => {
    const result = tenant.run('secretstore mapping delete -i ESV -s am.a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain("'am.a'");
    expect(result.output).not.toContain("'am.b'");
    expect(tenant.writes()).toEqual([]);
  });

  test('a mapping that the store does not have fails -d, also with --allow-failures', () => {
    for (const extra of ['', ' --allow-failures']) {
      const result = tenant.run(
        `secretstore mapping delete -i ESV -s am.other -d${extra}`
      );
      expect(result.status).toBe(1);
      expect(result.output).toContain(
        "'am.other' not found in secret store 'ESV'"
      );
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('-i ESV -a -y deletes the mappings of that store and no other', () => {
    const result = tenant.run('secretstore mapping delete -i ESV -a -y');
    expect(result.status).toBe(0);
    const writes = tenant.writes().join('\n');
    expect(writes).toContain('/ESV/mappings/am.a');
    expect(writes).toContain('/ESV/mappings/am.b');
    expect(writes).not.toContain('ESV2');
    expect(tenant.writes()).toHaveLength(2);
  });

  test('-i ESV -s am.a deletes that mapping and no other', () => {
    const result = tenant.run('secretstore mapping delete -i ESV -s am.a');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toHaveLength(1);
    expect(tenant.writes()[0]).toContain('/ESV/mappings/am.a');
  });

  test('-i ESV -a without -y or -d is refused before the login, and names --dry-run', () => {
    const result = tenant.run('secretstore mapping delete -i ESV -a');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });

  test('a type without mappings is refused and sends nothing', () => {
    const result = tenant.run(
      'secretstore mapping delete -i ESV -t FileSystemSecretStore -a -d'
    );
    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });
});

describe('service delete', () => {
  const realmServices = {
    realms: {
      alpha: [
        { _id: 'baseurl' },
        { _id: 'DataStoreService' },
        { _id: 'email' },
      ],
      bravo: [{ _id: 'baseurl' }, { _id: 'bravoOnly' }],
    },
    global: [{ _id: 'CorsService' }, { _id: 'audit' }],
  };
  // the realm list is served, so that a delete that is not given the one realm reaches bravo too
  const tenant = useTenant(
    { realmServices, realms: ['alpha', 'bravo'] },
    { realm: 'alpha' }
  );
  const deletedIds = () =>
    tenant.writes().map((write) => write.split('/services/')[1].split('/')[0]);
  const bravoRequests = () => tenant.urls().filter((url) => /bravo/.test(url));

  test('-a -d names the services of the realm, says what stays, deletes none and sends nothing for another realm', () => {
    const result = tenant.run('service delete -a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain('baseurl');
    expect(result.output).toContain('email');
    expect(result.output).not.toContain('bravoOnly');
    expect(result.output).toContain('DataStoreService is never deleted');
    expect(tenant.writes()).toEqual([]);
    expect(bravoRequests()).toEqual([]);
  });

  test('-a -y deletes the services of the realm except DataStoreService, and none of another realm', () => {
    const result = tenant.run('service delete -a -y');
    expect(result.status).toBe(0);
    expect(deletedIds().sort()).toEqual(['baseurl', 'email']);
    expect(bravoRequests()).toEqual([]);
  });

  test('-i baseurl -d names that service and deletes none; one that is not there exits 1, also with --allow-failures', () => {
    const named = tenant.run('service delete -i baseurl -d');
    expect(named.status).toBe(0);
    expect(named.output).toContain(
      "Dry run: Deleting service 'baseurl' in realm 'alpha'"
    );
    for (const extra of ['', ' --allow-failures']) {
      const missing = tenant.run(`service delete -i nope -d${extra}`);
      expect(missing.status).toBe(1);
      expect(missing.output).toContain(
        "Service 'nope' not found in realm 'alpha'"
      );
    }
    expect(tenant.writes()).toEqual([]);
    expect(bravoRequests()).toEqual([]);
  });

  test('-i email deletes that service and no other, in that realm only', () => {
    const result = tenant.run('service delete -i email');
    expect(result.status).toBe(0);
    expect(deletedIds()).toEqual(['email']);
    expect(bravoRequests()).toEqual([]);
  });

  test('-g -a -d lists the global services and deletes none', () => {
    const result = tenant.run('service delete -g -a -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain(
      "Dry run: Deleting global service 'CorsService'"
    );
    expect(result.output).toContain("'audit'");
    expect(tenant.writes()).toEqual([]);
    expect(tenant.urls().some((url) => url.includes('/global-config/'))).toBe(
      true
    );
    expect(
      tenant.urls().some((url) => url.includes('/realms/root/realms/'))
    ).toBe(false);
  });

  test('-g -i audit -d names that global service; a missing one exits 1', () => {
    expect(tenant.run('service delete -g -i audit -d').status).toBe(0);
    const missing = tenant.run('service delete -g -i nope -d');
    expect(missing.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
  });

  test('-a without -y or -d is refused before the login, and names --dry-run', () => {
    const result = tenant.run('service delete -a');
    expect(result.status).toBe(1);
    expect(result.output).toContain(REFUSED);
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });
});

/**
 * The root realm (/) of a Cloud tenant: a delete and its dry run take the same
 * decision about it. The delete code of the configuration types skips that realm, so
 * the delete commands of themes, scripts and services say so, send no request
 * for it and exit 0, whether they delete or only preview.
 */
const ROOT_SKIPPED = 'The root realm (/) is skipped on a Cloud tenant.';
/** What the delete commands find in each realm of the fake tenants below. */
const ROOT_DATA = {
  idmEntities: {
    'ui/themerealm': {
      _id: 'ui/themerealm',
      realm: {
        '/': [{ _id: 't1', name: 'RootTheme' }],
        alpha: [{ _id: 't9', name: 'AlphaTheme' }],
      },
    },
  },
  scriptStore: [{ name: 'RootScript', _id: 'r1' }],
  realmServices: {
    realms: { '/': [{ _id: 'rootsvc' }], alpha: [{ _id: 'alphasvc' }] },
  },
};

describe.each([['/'], ['//']])(
  'the root realm (%s) of a Cloud tenant is skipped by the delete and by its dry run',
  (realm) => {
    const tenant = useTenant(ROOT_DATA, { realm });

    const CASES = [
      [
        'theme',
        'ui/themerealm',
        [
          '-a -d',
          '-a -y',
          '-n RootTheme -d',
          '-n RootTheme',
          '-i t1 -d',
          '-i t1',
        ],
      ],
      [
        'script',
        '/scripts',
        [
          '-a -d',
          '-a -y',
          '-n RootScript -d',
          '-n RootScript',
          '-i r1 -d',
          '-i r1',
        ],
      ],
    ];

    describe.each(CASES)('%s delete', (command, configPath, lines) => {
      test.each(lines)(`${'%s'}`, (line) => {
        const result = tenant.run(`${command} delete ${line}`);
        const named = / -[ins] /.test(` ${line} `);
        // nothing to delete for a delete of all is a success; an object that was
        // named and not deleted is a failure, and the message says so
        expect(result.status).toBe(named ? 1 : 0);
        expect(result.output).toContain(ROOT_SKIPPED);
        if (named) expect(result.output).toContain('Nothing was deleted.');
        // no request for the configuration of the realm, and nothing that changes the tenant
        expect(tenant.urls().filter((url) => url.includes(configPath))).toEqual(
          []
        );
        expect(tenant.writes()).toEqual([]);
      });
    });

    if (realm === '/') {
      // service delete runs the delete code of the services, which
      // skips the root realm of a Cloud tenant itself; it refuses `//` as a name
      describe.each([['-a -d'], ['-a -y'], ['-i rootsvc -d'], ['-i rootsvc']])(
        'service delete %s',
        (line) => {
          test('says the root realm is skipped, sends no request for it and changes nothing', () => {
            const result = tenant.run(`service delete ${line}`);
            expect(result.status).toBe(/ -i /.test(` ${line} `) ? 1 : 0);
            expect(result.output).toContain(ROOT_SKIPPED);
            expect(
              tenant.urls().filter((url) => url.includes('/services'))
            ).toEqual([]);
            expect(tenant.writes()).toEqual([]);
          });
        }
      );
    } else {
      test.each([['-a -d'], ['-a -y'], ['-i rootsvc']])(
        'service delete %s refuses the realm name and changes nothing',
        (line) => {
          const result = tenant.run(`service delete ${line}`);
          expect(result.status).toBe(1);
          expect(result.output).toContain("The realm '//' is not '/'");
          expect(tenant.writes()).toEqual([]);
        }
      );
    }
  }
);

/**
 * The skip is for the root realm of a Cloud tenant and for nothing else: a
 * classic deployment deletes in its root realm, and a Cloud realm that merely
 * starts with a slash (`/alpha`) is deleted from.
 */
describe('the root realm is skipped on a Cloud tenant only, and only the root realm', () => {
  describe('a classic deployment, realm /', () => {
    const tenant = useTenant(ROOT_DATA, { realm: '/', classic: true });

    test('script delete -a -y deletes in the root realm', () => {
      const result = tenant.run('script delete -a -y');
      expect(result.status).toBe(0);
      expect(result.output).not.toContain(ROOT_SKIPPED);
      expect(tenant.writes()).toEqual([
        'DELETE /am/json/realms/root/scripts/r1',
      ]);
    });

    test('script delete -n RootScript deletes that script in the root realm', () => {
      const result = tenant.run('script delete -n RootScript');
      expect(result.status).toBe(0);
      expect(result.output).not.toContain(ROOT_SKIPPED);
      expect(tenant.writes()).toEqual([
        'DELETE /am/json/realms/root/scripts/r1',
      ]);
    });

    test('script delete -a -d lists the script of the root realm', () => {
      const result = tenant.run('script delete -a -d');
      expect(result.status).toBe(0);
      expect(result.output).toContain('RootScript');
      expect(result.output).not.toContain(ROOT_SKIPPED);
    });

    test('service delete -a -y deletes the services of the root realm', () => {
      const result = tenant.run('service delete -a -y');
      expect(result.status).toBe(0);
      expect(result.output).not.toContain(ROOT_SKIPPED);
      expect(tenant.writes()).toEqual([
        'DELETE /am/json/realms/root/realm-config/services/rootsvc',
      ]);
    });
  });

  describe('a Cloud tenant, realm /alpha', () => {
    const tenant = useTenant(ROOT_DATA, { realm: '/alpha' });

    test('script delete -a -y deletes in that realm', () => {
      const result = tenant.run('script delete -a -y');
      expect(result.status).toBe(0);
      expect(result.output).not.toContain(ROOT_SKIPPED);
      expect(tenant.writes()).toEqual([
        'DELETE /am/json/realms/root/realms/alpha/scripts/r1',
      ]);
    });
  });
});

/**
 * An empty value of a selector never selects all objects: it is refused before
 * the login, with its own message that names -a, before any request. (The rule
 * that one of -i or -a is required refuses an empty value too, but with a
 * message that does not say why; the message below is what the check of the
 * selectors prints, the same for every command that is checked.)
 */
const EMPTY_SELECTOR = [
  [['esv', 'secret', 'delete', '-i', ''], undefined],
  [['esv', 'variable', 'delete', '-i', ''], undefined],
  [['email', 'template', 'delete', '-i', ''], 'alpha'],
  [['node', 'delete', '-i', ''], 'alpha'],
  [['node', 'delete', '-n', ''], 'alpha'],
  [['theme', 'delete', '-i', ''], 'alpha'],
  [['theme', 'delete', '-n', ''], 'alpha'],
  [['script', 'delete', '-i', ''], 'alpha'],
  [['script', 'delete', '-n', ''], 'alpha'],
  [['service', 'delete', '-i', ''], 'alpha'],
  [['oauth', 'cimd', 'delete', '-i', ''], 'alpha'],
  [['oauth', 'issuer', 'delete', '-i', ''], 'alpha'],
  [['secretstore', 'mapping', 'delete', '-i', ''], 'alpha'],
  [['secretstore', 'mapping', 'delete', '-i', 'ESV', '-s', ''], 'alpha'],
];

describe('an empty selector is refused before the login', () => {
  const tenant = useTenant({});
  const tenantWithRealm = useTenant({}, { realm: 'alpha' });

  test.each(EMPTY_SELECTOR)('frodo %j', (words, realm) => {
    const result = (realm ? tenantWithRealm : tenant).run(words);
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'The value must not be empty or blank: an empty value never selects all objects, so use -a to select all.'
    );
    expect((realm ? tenantWithRealm : tenant).requests()).toEqual([]);
  });
});
