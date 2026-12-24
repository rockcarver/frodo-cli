import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

/**
 * `frodo config pull apps` (decision record 0042): what the command line decides about a pull of the applications, which the
 * library reads and turns into files (`pullApplicationsConfig`): which realms and which application, the layout of the tree,
 * which its marker decides and no pull switches, and the step of `pull all`. What is pulled and written is pinned against a
 * fake tenant in `ConfigManagerApplicationsFakeTenant.test.js`.
 *
 * The library is a set of fakes, the files are real, in a temporary folder. The per-user settings are a fake too: nothing
 * here may touch the real home.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const src = (file) => path.resolve(root, 'src', file);

let tmp;
let deployment;
let world;
let userLayout;

const realLib = await import('@rockcarver/frodo-lib');

/**
 * Stand-in for the library's pull of the applications of a realm: the record of each application that is selected, and the
 * findings of a realm that cannot be read and of a selection that the realm does not hold.
 */
function pullOf(realm, select) {
  const realmDir = realm === '/' ? 'root' : realm;
  const files = [];
  const findings = [];
  if (world.listFails.has(realm)) {
    findings.push({
      kind: 'unreadable',
      id: realmDir,
      message: 'the realm could not be read',
    });
  } else {
    const [key, wanted] = select ? Object.entries(select)[0] : [];
    const selected = (world.apps[realm] ?? []).filter(
      (application) =>
        !select || application[key === 'id' ? '_id' : 'name'] === wanted
    );
    if (select && selected.length === 0) {
      findings.push(
        key === 'id'
          ? {
              kind: 'unreadable',
              id: `${realmDir}/${wanted}`,
              message: 'the realm has no object with this id',
            }
          : {
              kind: 'unreadable',
              name: wanted,
              message: `the realm has no object with this name (in the realm ${realmDir})`,
            }
      );
    }
    for (const { _id, ...record } of selected) {
      files.push({
        path: `realms/${realmDir}/applications/${record.name}/application.json`,
        content: `${JSON.stringify(record, null, 2)}\n`,
      });
    }
  }
  return { fileSet: { files, ownedFolders: [] }, findings };
}

jest.unstable_mockModule('@rockcarver/frodo-lib', () => {
  class FrodoError extends Error {
    constructor(message, original) {
      super(message);
      this.original = original;
    }
  }
  return {
    FrodoError,
    state: { getDeploymentType: () => deployment },
    frodo: {
      utils: {
        constants: {
          DEFAULT_REALM_KEY: '__default__realm__',
          CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
          FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
        },
        getWorkingDirectory: () => tmp,
        assertFileSetPath: realLib.frodo.utils.assertFileSetPath,
      },
      realm: {
        readRealms: async () => world.realms.map((name) => ({ name })),
      },
      app: {
        pullApplicationsConfig: jest.fn(async (realm, select) =>
          pullOf(realm, select)
        ),
      },
    },
  };
});

const console_ = {
  printError: jest.fn(),
  printMessage: jest.fn(),
  verboseMessage: jest.fn(),
};
jest.unstable_mockModule(src('utils/terminal/Console'), () => console_);

jest.unstable_mockModule(src('utils/settings/SettingsStore'), () => ({
  CONFIG_MANAGER_APPLICATION_LAYOUTS: ['folders', 'kind-paths'],
  getConfigManagerApplicationLayout: () => userLayout,
}));

const { configManagerExportApplications } = await import(
  src('ops/ApplicationConfigOps.ts')
);
const { frodo } = await import('@rockcarver/frodo-lib');

// ---- builders -------------------------------------------------------------

const app = (name) => ({ _id: `id-${name}`, name });
const exists = (rel) => fs.existsSync(path.join(tmp, rel));
const messages = () =>
  console_.printMessage.mock.calls.map(([text]) => String(text)).join('\n');
const summary = () =>
  console_.printMessage.mock.calls
    .map(([text]) => String(text))
    .filter((text) => /^\d+ of \d+ applications? failed/.test(text))
    .join('\n');
const APPS = (realm) => `realms/${realm}/applications`;

beforeEach(() => {
  jest.clearAllMocks();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-apps-pull-'));
  deployment = 'cloud';
  userLayout = 'folders';
  world = { realms: ['/', 'alpha'], apps: {}, listFails: new Set() };
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('which applications and realms', () => {
  test('no realm: every realm, and the root realm of a Cloud tenant is skipped', async () => {
    world.apps['/'] = [app('RootApp')];
    world.apps.alpha = [app('AlphaApp')];

    expect(await configManagerExportApplications()).toBe(true);

    expect(exists(`${APPS('alpha')}/AlphaApp/application.json`)).toBe(true);
    expect(exists(`${APPS('root')}/RootApp/application.json`)).toBe(false);
  });

  test('no realm on ForgeOps: the root realm is pulled too, into realms/root', async () => {
    deployment = 'forgeops';
    world.apps['/'] = [app('RootApp')];

    await configManagerExportApplications();

    expect(exists(`${APPS('root')}/RootApp/application.json`)).toBe(true);
  });

  test('a realm of its own: only that realm is read', async () => {
    world.apps.alpha = [app('AlphaApp')];

    await configManagerExportApplications(undefined, 'alpha');

    expect(frodo.app.pullApplicationsConfig).toHaveBeenCalledTimes(1);
  });

  test('a named application of a realm is pulled alone', async () => {
    world.apps.alpha = [app('One'), app('Two')];

    expect(await configManagerExportApplications('Two', 'alpha')).toBe(true);

    expect(exists(`${APPS('alpha')}/Two/application.json`)).toBe(true);
    expect(exists(`${APPS('alpha')}/One`)).toBe(false);
  });

  test('a named application without a single realm is refused before anything is read', async () => {
    expect(await configManagerExportApplications('Two')).toBe(false);

    expect(messages()).toMatch(/specify a single realm/);
    expect(frodo.app.pullApplicationsConfig).not.toHaveBeenCalled();
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  test('a named application that does not exist fails the command whatever --allow-failures says', async () => {
    world.apps.alpha = [app('One')];

    expect(
      await configManagerExportApplications('Missing', 'alpha', false, true)
    ).toBe(false);
    expect(messages()).toMatch(
      /Application 'Missing' not found in realm 'alpha'/
    );
  });

  test('an application by its id is pulled alone', async () => {
    // the id of TwoMore starts with the id of Two: an id selects by equality
    world.apps.alpha = [app('One'), app('Two'), app('TwoMore')];

    expect(
      await configManagerExportApplications(
        undefined,
        'alpha',
        false,
        false,
        undefined,
        'id-Two'
      )
    ).toBe(true);

    expect(exists(`${APPS('alpha')}/Two/application.json`)).toBe(true);
    expect(exists(`${APPS('alpha')}/One`)).toBe(false);
    expect(exists(`${APPS('alpha')}/TwoMore`)).toBe(false);
    expect(frodo.app.pullApplicationsConfig).toHaveBeenCalledWith('alpha', {
      id: 'id-Two',
    });
  });

  test('an application by its id is the one that has the id, not the one that is named so', async () => {
    // the application One has the id 'id-One'; this one is named 'id-One'
    world.apps.alpha = [app('One'), app('id-One')];

    expect(
      await configManagerExportApplications(
        undefined,
        'alpha',
        false,
        false,
        undefined,
        'id-One'
      )
    ).toBe(true);

    expect(exists(`${APPS('alpha')}/One/application.json`)).toBe(true);
    expect(exists(`${APPS('alpha')}/id-One`)).toBe(false);
  });

  test('an application by its id without a single realm is refused before anything is read', async () => {
    expect(
      await configManagerExportApplications(
        undefined,
        undefined,
        false,
        false,
        undefined,
        'id-Two'
      )
    ).toBe(false);

    expect(messages()).toMatch(/specify a single realm/);
    expect(frodo.app.pullApplicationsConfig).not.toHaveBeenCalled();
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  test('an id that the realm does not have fails the command whatever --allow-failures says, and names it', async () => {
    world.apps.alpha = [app('One')];

    expect(
      await configManagerExportApplications(
        undefined,
        'alpha',
        false,
        true,
        undefined,
        'id-Missing'
      )
    ).toBe(false);

    expect(messages()).toMatch(
      /Application with id 'id-Missing' not found in realm 'alpha'/
    );
    expect(messages()).not.toMatch(/No applications found/);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  test('a selector in the root realm of a Cloud tenant says that it has no applications', async () => {
    world.apps['/'] = [app('RootApp')];

    expect(
      await configManagerExportApplications(
        undefined,
        '/',
        false,
        false,
        undefined,
        'id-RootApp'
      )
    ).toBe(true);
    expect(await configManagerExportApplications('RootApp', '/')).toBe(true);

    expect(
      console_.printMessage.mock.calls.filter(([, type]) => type === 'warn')
    ).toEqual([
      [
        "The root realm of a Cloud tenant has no applications: nothing to pull for 'id-RootApp'.",
        'warn',
      ],
      [
        "The root realm of a Cloud tenant has no applications: nothing to pull for 'RootApp'.",
        'warn',
      ],
    ]);
    expect(exists(`${APPS('root')}/RootApp/application.json`)).toBe(false);
  });

  test('an empty id selects nothing and is not found: it never means all applications', async () => {
    world.apps.alpha = [app('One')];

    expect(
      await configManagerExportApplications(
        undefined,
        'alpha',
        false,
        false,
        undefined,
        ''
      )
    ).toBe(false);

    expect(messages()).toMatch(/Application with id '' not found/);
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  test('a tenant without applications says so, and the step of pull all stays quiet', async () => {
    expect(await configManagerExportApplications(undefined, 'alpha')).toBe(
      true
    );
    expect(messages()).toMatch(/No applications found/);

    console_.printMessage.mockClear();
    expect(
      await configManagerExportApplications(undefined, 'alpha', true)
    ).toBe(true);
    expect(messages()).not.toMatch(/No applications found/);
    // nothing to write: the new tree stays new
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  test('a named application of a realm that cannot be read fails whatever --allow-failures says', async () => {
    world.listFails.add('alpha');

    expect(
      await configManagerExportApplications('One', 'alpha', false, true)
    ).toBe(false);
    expect(messages()).toMatch(/Applications of realm 'alpha'/);
  });

  test('a realm whose applications cannot be read is one failed operation and the others are still pulled', async () => {
    world.realms = ['alpha', 'bravo'];
    world.listFails.add('alpha');
    world.apps.bravo = [app('BravoApp')];

    expect(await configManagerExportApplications()).toBe(false);

    expect(exists(`${APPS('bravo')}/BravoApp/application.json`)).toBe(true);
    expect(summary()).toMatch(/1 of 2 applications failed/);
    expect(summary()).toMatch(/realm alpha/);
  });
});

// ---- the layout of the tree ---------------------------------------------------

describe('the layout of the tree decides', () => {
  const markerFile = () => path.join(tmp, 'frodo-config-manager.json');

  test('a new tree gets the marker, with the layout of the per-user setting, before the first file', async () => {
    world.apps.alpha = [app('One')];

    await configManagerExportApplications(undefined, 'alpha');

    expect(JSON.parse(fs.readFileSync(markerFile(), 'utf8'))).toEqual({
      applications: 'folders',
      formatVersion: 1,
    });
  });

  test('a new tree with the per-user layout kind-paths gets no marker and no applications: refused, or skipped with a warning in pull all', async () => {
    userLayout = 'kind-paths';
    world.apps.alpha = [app('One')];

    expect(await configManagerExportApplications(undefined, 'alpha')).toBe(
      false
    );
    expect(messages()).toMatch(/frodo settings config-manager-layout/);
    expect(fs.readdirSync(tmp)).toEqual([]);

    console_.printMessage.mockClear();
    expect(
      await configManagerExportApplications(undefined, 'alpha', true)
    ).toBe(true);
    expect(console_.printMessage).toHaveBeenCalledWith(
      expect.stringMatching(/not pulled/),
      'warn'
    );
    expect(fs.readdirSync(tmp)).toEqual([]);
  });

  test.each([
    ['sync/connectors'],
    ['sync/mappings'],
    ['realms/alpha/realm-config/agents'],
    ['realms/alpha/realm-config/saml'],
  ])(
    'a tree that holds %s without a marker keeps the kind-path layout: pull apps refuses and names the migration, the pull all step skips with a warning',
    async (existing) => {
      fs.mkdirSync(path.join(tmp, existing), { recursive: true });
      world.apps.alpha = [app('One')];

      expect(await configManagerExportApplications(undefined, 'alpha')).toBe(
        false
      );
      expect(messages()).toMatch(/config migrate apps/);
      expect(exists('frodo-config-manager.json')).toBe(false);
      expect(exists(`${APPS('alpha')}`)).toBe(false);

      console_.printMessage.mockClear();
      expect(
        await configManagerExportApplications(undefined, 'alpha', true)
      ).toBe(true);
      expect(console_.printMessage).toHaveBeenCalledWith(
        expect.stringMatching(/not pulled/),
        'warn'
      );
      // a pull never switches a tree
      expect(exists('frodo-config-manager.json')).toBe(false);
    }
  );

  test('a marked tree keeps its marker and its layout, whatever the per-user setting is', async () => {
    userLayout = 'kind-paths';
    fs.writeFileSync(
      markerFile(),
      JSON.stringify({ applications: 'folders', formatVersion: 1 })
    );
    const before = fs.statSync(markerFile()).mtimeMs;
    world.apps.alpha = [app('One')];

    expect(await configManagerExportApplications(undefined, 'alpha')).toBe(
      true
    );
    expect(exists(`${APPS('alpha')}/One/application.json`)).toBe(true);
    expect(fs.statSync(markerFile()).mtimeMs).toBe(before);
  });

  test('a marker that says kind-paths is a tree that keeps the kind-path layout', async () => {
    fs.writeFileSync(
      markerFile(),
      JSON.stringify({ applications: 'kind-paths', formatVersion: 1 })
    );
    world.apps.alpha = [app('One')];

    expect(await configManagerExportApplications(undefined, 'alpha')).toBe(
      false
    );
    expect(exists(`${APPS('alpha')}`)).toBe(false);
  });

  test('the decision made before the first step of pull all is used, not a new look at the tree: steps that ran before have filled it', async () => {
    world.apps.alpha = [app('One')];
    // the standalone steps of pull all have written at their kind paths by now
    fs.mkdirSync(path.join(tmp, 'sync/connectors'), { recursive: true });

    expect(
      await configManagerExportApplications(undefined, 'alpha', true, false, {
        tree: 'new',
        layout: 'folders',
        createMarker: true,
      })
    ).toBe(true);

    expect(exists(`${APPS('alpha')}/One/application.json`)).toBe(true);
    expect(JSON.parse(fs.readFileSync(markerFile(), 'utf8')).applications).toBe(
      'folders'
    );
  });

  test('a decision that says legacy is respected, whatever the tree looks like now', async () => {
    world.apps.alpha = [app('One')];

    expect(
      await configManagerExportApplications(undefined, 'alpha', true, false, {
        tree: 'legacy',
        layout: 'kind-paths',
        createMarker: false,
      })
    ).toBe(true);

    expect(exists(`${APPS('alpha')}`)).toBe(false);
    expect(exists('frodo-config-manager.json')).toBe(false);
    expect(console_.printMessage).toHaveBeenCalledWith(
      expect.stringMatching(/not pulled/),
      'warn'
    );
  });

  test('a marker that cannot be read fails the command, nothing is written', async () => {
    fs.writeFileSync(markerFile(), '{ not json');
    world.apps.alpha = [app('One')];

    expect(await configManagerExportApplications(undefined, 'alpha')).toBe(
      false
    );
    expect(console_.printError).toHaveBeenCalled();
    expect(exists(`${APPS('alpha')}`)).toBe(false);
  });
});

describe('the step of pull all', () => {
  const source = fs.readFileSync(
    src('configManagerOps/FrConfigAllOps.ts'),
    'utf8'
  );
  const upToStatic = source.slice(
    0,
    source.indexOf('export const deploymentMapAllStatic')
  );
  const fromStatic = source.slice(
    source.indexOf('export const deploymentMapAllStatic'),
    source.indexOf('export interface ConfigManagerAllOptions')
  );
  const maps = {};
  for (const match of upToStatic.matchAll(
    /\[(\w+)_DEPLOYMENT_TYPE_KEY\]: \[([\s\S]*?)\n {2}\],/g
  )) {
    maps[match[1]] = [...match[2].matchAll(/step\(\s*'([\w-]+)'/g)].map(
      (m) => m[1]
    );
  }

  test('is the last step of the Cloud and of the ForgeOps map, and not a step of Classic', () => {
    expect(Object.keys(maps).sort()).toEqual(['CLASSIC', 'CLOUD', 'FORGEOPS']);
    expect(maps.CLASSIC).not.toContain('apps');
    for (const key of ['CLOUD', 'FORGEOPS']) {
      expect(maps[key].at(-1)).toBe('apps');
      expect(maps[key].filter((n) => n === 'apps')).toHaveLength(1);
    }
  });

  test('is quiet, does not pass the realm filter away and gets the decision made before the first step, on both maps', () => {
    const calls = upToStatic.match(
      /configManagerExportApplications\(\s*undefined,\s*options\.realm,\s*true,\s*false,\s*options\.applicationLayout\s*\)/g
    );
    expect(calls).toHaveLength(2);
  });

  test('the runner decides the layout of the tree once, before it runs the first step', () => {
    const runner = source.slice(source.indexOf('async function runSteps'));
    const decided = runner.indexOf('withApplicationLayout(steps, options)');
    const firstStep = runner.indexOf('for (const s');
    expect(decided).toBeGreaterThan(0);
    expect(decided).toBeLessThan(firstStep);
    expect(runner).toMatch(
      /applicationLayout: decideApplicationLayout\(getWorkingDirectory\(\)\)/
    );
    // only for a map that has the step
    expect(runner).toMatch(
      /steps\.some\(\(s\) => s\.name === 'apps'\)/
    );
  });

  test('is not a step of pull all-static', () => {
    expect(fromStatic).not.toMatch(/'apps'/);
  });
});
