import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { loadCommandTree } from '../utils/CommandExamples.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The plain form of the config group (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md,
 * the config-manager plain form is what an unattended pipeline needs; rockcarver/frodo-cli#1112): every `config pull` and
 * `config push` command, in its plain form (the connection and nothing else), run as the REAL CLI of this checkout against a
 * fake AM (test/utils/FakeAm.mjs, in a separate process) through the real library, with no terminal: standard input is closed and
 * nothing is a terminal, so a command that wanted to ask would hang or fail, and a hang is killed and reported.
 *
 * What a leaf must do in its plain form:
 * - C1 it asks for no option that it could do without: no "required option" error. The leaves that cannot do without one
 *   are listed with their reason (`byDesign`): content that the command cannot guess.
 * - C2 it never waits for input (standard input is closed, there is no terminal, and the run is killed after a minute and a half).
 * - C4 a pull of an empty tenant is a success (exit 0), whatever the kind has nothing to export.
 * - C5 a push from a working directory that has none of its files says so in plain words and fails (exit 1) and writes nothing to
 *   the tenant. The text never is a raw file-system error (ENOENT, EISDIR, "no such file").
 *
 * Every leaf has a row, and a new leaf fails the coverage test until it has one (like RegularDeleteGuardCoverage.test.js).
 * A row that deviates today is listed in KNOWN_DEVIATIONS with the finding of the audit and must still deviate: the line is
 * deleted by the change that fixes it, so a fix cannot be forgotten and a regression cannot hide.
 *
 * No tenant, no secrets, no master key; a temporary HOME and working directory keep it away from real profiles and files.
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
/** A run that takes longer than this is waiting for something, and is killed. */
const KILL_AFTER = 90000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/**
 * The deviations of the plain form that the audit of rockcarver/frodo-cli#1112 found, by the name of the row or test that shows
 * each. A listed row or test must still deviate; the change that fixes one deletes its line.
 */
const KNOWN_DEVIATIONS = {};

/** The names of the rows and tests that were registered, so that a known deviation cannot name one that does not exist. */
const registered = new Set();

/** The IDM configuration objects of a tenant that is empty but not new: the ones that a pull reads by name. */
const idmConfigObjects = (...ids) =>
  Object.fromEntries(ids.map((id) => [id, { _id: id }]));

/**
 * What the fake tenant of these tests holds: a Cloud tenant with the realms alpha and bravo, the objects that a pull of a single
 * object reads by name (an empty one each), and nothing else. Every list is empty. What this fake cannot serve is named in
 * FAKE_GAPS.
 */
const EMPTY_TENANT = {
  journey: 'service-account',
  acceptWrites: true,
  emptyCollections: true,
  realms: ['alpha', 'bravo'],
  idmEntities: {
    ...idmConfigObjects(
      'access',
      'audit',
      'authentication',
      'external.email',
      'selfservice.kba',
      'custom-config.metadata',
      'alphaOrgPrivileges',
      'bravoOrgPrivileges',
      'fieldPolicy/alpha_user',
      'fieldPolicy/bravo_user',
      'provisioner.openicf.connectorinfoprovider',
      'repo.ds',
      'servletfilter/cors',
      'ui/configuration'
    ),
    managed: { _id: 'managed', objects: [] },
    privilegeAssignments: { _id: 'privilegeAssignments', assignments: [] },
    'selfservice.terms': { _id: 'selfservice.terms', versions: [] },
    'ui/themerealm': { _id: 'ui/themerealm', realm: {} },
  },
  cookieDomains: { domains: [] },
  secrets: [],
  oauthCimdProfiles: [],
  agentTypes: [],
  journeys: {},
  realmServices: {
    realms: { alpha: [], bravo: [] },
    global: [{ _id: 'CorsService', singleton: true, nextDescendents: [] }],
  },
};

/**
 * The routes that a pull reads and that the fake tenant does not serve at all (it answers 404, which is not an empty tenant): the
 * content security policy, the telemetry exporters and the variables of a Cloud tenant. A row that needs one has no exit code to
 * check, and says why in `fakeGap`; the other checks of the row still hold. A fake that serves them would let these rows end 0.
 */
const FAKE_GAPS = {
  csp: {
    path: '/environment/content-security-policy',
    what: 'the content security policy of the tenant',
  },
  telemetry: {
    path: '/environment/telemetry',
    what: 'the telemetry exporters',
  },
  variables: {
    path: '/environment/variables',
    what: 'the variables of the tenant',
  },
};

/** The steps of `pull all` that fail only because of those routes. */
const PULL_ALL_FAKE_GAP_STEPS = ['csp', 'variables'];

/** A pull of an empty tenant is a success. */
const ok = (more = {}) => ({ exit: 0, ...more });
/** A pull that needs a route that the fake tenant does not serve. */
const gap = (...routes) => ({
  fakeGap: routes
    .map((route) => `${FAKE_GAPS[route].what} (${FAKE_GAPS[route].path})`)
    .join(', '),
  gapPaths: routes.map((route) => FAKE_GAPS[route].path),
});
/** A command that cannot be run without an option, because the option holds content that it cannot guess. */
const byDesign = (says, reason) => ({
  exit: 1,
  byDesign: reason,
  says,
  noRequests: true,
});

/** The rows of `config pull`: the plain form on an empty tenant, in an empty working directory. */
const PULLS = {
  all: { exit: 1, ...gap('csp', 'variables') },
  'all-static': gap('csp'),
  'access-config': ok(),
  agents: ok(),
  apps: ok(),
  audit: ok(),
  authn: ok(),
  'authz-policies': ok(),
  'oauth-cimd-profiles': ok(),
  'oauth-clients': ok(),
  connectors: ok(),
  'connector-mappings': ok(),
  'cookie-domains': ok(),
  cors: ok(),
  csp: gap('csp'),
  nodes: ok(),
  'email-provider': ok(),
  'email-templates': ok(),
  endpoints: ok(),
  'idm-authentication': ok(),
  'internal-roles': ok(),
  journeys: ok(),
  kba: ok(),
  locales: ok(),
  'managed-objects': ok(),
  'config-metadata': ok(),
  'oauth2-agents': ok(),
  'org-privileges': ok(),
  'password-policy': ok(),
  raw: byDesign(
    /one of '--config-file <file> \| --path <path>' is required/,
    'what to pull is content that the command cannot guess'
  ),
  'remote-proxies': ok(),
  'connector-servers': ok(),
  schedules: ok(),
  saml: ok(),
  scripts: ok(),
  secrets: ok(),
  'secretstore-mappings': ok(),
  'service-objects': byDesign(
    /required option '--config-file <file>' not specified/,
    'the objects to export are listed in the file, which the command cannot guess'
  ),
  services: ok(),
  themes: ok(),
  telemetry: gap('telemetry'),
  'terms-and-conditions': ok(),
  'oauth-issuers': ok(),
  'oauth-software-publishers': ok(),
  aiagents: ok(),
  'ui-config': ok(),
  variables: gap('variables'),
  'iga-workflows': {
    exit: 1,
    says: /Command not supported for non-IGA cloud tenants/,
  },
};

/** A push from a working directory that has nothing to push: it says so and fails. */
const fails = (says, more = {}) => ({ exit: 1, says, ...more });

/** The rows of `config push`: the plain form in an empty working directory. */
const PUSHES = {
  themes: fails(/No themes to import: the folder '.*themes' does not exist/),
  'terms-and-conditions': fails(
    /The file terms-conditions\/terms-conditions\.json does not exist/
  ),
  'password-policy': fails(
    /There is no password policy file for realm 'alpha'/
  ),
  locales: fails(/Locales folder not found/),
  'email-provider': fails(
    /The file email-provider\/external\.email\.json does not exist/
  ),
  endpoints: fails(
    /No endpoints to import: the folder 'endpoints' does not exist/
  ),
  kba: fails(/The file kba\/selfservice\.kba\.json does not exist/),
  'internal-roles': fails(/No internal roles folder found: .*does not exist/),
  'iga-workflows': fails(/Command not supported for non-IGA cloud tenants/),
  'idm-authentication': fails(
    /The file idm-authentication-config\/authentication\.json does not exist/
  ),
  'email-templates': fails(/No email templates folder found/),
  schedules: fails(/Schedules folder not found/),
  'org-privileges': fails(/No org-privileges folder found/),
  'oauth2-agents': fails(/No realms folder found to import OAuth2 agents from/),
  'oauth-clients': fails(
    /No realms folder found to import OAuth2 clients from/
  ),
  agents: fails(/No realms folder found to import agents from/),
  'managed-objects': fails(
    /No managed objects to import: the folder '.*managed-objects' does not exist/
  ),
  'access-config': fails(/The file access-config\/access\.json does not exist/),
  apps: fails(/There is no 'realms' folder in .*no applications to push/),
  audit: fails(/The file audit\/audit\.json does not exist/),
  'config-metadata': byDesign(
    /required option '-M, --metadata <value>' not specified/,
    'the metadata to write is content that the command cannot guess'
  ),
  'cookie-domains': fails(
    /The file cookie-domains\/cookie-domains\.json does not exist/
  ),
  'service-objects': fails(
    /No service objects to import: the folder 'service-objects\/' does not exist/
  ),
  telemetry: fails(/Telemetry folder not found: telemetry/),
  'ui-config': fails(/The file ui\/ui-configuration\.json does not exist/),
  authn: fails(/No authentication file found to import/),
  connectors: fails(/No connector definition folder found/),
  'connector-mappings': fails(
    /No connector mappings to import: the folder '.*mappings' does not exist/
  ),
  cors: fails(/No CORS file found: .*cors-config\.json does not exist/),
  'oauth-cimd-profiles': fails(
    /There is no 'realms' folder in .*no CIMD profiles to push/
  ),
  'oauth-issuers': fails(
    /There is no 'realms' folder in .*no trusted JWT issuers to push/
  ),
  'oauth-software-publishers': fails(
    /There is no 'realms' folder in .*no software publishers to push/
  ),
  aiagents: fails(/There is no 'realms' folder in .*no AI agents to push/),
  'remote-proxies': fails(/No remote proxy files found in remote-proxies/),
  'connector-servers': fails(
    /The file sync\/rcs\/provisioner\.openicf\.connectorinfoprovider\.json does not exist/
  ),
  'secretstore-mappings': fails(
    /There is no secret-mappings folder for realm 'alpha'/
  ),
  nodes: fails(/No custom nodes to import: the folder .* does not exist/),
  csp: fails(/The file csp\/csp\.json does not exist/),
  // it asks first (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0058-confirmation-and-the-experimental-label.md, confirmation first), so a run that nobody can be asked is refused before the login
  restart: fails(
    /Refusing to restart the environment without confirmation.*-y\/--yes/s,
    { noRequests: true }
  ),
  journeys: fails(/No journey files found to import/),
  variables: fails(/No variables directory found/),
  raw: fails(/There is no 'raw' folder in/),
  secrets: fails(
    /No secrets to import: the folder 'esvs\/secrets\/' does not exist/
  ),
  services: fails(/Realms folder not found/),
  'authz-policies': fails(/No realms folder found to import policy sets from/),
  saml: fails(/There is no SAML config for realm 'alpha'/),
  scripts: fails(/No script config defined in realm alpha/),
  'all-static': fails(
    /Nothing to push: none of the static configuration folders was found/
  ),
};

/** Every row, by the name that the tests and KNOWN_DEVIATIONS use. */
const ROWS = {
  ...Object.fromEntries(
    Object.entries(PULLS).map(([leaf, row]) => [`pull ${leaf}`, row])
  ),
  ...Object.fromEntries(
    Object.entries(PUSHES).map(([leaf, row]) => [`push ${leaf}`, row])
  ),
};

// eslint-disable-next-line no-control-regex -- strips colour and cursor codes from the progress output
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const plain = (text) => text.replace(ANSI, '');

/** The requests that change a tenant, and not the login or the questions that are asked with a POST. */
const isLogin = ({ url }) =>
  /authenticate|oauth2\/access_token|serverinfo|sessions|environment\/scopes|\/json\/realms\?|_action=logout/.test(
    url
  );
const writesOf = (requests) =>
  requests.filter(
    ({ method, url }) =>
      ['PUT', 'PATCH', 'DELETE', 'POST'].includes(method) &&
      !isLogin({ url }) &&
      !url.includes('_action=nextdescendents') &&
      !url.includes('_action=getAllTypes')
  );

suite(
  'the plain form of every config pull and push command (fake tenant)',
  () => {
    let home;
    let work;
    let record;
    let fakeAm;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-plain-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-plain-work-'));
      record = path.join(home, 'requests.jsonl');
    });

    afterEach(() => {
      fakeAm?.stop();
      fakeAm = undefined;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    /**
     * Starts the fake tenant and runs the CLI once against it, as a pipeline does: in the working directory `cwd`
     * (empty unless a test fills it), standard input closed, no terminal, none of the FRODO_ variables of this machine.
     * The host and the realm are added after `args`.
     * @returns {Promise<{ code: number, signal: string | null, output: string, requests: object[] }>} how it ended
     */
    async function runAgainst(
      args,
      { realm = 'alpha', cwd = work, fake } = {}
    ) {
      fakeAm = await startFakeAm({
        ...EMPTY_TENANT,
        ...fake,
        recordPath: record,
      });
      const argv = [
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        ...(realm === null ? [] : [realm]),
        '--type',
        'cloud',
      ];
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith('FRODO_'))
      );
      const { code, signal, output } = await new Promise((resolve, reject) => {
        const child = cp.spawn(binaryPath, argv, {
          cwd,
          env: {
            ...env,
            HOME: home,
            USERPROFILE: home,
            FRODO_NO_CACHE: 'true',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let text = '';
        child.stdout.on('data', (chunk) => (text += chunk));
        child.stderr.on('data', (chunk) => (text += chunk));
        const timer = setTimeout(() => child.kill('SIGKILL'), KILL_AFTER);
        child.once('error', reject);
        child.once('close', (exitCode, killedBy) => {
          clearTimeout(timer);
          resolve({ code: exitCode, signal: killedBy, output: plain(text) });
        });
      });
      return { code, signal, output, requests: readRequests(record) };
    }

    /**
     * A test that shows a deviation of the audit: while its name is in KNOWN_DEVIATIONS it must still fail, and the change
     * that fixes the deviation deletes the line, which makes it a test like any other.
     */
    const check = (name, body) => {
      registered.add(name);
      const known = KNOWN_DEVIATIONS[name];
      if (known) {
        it(
          `${name}: known deviation, it must still deviate (${known})`,
          async () => {
            let failed = false;
            try {
              await body();
            } catch {
              failed = true;
            }
            expect({ name, stillDeviates: failed }).toEqual({
              name,
              stillDeviates: true,
            });
          },
          TIMEOUT
        );
      } else {
        it(name, body, TIMEOUT);
      }
    };

    /** What a row says about the run, as the list of things that are wrong with it (empty when the plain form holds). */
    const violations = (leaf, row, { code, signal, output, requests }) => {
      const found = [];
      if (signal)
        found.push(`killed by ${signal}: it was waiting for something`);
      if (
        !row.byDesign &&
        /required option|is required to choose/i.test(output)
      ) {
        found.push('it asks for an option that it could do without');
      }
      if (/ENOENT|EISDIR|no such file/i.test(output)) {
        found.push('it shows a raw file-system error');
      }
      if (row.exit !== undefined && code !== row.exit) {
        found.push(`it ended ${code}, not ${row.exit}`);
      }
      if (row.says && !row.says.test(output)) {
        found.push(`it does not say ${row.says}`);
      }
      if (
        row.gapPaths &&
        code !== 0 &&
        !row.gapPaths.some((gapPath) => output.includes(gapPath))
      ) {
        found.push(
          'it failed, and not on a route that the fake tenant does not serve'
        );
      }
      if (row.noRequests && requests.length > 0) {
        found.push(
          `it sent ${requests.length} requests, before the login or after`
        );
      }
      if (leaf.startsWith('push ') && writesOf(requests).length > 0) {
        found.push('it wrote to the tenant from an empty working directory');
      }
      return found;
    };

    describe('a. every pull and push command has a row', () => {
      it('the rows are the leaves of config pull and config push, no more and no fewer', async () => {
        const { groups } = await loadCommandTree();
        const config = groups.find((command) => command.name() === 'config');
        const leaves = ['pull', 'push'].flatMap((verb) =>
          config.commands
            .find((command) => command.name() === verb)
            .commands.filter((command) => command.name() !== 'help')
            .map((command) => `${verb} ${command.name()}`)
        );

        expect(leaves.sort()).toEqual(Object.keys(ROWS).sort());
      });

      it('a row that has no exit code says why: the fake tenant cannot serve what it reads', () => {
        for (const [name, row] of Object.entries(ROWS)) {
          if (row.exit === undefined) {
            expect({ name, fakeGap: row.fakeGap }).toEqual({
              name,
              fakeGap: expect.stringMatching(/\S{4,}/),
            });
          }
          if (row.byDesign) {
            expect({ name, reason: row.byDesign }).toEqual({
              name,
              reason: expect.stringMatching(/\S{4,}/),
            });
          }
        }
      });
    });

    describe('b to d. each pull ends 0 on an empty tenant, each push fails plainly from an empty folder', () => {
      for (const [leaf, row] of Object.entries(ROWS)) {
        check(leaf, async () => {
          const [verb, ...name] = leaf.split(' ');
          const result = await runAgainst(['config', verb, name.join(' ')]);

          expect({ leaf, violations: violations(leaf, row, result) }).toEqual({
            leaf,
            violations: [],
          });
        });
      }
    });

    describe('e. pull all needs no -C: the config folder is the working directory', () => {
      /** The steps that a run of `pull all` says failed. */
      const failedSteps = (output) =>
        [...output.matchAll(/^\d+ of \d+ steps failed:\n((?:  - .+\n?)+)/gm)]
          .flatMap(([, list]) => list.split('\n'))
          .map((line) => line.replace(/^ {2}- /, '').trim())
          .filter(Boolean);
      /** The warnings that say a config file is not in a config folder. */
      const skipWarnings = (output) => output.match(/^Skipping .*$/gm) ?? [];

      check('pull all, no -C', async () => {
        const { code, signal, output } = await runAgainst([
          'config',
          'pull',
          'all',
        ]);

        expect(signal).toBeNull();
        expect(output).not.toMatch(/required option/);
        // one warning, naming the file and the folder it looked in: the working directory
        expect(skipWarnings(output)).toEqual([
          `Skipping service objects: no service-objects.json in '${fs.realpathSync(work)}'.`,
        ]);
        // nothing else failed than what the fake tenant cannot serve (it serves no content security policy and no variables)
        expect(failedSteps(output)).toEqual(PULL_ALL_FAKE_GAP_STEPS);
        expect(code).toBe(1);
      });

      check('pull all, -D and no -C', async () => {
        fs.mkdirSync(path.join(work, 'out'));

        const { output } = await runAgainst([
          'config',
          'pull',
          'all',
          '-D',
          'out',
        ]);

        expect(output).not.toMatch(/required option/);
        // the config folder is the working directory that -D names, not the folder the command was started in
        expect(skipWarnings(output)).toEqual([
          `Skipping service objects: no service-objects.json in '${path.join(fs.realpathSync(work), 'out')}'.`,
        ]);
      });

      check('pull all, -C wins over the default', async () => {
        const { output } = await runAgainst([
          'config',
          'pull',
          'all',
          '-C',
          'nowhere',
        ]);

        // the folder that was given is the one that is named, once, and the steps skip quietly after it
        expect(output.match(/^The config folder .*$/gm)).toEqual([
          expect.stringMatching(
            /^The config folder 'nowhere' does not exist, so /
          ),
        ]);
        expect(skipWarnings(output)).toEqual([]);
      });

      check('pull all, -D and no -C, the folder is not there yet', async () => {
        const { output, code } = await runAgainst([
          'config',
          'pull',
          'all',
          '-D',
          'fresh',
        ]);

        expect(output).not.toMatch(/required option/);
        // nobody named a config folder, and the command is about to make the working directory: no warning about a folder
        expect(output).not.toMatch(/^The config folder /m);
        expect(skipWarnings(output)).toEqual([
          'Skipping service objects: no service-objects.json in the config folder.',
        ]);
        expect(failedSteps(output)).toEqual(PULL_ALL_FAKE_GAP_STEPS);
        expect(code).toBe(1);
        expect(fs.statSync(path.join(work, 'fresh')).isDirectory()).toBe(true);
      });

      check(
        'pull all, no -C, a service-objects.json in the working directory is read',
        async () => {
          fs.writeFileSync(path.join(work, 'service-objects.json'), '{}');

          const { output } = await runAgainst(['config', 'pull', 'all']);

          expect(output).not.toMatch(/required option/);
          // the file is there, so the step does not skip, and does not fail
          expect(skipWarnings(output)).toEqual([]);
          expect(failedSteps(output)).toEqual(PULL_ALL_FAKE_GAP_STEPS);
        }
      );

      check(
        'pull all, no -C, a service-objects.json that cannot be read is a failed step: the file of the working directory is the one that is read',
        async () => {
          fs.writeFileSync(path.join(work, 'service-objects.json'), 'not json');

          const { output, code } = await runAgainst(['config', 'pull', 'all']);

          expect(failedSteps(output)).toEqual(
            [...PULL_ALL_FAKE_GAP_STEPS, 'service-objects'].sort()
          );
          expect(code).toBe(1);
        }
      );
    });

    describe('f. push restart asks first: -s only reads, --yes and --check are not refused before the login (the plain form is the row `push restart`)', () => {
      check('push restart -s', async () => {
        const { output, requests } = await runAgainst([
          'config',
          'push',
          'restart',
          '-s',
        ]);

        expect(output).not.toMatch(/Refusing/);
        expect(
          requests.some(
            ({ method, url }) =>
              method === 'GET' &&
              url.split('?')[0].endsWith('/environment/startup')
          )
        ).toBe(true);
        expect(writesOf(requests)).toEqual([]);
      });

      check('push restart --yes', async () => {
        const { output, requests } = await runAgainst([
          'config',
          'push',
          'restart',
          '--yes',
        ]);

        expect(output).not.toMatch(/Refusing|unknown option/);
        expect(
          requests.some(({ url }) =>
            url.split('?')[0].endsWith('/environment/startup')
          )
        ).toBe(true);
      });

      check('push restart --check', async () => {
        const { output, requests } = await runAgainst([
          'config',
          'push',
          'restart',
          '--check',
        ]);

        // the refusal of a check that finds something to load is in FrConfigRestartOps, tested with it
        expect(output).not.toMatch(/Refusing|unknown option/);
        expect(
          requests.some(({ url }) =>
            url.split('?')[0].endsWith('/environment/startup')
          )
        ).toBe(true);
      });
    });

    describe('g. a named item that is not there is said in plain words (exit 1, nothing written)', () => {
      const NAMED = [
        [
          'push managed-objects -i',
          ['config', 'push', 'managed-objects', '-i', 'nosuch'],
          /Managed object 'nosuch' not found: '.*managed-objects\/nosuch\/nosuch\.json' does not exist\./,
        ],
        [
          'push connector-mappings -i',
          ['config', 'push', 'connector-mappings', '-i', 'nosuch'],
          /Connector mapping 'nosuch' not found: '.*sync\/mappings\/nosuch\/nosuch\.json' does not exist\./,
        ],
      ];
      for (const [name, args, says] of NAMED) {
        check(name, async () => {
          const result = await runAgainst(args);

          expect({
            name,
            violations: violations(name, { exit: 1, says }, result),
          }).toEqual({ name, violations: [] });
        });
      }
    });

    describe('every known deviation names a row or a test of this file', () => {
      it('is true', () => {
        expect(
          Object.keys(KNOWN_DEVIATIONS).filter((name) => !registered.has(name))
        ).toEqual([]);
      });
    });
  }
);
