import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  clientNaming,
  objectLines,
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
    const result = tenant.run('config delete --all -d');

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
    // a POST that is a query (nextdescendents, getAllTypes) is a read; nothing else posts
    for (const post of requests
      .slice(login + 1)
      .filter((request) => request.method === 'POST')) {
      expect(post.url).toMatch(/_action=(nextdescendents|getAllTypes)/);
    }
  });

  test('a full run deletes every object before the objects it names, and leaves only what the command never deletes', () => {
    const result = tenant.run('config delete --all -y');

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

describe('one delete that fails', () => {
  const data = () => ({
    ...tenantData(),
    failRequests: [{ method: 'DELETE', path: '/openidm/config/endpoint/e1' }],
  });
  const tenant = useTenant(data);

  test('is named in one summary, the other steps ran, and the exit code is 1', () => {
    const result = tenant.run('config delete --all -y');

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
    const result = tenant.run('config delete --all -y --allow-failures');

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

describe('an id that the library refuses, next to a journey that is kept', () => {
  // the library refuses an id that is not one name (here a slash) before it sends
  // a request. Its plan cannot say so: the library has no call that asks, and the
  // delete commands of the types print "would delete" for such an id. What this
  // command can promise is the exit code, and for the journeys step that is
  // fixed by the kept journey: the plan and the run both end in 1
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

  test('the plan and the run give the same exit code, and the run names the id it could not delete', () => {
    const plan = tenant.run('config delete --all --static -d');
    const real = tenant.run('config delete --all --static -y');

    expect(real.status).toBe(1);
    expect(plan.status).toBe(real.status);
    expect(real.output).toContain("journey 'a/b'");
    expect(real.output).toContain('is not one name');
    expect(tenant.writes().some((write) => write.includes('/trees/a/b'))).toBe(
      false
    );
  });
});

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
          expect.arrayContaining(['variables', 'secrets'])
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
 * agents: the library reads a type list that is not served (404) as no types,
 * and the step says so in one line instead of failing in every realm.
 */
describe('a realm whose server does not offer the AI agent type', () => {
  const cloud = useTenant(() => ({ ...tenantData(), aiAgents: undefined }));
  const classic = useTenant(
    () => {
      // no agent type list at all: the deployment answers 404, as one without the endpoint does
      const data = tenantData();
      delete data.agents;
      return { ...data, aiAgents: undefined };
    },
    { classic: true }
  );
  const SKIPPED =
    "Skipped: the server does not offer the agent type 'AIAgent' in realm 'alpha', so it has no AI agents.";

  test.each([
    ['a plan', '-d'],
    ['a run', '-y'],
  ])('%s on Identity Cloud: one line, no failure, the AI agents are not asked for, exit 0', (_what, flag) => {
    const result = cloud.run(`config delete --all ${flag}`);

    expect(result.status).toBe(0);
    expect(result.output).toContain(SKIPPED);
    expect(result.output).not.toContain('Error reading the AI agents');
    expect(cloud.urls().filter((url) => url.includes('/agents/AIAgent'))).toEqual(
      []
    );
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
      classic.urls().filter((url) => url.includes('/agents/AIAgent'))
    ).toEqual([]);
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
        tenant.urls().filter((url) => url.includes('/circlesoftrust'))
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

  test('are not read and not deleted: exit 1, which --allow-failures does not forgive', () => {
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
        tenant.urls().filter((url) => url.includes('/circlesoftrust'))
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

  test('--global-only sends no request for any realm', () => {
    const result = tenant.run('config delete --all --global-only -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    expect(writes.length).toBeGreaterThan(0);
    expect(
      tenant.urls().filter((url) => ['alpha', 'bravo'].includes(realmOf(url)))
    ).toEqual([]);
    expect(new Set(writes.map(stepOfWrite))).not.toContain('journeys');
  });

  test('--static sends no write for a dynamic step and --dynamic none for a static one', () => {
    tenant.run('config delete --all --static -y');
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
    const result = tenant.run('config delete --all --dynamic -y');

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
    expect(names('config delete --all --static').join('\n')).not.toMatch(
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
    ],
    [
      'OAuth2 clients',
      'oauth-clients',
      { method: 'GET', path: '/alpha/realm-config/agents/OAuth2Client' },
      'Error reading the OAuth2 clients',
    ],
    [
      'agents and AI agents',
      'agents',
      { method: 'GET', path: '/alpha/realm-config/agents/AIAgent' },
      'Error reading the AI agents',
    ],
    [
      'SAML providers and circles of trust',
      'saml',
      { method: 'GET', path: '/alpha/realm-config/saml2' },
      'Error reading the SAML providers',
      // no provider was read, so nobody knows which is still there: no circle is touched either
      { circlesUntouched: true },
    ],
    [
      'SAML providers and circles of trust',
      'saml',
      { method: 'GET', path: '/alpha/realm-config/federation/circlesoftrust' },
      'Error reading the circles of trust',
      // the providers were read and are deleted; the circles could not be read
      { providersDeleted: true },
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
      expect(result.output).toMatch(/\d of 29 steps failed/);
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
      // the last steps of the run ran
      expect(steps).toEqual(expect.arrayContaining(['variables', 'secrets']));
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
      expect(result.output).toMatch(/1 of 29 steps failed/);
      expect(tenant.writes().map(stepOfWrite)).toEqual(
        expect.arrayContaining(['variables', 'secrets'])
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
      expect.arrayContaining(['variables', 'secrets'])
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
    expect(tenant.writes().map(stepOfWrite)).toContain('secrets');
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

  test('--force together with --reset', () => {
    const output = refused('config delete --all -y --force --reset');
    expect(output).toMatch(/cannot be used with|conflict/i);
  });

  test('--reset alone: it is not available yet', () => {
    expect(refused('config delete --all -y --reset')).toContain(
      '--reset is not available yet'
    );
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

    const result = whole.run('config delete --all -y');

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
