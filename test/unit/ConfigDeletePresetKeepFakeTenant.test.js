import {
  clientNaming,
  stepOfWrite,
  tenantData,
} from '../utils/ConfigDeleteTenant.js';
import { prepareCli, usePresetTenant } from '../utils/PresetTenantCli.js';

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
      "Keeping circle of trust 'cot-a' in realm 'alpha': it lists the SAML provider 'urn:example:sp-a', which is kept."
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
      const result = tenant.run(
        `config delete --all --preset ${file} ${flags}`
      );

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
      'OAuth2 client \'rp\' (alpha) uses script \'Claims\'. To keep it: "scripts": ["Claims"]'
    );
    expect(result.output.indexOf('Warning: kept objects need')).toBeLessThan(
      result.output.indexOf('Step 1/')
    );
  });

  test('not of the journey that a kept client names, which the run keeps with it', () => {
    const file = tenant.preset({
      keep: { objects: { 'oauth-clients': ['rp'] } },
    });
    const result = tenant.run(`config delete --all --preset ${file} -d`);

    expect(result.output).not.toContain("names journey 'Payment'");
    expect(result.output).not.toContain("delete journey 'Payment'");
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

const MAPPING = 'systemZionAccount_managedAlphaUser';

/** The tenant with an application that owns the client `rp`, the connector `zion` and a mapping of it. */
const withApplication = () => {
  const data = tenantData({
    clients: [clientNaming('Payment'), { _id: 'rp-a' }],
  });
  data.managedObjects.alpha_application = [
    {
      _id: 'app-1',
      _rev: '1',
      name: 'My App',
      ssoEntities: {
        oidcId: 'rp',
        idpPrivateId: Buffer.from('urn:example:sp-a').toString('base64'),
      },
      connectorId: 'zion',
      mappingNames: [MAPPING],
    },
  ];
  data.answerRequests = [
    {
      method: 'DELETE',
      path: '/openidm/managed/alpha_application/app-1',
      status: 200,
      body: { _id: 'app-1' },
    },
  ];
  data.idmEntities.sync = {
    _id: 'sync',
    mappings: [
      {
        name: MAPPING,
        source: 'system/zion/account',
        target: 'managed/alpha_user',
      },
    ],
  };
  return data;
};

/** Whether the run wrote the connector, the mappings, the client `rp` or the journey that it names. */
const wrote = (tenant) => {
  const writes = tenant.writes();
  return {
    client: writes.some((write) => /\/OAuth2Client\/rp($|\?)/.test(write)),
    journey: writes.some((write) => write.includes('/trees/Payment')),
    connector: writes.some((write) =>
      write.includes('/config/provisioner.openicf/zion')
    ),
    mappings: writes.some(
      (write) => write.includes('/config/sync') || write.includes(MAPPING)
    ),
  };
};

describe('a kept object protects what it names also when its own step is outside the run', () => {
  const tenant = usePresetTenant(withApplication);

  test.each([
    ['--static -y'],
    ['--static --force -y'],
    ['--static --force -d'],
  ])('a kept client keeps its journey and is not edited (%s)', (flags) => {
    const file = tenant.preset({
      keep: { objects: { 'oauth-clients': ['rp'] } },
    });
    const result = tenant.run(`config delete --all ${flags} --preset ${file}`);

    expect(result.status).toBe(0);
    expect(wrote(tenant)).toMatchObject({ client: false, journey: false });
    expect(result.output).not.toContain("delete journey 'Payment'");
    expect(result.output).not.toContain(
      'outside this run and are not checked: oauth-clients'
    );
    expect(result.output).toContain("OAuth2 client 'rp'");
  });

  test.each([['--static -y'], ['--global-only -y']])(
    'a kept application keeps its connector and mappings (%s)',
    (flags) => {
      for (const keep of [
        { objects: { apps: ['My App'] } },
        { realms: { alpha: { objects: { apps: ['My App'] } } } },
      ]) {
        const file = tenant.preset({ keep });
        const result = tenant.run(
          `config delete --all ${flags} --preset ${file}`
        );

        expect(result.status).toBe(0);
        expect(wrote(tenant)).toEqual({
          client: false,
          journey: false,
          connector: false,
          mappings: false,
        });
        expect(result.output).not.toContain('are not checked');
        expect(result.output).toContain(
          "connector 'zion' (part of application 'My App', which the preset keeps)"
        );
      }
    }
  );

  test('without the preset the same run deletes them', () => {
    const result = tenant.run('config delete --all --static --force -y');

    expect(result.status).toBe(0);
    expect(wrote(tenant)).toMatchObject({ journey: true, connector: true });
  });

  test.each([['--static'], ['--global-only']])(
    'what require names is kept there too, and must be there (%s)',
    (scope) => {
      const kept = tenant.preset({ require: { apps: ['My App'] } });
      expect(
        tenant.run(`config delete --all ${scope} --preset ${kept} -y`).status
      ).toBe(0);
      expect(wrote(tenant)).toMatchObject({
        connector: false,
        journey: false,
      });

      const lacking = tenant.preset({ require: { apps: ['my app'] } });
      const before = tenant.writes().length;
      const refused = tenant.run(
        `config delete --all ${scope} --preset ${lacking} -y`
      );
      expect(refused.status).toBe(1);
      expect(refused.output).toContain(
        "'my app' (require.apps); did you mean 'My App'? Nothing was deleted."
      );
      expect(tenant.writes()).toHaveLength(before);
    }
  );

  test('a kept connector is not taken by the application that owns it, and is not called unchecked', () => {
    const file = tenant.preset({ keep: { objects: { connectors: ['zion'] } } });
    const result = tenant.run(
      `config delete --all --dynamic --preset ${file} -y`
    );

    expect(result.status).toBe(0);
    expect(wrote(tenant).connector).toBe(false);
    expect(result.output).not.toContain('are not checked: connectors');
  });
});

describe('applications that are left alone keep what they own', () => {
  const tenant = usePresetTenant(withApplication);

  test.each([
    ['-y'],
    ['-y --force'],
    ['--static -y'],
    ['--global-only -y'],
    ['-d'],
  ])('client, mappings, connector and journey stay (%s)', (flags) => {
    const file = tenant.preset({ exclude: ['apps'] });
    const result = tenant.run(`config delete --all ${flags} --preset ${file}`);

    expect(result.status).toBe(0);
    expect(wrote(tenant)).toEqual({
      client: false,
      journey: false,
      connector: false,
      mappings: false,
    });
    expect(tenant.writes().join('\n')).not.toContain('alpha_application');
    expect(result.output).toContain(
      "connector 'zion' (part of application 'My App', which the preset leaves alone)"
    );
    expect(result.output).not.toContain("delete journey 'Payment'");
  });

  test('a SAML provider of an application stays too', () => {
    const file = tenant.preset({ exclude: ['apps'] });
    const result = tenant.run(`config delete --all --preset ${file} -y`);

    expect(result.status).toBe(0);
    expect(tenant.writes().join('\n')).not.toContain('/saml2/');
  });

  test('a part type that is left alone too is not listed a second time', () => {
    const file = tenant.preset({ exclude: ['apps', 'connectors'] });
    const result = tenant.run(`config delete --all --preset ${file} -d`);

    expect(result.status).toBe(0);
    expect(result.output).not.toContain("connector 'zion' (part of");
  });
});

describe('a near miss of blanks or slashes gets its hint', () => {
  const tenant = usePresetTenant(() => tenantData());

  test('for a name and for a realm', () => {
    const file = tenant.preset({
      keep: {
        objects: { journeys: [' Payment', 'Checkout '] },
        realms: { '/alpha': { objects: { journeys: ['Login'] } } },
      },
    });
    const result = tenant.run(`config delete --all --preset ${file} -d`);

    expect(result.output).toContain("did you mean 'Payment'?");
    expect(result.output).toContain("did you mean 'Checkout'?");
    expect(result.output).toContain("did you mean 'alpha'?");
  });
});

describe('the ways to name a kept object', () => {
  const tenant = usePresetTenant(() => {
    const data = withApplication();
    data.agents.alpha.CIMDProfile = [{ _id: 'cimd-a' }, { _id: 'cimd-b' }];
    return data;
  });
  const run = (keep) => {
    const file = tenant.preset({ keep: { objects: keep } });
    const result = tenant.run(`config delete --all --preset ${file} -y`);
    expect(result.status).toBe(0);
    return tenant.writes().join('\n');
  };

  test('a resource type by its name, while the policies go', () => {
    const written = run({ 'authz-policies': ['URL'] });
    expect(written).not.toContain('/resourcetypes/rt-1');
    expect(written).toContain('/policies/pol-a');
  });

  test('a circle of trust by its name', () => {
    expect(run({ saml: ['cot-a'] })).not.toContain('circlesoftrust/cot-a');
  });

  test('an application, which is then not deleted', () => {
    expect(run({ apps: ['My App'] })).not.toContain(
      '/managed/alpha_application/app-1'
    );
  });

  test('a part of an application that the run deletes', () => {
    const written = run({ 'oauth-clients': ['rp'] });
    expect(written).toContain('/managed/alpha_application/app-1');
    expect(written).not.toMatch(/\/OAuth2Client\/rp($|\s|\?)/m);
  });

  test('a CIMD profile, while the other one goes', () => {
    const written = run({ 'oauth-cimd-profiles': ['cimd-a'] });
    expect(written).not.toContain('/CIMDProfile/cimd-a');
    expect(written).toContain('/CIMDProfile/cimd-b');
  });
});
