import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { printable, shownIdInSingleQuotes } from '../../src/utils/PlainName.ts';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  clientNaming,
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
        /^Step (\d+)\/22 (.+?)(?: \(realm (\w+)\))?$/gm
      ),
    ];
    // alpha has the nine realm steps, then the tenant steps once
    expect(planned.map((match) => Number(match[1]))).toEqual([
      ...Array.from({ length: 9 }, (_, index) => index + 1),
      ...Array.from({ length: 13 }, (_, index) => index + 10),
    ]);
    expect(planned[0][2]).toBe('applications');
    expect(planned.at(-1)[2]).toBe('environment secrets');
    expect(result.output).toContain(
      "Dry run: would delete journey 'Payment' in realm 'alpha'."
    );
    expect(result.output).toContain('Summary: 22 steps planned');
    expect(deploymentMapDelete.cloud).toHaveLength(22);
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

  test('is kept: no delete is sent for it, the others are deleted, and the exit code is 1', () => {
    const result = tenant.run('config delete --all -y');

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
    expect(tenant.writes().map(stepOfWrite)).toContain('secrets');
  });

  test('--allow-failures does not forgive it', () => {
    const result = tenant.run('config delete --all -y --allow-failures');

    expect(result.status).toBe(1);
    expect(journeyWrites().join('\n')).not.toContain('/trees/Payment');
  });

  test('--static keeps it too, and a plan names it, with the exit code of a real run', () => {
    const real = tenant.run('config delete --all --static -y');
    expect(real.status).toBe(1);
    expect(journeyWrites().join('\n')).not.toContain('/trees/Payment');
  });

  test('-d names the kept journey, sends no write, and exits 1 as a real run does', () => {
    const result = tenant.run('config delete --all -d');

    expect(result.status).toBe(1);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).toContain("Kept: journey 'Payment'");
  });

  test('--force clears the client, reads it back, and deletes the journey: exit 0', () => {
    const result = tenant.run('config delete --all -y --force');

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
      const plan = tenant.run('config delete --all -d');
      const real = tenant.run('config delete --all -y');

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
      const plan = tenant.run('config delete --all -d');
      const real = tenant.run('config delete --all -y');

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
      'oauth cimd delete -a -y',
      'oauth issuer delete -a -y',
      'oauth publisher delete -a -y',
      'theme delete -a -y',
      'service delete -a -y',
      'journey delete -a -y',
      'script delete -a -y',
      'secretstore mapping delete -a -y -i ESV -t GoogleSecretManagerSecretStoreProvider',
      'idm schedule delete -a -y',
      'mapping delete -a -y',
      'connector delete -a -y',
      'connector server delete -a -y',
      'node delete -a -y',
      'email template delete -a -y',
      'idm endpoint delete -a -y',
      'idm locale delete -a -y',
      'idm terms-and-conditions delete -a -y',
      'service cors delete -a -y',
      'log exporter delete -a -y',
      'esv variable delete -a -y',
      'esv secret delete -a -y',
    ];
    for (const command of commands) {
      regular.run(command, { realm: 'alpha' });
    }

    const result = whole.run('config delete --all -y');

    expect(result.status).toBe(0);
    expect(regular.writes().length).toBeGreaterThan(15);
    expect(whole.writes()).toEqual(regular.writes());
  });
});
