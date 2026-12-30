import { tenantData } from '../utils/ConfigDeleteTenant.js';
import { prepareCli, usePresetTenant } from '../utils/PresetTenantCli.js';

/**
 * `frodo config reset --all --preset`, the real CLI against the fake Cloud tenant, with no terminal: what a preset says
 * about settings applies as in the reset of a delete, nothing is deleted, its keeps of named objects have no effect and
 * what it requires must be there. The commands run `dist/`.
 */
beforeAll(prepareCli);

/** The last part of each address that was changed, sorted: the object of a settings type. */
const written = (tenant) =>
  tenant
    .writes()
    .map((write) =>
      write
        .split('?')[0]
        .replace(/^.*\/(config|environment|realm-config)\//, '')
    )
    .sort();

describe('config reset --all with a preset', () => {
  const tenant = usePresetTenant(() => tenantData());
  const reset = (members, flags = '-y') => {
    const file = tenant.preset(members);
    return tenant.run(`config reset --all --preset ${file} ${flags}`);
  };

  test('without one, the safe types are written', () => {
    const result = tenant.run('config reset --all -y');

    expect(result.status).toBe(0);
    expect(written(tenant)).toEqual([
      'selfservice.kba',
      'servletfilter/cors',
      'ui/configuration',
    ]);
  });

  test('a type that it leaves alone is not reset, and the plan says so', () => {
    const result = reset({ exclude: ['kba', 'cors'] });

    expect(result.status).toBe(0);
    expect(written(tenant)).toEqual(['ui/configuration']);
    expect(result.output).toContain('types left alone: cors, kba');
  });

  test('a guarded type that it includes is reset', () => {
    const result = reset({ include: ['audit'] });

    expect(result.status).toBe(0);
    expect(written(tenant)).toContain('audit');
    expect(written(tenant)).not.toContain('access');
  });

  test('a value that it keeps stays as the tenant holds it', () => {
    const result = reset({
      keep: { values: { kba: ['minimumAnswersToDefine'] } },
    });

    expect(result.status).toBe(0);
    const kba = tenant
      .requests()
      .find(
        (request) =>
          request.method === 'PUT' && request.url.includes('selfservice.kba')
      );
    expect(JSON.parse(kba.body).minimumAnswersToDefine).toBe(9);
    expect(result.output).toContain('values kept on reset');
  });

  test('the built-in sandbox leaves the plumbing', () => {
    const result = tenant.run(
      'config reset --all --preset sandbox --include authn -y'
    );

    expect(result.status).toBe(0);
    expect(written(tenant)).not.toContain('servletfilter/cors');
    expect(written(tenant)).toContain('selfservice.kba');
    expect(tenant.writes().join('\n')).not.toContain('external.email');
  });

  test('keeping named objects has no effect, which is said, and nothing is deleted', () => {
    const result = reset({ keep: { objects: { journeys: ['Login'] } } });

    expect(result.status).toBe(0);
    expect(result.output).toContain(
      'Preset: nothing is deleted, so what it says about keeping objects has no effect.'
    );
    expect(tenant.writes().join('\n')).not.toContain('DELETE ');
  });

  test('-d writes nothing', () => {
    const result = reset({ include: ['audit'] }, '-d');

    expect(result.status).toBe(0);
    expect(tenant.writes()).toEqual([]);
    expect(result.output).toContain('Preset: ./my.preset.json');
  });

  test('what require names and the tenant has lets the run go on', () => {
    const result = reset({ require: { journeys: ['Login'] } });

    expect(result.status).toBe(0);
    expect(written(tenant)).toContain('selfservice.kba');
  });

  test('what require names and the tenant lacks refuses the run before anything is written', () => {
    const result = reset({ require: { journeys: ['login'] } });

    expect(result.status).toBe(1);
    expect(result.output).toContain(
      "'login' (require.journeys); did you mean 'Login'? Nothing was changed."
    );
    // the run stops there: the refusal is the last thing that it says
    expect(result.output.trim().split('\n').at(-1)).toMatch(
      /Nothing was changed\.$/
    );
    expect(tenant.writes()).toEqual([]);
  });

  test('--include of a type that it leaves alone is refused before the login', () => {
    const result = reset({ exclude: ['audit'] }, '--include audit -y');

    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'contradict each other. Nothing was changed.'
    );
    expect(tenant.requests()).toEqual([]);
  });

  test('a preset that cannot be used is refused before the login', () => {
    const result = tenant.run('config reset --all --preset ./none.json -y');

    expect(result.status).toBe(1);
    expect(result.output).toContain('Nothing was changed.');
    expect(tenant.requests()).toEqual([]);
  });
});

describe('a value of the IDM CORS filter that a preset keeps', () => {
  const tenant = usePresetTenant(() => {
    const data = tenantData();
    data.idmEntities['servletfilter/cors'] = {
      _id: 'servletfilter/cors',
      initParams: {},
      urlPatterns: ['/synthetic/*'],
    };
    return data;
  });
  const filterWritten = () =>
    JSON.parse(
      tenant
        .requests()
        .find(
          (request) =>
            request.method === 'PUT' &&
            request.url.includes('servletfilter/cors')
        ).body
    );

  test('stays on a reset', () => {
    const file = tenant.preset({
      keep: { values: { cors: ['urlPatterns'] } },
    });

    expect(tenant.run(`config reset --all --preset ${file} -y`).status).toBe(0);
    expect(filterWritten().urlPatterns).toEqual(['/synthetic/*']);
  });

  test('is overwritten without the preset', () => {
    expect(tenant.run('config reset --all -y').status).toBe(0);

    expect(filterWritten().urlPatterns).not.toEqual(['/synthetic/*']);
  });
});

describe('a preset that keeps a value where the stock sign-in journey is missing', () => {
  const tenant = usePresetTenant(() => {
    const data = tenantData();
    delete data.journeys.Login;
    data.authnSettings.alpha = {
      _id: '',
      core: { adminAuthModule: 'Checkout', orgConfig: 'Checkout' },
    };
    return data;
  });

  test('the reset says why it refuses that type and resets the others', () => {
    const file = tenant.preset({
      keep: { values: { authn: ['core.adminAuthModule'] } },
    });
    const result = tenant.run(
      `config reset --all --include authn --preset ${file} -y`
    );

    expect(result.status).toBe(1);
    expect(result.output).toContain(
      'its default names the sign-in journey Login, which does not exist'
    );
    expect(result.output).not.toContain('cannot be read, so the values');
    expect(written(tenant)).toContain('selfservice.kba');
    expect(written(tenant)).not.toContain('authentication');
  });
});
