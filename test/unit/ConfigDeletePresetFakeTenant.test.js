import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import {
  clientNaming,
  stepNameOfLine,
  stepOfWrite,
  tenantData,
} from '../utils/ConfigDeleteTenant.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { createShellTestHome, removeShellTestHome } from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo config delete --preset`, the real CLI against a fake Cloud tenant, with no terminal: what a preset keeps gets
 * no request that changes it, a mistake in a preset refuses before the login, what `require` names and the tenant lacks
 * refuses before the first write, and what a preset names that the tenant lacks is listed while the run goes on. The
 * commands run `dist/`: build with `npx tsdown` first.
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

/** A fake tenant for one test, `run('--all -d')` for the real CLI, and `preset(members)` for a preset file. */
function useTenant(data) {
  const tenant = {};
  beforeEach(async () => {
    tenant.home = createShellTestHome();
    tenant.record = path.join(tenant.home, 'requests.jsonl');
    tenant.fake = await startFakeAm({
      recordPath: tenant.record,
      journey: 'service-account',
      ...data(),
    });
  });
  afterEach(() => {
    tenant.fake?.stop();
    removeShellTestHome(tenant.home);
  });
  tenant.preset = (members, name = 'my.preset.json') => {
    fs.writeFileSync(
      path.join(tenant.home, name),
      typeof members === 'string'
        ? members
        : JSON.stringify({ kind: 'preset', schema: 1, ...members })
    );
    return `./${name}`;
  };
  tenant.run = (line) => {
    const result = cp.spawnSync(
      process.execPath,
      [
        launch,
        ...line.split(' ').filter(Boolean),
        `http://127.0.0.1:${tenant.fake.port}/am`,
        '--type',
        'cloud',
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
  tenant.writes = () =>
    tenant
      .requests()
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);
  /** The steps that a run or a plan announced. */
  tenant.steps = (output) =>
    new Set(
      [...output.matchAll(/Step \d+\/\d+ [^\n]+/g)].map((match) =>
        stepNameOfLine(match[0])
      )
    );
  return tenant;
}

describe('the built-in preset sandbox', () => {
  const tenant = useTenant(() => tenantData());

  test('a plan names it, what it leaves alone and what it keeps, plans no step for those, and writes nothing', () => {
    const result = tenant.run('config delete --all --preset sandbox -d');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).toContain(
      'Preset: sandbox, built in, extends standard: Sandbox: empty the tenant, keep the plumbing'
    );
    expect(result.output).toContain(
      'types left alone: cookie-domains, cors, email-provider, telemetry'
    );
    expect(result.output).toContain("service 'baseurl'");
    expect(result.output).toContain(
      "Keeping service 'baseurl' in realm 'alpha': kept by the preset."
    );
    expect(tenant.steps(result.output).has('cors')).toBe(false);
    expect(tenant.steps(result.output).has('services')).toBe(true);
    expect(result.output).not.toContain("Deleting service 'baseurl'");
  });

  test('a run deletes the rest, never the baseurl service or a CORS configuration', () => {
    const result = tenant.run('config delete --all --preset sandbox -y');

    expect(result.status).toBe(0);
    const writes = tenant.writes();
    expect(writes.join('\n')).not.toContain('/services/baseurl');
    expect(writes.join('\n')).not.toContain('CorsService');
    expect(writes.join('\n')).toContain('/services/email');
    expect(writes.map(stepOfWrite)).toContain('journeys');
  });

  test('without a preset the baseurl service goes with the rest', () => {
    const result = tenant.run('config delete --all -y');

    expect(result.status).toBe(0);
    expect(tenant.writes().join('\n')).toContain('/services/baseurl');
    expect(tenant.writes().join('\n')).toContain('CorsService');
  });
});

describe('a preset that cannot be used refuses before the login: nothing is sent', () => {
  const tenant = useTenant(() => tenantData());

  test.each([
    [
      'a file that is not there',
      './none.json',
      'there is no file of that name',
    ],
    [
      'another name than a built-in',
      'Sandbox',
      'there is no file of that name',
    ],
  ])('%s', (_, argument, problem) => {
    const result = tenant.run(`config delete --all -y --preset ${argument}`);

    expect(result.status).toBe(1);
    expect(result.output).toContain(problem);
    expect(result.output).toContain('Nothing was deleted.');
    expect(tenant.requests()).toEqual([]);
  });

  test('a mistake in the file, also in a plan', () => {
    const file = tenant.preset({ keeps: {} });
    const result = tenant.run(`config delete --all -d --preset ${file}`);

    expect(result.status).toBe(1);
    expect(result.output).toContain("'keeps'");
    expect(result.output).toContain('Nothing was deleted.');
    expect(tenant.requests()).toEqual([]);
  });

  test('--include of a type that the preset leaves alone', () => {
    const result = tenant.run(
      'config delete --all -y --preset sandbox --include telemetry'
    );

    expect(result.status).toBe(1);
    expect(result.output).toContain(
      '--include telemetry and the preset sandbox, which leaves it alone, contradict each other. Nothing was deleted.'
    );
    expect(tenant.requests()).toEqual([]);
  });
});

describe('what a preset names and the tenant does not have', () => {
  const tenant = useTenant(() => tenantData());

  test('is listed with a hint, and the run goes on', () => {
    const file = tenant.preset({
      keep: {
        objects: { services: ['Base-Url', 'validation'] },
        realms: { gamma: { objects: { services: ['x'] } } },
      },
    });
    const result = tenant.run(`config delete --all --preset ${file} -y`);

    expect(result.status).toBe(0);
    expect(result.output).toContain('Not found here (the run goes on):');
    expect(result.output).toContain(
      "'Base-Url' (keep.objects.services); did you mean 'baseurl'?"
    );
    expect(result.output).toContain("'validation' (keep.objects.services)");
    expect(result.output).toContain("realm 'gamma' (keep.realms.gamma)");
    // nothing matched, so nothing is kept
    expect(tenant.writes().join('\n')).toContain('/services/baseurl');
  });

  test('under require it refuses before the first write, also with -y and in a plan', () => {
    const file = tenant.preset({ require: { services: ['validation'] } });
    for (const line of ['-y', '-d']) {
      const result = tenant.run(`config delete --all --preset ${file} ${line}`);

      expect(result.status).toBe(1);
      expect(result.output).toContain(
        "requires what this tenant does not have: 'validation' (require.services). Nothing was deleted."
      );
    }
    expect(tenant.writes()).toEqual([]);
  });

  test('a keep of a type that this version cannot keep by name refuses before the first write', () => {
    const file = tenant.preset({ keep: { objects: { journeys: ['Login'] } } });
    const result = tenant.run(`config delete --all --preset ${file} -y`);

    expect(result.status).toBe(1);
    expect(result.output).toContain('which this version cannot do yet');
    expect(tenant.writes()).toEqual([]);
  });
});

describe('a journey that an object of a type that is left alone names', () => {
  const tenant = useTenant(() =>
    tenantData({ clients: [clientNaming('Payment')] })
  );

  test.each([['-y'], ['-y --force']])(
    'stays, exit 0, and the client is never changed (%s)',
    (flags) => {
      const file = tenant.preset({ exclude: ['oauth-clients'] });
      const result = tenant.run(
        `config delete --all --preset ${file} ${flags}`
      );

      expect(result.status).toBe(0);
      const writes = tenant.writes().join('\n');
      expect(writes).not.toContain('/agents/OAuth2Client/rp');
      expect(writes).not.toContain('/trees/Payment');
      expect(writes).toContain('/trees/Login');
      expect(result.output).toContain(
        "Keeping journey 'Payment' in realm 'alpha': named by OAuth2 client 'rp' (advancedOAuth2ClientConfig.treeName), which the preset keeps, so the journey stays, also with --force."
      );
    }
  );
});

describe('a reset with a preset', () => {
  const data = () => {
    const tenant = tenantData();
    tenant.idmEntities['ui/configuration'] = {
      _id: 'ui/configuration',
      configuration: {
        synthetic: true,
        platformSettings: { loginUrl: 'https://login.example.test' },
      },
    };
    return tenant;
  };
  const tenant = useTenant(data);

  const uiWrite = () =>
    tenant
      .requests()
      .find(
        (request) =>
          request.method === 'PUT' &&
          request.url.endsWith('/openidm/config/ui/configuration')
      );

  test('keeps the value of the tenant at a kept path and says so, and resets the rest', () => {
    const file = tenant.preset({
      keep: {
        values: {
          'ui-config': ['configuration.platformSettings.loginUrl', 'nothing'],
        },
      },
    });
    const result = tenant.run(
      `config delete --all --reset --preset ${file} -y`
    );

    expect(result.status).toBe(0);
    const written = JSON.parse(uiWrite().body);
    expect(written.configuration.platformSettings.loginUrl).toBe(
      'https://login.example.test'
    );
    expect(written.configuration.synthetic).toBeUndefined();
    expect(result.output).toContain(
      'values kept on reset: ui-config configuration.platformSettings.loginUrl, nothing'
    );
    expect(result.output).toContain('value nothing of ui-config');
    expect(result.output).toContain(
      '(kept: configuration.platformSettings.loginUrl)'
    );
  });

  test('a type that the preset leaves alone is not written', () => {
    const file = tenant.preset({ exclude: ['ui-config'] });
    const result = tenant.run(
      `config delete --all --reset --preset ${file} -y`
    );

    expect(result.status).toBe(0);
    expect(uiWrite()).toBeUndefined();
    expect(result.output).toContain(
      'Settings ui-config: left alone by the preset'
    );
  });
});

describe('the ESVs of what a preset leaves', () => {
  const base64 = (value) => Buffer.from(value, 'utf8').toString('base64');
  const variable = (_id) => ({
    _id,
    expressionType: 'string',
    valueBase64: base64('plain'),
  });
  const tenant = useTenant(() => {
    const data = tenantData();
    delete data.variables;
    return {
      ...data,
      variableStore: [
        variable('esv-by-email'),
        variable('esv-by-script'),
        variable('esv-unused'),
      ],
      scriptStore: [
        {
          name: 'Mine',
          _id: 's-1',
          text: "systemEnv.getProperty('esv.by.script')",
        },
      ],
      idmEntities: {
        ...data.idmEntities,
        'external.email': {
          _id: 'external.email',
          host: '&{esv.by.email}',
        },
      },
    };
  });
  const deleted = (id) =>
    tenant
      .writes()
      .some(
        (write) =>
          write.startsWith('DELETE') && write.includes(`/variables/${id}`)
      );

  test('a type that is left alone keeps what it uses, also in a reset', () => {
    const file = tenant.preset({ exclude: ['scripts'] });
    const result = tenant.run(
      `config delete --all --reset --include email-provider --preset ${file} -y`
    );

    expect(result.status).toBe(0);
    expect(deleted('esv-by-script')).toBe(false);
    // the reset takes the reference of the e-mail provider away
    expect(deleted('esv-by-email')).toBe(true);
    expect(deleted('esv-unused')).toBe(true);
  });

  test('a value that a reset keeps still uses its variable, in the plan as in the run', () => {
    const file = tenant.preset({
      include: ['email-provider'],
      keep: { values: { 'email-provider': ['host'] } },
    });
    const plan = tenant.run(`config delete --all --reset --preset ${file} -d`);
    expect(plan.output).toContain("Keeping variable 'esv-by-email'");
    const result = tenant.run(
      `config delete --all --reset --preset ${file} -y`
    );

    expect(result.status).toBe(0);
    expect(deleted('esv-by-email')).toBe(false);
    expect(deleted('esv-by-script')).toBe(true);
  });

  test('an ESV that the preset names is kept by it', () => {
    const file = tenant.preset({
      keep: { objects: { variables: ['esv-unused'] } },
    });
    const result = tenant.run(`config delete --all --preset ${file} -y`);

    expect(result.status).toBe(1);
    expect(result.output).toContain('which this version cannot do yet');
  });
});

describe('a sign-in journey that a kept value names', () => {
  const tenant = useTenant(() => {
    const data = tenantData();
    data.authnSettings.alpha = {
      _id: '',
      core: { adminAuthModule: 'Payment', orgConfig: 'Payment' },
    };
    return data;
  });
  const keepValues = {
    keep: {
      values: { authn: ['core.adminAuthModule', 'core.orgConfig'] },
    },
  };

  test('stays when the reset writes the rest of the settings', () => {
    const file = tenant.preset(keepValues);
    const result = tenant.run(
      `config delete --all --reset --include authn --preset ${file} -y`
    );

    const writes = tenant.writes().join('\n');
    expect(writes).not.toContain('/trees/Payment');
    expect(writes).toContain('/trees/Checkout');
    expect(result.output).toContain(
      'the sign-in journey Payment, which a value that the preset keeps names'
    );
  });

  test('goes when nothing keeps the value', () => {
    tenant.run('config delete --all --reset --include authn -y');

    expect(tenant.writes().join('\n')).toContain('/trees/Payment');
  });
});

/** A tenant without the journey `Login`, whose sign-in settings name `Checkout`, or `Payment` which is disabled. */
const signInTenant = (journey) => () => {
  const data = tenantData();
  const names = ['Checkout', 'Payment'];
  data.journeys = Object.fromEntries(
    names.map((name) => [name, { [`n-${name}`]: 'ScriptedDecisionNode' }])
  );
  data.journeyStore = {
    alpha: {
      trees: names.map((name) => ({
        _id: name,
        enabled: name !== 'Payment',
        entryNodeId: `n-${name}`,
        nodes: {
          [`n-${name}`]: {
            nodeType: 'ScriptedDecisionNode',
            displayName: name,
            x: 0,
            y: 0,
            connections: {},
          },
        },
      })),
      nodes: names.map((name) => ({
        _id: `n-${name}`,
        _type: { _id: 'ScriptedDecisionNode', name: 'ScriptedDecisionNode' },
        script: 'd-1',
      })),
    },
  };
  data.authnSettings.alpha = {
    _id: '',
    core: { adminAuthModule: journey, orgConfig: journey },
  };
  return data;
};

const RESET_AUTHN = 'config delete --all --reset --include authn';

/** Whether the run wrote the authentication settings, and deleted the journey. */
const signIn = (tenant, journey) => ({
  written: tenant
    .writes()
    .some((write) => /\/realm-config\/authentication($|\?)/.test(write)),
  journeyDeleted: tenant
    .writes()
    .some((write) => write.includes(`/trees/${journey}`)),
});

describe('a kept value where the stock sign-in journey is missing', () => {
  const tenant = useTenant(signInTenant('Checkout'));

  test('a kept parent path covers both names: the settings are written and the journey stays', () => {
    const file = tenant.preset({ keep: { values: { authn: ['core'] } } });
    const result = tenant.run(`${RESET_AUTHN} --preset ${file} -y`);

    expect(result.output).not.toContain('refused, nothing was written');
    expect(result.status).toBe(0);
    expect(signIn(tenant, 'Checkout')).toEqual({
      written: true,
      journeyDeleted: false,
    });
  });

  test('a path that the default still names refuses that type only, in the words of the reset', () => {
    const file = tenant.preset({
      keep: { values: { authn: ['core.adminAuthModule'] } },
    });
    const result = tenant.run(`${RESET_AUTHN} --preset ${file} -y`);

    expect(result.status).toBe(1);
    expect(result.output).not.toContain('cannot be read, so the values');
    expect(result.output).toContain(
      'refused, nothing was written: its default names the sign-in journey Login, which does not exist'
    );
    expect(signIn(tenant, 'Checkout').written).toBe(false);
    expect(
      tenant.writes().some((write) => write.includes('selfservice.kba'))
    ).toBe(true);
  });
});

describe('a disabled journey that a kept value names', () => {
  const tenant = useTenant(signInTenant('Payment'));

  test('stays, and is no reason to refuse the settings: it is the tenant’s own value', () => {
    const file = tenant.preset({ keep: { values: { authn: ['core'] } } });
    const result = tenant.run(`${RESET_AUTHN} --preset ${file} -y`);

    expect(result.output).not.toContain('refused, nothing was written');
    expect(result.status).toBe(0);
    expect(signIn(tenant, 'Payment')).toEqual({
      written: true,
      journeyDeleted: false,
    });
  });
});
