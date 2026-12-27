import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';

/**
 * What a preset asks of the tenant (src/ops/ConfigDeletePresetResolve.ts), with the listings replaced: what it keeps;
 * what it names and the tenant does not have is listed as not found here, with a hint for a near miss, and the run goes
 * on; what `require` names must be there, else the run is refused; what cannot be read refuses the run.
 */
const printed = [];
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: (msg, type) => printed.push({ msg: String(msg), type }),
  printError: (error, msg) => printed.push({ msg: `${msg}: ${error}` }),
  debugMessage: () => undefined,
}));
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {},
  state: {},
}));

const { loadPreset } = await import('../../src/ops/ConfigDeletePreset.ts');
const { checkKeptValues, resolvePreset } =
  await import('../../src/ops/ConfigDeletePresetResolve.ts');
const { scopeOf } = await import('../../src/ops/ConfigDeleteScope.ts');

let directory;
beforeAll(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-presetr-'));
});
afterAll(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});
beforeEach(() => {
  printed.length = 0;
});

let files = 0;
/** The preset of a file with these members. */
function preset(members) {
  const file = path.join(directory, `${++files}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify({ kind: 'preset', schema: 1, ...members })
  );
  const loaded = loadPreset(file);
  expect(loaded.refusal).toBeUndefined();
  return loaded.preset;
}

/** The services of each realm, and a lister of them that says which realms it read. */
function services(byRealm) {
  const read = [];
  return {
    read,
    listers: {
      services: {
        one: 'service',
        many: 'services',
        list: async (realm) => {
          read.push(realm);
          if (byRealm[realm] instanceof Error) throw byRealm[realm];
          return (byRealm[realm] ?? []).map((id) => ({
            names: [id],
            shown: id,
          }));
        },
      },
    },
  };
}

const facts = (overrides = {}) => ({
  deployment: 'cloud',
  scope: scopeOf({}),
  realms: ['alpha', 'bravo'],
  tenantRealms: ['/', 'alpha', 'bravo'],
  include: new Set(),
  reset: false,
  ...overrides,
});

const realmState = [];
const setRealm = (realm) => realmState.push(realm);
const resolve = (
  subject,
  byRealm = { alpha: ['baseurl', 'oauth-oidc', 'email'], bravo: ['baseurl'] },
  overrides = {}
) => {
  const tenant = services(byRealm);
  return resolvePreset(subject, facts(overrides), {
    listers: tenant.listers,
    setRealm,
  }).then((answer) => ({ ...answer, read: tenant.read }));
};

describe('what a preset keeps', () => {
  test('the objects that match, by realm, with the patterns that have a star', async () => {
    const { resolution } = await resolve(
      preset({ keep: { objects: { services: ['oauth-*', 'baseurl'] } } })
    );
    expect(resolution.notFound).toEqual([]);
    expect(resolution.kept).toEqual([
      {
        type: 'services',
        realm: 'alpha',
        one: 'service',
        many: 'services',
        names: ['baseurl', 'oauth-oidc'],
        ids: ['baseurl', 'oauth-oidc'],
        patterns: ['oauth-*'],
      },
      {
        type: 'services',
        realm: 'bravo',
        one: 'service',
        many: 'services',
        names: ['baseurl'],
        ids: ['baseurl'],
        patterns: [],
      },
    ]);
  });

  test('a pattern of the top that one realm has is found, and nothing is said about the other', async () => {
    const { resolution } = await resolve(
      preset({ keep: { objects: { services: ['email'] } } })
    );
    expect(resolution.notFound).toEqual([]);
  });

  test('a realm entry is looked for in its realm only', async () => {
    const { resolution, read } = await resolve(
      preset({
        keep: { realms: { bravo: { objects: { services: ['email'] } } } },
      })
    );
    expect(read).toEqual(['bravo']);
    expect(resolution.kept).toEqual([]);
    expect(resolution.notFound).toEqual([
      "'email' (keep.realms.bravo.objects.services)",
    ]);
  });

  test('a list that no preset names is not read', async () => {
    const { read, resolution } = await resolve(preset({}));
    expect(read).toEqual([]);
    expect(resolution).toEqual({
      kept: [],
      derived: [],
      notFound: [],
      notes: [],
    });
  });
});

describe('what a preset names and the tenant does not have: listed, and the run goes on', () => {
  test('a name that matches nothing, with a hint for a near miss of case, dash and underscore', async () => {
    const { resolution, refusal } = await resolve(
      preset({
        keep: {
          objects: { services: ['OAuth_Oidc', 'nothing', 'Base-URL'] },
        },
      })
    );
    expect(refusal).toBeUndefined();
    expect(resolution.notFound).toEqual([
      "'OAuth_Oidc' (keep.objects.services); did you mean 'oauth-oidc'?",
      "'nothing' (keep.objects.services)",
      "'Base-URL' (keep.objects.services); did you mean 'baseurl'?",
    ]);
  });

  test('a near miss of a pattern with a star', async () => {
    const { resolution } = await resolve(
      preset({ keep: { objects: { services: ['OAUTH*'] } } })
    );
    expect(resolution.notFound).toEqual([
      "'OAUTH*' (keep.objects.services); did you mean 'oauth-oidc'?",
    ]);
  });

  test('a bare star may match nothing, and what a built-in keeps may be missing', async () => {
    const empty = { alpha: [], bravo: [] };
    const star = await resolve(
      preset({ keep: { objects: { services: ['*'] } } }),
      empty
    );
    expect(star.resolution.notFound).toEqual([]);
    const sandbox = await resolve(loadPreset('sandbox').preset, empty);
    expect(sandbox.resolution.notFound).toEqual([]);
    expect(sandbox.refusal).toBeUndefined();
  });

  test('a realm that the tenant does not have, with a hint', async () => {
    const { resolution } = await resolve(
      preset({
        keep: { realms: { Alpha: { objects: { services: ['x'] } } } },
      })
    );
    expect(resolution.notFound).toEqual([
      "realm 'Alpha' (keep.realms.Alpha); did you mean 'alpha'?",
    ]);
    expect(resolution.notes).toEqual([]);
  });

  test('a type that the deployment does not have, named by the file only', async () => {
    const { resolution } = await resolve(
      preset({
        exclude: ['telemetry'],
        keep: { objects: { apps: ['x'] } },
      }),
      {},
      { deployment: 'classic', realms: ['alpha'], tenantRealms: ['alpha'] }
    );
    expect(resolution.notFound).toEqual([
      'type apps: a classic deployment has none',
      'type telemetry: a classic deployment has none',
    ]);
    const sandbox = await resolve(
      loadPreset('sandbox').preset,
      { alpha: ['baseurl'] },
      { deployment: 'classic', realms: ['alpha'], tenantRealms: ['alpha'] }
    );
    expect(sandbox.resolution.notFound).toEqual([]);
  });
});

describe('what require names must be there', () => {
  test('an object that is there is kept like any other', async () => {
    const { resolution, refusal } = await resolve(
      preset({ require: { services: ['oauth-oidc'] } })
    );
    expect(refusal).toBeUndefined();
    expect(resolution.kept).toHaveLength(1);
    expect(resolution.kept[0].names).toEqual(['oauth-oidc']);
  });

  test('one that is not refuses the run, with a hint, and every one is named', async () => {
    const { refusal, resolution } = await resolve(
      preset({
        require: {
          services: ['OAuth-OIDC', 'saml2'],
          realms: { bravo: { services: ['email'] } },
        },
        keep: { objects: { services: ['nothing'] } },
      })
    );
    expect(resolution).toBeUndefined();
    expect(refusal).toContain('requires what this tenant does not have');
    expect(refusal).toContain(
      "'OAuth-OIDC' (require.services); did you mean 'oauth-oidc'?"
    );
    expect(refusal).toContain("'saml2' (require.services)");
    expect(refusal).toContain("'email' (require.realms.bravo.services)");
    expect(refusal).not.toContain("'nothing'");
  });

  test('a star under require needs one object', async () => {
    const { refusal } = await resolve(
      preset({ require: { services: ['*'] } }),
      { alpha: [], bravo: [] }
    );
    expect(refusal).toContain("'*' (require.services)");
  });

  test('a realm that the tenant does not have', async () => {
    const { refusal } = await resolve(
      preset({ require: { realms: { gamma: { services: ['x'] } } } })
    );
    expect(refusal).toContain("realm 'gamma' (require.realms.gamma)");
  });

  test('a type that the deployment does not have', async () => {
    const { refusal } = await resolve(
      preset({ require: { apps: ['x'] } }),
      {},
      { deployment: 'classic', realms: ['alpha'], tenantRealms: ['alpha'] }
    );
    expect(refusal).toContain('type apps: a classic deployment has none');
  });

  test('a type that is left alone is still looked at, and is not listed as kept', async () => {
    const found = await resolve(
      preset({
        exclude: ['services'],
        keep: { objects: { services: ['not-looked-at'] } },
        require: { services: ['baseurl'] },
      })
    );
    expect(found.refusal).toBeUndefined();
    expect(found.resolution.kept).toEqual([]);
    expect(found.resolution.notFound).toEqual([]);
    const missing = await resolve(
      preset({ exclude: ['services'], require: { services: ['gone'] } })
    );
    expect(missing.refusal).toContain("'gone' (require.services)");
  });
});

describe('what cannot be checked', () => {
  test('a listing that fails refuses the run', async () => {
    const { refusal } = await resolve(
      preset({ keep: { objects: { services: ['a'] } } }),
      { alpha: new Error('403') }
    );
    expect(refusal).toMatch(
      /^The services of realm 'alpha' cannot be read, so what the preset '.*' keeps cannot be checked\.$/
    );
  });

  test('a keep of a type that no lister reads refuses the run', async () => {
    const { refusal } = await resolve(
      preset({ keep: { objects: { journeys: ['Login'] } } })
    );
    expect(refusal).toContain(
      'keeps journeys by name, which this version cannot do yet'
    );
  });

  test('entries outside the run are said, not checked: a scope, a realm, and reset values', async () => {
    const subject = preset({
      keep: {
        objects: { services: ['nothing'] },
        values: { 'ui-config': ['configuration.x'] },
        realms: { bravo: { values: { authn: ['general.y'] } } },
      },
    });
    const dynamic = await resolve(subject, undefined, {
      scope: scopeOf({ dynamic: true }),
      reset: true,
    });
    expect(dynamic.refusal).toBeUndefined();
    expect(dynamic.read).toEqual([]);
    expect(dynamic.resolution.notFound).toEqual([]);
    expect(dynamic.resolution.notes).toEqual([
      'Preset: these entries are outside this run and are not checked: services, values of ui-config, values of authn.',
    ]);
    const oneRealm = await resolve(subject, undefined, {
      scope: scopeOf({ realmOnly: true }),
      realms: ['alpha'],
      reset: true,
    });
    expect(oneRealm.resolution.notes).toContain(
      'Preset: the entries for realm bravo are outside this run and are not checked.'
    );
  });
});

describe('the values to keep on a reset', () => {
  const item = (keep, realm = 'alpha') => ({
    entry: { type: 'authn', scope: 'realm' },
    realm,
    row: {},
    keep,
    action: 'call',
  });
  const writers = (answer) => ({ authn: jest.fn(async () => answer) });
  const check = (items, answer, extra = {}) =>
    checkKeptValues(preset({}), items, {
      writers: writers(answer),
      setRealm,
      ...extra,
    });

  test('a path that neither holds is listed, with the near path, and the writer is asked in a plan', async () => {
    const answer = {
      outcome: 'reset',
      paths: ['a'],
      missing: [{ path: 'general.Url', near: 'general.url' }, { path: 'x' }],
    };
    const plan = writers(answer);
    const result = await checkKeptValues(preset({}), [item([['x']])], {
      writers: plan,
      setRealm,
    });
    expect(result).toEqual({
      notFound: [
        'value general.Url of authn (realm alpha); did you mean general.url?',
        'value x of authn (realm alpha)',
      ],
    });
    expect(plan.authn.mock.calls[0][0]).toMatchObject({
      dryRun: true,
      realm: 'alpha',
      keep: [['x']],
    });
  });

  test('an object that cannot be read refuses the run', async () => {
    const result = await check([item([['x']])], {
      outcome: 'failed',
      message: 'the current settings cannot be read (HTTP 403)',
    });
    expect(result.refusal).toContain(
      'The settings authn (realm alpha) cannot be read'
    );
    expect(result.refusal).toContain('(HTTP 403)');
  });

  test.each([['not-found'], ['not-applicable']])(
    'an object that is %s is not reset, so there is nothing to check',
    async (outcome) => {
      expect(await check([item([['x']])], { outcome, reason: 'r' })).toEqual({
        notFound: [],
      });
    }
  );

  test('an item without a keep, or one that is not written, asks nothing', async () => {
    const plan = writers({ outcome: 'failed', message: 'never' });
    await checkKeptValues(
      preset({}),
      [item(undefined), { ...item([['x']]), action: 'spared' }],
      { writers: plan, setRealm }
    );
    expect(plan.authn).not.toHaveBeenCalled();
  });

  test('the CORS filter is checked, and one that cannot be read refuses the run', async () => {
    const result = await check(
      [],
      {},
      {
        filterKeeps: [['initParams', 'a']],
        unknownFilterKeeps: async () => [{ path: 'initParams.a' }],
      }
    );
    expect(result).toEqual({ notFound: ['value initParams.a of cors'] });
    const unreadable = await check(
      [],
      {},
      {
        filterKeeps: [['urlPatterns']],
        unknownFilterKeeps: async () => {
          throw new Error('500');
        },
      }
    );
    expect(unreadable.refusal).toContain('The IDM CORS filter cannot be read');
    const none = await check([], {}, { filterKeeps: [['urlPatterns']] });
    expect(none.refusal).toContain('cannot be read');
  });
});

describe('applications that are left alone', () => {
  const applications = (answer) => {
    const list = jest.fn(async () => {
      if (answer instanceof Error) throw answer;
      return [{ names: ['My App'], shown: 'My App' }];
    });
    return {
      list,
      listers: {
        apps: {
          one: 'application',
          many: 'applications',
          list,
          derive: (app, _all, how) => [
            {
              type: 'connectors',
              id: 'zion',
              one: 'connector',
              shown: 'zion',
              reason: `part of application '${app.shown}', ${how}`,
            },
          ],
        },
      },
    };
  };
  const resolveApps = (members, answer, overrides) => {
    const apps = applications(answer);
    return resolvePreset(preset(members), facts(overrides), {
      listers: apps.listers,
      setRealm,
    }).then((result) => ({ ...result, list: apps.list }));
  };

  test('keep what they own, without being listed as kept by name', async () => {
    const { resolution, list } = await resolveApps({ exclude: ['apps'] });

    expect(list).toHaveBeenCalledTimes(2);
    expect(resolution.kept).toEqual([]);
    expect(resolution.derived).toEqual([
      expect.objectContaining({
        type: 'connectors',
        id: 'zion',
        reason: "part of application 'My App', which the preset leaves alone",
      }),
    ]);
  });

  test('are not read when the run touches nothing of theirs', async () => {
    const { resolution, list } = await resolveApps({
      exclude: [
        'apps',
        'journeys',
        'oauth-clients',
        'saml',
        'connectors',
        'connector-mappings',
      ],
    });

    expect(list).not.toHaveBeenCalled();
    expect(resolution.derived).toEqual([]);
  });

  test('are not read by a run that deletes nothing', async () => {
    const { resolution, list } = await resolveApps(
      { exclude: ['apps'] },
      undefined,
      { deletes: false, reset: true }
    );

    expect(list).not.toHaveBeenCalled();
    expect(resolution.derived).toEqual([]);
  });

  test('refuse the run when they cannot be read', async () => {
    const { refusal } = await resolveApps(
      { exclude: ['apps'] },
      new Error('no')
    );

    expect(refusal).toContain('cannot be read');
  });
});
