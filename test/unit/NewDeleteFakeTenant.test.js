import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const { isDeletableEndpoint } =
  await import('../../src/utils/domain/EndpointSelection.ts');

/**
 * The delete commands of the types that were never deleted by a per-type
 * command of `frodo config` (a command that can delete more than the one object it names asks first:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md; a command that runs many operations runs them all, then fails if any
 * failed: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md; code sets the exit code and returns instead of exiting:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0033-code-sets-the-exit-code-and-returns-instead-of-exiting.md), the real CLI against a fake tenant
 * that records every request, with no terminal: what a command line reached is
 * what the fake saw. A dry run (`-d`) and a refusal send no write, a named
 * delete changes exactly the object it names, a delete of everything changes
 * exactly what the command is allowed to change, and a failed write does not
 * stop the others. What the commands do with a mocked operation is in
 * NewDeleteCommands.test.js.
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
 * A fake tenant for a group of tests; `run('idm locale delete -a -d')` runs the
 * built CLI against it with a service account and no terminal (a list of words
 * instead of a line says an empty word too). `classic` logs in the way of a
 * classic deployment, with a user name and a password.
 * @param {object | (() => object)} options what the fake tenant holds (`startFakeAm`); a function is called for every test, for what a delete changes
 * @param {{ realm?: string }} [config] the realm operand of the command line; none for a command that has no realm
 */
function useTenant(options, { realm } = {}) {
  const tenant = {};
  // a tenant of its own for every test: a delete changes what it holds
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...(typeof options === 'function' ? options() : options),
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
        `http://127.0.0.1:${tenant.fake.port}/am`,
        ...(realm ? [realm] : []),
        '--type',
        'cloud',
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
  /** The same command line against a deployment of the type `classic`, which logs in with a user name and a password. */
  tenant.runClassic = (line) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...(Array.isArray(line) ? line : line.split(' ').filter(Boolean)),
        '-m',
        'classic',
        `http://127.0.0.1:${tenant.fake.port}/am`,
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
          FRODO_USERNAME: 'admin',
          FRODO_PASSWORD: 'secret',
          FRODO_SA_ID: '',
          FRODO_SA_JWK: '',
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
  /** The bodies of the requests that change the tenant, by `METHOD url`. */
  tenant.written = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => ({
        request: `${request.method} ${request.url}`,
        body: request.body ? JSON.parse(request.body) : undefined,
      }));
  /** True once the command has logged in. */
  tenant.loggedIn = () =>
    tenant.requests().some((request) => request.url.includes('/access_token'));
  return tenant;
}

const sorted = (list) => [...list].sort();

/** The log exporters of a tenant: two in each category, one id in both, and a token that no output may show. */
const TELEMETRY_SECRET = 'zion-token-value';
const telemetryTenant = () => ({
  otlp: [
    { id: 'zion-otlp', config: { endpoint: 'https://otel.example.com' } },
    { id: 'shared', config: { token: TELEMETRY_SECRET } },
  ],
  splunk: [
    { id: 'zion-splunk', config: { token: TELEMETRY_SECRET } },
    { id: 'shared', config: { token: TELEMETRY_SECRET } },
  ],
});

/**
 * The agents of a tenant with two realms: software publishers in both, and an
 * agent of another type next to the publishers of alpha.
 */
const publishersTenant = () => ({
  realms: ['alpha', 'bravo'],
  agents: {
    alpha: {
      SoftwarePublisher: [{ _id: 'zion-publisher' }, { _id: 'zion-partner' }],
      WebAgent: [{ _id: 'zion-web' }],
    },
    bravo: { SoftwarePublisher: [{ _id: 'bravo-publisher' }] },
  },
});

/** A named CORS configuration as the global CORS service lists it. */
const corsConfiguration = (id) => ({
  _id: id,
  _type: { _id: 'configuration', name: 'Cors Configuration', collection: true },
});
/** The global CORS service, a singleton that AM does not delete, with its named configurations. */
const corsTenant = (ids = ['cors', 'test']) => ({
  realms: ['alpha', 'bravo'],
  realmServices: {
    realms: {},
    global: [
      {
        _id: 'CorsService',
        singleton: true,
        nextDescendents: ids.map(corsConfiguration),
      },
    ],
  },
  idmEntities: {
    'servletfilter/cors': {
      _id: 'servletfilter/cors',
      initParams: { allowedOrigins: '*' },
      urlPatterns: ['/*'],
    },
  },
});

/** The terms and conditions of a tenant: two versions, the second one active, and a setting of the page that shows them. */
const termsTenant = () => ({
  'selfservice.terms': {
    _id: 'selfservice.terms',
    active: '0.2',
    uiConfig: { buttonText: 'Accept' },
    versions: [
      {
        version: '0.1',
        createDate: '2026-01-01T00:00:00.000Z',
        termsTranslations: { en: 'first' },
      },
      {
        version: '0.2',
        createDate: '2026-02-01T00:00:00.000Z',
        termsTranslations: { en: 'second' },
      },
    ],
  },
  'uilocale/en': { _id: 'uilocale/en' },
});

/**
 * What every one of these commands does the same way against a tenant. One row
 * per command; `eligible` are the writes of a delete of everything, `decoys`
 * what the tenant holds that no delete of the command may touch (they are in
 * `fake()` and must never be in a write).
 */
const COMMANDS = [
  {
    name: 'idm locale delete',
    words: 'idm locale delete',
    // a fresh tenant for every test
    fake: () => ({
      idmEntities: {
        'uilocale/en': { _id: 'uilocale/en', locale: 'en' },
        'uilocale/fr': { _id: 'uilocale/fr', locale: 'fr' },
        // not locales: no name after the prefix, and another prefix
        uilocale: { _id: 'uilocale', default: 'en' },
        'uilocaleX/en': { _id: 'uilocaleX/en' },
        'schedule/zion': { _id: 'schedule/zion' },
      },
    }),
    empty: () => ({
      idmEntities: { uilocale: { _id: 'uilocale' }, 'schedule/x': {} },
    }),
    named: {
      id: 'fr',
      line: 'Dry run: Deleting uilocale: fr',
      writes: ['DELETE /openidm/config/uilocale/fr'],
    },
    missing: ['nope', 'uilocale/en'],
    dryRunLines: [
      'Dry run: Deleting uilocale: en',
      'Dry run: Deleting uilocale: fr',
    ],
    eligible: [
      'DELETE /openidm/config/uilocale/en',
      'DELETE /openidm/config/uilocale/fr',
    ],
    nothing: 'No locales found to delete.',
    // the write that fails and what the summary then says
    failing: {
      request: { method: 'DELETE', path: '/openidm/config/uilocale/en' },
      summary: '1 of 2 locales failed',
      item: 'en',
      others: ['DELETE /openidm/config/uilocale/fr'],
    },
  },
  {
    name: 'idm schedule delete',
    words: 'idm schedule delete',
    fake: () => ({
      idmEntities: {
        'schedule/zion-cleanup': { _id: 'schedule/zion-cleanup' },
        'schedule/zion-sync': { _id: 'schedule/zion-sync' },
        // not schedules: the settings of the scheduler, another prefix and a
        // locale
        scheduler: { _id: 'scheduler', threadPool: {} },
        'schedulerX/zion-sync': { _id: 'schedulerX/zion-sync' },
        'uilocale/en': { _id: 'uilocale/en' },
      },
    }),
    empty: () => ({
      idmEntities: { scheduler: { _id: 'scheduler' }, 'uilocale/en': {} },
    }),
    named: {
      id: 'zion-sync',
      line: 'Dry run: Deleting schedule: zion-sync',
      writes: ['DELETE /openidm/config/schedule/zion-sync'],
    },
    missing: ['nope', 'schedule/zion-sync', 'scheduler'],
    dryRunLines: [
      'Dry run: Deleting schedule: zion-cleanup',
      'Dry run: Deleting schedule: zion-sync',
    ],
    eligible: [
      'DELETE /openidm/config/schedule/zion-cleanup',
      'DELETE /openidm/config/schedule/zion-sync',
    ],
    nothing: 'No schedules found to delete.',
    failing: {
      request: {
        method: 'DELETE',
        path: '/openidm/config/schedule/zion-cleanup',
      },
      summary: '1 of 2 schedules failed',
      item: 'zion-cleanup',
      others: ['DELETE /openidm/config/schedule/zion-sync'],
    },
  },
  {
    name: 'idm endpoint delete',
    words: 'idm endpoint delete',
    fake: () => ({
      idmEntities: {
        'endpoint/zion-health': {
          _id: 'endpoint/zion-health',
          context: 'endpoint/zion-health',
          type: 'text/javascript',
          source: 'return {};',
        },
        'endpoint/zion-report': {
          _id: 'endpoint/zion-report',
          context: 'endpoint/zion-report',
          type: 'text/javascript',
          source: 'return {};',
        },
        // not deleted by any form of the command: an endpoint that runs a
        // script from a file, one in the context util, the linked view, an id
        // that has no name after the prefix, and a locale
        'endpoint/zion-file': {
          _id: 'endpoint/zion-file',
          file: 'script/zion.js',
        },
        'endpoint/zion-util': {
          _id: 'endpoint/zion-util',
          context: 'util/zion',
          source: 'return {};',
        },
        'endpoint/linkedView': { _id: 'endpoint/linkedView', source: '' },
        endpointX: { _id: 'endpointX', source: 'return {};' },
        'uilocale/en': { _id: 'uilocale/en' },
      },
    }),
    empty: () => ({
      idmEntities: {
        'endpoint/zion-file': { _id: 'endpoint/zion-file', file: 'zion.js' },
        'endpoint/linkedView': { _id: 'endpoint/linkedView' },
        endpointX: { _id: 'endpointX' },
      },
    }),
    named: {
      id: 'zion-report',
      line: 'Dry run: Deleting endpoint: zion-report',
      writes: ['DELETE /openidm/config/endpoint/zion-report'],
    },
    // the ones the command spares are not found by name either
    missing: [
      'nope',
      'zion-file',
      'zion-util',
      'linkedView',
      'endpoint/zion-health',
      'X',
    ],
    dryRunLines: [
      'Dry run: Deleting endpoint: zion-health',
      'Dry run: Deleting endpoint: zion-report',
    ],
    eligible: [
      'DELETE /openidm/config/endpoint/zion-health',
      'DELETE /openidm/config/endpoint/zion-report',
    ],
    nothing: 'No endpoints found to delete.',
    failing: {
      request: {
        method: 'DELETE',
        path: '/openidm/config/endpoint/zion-health',
      },
      summary: '1 of 2 endpoints failed',
      item: 'zion-health',
      others: ['DELETE /openidm/config/endpoint/zion-report'],
    },
  },
  {
    name: 'idm terms-and-conditions delete',
    words: 'idm terms-and-conditions delete',
    fake: () => ({ idmEntities: termsTenant() }),
    // no terms and conditions configured: the read answers 404
    empty: () => ({ idmEntities: { 'uilocale/en': { _id: 'uilocale/en' } } }),
    named: {
      id: '0.1',
      line: 'Dry run: Deleting terms and conditions version: 0.1',
      // one write of the whole entity for the version
      writes: ['PUT /openidm/config/selfservice.terms'],
    },
    missing: ['9.9', 'nope'],
    dryRunLines: [
      'Dry run: Deleting terms and conditions version: 0.1',
      'Dry run: Deleting terms and conditions version: 0.2',
    ],
    // one write of the whole entity for each version
    eligible: [
      'PUT /openidm/config/selfservice.terms',
      'PUT /openidm/config/selfservice.terms',
    ],
    nothing: 'No terms and conditions versions found to delete.',
    failing: {
      // the write for the first version fails, the one for the second goes through
      request: {
        method: 'PUT',
        path: '/openidm/config/selfservice.terms',
        nth: 1,
      },
      summary: '1 of 2 versions failed',
      item: '0.1',
      others: ['PUT /openidm/config/selfservice.terms'],
    },
  },
  {
    name: 'service cors delete',
    words: 'service cors delete',
    fake: () => corsTenant(),
    empty: () => corsTenant([]),
    named: {
      id: 'test',
      line: 'Dry run: Deleting CORS configuration: test',
      writes: [
        'DELETE /am/json/global-config/services/CorsService/configuration/test',
      ],
    },
    // a path, another case: the id that the tenant lists is what is deleted
    missing: ['nope', 'TEST', '../realms/root'],
    dryRunLines: [
      'Dry run: Deleting CORS configuration: cors',
      'Dry run: Deleting CORS configuration: test',
    ],
    eligible: [
      'DELETE /am/json/global-config/services/CorsService/configuration/cors',
      'DELETE /am/json/global-config/services/CorsService/configuration/test',
    ],
    nothing: 'No CORS configurations found to delete.',
    failing: {
      request: { method: 'DELETE', path: '/CorsService/configuration/cors' },
      summary: '1 of 2 CORS operations failed',
      item: 'CORS configuration cors',
      others: [
        'DELETE /am/json/global-config/services/CorsService/configuration/test',
      ],
    },
    // works on a classic deployment too: the rows of its own suite cover that
    classic: false,
  },
  {
    name: 'log exporter delete',
    words: 'log exporter delete',
    fake: () => ({ telemetry: telemetryTenant() }),
    empty: () => ({ telemetry: { otlp: [], splunk: [] } }),
    // an id that exists in both categories: -c says which one
    named: {
      id: 'shared',
      more: ' -c otlp',
      line: 'Dry run: Deleting telemetry exporter: otlp/shared',
      writes: ['DELETE /environment/telemetry/otlp/shared'],
    },
    // an exporter of the other category is not found either
    missing: ['nope', 'zion-splunk'],
    dryRunLines: [
      'Dry run: Deleting telemetry exporter: otlp/shared',
      'Dry run: Deleting telemetry exporter: otlp/zion-otlp',
      'Dry run: Deleting telemetry exporter: splunk/shared',
      'Dry run: Deleting telemetry exporter: splunk/zion-splunk',
    ],
    eligible: [
      'DELETE /environment/telemetry/otlp/shared',
      'DELETE /environment/telemetry/otlp/zion-otlp',
      'DELETE /environment/telemetry/splunk/shared',
      'DELETE /environment/telemetry/splunk/zion-splunk',
    ],
    nothing: 'No telemetry exporters found to delete.',
    failing: {
      request: {
        method: 'DELETE',
        path: '/environment/telemetry/otlp/zion-otlp',
      },
      summary: '1 of 4 telemetry exporters failed',
      item: 'otlp/zion-otlp',
      others: [
        'DELETE /environment/telemetry/otlp/shared',
        'DELETE /environment/telemetry/splunk/shared',
        'DELETE /environment/telemetry/splunk/zion-splunk',
      ],
    },
    configUrl: '/environment/telemetry',
  },
  {
    name: 'oauth publisher delete',
    words: 'oauth publisher delete',
    realm: 'alpha',
    fake: () => publishersTenant(),
    // a realm that offers the type and holds none
    empty: () => ({
      realms: ['alpha', 'bravo'],
      agents: {
        alpha: { SoftwarePublisher: [], WebAgent: [{ _id: 'zion-web' }] },
      },
    }),
    // a case-insensitive match that is one publisher is that publisher
    named: {
      id: 'zion-partner',
      line: 'Dry run: Deleting software publisher: alpha/zion-partner',
      writes: [
        'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/SoftwarePublisher/zion-partner',
      ],
    },
    // an agent of another type, a publisher of another realm and the
    // name of a realm are not publishers of this realm
    missing: ['nope', 'zion-web', 'bravo-publisher'],
    dryRunLines: [
      'Dry run: Deleting software publisher: alpha/zion-partner',
      'Dry run: Deleting software publisher: alpha/zion-publisher',
    ],
    eligible: [
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/SoftwarePublisher/zion-partner',
      'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/SoftwarePublisher/zion-publisher',
    ],
    nothing: 'No software publishers found to delete.',
    failing: {
      request: {
        method: 'DELETE',
        path: '/agents/SoftwarePublisher/zion-partner',
      },
      summary: '1 of 2 software publishers failed',
      item: 'alpha/zion-partner',
      others: [
        'DELETE /am/json/realms/root/realms/alpha/realm-config/agents/SoftwarePublisher/zion-publisher',
      ],
    },
    // works on every deployment type: the rows of its own describe cover that
    classic: false,
  },
];

describe.each(COMMANDS)('$name against a tenant', (command) => {
  describe('with its objects', () => {
    const tenant = useTenant(command.fake, { realm: command.realm });
    const run = (args, options) =>
      tenant.run(`${command.words} ${args}`, options);

    test('-a -d lists what a delete of everything removes, sends no write and exits 0', () => {
      const result = run('-a -d');
      expect(result.status).toBe(0);
      for (const line of command.dryRunLines) {
        expect(result.output).toContain(line);
      }
      expect(tenant.writes()).toEqual([]);
    });

    test('-a -y changes exactly what the command may change, and nothing it spares', () => {
      const result = run('-a -y');
      expect(result.status).toBe(0);
      expect(sorted(tenant.writes())).toEqual(sorted(command.eligible));
    });

    test('-i <name> deletes that one object and never asks', () => {
      const result = run(`-i ${command.named.id}${command.named.more ?? ''}`);
      expect(result.status).toBe(0);
      expect(tenant.writes()).toEqual(command.named.writes);
    });

    test('-i <name> -d shows that object and sends no write', () => {
      const result = run(
        `-i ${command.named.id}${command.named.more ?? ''} -d`
      );
      expect(result.status).toBe(0);
      expect(result.output).toContain(command.named.line);
      for (const line of command.dryRunLines.filter(
        (line) => line !== command.named.line
      )) {
        expect(result.output).not.toContain(line);
      }
      expect(tenant.writes()).toEqual([]);
    });

    test.each(command.missing)(
      '-i %s is not found: exit 1, also with -d and with --allow-failures, no write',
      (id) => {
        for (const extra of [
          '',
          ' -d',
          ' --allow-failures',
          ' -d --allow-failures',
        ]) {
          const result = run(`-i ${id}${command.named.more ?? ''}${extra}`);
          expect(result.status).toBe(1);
          expect(tenant.writes()).toEqual([]);
        }
      }
    );

    test('-a without -y or -d is refused before the login, names --dry-run and sends nothing', () => {
      const result = run('-a');
      expect(result.status).toBe(1);
      expect(result.output).toContain(REFUSED);
      expect(result.output).toContain('-y/--yes');
      expect(result.output).toContain('--dry-run');
      expect(tenant.requests()).toEqual([]);
    });

    test("-i '' is refused before the login, with the one message that says why and names -a", () => {
      const result = tenant.run([...command.words.split(' '), '-i', '']);
      expect(result.status).toBe(1);
      expect(result.output).toContain(
        'argument is invalid. The value must not be empty or blank: an empty value never selects all objects, so use -a to select all.'
      );
      expect(tenant.requests()).toEqual([]);
    });

    test('-i of blanks is refused before the login', () => {
      const result = tenant.run([...command.words.split(' '), '-i', '  ']);
      expect(result.status).toBe(1);
      // the check of the selectors of every command refuses a blank id before the login
      expect(result.output).toContain('argument is invalid');
      expect(tenant.requests()).toEqual([]);
    });

    test('neither -i nor -a is not a delete of everything: a missing option is refused', () => {
      const result = run('');
      expect(result.status).toBe(1);
      expect(tenant.writes()).toEqual([]);
    });

    test('-a and -i together are refused while the command line is parsed', () => {
      const result = run(
        `-a -i ${command.named.id}${command.named.more ?? ''}`
      );
      expect(result.status).toBe(1);
      expect(result.output).toContain('cannot be used with');
      expect(tenant.requests()).toEqual([]);
    });
  });

  describe('a write that fails', () => {
    const failing = useTenant(
      () => ({
        ...command.fake(),
        failRequests: [command.failing.request],
      }),
      { realm: command.realm }
    );

    test('does not stop the others: the summary names it and the exit code is 1', () => {
      const result = failing.run(`${command.words} -a -y`);
      expect(result.status).toBe(1);
      expect(result.output).toContain(command.failing.summary);
      expect(result.output).toContain(command.failing.item);
      for (const write of command.failing.others) {
        expect(failing.writes()).toContain(write);
      }
    });

    test('--allow-failures keeps the exit code at 0 and still names the failure', () => {
      const result = failing.run(`${command.words} -a -y --allow-failures`);
      expect(result.status).toBe(0);
      expect(result.output).toContain(command.failing.summary);
      for (const write of command.failing.others) {
        expect(failing.writes()).toContain(write);
      }
    });
  });

  describe('a tenant that holds none', () => {
    const none = useTenant(command.empty, { realm: command.realm });

    test('-a -y says so and exits 0 without a write', () => {
      const result = none.run(`${command.words} -a -y`);
      expect(result.status).toBe(0);
      expect(result.output).toContain(command.nothing);
      expect(none.writes()).toEqual([]);
    });
  });

  // a command that works on a classic deployment has rows of its own for it
  if (command.classic !== false) {
    describe('a classic deployment', () => {
      const tenant = useTenant(command.fake, { realm: command.realm });

      test('has no IDM: refused before any request for configuration', () => {
        const result = tenant.runClassic(`${command.words} -a -y`);
        expect(result.status).toBe(1);
        expect(result.output).toContain(
          "Command does not support deployment type 'classic'"
        );
        expect(
          tenant
            .urls()
            .filter((url) =>
              url.includes(command.configUrl ?? '/openidm/config')
            )
        ).toEqual([]);
        expect(tenant.writes()).toEqual([]);
      });
    });
  }
});

describe('idm endpoint delete and the picker of its -i select the same endpoints', () => {
  const endpoint = COMMANDS.find(
    (command) => command.name === 'idm endpoint delete'
  );
  const tenant = useTenant(endpoint.fake);

  test('-a -d names exactly the endpoints that the rule of the picker lets through', () => {
    const entities = Object.values(endpoint.fake().idmEntities);
    // the tenant lists every id that starts with `endpoint`
    const expected = entities
      .filter(
        (entity) =>
          entity._id.startsWith('endpoint') && isDeletableEndpoint(entity)
      )
      .map((entity) => `Dry run: Deleting endpoint: ${entity._id.slice(9)}`)
      .sort();
    expect(expected.length).toBeGreaterThan(0);
    const result = tenant.run('idm endpoint delete -a -d');
    expect(result.status).toBe(0);
    const named = result.output
      .split('\n')
      .filter((line) => line.startsWith('Dry run: Deleting endpoint: '))
      .sort();
    expect(named).toEqual(expected);
  });
});

describe('idm terms-and-conditions delete writes the entity again, one version fewer each time', () => {
  const terms = termsTenant()['selfservice.terms'];
  const [first, second] = terms.versions;
  const tenant = useTenant(() => ({ idmEntities: termsTenant() }));
  const run = (args) => tenant.run(`idm terms-and-conditions delete ${args}`);

  test('-a -y: one write for each version, and every write keeps the entity, its active version and its other fields', () => {
    const result = run('-a -y');
    expect(result.status).toBe(0);
    expect(tenant.written()).toEqual([
      {
        request: 'PUT /openidm/config/selfservice.terms',
        body: { ...terms, versions: [second] },
      },
      {
        request: 'PUT /openidm/config/selfservice.terms',
        body: { ...terms, versions: [] },
      },
    ]);
  });

  test('-i of the active version leaves the entity and the name of the active version as they are', () => {
    const result = run('-i 0.2');
    expect(result.status).toBe(0);
    expect(tenant.written()).toEqual([
      {
        request: 'PUT /openidm/config/selfservice.terms',
        body: { ...terms, active: '0.2', versions: [first] },
      },
    ]);
  });
});

describe('idm terms-and-conditions delete with a write that fails', () => {
  const terms = termsTenant()['selfservice.terms'];
  const [first, second] = terms.versions;
  const tenant = useTenant(() => ({
    idmEntities: termsTenant(),
    failRequests: [
      { method: 'PUT', path: '/openidm/config/selfservice.terms', nth: 1 },
    ],
  }));

  test('the version that could not be deleted is still in the entity that the next write sends', () => {
    const result = tenant.run('idm terms-and-conditions delete -a -y');
    expect(result.status).toBe(1);
    expect(result.output).toContain('1 of 2 versions failed');
    expect(tenant.written().map(({ body }) => body.versions)).toEqual([
      [second],
      [first],
    ]);
  });
});

describe('idm terms-and-conditions delete of a configuration without versions', () => {
  const tenant = useTenant(() => ({
    idmEntities: {
      'selfservice.terms': {
        _id: 'selfservice.terms',
        active: '0.1',
        versions: [],
      },
    },
  }));

  test('-a -y says that there is nothing, exits 0 and writes nothing', () => {
    const result = tenant.run('idm terms-and-conditions delete -a -y');
    expect(result.status).toBe(0);
    expect(result.output).toContain(
      'No terms and conditions versions found to delete.'
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('-i of a version is not found: exit 1', () => {
    const result = tenant.run('idm terms-and-conditions delete -i 0.1');
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "Terms and conditions version '0.1' not found."
    );
    expect(tenant.writes()).toEqual([]);
  });
});

describe('service cors delete: what only the regular command says', () => {
  const tenant = useTenant(() => corsTenant());
  const run = (args) => tenant.run(`service cors delete ${args}`);

  test.each([['--deep'], ['--deep -y'], ['-y']])(
    '%s without -a or -i is refused while the command line is parsed: nothing is requested',
    (args) => {
      const result = run(args);
      expect(result.status).toBe(1);
      expect(result.output).toContain('one of');
      expect(tenant.requests()).toEqual([]);
    }
  );

  test('-i with --deep is refused while the command line is parsed: nothing is requested', () => {
    const result = run('-i cors --deep -y');
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "error: option '--deep' cannot be used with option '-i, --cors-id <cors-id>'"
    );
    expect(tenant.requests()).toEqual([]);
  });

  test('-a --deep without -y or -d is refused before the login, and the refusal says that the filter is reset', () => {
    const result = run('-a --deep');
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'Refusing to delete all CORS configurations and reset the IDM CORS filter to its default values without confirmation'
    );
    expect(result.output).toContain('--dry-run');
    expect(tenant.requests()).toEqual([]);
  });

  test('-a --deep -d sends no write and says what it would reset', () => {
    const result = run('-a --deep -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain(
      'Dry run: Deleting CORS configuration: cors'
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('no request deletes or writes the service entry or deletes the IDM filter', () => {
    const result = run('-a --deep -y');
    expect(result.status).toBe(0);
    const writes = tenant.writes();
    expect(
      writes.filter((write) => !write.includes('/CorsService/configuration/'))
    ).toEqual(['PUT /openidm/config/servletfilter/cors']);
    expect(writes.filter((write) => write.startsWith('DELETE'))).toHaveLength(
      2
    );
  });
});

describe('log exporter delete: the category and what it prints', () => {
  const tenant = useTenant(() => ({ telemetry: telemetryTenant() }));
  const run = (args) => tenant.run(`log exporter delete ${args}`);

  test('-i alone deletes the exporter of the one category that has the id, and no other', () => {
    const result = run('-i zion-splunk');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([
      'DELETE /environment/telemetry/splunk/zion-splunk',
    ]);
  });

  test('-i alone with -d shows that exporter and deletes nothing', () => {
    const result = run('-i zion-otlp -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain(
      'Dry run: Deleting telemetry exporter: otlp/zion-otlp'
    );
    expect(tenant.writes()).toEqual([]);
  });

  test.each(['', ' -d', ' --allow-failures', ' -y'])(
    '-i of an id that exists in both categories%s is refused after the login with a message that names -c: exit 1 and no write',
    (extra) => {
      const result = run(`-i shared${extra}`);
      expect(result.status).toBe(1);
      expect(result.output).toContain(
        "The telemetry exporter 'shared' exists in the categories otlp and splunk: name the one to delete with -c."
      );
      expect(tenant.writes()).toEqual([]);
    }
  );

  test('-i alone of an id that no category has is not found: exit 1, no write', () => {
    const result = run('-i nope');
    expect(result.status).toBe(1);
    expect(result.output).toContain("Telemetry exporter 'nope' not found.");
    expect(tenant.writes()).toEqual([]);
  });

  test('-i with the category of an id that exists in both categories deletes that one only', () => {
    const result = run('-i shared -c splunk');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([
      'DELETE /environment/telemetry/splunk/shared',
    ]);
  });

  test('-a -c splunk -y deletes the exporters of that category and no other', () => {
    const result = run('-a -c splunk -y');
    expect(result.status).toBe(0);
    expect(sorted(tenant.writes())).toEqual([
      'DELETE /environment/telemetry/splunk/shared',
      'DELETE /environment/telemetry/splunk/zion-splunk',
    ]);
  });

  test('-a -c otlp -d lists the exporters of that category only', () => {
    const result = run('-a -c otlp -d');
    expect(result.status).toBe(0);
    expect(result.output).toContain(
      'Dry run: Deleting telemetry exporter: otlp/zion-otlp'
    );
    expect(result.output).not.toContain('splunk/');
    expect(tenant.writes()).toEqual([]);
  });

  test('nothing that is configured in an exporter is printed, whatever the command does', () => {
    for (const args of [
      '-a -d',
      '-a -c otlp -d',
      '-i shared -c splunk -d',
      '-i shared -c splunk',
      '-a -y',
    ]) {
      const result = run(args);
      expect(result.output).not.toContain(TELEMETRY_SECRET);
    }
  });
});

describe('log exporter delete: exporters that cannot be read', () => {
  const tenant = useTenant(() => ({
    telemetry: telemetryTenant(),
    failRequests: [{ method: 'GET', path: '/environment/telemetry' }],
  }));

  test('-i alone says that it could not read them, exits 1 and deletes nothing', () => {
    const result = tenant.run('log exporter delete -i zion-otlp');
    expect(result.status).toBe(1);
    expect(result.output).toContain('Error reading the telemetry exporters');
    expect(tenant.writes()).toEqual([]);
  });
});

describe('log exporter delete: an exporter that has no id', () => {
  const tenant = useTenant(() => ({
    telemetry: {
      otlp: [{ config: {} }, { id: 'zion-otlp' }],
      splunk: [],
    },
  }));

  test('is never handed to the platform, which would take the missing id for every exporter of the category: the others go on, and the exit is 1', () => {
    const result = tenant.run('log exporter delete -a -y');
    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'Cannot delete a telemetry exporter without an id: otlp/(no id)'
    );
    expect(tenant.writes()).toEqual([
      'DELETE /environment/telemetry/otlp/zion-otlp',
    ]);
  });
});

describe('oauth publisher delete: one realm, one type', () => {
  const alpha = useTenant(() => publishersTenant(), { realm: 'alpha' });
  const bravo = useTenant(() => publishersTenant(), { realm: 'bravo' });
  const root = useTenant(() => publishersTenant(), { realm: '/' });
  const noType = useTenant(
    () => ({
      realms: ['alpha', 'bravo'],
      agents: { alpha: { WebAgent: [{ _id: 'zion-web' }] } },
    }),
    { realm: 'alpha' }
  );
  const AGENTS = '/am/json/realms/root/realms';

  test('-a -y in bravo deletes the publishers of bravo only, and none of alpha', () => {
    const result = bravo.run('oauth publisher delete -a -y');
    expect(result.status).toBe(0);
    expect(bravo.writes()).toEqual([
      `DELETE ${AGENTS}/bravo/realm-config/agents/SoftwarePublisher/bravo-publisher`,
    ]);
    expect(bravo.urls().some((url) => url.includes('/realms/alpha/'))).toBe(
      false
    );
  });

  test('-a -y in alpha never touches an agent of another type or a realm that was not named', () => {
    const result = alpha.run('oauth publisher delete -a -y');
    expect(result.status).toBe(0);
    expect(alpha.writes().join('\n')).not.toContain('WebAgent');
    expect(alpha.writes().join('\n')).not.toContain('/bravo/');
    expect(alpha.urls().some((url) => url.includes('/realms/bravo/'))).toBe(
      false
    );
  });

  test('-i of a publisher in another case is that publisher when it is the only one', () => {
    const result = alpha.run('oauth publisher delete -i ZION-PARTNER');
    expect(result.status).toBe(0);
    expect(alpha.writes()).toEqual([
      `DELETE ${AGENTS}/alpha/realm-config/agents/SoftwarePublisher/zion-partner`,
    ]);
  });

  test('the root realm of a Cloud tenant has no publishers: -a says so and exits 0, -i exits 1, and nothing is sent for it', () => {
    const all = root.run('oauth publisher delete -a -y');
    expect(all.status).toBe(0);
    expect(all.output).toContain(
      'The root realm of an Identity Cloud tenant has no software publishers.'
    );
    const named = root.run('oauth publisher delete -i zion-publisher');
    expect(named.status).toBe(1);
    expect(root.writes()).toEqual([]);
    expect(
      root.urls().some((url) => url.includes('/realm-config/agents'))
    ).toBe(false);
  });

  test('a realm that does not offer the type has nothing to delete: -a exits 0, -i exits 1', () => {
    const all = noType.run('oauth publisher delete -a -y');
    expect(all.status).toBe(0);
    const named = noType.run('oauth publisher delete -i zion-web');
    expect(named.status).toBe(1);
    expect(noType.writes()).toEqual([]);
  });
});

describe('agent delete -a leaves the software publishers to oauth publisher delete', () => {
  const AGENTS = '/am/json/realms/root/realms/alpha/realm-config/agents';
  const agentsOf = () => ({
    realms: ['alpha', 'bravo'],
    agents: {
      alpha: {
        WebAgent: [{ _id: 'zion-web' }],
        IdentityGatewayAgent: [{ _id: 'zion-gateway' }],
        SoftwarePublisher: [{ _id: 'zion-publisher' }, { _id: 'zion-partner' }],
      },
    },
  });
  const tenant = useTenant(agentsOf, { realm: 'alpha' });
  const run = (args) => tenant.run(`agent delete ${args}`);

  test('-a -y deletes every other agent, by its type and id, and no software publisher, and says which it left', () => {
    const result = run('-a -y');
    expect(result.status).toBe(0);
    expect(sorted(tenant.writes())).toEqual([
      `DELETE ${AGENTS}/IdentityGatewayAgent/zion-gateway`,
      `DELETE ${AGENTS}/WebAgent/zion-web`,
    ]);
    expect(result.output).toContain(
      'Not deleting the 2 software publishers zion-partner, zion-publisher: delete them with frodo oauth publisher delete.'
    );
  });

  test('-i of a software publisher is unchanged: it deletes the publisher it names', () => {
    const result = run('-i zion-publisher');
    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([
      `DELETE ${AGENTS}/SoftwarePublisher/zion-publisher`,
    ]);
  });

  test('-a without -y is refused before the login, and names -y/--yes', () => {
    const result = run('-a');
    expect(result.status).toBe(1);
    expect(result.output).toContain('Refusing to delete');
    expect(result.output).toContain('-y/--yes');
    expect(tenant.requests()).toEqual([]);
  });
});

describe('agent delete -a: a delete that fails, and a realm of publishers only', () => {
  const failing = useTenant(
    () => ({
      realms: ['alpha'],
      agents: {
        alpha: {
          WebAgent: [{ _id: 'zion-web' }],
          IdentityGatewayAgent: [{ _id: 'zion-gateway' }],
          SoftwarePublisher: [{ _id: 'zion-publisher' }],
        },
      },
      failRequests: [{ method: 'DELETE', path: '/WebAgent/zion-web' }],
    }),
    { realm: 'alpha' }
  );
  const only = useTenant(
    () => ({
      realms: ['alpha'],
      agents: { alpha: { SoftwarePublisher: [{ _id: 'zion-publisher' }] } },
    }),
    { realm: 'alpha' }
  );

  test('the others are deleted, the summary names the one that failed, the exit code is 1 and --allow-failures keeps it at 0', () => {
    const result = failing.run('agent delete -a -y');
    expect(result.status).toBe(1);
    expect(result.output).toContain('1 of 2 agents failed');
    expect(result.output).toContain('zion-web');
    expect(failing.writes().join('\n')).toContain(
      'IdentityGatewayAgent/zion-gateway'
    );
    expect(failing.writes().join('\n')).not.toContain('SoftwarePublisher');
    const allowed = failing.run('agent delete -a -y --allow-failures');
    expect(allowed.status).toBe(0);
  });

  test('-a -y deletes nothing, says so, names the publisher it left, and exits 0', () => {
    const result = only.run('agent delete -a -y');
    expect(result.status).toBe(0);
    expect(result.output).toContain('No agents found to delete.');
    expect(result.output).toContain('zion-publisher');
    expect(only.writes()).toEqual([]);
  });
});
