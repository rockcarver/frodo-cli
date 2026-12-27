import {
  clientNaming,
  stepOfWrite,
  tenantData,
} from '../utils/ConfigDeleteTenant.js';
import {
  prepareCli,
  usePresetTenant,
} from '../utils/PresetTenantCli.js';

/**
 * Keeping named objects with a preset, the real CLI against a fake Cloud tenant that holds objects of every type: a
 * preset that keeps everything of every type leaves nothing to write but the orphaned nodes, in the plan and in the
 * run (the contract that no delete path ignores a keep); a named object stays and its siblings go; what a kept object
 * holds or needs stays with it; and what a kept object needs that is deleted is warned about. The commands run `dist/`.
 */
beforeAll(prepareCli);

/** Every type whose objects a preset can keep by name. */
const OBJECT_TYPES = [
  'apps',
  'authz-policies',
  'oauth-clients',
  'agents',
  'saml',
  'oauth-cimd-profiles',
  'oauth-issuers',
  'oauth-software-publishers',
  'themes',
  'services',
  'journeys',
  'scripts',
  'secretstore-mappings',
  'iga-workflows',
  'schedules',
  'connector-mappings',
  'connectors',
  'connector-servers',
  'remote-proxies',
  'nodes',
  'email-templates',
  'endpoints',
  'locales',
  'terms-and-conditions',
  'cors',
  'telemetry',
  'internal-roles',
  'variables',
  'secrets',
];

const everything = Object.fromEntries(
  OBJECT_TYPES.map((type) => [type, ['*']])
);

describe('a preset that keeps everything', () => {
  const tenant = usePresetTenant(() => tenantData());

  test.each([['-d'], ['-y']])(
    'writes nothing but the orphaned nodes, and exits 0 (%s)',
    (mode) => {
      const file = tenant.preset({ keep: { objects: everything } });
      const result = tenant.run(
        `config delete --all --include secrets --include telemetry --preset ${file} ${mode}`
      );

      expect(result.status).toBe(0);
      expect(
        tenant.writes().filter((write) => !write.includes('/nodes/'))
      ).toEqual([]);
      const planned = result.output
        .split('\n')
        .filter((line) => /Dry run: (would delete|Deleting)/i.test(line))
        .filter((line) => !line.includes('orphaned node'));
      expect(planned).toEqual([]);
    }
  );

  test('without it the run deletes objects of those types', () => {
    const result = tenant.run(
      'config delete --all --include secrets --include telemetry -y'
    );

    expect(result.status).toBe(0);
    const steps = new Set(tenant.writes().map(stepOfWrite));
    for (const type of [
      'authz-policies',
      'oauth-clients',
      'agents',
      'saml',
      'oauth-software-publishers',
      'themes',
      'services',
      'journeys',
      'scripts',
      'secretstore-mappings',
      'schedules',
      'connectors',
      'connector-servers',
      'remote-proxies',
      'email-templates',
      'endpoints',
      'locales',
      'terms-and-conditions',
      'cors',
      'telemetry',
      'internal-roles',
      'variables',
      'secrets',
    ]) {
      expect(steps).toContain(type);
    }
  });
});

describe('a named object stays and its siblings go', () => {
  const tenant = usePresetTenant(() =>
    tenantData({ clients: [{ _id: 'rp-a' }, { _id: 'custom-ui-web' }] })
  );
  const written = () => tenant.writes().join('\n');

  test('by name and pattern, with what a kept policy needs', () => {
    const file = tenant.preset({
      keep: {
        objects: {
          'oauth-clients': ['custom-ui-*'],
          journeys: ['Login'],
          'authz-policies': ['pol-a'],
          scripts: ['Mine'],
          'internal-roles': ['Role A'],
        },
      },
    });
    const result = tenant.run(`config delete --all --preset ${file} -y`);

    expect(result.status).toBe(0);
    expect(written()).toContain('/OAuth2Client/rp-a');
    expect(written()).not.toContain('custom-ui-web');
    expect(written()).not.toContain('/trees/Login');
    expect(written()).toContain('/trees/Payment');
    // the policy, its policy set and its resource type stay; the other policy goes
    expect(written()).toContain('/policies/pol-b');
    expect(written()).not.toContain('/policies/pol-a');
    expect(written()).not.toContain('/applications/set-a');
    expect(written()).not.toContain('/resourcetypes/rt-1');
    expect(written()).not.toContain('/scripts/s-1');
    expect(written()).not.toContain('/role/role-a');
    expect(result.output).toContain(
      "policy set 'set-a' (needed by policy 'pol-a', which the preset keeps)"
    );
    expect(result.output).toContain(
      "OAuth2 client 'custom-ui-web' (custom-ui-*)"
    );
  });

  test('a SAML provider stays with its circle of trust, which is no failure, also with --force', () => {
    const file = tenant.preset({
      keep: { objects: { saml: ['urn:example:sp-a'] } },
    });
    const result = tenant.run(
      `config delete --all --preset ${file} -y --force`
    );

    expect(result.status).toBe(0);
    expect(written()).not.toContain('/saml2/');
    expect(written()).not.toContain('circlesoftrust');
    expect(result.output).toContain(
      "Keeping circle of trust 'cot-a' in realm 'alpha': it lists the SAML provider 'urn:example:sp-a', which the preset keeps."
    );
  });
});

describe('a journey that a kept object names', () => {
  const tenant = usePresetTenant(() =>
    tenantData({ clients: [clientNaming('Payment')] })
  );

  test.each([['-y'], ['-y --force']])(
    'stays with it, exit 0, and the client is never changed (%s)',
    (flags) => {
      const file = tenant.preset({
        keep: { objects: { 'oauth-clients': ['rp'] } },
      });
      const result = tenant.run(`config delete --all --preset ${file} ${flags}`);

      expect(result.status).toBe(0);
      const writes = tenant.writes().join('\n');
      expect(writes).not.toContain('/OAuth2Client/rp');
      expect(writes).not.toContain('/trees/Payment');
      expect(writes).toContain('/trees/Login');
    }
  );
});

describe('what a kept object needs that is deleted', () => {
  const tenant = usePresetTenant(() => {
    const data = tenantData({ clients: [clientNaming('Payment')] });
    data.scriptStore = [
      { name: 'Claims', _id: 'claims-1' },
      { name: 'Built In', default: true, _id: 'd-1' },
    ];
    data.agents.alpha.OAuth2Client = [
      {
        ...clientNaming('Payment'),
        overrideOAuth2ClientConfig: {
          accessTokenModificationScript: 'claims-1',
        },
      },
    ];
    return data;
  });

  test('is warned about before the first step, and the run goes on with exit 0', () => {
    const file = tenant.preset({
      keep: { objects: { 'oauth-clients': ['rp'] } },
    });
    const result = tenant.run(`config delete --all --preset ${file} -d`);

    expect(result.status).toBe(0);
    expect(result.output).toContain('Warning: kept objects need');
    expect(result.output).toContain(
      "OAuth2 client 'rp' (alpha) uses script 'Claims'. To keep it: \"scripts\": [\"Claims\"]"
    );
    expect(result.output.indexOf('Warning: kept objects need')).toBeLessThan(
      result.output.indexOf('Step 1/')
    );
  });

  test('nothing is said when what it needs stays too', () => {
    const file = tenant.preset({
      keep: {
        objects: {
          'oauth-clients': ['rp'],
          scripts: ['Claims'],
          journeys: ['*'],
          services: ['*'],
        },
      },
    });
    const result = tenant.run(`config delete --all --preset ${file} -d`);

    expect(result.status).toBe(0);
    expect(result.output).not.toContain('Warning: kept objects need');
  });
});
