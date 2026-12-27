import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The ESV placeholder guard (core 0030, frodo-cli#1625) and its override `--allow-unresolved-esv`, with the REAL CLI of
 * this checkout against a fake tenant (test/utils/FakeAm.mjs, a separate process), through the real library: frodo-lib
 * refuses to write a script text, and a configuration file that a push of a file set writes, that names an ESV
 * placeholder for an ESV the tenant does not hold, and the log of the requests that the tenant received says what was
 * written.
 *
 * For each command that reaches the library functions that write script text: a script that names a missing ESV is not
 * written, the run goes on with the others and exits with 1 (record 0040), `--allow-failures` alone does not write it
 * and the override does; an ESV that exists needs no override; ESVs that cannot be read refuse as well. The table of
 * the 36 `config push` commands that push a file set does the same for a configuration file, on one guarded path of
 * each; the ten imports and `config push` apps and scripts are not in it, because the library checks their
 * script text only. A second table shows the path of `config push oauth2-agents` that the library does not check yet (the
 * OAuth2 clients): their files are written, which its help says.
 *
 * A placeholder is built from parts here and written to the files of a temporary folder: it is never a literal of this
 * source, which could be imported by accident. No tenant, no secrets, no master key, no terminal; a temporary HOME and
 * working directory keep it away from real profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** How the advice of the guard starts: it is the same for script text and for a configuration object. */
const NOT_WRITTEN = 'The script text or configuration object was not written';

const placeholder = (name) => `&${'{'}esv.${name}}`;
const MISSING = placeholder('example.name');
const MISSING_ID = 'esv-example-name';

const ALPHA = '/am/json/realms/root/realms/alpha';
const REFUSED_ID = 'aaaaaaaa-0000-0000-0000-000000000001';
const FINE_ID = 'bbbbbbbb-0000-0000-0000-000000000002';

/** A script of an export file, as `frodo script export` writes it (the text is base64). */
const exported = (id, name, text) => ({
  _id: id,
  name,
  description: '',
  default: false,
  language: 'JAVASCRIPT',
  context: 'SOCIAL_IDP_PROFILE_TRANSFORMATION',
  script: Buffer.from(text).toString('base64'),
  createdBy: 'x',
  creationDate: 0,
  lastModifiedBy: 'x',
  lastModifiedDate: 0,
});

suite('the ESV placeholder guard against a fake tenant', () => {
  let home;
  let work;
  let record;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-esv-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-esv-work-'));
    record = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /**
   * Starts the fake, which takes every write, and runs the CLI once against it, without a terminal. `esvs` says what
   * the tenant holds: `{ variables, secrets }` (lists of ids), or nothing for a tenant whose ESV routes answer 404, so
   * that the lists cannot be read. `tenant` adds options of `startFakeAm` for what a command needs besides the ESVs.
   */
  async function run(args, { esvs, home: environment = {}, tenant = {} } = {}) {
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      acceptWrites: true,
      emptyCollections: true,
      realms: ['alpha', 'bravo'],
      ...(esvs ? { variables: esvs.variables, secrets: esvs.secrets } : {}),
      // what a command needs of the tenant besides the ESVs (the agents of a realm, for example)
      ...tenant,
    });
    const host = `http://127.0.0.1:${fakeAm.port}/am`;
    const argv = [...args, host, 'alpha', '--type', 'cloud'];
    return new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, argv, {
        cwd: work,
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          FRODO_REALM: '',
          FRODO_TEST: '',
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: serviceAccountJwk,
          NODE_OPTIONS: '',
          NO_COLOR: '1',
          ...environment,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
  }

  const write = (files) => {
    for (const [relative, content] of Object.entries(files)) {
      const target = path.join(work, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(
        target,
        typeof content === 'string' ? content : JSON.stringify(content)
      );
    }
  };

  const requests = () => readRequests(record);
  const isLogin = ({ url }) =>
    /authenticate|oauth2\/access_token|serverinfo|sessions|environment\/scopes|\/json\/realms\?|_action=logout/.test(
      url
    );
  /** The requests that change the tenant. */
  const writes = () =>
    requests().filter(
      ({ method, url }) =>
        ['PUT', 'PATCH', 'DELETE', 'POST'].includes(method) &&
        !isLogin({ url }) &&
        !url.includes('_action=nextdescendents')
    );
  const wrote = (method, urlPath) =>
    writes().some(
      (w) => w.method === method && w.url.split('?')[0] === urlPath
    );
  /** Whether a request asked the tenant for its ESVs. */
  const readEsvs = () =>
    requests().some(({ url }) =>
      /\/environment\/(variables|secrets)/.test(url)
    );

  // an export file with two scripts: the first names an ESV in a comment, as in the incident, the second names none
  const twoScripts = () =>
    write({
      'a.script.json': {
        script: {
          [REFUSED_ID]: exported(
            REFUSED_ID,
            'refused one',
            `// uses ${MISSING}\nvar a = 1;`
          ),
          [FINE_ID]: exported(FINE_ID, 'fine one', 'var b = 2;'),
        },
      },
    });

  describe('script import', () => {
    const NONE = { esvs: { variables: [], secrets: [] } };

    const MORE_ID = 'cccccccc-0000-0000-0000-000000000003';
    /** An export file with two refused scripts and one that names no ESV. */
    const twoRefusedScripts = () =>
      write({
        'm.script.json': {
          script: {
            [REFUSED_ID]: exported(
              REFUSED_ID,
              'refused one',
              `// uses ${MISSING}\nvar a = 1;`
            ),
            [MORE_ID]: exported(
              MORE_ID,
              'refused two',
              `// uses ${MISSING}\nvar c = 3;`
            ),
            [FINE_ID]: exported(FINE_ID, 'fine one', 'var b = 2;'),
          },
        },
      });

    it(
      'prints the ways out once for the run, however many scripts it refuses, and the message of each refusal',
      async () => {
        twoRefusedScripts();

        const { code, output } = await run(
          ['script', 'import', '-f', 'm.script.json'],
          NONE
        );

        expect(code).toBe(1);
        expect(output).toMatch(/2 of 3 scripts failed/);
        // each refusal names its script and the placeholder
        expect(
          output.split(`(id ${MISSING_ID})`).length - 1
        ).toBeGreaterThanOrEqual(2);
        // the way out is printed once for the whole run
        expect(output.split(NOT_WRITTEN).length - 1).toBe(1);
        expect(output.split('--allow-unresolved-esv').length - 1).toBe(1);
      },
      TIMEOUT
    );

    it(
      'a placeholder with a - in the name is refused although the ESV exists, and the advice does not say that the ESV does not exist',
      async () => {
        write({
          'h.script.json': {
            script: {
              [REFUSED_ID]: exported(
                REFUSED_ID,
                'typed with a hyphen',
                `// uses ${placeholder('example-name')}\nvar a = 1;`
              ),
              [FINE_ID]: exported(FINE_ID, 'fine one', 'var b = 2;'),
            },
          },
        });

        const { code, output } = await run(
          ['script', 'import', '-f', 'h.script.json'],
          { esvs: { variables: [MISSING_ID], secrets: [] } }
        );

        expect(code).toBe(1);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
        // the message says which case this is: the form, not a missing ESV
        expect(output).toContain("with a '-' in the name");
        expect(output).not.toContain('does not exist in this tenant');
        // the advice offers the correction of the name and does not claim that the ESV is missing
        expect(output).toContain(NOT_WRITTEN);
        expect(output).toContain(
          "correct the name if it is spelled in a form that is not the documented one (each '-' of an ESV id is a '.' in the name)"
        );
        expect(output).not.toContain('names an ESV that does not exist');
      },
      TIMEOUT
    );

    it(
      'refuses a script that names an ESV the tenant does not hold, writes the other, names the placeholder and the id, and exits with 1',
      async () => {
        twoScripts();

        const { code, output } = await run(
          ['script', 'import', '-f', 'a.script.json'],
          NONE
        );

        expect(code).toBe(1);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
        // the message of the library, with the placeholder and the id it looked for
        expect(output).toContain(
          `Script text names an ESV that does not exist in this tenant: ${MISSING} (id ${MISSING_ID})`
        );
        // the summary names the item and the placeholder, not a generic failure
        expect(output).toMatch(/1 of 2 scripts failed/);
        expect(output).toMatch(
          /- Error updating alpha realm script: Script text names an ESV/
        );
        // the advice of this command line names the ways out and the guide-free override
        expect(output).toContain('Create the ESV first');
        expect(output).toContain('--allow-unresolved-esv');
      },
      TIMEOUT
    );

    it(
      'the examples of the help run as written: -A reads the *.script.json files of the directory, refuses without the option and writes with it, and opens no prompt',
      async () => {
        twoScripts();

        const refused = await run(['script', 'import', '-A'], NONE);

        expect(refused.code).toBe(1);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
        fakeAm.stop();
        fs.rmSync(record, { force: true });

        const allowed = await run(
          ['script', 'import', '-A', '--allow-unresolved-esv'],
          NONE
        );

        expect(allowed.code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(true);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
      },
      TIMEOUT
    );

    it(
      '--allow-failures alone does not write the refused script: it only changes the exit code',
      async () => {
        twoScripts();

        const { code, output } = await run(
          ['script', 'import', '-f', 'a.script.json', '--allow-failures'],
          NONE
        );

        expect(code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
        expect(output).toContain(
          'The exit code stays 0 because --allow-failures was given.'
        );
      },
      TIMEOUT
    );

    it(
      '--allow-unresolved-esv writes both scripts and exits with 0, without asking the tenant for its ESVs',
      async () => {
        twoScripts();

        const { code, output } = await run(
          ['script', 'import', '-f', 'a.script.json', '--allow-unresolved-esv'],
          NONE
        );

        expect(code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(true);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
        expect(readEsvs()).toBe(false);
        expect(output).not.toContain('does not exist in this tenant');
      },
      TIMEOUT
    );

    it(
      'an ESV that exists needs no override: both scripts are written',
      async () => {
        twoScripts();

        const { code } = await run(
          ['script', 'import', '-f', 'a.script.json'],
          {
            esvs: { variables: [MISSING_ID], secrets: [] },
          }
        );

        expect(code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(true);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
      },
      TIMEOUT
    );

    it(
      'a tenant whose ESVs cannot be read refuses as well, says so, and the override writes',
      async () => {
        twoScripts();

        const refused = await run(['script', 'import', '-f', 'a.script.json']);

        expect(refused.code).toBe(1);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
        expect(refused.output).toContain('cannot be read');
        expect(refused.output).toContain('fr:idc:esv:read');
        expect(refused.output).toMatch(
          /- Error updating alpha realm script: Script text names an ESV placeholder/
        );
        fakeAm.stop();
        fs.rmSync(record, { force: true });

        const allowed = await run([
          'script',
          'import',
          '-f',
          'a.script.json',
          '--allow-unresolved-esv',
        ]);

        expect(allowed.code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(true);
      },
      TIMEOUT
    );

    it(
      'a script without a placeholder makes no request for ESVs, with or without the option',
      async () => {
        write({
          'b.script.json': {
            script: { [FINE_ID]: exported(FINE_ID, 'fine one', 'var b = 2;') },
          },
        });

        const { code } = await run(['script', 'import', '-f', 'b.script.json']);

        expect(code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
        expect(readEsvs()).toBe(false);
      },
      TIMEOUT
    );

    it(
      'the option is not read from the environment',
      async () => {
        twoScripts();

        const { code } = await run(
          ['script', 'import', '-f', 'a.script.json'],
          {
            ...NONE,
            home: {
              FRODO_ALLOW_UNRESOLVED_ESV: 'true',
              FRODO_MCP_ALLOW_UNRESOLVED_ESV: 'true',
            },
          }
        );

        expect(code).toBe(1);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
      },
      TIMEOUT
    );
  });

  describe('config push', () => {
    const NONE = { esvs: { variables: [], secrets: [] } };

    /** The files of a push of two scripts of the realm alpha and one custom node. */
    const tree = () =>
      write({
        'realms/alpha/scripts/scripts-config/refused.json': {
          _id: REFUSED_ID,
          name: 'refused one',
          context: 'AUTHENTICATION_TREE_DECISION_NODE',
          language: 'JAVASCRIPT',
          script: {
            file: 'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/refused.js',
          },
        },
        'realms/alpha/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/refused.js': `// uses ${MISSING}\noutcome = "true";`,
        'realms/alpha/scripts/scripts-config/fine.json': {
          _id: FINE_ID,
          name: 'fine one',
          context: 'AUTHENTICATION_TREE_DECISION_NODE',
          language: 'JAVASCRIPT',
          script: {
            file: 'scripts-content/AUTHENTICATION_TREE_DECISION_NODE/fine.js',
          },
        },
        'realms/alpha/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/fine.js':
          'outcome = "true";',
      });

    it(
      'push scripts refuses the script that names a missing ESV, pushes the other and exits with 1; the override pushes both',
      async () => {
        tree();

        const refused = await run(
          ['config', 'push', 'scripts', '-D', work],
          NONE
        );

        expect(refused.code).toBe(1);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
        expect(refused.output).toContain(`(id ${MISSING_ID})`);
        fakeAm.stop();
        fs.rmSync(record, { force: true });

        const allowed = await run(
          ['config', 'push', 'scripts', '-D', work, '--allow-unresolved-esv'],
          NONE
        );

        expect(allowed.code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(true);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
      },
      TIMEOUT
    );

    it(
      'push scripts with --allow-failures alone does not write the refused script',
      async () => {
        tree();

        const { code } = await run(
          ['config', 'push', 'scripts', '-D', work, '--allow-failures'],
          NONE
        );

        expect(code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
        expect(wrote('PUT', `${ALPHA}/scripts/${FINE_ID}`)).toBe(true);
      },
      TIMEOUT
    );

    it(
      'push all-static fails the step of the scripts, runs the others, exits with 1; the override passes it',
      async () => {
        tree();

        const refused = await run(
          ['config', 'push', 'all-static', '-D', work],
          NONE
        );

        expect(refused.code).toBe(1);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(false);
        expect(refused.output).toContain(`(id ${MISSING_ID})`);
        fakeAm.stop();
        fs.rmSync(record, { force: true });

        const allowed = await run(
          [
            'config',
            'push',
            'all-static',
            '-D',
            work,
            '--allow-unresolved-esv',
          ],
          NONE
        );

        expect(allowed.code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${REFUSED_ID}`)).toBe(true);
      },
      TIMEOUT
    );

    it(
      'push nodes refuses a custom node whose script names a missing ESV: nothing is created; the override creates it',
      async () => {
        write({
          'custom-nodes/nodes/n1/n1.json': {
            _id: 'n1',
            displayName: 'n1',
            script: { file: 'n1.js' },
          },
          'custom-nodes/nodes/n1/n1.js': `// uses ${MISSING}\noutcome = "true";`,
        });

        const refused = await run(
          ['config', 'push', 'nodes', '-D', work],
          NONE
        );

        expect(refused.code).toBe(1);
        expect(wrote('POST', '/am/json/node-designer/node-type')).toBe(false);
        expect(refused.output).toContain(`(id ${MISSING_ID})`);
        fakeAm.stop();
        fs.rmSync(record, { force: true });

        const allowed = await run(
          ['config', 'push', 'nodes', '-D', work, '--allow-unresolved-esv'],
          NONE
        );

        expect(allowed.code).toBe(0);
        expect(wrote('POST', '/am/json/node-designer/node-type')).toBe(true);
      },
      TIMEOUT
    );
  });

  /**
   * The commands of `config push` that push the files of a file set (core 0030): the library refuses an object whose
   * file names an ESV placeholder for an ESV that the tenant does not hold, and each of these commands has the
   * option that writes it anyway. For each: the files of a push of one object that names the missing ESV (the
   * placeholder stands in a text member of the object, which is what the guard reads), the requests that write it,
   * and what the fake tenant needs besides the ESVs (the agents of a realm).
   */
  const MISSING_IN = (what) => `${what} ${MISSING}`;
  const agentFiles = (agentType, id, extra = {}) => ({
    [`realms/alpha/realm-config/agents/${agentType}/${id}.json`]: {
      _id: id,
      _type: { _id: agentType, name: agentType, collection: true },
      description: MISSING_IN('uses'),
      ...extra,
    },
  });
  const agentWrite = (agentType, id) => [
    ['PUT', `${ALPHA}/realm-config/agents/${agentType}/${id}`],
  ];
  const kbaFiles = {
    'kba/selfservice.kba.json': {
      _id: 'selfservice.kba',
      minimumAnswersToDefine: 1,
      questions: { 1: { en: MISSING_IN('what is') } },
    },
  };
  const FILE_SET_COMMANDS = [
    {
      command: 'access-config',
      files: {
        'access-config/access.json': {
          _id: 'access',
          configs: [
            {
              pattern: 'info/*',
              roles: '*',
              methods: 'read',
              actions: '*',
              description: MISSING_IN('uses'),
            },
          ],
        },
      },
      writes: [['PUT', '/openidm/config/access']],
    },
    {
      command: 'audit',
      files: {
        'audit/audit.json': {
          _id: 'audit',
          auditServiceConfig: { description: MISSING_IN('uses') },
        },
      },
      writes: [['PUT', '/openidm/config/audit']],
    },
    {
      command: 'cookie-domains',
      files: {
        'cookie-domains/cookie-domains.json': {
          domains: ['example.com'],
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', '/environment/cookie-domains']],
    },
    {
      command: 'cors',
      files: {
        'cors/cors-config.json': {
          idmCorsConfig: {
            _id: 'servletfilter/cors',
            initParams: {},
            description: MISSING_IN('uses'),
          },
          corsServices: [],
          corsServiceGlobal: {
            _id: '',
            _type: { _id: 'CorsService', name: 'CORS Service' },
            description: MISSING_IN('uses'),
          },
        },
      },
      writes: [
        ['PUT', '/openidm/config/servletfilter/cors'],
        ['PUT', '/am/json/global-config/services/CorsService'],
      ],
    },
    {
      command: 'csp',
      files: {
        'csp/csp.json': {
          enforced: {
            active: false,
            directives: { 'frame-ancestors': [MISSING] },
          },
          'report-only': {
            active: true,
            directives: { 'frame-ancestors': [MISSING] },
          },
        },
      },
      writes: [
        ['PUT', '/environment/content-security-policy/enforced'],
        ['PUT', '/environment/content-security-policy/report-only'],
      ],
    },
    {
      command: 'email-provider',
      files: {
        'email-provider/external.email.json': {
          _id: 'external.email',
          host: 'smtp.example.com',
          port: 25,
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', '/openidm/config/external.email']],
    },
    {
      command: 'endpoints',
      files: {
        'endpoints/e1/e1.json': {
          _id: 'endpoint/e1',
          context: 'endpoint/e1',
          type: 'text/javascript',
          file: 'e1.js',
          description: MISSING_IN('uses'),
        },
        'endpoints/e1/e1.js': 'var x = 1;',
      },
      writes: [['PUT', '/openidm/config/endpoint/e1']],
    },
    {
      command: 'idm-authentication',
      files: {
        'idm-authentication-config/authentication.json': {
          _id: 'authentication',
          rsFilter: { description: MISSING_IN('uses') },
        },
      },
      writes: [['PUT', '/openidm/config/authentication']],
    },
    {
      command: 'internal-roles',
      files: {
        'internal-roles/zz-role.json': {
          _id: 'zz-role',
          name: 'zz-role',
          description: MISSING_IN('uses'),
          privileges: [
            {
              name: 'zz',
              path: 'managed/alpha_user',
              actions: [],
              permissions: ['VIEW'],
            },
          ],
        },
      },
      writes: [['PUT', '/openidm/internal/role/zz-role']],
    },
    {
      // a journey and its node; the placeholder is in the description of the journey, which no script text carries
      command: 'journeys',
      files: {
        'realms/alpha/journeys/zion-journey/zion-journey.json': {
          _id: 'zion-journey',
          description: MISSING_IN('uses'),
          enabled: true,
          entryNodeId: 'cfcd2084-95d5-35ef-a6e7-d7f9f98764db',
          identityResource: 'managed/alpha_user',
          innerTreeOnly: false,
          mustRun: false,
          noSession: false,
          nodes: {
            'cfcd2084-95d5-35ef-a6e7-d7f9f98764db': {
              connections: {
                false: 'e301438c-0bd0-429c-ab0c-66126501069a',
                true: '70e691a5-1e33-4ac3-a356-e7b6d60d92e0',
              },
              displayName: 'Amster Jwt Decision Node',
              nodeType: 'AmsterJwtDecisionNode',
              x: 200,
              y: 30,
            },
          },
          staticNodes: {
            '70e691a5-1e33-4ac3-a356-e7b6d60d92e0': { x: 500, y: 30 },
            'e301438c-0bd0-429c-ab0c-66126501069a': { x: 500, y: 130 },
            startNode: { x: 50, y: 30 },
          },
          uiConfig: { categories: '["Authentication"]' },
        },
        'realms/alpha/journeys/zion-journey/nodes/Amster Jwt Decision Node - cfcd2084-95d5-35ef-a6e7-d7f9f98764db.json':
          {
            _id: 'cfcd2084-95d5-35ef-a6e7-d7f9f98764db',
            _outcomes: [
              { displayName: 'True', id: 'true' },
              { displayName: 'False', id: 'false' },
            ],
            _type: {
              _id: 'AmsterJwtDecisionNode',
              collection: true,
              name: 'Amster Jwt Decision Node',
            },
            authorizedKeys: '/var/run/secrets/amster/authorized_keys',
          },
      },
      writes: [
        [
          'PUT',
          `${ALPHA}/realm-config/authentication/authenticationtrees/trees/zion-journey`,
        ],
      ],
    },
    {
      command: 'kba',
      files: kbaFiles,
      writes: [['PUT', '/openidm/config/selfservice.kba']],
    },
    {
      command: 'locales',
      files: {
        'locales/fr.json': {
          _id: 'uilocale/fr',
          admin: { title: MISSING_IN('uses') },
        },
      },
      writes: [['PUT', '/openidm/config/uilocale/fr']],
    },
    {
      command: 'connector-mappings',
      files: {
        'sync/mappings/m1/m1.json': {
          name: 'm1',
          source: 'a',
          target: 'b',
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', '/openidm/config/sync']],
    },
    {
      command: 'connector-servers',
      files: {
        'sync/rcs/provisioner.openicf.connectorinfoprovider.json': {
          _id: 'provisioner.openicf.connectorinfoprovider',
          connectorsLocation: 'connectors',
          remoteConnectorServers: [
            { name: 'rcs', host: 'rcs.example.com', port: 8759, key: MISSING },
          ],
        },
      },
      writes: [
        ['PUT', '/openidm/config/provisioner.openicf.connectorinfoprovider'],
      ],
    },
    {
      command: 'connectors',
      files: {
        'sync/connectors/zion.json': {
          _id: 'provisioner.openicf/zion',
          name: 'zion',
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', '/openidm/config/provisioner.openicf/zion']],
    },
    {
      command: 'remote-proxies',
      files: {
        'remote-proxies/zion-proxy.json': {
          _id: 'external.idm/zion-proxy',
          authType: 'basic',
          enabled: true,
          instanceUrl: 'https://zion-proxy.example.com/',
          userName: 'proxy-user',
          password: 'proxy-password',
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', '/openidm/config/external.idm/zion-proxy']],
    },
    {
      command: 'authn',
      files: {
        'realms/alpha/realm-config/authentication.json': {
          _id: '',
          _type: { _id: 'EMPTY' },
          description: MISSING_IN('uses'),
          core: { orgConfig: 'x' },
        },
      },
      writes: [['PUT', `${ALPHA}/realm-config/authentication`]],
    },
    {
      command: 'password-policy',
      files: {
        'realms/alpha/password-policy/alpha_user-password-policy.json': {
          _id: 'fieldPolicy/alpha_user',
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', '/openidm/config/fieldPolicy/alpha_user']],
    },
    {
      command: 'org-privileges',
      files: {
        'org-privileges/alphaOrgPrivileges.json': {
          _id: 'alphaOrgPrivileges',
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', '/openidm/config/alphaOrgPrivileges']],
    },
    {
      command: 'secretstore-mappings',
      files: {
        'realms/alpha/secret-mappings/esv-zion.json': {
          _id: 'esv-zion',
          secretId: 'esv-zion',
          aliases: [MISSING_IN('uses')],
        },
      },
      writes: [
        [
          'PUT',
          `${ALPHA}/realm-config/secrets/stores/GoogleSecretManagerSecretStoreProvider/ESV/mappings/esv-zion`,
        ],
      ],
    },
    {
      command: 'email-templates',
      files: {
        'email-templates/t1/t1.json': {
          _id: 'emailTemplate/t1',
          displayName: MISSING_IN('uses'),
          enabled: true,
        },
      },
      writes: [['PUT', '/openidm/config/emailTemplate/t1']],
    },
    {
      command: 'schedules',
      files: {
        'schedules/sch1/sch1.json': {
          _id: 'schedule/sch1',
          enabled: false,
          persisted: true,
          type: 'cron',
          schedule: '0 0 * * * ?',
          description: MISSING_IN('uses'),
          invokeService: 'script',
          invokeContext: {
            script: { type: 'text/javascript', file: 'sch1.js' },
          },
        },
        'schedules/sch1/sch1.js': 'var y = 2;',
      },
      writes: [['PUT', '/openidm/config/schedule/sch1']],
    },
    {
      command: 'saml',
      files: {
        'realms/alpha/realm-config/saml/hosted/idp.json': {
          config: {
            _id: Buffer.from('urn:zion:idp').toString('base64url'),
            entityId: 'urn:zion:idp',
            identityProvider: { note: MISSING_IN('uses') },
          },
          metadata: '<md/>',
        },
      },
      // the SAML side of the fake tenant, which holds no provider (test/utils/FakeAmSaml.mjs)
      samlTenant: {},
      writes: [['POST', `${ALPHA}/realm-config/saml2/hosted/`]],
    },
    {
      command: 'services',
      files: {
        'realms/alpha/services/svc.json': {
          _id: 'svc',
          _type: { _id: 'svc' },
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', `${ALPHA}/realm-config/services/svc`]],
    },
    {
      command: 'terms-and-conditions',
      files: {
        'terms-conditions/terms-conditions.json': {
          _id: 'selfservice.terms',
          active: '0.1',
          description: MISSING_IN('uses'),
          versions: [
            {
              version: '0.1',
              termsTranslations: { en: { file: '0.1/en.html' } },
            },
          ],
        },
        'terms-conditions/0.1/en.html': '<p>terms</p>',
      },
      writes: [['PUT', '/openidm/config/selfservice.terms']],
    },
    {
      command: 'themes',
      files: {
        'realms/alpha/themes/Zion/Zion.json': {
          _id: 'zion-id',
          name: 'Zion',
          isDefault: false,
          description: MISSING_IN('uses'),
        },
      },
      // the themes of every realm are one entity of the tenant, which a push of a realm reads and writes back
      tenant: {
        idmEntities: {
          'ui/themerealm': { _id: 'ui/themerealm', realm: { alpha: [] } },
        },
      },
      writes: [['PUT', '/openidm/config/ui/themerealm']],
    },
    {
      command: 'ui-config',
      files: {
        'ui/ui-configuration.json': {
          _id: 'ui/configuration',
          configuration: { lang: 'en', description: MISSING_IN('uses') },
        },
      },
      writes: [['PUT', '/openidm/config/ui/configuration']],
    },
    {
      command: 'nodes',
      files: {
        'custom-nodes/nodes/n1/n1.json': {
          _id: 'n1',
          displayName: 'n1',
          description: MISSING_IN('uses'),
          script: { file: 'n1.js' },
        },
        'custom-nodes/nodes/n1/n1.js': 'outcome = "true";',
      },
      writes: [['POST', '/am/json/node-designer/node-type']],
    },
    {
      command: 'agents',
      files: agentFiles('WebAgent', 'web-a'),
      writes: agentWrite('WebAgent', 'web-a'),
    },
    {
      command: 'oauth2-agents',
      files: agentFiles('WebAgent', 'web-a'),
      writes: agentWrite('WebAgent', 'web-a'),
    },
    {
      command: 'aiagents',
      files: agentFiles('AIAgent', 'ai-a'),
      tenant: { agents: { alpha: { AIAgent: [] } } },
      writes: agentWrite('AIAgent', 'ai-a'),
    },
    {
      command: 'managed-objects',
      files: {
        'managed-objects/x/x.json': {
          name: 'x',
          description: MISSING_IN('uses'),
        },
      },
      writes: [['PUT', '/openidm/config/managed']],
    },
    {
      command: 'oauth-cimd-profiles',
      files: agentFiles('CIMDProfile', 'zion-agents'),
      tenant: { agents: { alpha: { CIMDProfile: [] } } },
      writes: agentWrite('CIMDProfile', 'zion-agents'),
    },
    {
      command: 'oauth-issuers',
      files: agentFiles('TrustedJwtIssuer', 'zion-issuer', {
        issuer: 'https://zion-issuer.example.com',
        allowedSubjects: ['zion-subject'],
      }),
      writes: agentWrite('TrustedJwtIssuer', 'zion-issuer'),
    },
    {
      command: 'oauth-software-publishers',
      files: agentFiles('SoftwarePublisher', 'zion-publisher', {
        issuer: 'https://zion-publisher.example.com',
      }),
      tenant: { agents: { alpha: { SoftwarePublisher: [] } } },
      writes: agentWrite('SoftwarePublisher', 'zion-publisher'),
    },
    {
      command: 'all-static',
      files: kbaFiles,
      writes: [['PUT', '/openidm/config/selfservice.kba']],
    },
  ];

  describe('config push of the files of a file set', () => {
    const NONE = { esvs: { variables: [], secrets: [] } };
    const OVERRIDE = '--allow-unresolved-esv';

    /** Whether the requests of this run include every write of the table row. */
    const wroteAll = (row) =>
      row.writes.every(([method, urlPath]) => wrote(method, urlPath));
    const wroteNone = (row) =>
      row.writes.every(([method, urlPath]) => !wrote(method, urlPath));
    /** The requests that asked the tenant for its ESV lists, as the paths of the two reads. */
    const esvReads = () =>
      requests()
        .filter(
          ({ method, url }) =>
            method === 'GET' && /\/environment\/(variables|secrets)/.test(url)
        )
        .map(({ url }) => url.split('?')[0].replace(/^.*\/environment\//, ''));

    it('the table names 36 commands, each of them once, and all of them are commands of config push that have the option', async () => {
      expect(FILE_SET_COMMANDS).toHaveLength(36);
      const names = FILE_SET_COMMANDS.map(({ command }) => command);
      expect(new Set(names).size).toBe(36);
    });

    describe.each(FILE_SET_COMMANDS)('config push $command', (row) => {
      const args = (...more) => [
        'config',
        'push',
        row.command,
        '-D',
        work,
        ...more,
      ];
      const tenant = row.tenant ?? {};

      // the fake tenant reads the SAML configuration that a row gives it from its environment
      beforeEach(() => {
        if (row.samlTenant) {
          process.env.FAKE_AM_SAML_TENANT = JSON.stringify(row.samlTenant);
        }
      });
      afterEach(() => {
        delete process.env.FAKE_AM_SAML_TENANT;
      });

      it(
        'refuses an object that names an ESV the tenant does not hold: exit 1, nothing written, the message and the way out name the option, the ESVs are read once',
        async () => {
          write(row.files);

          const { code, output } = await run(args(), { ...NONE, tenant });

          expect(code).toBe(1);
          expect(wroteNone(row)).toBe(true);
          expect(output).toContain(`(id ${MISSING_ID})`);
          expect(output).toContain(NOT_WRITTEN);
          expect(output).toContain(OVERRIDE);
          expect(output.split(NOT_WRITTEN).length - 1).toBe(1);
          expect(esvReads()).toEqual(['variables', 'secrets']);
        },
        TIMEOUT
      );

      it(
        'writes it with --allow-unresolved-esv, without asking the tenant for its ESVs',
        async () => {
          write(row.files);

          const { code, output } = await run(args(OVERRIDE), {
            ...NONE,
            tenant,
          });

          expect(code).toBe(0);
          expect(wroteAll(row)).toBe(true);
          expect(esvReads()).toEqual([]);
          expect(output).not.toContain(NOT_WRITTEN);
        },
        TIMEOUT
      );

      it(
        'writes it when the ESV is listed, with no option',
        async () => {
          write(row.files);

          const { code } = await run(args(), {
            esvs: { variables: [MISSING_ID], secrets: [] },
            tenant,
          });

          expect(code).toBe(0);
          expect(wroteAll(row)).toBe(true);
          expect(esvReads()).toEqual(['variables', 'secrets']);
        },
        TIMEOUT
      );

      it(
        'refuses as unverified when the ESVs of the tenant cannot be read, and writes with the option',
        async () => {
          write(row.files);

          const refused = await run(args(), { tenant });

          expect(refused.code).toBe(1);
          expect(wroteNone(row)).toBe(true);
          expect(refused.output).toContain('cannot be read');
          expect(refused.output).toContain('fr:idc:esv:read');
          expect(refused.output).toContain(NOT_WRITTEN);
          expect(refused.output).toContain(OVERRIDE);
          fakeAm.stop();
          fs.rmSync(record, { force: true });

          const allowed = await run(args(OVERRIDE), { tenant });

          expect(allowed.code).toBe(0);
          expect(wroteAll(row)).toBe(true);
          expect(esvReads()).toEqual([]);
        },
        TIMEOUT
      );
    });
  });

  /**
   * The path of one command that pushes a file set which the library does NOT check yet (the core record on the ESV placeholder guard lists it as a later
   * step): `config push oauth2-agents` pushes its OAuth2 clients with `importAgent`. Its help says so ("are written
   * without this check"), and the row writes a file that names an ESV the tenant does not hold, with the ESV lists empty,
   * and shows that the file is written, that the tenant is not asked for its ESVs, and that nothing is refused. THE DAY
   * THE LIBRARY GUARDS THIS PATH ITS ROW FAILS: take the sentence out of oauth2-agents, classify the command in
   * test/unit/UnresolvedEsvOption.test.js, turn the row into a refused row of the table above, and let the help change
   * with it. (The steps `cors` and `managed-objects` of `config push all-static` were in this table until both ran
   * through the file-set functions of the library: they are rows of the table above now, driven by their own commands.)
   */
  describe('config push of files that the library does not check yet', () => {
    const NONE = { esvs: { variables: [], secrets: [] } };
    const uses = `uses ${MISSING}`;
    const UNCHECKED_PATHS = [
      {
        command: 'oauth2-agents',
        step: 'OAuth2 clients',
        files: agentFiles('OAuth2Client', 'zion-client', {
          coreOAuth2ClientConfig: {
            clientName: { inherited: false, value: [uses] },
          },
        }),
        writes: agentWrite('OAuth2Client', 'zion-client'),
      },
    ];

    /** Whether any request of the run carries the placeholder in its body. */
    const carriedPlaceholder = () =>
      requests().some(({ body }) =>
        JSON.stringify(body ?? '').includes(MISSING)
      );

    it('the table names the OAuth2 clients of oauth2-agents, once, and no step of all-static: every file that a step of it writes is checked', () => {
      const names = UNCHECKED_PATHS.map(
        ({ command, step }) => `${command}: ${step}`
      );
      expect(names).toEqual(['oauth2-agents: OAuth2 clients']);
    });

    describe.each(UNCHECKED_PATHS)('config push $command: $step', (row) => {
      it(
        'writes a file that names an ESV the tenant does not hold: exit 0, written with the placeholder, the ESV lists not read, nothing refused',
        async () => {
          write(row.files);

          const { code, output } = await run(
            ['config', 'push', row.command, '-D', work],
            NONE
          );

          expect(code).toBe(0);
          for (const [method, urlPath] of row.writes) {
            expect({
              method,
              urlPath,
              written: wrote(method, urlPath),
            }).toEqual({ method, urlPath, written: true });
          }
          expect(carriedPlaceholder()).toBe(true);
          expect(readEsvs()).toBe(false);
          expect(output).not.toContain(NOT_WRITTEN);
          expect(output).not.toContain(MISSING_ID);
        },
        TIMEOUT
      );
    });

    describe.each(['all-static', 'oauth2-agents'])(
      'the help of config push %s',
      (command) => {
        it('says what the rows show: the OAuth2 clients are written without this check, and no step of all-static is', () => {
          const help = cp
            .spawnSync(binaryPath, ['config', 'push', command, '-h'], {
              env: {
                ...process.env,
                HOME: home,
                USERPROFILE: home,
                FRODO_NO_CACHE: 'true',
                FRODO_NO_PROMPT: '1',
                FRODO_NO_UPDATE_CHECK: '1',
                NODE_OPTIONS: '',
                NO_COLOR: '1',
              },
              encoding: 'utf8',
            })
            .stdout.replace(/\s+/g, ' ');
          const rows = UNCHECKED_PATHS.filter((row) => row.command === command);
          expect(rows).toHaveLength(command === 'all-static' ? 0 : 1);
          for (const { step } of rows) {
            expect({ command, step, named: help.includes(step) }).toEqual({
              command,
              step,
              named: true,
            });
          }
          // all-static has no step that is written without the check, and none that checks less: it says neither
          if (command === 'all-static') {
            expect(help).not.toContain('without this check');
            expect(help).not.toContain('is not made in full');
            expect(help).not.toContain('checks only the script text');
          } else {
            expect(help).toContain(
              'OAuth2 clients are written without this check'
            );
            expect(help).not.toContain('is not made in full');
          }
        });
      }
    );
  });

  describe('journey import of one journey (-i)', () => {
    const NONE = { esvs: { variables: [], secrets: [] } };

    /** The journey FrodoTest of the repository's own export, with the placeholder put into the text of one of its scripts. */
    const journeyFile = () => {
      const exportFile = JSON.parse(
        fs.readFileSync(
          path.resolve(
            import.meta.dirname,
            '../e2e/exports/all/allAlphaJourneys.journey.json'
          ),
          'utf8'
        )
      );
      const tree = exportFile.trees.FrodoTest;
      const first = Object.keys(tree.scripts)[0];
      tree.scripts[first].script = Buffer.from(
        `// uses ${MISSING}\n${tree.scripts[first].script}`
      ).toString('base64');
      tree.themes = {};
      write({
        'j.journey.json': {
          meta: exportFile.meta,
          trees: { FrodoTest: tree },
        },
      });
      return first;
    };

    it(
      'refuses the journey, exits with 1 and prints the ways out, as the other commands do; the override imports it',
      async () => {
        const scriptId = journeyFile();

        const refused = await run(
          [
            'journey',
            'import',
            '--no-validate',
            '-i',
            'FrodoTest',
            '-f',
            'j.journey.json',
          ],
          NONE
        );

        expect(refused.code).toBe(1);
        expect(wrote('PUT', `${ALPHA}/scripts/${scriptId}`)).toBe(false);
        expect(refused.output).toContain(`(id ${MISSING_ID})`);
        // the same advice as the commands that print the error themselves, once
        expect(refused.output.split(NOT_WRITTEN).length - 1).toBe(1);
        expect(refused.output).toContain('Create the ESV first');
        expect(refused.output).toContain('--allow-unresolved-esv');
        fakeAm.stop();
        fs.rmSync(record, { force: true });

        const allowed = await run(
          [
            'journey',
            'import',
            '--no-validate',
            '-i',
            'FrodoTest',
            '-f',
            'j.journey.json',
            '--allow-unresolved-esv',
          ],
          NONE
        );

        expect(allowed.code).toBe(0);
        expect(wrote('PUT', `${ALPHA}/scripts/${scriptId}`)).toBe(true);
        expect(allowed.output).not.toContain(NOT_WRITTEN);
      },
      TIMEOUT
    );
  });
});
