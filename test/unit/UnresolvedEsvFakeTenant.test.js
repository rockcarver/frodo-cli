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
 * refuses to write a script text that names an ESV placeholder for an ESV the tenant does not hold, and the log of the
 * requests that the tenant received says what was written.
 *
 * For each command that reaches the library functions that write script text: a script that names a missing ESV is not
 * written, the run goes on with the others and exits with 1 (record 0040), `--allow-failures` alone does not write it
 * and the override does; an ESV that exists needs no override; ESVs that cannot be read refuse as well.
 *
 * A placeholder is built from parts here and written to the files of a temporary folder: it is never a literal of this
 * source, which could be imported by accident. No tenant, no secrets, no master key, no terminal; a temporary HOME and
 * working directory keep it away from real profiles and files. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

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
   * that the lists cannot be read.
   */
  async function run(args, { esvs, home: environment = {} } = {}) {
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      acceptWrites: true,
      emptyCollections: true,
      realms: ['alpha', 'bravo'],
      ...(esvs ? { variables: esvs.variables, secrets: esvs.secrets } : {}),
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
        expect(output.split('The script text was not written').length - 1).toBe(
          1
        );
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
        expect(output).toContain('The script text was not written');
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
        expect(
          refused.output.split('The script text was not written').length - 1
        ).toBe(1);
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
        expect(allowed.output).not.toContain('The script text was not written');
      },
      TIMEOUT
    );
  });
});
