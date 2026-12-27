import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { printable, shownIdInSingleQuotes } from '../../src/utils/PlainName.ts';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  clientNaming,
  objectLines,
  SETTINGS_ADDRESSES,
  stepLines,
  stepNameOfLine,
  stepOfWrite,
  tenantData,
} from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo config delete`, the real CLI against one fake Cloud tenant that holds
 * a configuration of every type the command deletes, with no terminal: what a
 * command line reached is what the fake tenant saw. A dry run sends nothing
 * that changes the tenant; a full run empties the tenant except for what the
 * command never deletes, and every object is deleted before the objects it
 * names (the request log is checked against the table of what names what); a
 * journey that an OAuth2 client names is kept; a realm that is not asked for
 * gets no request; a refusal comes before the login.
 *
 * The delete of every step is the delete of the regular command of its type:
 * the last test runs those commands one after the other against a second
 * tenant and compares what they sent. The commands run `dist/`: build with
 * `npx tsdown` first.
 */
const { INCLUDE_NAMES } = await import('../../src/ops/ConfigDeleteInclude.ts');
const TAKES = `The names it takes: ${INCLUDE_NAMES.join(', ')}.`;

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
 * A fake tenant for one test, and `run('--all -d')` for the real CLI against
 * it with a service account and no terminal.
 * @param {() => object} data what the tenant holds, made again for every test
 * @param {object} [options] `classic`: a classic deployment (a user name and a password) instead of a Cloud tenant
 */
function useTenant(data, { classic = false } = {}) {
  const tenant = {};
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: classic ? 'password' : 'service-account',
      ...data(),
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  /**
   * @param {string | string[]} line the words after `frodo`
   * @param {object} [options] `realm`: the realm operand; `host`: false to leave the host out
   */
  tenant.run = (line, { realm } = {}) => {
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
  tenant.urls = () => tenant.requests().map((request) => request.url);
  /** Requests that change the tenant, as `METHOD url`. */
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  return tenant;
}

describe('a delete of the whole configuration, on a tenant with a configuration of every type', () => {
  const tenant = useTenant(() => tenantData());

  test('-d plans every step in the order of the table, sends nothing that changes the tenant and exits 0', async () => {
    const { deploymentMapDelete } =
      await import('../../src/ops/ConfigDeleteSteps.ts');
    const result = tenant.run('config delete --all --include secrets --include telemetry -d');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    const planned = [
      ...result.output.matchAll(
        /^Step (\d+)\/29 (.+?)(?: \(realm (\w+)\))?$/gm
      ),
    ];
    // alpha has the thirteen realm steps, then the sixteen tenant steps once
    expect(planned.map((match) => Number(match[1]))).toEqual([
      ...Array.from({ length: 13 }, (_, index) => index + 1),
      ...Array.from({ length: 16 }, (_, index) => index + 14),
    ]);
    // the tenant steps are planned once and carry no realm: the workflows are one of them, the policies one of the realm steps
    expect(planned.filter((match) => match[3] !== undefined)).toHaveLength(13);
    expect(planned[13][2]).toBe('IGA workflows');
    expect(planned[13][3]).toBeUndefined();
    expect(planned[1][3]).toBe('alpha');
    expect(planned[0][2]).toBe('applications');
    expect(planned.at(-1)[2]).toBe('environment secrets');
    expect(result.output).toContain(
      "Dry run: would delete journey 'Payment' in realm 'alpha'."
    );
    expect(result.output).toContain('Summary: 29 steps planned');
    expect(deploymentMapDelete.cloud).toHaveLength(29);
    // the steps that this version added are in the plan, with what they would delete
    expect(planned.map((match) => match[2])).toEqual(
      expect.arrayContaining([
        'policies, policy sets and resource types',
        'OAuth2 clients',
        'agents and AI agents',
        'SAML providers and circles of trust',
        'IGA workflows',
        'remote proxies',
        'internal roles',
      ])
    );
    for (const line of [
      "Dry run: would delete policy 'pol-a' in realm 'alpha'.",
      "Dry run: would delete policy set 'set-a' in realm 'alpha'.",
      "Dry run: would delete resource type 'URL (rt-1)' in realm 'alpha'.",
      "Dry run: would delete OAuth2 client 'rp-a' in realm 'alpha'.",
      "Dry run: would delete agent 'web-a' in realm 'alpha'.",
      "Dry run: would delete AI agent 'ai-a' in realm 'alpha'.",
      "Dry run: would delete SAML provider 'urn:example:sp-a' in realm 'alpha'.",
      "Dry run: would delete circle of trust 'cot-a' in realm 'alpha' (trusted providers: urn:example:sp-a).",
      "Dry run: would delete remote proxy 'proxy-a'.",
      'Keeping internal system role: Administrator',
    ]) {
      expect(result.output).toContain(line);
    }
    // circles of trust are deleted by the step of the providers, so the output does not say that they are never touched
    expect(result.output).toMatch(/Never touched: /);
    expect(result.output).not.toMatch(/Never touched: [^\n]*circles? of trust/);
    // the tenant has no IGA: one plain line, no request
    expect(result.output).toContain(
      'Skipped: this tenant has no IGA, so it has no workflows.'
    );
  });

  test('a dry run logs in, and every request after it is a read', () => {
    tenant.run('config delete --all -d');

    const requests = tenant.requests();
    const login = requests.findIndex((request) =>
      request.url.includes('/access_token')
    );
    expect(login).toBeGreaterThanOrEqual(0);
    expect(
      requests
        .slice(login + 1)
        .filter((request) => !['GET', 'POST'].includes(request.method))
    ).toEqual([]);
    // a POST that is a query (nextdescendents, getAllTypes, the searches of Identity Governance that the look-up of the
    // ESVs makes) is a read; nothing else posts
    for (const post of requests
      .slice(login + 1)
      .filter((request) => request.method === 'POST')) {
      expect(post.url).toMatch(
        /_action=(nextdescendents|getAllTypes)|^\/iga\/[a-zA-Z/]+\/search\?/
      );
    }
  });

  test('a full run deletes every object before the objects it names, and leaves only what the command never deletes', () => {
    const result = tenant.run('config delete --all --include secrets --include telemetry -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    // every step that has something to delete wrote
    const steps = writes.map(stepOfWrite);
    expect(steps).not.toContain(undefined);
    expect(new Set(steps)).toEqual(
      new Set([
        'authz-policies',
        'oauth-clients',
        'agents',
        'saml',
        'remote-proxies',
        'internal-roles',
        'oauth-software-publishers',
        'themes',
        'services',
        'journeys',
        'scripts',
        'secretstore-mappings',
        'schedules',
        'connector-mappings',
        'connectors',
        'connector-servers',
        'email-templates',
        'endpoints',
        'locales',
        'terms-and-conditions',
        'cors',
        'telemetry',
        'variables',
        'secrets',
      ])
    );
    // the order of what names what: the last write of a holder is before the first write of its target
    return import('../../src/ops/ConfigDeleteReferences.ts').then(
      ({ DELETE_REFERENCES }) => {
        let checked = 0;
        for (const { holder, target } of DELETE_REFERENCES) {
          const holders = steps.flatMap((step, index) =>
            step === holder ? [index] : []
          );
          const targets = steps.flatMap((step, index) =>
            step === target ? [index] : []
          );
          if (holders.length === 0 || targets.length === 0) continue;
          checked += 1;
          expect([
            holder,
            target,
            Math.max(...holders) < Math.min(...targets),
          ]).toEqual([holder, target, true]);
        }
        expect(checked).toBeGreaterThan(8);
        // the environment secrets and variables are the last writes
        expect(
          steps.filter((step, index) => step !== steps[index - 1]).slice(-2)
        ).toEqual(['variables', 'secrets']);
      }
    );
  });

  test('the policies go before their policy set, and the policy set before its resource type', () => {
    expect(tenant.run('config delete --all -y').status).toBe(0);

    expect(
      tenant.writes().filter((write) => stepOfWrite(write) === 'authz-policies')
    ).toEqual([
      'DELETE /am/json/realms/root/realms/alpha/policies/pol-a',
      'DELETE /am/json/realms/root/realms/alpha/policies/pol-b',
      'DELETE /am/json/realms/root/realms/alpha/applications/set-a',
      'DELETE /am/json/realms/root/realms/alpha/resourcetypes/rt-1',
    ]);
  });

  test('the objects of the new steps are deleted each by its own request, and the internal system role is kept', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    for (const write of [
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/rp-a',
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/WebAgent/web-a',
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/AIAgent/ai-a',
      'DELETE /openidm/config/external.idm/proxy-a',
      'DELETE /openidm/internal/role/role-a',
    ]) {
      expect(writes).toContain(write);
    }
    expect(writes.filter((write) => write.includes('/saml2/'))).toHaveLength(1);
    // the circle of trust goes after the provider that it lists, and the circle of the root realm stays
    const provider = writes.findIndex((write) => write.includes('/saml2/'));
    const circle = writes.findIndex((write) =>
      write.endsWith(
        '/realms/alpha/realm-config/federation/circlesoftrust/cot-a'
      )
    );
    expect(circle).toBeGreaterThan(provider);
    expect(provider).toBeGreaterThanOrEqual(0);
    expect(
      writes.filter((write) => write.includes('circlesoftrust'))
    ).toHaveLength(1);
    expect(writes).not.toContain('DELETE /openidm/internal/role/openidm-admin');
    expect(result.output).toContain(
      'Keeping internal system role: Administrator'
    );
    // the software publisher is deleted by its own step, once, and the step of the agents says so
    expect(
      writes.filter((write) => write.includes('SoftwarePublisher/pub-a'))
    ).toHaveLength(1);
    expect(result.output).toContain(
      "Keeping agent 'pub-a' in realm 'alpha': the software publishers step deletes it."
    );
  });

  test('what the command never deletes receives no request that changes it', () => {
    tenant.run('config delete --all -y');

    const writes = tenant.writes().join('\n');
    // the root realm and its service, DataStoreService, a default script, the settings of the scheduler
    expect(writes).not.toMatch(/realms\/root\/(realm-config|scripts)/);
    expect(writes).not.toContain('rootOnly');
    expect(writes).not.toContain('DataStoreService');
    expect(writes).not.toContain('/scripts/d-1');
    expect(writes).not.toMatch(/config\/scheduler(\s|$)/);
    expect(tenant.urls().join('\n')).not.toContain('rootOnly');
    // the authorization configuration of the root realm, the internal system role
    expect(writes).not.toContain('root-set');
    expect(writes).not.toContain('rt-root');
    expect(writes).not.toContain('cot-root');
    expect(tenant.urls().join('\n')).not.toContain('cot-root');
    expect(writes).not.toContain('openidm-admin');
    expect(tenant.urls().join('\n')).not.toContain('root-set');
  });

  test('the settings objects of the thirteen types of --reset receive no request that changes them without --reset: with -y, with --include secrets and in the plan', () => {
    for (const line of [
      'config delete --all -y',
      'config delete --all -y --include secrets',
      'config delete --all -d',
    ]) {
      tenant.run(line);
    }

    const writes = tenant.writes();
    for (const address of SETTINGS_ADDRESSES) {
      expect(writes.filter((write) => address.test(write))).toEqual([]);
    }
    // the filter of the CORS step is never reset either: its step deletes the configurations of the service only
    expect(writes.join('\n')).not.toContain('servletfilter/cors');
  });

  test('a second run finds nothing to delete, deletes nothing and exits 0; the plan lists no object', () => {
    expect(tenant.run('config delete --all -y').status).toBe(0);
    const before = tenant.writes().length;

    const again = tenant.run('config delete --all -y');

    expect(again.status).toBe(0);
    // the regular delete of all mappings writes the mapping configuration again, with no mapping in it
    expect(
      tenant
        .writes()
        .slice(before)
        .filter((write) => !write.endsWith('/openidm/config/sync'))
    ).toEqual([]);
    // each of the steps that select what to delete finds nothing, says so, and is no failure
    for (const line of [
      "No policies found to delete in realm 'alpha'.",
      "No policy sets found to delete in realm 'alpha'.",
      "No resource types found to delete in realm 'alpha'.",
      "No OAuth2 clients found to delete in realm 'alpha'.",
      "No agents found to delete in realm 'alpha'.",
      "No AI agents found to delete in realm 'alpha'.",
      "No SAML providers found to delete in realm 'alpha'.",
      "No circles of trust found to delete in realm 'alpha'.",
      'No remote proxies found to delete.',
      'No internal roles found to delete.',
    ]) {
      expect(again.output).toContain(line);
    }
    const plan = tenant.run('config delete --all -d');
    expect(plan.status).toBe(0);
    expect(plan.output).not.toMatch(/Dry run: (Deleting|would delete)/);
  });
});

/**
 * The values of the ESV secrets are deleted only when `--include secrets` names them: a run without it sends no request
 * that touches a secret, in the plan as in the run, and says in one line that they are left and what adds them.
 */
describe('the ESV secrets of a tenant: left in place unless --include secrets names them', () => {
  const tenant = useTenant(() => tenantData());
  const touchingSecrets = () =>
    tenant.urls().filter((url) => url.includes('/environment/secrets'));
  /** What `esv secret list` shows of the tenant now. */
  const listed = () => {
    const result = tenant.run('esv secret list');
    expect(result.status).toBe(0);
    return result.output;
  };

  test('a plan without the name has 27 steps, the variables last, no step for the secrets, and no request that touches a secret', () => {
    const result = tenant.run('config delete --all -d');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    expect(touchingSecrets()).toEqual([]);
    expect(stepLines(result.output).at(-1)).toBe(
      'Step 27/27 environment variables'
    );
    expect(result.output).toContain('Summary: 27 steps planned');
    expect(result.output).not.toContain('environment secrets');
    expect(result.output).not.toContain('Dry run: Deleting secret: ');
    // said once, in the line of what is never touched
    expect(
      result.output.match(
        /the values of ESV secrets \(--include secrets adds them\)/g
      )
    ).toHaveLength(1);
  });

  test('a run without the name leaves both secrets, sends no request that touches a secret, deletes the variables last, and exits 0', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(0);
    expect(touchingSecrets()).toEqual([]);
    const steps = tenant.writes().map(stepOfWrite);
    expect(steps).not.toContain('secrets');
    expect(steps.at(-1)).toBe('variables');
    expect(result.output).toContain('Summary: 27 steps run');
    expect(result.output).toContain(
      'the values of ESV secrets (--include secrets adds them)'
    );
    const output = listed();
    expect(output).toContain('esv-a');
    expect(output).toContain('esv-b');
  });

  test('a run with the name deletes both secrets, after the variables and last, and exits 0', () => {
    const result = tenant.run('config delete --all --include secrets -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    const steps = writes.map(stepOfWrite);
    expect(
      steps.filter((step, index) => step !== steps[index - 1]).slice(-2)
    ).toEqual(['variables', 'secrets']);
    for (const secret of ['esv-a', 'esv-b']) {
      expect(
        writes.some(
          (write) =>
            write.startsWith('DELETE ') &&
            write.endsWith(`/environment/secrets/${secret}`)
        )
      ).toBe(true);
    }
    expect(result.output).toContain('Summary: 28 steps run');
    expect(result.output).not.toContain('--include secrets adds them');
    const output = listed();
    expect(output).not.toContain('esv-a');
    expect(output).not.toContain('esv-b');
  });

  test('a plan with the name names both secrets and sends nothing that changes the tenant: exit 0, and a name that was typed twice is one step', () => {
    const result = tenant.run(
      'config delete --all --include secrets --include secrets -d'
    );

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).toContain('Dry run: Deleting secret: esv-a');
    expect(result.output).toContain('Dry run: Deleting secret: esv-b');
    expect(
      result.output.match(/^Step 28\/28 environment secrets$/gm)
    ).toHaveLength(1);
    expect(result.output).toContain('Summary: 28 steps planned');
    // the secrets are the last of the steps, and the plan sends only reads
    expect(stepLines(result.output).at(-1)).toBe(
      'Step 28/28 environment secrets'
    );
    expect(
      tenant
        .requests()
        .filter((request) => !['GET', 'POST'].includes(request.method))
    ).toEqual([]);
  });

  test.each([
    ['before the other options', 'config delete --include secrets --all -d'],
    [
      'after them, with the host directly after the name',
      'config delete --all -d --include secrets',
    ],
  ])(
    'the name %s: the host that follows it is still the host, and the plan has the secrets',
    (_where, line) => {
      // the helper of the test puts the host after the words that it is given
      const plan = tenant.run(line);

      expect(plan.status).toBe(0);
      expect(plan.output).toContain('Step 28/28 environment secrets');
      expect(tenant.requests().length).toBeGreaterThan(0);
    }
  );

  test.each([
    [
      '--static',
      'config delete --all --static --include secrets',
      'the scope is static only',
    ],
    [
      '--realm-only',
      'config delete --all --realm-only --include secrets',
      'the scope leaves out the tenant configuration',
    ],
  ])(
    '%s with the name reaches no secret: one line says so, nothing of the secrets is touched, and the exit is 0 in the plan and the run',
    (_scope, line, reason) => {
      const realm = line.includes('--realm-only') ? 'alpha' : undefined;
      const plan = tenant.run(`${line} -d`, { realm });
      const run = tenant.run(`${line} -y`, { realm });

      for (const result of [plan, run]) {
        expect(result.status).toBe(0);
        expect(result.output).toContain(
          `--include secrets was given, but ${reason}, so no ESV secret is deleted.`
        );
        expect(result.output).not.toContain('environment secrets');
      }
      expect(touchingSecrets()).toEqual([]);
      expect(tenant.writes().map(stepOfWrite)).not.toContain('secrets');
    }
  );

  describe.each([
    ['unknown', 'reset'],
    ['a hostile key', '__proto__'],
    ['empty', ''],
    ['text that reads as a second command', 'secrets --yes'],
  ])('a name that is %s', (_what, value) => {
    test('is refused before the login: exit 1, nothing is sent, the names it takes are said', () => {
      const result = tenant.run([
        'config',
        'delete',
        '--all',
        '-y',
        '--include',
        value,
      ]);

      expect(result.status).toBe(1);
      expect(tenant.requests()).toEqual([]);
      expect(result.output).toContain(TAKES);
      expect(result.output).toContain('Nothing was deleted.');
    });
  });

  test.each([
    ['a good name and a bad one', '--include secrets --include bogus'],
    ['a bad name and a good one', '--include bogus --include secrets'],
    [
      'a good name, a bad one and a good one',
      '--include secrets --include bogus --include secrets',
    ],
  ])(
    '%s: the bad one refuses the whole command, whatever its place, before the login',
    (_what, names) => {
      const result = tenant.run(`config delete --all -y ${names}`);

      expect(result.status).toBe(1);
      expect(result.output).toContain('does not take that name');
      expect(tenant.requests()).toEqual([]);
    }
  );
});

describe('a ForgeOps or classic deployment has no ESV secrets: --include secrets says so, deletes none and exits 0', () => {
  const classic = useTenant(() => tenantData(), { classic: true });

  test.each([['-d'], ['-y']])('%s', (flag) => {
    const result = classic.run(`config delete --all --include secrets ${flag}`);

    expect(result.output).toContain(
      '--include secrets was given, but a classic deployment has no ESV secrets, so no ESV secret is deleted.'
    );
    expect(
      classic.urls().filter((url) => url.includes('/environment/secrets'))
    ).toEqual([]);
    expect(result.output).not.toContain('environment secrets');
    expect(result.output).not.toContain('adds them');
  });
});

describe('the log exporters of a tenant: kept unless --include telemetry names them', () => {
  const tenant = useTenant(() => ({
    ...tenantData(),
    telemetry: { otlp: [{ id: 'o1' }], splunk: [] },
  }));
  const touchingExporters = () =>
    tenant.urls().filter((url) => url.includes('/telemetry/'));

  test.each([['-y'], ['-d']])(
    'without the name a run with %s sends no request for them and says once, in the line of what is never touched, what adds them',
    (word) => {
      const result = tenant.run(`config delete --all ${word}`);

      expect(result.status).toBe(0);
      expect(touchingExporters()).toEqual([]);
      expect(
        result.output.match(
          /the log exporters \(--include telemetry adds them\)/g
        )
      ).toHaveLength(1);
    }
  );

  test('with the name the run deletes them and exits 0', () => {
    const result = tenant.run('config delete --all --include telemetry -y');

    expect(result.status).toBe(0);
    expect(
      tenant
        .writes()
        .filter((write) => /^DELETE .*\/telemetry\/.*o1$/.test(write))
    ).toHaveLength(1);
    expect(result.output).not.toContain('--include telemetry adds them');
  });
});

describe('a delete of a secret that fails', () => {
  const tenant = useTenant(() => ({
    ...tenantData(),
    failRequests: [{ method: 'DELETE', path: '/environment/secrets/esv-a' }],
  }));

  test('without the name nothing is sent for it: exit 0', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(0);
    expect(
      tenant.urls().filter((url) => url.includes('/environment/secrets'))
    ).toEqual([]);
  });

  test('with the name it is one failed item: the other secret is deleted, one summary names it, and the exit code is 1', () => {
    const result = tenant.run('config delete --all --include secrets -y');

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/1 of 2 secrets? failed/);
    expect(result.output).toMatch(/1 of 28 steps failed/);
    expect(
      tenant
        .writes()
        .some((write) => write.endsWith('/environment/secrets/esv-b'))
    ).toBe(true);
  });

  test('--allow-failures forgives it, and nothing else: exit 0', () => {
    const result = tenant.run(
      'config delete --all --include secrets -y --allow-failures'
    );

    expect(result.status).toBe(0);
    expect(result.output).toMatch(/1 of 2 secrets? failed/);
  });

  test('--allow-failures does not forgive a refusal of the name: exit 1, nothing is sent', () => {
    const result = tenant.run(
      'config delete --all --include bogus -y --allow-failures'
    );

    expect(result.status).toBe(1);
    expect(tenant.requests()).toEqual([]);
  });
});

describe('one delete that fails', () => {
  const data = () => ({
    ...tenantData(),
    failRequests: [{ method: 'DELETE', path: '/openidm/config/endpoint/e1' }],
  });
  const tenant = useTenant(data);

  test('is named in one summary, the other steps ran, and the exit code is 1', () => {
    const result = tenant.run('config delete --all --include secrets -y');

    expect(result.status).toBe(1);
    expect(result.output).toMatch(/1 of \d+ steps? failed/);
    expect(result.output).toContain('endpoints');
    expect(result.output).toContain('partly deleted');
    // the steps after it ran
    expect(tenant.writes().map(stepOfWrite)).toEqual(
      expect.arrayContaining(['locales', 'variables', 'secrets'])
    );
  });

  test('--allow-failures forgives the failed delete and nothing else: exit 0', () => {
    const result = tenant.run('config delete --all --include secrets -y --allow-failures');

    expect(result.status).toBe(0);
    expect(result.output).toContain('--allow-failures');
    expect(tenant.writes().map(stepOfWrite)).toContain('secrets');
  });
});

describe('a journey that an OAuth2 client names', () => {
  const tenant = useTenant(() =>
    tenantData({ clients: [clientNaming('Payment')] })
  );
  const journeyWrites = () =>
    tenant.writes().filter((write) => stepOfWrite(write) === 'journeys');

  test('a full run deletes the client before the journey it names, and then the journey too: exit 0', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    const client = writes.findIndex((write) =>
      write.includes('/agents/OAuth2Client/rp')
    );
    const journey = writes.findIndex((write) =>
      write.includes('/trees/Payment')
    );
    expect(client).toBeGreaterThanOrEqual(0);
    // the fake tenant refuses a journey that a client still names, as Access Management does
    expect(journey).toBeGreaterThan(client);
    expect(result.output).not.toContain('Kept: journey');
  });

  // a scope that leaves the OAuth2 clients out leaves the holder of the journey where it is
  test('--static keeps it: no delete is sent for it, the others are deleted, and the exit code is 1', () => {
    const result = tenant.run('config delete --all --static -y');

    expect(result.status).toBe(1);
    expect(journeyWrites().join('\n')).not.toContain('/trees/Payment');
    expect(journeyWrites().join('\n')).toContain('/trees/Login');
    expect(journeyWrites().join('\n')).toContain('/trees/Checkout');
    // the orphaned nodes of the realm go as they do in the regular delete of all journeys
    expect(journeyWrites().join('\n')).toContain(
      '/nodes/PasswordCollectorNode/orphan1'
    );
    expect(result.output).toContain(
      "Kept: journey 'Payment' in realm 'alpha' is named by OAuth2 client 'rp'"
    );
    expect(result.output).toContain("kept journey 'Payment' in realm 'alpha'");
    // the steps after the journeys ran
    expect(tenant.writes().map(stepOfWrite)).toContain('remote-proxies');
    // the client is not in the scope: it is still there
    expect(tenant.writes().join('\n')).not.toContain('/OAuth2Client/rp');
  });

  test('--allow-failures does not forgive it', () => {
    const result = tenant.run(
      'config delete --all --static -y --allow-failures'
    );

    expect(result.status).toBe(1);
    expect(journeyWrites().join('\n')).not.toContain('/trees/Payment');
  });

  test('a plan names the kept journey, sends no write, and exits 1 as a real run does', () => {
    const result = tenant.run('config delete --all --static -d');

    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).toContain("Kept: journey 'Payment'");
  });

  test('the plan of a full run knows that the client goes first: the journey is not kept, and the exit code is 0', () => {
    const result = tenant.run('config delete --all -d');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).not.toContain('Kept: journey');
    expect(result.output).toContain(
      "Dry run: would delete journey 'Payment' in realm 'alpha'."
    );
  });

  test('--force clears the client, reads it back, and deletes the journey: exit 0', () => {
    const result = tenant.run('config delete --all --static -y --force');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    const cleared = writes.findIndex((write) =>
      write.includes('/agents/OAuth2Client/rp')
    );
    const deleted = writes.findIndex((write) =>
      write.includes('/trees/Payment')
    );
    expect(cleared).toBeGreaterThanOrEqual(0);
    expect(deleted).toBeGreaterThan(cleared);
    expect(result.output).toContain(
      "Cleared the journey in OAuth2 client 'rp'"
    );
  });
});

/**
 * The journeys that a SAML provider or an AI agent outside the run names are kept
 * as the ones that an OAuth2 client names are. The steps that delete those
 * holders are not in this version, so every such journey stays kept here, and a
 * `--force` clears the holder and then deletes the journey.
 */
const REMOTE_SAML = {
  location: 'remote',
  entityId: 'urn:zion:sp',
  config: {
    serviceProvider: {
      assertionContent: { nameIdFormat: { nameIdFormatList: [] } },
      services: { serviceAttributes: {} },
      advanced: { idpProxy: {}, treeConfiguration: { treeName: 'Checkout' } },
    },
  },
};
const HOSTED_SAML = {
  location: 'hosted',
  entityId: 'urn:zion:hosted',
  config: {
    serviceProvider: {
      assertionProcessing: {
        attributeMapper: {},
        redirectTreeConfiguration: { redirectTreeName: 'Payment' },
      },
      services: { metaAlias: '/zion-hosted', serviceAttributes: {} },
    },
  },
};
const aiAgentNaming = (journey) => ({
  _id: 'zion-agent',
  _type: { _id: 'AIAgent', name: 'AI Agent', collection: true },
  advancedOAuth2ClientConfig: {
    treeName: { inherited: false, value: journey },
    grantTypes: { inherited: false, value: ['client_credentials'] },
  },
  coreOAuth2ClientConfig: {
    clientName: { inherited: false, value: ['Zion Agent'] },
  },
  aiAgentIdentityUid: { inherited: false, value: 'uid-1' },
  aiAgentIdentityAttributes: { inherited: false, value: { a: 1 } },
});

describe('an id that is not a plain name, next to a journey that is kept', () => {
  // the tenant lists the journey `a/b`. The library puts an id into the path as it is, so the CLI never sends one that
  // is not a plain name (isPlainName): the plan and the run both say so, it is a failed item of the run, and the exit
  // code is 1 in both, with the kept journey as well
  const tenant = useTenant(() => {
    const data = tenantData({ clients: [clientNaming('Login')] });
    return {
      ...data,
      journeys: {
        ...data.journeys,
        'a/b': { n9: 'ScriptedDecisionNode' },
      },
    };
  });

  test('the plan and the run give the same exit code and say that the id is not a plain name, and no request is sent for it', () => {
    const plan = tenant.run('config delete --all --static -d');
    const real = tenant.run('config delete --all --static -y');

    expect(real.status).toBe(1);
    expect(plan.status).toBe(real.status);
    for (const run of [plan, real]) {
      expect(run.output).toContain(
        "Journey 'a/b' is listed in realm 'alpha' with an id that is not a plain name (a plain name is not blank"
      );
      expect(run.output).toContain('no request was sent for it');
      // the plan does not plan it and the run does not say that it deleted it
      expect(run.output).not.toContain("would delete journey 'a/b'");
    }
    expect(real.output).toContain("journey 'a/b' in realm 'alpha'");
    expect(real.output).toContain('its id is not a plain name');
    expect(tenant.writes().some((write) => write.includes('/trees/a'))).toBe(
      false
    );
  });
});

describe('a journey that the tenant lists with an id that is not a plain name, and nothing is kept', () => {
  // nothing is kept, so the regular delete of all journeys would run, inside the library, where the CLI cannot refuse
  // an id: a listed id that is not a plain name sends the step through the one-by-one delete instead, which can
  const tenant = useTenant(() => {
    const data = tenantData();
    return {
      ...data,
      journeys: { ...data.journeys, 'a/b': { n9: 'ScriptedDecisionNode' } },
    };
  });

  test('the plan and the run name the id, exit 1, and the other journeys are deleted by the run', () => {
    const plan = tenant.run('config delete --all --static -d');
    const real = tenant.run('config delete --all --static -y');

    expect([plan.status, real.status]).toEqual([1, 1]);
    for (const run of [plan, real]) {
      expect(run.output).toContain(
        "Journey 'a/b' is listed in realm 'alpha' with an id that is not a plain name"
      );
      expect(run.output).not.toContain("would delete journey 'a/b'");
    }
    const deleted = tenant
      .writes()
      .filter((write) => write.includes('/authenticationtrees/'));
    expect(deleted.some((write) => write.includes('/trees/Login'))).toBe(true);
    expect(deleted.some((write) => write.includes('/trees/a'))).toBe(false);
  });
});

describe('a journey that the tenant lists with an id that is no text', () => {
  // a listing can hold a number or null for an id. The library cannot say what names such a journey, so the journey is
  // kept as one whose holders could not be read (one failed item that no option forgives, as for any such journey), no
  // request is sent for it, and the other journeys are still handled; it used to end the whole step with
  // `text.replace is not a function`, on `main` as well
  const trees = {
    result: [
      { _id: 7, nodes: {}, entryNodeId: 'x' },
      { _id: 'Login', nodes: {}, entryNodeId: 'y' },
    ],
    resultCount: 2,
    pagedResultsCookie: null,
    totalPagedResultsPolicy: 'NONE',
    totalPagedResults: -1,
    remainingPagedResults: -1,
  };
  const tenant = useTenant(() => ({
    ...tenantData(),
    answerRequests: [
      {
        method: 'GET',
        path: '/authenticationtrees/trees?_queryFilter',
        body: trees,
      },
    ],
  }));

  test.each([['-d'], ['-y'], ['-y --allow-failures']])(
    '%s: the step does not end, the journey is named as kept, nothing is sent for it, the other journey is handled, exit 1',
    (flags) => {
      const result = tenant.run(`config delete --all --static ${flags}`);

      expect(result.output).not.toContain('is not a function');
      expect(result.output).toContain(
        "Kept: journey '7' in realm 'alpha': what names it could not be read, so it is not deleted"
      );
      expect(result.output).toContain(
        flags === '-d'
          ? "Dry run: would delete journey 'Login' in realm 'alpha'"
          : "Deleted journey 'Login' in realm 'alpha'"
      );
      // a journey that is kept is a refusal that --allow-failures does not forgive
      expect(result.status).toBe(1);
      const writes = tenant
        .writes()
        .filter((write) => write.includes('/authenticationtrees/'));
      expect(writes.some((write) => write.includes('/trees/7'))).toBe(false);
      if (flags === '-d') expect(writes).toEqual([]);
      else {
        expect(writes.some((write) => write.includes('/trees/Login'))).toBe(
          true
        );
      }
    }
  );
});

describe('a journey with an id that is not a plain name, which an OAuth2 client names, with --force', () => {
  // --force clears what names a kept journey and deletes it: the delete of one named journey, with the id that the
  // tenant lists. That id is not sent either
  const tenant = useTenant(() => {
    const data = tenantData({ clients: [clientNaming('a/b')] });
    return {
      ...data,
      journeys: { ...data.journeys, 'a/b': { n9: 'ScriptedDecisionNode' } },
    };
  });

  test('the run names the id, sends no request for it, and exits 1', () => {
    const real = tenant.run('config delete --all --static --force -y');

    expect(real.status).toBe(1);
    expect(real.output).toContain(
      "Journey 'a/b' is listed in realm 'alpha' with an id that is not a plain name"
    );
    expect(
      tenant.requests().some((request) => request.url.includes('/trees/a'))
    ).toBe(false);
  });
});

/**
 * The steps that read a list and delete each id that the tenant lists with a request of its own put the id into the
 * path as it is. The library refuses a path that leaves its route and leaves open a `?` or a `;` in an id and a slash
 * on a route that has no row, so a listed id that is not a plain name is a failed item of the step (see
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md,
 * a command that runs many operations runs them all, then fails if any failed), in the plan as in the run: it is named,
 * no request is sent for it, the other objects of the step are deleted, the exit code is 1. The id is what the tenant
 * lists: `endpoint/a/b` would be read as the endpoint `a` and deleted as `a/b`.
 *
 * What the text of the plan and of the run say is what proves it on any library: a library that refuses the path of
 * the request itself (the pin, 5.0.0-65, does so for some of them, and 5.0.0-66 for others) sends no request for the
 * id whether or not the command checks it, so the absence of a request cannot tell. The plan has no `Dry run: Deleting`
 * line for the id and one for the object that is kept in the list, and both texts end in the summary of the failed
 * items with the name of the id and the count of one.
 */
/** The ESV secrets are in a plan only when they are named: the words of the command for the step that deletes them. */
const include = (step) =>
  step === 'secrets' || step === 'telemetry' ? ` --include ${step}` : '';

describe.each([
  [
    'schedules',
    (data) => ({
      idmEntities: {
        ...data.idmEntities,
        'schedule/a?b': { _id: 'schedule/a?b' },
      },
    }),
    "Schedule 'schedule/a?b' is listed",
    'DELETE',
    /\/openidm\/config\/schedule\/s1$/,
    /\/openidm\/config\/schedule\/a/,
    {
      notPlanned: /Dry run: Deleting schedule: a/,
      planned: 'Dry run: Deleting schedule: s1',
      failed: 'schedule a?b',
      unit: 'schedule',
    },
  ],
  [
    'locales',
    (data) => ({
      idmEntities: {
        ...data.idmEntities,
        'uilocale/a;b': { _id: 'uilocale/a;b' },
      },
    }),
    "Locale 'uilocale/a;b' is listed",
    'DELETE',
    /\/openidm\/config\/uilocale\/fr$/,
    /\/openidm\/config\/uilocale\/a/,
    {
      notPlanned: /Dry run: Deleting uilocale: a/,
      planned: 'Dry run: Deleting uilocale: fr',
      failed: 'uilocale a;b',
      unit: 'locale',
    },
  ],
  [
    'endpoints',
    (data) => ({
      idmEntities: {
        ...data.idmEntities,
        'endpoint/a/b': {
          _id: 'endpoint/a/b',
          context: 'endpoint/a/b',
          type: 'text/javascript',
          source: 'x',
        },
      },
    }),
    "Endpoint 'endpoint/a/b' is listed",
    'DELETE',
    /\/openidm\/config\/endpoint\/e1$/,
    /\/openidm\/config\/endpoint\/a/,
    {
      notPlanned: /Dry run: Deleting endpoint: a/,
      planned: 'Dry run: Deleting endpoint: e1',
      failed: 'endpoint a/b',
      unit: 'endpoint',
    },
  ],
  [
    'email-templates',
    (data) => ({
      idmEntities: {
        ...data.idmEntities,
        'emailTemplate/a/b': { _id: 'emailTemplate/a/b', enabled: true },
      },
    }),
    "Email template 'emailTemplate/a/b' is listed",
    'DELETE',
    /\/openidm\/config\/emailTemplate\/welcome$/,
    /\/openidm\/config\/emailTemplate\/a/,
    {
      notPlanned: /Dry run: Deleting emailTemplate: a/,
      planned: 'Dry run: Deleting emailTemplate: welcome',
      failed: 'email template a/b',
      unit: 'email template',
    },
  ],
  [
    'variables',
    () => ({ variables: ['var-a', 'a?b'] }),
    "Variable 'a?b' is listed",
    'DELETE',
    /\/environment\/variables\/var-a$/,
    /\/environment\/variables\/a/,
    {
      notPlanned: /Dry run: Deleting variable: a/,
      planned: 'Dry run: Deleting variable: var-a',
      failed: 'variable a?b',
      unit: 'variable',
    },
  ],
  [
    'secrets',
    () => ({ secrets: ['esv-a', 'esv-b', 'a#b'] }),
    "Secret 'a#b' is listed",
    'DELETE',
    /\/environment\/secrets\/esv-a$/,
    /\/environment\/secrets\/a/,
    {
      notPlanned: /Dry run: Deleting secret: a/,
      planned: 'Dry run: Deleting secret: esv-a',
      failed: 'secret a#b',
      unit: 'secret',
    },
  ],
  [
    'telemetry',
    () => ({ telemetry: { otlp: [{ id: 'o1' }, { id: 'a?b' }], splunk: [] } }),
    "Telemetry exporter 'a?b' is listed",
    'DELETE',
    /\/telemetry\/.*o1$/,
    /\/telemetry\/.*\/a/,
    {
      notPlanned: /Dry run: Deleting telemetry exporter: otlp\/a/,
      planned: 'Dry run: Deleting telemetry exporter: otlp/o1',
      failed: 'otlp/a?b',
      unit: 'telemetry exporter',
    },
  ],
  [
    'oauth-software-publishers',
    () => ({
      agents: {
        alpha: {
          SoftwarePublisher: [{ _id: 'pub-a' }, { _id: 'a?b' }],
          OAuth2Client: [],
        },
        bravo: { SoftwarePublisher: [{ _id: 'pub-b' }] },
      },
    }),
    "The software publisher 'a?b' is listed in realm 'alpha'",
    'DELETE',
    /\/SoftwarePublisher\/pub-a$/,
    /\/SoftwarePublisher\/a/,
    {
      notPlanned: /Dry run: Deleting software publisher: alpha\/a/,
      planned: 'Dry run: Deleting software publisher: alpha/pub-a',
      failed: 'software publisher alpha/a?b',
      unit: 'software publisher',
    },
  ],
])(
  'the step %s, when the tenant lists an id that is not a plain name',
  (step, change, line, method, deletedOne, neverSent, proof) => {
    const tenant = useTenant(() => {
      const data = tenantData();
      return { ...data, ...change(data) };
    });

    test('the plan and the run name it as a failed item and exit 1, nothing is sent for it, and the other objects of the step are deleted by the run', () => {
      const plan = tenant.run(`config delete --all${include(step)} -d`);
      const real = tenant.run(`config delete --all${include(step)} -y`);

      expect([step, plan.status]).toEqual([step, 1]);
      expect([step, real.status]).toEqual([step, 1]);
      for (const run of [plan, real]) {
        expect(run.output).toContain(line);
        expect(run.output).toContain(
          'with an id that is not a plain name (a plain name is not blank'
        );
        expect(run.output).toContain('no request was sent for it');
      }
      const sent = tenant
        .requests()
        .map((request) => `${request.method} ${request.url.split('?')[0]}`);
      expect([
        step,
        sent.some((request) => neverSent.test(request.split(' ')[1])),
      ]).toEqual([step, false]);
      expect([
        step,
        sent.some(
          (request) =>
            request.startsWith(method) && deletedOne.test(request.split(' ')[1])
        ),
      ]).toEqual([step, true]);
      expect(real.output).toContain('its id is not a plain name');
    });

    test('the plan and the run say it in their own words, whatever the library refuses on its side: no line that would delete the id, a line for the object that is kept, and one failed item of its name', () => {
      const plan = tenant.run(`config delete --all${include(step)} -d`);
      const real = tenant.run(`config delete --all${include(step)} -y`);

      for (const [what, run] of [
        ['plan', plan],
        ['run', real],
      ]) {
        // the id is never planned, and is never said to be deleted
        expect([step, what, proof.notPlanned.test(run.output)]).toEqual([
          step,
          what,
          false,
        ]);
        // the failed item is named, as it is in the summary of the step, and counted: one
        expect([
          step,
          what,
          run.output.includes(
            `  - ${proof.failed}: its id is not a plain name`
          ),
        ]).toEqual([step, what, true]);
        expect([
          step,
          what,
          new RegExp(`\\b1 of \\d+ ${proof.unit}s? failed`).test(run.output),
        ]).toEqual([step, what, true]);
      }
      // the plan plans what is kept in the list: the plain id of the same step
      expect([step, plan.output.includes(proof.planned)]).toEqual([step, true]);
    });
  }
);

/**
 * The steps whose delete the library does in one call (scripts, custom nodes, secret store mappings, OAuth2 trusted JWT
 * issuers, and the orphaned nodes that the journeys step removes). The CLI reads the list and deletes each id with a
 * request of its own, so that an id that the tenant lists and that is not a plain name (cli record 0067,
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command) is refused before any request is sent for it: the library puts a
 * listed id into the path as it is, and 5.0.0-66 and later no longer check it in every function. The ten forms are
 * the ones of the review of the selector guard: the characters that end or change a path, the percent-encoded slash,
 * a backslash, a blank at either end, a control character and a dot segment.
 *
 * The tenant lists all ten next to a plain id. The plan and the run name every one of them as a failed item, no
 * request that holds any of them is sent (all ten end in a request path that contains `qa`, which nothing else the
 * tenant holds does), the plain id is deleted by the run, the exit code is 1, and 0 with --allow-failures.
 */
const HOSTILE_IDS = [
  'qa?b',
  'qa#b',
  'qa;b',
  'qa/b',
  'qa%2Fb',
  'qa\\b',
  ' qa',
  'qa ',
  'qa\u0001b',
  'qa/../b',
];
const customNodeList = (ids, displayNameOf = (index) => `Custom ${index}`) => ({
  result: ids.map((id, index) => ({
    _id: id,
    displayName: displayNameOf(index),
  })),
  resultCount: ids.length,
  pagedResultsCookie: null,
  totalPagedResultsPolicy: 'NONE',
  remainingPagedResults: -1,
});

describe.each([
  [
    'scripts',
    '--static',
    () => ({
      scriptStore: [
        { name: 'Mine', _id: 's-1' },
        { name: 'Built In', default: true, _id: 'd-1' },
        ...HOSTILE_IDS.map((id, index) => ({
          name: `Hostile${index}`,
          _id: id,
        })),
      ],
    }),
    (shown) => `Script ${shown} is listed in realm 'alpha' with an id`,
    'script',
    /\/scripts\/s-1$/,
    (shown, index) => `script Hostile${index} (${shown})`,
  ],
  [
    'secretstore-mappings',
    '--static',
    () => ({
      secretStores: {
        stores: [
          { _id: 'ESV', type: 'GoogleSecretManagerSecretStoreProvider' },
        ],
        mappings: {
          ESV: [
            { secretId: 'am.a', aliases: ['a1'] },
            ...HOSTILE_IDS.map((id) => ({ secretId: id, aliases: ['x1'] })),
          ],
        },
      },
    }),
    (shown) =>
      `Secret store mapping ${shown} is listed in secret store 'ESV' with an id`,
    'mapping',
    /\/mappings\/am\.a$/,
    (shown) => `mapping ${shown} (${shown})`,
  ],
  [
    'oauth-issuers',
    '--dynamic',
    () => ({ oauthIssuers: ['iss-a', ...HOSTILE_IDS] }),
    (shown) =>
      `The trusted JWT issuer ${shown} is listed in realm 'alpha' with an id`,
    'issuer',
    /\/TrustedJwtIssuer\/iss-a$/,
    (shown) => `issuer ${shown}`,
  ],
  [
    'nodes',
    '--static',
    () => ({
      answerRequests: [
        {
          method: 'GET',
          path: '/node-designer/node-type',
          body: customNodeList(['cn-plain', ...HOSTILE_IDS]),
        },
        {
          method: 'DELETE',
          path: '/node-designer/node-type/cn-plain-1',
          body: {},
        },
      ],
    }),
    (shown) => `Custom node ${shown} is listed with an id`,
    'custom node',
    /\/node-designer\/node-type\/cn-plain-1$/,
    // the plain node is the first of the list, so the display name of the n-th hostile id is `Custom n + 1`
    (shown, index) => `custom node Custom ${index + 1} (${shown})`,
  ],
  [
    'journeys (the orphaned nodes)',
    '--static',
    () => ({
      nodes: {
        orphan1: 'PasswordCollectorNode',
        ...Object.fromEntries(
          HOSTILE_IDS.map((id) => [id, 'PasswordCollectorNode'])
        ),
      },
    }),
    (shown) =>
      `The orphaned node ${shown} is listed in realm 'alpha' with an id`,
    'deletion',
    /\/nodes\/PasswordCollectorNode\/orphan1$/,
    (shown) =>
      `orphaned node '${shown}' (PasswordCollectorNode) in realm 'alpha'`,
  ],
])(
  'the step %s, when the tenant lists ten ids that are not plain names',
  (step, scope, change, line, unit, plainDeleted, summaryLabel) => {
    const tenant = useTenant(() => ({ ...tenantData(), ...change() }));
    const reachedAHostileId = () =>
      tenant.requests().filter((request) => /qa/.test(request.url));

    test('the plan and the run name every one of them as a failed item, send no request that holds one, and exit 1', () => {
      const plan = tenant.run(`config delete --all ${scope} -d`);
      const real = tenant.run(`config delete --all ${scope} -y`);

      expect([step, plan.status, real.status]).toEqual([step, 1, 1]);
      for (const [what, run] of [
        ['plan', plan],
        ['run', real],
      ]) {
        for (const id of HOSTILE_IDS) {
          expect([
            step,
            what,
            id,
            // on the error stream, and not on stdout
            run.stderr.includes(line(shownIdInSingleQuotes(id))),
            run.stdout.includes(line(shownIdInSingleQuotes(id))),
          ]).toEqual([step, what, id, true, false]);
        }
        expect([
          step,
          what,
          new RegExp(`\\b10 of \\d+ ${unit}s failed`).test(run.output),
        ]).toEqual([step, what, true]);
        expect(run.output).toContain('its id is not a plain name');
        expect(run.output).toContain('no request was sent for it');
        // the summary of the failed items names each one, with the id written out (a control character in the id is
        // shown as `\u0001`, not sent to the terminal)
        HOSTILE_IDS.forEach((id, index) => {
          expect([
            step,
            what,
            id,
            run.output.includes(
              `  - ${summaryLabel(printable(id), index)}: its id is not a plain name`
            ),
          ]).toEqual([step, what, id, true]);
        });
        expect(run.output).not.toContain('\u0001');
      }
      // nothing that holds a hostile id was sent, in the plan or in the run: not even a read
      expect([step, reachedAHostileId()]).toEqual([step, []]);
      // the plain id of the step is deleted by the run
      expect([
        step,
        tenant
          .writes()
          .some(
            (write) =>
              write.startsWith('DELETE') &&
              plainDeleted.test(write.split(' ')[1].split('?')[0])
          ),
      ]).toEqual([step, true]);
    });

    test('--allow-failures reports the same ten ids and exits 0, with no request that holds one', () => {
      const real = tenant.run(
        `config delete --all ${scope} -y --allow-failures`
      );

      expect([step, real.status]).toEqual([step, 0]);
      for (const id of HOSTILE_IDS) {
        expect([
          step,
          id,
          real.stderr.includes(line(shownIdInSingleQuotes(id))),
          real.stdout.includes(line(shownIdInSingleQuotes(id))),
        ]).toEqual([step, id, true, false]);
      }
      expect([step, reachedAHostileId()]).toEqual([step, []]);
    });
  }
);

describe('the orphaned nodes, when the tenant lists ten ids that are not plain names, next to a journey that is kept', () => {
  // a journey that an OAuth2 client names is kept, so the step deletes the journeys one by one and then the orphaned
  // nodes, which is another code path than the regular delete of all journeys: it refuses the ten ids too
  const tenant = useTenant(() => ({
    ...tenantData({ clients: [clientNaming('Login')] }),
    nodes: {
      orphan1: 'PasswordCollectorNode',
      ...Object.fromEntries(
        HOSTILE_IDS.map((id) => [id, 'PasswordCollectorNode'])
      ),
    },
  }));

  test('the plan and the run name every one of them, send no request that holds one, and exit 1', () => {
    const plan = tenant.run('config delete --all --static -d');
    const real = tenant.run('config delete --all --static -y');

    expect([plan.status, real.status]).toEqual([1, 1]);
    for (const [what, run] of [
      ['plan', plan],
      ['run', real],
    ]) {
      expect([what, run.output]).toEqual([
        what,
        expect.stringContaining("Kept: journey 'Login' in realm 'alpha'"),
      ]);
      for (const id of HOSTILE_IDS) {
        expect([
          what,
          id,
          run.stderr.includes(
            `The orphaned node ${shownIdInSingleQuotes(id)} is listed in realm 'alpha' with an id`
          ),
        ]).toEqual([what, id, true]);
        // and the summary of the failed items names it with the id written out
        expect([
          what,
          id,
          run.output.includes(
            `  - orphaned node ${shownIdInSingleQuotes(id)} (PasswordCollectorNode) in realm 'alpha': its id is not a plain name`
          ),
        ]).toEqual([what, id, true]);
      }
    }
    expect(
      tenant.requests().filter((request) => /qa/.test(request.url))
    ).toEqual([]);
    expect(
      tenant
        .writes()
        .some((write) => /\/nodes\/PasswordCollectorNode\/orphan1$/.test(write))
    ).toBe(true);
  });
});

describe('script delete -a with a prefix or a filter, when the tenant lists ten ids that are not plain names', () => {
  // the delete of all scripts that match is one code path with filters and another without (the filter changes which
  // scripts are read, not how they are deleted): the ten ids are refused on both, in the plan and in the run
  const tenant = useTenant(() => ({
    scriptStore: [
      { name: 'HostileOk', _id: 's-1' },
      { name: 'Other', language: 'GROOVY', _id: 'o-1' },
      { name: 'Built In', default: true, _id: 'd-1' },
      ...HOSTILE_IDS.map((id, index) => ({
        name: `Hostile${index}`,
        _id: id,
      })),
    ],
  }));

  describe.each([
    ['a prefix', '-p Hostile'],
    ['a language', '--language javascript'],
  ])('selected with %s', (what, options) => {
    test('the plan and the run name every one of them as a failed item, send no request that holds one, delete the plain script and exit 1', () => {
      const plan = tenant.run(`script delete -a ${options} -d`, {
        realm: 'alpha',
      });
      const real = tenant.run(`script delete -a ${options} -y`, {
        realm: 'alpha',
      });

      expect([what, plan.status, real.status]).toEqual([what, 1, 1]);
      for (const [mode, run] of [
        ['plan', plan],
        ['run', real],
      ]) {
        for (const id of HOSTILE_IDS) {
          expect([
            what,
            mode,
            id,
            run.stderr.includes(
              `Script ${shownIdInSingleQuotes(id)} is listed in realm 'alpha' with an id`
            ),
          ]).toEqual([what, mode, id, true]);
        }
        expect(run.output).toMatch(/\b10 of 11 scripts failed/);
      }
      // the plan names the one script that the run deletes, and counts only that one
      expect(plan.output).toContain('Dry run: Deleting script HostileOk (s-1)');
      expect(plan.output).toMatch(/SOCIAL_IDP_PROFILE_TRANSFORMATION: 1$/m);
      expect([
        what,
        tenant.requests().filter((request) => /qa/.test(request.url)),
      ]).toEqual([what, []]);
      const writes = tenant.writes();
      expect(writes.filter((write) => /\/scripts\/s-1$/.test(write))).toEqual([
        expect.stringMatching(/^DELETE /),
      ]);
      // not the script that does not match, and not the default one
      expect(writes.some((write) => /\/scripts\/(o-1|d-1)$/.test(write))).toBe(
        false
      );
    });

    test('--allow-failures reports the same ten ids and exits 0, with no request that holds one', () => {
      const real = tenant.run(
        `script delete -a ${options} -y --allow-failures`,
        {
          realm: 'alpha',
        }
      );

      expect([what, real.status]).toEqual([what, 0]);
      expect(real.output).toMatch(/\b10 of 11 scripts failed/);
      expect([
        what,
        tenant.requests().filter((request) => /qa/.test(request.url)),
      ]).toEqual([what, []]);
    });
  });
});

describe('the orphaned nodes, when every one that the tenant lists is not a plain name', () => {
  // the nodes of no journey, none of them a plain name: nothing is deleted, every one is named, the step does not say
  // that there is no orphaned node, and the counts say that none would be (or was) deleted
  const orphans = (plain = []) =>
    Object.fromEntries(
      [...plain, ...HOSTILE_IDS].map((id) => [id, 'PasswordCollectorNode'])
    );
  const named = (run, id) =>
    run.stderr.includes(
      `The orphaned node ${shownIdInSingleQuotes(id)} is listed in realm 'alpha' with an id`
    );

  describe.each([
    [
      'config delete, the journeys deleted together',
      'config delete --all --static',
      false,
    ],
    [
      'config delete, a journey that is kept',
      'config delete --all --static',
      true,
    ],
    ['journey delete -a', 'journey delete -a', false],
  ])('%s', (what, command, keptJourney) => {
    const tenant = useTenant(() => ({
      ...tenantData(keptJourney ? { clients: [clientNaming('Login')] } : {}),
      nodes: orphans(),
    }));

    test('the plan and the run name all ten, never say that no orphaned node was found, send no request that holds one, and exit 1', () => {
      const plan = tenant.run(`${command} -d`);
      const real = tenant.run(`${command} -y`);

      expect([what, plan.status, real.status]).toEqual([what, 1, 1]);
      for (const [mode, run] of [
        ['plan', plan],
        ['run', real],
      ]) {
        for (const id of HOSTILE_IDS) {
          expect([what, mode, id, named(run, id)]).toEqual([
            what,
            mode,
            id,
            true,
          ]);
        }
        expect([what, mode, run.output]).not.toEqual([
          what,
          mode,
          expect.stringContaining('No orphaned nodes found'),
        ]);
        expect(run.output).not.toContain('No orphaned nodes found');
      }
      expect([
        what,
        tenant.requests().filter((request) => /qa/.test(request.url)),
      ]).toEqual([what, []]);
    });
  });

  describe('journey delete -a, next to one plain orphaned node', () => {
    const tenant = useTenant(() => ({
      ...tenantData(),
      nodes: orphans(['orphan1']),
    }));

    test('the plan counts the one that would be deleted and the run the one that was, not the ten that are refused', () => {
      const plan = tenant.run('journey delete -a -d');
      const real = tenant.run('journey delete -a -y');

      expect([plan.status, real.status]).toEqual([1, 1]);
      expect(plan.output).toContain(
        'Orphaned nodes that would be deleted: 1 ('
      );
      expect(real.output).toContain('Orphaned nodes deleted: 1\n');
      // the summary of the failed items names each refused node with its id written out
      for (const id of HOSTILE_IDS) {
        for (const run of [plan, real]) {
          expect([
            id,
            run.output.includes(
              `  - orphaned node ${shownIdInSingleQuotes(id)} (PasswordCollectorNode) in realm 'alpha': its id is not a plain name`
            ),
          ]).toEqual([id, true]);
        }
      }
      expect(
        tenant
          .writes()
          .filter((write) => /\/nodes\/PasswordCollectorNode\//.test(write))
      ).toEqual([expect.stringMatching(/\/orphan1$/)]);
    });
  });
});

describe('secretstore mapping delete -a, when the tenant lists a mapping whose id is not a plain name', () => {
  // the id of a mapping is what goes into the path of its delete; its label (the secret id) is what the plan shows.
  // The tenant lists the mapping `fine` with the id `qa/x`: the id is checked, not the label.
  const mappings = [
    { secretId: 'am.a', aliases: ['a1'] },
    { _id: 'qa/x', secretId: 'fine', aliases: ['x1'] },
  ];
  const tenant = useTenant(() => ({
    secretStores: {
      stores: [{ _id: 'ESV', type: 'GoogleSecretManagerSecretStoreProvider' }],
      mappings: { ESV: mappings },
    },
  }));
  const store = 'GoogleSecretManagerSecretStoreProvider';

  test('the plan names the mapping by its id, counts only the one that would be deleted, and exits 1; the run deletes the other one', () => {
    const plan = tenant.run(`secretstore mapping delete -i ESV -a -d`, {
      realm: 'alpha',
    });
    const real = tenant.run(`secretstore mapping delete -i ESV -a -y`, {
      realm: 'alpha',
    });

    expect([plan.status, real.status]).toEqual([1, 1]);
    for (const run of [plan, real]) {
      expect(run.stderr).toContain(
        "Secret store mapping 'qa/x' is listed in secret store 'ESV' with an id"
      );
      expect(run.output).toContain('mapping fine (qa/x)');
    }
    expect(plan.output).toContain('1 mapping would be deleted.');
    expect(
      tenant.requests().filter((request) => /qa/.test(request.url))
    ).toEqual([]);
    expect(tenant.writes()).toEqual([
      expect.stringMatching(/^DELETE .*\/mappings\/am\.a$/),
    ]);
  });

  const storeLookups = () =>
    tenant.urls().filter((url) => /\/secrets\/stores\/[^/]+\/ESV$/.test(url));

  test('a type that was given is the type of the requests: the store is not looked up to find its type', () => {
    const typed = tenant.run(
      `secretstore mapping delete -i ESV -t ${store} -a -y --allow-failures`,
      { realm: 'alpha' }
    );

    expect(typed.status).toBe(0);
    expect(storeLookups()).toEqual([]);
    expect(
      tenant.urls().some((url) => url.includes(`/stores/${store}/ESV/mappings`))
    ).toBe(true);
  });

  test('without a type the store is looked up once, to find its type (the control of the test above)', () => {
    const untyped = tenant.run(
      `secretstore mapping delete -i ESV -a -y --allow-failures`,
      { realm: 'alpha' }
    );

    expect(untyped.status).toBe(0);
    expect(storeLookups()).toHaveLength(1);
  });
});

describe('a display name or a script name that holds a text direction control', () => {
  // a name is shown and never put into a path, so a right-to-left override in it is no reason to refuse; but it would
  // reorder the line that a terminal shows, so every message that shows the name writes the character out
  const RLO = '\u202e';
  const tenant = useTenant(() => ({
    scriptStore: [{ name: `bidi${RLO}txt`, _id: 's-1' }],
    secretStores: {
      stores: [{ _id: 'ESV', type: 'GoogleSecretManagerSecretStoreProvider' }],
      // the id of this mapping is a plain name, its label (the secret id) is not
      mappings: {
        ESV: [{ _id: 'plainmap', secretId: `bidi${RLO}x`, aliases: ['a1'] }],
      },
    },
    answerRequests: [
      {
        method: 'GET',
        path: '/node-designer/node-type/plainnode-1',
        body: { _id: 'plainnode-1', displayName: `bidi${RLO}txt` },
      },
      {
        method: 'GET',
        path: '/node-designer/node-type',
        body: customNodeList(['plainnode'], () => `bidi${RLO}txt`),
      },
    ],
  }));
  const rawTextDirectionControl = /[\u202a-\u202e\u2066-\u2069]/;

  test('the failure of a custom node delete (the tenant does not answer it) names the node with the character written out, in the message and in the summary', () => {
    const run = tenant.run('node delete -a -y');

    expect(run.status).toBe(1);
    expect(run.output).toContain('Error deleting custom node bidi\\u202etxt');
    expect(run.output).toMatch(/1 of 1 custom nodes? failed/);
    expect(run.output).not.toMatch(rawTextDirectionControl);
  });

  test('the plan of a delete of all custom nodes and the plan of a delete of all scripts write the character out', () => {
    const nodes = tenant.run('node delete -a -d');
    const scripts = tenant.run('script delete -a -d', { realm: 'alpha' });

    expect(nodes.status).toBe(0);
    expect(nodes.output).toContain(
      'Dry run: Deleting node with displayName bidi\\u202etxt'
    );
    expect(scripts.status).toBe(0);
    expect(scripts.output).toContain(
      'Dry run: Deleting script bidi\\u202etxt (s-1)'
    );
    expect(nodes.output + scripts.output).not.toMatch(rawTextDirectionControl);
  });

  test('the dry run of one custom node, by its id and by its display name, writes the character out', () => {
    const byId = tenant.run('node delete -i plainnode -d');
    const byName = tenant.run(['node', 'delete', '-n', `bidi${RLO}txt`, '-d']);

    for (const run of [byId, byName]) {
      expect(run.status).toBe(0);
      expect(run.output).toContain(
        'Dry run: Deleting node with displayName bidi\\u202etxt'
      );
      expect(run.output).not.toMatch(rawTextDirectionControl);
    }
  });

  test('the plan of a delete of all secret store mappings writes the character of the label out', () => {
    const plan = tenant.run('secretstore mapping delete -i ESV -a -d', {
      realm: 'alpha',
    });

    expect(plan.status).toBe(0);
    expect(plan.output).toContain(
      "Dry run: Deleting secret store mapping 'bidi\\u202ex' from secret store 'ESV'"
    );
    expect(plan.output).toContain('1 mapping would be deleted.');
    expect(plan.output).not.toMatch(rawTextDirectionControl);
  });
});

describe('script delete -a, when the names of the scripts hold a text direction control or a line separator', () => {
  // the summary of the failed scripts names each one: a script that the tenant did not delete (a 500) by its name, a
  // script that was refused by its name and id. Every name is written out, so that no line is reordered or broken.
  const tenant = useTenant(() => ({
    scriptStore: [
      { name: 'bidi\u202etxt', _id: 's-1' },
      { name: 'ls\u2028sep', _id: 's-2' },
      { name: 'ok', _id: 's-3' },
      { name: 'refused\u202ename', _id: 'qa/x' },
    ],
    answerRequests: ['s-1', 's-2'].map((id) => ({
      method: 'DELETE',
      path: `/scripts/${id}`,
      status: 500,
      body: { code: 500, message: 'boom' },
    })),
  }));
  const rawControl = /[\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

  test.each([
    ['all of them', '', 'Deleted 1 non-default scripts.'],
    [
      'the ones that a filter selects',
      ' --language javascript',
      'Deleted 1 of 4 matching non-default scripts.',
    ],
  ])(
    '%s: the summary names each failed script with the characters written out',
    (what, options, deleted) => {
      const run = tenant.run(`script delete -a -y${options}`, {
        realm: 'alpha',
      });

      expect([what, run.status]).toEqual([what, 1]);
      expect(run.output).toMatch(/\b3 of 4 scripts failed/);
      expect(run.output).toContain('  - bidi\\u202etxt: boom');
      expect(run.output).toContain('  - ls\\u2028sep: boom');
      expect(run.output).toContain(
        '  - script refused\\u202ename (qa/x): its id is not a plain name'
      );
      // the one script that was deleted is counted
      expect([what, run.output.includes(deleted)]).toEqual([what, true]);
      expect([what, rawControl.test(run.output)]).toEqual([what, false]);
      expect(
        tenant.writes().filter((write) => /\/scripts\/s-3$/.test(write))
      ).toHaveLength(1);
      expect(tenant.requests().filter((r) => /qa/.test(r.url))).toEqual([]);
    }
  );

  test('--allow-failures names the same scripts and exits 0', () => {
    const run = tenant.run('script delete -a -y --allow-failures', {
      realm: 'alpha',
    });

    expect(run.status).toBe(0);
    expect(run.output).toContain('  - bidi\\u202etxt: boom');
    expect(run.output).toContain(
      '  - script refused\\u202ename (qa/x): its id is not a plain name'
    );
    expect(run.output).not.toMatch(rawControl);
  });

  test('the plan names the script that was refused with the characters written out, and counts only the ones that would be deleted', () => {
    const plan = tenant.run('script delete -a -d', { realm: 'alpha' });

    expect(plan.status).toBe(1);
    expect(plan.output).toContain(
      '  - script refused\\u202ename (qa/x): its id is not a plain name'
    );
    expect(plan.output).toContain(
      'Dry run: Deleting script bidi\\u202etxt (s-1)'
    );
    expect(plan.output).not.toMatch(rawControl);
  });
});

describe('script delete -a -d, when every script that the tenant lists is refused', () => {
  const tenant = useTenant(() => ({
    scriptStore: [
      { name: 'First', _id: 'qa/x' },
      { name: 'Second', _id: 'qa?y' },
    ],
  }));

  test('the plan names both, says nothing is deleted and prints no summary of what would be deleted', () => {
    const plan = tenant.run('script delete -a -d', { realm: 'alpha' });

    expect(plan.status).toBe(1);
    expect(plan.output).toMatch(/\b2 of 2 scripts failed/);
    expect(plan.output).toContain(
      '  - script First (qa/x): its id is not a plain name'
    );
    expect(plan.output).not.toContain('Dry run: Deleting script');
    // a header with no row under it would say that something is planned
    expect(plan.output).not.toContain('Scripts Deletion Summary by Type');
    expect(tenant.writes()).toEqual([]);
  });
});

describe.each([
  ['a number', '123', '123'],
  ['an object', '{"a":1}', '[object Object]'],
  ['an array', '[1]', '1'],
  ['true', 'true', 'true'],
])(
  'the trusted JWT issuers, when the tenant lists one whose id is %s',
  (what, json, shown) => {
    // a listing that is not text is no plain name and is one failed item, in the plan as in the run (the plan sorts the
    // issuers by id first, which must not throw for it)
    const tenant = useTenant(() => ({
      ...tenantData(),
      trustedIssuers: [
        { _id: 'good', issuer: null, allowedSubjects: null },
        { _id: JSON.parse(json), issuer: null, allowedSubjects: null },
      ],
    }));

    test.each([
      ['oauth issuer delete -a', 'alpha'],
      ['config delete --all --dynamic', undefined],
    ])(
      '%s: the plan and the run name it as the one failed item, exit 1, no error text, the other one is deleted by the run',
      (command, realm) => {
        const plan = tenant.run(`${command} -d`, { realm });
        const real = tenant.run(`${command} -y`, { realm });

        expect([what, command, plan.status, real.status]).toEqual([
          what,
          command,
          1,
          1,
        ]);
        for (const run of [plan, real]) {
          expect(run.output).toContain(
            `The trusted JWT issuer '${shown}' is listed in realm 'alpha' with an id that is not a plain name`
          );
          expect(run.output).toContain(
            `  - issuer ${shown}: its id is not a plain name`
          );
          expect(run.output).toMatch(/\b1 of 2 issuers failed/);
          expect(run.output).not.toMatch(/localeCompare|TypeError/);
          expect(run.output).not.toContain(
            'Error reading the trusted JWT issuers'
          );
        }
        const deletes = tenant
          .writes()
          .filter((write) => /\/TrustedJwtIssuer\//.test(write));
        expect(deletes).toEqual([
          expect.stringMatching(/\/TrustedJwtIssuer\/good$/),
        ]);
      }
    );
  }
);

describe('a journey that a SAML provider names', () => {
  const tenant = useTenant(() => ({
    ...tenantData(),
    samlProviders: [REMOTE_SAML, HOSTED_SAML],
  }));
  const deleted = (journey) =>
    tenant
      .writes()
      .some((write) =>
        new RegExp(`^DELETE .*/realms/alpha/.*/trees/${journey}$`).test(write)
      );

  test.each([
    ['', 'config delete --all --static -y'],
    [
      ' with --allow-failures',
      'config delete --all --static -y --allow-failures',
    ],
    [' in the plan', 'config delete --all --static -d'],
  ])(
    'a remote and a hosted provider keep Checkout and Payment, the others are deleted, and the exit code is 1%s',
    (_what, line) => {
      const result = tenant.run(line);

      expect(result.status).toBe(1);
      expect(result.output).toContain(
        "Kept: journey 'Checkout' in realm 'alpha'"
      );
      expect(result.output).toContain(
        "Kept: journey 'Payment' in realm 'alpha'"
      );
      expect(result.output).toContain("SAML provider 'urn:zion:sp'");
      expect(result.output).toContain("SAML provider 'urn:zion:hosted'");
      expect(deleted('Checkout')).toBe(false);
      expect(deleted('Payment')).toBe(false);
      if (!line.endsWith('-d')) expect(deleted('Login')).toBe(true);
    }
  );

  test('--force clears the providers and then deletes the journeys: exit 0', () => {
    const result = tenant.run('config delete --all --static -y --force');

    expect(result.status).toBe(0);
    expect(deleted('Checkout')).toBe(true);
    expect(deleted('Payment')).toBe(true);
    const writes = tenant.writes();
    const cleared = writes.findIndex(
      (write) => write.startsWith('PUT') && write.includes('/saml2/')
    );
    expect(cleared).toBeGreaterThanOrEqual(0);
    expect(cleared).toBeLessThan(
      writes.findIndex((write) => write.includes('/trees/Checkout'))
    );
  });
});

describe('a journey that an AI agent names', () => {
  const tenant = useTenant(
    () => {
      const data = tenantData();
      delete data.agents;
      return {
        ...data,
        aiAgents: [aiAgentNaming('Login')],
        agentTypes: ['AIAgent'],
      };
    },
    { classic: true }
  );
  const loginDeleted = () =>
    tenant
      .writes()
      .some((write) =>
        /^DELETE .*\/realms\/alpha\/.*\/trees\/Login$/.test(write)
      );

  test.each([
    ['', 'config delete --all --static -y'],
    [
      ' with --allow-failures',
      'config delete --all --static -y --allow-failures',
    ],
    [' in the plan', 'config delete --all --static -d'],
  ])('keeps Login, and the exit code is 1%s', (_what, line) => {
    const result = tenant.run(line, { realm: undefined });

    expect(result.status).toBe(1);
    expect(result.output).toContain("Kept: journey 'Login' in realm 'alpha'");
    expect(result.output).toContain("AI agent 'zion-agent'");
    expect(loginDeleted()).toBe(false);
  });
});

describe('a journey whose holders cannot be read', () => {
  // the list of the OAuth2 clients answers 500: nothing is known about any journey
  const tenant = useTenant(() => ({
    ...tenantData({ clients: [clientNaming('Payment')] }),
    failRequests: [{ method: 'GET', path: '/agents/OAuth2Client' }],
  }));
  const journeyDeletes = () =>
    tenant.writes().filter((write) => stepOfWrite(write) === 'journeys');

  test.each([
    ['without --force', 'config delete --all --static -y'],
    ['with --force', 'config delete --all --static -y --force'],
    [
      'with --force and --allow-failures',
      'config delete --all --static -y --force --allow-failures',
    ],
  ])(
    '%s every journey is kept: no journey is deleted, nothing is cleared, the exit code is 1',
    (_what, line) => {
      const result = tenant.run(line);

      expect(result.status).toBe(1);
      for (const journey of ['Login', 'Checkout', 'Payment']) {
        expect(result.output).toContain(
          `Kept: journey '${journey}' in realm 'alpha'`
        );
      }
      expect(result.output).toContain('could not be read');
      expect(
        journeyDeletes().filter((write) => write.includes('/trees/'))
      ).toEqual([]);
      // nothing was cleared in a holder either
      expect(
        tenant
          .writes()
          .filter(
            (write) =>
              write.startsWith('PUT') && /\/agents\/|\/saml2\//.test(write)
          )
      ).toEqual([]);
    }
  );

  test('with --force the output says that --force does not delete it either, which the regular journey delete --force does', () => {
    const result = tenant.run('config delete --all --static -y --force');

    expect(result.output).toContain('and --force does not delete it either');
  });
});

/**
 * A holder (an OAuth2 client, a SAML provider or an AI agent) whose delete fails
 * is still there, and so is the journey that it names: `--allow-failures`
 * forgives the failed delete and not the journey that is kept because of it.
 * Without this the journey would be deleted next to a holder that names it: for
 * an AI agent that leaves an agent that can no longer be changed, for a client
 * or a provider Access Management refuses the delete and that is one more
 * failure that `--allow-failures` forgives.
 */
describe('a holder whose delete failed and was forgiven still names its journey, so the journey is kept', () => {
  const cases = [
    [
      'an AI agent that names Payment',
      () => tenantData({ aiAgents: [aiAgentNaming('Payment')] }),
      '/AIAgent/zion-agent',
      'Payment',
      'Login',
      "AI agent 'zion-agent'",
    ],
    [
      'an AI agent that names Login',
      () => tenantData({ aiAgents: [aiAgentNaming('Login')] }),
      '/AIAgent/zion-agent',
      'Login',
      'Payment',
      "AI agent 'zion-agent'",
    ],
    [
      'an OAuth2 client that names Payment',
      () => tenantData({ clients: [clientNaming('Payment')] }),
      '/OAuth2Client/rp',
      'Payment',
      'Login',
      "OAuth2 client 'rp'",
    ],
    [
      'a SAML provider that names Checkout, and that no circle lists',
      () => ({ ...tenantData(), samlProviders: [REMOTE_SAML] }),
      '/realm-config/saml2/remote/',
      'Checkout',
      'Login',
      "SAML provider 'urn:zion:sp'",
    ],
  ];
  describe.each(cases)(
    '%s',
    (_what, data, failing, journey, otherJourney, holder) => {
      const tenant = useTenant(() => ({
        ...data(),
        failRequests: [{ method: 'DELETE', path: failing }],
      }));
      const deleted = (name) =>
        tenant
          .writes()
          .some((write) =>
            new RegExp(`^DELETE .*/realms/alpha/.*/trees/${name}$`).test(write)
          );

      test('--allow-failures forgives the failed delete and not the kept journey: exit 1, no delete of the journey, the others go on', () => {
        const result = tenant.run('config delete --all -y --allow-failures');

        expect(result.status).toBe(1);
        expect(result.output).toContain(
          `Kept: journey '${journey}' in realm 'alpha'`
        );
        expect(result.output).toContain(holder);
        expect(
          tenant.writes().some((write) => write.includes(failing))
        ).toBe(true);
        expect(deleted(journey)).toBe(false);
        expect(deleted(otherJourney)).toBe(true);
        // the steps after the journeys ran
        expect(tenant.writes().map(stepOfWrite)).toEqual(
          expect.arrayContaining(['variables'])
        );
      });

      test('without --allow-failures it is the same: exit 1, and the journey is not deleted', () => {
        const result = tenant.run('config delete --all -y');

        expect(result.status).toBe(1);
        expect(result.output).toContain(
          `Kept: journey '${journey}' in realm 'alpha'`
        );
        expect(deleted(journey)).toBe(false);
      });

      test('a plan does not know that the delete will fail: it keeps nothing, sends no write, and exits 0', () => {
        const result = tenant.run('config delete --all -d');

        expect(result.status).toBe(0);
        expect(tenant.writes()).toEqual([]);
        expect(result.output).not.toContain('Kept:');
      });
    }
  );

  describe('a holder that names no journey', () => {
    const tenant = useTenant(() => ({
      ...tenantData(),
      failRequests: [{ method: 'DELETE', path: '/AIAgent/ai-a' }],
    }));

    test('is forgiven by --allow-failures as any failed delete is: exit 0, nothing is kept, every journey is deleted', () => {
      const result = tenant.run('config delete --all -y --allow-failures');

      expect(result.status).toBe(0);
      expect(result.output).not.toContain('Kept:');
      expect(
        tenant
          .writes()
          .filter((write) => /\/authenticationtrees\/trees\/[^/]+$/.test(write))
      ).toHaveLength(3);
    });

    test('is a failed delete without it: exit 1', () => {
      expect(tenant.run('config delete --all -y').status).toBe(1);
    });
  });
});

/**
 * An object that a step SPARES because the run logs in as it (an OAuth2 client
 * or an AI agent) is still there, and it may name a journey: the journey is
 * kept (exit 1, which `--allow-failures` does not forgive), and `--force` does
 * not clear the identity of the run, so the journey stays kept also with it. A
 * SAML provider is never spared, so it is not a case here.
 */
describe('a journey that the identity of the run names', () => {
  const identityClient = () => ({
    ...clientNaming('Login'),
    _id: 'idmAdminClient',
  });
  const identityAiAgent = (journey) => ({
    ...aiAgentNaming(journey),
    _id: 'test-account',
  });
  const cases = [
    [
      'the OAuth2 client that the run logs in through',
      () => tenantData({ clients: [identityClient(), { _id: 'rp-a' }] }),
      /\/agents\/OAuth2Client\/idmAdminClient/,
      "Keeping OAuth2 client 'idmAdminClient'",
    ],
    [
      'the AI agent of the service account that logs in',
      () => tenantData({ aiAgents: [identityAiAgent('Login')] }),
      /\/agents\/AIAgent\/test-account/,
      "Keeping AI agent 'test-account'",
    ],
  ];
  describe.each(cases)('%s names Login', (_what, data, touched, keeping) => {
    const tenant = useTenant(() => data());
    const loginDeleted = () =>
      tenant
        .writes()
        .some((write) =>
          /^DELETE .*\/realms\/alpha\/.*\/trees\/Login$/.test(write)
        );
    const holderWritten = () =>
      tenant.writes().filter((write) => touched.test(write));

    test.each([
      ['-y', 'config delete --all -y'],
      ['-y --allow-failures', 'config delete --all -y --allow-failures'],
      ['-y --force', 'config delete --all -y --force'],
      [
        '-y --force --allow-failures',
        'config delete --all -y --force --allow-failures',
      ],
    ])(
      '%s: Login is kept, exit 1, nothing is sent for it and nothing is cleared in the identity, the other journeys go on',
      (_flags, line) => {
        const result = tenant.run(line);

        expect(result.status).toBe(1);
        expect(result.output).toContain(keeping);
        expect(result.output).toContain(
          "Kept: journey 'Login' in realm 'alpha'"
        );
        expect(result.output).toContain('the identity this run uses');
        expect(loginDeleted()).toBe(false);
        // the identity is neither deleted nor cleared (a clear is a PUT)
        expect(holderWritten()).toEqual([]);
        expect(
          tenant
            .writes()
            .some((write) => /\/trees\/(Checkout|Payment)$/.test(write))
        ).toBe(true);
        if (line.includes('--force')) {
          expect(result.output).toContain('also with --force');
        }
      }
    );

    test.each([
      ['-d', 'config delete --all -d'],
      ['-d --force', 'config delete --all -d --force'],
    ])(
      '%s: the plan keeps it too and exits 1, as the run does, and sends nothing',
      (_flags, line) => {
        const result = tenant.run(line);

        expect(result.status).toBe(1);
        expect(result.output).toContain(
          "Kept: journey 'Login' in realm 'alpha'"
        );
        expect(result.output).not.toContain(
          "Dry run: would delete journey 'Login'"
        );
        expect(tenant.writes()).toEqual([]);
      }
    );
  });

  describe('next to an ordinary holder that names another journey', () => {
    const tenant = useTenant(() =>
      tenantData({
        aiAgents: [
          identityAiAgent('Login'),
          { ...aiAgentNaming('Payment'), _id: 'ai-other' },
        ],
      })
    );

    test('only the journey of the identity is kept: the other holder is deleted first, so its journey goes', () => {
      const result = tenant.run('config delete --all -y');

      expect(result.status).toBe(1);
      const trees = tenant
        .writes()
        .filter((write) => /\/trees\/[^/]+$/.test(write))
        .map((write) => write.split('/').pop());
      expect(trees).toContain('Payment');
      expect(trees).toContain('Checkout');
      expect(trees).not.toContain('Login');
      expect(
        tenant.writes().filter((write) => write.includes('/AIAgent/ai-other'))
      ).toHaveLength(1);
    });
  });

  describe('the control: a client that is not the identity, with --force', () => {
    const tenant = useTenant(() =>
      tenantData({ clients: [{ ...clientNaming('Login'), _id: 'rp-a' }] })
    );

    test('is deleted before the journey it names, as before: exit 0, nothing kept', () => {
      const result = tenant.run('config delete --all -y --force');

      expect(result.status).toBe(0);
      expect(result.output).not.toContain('Kept:');
    });
  });
});

/**
 * The plan is as exact as the run about an identity that the run spares: only
 * the journeys that the identity itself names are kept. An identity that names
 * nothing keeps nothing, and the journey of an ordinary holder that the run
 * deletes first goes, in the plan as in the run.
 */
describe('a spared identity next to an ordinary holder: the plan and the run agree', () => {
  const cases = [
    [
      'an OAuth2 client of the run that names nothing, and a client that names Payment',
      () =>
        tenantData({
          clients: [{ _id: 'idmAdminClient' }, clientNaming('Payment')],
        }),
    ],
    [
      'an AI agent of the run that names nothing, and an AI agent that names Payment',
      () =>
        tenantData({
          aiAgents: [
            {
              _id: 'test-account',
              _type: { _id: 'AIAgent', name: 'AIAgent', collection: true },
            },
            { ...aiAgentNaming('Payment'), _id: 'ai-other' },
          ],
        }),
    ],
  ];
  describe.each(cases)('%s', (_what, data) => {
    const tenant = useTenant(() => data());
    const trees = () =>
      tenant
        .writes()
        .filter((write) => /\/trees\/[^/]+$/.test(write))
        .map((write) => write.split('/').pop());

    test.each([
      ['-d', 'config delete --all -d'],
      ['-d --force', 'config delete --all -d --force'],
      ['-y', 'config delete --all -y'],
      ['-y --allow-failures', 'config delete --all -y --allow-failures'],
    ])('%s: exit 0, nothing is kept, Payment goes', (flags, line) => {
      const result = tenant.run(line);

      expect(result.status).toBe(0);
      expect(result.output).not.toContain('Kept:');
      expect(result.output).toContain('Keeping');
      if (flags.startsWith('-y')) {
        expect(trees()).toEqual(
          expect.arrayContaining(['Login', 'Checkout', 'Payment'])
        );
      } else {
        expect(tenant.writes()).toEqual([]);
      }
    });

    test('the plan names the same journeys as the run deletes', () => {
      const plan = tenant.run('config delete --all -d');
      const run = tenant.run('config delete --all -y');

      expect(plan.status).toBe(run.status);
      for (const journey of ['Login', 'Checkout', 'Payment']) {
        expect(plan.output).toContain(journey);
      }
    });
  });

  describe('an identity that names Login next to an ordinary holder that names Payment', () => {
    const tenant = useTenant(() =>
      tenantData({
        clients: [
          { ...clientNaming('Login'), _id: 'idmAdminClient' },
          { ...clientNaming('Payment'), _id: 'rp-b' },
        ],
      })
    );

    test.each([
      ['-d', 'config delete --all -d'],
      ['-y', 'config delete --all -y'],
    ])(
      '%s: exit 1, only Login is kept, and Payment, named by a client that the run deletes first, is not',
      (flags, line) => {
        const result = tenant.run(line);

        expect(result.status).toBe(1);
        expect(result.output).toContain(
          "Kept: journey 'Login' in realm 'alpha'"
        );
        expect(result.output).not.toContain(
          "Kept: journey 'Payment' in realm 'alpha'"
        );
        if (flags === '-y') {
          expect(
            tenant
              .writes()
              .some((write) => /\/trees\/Payment$/.test(write))
          ).toBe(true);
        }
      }
    );
  });
});

/**
 * A circle of trust can list a provider that this command cannot look up: only
 * SAML 2.0 providers are read and deleted, so an entry such as
 * `<id>|wsfed` (or one with no ending) counts as a provider that exists. The
 * circle is kept (exit 1, which `--allow-failures` does not forgive) and only
 * `--force` deletes it, in a plan and in a run.
 */
describe('a circle of trust that lists a provider that is not SAML 2.0', () => {
  const tenant = useTenant(() => ({
    ...tenantData({
      circlesOfTrust: {
        alpha: [
          { _id: 'wsfed-only', trustedProviders: ['urn:wsfed:rp|wsfed'] },
          {
            _id: 'wsfed-dangling',
            trustedProviders: ['urn:wsfed:rp|wsfed', 'urn:gone|saml2'],
          },
          {
            _id: 'wsfed-existing',
            trustedProviders: ['urn:wsfed:rp|wsfed', 'urn:zion:sp|saml2'],
          },
          { _id: 'bare', trustedProviders: ['urn:bare'] },
          { _id: 'saml-dangling', trustedProviders: ['urn:gone|saml2'] },
          { _id: 'none', trustedProviders: [] },
        ],
      },
    }),
    samlProviders: [REMOTE_SAML],
  }));
  const circleDeletes = () =>
    tenant
      .writes()
      .filter((write) => write.includes('/circlesoftrust/'))
      .map((write) => write.split('/').pop());
  const KEPT = ['wsfed-only', 'wsfed-dangling', 'wsfed-existing', 'bare'];

  test.each([
    ['-y', 'config delete --all -y'],
    ['-y --allow-failures', 'config delete --all -y --allow-failures'],
  ])(
    '%s: the four circles are kept, the two that list nothing that exists are deleted, exit 1',
    (_flags, line) => {
      const result = tenant.run(line);

      expect(result.status).toBe(1);
      expect(circleDeletes()).toEqual(['saml-dangling', 'none']);
      for (const kept of KEPT) {
        expect(result.output).toContain(
          `Keeping circle of trust '${kept}' in realm 'alpha': it still lists`
        );
      }
      expect(result.output).toContain(
        "the provider 'urn:wsfed:rp|wsfed', which is not SAML 2.0 and cannot be looked up, so it counts as one that exists. Use --force to delete it anyway, the provider stays."
      );
      expect(result.output).toContain("the provider 'urn:bare'");
    }
  );

  test('-d: the plan keeps the same four and exits 1, and sends nothing', () => {
    const result = tenant.run('config delete --all -d');

    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
    for (const kept of KEPT) {
      expect(result.output).toContain(
        `Keeping circle of trust '${kept}' in realm 'alpha'`
      );
    }
    expect(result.output).toContain(
      "Dry run: would delete circle of trust 'saml-dangling' in realm 'alpha'"
    );
    expect(result.output).not.toContain(
      "would delete circle of trust 'wsfed-only'"
    );
  });

  test('the plan and the run keep the same circles', () => {
    const plan = tenant.run('config delete --all -d');
    const run = tenant.run('config delete --all -y');

    const keptLines = (output) =>
      output
        .split('\n')
        .filter((line) => line.startsWith('Keeping circle of trust'));
    expect(keptLines(plan.output)).toEqual(keptLines(run.output));
    expect(keptLines(run.output)).toHaveLength(4);
  });

  test('a kept circle does not hold back the journey that a deleted provider names: the plan and the run both delete Checkout, and only the step of the SAML providers fails', () => {
    const plan = tenant.run('config delete --all -d');
    const run = tenant.run('config delete --all -y');

    expect(plan.status).toBe(1);
    expect(run.status).toBe(1);
    expect(plan.output).toContain(
      "Dry run: would delete journey 'Checkout' in realm 'alpha'"
    );
    expect(plan.output).not.toContain("Kept: journey 'Checkout'");
    expect(
      tenant.writes().some((write) => /\/trees\/Checkout$/.test(write))
    ).toBe(true);
    for (const output of [plan.output, run.output]) {
      expect(output).toMatch(/\b1 of \d+ steps failed/);
    }
  });

  test('-y --force: every circle is deleted, the providers stay, the lines name them and say why, exit 0', () => {
    const result = tenant.run('config delete --all -y --force');

    expect(result.status).toBe(0);
    expect(circleDeletes()).toEqual([
      'wsfed-only',
      'wsfed-dangling',
      'wsfed-existing',
      'bare',
      'saml-dangling',
      'none',
    ]);
    expect(result.output).toContain(
      "Deleted circle of trust 'wsfed-only' in realm 'alpha' (trusted providers: urn:wsfed:rp|wsfed; it still lists the provider 'urn:wsfed:rp|wsfed', which is not SAML 2.0 and cannot be looked up, so it counts as one that exists, and --force deletes it anyway)."
    );
    expect(result.output).toContain(
      "Deleted circle of trust 'wsfed-existing' in realm 'alpha' (trusted providers: urn:wsfed:rp|wsfed, urn:zion:sp;"
    );
    expect(result.output).not.toContain('Keeping circle of trust');
  });

  test('-d --force: nothing is sent, every circle is planned, exit 0', () => {
    const result = tenant.run('config delete --all -d --force');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    for (const circle of [...KEPT, 'saml-dangling', 'none']) {
      expect(result.output).toContain(
        `Dry run: would delete circle of trust '${circle}' in realm 'alpha'`
      );
    }
  });
});

/**
 * A realm whose server does not offer the agent type `AIAgent` has no AI
 * agents: the list of them answers 404, which the library 5.0.0-71 gives no
 * other question for (its type list leaves the AI agents out), and the step
 * says so in one line instead of failing in every realm. A realm that offers
 * them, as the fake does for the realms that serve AI agents, is asked once
 * and its AI agents are deleted.
 */
describe('a realm whose server does not offer the AI agent type', () => {
  // the fake answers an empty collection for a list it holds no data for: a server that does not offer the type answers 404
  const notOffered = [
    {
      method: 'GET',
      path: '/realm-config/agents/AIAgent',
      status: 404,
      body: { code: 404, reason: 'Not Found', message: 'Not Found' },
    },
  ];
  const cloud = useTenant(() => ({
    ...tenantData(),
    aiAgents: undefined,
    answerRequests: notOffered,
  }));
  const classic = useTenant(
    () => {
      // no agent type list at all: the deployment answers 404, as one without the endpoint does
      const data = tenantData();
      delete data.agents;
      return { ...data, aiAgents: undefined, answerRequests: notOffered };
    },
    { classic: true }
  );
  const SKIPPED =
    "Skipped: the server does not offer the agent type 'AIAgent' in realm 'alpha', so it has no AI agents.";

  test.each([
    ['a plan', '-d'],
    ['a run', '-y'],
  ])('%s on Identity Cloud: one line, no failure, the list of the AI agents answers 404 to the step and to the look-up of the ESVs, exit 0', (_what, flag) => {
    const result = cloud.run(`config delete --all ${flag}`);

    expect(result.status).toBe(0);
    expect(result.output).toContain(SKIPPED);
    expect(result.output).not.toContain('Error reading the AI agents');
    expect(
      cloud
        .requests()
        .filter((request) => request.url.includes('/agents/AIAgent'))
        .map((request) => request.method)
    ).toEqual(['GET', 'GET']);
    if (flag === '-y') {
      // the agents of the realm are deleted as before
      expect(cloud.writes()).toContain(
        'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/WebAgent/web-a'
      );
    }
  });

  test.each([
    ['a plan', '-d'],
    ['a run', '-y'],
  ])('%s on a classic deployment: the same line, and the step of the agents is no failure (the CORS step is the one that this fake cannot serve)', (_what, flag) => {
    const result = classic.run(`config delete --all ${flag}`);

    expect(result.output).toContain(SKIPPED);
    expect(result.output).not.toContain('Error reading the AI agents');
    expect(result.output).not.toMatch(/steps? failed:[^\n]*agents and AI agents/);
    expect(
      classic
        .requests()
        .filter((request) => request.url.includes('/agents/AIAgent'))
        .map((request) => request.method)
    ).toEqual(['GET']);
  });

  test('--allow-failures changes nothing about it: the line is there and it is no failure to forgive', () => {
    const result = cloud.run('config delete --all -y --allow-failures');

    expect(result.status).toBe(0);
    expect(result.output).toContain(SKIPPED);
    expect(result.output).not.toContain('--allow-failures');
  });
});

/**
 * IDM keeps entities with names that it cannot read back or delete again. The
 * regular delete of all remote proxies fails such a name (it is one failed item
 * of the run), so the whole run does too: it is never softer than the regular
 * command.
 */
describe('a remote proxy whose name IDM cannot address', () => {
  const withBadName = () => {
    const data = tenantData();
    data.idmEntities['external.idm/bad name'] = {
      _id: 'external.idm/bad name',
      enabled: true,
    };
    return data;
  };
  const regular = useTenant(withBadName);
  const whole = useTenant(withBadName);
  const sent = (tenant) =>
    tenant.writes().filter((write) => write.includes('external.idm'));

  test('is a failed delete in the whole run as it is in the regular command: both exit 1, the others are deleted, nothing is sent for it', () => {
    const one = regular.run('idm remote-proxy delete -a -y');
    const all = whole.run('config delete --all -y');

    expect(one.status).toBe(1);
    expect(all.status).toBe(1);
    expect(one.output).toContain('1 of 2 remote proxies failed');
    expect(all.output).toContain('1 of 2 remote proxies failed');
    expect(all.output).toContain('Remote proxy name "bad name" is not allowed');
    expect(all.output).not.toContain("Keeping remote proxy 'bad name'");
    // the same delete, and nothing for the name that IDM cannot address
    expect(sent(whole)).toEqual(sent(regular));
    expect(sent(whole)).toEqual([
      'DELETE /openidm/config/external.idm/proxy-a',
    ]);
  });

  test('--allow-failures forgives it in both, and in both the object stays', () => {
    const one = regular.run('idm remote-proxy delete -a -y --allow-failures');
    const all = whole.run('config delete --all -y --allow-failures');

    expect(one.status).toBe(0);
    expect(all.status).toBe(0);
    expect(sent(whole)).toEqual(sent(regular));
  });

  test('a plan lists it like any other: it cannot know that the delete will be refused', () => {
    const result = whole.run('config delete --all -d');

    expect(result.status).toBe(0);
    expect(result.output).toContain(
      "Dry run: would delete remote proxy 'bad name'."
    );
    expect(whole.writes()).toEqual([]);
  });
});

/**
 * The workflows of an IGA tenant: the composed tenant has no IGA, so every
 * other test of this file sees the line that says so. This tenant has IGA
 * (the fake serves the governance scope to a service account login, the
 * workflows and the delete of one version), and the real CLI runs against it.
 */
describe('the workflows of an IGA tenant', () => {
  const workflows = () => [
    { id: 'wf-a', status: 'draft', mutable: true },
    { id: 'wf-a', status: 'published', mutable: true },
    { id: 'wf-b', status: 'draft', mutable: true },
    { id: 'sys-1', status: 'published', mutable: false },
  ];
  const iga = useTenant(() => ({
    ...tenantData(),
    igaWorkflows: workflows(),
  }));
  const regular = useTenant(() => ({
    ...tenantData(),
    igaWorkflows: workflows(),
  }));
  const failing = useTenant(() => ({
    ...tenantData(),
    igaWorkflows: workflows(),
    failRequests: [
      { method: 'DELETE', path: '/iga/governance/workflow/wf-a/published' },
    ],
  }));
  const governance = (tenant) =>
    tenant.writes().filter((write) => write.includes('/iga/governance/'));
  const LINE = 'config delete --all --global-only --dynamic';

  test('a plan names every version that it would delete and the read-only one that it keeps, and sends nothing', () => {
    const result = iga.run(`${LINE} -d`);

    expect(result.status).toBe(0);
    for (const line of [
      "Dry run: would delete workflow 'wf-a (draft)'.",
      "Dry run: would delete workflow 'wf-a (published)'.",
      "Dry run: would delete workflow 'wf-b (draft)'.",
      "Keeping workflow 'sys-1 (published)': it is read-only.",
    ]) {
      expect(result.output).toContain(line);
    }
    expect(result.output).not.toContain('this tenant has no IGA');
    expect(iga.writes()).toEqual([]);
  });

  test('a run deletes each draft and each published version as what it is, never forced, and leaves the read-only one: exit 0', () => {
    const result = iga.run(`${LINE} -y`);

    expect(result.status).toBe(0);
    expect(governance(iga)).toEqual([
      'DELETE /iga/governance/workflow/wf-a/draft',
      'DELETE /iga/governance/workflow/wf-a/published',
      'DELETE /iga/governance/workflow/wf-b/draft',
    ]);
    // the orchestration routes are the ones that a forced delete takes
    expect(iga.urls().some((url) => url.includes('/auto/orchestration/'))).toBe(
      false
    );
  });

  test('the writes of the step are the writes of frodo iga workflow delete -a', () => {
    regular.run('iga workflow delete -a -y');
    iga.run(`${LINE} -y`);

    expect(governance(iga).length).toBeGreaterThan(0);
    expect([...governance(iga)].sort()).toEqual([...governance(regular)].sort());
  });

  test('a version that cannot be deleted is one failed item: the others are tried, exit 1, and --allow-failures forgives it', () => {
    const result = failing.run(`${LINE} -y`);

    expect(result.status).toBe(1);
    expect(governance(failing)).toEqual([
      'DELETE /iga/governance/workflow/wf-a/draft',
      'DELETE /iga/governance/workflow/wf-a/published',
      'DELETE /iga/governance/workflow/wf-b/draft',
    ]);
    expect(failing.run(`${LINE} -y --allow-failures`).status).toBe(0);
  });
});

/**
 * A circle of trust lists the providers that it trusts: it is deleted after the
 * providers, and it is kept when a provider that it lists is still there,
 * because that provider's delete failed. The fake has the one rule that makes
 * a circle list what a run could not delete: the delete of a provider removes
 * it from the circles of the realm.
 */
describe('a circle of trust that lists a provider that was deleted and one that was not', () => {
  const tenant = useTenant(() => ({
    ...tenantData({
      circlesOfTrust: {
        alpha: [
          {
            _id: 'both',
            trustedProviders: ['urn:zion:sp|saml2', 'urn:zion:hosted|saml2'],
          },
          { _id: 'only-gone', trustedProviders: ['urn:zion:sp|saml2'] },
          { _id: 'only-left', trustedProviders: ['urn:zion:hosted|saml2'] },
          { _id: 'none', trustedProviders: [] },
        ],
      },
    }),
    samlProviders: [REMOTE_SAML, HOSTED_SAML],
    failRequests: [{ method: 'DELETE', path: '/realm-config/saml2/hosted/' }],
  }));
  const circleDeletes = () =>
    tenant
      .writes()
      .filter((write) => write.includes('/circlesoftrust/'))
      .map((write) => write.split('/').pop());

  test('the circles that list the provider that was left are kept and named with it, the others are deleted, exit 1 whatever --allow-failures says', () => {
    const result = tenant.run('config delete --all -y --allow-failures');

    expect(result.status).toBe(1);
    expect(circleDeletes()).toEqual(['only-gone', 'none']);
    for (const kept of ['both', 'only-left']) {
      expect(result.output).toContain(
        `Keeping circle of trust '${kept}' in realm 'alpha': it still lists the SAML provider 'urn:zion:hosted', which was not deleted.`
      );
    }
    expect(result.output).not.toContain(
      "Keeping circle of trust 'only-gone'"
    );
  });
});

/**
 * `--force` deletes what is kept because something still names it: a journey,
 * and a circle of trust that lists a provider that was not deleted (the provider
 * stays). It never deletes what could not be checked.
 */
describe('a circle of trust that lists a provider that was not deleted, with --force', () => {
  // the hosted provider names no journey, so that the circles are the only thing that --force changes here
  const HOSTED_NO_JOURNEY = {
    location: 'hosted',
    entityId: 'urn:zion:hosted',
    config: {
      serviceProvider: {
        services: { metaAlias: '/zion-hosted', serviceAttributes: {} },
      },
    },
  };
  const tenant = useTenant(() => ({
    ...tenantData({
      circlesOfTrust: {
        alpha: [
          {
            _id: 'both',
            trustedProviders: ['urn:zion:sp|saml2', 'urn:zion:hosted|saml2'],
          },
          { _id: 'only-gone', trustedProviders: ['urn:zion:sp|saml2'] },
          { _id: 'only-left', trustedProviders: ['urn:zion:hosted|saml2'] },
          { _id: 'none', trustedProviders: [] },
        ],
      },
    }),
    samlProviders: [REMOTE_SAML, HOSTED_NO_JOURNEY],
    failRequests: [{ method: 'DELETE', path: '/realm-config/saml2/hosted/' }],
  }));
  const circleDeletes = () =>
    tenant
      .writes()
      .filter((write) => write.includes('/circlesoftrust/'))
      .map((write) => write.split('/').pop());

  test('without --force the two circles that list it are kept: exit 1, whatever --allow-failures says, and the line says what to do', () => {
    const result = tenant.run('config delete --all -y --allow-failures');

    expect(result.status).toBe(1);
    expect(circleDeletes()).toEqual(['only-gone', 'none']);
    expect(result.output).toContain(
      "Keeping circle of trust 'both' in realm 'alpha': it still lists the SAML provider 'urn:zion:hosted', which was not deleted. Use --force to delete it anyway, the provider stays."
    );
  });

  test('with --force every circle is deleted, the provider stays, the lines name what each lists, and the exit code is 0 (the failed provider is forgiven)', () => {
    const result = tenant.run('config delete --all -y --allow-failures --force');

    expect(result.status).toBe(0);
    expect(circleDeletes()).toEqual(['both', 'only-gone', 'only-left', 'none']);
    // the provider that failed was tried once, and it stays
    expect(
      tenant.writes().filter((write) => write.includes('/saml2/hosted/'))
    ).toHaveLength(1);
    // the lines name what each circle listed before the run, although the fake removed the provider that was deleted from the circles
    expect(result.output).toContain(
      "Deleted circle of trust 'both' in realm 'alpha' (trusted providers: urn:zion:sp, urn:zion:hosted; it still lists the SAML provider 'urn:zion:hosted', which was not deleted, and --force deletes it anyway)."
    );
    expect(result.output).toContain(
      "Deleted circle of trust 'only-gone' in realm 'alpha' (trusted providers: urn:zion:sp)."
    );
    expect(result.output).toContain("Deleted circle of trust 'none' in realm 'alpha'.");
    expect(result.output).not.toContain('Keeping circle of trust');
  });

  test('with --force and without --allow-failures the failed provider still fails the run, and the circles are deleted', () => {
    const result = tenant.run('config delete --all -y --force');

    expect(result.status).toBe(1);
    expect(circleDeletes()).toContain('only-left');
  });

  test('a plan sends nothing, names the providers that each circle lists, and exits 0, with and without --force', () => {
    for (const line of ['config delete --all -d', 'config delete --all -d --force']) {
      const result = tenant.run(line);

      expect(result.status).toBe(0);
      expect(tenant.writes()).toEqual([]);
      expect(result.output).toContain(
        "Dry run: would delete circle of trust 'both' in realm 'alpha' (trusted providers: urn:zion:sp, urn:zion:hosted)."
      );
      expect(result.output).toContain(
        "Dry run: would delete circle of trust 'none' in realm 'alpha'."
      );
    }
  });
});

/**
 * With --force the circles are still not touched when the providers cannot be
 * read: --force deletes only what has been read, as it keeps a journey whose
 * holders could not be read.
 */
describe('the circles of trust of a realm whose SAML providers cannot be read, with --force', () => {
  const tenant = useTenant(() => ({
    ...tenantData(),
    failRequests: [{ method: 'GET', path: '/realm-config/saml2' }],
  }));

  test('are not read and not deleted either: exit 1, and the line says that --force does not change it', () => {
    for (const line of [
      'config delete --all -y --force',
      'config delete --all -y --force --allow-failures',
    ]) {
      const result = tenant.run(line);

      expect(result.status).toBe(1);
      expect(result.output).toContain(
        "Not deleting the circles of trust of realm 'alpha': the SAML providers that they list could not be read, so it is not known which are still there, and --force does not delete them either"
      );
      expect(
        tenant.writes().filter((write) => write.includes('/circlesoftrust'))
      ).toEqual([]);
    }
  });
});

/**
 * When the SAML providers cannot be read, nobody knows which is still there, so
 * no circle is touched: not read, not deleted, whatever --allow-failures says.
 */
describe('the circles of trust of a realm whose SAML providers cannot be read', () => {
  const tenant = useTenant(() => ({
    ...tenantData(),
    failRequests: [{ method: 'GET', path: '/realm-config/saml2' }],
  }));

  test('are not deleted: exit 1, which --allow-failures does not forgive', () => {
    for (const line of [
      'config delete --all -y',
      'config delete --all -y --allow-failures',
    ]) {
      const result = tenant.run(line);

      expect(result.status).toBe(1);
      expect(result.output).toContain(
        "Not deleting the circles of trust of realm 'alpha'"
      );
      expect(
        tenant.writes().filter((write) => write.includes('/circlesoftrust'))
      ).toEqual([]);
    }
  });
});

describe('the scope', () => {
  const tenant = useTenant(() =>
    tenantData({ realms: ['/', 'alpha', 'bravo'] })
  );
  const realmOf = (url) => url.match(/\/realms\/root\/realms\/([^/]+)\//)?.[1];

  test('--realm-only bravo sends no request for alpha and none to the tenant configuration', () => {
    const result = tenant.run('config delete --all --realm-only -y', {
      realm: 'bravo',
    });

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    expect(writes.length).toBeGreaterThan(0);
    expect(tenant.urls().filter((url) => realmOf(url) === 'alpha')).toEqual([]);
    expect(
      writes.filter(
        (write) =>
          !write.includes('/realms/bravo/') && !write.includes('themerealm')
      )
    ).toEqual([]);
  });

  test('--global-only changes nothing in any realm: it reads them only for what uses the ESVs', () => {
    const result = tenant.run('config delete --all --global-only -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    expect(writes.length).toBeGreaterThan(0);
    expect(
      writes.filter((write) => ['alpha', 'bravo'].includes(realmOf(write)))
    ).toEqual([]);
    expect(new Set(writes.map(stepOfWrite))).not.toContain('journeys');
  });

  test('--static sends no write for a dynamic step and --dynamic none for a static one', () => {
    tenant.run('config delete --all --static --include secrets -y');
    expect(tenant.writes().map(stepOfWrite)).not.toEqual(
      expect.arrayContaining(['secrets'])
    );
    expect(tenant.writes().map(stepOfWrite)).toContain('journeys');
  });

  test('the root realm is named: it is skipped on a Cloud tenant, and nothing is sent for it', () => {
    const result = tenant.run('config delete --all --realm-only -y', {
      realm: '/',
    });

    expect(result.status).toBe(0);
    expect(result.output).toContain('skipped on a Cloud tenant');
    expect(tenant.writes()).toEqual([]);
  });

  test('a realm that the tenant does not have is refused, and nothing is deleted', () => {
    const result = tenant.run('config delete --all --realm-only -y', {
      realm: 'nope',
    });

    expect(result.status).toBe(1);
    expect(result.output).toContain("Realm 'nope' was not found");
    expect(tenant.writes()).toEqual([]);
  });
});

describe('a run in two realms', () => {
  const tenant = useTenant(() =>
    tenantData({ realms: ['/', 'alpha', 'bravo'] })
  );

  test('visits each realm with its own steps, one realm after the other, and the tenant steps once, last', () => {
    const result = tenant.run('config delete --all --dynamic --include secrets -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    const alpha = writes.findIndex((write) =>
      write.includes(
        '/realms/alpha/realm-config/agents/SoftwarePublisher/pub-a'
      )
    );
    const bravo = writes.findIndex((write) =>
      write.includes(
        '/realms/bravo/realm-config/agents/SoftwarePublisher/pub-b'
      )
    );
    const secrets = writes.findIndex((write) =>
      write.includes('/environment/secrets/esv-a')
    );
    expect(alpha).toBeGreaterThanOrEqual(0);
    expect(bravo).toBeGreaterThan(alpha);
    expect(secrets).toBeGreaterThan(bravo);
    // a publisher is deleted in its own realm and in no other
    expect(writes.filter((write) => write.includes('pub-a'))).toHaveLength(1);
    expect(writes.filter((write) => write.includes('pub-b'))).toHaveLength(1);
    expect(
      writes.filter(
        (write) => write.includes('/realms/bravo/') && write.includes('pub-a')
      )
    ).toEqual([]);
  });

  test('a step that takes its realm from the connection is run in each realm: the services of both are deleted, each once', () => {
    const result = tenant.run('config delete --all --static -y');

    expect(result.status).toBe(0);
    const services = tenant
      .writes()
      .filter((write) => write.includes('/realm-config/services/baseurl'));
    expect(services).toEqual([
      'DELETE /am/json/realms/root/realms/alpha/realm-config/services/baseurl',
      'DELETE /am/json/realms/root/realms/bravo/realm-config/services/baseurl',
    ]);
  });
});

describe('the plan is the run, for every scope', () => {
  // the same command line twice, on two tenants that hold the same: once with -d, once with -y
  const planned = useTenant(() =>
    tenantData({ realms: ['/', 'alpha', 'bravo'] })
  );
  const ran = useTenant(() => tenantData({ realms: ['/', 'alpha', 'bravo'] }));

  test.each([
    ['all', 'config delete --all', undefined],
    ['--static', 'config delete --all --static', undefined],
    ['--dynamic', 'config delete --all --dynamic', undefined],
    ['--realm-only alpha', 'config delete --all --realm-only', 'alpha'],
    ['--global-only', 'config delete --all --global-only', undefined],
    [
      '--static --realm-only bravo',
      'config delete --all --static --realm-only',
      'bravo',
    ],
  ])(
    '%s: the steps of -d are the steps of the run, and the run writes nothing outside them',
    (_scope, line, realm) => {
      const plan = planned.run(`${line} -d`, { realm });
      const run = ran.run(`${line} -y`, { realm });

      expect(plan.status).toBe(0);
      expect(run.status).toBe(0);
      expect(planned.writes()).toEqual([]);
      const planSteps = stepLines(plan.output);
      expect(planSteps.length).toBeGreaterThan(0);
      expect(stepLines(run.output)).toEqual(planSteps);
      const heading = (text) =>
        text
          .split('\n')
          .find((l) => l.startsWith('Whole-configuration delete:'));
      expect(heading(run.output)).toBe(heading(plan.output));
      // what the run changed belongs to a step of the plan
      const names = new Set(planSteps.map(stepNameOfLine));
      const written = ran.writes().map(stepOfWrite);
      expect(written).not.toContain(undefined);
      expect(written.filter((name) => !names.has(name))).toEqual([]);
      // and every step of the plan that has something to delete in this tenant wrote
      expect(written.length).toBeGreaterThan(0);
    }
  );

  test('the scope words choose the steps: no dynamic step with --static, no static one with --dynamic, only the realm that is named, only the tenant', () => {
    const names = (line, realm) =>
      stepLines(planned.run(`${line} -d`, { realm }).output);
    expect(names('config delete --all --static --include secrets').join('\n')).not.toMatch(
      /environment secrets|applications|log exporters/
    );
    expect(names('config delete --all --dynamic').join('\n')).not.toMatch(
      /journeys|scripts|services/
    );
    const realmOnly = names('config delete --all --realm-only', 'alpha');
    expect(realmOnly.every((line) => line.endsWith('(realm alpha)'))).toBe(
      true
    );
    expect(names('config delete --all --global-only').join('\n')).not.toContain(
      '(realm'
    );
  });

  test('the steps that this version added follow the scope words: the clients, agents, SAML providers, policies, roles and IGA workflows are dynamic, the remote proxies static', () => {
    const names = (line) =>
      stepLines(planned.run(`${line} -d`).output).join('\n');
    const dynamic = [
      'policies, policy sets and resource types',
      'OAuth2 clients',
      'agents and AI agents',
      'SAML providers and circles of trust',
      'IGA workflows',
      'internal roles',
    ];
    for (const label of dynamic) {
      expect(names('config delete --all --dynamic')).toContain(label);
      expect(names('config delete --all --static')).not.toContain(label);
    }
    expect(names('config delete --all --static')).toContain('remote proxies');
    expect(names('config delete --all --dynamic')).not.toContain(
      'remote proxies'
    );
  });
});

describe('the plan of a step is the run of the step', () => {
  // the fake tenant keeps SAML providers and AI agents for every realm at once, so this tenant has one realm
  const planned = useTenant(() => tenantData());
  const ran = useTenant(() => tenantData());

  test('the objects that each step of this version names in the plan are the objects that the run deletes, one by one, and what it keeps is named the same', () => {
    const plan = planned.run('config delete --all -d');
    const run = ran.run('config delete --all -y');

    expect(plan.status).toBe(0);
    expect(run.status).toBe(0);
    const plannedObjects = objectLines(plan.output);
    // every type of the new steps has an object in this tenant
    expect(plannedObjects.length).toBeGreaterThanOrEqual(11);
    expect(objectLines(run.output)).toEqual(plannedObjects);
    // and the run sent a delete for each object that the plan named
    const deleted = ran.writes().length;
    expect(deleted).toBeGreaterThan(plannedObjects.length);
  });
});

describe('what the run logs in with is never deleted', () => {
  // the tenant holds objects that are named like the identities of the run: the service account that
  // logs in is `test-account`, and it logs in through the client `service-account`
  const data = () =>
    tenantData({
      clients: [
        { _id: 'service-account' },
        { _id: 'idmAdminClient' },
        { _id: 'rp-a' },
      ],
      webAgents: [{ _id: 'test-account' }, { _id: 'web-a' }],
      aiAgents: [
        { _id: 'test-account', _type: { _id: 'AIAgent' } },
        { _id: 'ai-a', _type: { _id: 'AIAgent' } },
      ],
    });
  const tenant = useTenant(data);

  test('a run keeps the clients, the agent and the AI agent that are the identity, names them, and deletes the others: exit 0', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    const dynamicWrites = writes.filter((write) =>
      ['oauth-clients', 'agents'].includes(stepOfWrite(write))
    );
    expect(dynamicWrites.sort()).toEqual(
      [
        'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/AIAgent/ai-a',
        'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/OAuth2Client/rp-a',
        'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/WebAgent/web-a',
      ].sort()
    );
    for (const line of [
      "Keeping OAuth2 client 'service-account' in realm 'alpha': it is the identity this run uses.",
      "Keeping OAuth2 client 'idmAdminClient' in realm 'alpha': it is the identity this run uses.",
      "Keeping agent 'test-account' in realm 'alpha': it is the identity this run uses.",
      "Keeping AI agent 'test-account' in realm 'alpha': it is the identity this run uses.",
    ]) {
      expect(result.output).toContain(line);
    }
  });

  test('a plan names the same objects as kept', () => {
    const result = tenant.run('config delete --all -d');

    expect(result.status).toBe(0);
    expect(
      objectLines(result.output).filter((line) => line.startsWith('Keeping'))
    ).toEqual(
      expect.arrayContaining([
        "Keeping OAuth2 client 'service-account' in realm 'alpha': it is the identity this run uses.",
        "Keeping agent 'test-account' in realm 'alpha': it is the identity this run uses.",
      ])
    );
    expect(tenant.writes()).toEqual([]);
  });
});

describe('a step that cannot read what it deletes', () => {
  // each case fails the one read of a step; the step fails with exit 1, deletes nothing, and the other steps run
  const cases = [
    [
      'policies, policy sets and resource types',
      'authz-policies',
      { method: 'GET', path: '/alpha/policies' },
      'Error reading the policies',
      { esvsKept: true },
    ],
    [
      'OAuth2 clients',
      'oauth-clients',
      { method: 'GET', path: '/alpha/realm-config/agents/OAuth2Client' },
      'Error reading the OAuth2 clients',
      { esvsKept: true },
    ],
    [
      'agents and AI agents',
      'agents',
      { method: 'GET', path: '/alpha/realm-config/agents/AIAgent' },
      'Error reading the AI agents',
      { esvsKept: true },
    ],
    [
      'SAML providers and circles of trust',
      'saml',
      { method: 'GET', path: '/alpha/realm-config/saml2' },
      'Error reading the SAML providers',
      // no provider was read, so nobody knows which is still there: no circle is touched either
      { circlesUntouched: true, esvsKept: true },
    ],
    [
      'SAML providers and circles of trust',
      'saml',
      { method: 'GET', path: '/alpha/realm-config/federation/circlesoftrust' },
      'Error reading the circles of trust',
      // the providers were read and are deleted; the circles could not be read
      { providersDeleted: true, esvsKept: true },
    ],
    [
      'remote proxies',
      'remote-proxies',
      {
        method: 'GET',
        path: '/openidm/config?_queryFilter=_id%20sw%20%27external.idm',
      },
      'Error reading the remote proxies',
    ],
    [
      'internal roles',
      'internal-roles',
      { method: 'GET', path: '/openidm/internal/role' },
      'Error reading internal roles',
    ],
  ];
  const data = (failure) => () => ({
    ...tenantData(),
    failRequests: [failure],
  });
  describe.each(cases)('%s', (label, name, failure, message, expected = {}) => {
    const tenant = useTenant(data(failure));

    test('the step fails, names the read, deletes none of its objects, and the steps after it run: exit 1', () => {
      const result = tenant.run('config delete --all -y');

      expect(result.status).toBe(1);
      expect(result.output).toContain(message);
      // the journeys step fails too when what it reads to find what names a journey cannot be read: it keeps them
      expect(result.output).toMatch(/\d of 27 steps failed/);
      expect(result.output).toContain(`  - ${label}`);
      const steps = tenant.writes().map(stepOfWrite);
      const writes = tenant.writes();
      if (expected.providersDeleted) {
        expect(
          writes.filter((write) => write.includes('/saml2/'))
        ).toHaveLength(1);
      } else if (name !== 'agents') {
        expect(steps).not.toContain(name);
      }
      // a circle of trust is deleted only when the providers and the circles could both be read
      if (name === 'saml') {
        expect(
          writes.filter((write) => write.includes('/circlesoftrust/'))
        ).toEqual([]);
      }
      if (expected.circlesUntouched) {
        expect(result.output).toContain(
          "Not deleting the circles of trust of realm 'alpha'"
        );
      }
      // the last steps of the run ran; where the look-up of the ESVs reads what failed, too, no variable is deleted
      if (expected.esvsKept) {
        expect(steps).not.toContain('variables');
        expect(result.output).toContain(
          "Keeping variable 'var-a': it may be used by"
        );
      } else {
        expect(steps).toEqual(expect.arrayContaining(['variables']));
      }
    });

    test('--allow-failures does not forgive it, and a plan has the same exit code', () => {
      expect(tenant.run('config delete --all -y --allow-failures').status).toBe(
        1
      );
      expect(tenant.run('config delete --all -d').status).toBe(1);
    });
  });
});

describe('a delete of an OAuth2 client, an agent, a circle of trust or a remote proxy that fails', () => {
  const failures = [
    ['OAuth2 client', 'oauth-clients', '/OAuth2Client/rp-a'],
    ['agent', 'agents', '/WebAgent/web-a'],
    [
      'circle of trust',
      'saml',
      '/realm-config/federation/circlesoftrust/cot-a',
      {},
    ],
    ['remote proxy', 'remote-proxies', '/openidm/config/external.idm/proxy-a'],
  ];
  describe.each(failures)('%s', (noun, name, path) => {
    const tenant = useTenant(() => ({
      ...tenantData(),
      failRequests: [{ method: 'DELETE', path }],
    }));

    test('is one failed item: the others are tried, the steps after it run, one summary names it, and the exit code is 1', () => {
      const result = tenant.run('config delete --all -y');

      expect(result.status).toBe(1);
      expect(result.output).toContain(`1 of 1 ${noun} failed`);
      expect(result.output).toMatch(/1 of 27 steps failed/);
      expect(tenant.writes().map(stepOfWrite)).toEqual(
        expect.arrayContaining(['variables'])
      );
    });

    test('--allow-failures forgives it, and nothing else: exit 0', () => {
      const result = tenant.run('config delete --all -y --allow-failures');

      expect(result.status).toBe(0);
      expect(result.output).toContain(`1 of 1 ${noun} failed`);
      expect(result.output).toContain('--allow-failures');
    });

    test('a plan sends no delete, so it fails nothing: exit 0', () => {
      expect(tenant.run('config delete --all -d').status).toBe(0);
      expect(tenant.writes()).toEqual([]);
    });
  });
});

describe('a SAML provider that cannot be deleted', () => {
  // the circle of the tenant lists that provider, so it is kept, and that is a refusal
  const tenant = useTenant(() => ({
    ...tenantData(),
    failRequests: [{ method: 'DELETE', path: '/realm-config/saml2/hosted/' }],
  }));
  const circleWrites = () =>
    tenant.writes().filter((write) => write.includes('/circlesoftrust/'));

  test('keeps the circle of trust that lists it, names both, and fails the run with exit 1 whatever --allow-failures says', () => {
    const result = tenant.run('config delete --all -y --allow-failures');

    expect(result.status).toBe(1);
    expect(circleWrites()).toEqual([]);
    expect(result.output).toContain('1 of 1 SAML provider failed');
    expect(result.output).toContain(
      "Keeping circle of trust 'cot-a' in realm 'alpha': it still lists the SAML provider 'urn:example:sp-a', which was not deleted."
    );
    expect(result.output).toContain(
      "kept circle of trust 'cot-a' in realm 'alpha'"
    );
    // the steps after it ran
    expect(tenant.writes().map(stepOfWrite)).toEqual(
      expect.arrayContaining(['variables'])
    );
  });

  test('without --allow-failures it is the same: the provider failed, the circle is kept, exit 1', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(1);
    expect(circleWrites()).toEqual([]);
  });

  test('a plan does not know that the delete will fail: it names the circle as one to delete, sends no write, and exits 0', () => {
    const result = tenant.run('config delete --all -d');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).toContain(
      "Dry run: would delete circle of trust 'cot-a' in realm 'alpha' (trusted providers: urn:example:sp-a)."
    );
  });
});

describe('a circle of trust that lists no provider of the realm', () => {
  // the circle names a provider that the realm does not hold: nothing that was left behind is named by it
  const tenant = useTenant(() =>
    tenantData({
      circlesOfTrust: {
        alpha: [{ _id: 'dangling', trustedProviders: ['urn:other|saml2'] }],
      },
    })
  );

  test('is deleted with the others', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(0);
    expect(
      tenant.writes().filter((write) => write.includes('/circlesoftrust/'))
    ).toEqual([
      'DELETE /am/json/realms/root/realms/alpha/realm-config/federation/circlesoftrust/dangling',
    ]);
  });
});

describe('a delete of the authorization configuration that fails', () => {
  const tenant = useTenant(() => ({
    ...tenantData(),
    failRequests: [{ method: 'DELETE', path: '/alpha/policies/pol-a' }],
  }));

  test('leaves the policy sets and the resource types where they are, because the policy still names them: exit 1, and no option forgives it', () => {
    const result = tenant.run('config delete --all -y --allow-failures');

    expect(result.status).toBe(1);
    const authzWrites = tenant
      .writes()
      .filter((write) => stepOfWrite(write) === 'authz-policies');
    expect(authzWrites).toEqual([
      'DELETE /am/json/realms/root/realms/alpha/policies/pol-a',
      'DELETE /am/json/realms/root/realms/alpha/policies/pol-b',
    ]);
    expect(result.output).toContain(
      'Not deleting the policy sets and resource types'
    );
    expect(result.output).toContain(
      "kept policy sets and resource types of realm 'alpha'"
    );
    // the steps after it ran
    expect(tenant.writes().map(stepOfWrite)).toContain('variables');
  });
});

describe('the root realm', () => {
  const cloud = useTenant(() =>
    tenantData({ realms: ['/', 'alpha', 'bravo'] })
  );

  test('a bare / after the host is the placeholder it is on a ForgeOps or classic deployment: it changes nothing and nothing is sent for the root realm', () => {
    const withRealm = cloud.run('config delete --all -d', { realm: '/' });

    expect(withRealm.status).toBe(0);
    expect(withRealm.output).not.toContain(
      'limits nothing without --realm-only'
    );
    expect(stepLines(withRealm.output).join('\n')).not.toContain('(realm /)');
    expect(stepLines(withRealm.output).join('\n')).toContain('(realm alpha)');
    expect(cloud.writes()).toEqual([]);
  });

  test('any other realm after the host without --realm-only is still refused, and the message does not send a person to the root realm', () => {
    const result = cloud.run('config delete --all -d', { realm: 'alpha' });

    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "The realm 'alpha' limits nothing without --realm-only"
    );
  });

  describe('on a classic deployment', () => {
    const classic = useTenant(
      () => ({
        ...tenantData({ realms: ['/', 'alpha'] }),
        realmServices: {
          realms: { '/': [{ _id: 'rootOnly' }], alpha: [{ _id: 'baseurl' }] },
          global: [],
        },
      }),
      { classic: true }
    );

    test('--realm-only with the root realm named visits it, and the output does not say that it is never touched', () => {
      const result = classic.run('config delete --all --realm-only -d', {
        realm: '/',
      });

      expect(result.output).toContain('realms /');
      expect(result.output).toContain('(realm /)');
      expect(result.output).toContain(
        'the root realm itself (only its configuration is deleted, because it was named)'
      );
      expect(result.output).not.toContain('the root realm (it is visited only');
      expect(classic.writes()).toEqual([]);
    });

    test('plans the steps of this version that a classic deployment offers, and none of the Cloud-only ones', async () => {
      const result = classic.run('config delete --all -d');

      const planned = stepLines(result.output).join('\n');
      for (const label of [
        'policies, policy sets and resource types',
        'OAuth2 clients',
        'agents and AI agents',
        'SAML providers',
      ]) {
        expect(planned).toContain(label);
      }
      for (const label of [
        'IGA workflows',
        'remote proxies',
        'internal roles',
      ]) {
        expect(planned).not.toContain(label);
      }
      // the classic fake tenant has no CORS service: that is the one step that fails here, and none of the new ones
      expect(
        result.output.match(/^ {2}- .*$/gm)?.map((line) => line.split(':')[0])
      ).toEqual(['  - CORS configurations']);
      expect(classic.writes()).toEqual([]);
    });

    test('by default the root realm is not visited, and the output says when it would be', () => {
      const result = classic.run('config delete --all -d');

      expect(stepLines(result.output).join('\n')).not.toContain('(realm /)');
      expect(result.output).toContain(
        'the root realm (it is visited only when it is named, and never on Identity Cloud)'
      );
    });

    test('a bare / after the host is the placeholder: nothing is refused and nothing is visited in the root realm', () => {
      const result = classic.run('config delete --all -d', { realm: '/' });

      expect(result.output).not.toContain(
        'limits nothing without --realm-only'
      );
      expect(stepLines(result.output).join('\n')).not.toContain('(realm /)');
    });
  });
});

describe('the list of the realms of the tenant', () => {
  const emptyList = {
    method: 'GET',
    path: 'global-config/realms',
    status: 200,
    body: { result: [], resultCount: 0, totalPagedResults: 0 },
  };
  // every deployment type has the root realm, so a list without one is not the
  // list: the run does not go on with the tenant configuration alone
  const refusedWithoutWriting = (result, tenant) => {
    expect(result.status).toBe(1);
    expect(result.output).toContain('Nothing was deleted');
    expect(tenant.writes()).toEqual([]);
  };

  describe.each([
    ['an empty list', () => tenantData(), [emptyList]],
    ['no list (the route answers 404)', () => tenantData({ realms: [] }), []],
    [
      'a list that cannot be read (500)',
      () => tenantData(),
      [{ ...emptyList, status: 500, body: { code: 500, message: 'no' } }],
    ],
  ])('on a Cloud tenant that answers %s', (_what, data, answerRequests) => {
    const tenant = useTenant(() => ({ ...data(), answerRequests }));

    test.each([
      ['the whole configuration', 'config delete --all -y'],
      ['the tenant configuration only', 'config delete --all --global-only -y'],
      ['a dry run', 'config delete --all -d'],
    ])('%s: exit 1, nothing is deleted', (_scope, line) => {
      const result = tenant.run(line);

      refusedWithoutWriting(result, tenant);
      expect(result.output).not.toContain('Step 1/');
    });
  });

  describe('on a classic deployment', () => {
    const tenant = useTenant(() => tenantData({ realms: [] }), {
      classic: true,
    });

    test('an empty list is refused too, since the root realm is in the list of a classic AM as well', () => {
      const result = tenant.run('config delete --all -y');

      refusedWithoutWriting(result, tenant);
    });
  });

  describe('a list that has realms', () => {
    const tenant = useTenant(() => tenantData());

    test('is the run of every other test of this file: exit 0 and the steps run', () => {
      const result = tenant.run('config delete --all -y');

      expect(result.status).toBe(0);
      expect(tenant.writes().length).toBeGreaterThan(0);
    });
  });
});

describe('what is refused before the login', () => {
  const tenant = useTenant(() => tenantData());
  const refused = (line, options) => {
    const result = tenant.run(line, options);
    expect(result.status).toBe(1);
    // nothing reached the tenant: no login, no read
    expect(tenant.requests()).toEqual([]);
    return result.output;
  };

  test('without a terminal and without -y or -d, naming both', () => {
    const output = refused('config delete --all');
    expect(output).toContain('Refusing to delete the whole configuration');
    expect(output).toContain('-y/--yes');
    expect(output).toContain('-d/--dry-run');
  });

  test('without --all, also with -y: the stale call of a removed command', () => {
    expect(refused('config delete -y')).toContain("one of '--all' is required");
    expect(refused('config-manager delete -y')).toContain(
      "one of '--all' is required"
    );
  });

  test('a word of a removed command in the place of the host, naming the command that replaces it', () => {
    const output = refused('config delete --all -y journeys');
    expect(output).toContain("'journeys' is the name of a removed command");
    expect(output).toContain('frodo journey delete');
  });

  test('a realm after the host without --realm-only: it would delete more than was typed', () => {
    const output = refused('config delete --all -y', { realm: 'alpha' });
    expect(output).toContain(
      "The realm 'alpha' limits nothing without --realm-only"
    );
  });

  test.each([
    ['without --reset', 'config delete --all -y --include audit'],
    ['with -d', 'config delete --all -d --include audit'],
    [
      'next to a good name',
      'config delete --all -y --include secrets --include audit',
    ],
  ])(
    'a guarded type %s is refused before the login, and the refusal says that it needs --reset',
    (_what, line) => {
      const output = refused(line);

      expect(output).toContain('--include audit needs --reset');
      expect(output).toContain('Nothing was deleted.');
    }
  );

  test.each([['csp'], ['password-policy']])(
    'the guarded type %s is refused without --reset before the login, and the refusal says that it needs it',
    (type) => {
      expect(refused(`config delete --all -y --include ${type}`)).toContain(
        `--include ${type} needs --reset`
      );
    }
  );

  test.each([['kba'], ['cors'], ['ui-config']])(
    'the safe type %s is refused as a name before the login, with and without --reset: --reset alone resets it',
    (type) => {
      for (const reset of ['', '--reset']) {
        const output = refused(
          `config delete --all -y ${reset} --include ${type}`
        );

        expect(output).toContain(`--include does not take ${type}`);
        expect(output).toContain('--reset alone resets it');
      }
    }
  );

  test('a type that has no verified default is refused as a name, with and without --reset', () => {
    for (const reset of ['', '--reset']) {
      expect(
        refused(`config delete --all -y ${reset} --include config-metadata`)
      ).toContain('no default is verified for it');
    }
  });

  test('--force and --reset together are no conflict: the command goes on to the login', () => {
    const result = tenant.run('config delete --all -d --force --reset');

    expect(result.output).not.toMatch(/cannot be used with|conflict/i);
    expect(result.status).toBe(0);
  });

  test('--reset alone is not refused as unavailable any more', () => {
    const result = tenant.run('config delete --all -d --reset');

    expect(result.output).not.toContain('not available yet');
    expect(result.status).toBe(0);
  });
});

describe('every step is the regular delete of its type', () => {
  const regular = useTenant(() => tenantData());
  const whole = useTenant(() => tenantData());

  test('the writes of the whole run are the writes of the regular commands run one after the other, in the same order', () => {
    const commands = [
      'app delete -a -y',
      'authz policy delete -a -y',
      'authz set delete -a -y',
      'authz type delete -a -y',
      'oauth client delete -a -y',
      'agent delete -a -y',
      'aiagent delete -a -y',
      'saml delete -a -y',
      'oauth cimd delete -a -y',
      'oauth issuer delete -a -y',
      'oauth publisher delete -a -y',
      'theme delete -a -y',
      'service delete -a -y',
      'journey delete -a -y',
      'script delete -a -y',
      'secretstore mapping delete -a -y -i ESV -t GoogleSecretManagerSecretStoreProvider',
      // `iga workflow delete -a -y` is not run: this tenant has no IGA, and the whole run says so and sends nothing
      'idm schedule delete -a -y',
      'mapping delete -a -y',
      'connector delete -a -y',
      'connector server delete -a -y',
      'idm remote-proxy delete -a -y',
      'node delete -a -y',
      'email template delete -a -y',
      'idm endpoint delete -a -y',
      'idm locale delete -a -y',
      'idm terms-and-conditions delete -a -y',
      'service cors delete -a -y',
      'log exporter delete -a -y',
      'role delete -a -y',
      'esv variable delete -a -y',
      'esv secret delete -a -y',
    ];
    for (const command of commands) {
      regular.run(command, { realm: 'alpha' });
    }

    const result = whole.run(
      'config delete --all --include secrets --include telemetry -y'
    );

    expect(result.status).toBe(0);
    expect(regular.writes().length).toBeGreaterThan(25);
    // no regular command deletes a circle of trust: the whole run does, right after the provider that it lists, and the rest is the same
    const circles = whole
      .writes()
      .filter((write) => write.includes('/circlesoftrust/'));
    expect(circles).toEqual([
      'DELETE /am/json/realms/root/realms/alpha/realm-config/federation/circlesoftrust/cot-a',
    ]);
    // the tenant lists an AI agent with the other agents, as a real tenant does: the regular `agent delete -a` deletes it in the
    // order of that list, and the whole run deletes the agents first and then the AI agents, so inside the one step of the agents
    // the same deletes come in another order; the order of the steps, and every delete, is the same
    const inStepOrder = (writes) => {
      const ordered = [];
      for (const write of writes) {
        const last = ordered.at(-1);
        if (last && stepOfWrite(last[0]) === stepOfWrite(write)) {
          last.push(write);
        } else {
          ordered.push([write]);
        }
      }
      return ordered.flatMap((group) =>
        stepOfWrite(group[0]) === 'agents' ? [...group].sort() : group
      );
    };
    expect(
      inStepOrder(
        whole.writes().filter((write) => !write.includes('/circlesoftrust/'))
      )
    ).toEqual(inStepOrder(regular.writes()));
  });
});
