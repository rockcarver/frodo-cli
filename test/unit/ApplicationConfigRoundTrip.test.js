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
 * `frodo config pull apps` and then `frodo config push apps` over the tree that the pull wrote, the real CLI of this checkout
 * against a fake tenant and the real library: what a pull writes is what a push takes. The secrets are not in the tree (an
 * ESV reference for the connector, which the tenant holds, and variables for the client secret and the secret of the SAML
 * provider), and a second push sends the same writes as the first. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;
const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));
const b64 = (text) => Buffer.from(text).toString('base64');
const IDP = 'urn:zion:idp';

const tenant = () => ({
  realms: ['alpha'],
  managedObjects: {
    alpha_application: [
      {
        _id: 'portal-id',
        name: 'Zion Portal',
        ssoEntities: { oidcId: 'zion-portal', idpPrivateId: b64(IDP) },
        connectorId: 'ZionHR',
        mappingNames: ['systemZionHR_user_managedAlpha_user'],
        description: 'Sign in ${at} the portal',
      },
    ],
  },
  managedObjectsStore: true,
  agents: {
    alpha: {
      OAuth2Client: [
        {
          _id: 'zion-portal',
          coreOAuth2ClientConfig: { clientType: 'Confidential' },
          overrideOAuth2ClientConfig: {
            accessTokenModificationScript: 'claims-script',
          },
        },
      ],
    },
  },
  enforceJourneyReferences: true,
  scriptStore: {
    alpha: [
      {
        _id: 'claims-script',
        name: 'Zion Claims',
        context: 'OAUTH2_ACCESS_TOKEN_MODIFICATION',
        text: 'var x = "${kept}";',
      },
    ],
  },
  idmEntities: {
    'provisioner.openicf/ZionHR': {
      configurationProperties: {
        host: 'https://hr.zion.example.com/${tenant}',
        password: '<hr password>',
      },
    },
    sync: {
      mappings: [
        {
          name: 'systemZionHR_user_managedAlpha_user',
          source: 'system/ZionHR/user',
          target: 'managed/alpha_user',
          description: '${not-a-placeholder}',
        },
      ],
    },
  },
});

/** The SAML configuration of the tenant, which the fake reads from its environment (see test/utils/FakeAmSaml.mjs). */
const SAML = JSON.stringify({
  alpha: {
    providers: [
      {
        location: 'hosted',
        entityId: IDP,
        config: {
          identityProvider: {
            advanced: {
              saeConfiguration: {
                applicationSecurityConfiguration: [{ secret: '<sae secret>' }],
              },
            },
          },
        },
      },
    ],
    circles: [
      {
        _id: 'zion-cot',
        description: 'Zion ${circle}',
        trustedProviders: [`${IDP}|saml2`],
      },
    ],
  },
});

suite('config pull apps, then config push apps (fake tenant)', () => {
  let home;
  let work;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-roundtrip-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-roundtrip-work-'));
    process.env.FAKE_AM_SAML_TENANT = SAML;
  });
  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    delete process.env.FAKE_AM_SAML_TENANT;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Runs one command against a new fake tenant; answers the exit code, the output and the writes that reached the tenant. */
  async function run(args, { env = {}, fake = {} } = {}) {
    fakeAm?.stop();
    const record = path.join(home, `requests-${Date.now()}.jsonl`);
    fakeAm = await startFakeAm({
      recordPath: record,
      journey: 'service-account',
      ...tenant(),
      ...fake,
    });
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'config',
          ...args,
          `http://127.0.0.1:${fakeAm.port}/am`,
          '--type',
          'cloud',
          'alpha',
        ],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: '1',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
            ...env,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
    const writes = readRequests(record)
      .filter(
        ({ method, url }) =>
          ['PUT', 'POST'].includes(method) &&
          !/access_token|authorize|sessions|authenticate/.test(url)
      )
      .map(({ method, url, body }) => ({
        line: `${method} ${decodeURIComponent(url)}`,
        body,
      }));
    return { ...result, writes };
  }

  /** Every file below a folder, as text. */
  const textOf = (folder) =>
    fs
      .readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8')
      )
      .join('\n');

  test(
    'the tree of a pull is pushed back, without a secret in it, and a second push sends the same writes',
    async () => {
      const pulled = await run(['pull', 'apps']);
      expect(pulled.code).toBe(0);

      const tree = textOf(work);
      for (const secret of ['<sae secret>', '<hr password>']) {
        expect(tree).not.toContain(secret);
        expect(pulled.output).not.toContain(secret);
      }
      // what a push needs: the ESV that the reference of the connector names, and the variables of the client secret and of
      // the secret of the SAML provider, in which AM substitutes no reference
      const variables = [...tree.matchAll(/&\{(esv\.[^}|]+)/g)].map((match) =>
        match[1].replaceAll('.', '-')
      );
      expect(variables).toHaveLength(1);
      const [variable] = tree.match(/APP_ALPHA_[A-Z0-9_]+_CLIENT_SECRET\w*/);
      const [ofProvider] = tree.match(/SAML_PROVIDERS_ALPHA_[A-Z0-9_]+/);
      const push = () =>
        run(['push', 'apps'], {
          env: {
            [variable]: '<portal secret>',
            [ofProvider]: '<sae secret>',
          },
          fake: { variables, secrets: [] },
        });

      const first = await push();
      expect(first.output).not.toContain('<portal secret>');
      expect(first.output).not.toContain('<sae secret>');
      expect(first.code).toBe(0);
      const names = first.writes.map(({ line }) => line);
      for (const written of [
        /scripts\/claims-script/,
        /config\/provisioner\.openicf\/ZionHR/,
        /config\/sync/,
        /OAuth2Client\/zion-portal/,
        /saml2\/hosted/,
        /circlesoftrust/,
        /alpha_application\/portal-id/,
      ]) {
        expect(names.some((line) => written.test(line))).toBe(true);
      }
      expect(
        first.writes.find(({ line }) => line.includes('saml2/hosted')).body
      ).toContain('<sae secret>');
      // the record is the last write
      expect(names.at(-1)).toMatch(/alpha_application\/portal-id/);
      // the literal ${ of a text arrives as it was
      expect(first.writes.at(-1).body).toContain('Sign in ${at} the portal');
      const client = first.writes.find(({ line }) =>
        line.includes('OAuth2Client')
      );
      expect(JSON.parse(client.body).coreOAuth2ClientConfig.userpassword).toBe(
        '<portal secret>'
      );

      const second = await push();
      expect(second.code).toBe(0);
      expect(second.writes).toEqual(first.writes);
    },
    TIMEOUT
  );
});
