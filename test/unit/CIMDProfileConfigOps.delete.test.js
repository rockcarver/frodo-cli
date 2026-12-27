import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

/**
 * The plan of the delete of the CIMD profiles (frodo-cli#1251), which
 * `frodo oauth cimd delete` shows before it asks: the profiles are read first
 * (the plan and the answer "not found" for a name come from that list, because
 * the server answers 404 for a profile that is gone and for one that never was).
 * The delete itself is `deleteCIMDProfile` and is tested with the command; the
 * rules of the family's own delete function (the selection of a name, the named
 * and the unnamed failures) are tested with the software publishers, the one
 * type that still calls it.
 *
 * The library is a fake that records its calls; nothing here contacts a tenant.
 */

let deployment;
let currentRealm;
let world;
let printed;
let deleted;

class FrodoError extends Error {
  constructor(message, originalErrors) {
    super(message);
    this.name = 'FrodoError';
    this.originalErrors = Array.isArray(originalErrors)
      ? originalErrors
      : originalErrors
        ? [originalErrors]
        : [];
  }
}

const isAvailable = jest.fn();
const readCIMDProfiles = jest.fn();
const deleteCIMDProfile = jest.fn();

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  FrodoError,
  state: {
    getDeploymentType: () => deployment,
    setRealm: (realm) => {
      currentRealm = realm;
    },
    getRealm: () => currentRealm,
  },
  frodo: {
    utils: {
      constants: {
        DEFAULT_REALM_KEY: '__default__realm__',
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
        CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
      },
      getFilePath: jest.fn(),
      getWorkingDirectory: jest.fn(),
      saveJsonToFile: jest.fn(),
      readJsonFile: jest.fn(),
      escapePlaceholders: (content) => content,
      findFilesByName: jest.fn(),
      isBase64Encoded: jest.fn(),
      json: { mergeDeep: (a) => a },
    },
    realm: {
      readRealms: jest.fn(async () => world.realms.map((name) => ({ name }))),
    },
    oauth2oidc: {
      cimd: {
        isCIMDProfileAvailable: isAvailable,
        readCIMDProfiles,
        deleteCIMDProfile,
      },
    },
  },
}));

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printError: jest.fn((error, message) => {
    printed.push(`ERROR ${message ? `${message}: ` : ''}${error.message}`);
  }),
  printMessage: jest.fn((message, type) => {
    printed.push(`${(type ?? 'text').toUpperCase()} ${message}`);
  }),
  verboseMessage: jest.fn(),
}));

const { showCIMDProfileDeletePlan } =
  await import('../../src/ops/CIMDProfileConfigOps.ts');

const output = () => printed.join('\n');
const profile = (id) => ({ _id: id, _rev: '-1' });
const EFFECT =
  'A client that identifies itself with a Client ID Metadata Document that only these profiles allow is rejected (invalid_client) until a profile for it exists again.';

beforeEach(() => {
  deployment = 'cloud';
  currentRealm = undefined;
  printed = [];
  deleted = [];
  world = {
    realms: ['/', 'alpha', 'bravo'],
    offers: new Set(['/', 'alpha', 'bravo']),
    profiles: {},
    listFails: new Set(),
    deleteFails: new Map(),
  };
  isAvailable.mockReset().mockImplementation(async () => {
    return world.offers.has(currentRealm);
  });
  readCIMDProfiles.mockReset().mockImplementation(async () => {
    if (world.listFails.has(currentRealm)) {
      throw new FrodoError(
        `Error reading ${currentRealm} realm CIMD profiles`,
        new Error('the server answered 500')
      );
    }
    return structuredClone(world.profiles[currentRealm] ?? []);
  });
  deleteCIMDProfile.mockReset().mockImplementation(async (id) => {
    const failure = world.deleteFails.get(`${currentRealm}/${id}`);
    if (failure) {
      throw new FrodoError(
        `Error deleting ${currentRealm} realm CIMD profile ${id}`,
        new Error(failure)
      );
    }
    deleted.push(`${currentRealm}/${id}`);
    return profile(id);
  });
});
afterEach(() => {
  jest.clearAllMocks();
});

describe('the plan', () => {
  test('lists what the deletion deletes, then says what that does to the clients', async () => {
    world.profiles.alpha = [profile('zion-b'), profile('zion-a')];
    world.profiles.bravo = [profile('zion-c')];

    expect(await showCIMDProfileDeletePlan()).toBe(true);
    const plan = printed.filter(
      (line) =>
        line.startsWith('INFO') ||
        line.startsWith('TEXT') ||
        line.startsWith('WARN')
    );

    expect(plan).toEqual([
      'TEXT Dry run: Deleting CIMD profile: alpha/zion-a',
      'TEXT Dry run: Deleting CIMD profile: alpha/zion-b',
      'TEXT Dry run: Deleting CIMD profile: bravo/zion-c',
      `WARN 3 CIMD profiles would be deleted. ${EFFECT}`,
    ]);
    expect(deleteCIMDProfile).not.toHaveBeenCalled();
  });

  test('says "1 CIMD profile would be deleted." for one', async () => {
    world.profiles.alpha = [profile('zion-a')];

    await showCIMDProfileDeletePlan(undefined, 'alpha');

    expect(output()).toContain(`1 CIMD profile would be deleted. ${EFFECT}`);
  });

  test('for a name shows that profile only', async () => {
    world.profiles.alpha = [profile('zion-a'), profile('zion-b')];

    expect(await showCIMDProfileDeletePlan('ZION-B', 'alpha')).toBe(true);

    expect(output()).toContain('Dry run: Deleting CIMD profile: alpha/zion-b');
    expect(output()).not.toContain('zion-a');
  });

  test('says there is nothing to delete when no realm has a profile', async () => {
    expect(await showCIMDProfileDeletePlan()).toBe(true);

    expect(output()).toContain('No CIMD profiles found to delete.');
    expect(output()).not.toContain('would be deleted');
  });

  test('is false, after printing why, when a list cannot be read', async () => {
    world.profiles.alpha = [profile('zion-a')];
    world.listFails.add('bravo');

    expect(await showCIMDProfileDeletePlan()).toBe(false);

    expect(output()).toContain(
      "Error reading the CIMD profiles of realm 'bravo'"
    );
  });

  test('is false for a name that does not exist, and for an empty name', async () => {
    world.profiles.alpha = [profile('zion-a')];

    expect(await showCIMDProfileDeletePlan('zion-missing', 'alpha')).toBe(
      false
    );
    expect(await showCIMDProfileDeletePlan('', 'alpha')).toBe(false);
  });
});
