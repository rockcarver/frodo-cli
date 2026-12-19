import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

/**
 * The plan of the delete of the trusted JWT issuers (frodo-cli#1258), which
 * `frodo oauth issuer delete` shows before it asks: the issuers are read first
 * (the plan and the answer "not found" for a name come from that list). An
 * issuer is a trust anchor: the plan says that tokens and JWT grants signed by
 * the deleted issuers are rejected until an issuer for them exists again. The
 * delete itself is tested with the command; the rules of the family's own delete
 * function (the selection of a name, the named and the unnamed failures) are
 * tested with the software publishers, the one type that still calls it.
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

const readIssuers = jest.fn();
const deleteIssuer = jest.fn();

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
      issuer: {
        readOAuth2TrustedJwtIssuers: readIssuers,
        deleteOAuth2TrustedJwtIssuer: deleteIssuer,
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

const { showTrustedJwtIssuerDeletePlan } =
  await import('../../src/ops/OAuth2TrustedJwtIssuerConfigOps.ts');

const output = () => printed.join('\n');
const issuerObject = (id) => ({ _id: id });
const EFFECT =
  'Tokens and JWT grants signed by these issuers are rejected until a trusted JWT issuer for them exists again.';

beforeEach(() => {
  deployment = 'cloud';
  currentRealm = undefined;
  printed = [];
  deleted = [];
  world = {
    realms: ['/', 'alpha', 'bravo'],
    issuers: {},
    listFails: new Set(),
    deleteFails: new Map(),
  };
  readIssuers.mockReset().mockImplementation(async () => {
    if (world.listFails.has(currentRealm)) {
      throw new FrodoError(
        `Error reading ${currentRealm} realm trusted issuers`,
        new Error('the server answered 500')
      );
    }
    return structuredClone(world.issuers[currentRealm] ?? []);
  });
  deleteIssuer.mockReset().mockImplementation(async (id) => {
    const failure = world.deleteFails.get(`${currentRealm}/${id}`);
    if (failure) throw failure;
    deleted.push(`${currentRealm}/${id}`);
    return issuerObject(id);
  });
});
afterEach(() => {
  jest.clearAllMocks();
});

describe('the plan', () => {
  test('lists what the deletion deletes, then says what that does to the grants', async () => {
    world.issuers.alpha = [issuerObject('zion-b'), issuerObject('zion-a')];
    world.issuers.bravo = [issuerObject('zion-c')];

    expect(await showTrustedJwtIssuerDeletePlan()).toBe(true);
    const plan = printed.slice();

    expect(plan).toEqual([
      'TEXT Dry run: Deleting trusted JWT issuer: alpha/zion-a',
      'TEXT Dry run: Deleting trusted JWT issuer: alpha/zion-b',
      'TEXT Dry run: Deleting trusted JWT issuer: bravo/zion-c',
      `WARN 3 trusted JWT issuers would be deleted. ${EFFECT}`,
    ]);
    expect(deleteIssuer).not.toHaveBeenCalled();
  });

  test('says "1 trusted JWT issuer would be deleted." for one', async () => {
    world.issuers.alpha = [issuerObject('zion-a')];

    await showTrustedJwtIssuerDeletePlan(undefined, 'alpha');

    expect(output()).toContain(
      `1 trusted JWT issuer would be deleted. ${EFFECT}`
    );
  });

  test('says there is nothing to delete when no realm has an issuer', async () => {
    expect(await showTrustedJwtIssuerDeletePlan()).toBe(true);

    expect(output()).toContain('No trusted JWT issuers found to delete.');
  });

  test('is false, after printing why, when a list cannot be read', async () => {
    world.issuers.alpha = [issuerObject('zion-a')];
    world.listFails.add('bravo');

    expect(await showTrustedJwtIssuerDeletePlan()).toBe(false);

    expect(output()).toContain(
      "Error reading the trusted JWT issuers of realm 'bravo'"
    );
  });
});
