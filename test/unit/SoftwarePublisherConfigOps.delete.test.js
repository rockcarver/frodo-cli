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
 * The delete of the software publishers (frodo-cli#1343), the ops function
 * behind `frodo oauth publisher delete`. The rules that every type of the
 * family follows (the selection of a name, the plan that equals the deletion,
 * the named and the unnamed failures) are those of `deleteAgentKind`. The types
 * that had their own delete function (CIMD profiles, trusted JWT issuers) lost
 * it, and this type is the one that still calls the function, so the rules are
 * tested here, in the last describe block; what is specific to this type is
 * what the type gives that function:
 * - the publishers of a realm are what the software publisher module of the
 *   library lists (`frodo.oauth2oidc.publisher`), and an agent of another type is
 *   not one of them, so never deleted;
 * - a publisher is deleted with that module by its id (the generic agent
 *   functions do not handle the type);
 * - a realm that does not offer the type has nothing to delete, and with a name
 *   it is a failure;
 * - the plan says what the deletion does to the registrations.
 *
 * The library is a fake that records its calls, the module under test and
 * OperationRun are real; nothing here contacts a tenant.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const src = (file) => path.resolve(root, 'src', file);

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

const readSoftwarePublishers = jest.fn();
const isSoftwarePublisherAvailable = jest.fn();
const deleteSoftwarePublisher = jest.fn();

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
      getWorkingDirectory: () => '/work',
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
    agent: {
      importAgent: jest.fn(),
      readAgentByTypeAndId: jest.fn(),
    },
    // the issuer module that the kind takes its key set check from reads this at import
    oauth2oidc: {
      issuer: {},
      publisher: {
        readSoftwarePublishers,
        isSoftwarePublisherAvailable,
        deleteSoftwarePublisher,
      },
    },
  },
}));

jest.unstable_mockModule(src('utils/terminal/Console'), () => ({
  printError: jest.fn((error, message) => {
    printed.push(`ERROR ${message ? `${message}: ` : ''}${error.message}`);
  }),
  printMessage: jest.fn((message, type) => {
    printed.push(`${(type ?? 'text').toUpperCase()} ${message}`);
  }),
  verboseMessage: jest.fn(),
}));

const {
  configManagerDeleteSoftwarePublishers,
  showSoftwarePublisherDeletePlan,
} = await import(src('ops/SoftwarePublisherConfigOps.ts'));

const TYPE = { _id: 'SoftwarePublisher', name: 'OAuth2 Software Publisher' };
const output = () => printed.join('\n');
const EFFECT =
  'Dynamic client registrations that present a software statement signed by one of these publishers are rejected until a software publisher for them exists again.';

beforeEach(() => {
  deployment = 'cloud';
  currentRealm = undefined;
  printed = [];
  deleted = [];
  world = {
    realms: ['/', 'alpha', 'bravo'],
    publishers: {},
    others: {},
    types: ['WebAgent', 'SoftwarePublisher'],
    listFails: new Set(),
    deleteFails: new Map(),
  };
  isSoftwarePublisherAvailable
    .mockReset()
    .mockImplementation(async () => world.types.includes('SoftwarePublisher'));
  readSoftwarePublishers.mockReset().mockImplementation(async () => {
    if (world.listFails.has(currentRealm)) {
      throw new FrodoError(
        `Error reading ${currentRealm} realm software publishers`,
        new Error('the server answered 500')
      );
    }
    return (world.publishers[currentRealm] ?? []).map((id) => ({
      _id: id,
      _type: TYPE,
    }));
  });
  deleteSoftwarePublisher.mockReset().mockImplementation(async (id) => {
    const failure = world.deleteFails.get(`${currentRealm}/${id}`);
    // an error is thrown as it is (a raw HTTP error), a text is the cause of a FrodoError
    if (failure instanceof Error) throw failure;
    if (failure) {
      throw new FrodoError(
        `Error deleting ${currentRealm} realm software publisher ${id}`,
        new Error(failure)
      );
    }
    deleted.push(`${currentRealm}/${id}`);
  });
});
afterEach(() => {
  jest.clearAllMocks();
});

describe('deleting all software publishers', () => {
  test('deletes the publishers of every realm that has some by their id, and never an agent of another type', async () => {
    world.publishers.alpha = ['zion-b', 'zion-a'];
    world.publishers.bravo = ['matrix-publisher'];
    world.others.alpha = [
      { _id: 'zion-web-agent', _type: { _id: 'WebAgent' } },
      { _id: 'zion-gateway', _type: { _id: 'IdentityGatewayAgent' } },
    ];

    expect(await configManagerDeleteSoftwarePublishers()).toBe(true);

    expect(deleted).toEqual([
      'alpha/zion-a',
      'alpha/zion-b',
      'bravo/matrix-publisher',
    ]);
    expect(output()).toContain('Deleted software publisher: alpha/zion-a');
    expect(output()).toContain(
      'Deleted software publisher: bravo/matrix-publisher'
    );
    expect(deleteSoftwarePublisher).not.toHaveBeenCalledWith('zion-web-agent');
    expect(deleteSoftwarePublisher).not.toHaveBeenCalledWith('zion-gateway');
  });

  test('a publisher whose id has capitals and a space is deleted with exactly the id the list returned, once', async () => {
    world.publishers.alpha = ['My Publisher'];

    expect(await configManagerDeleteSoftwarePublishers()).toBe(true);

    expect(deleteSoftwarePublisher).toHaveBeenCalledTimes(1);
    expect(deleteSoftwarePublisher).toHaveBeenCalledWith('My Publisher');
    expect(deleted).toEqual(['alpha/My Publisher']);
  });

  test('a dry run deletes nothing and says what would be deleted', async () => {
    world.publishers.alpha = ['zion-a', 'zion-b'];

    expect(
      await configManagerDeleteSoftwarePublishers(undefined, undefined, true)
    ).toBe(true);

    expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
    expect(output()).toContain(
      'Dry run: Deleting software publisher: alpha/zion-a'
    );
    expect(output()).not.toContain('Deleted');
  });

  test('nothing to delete is a success with one line', async () => {
    world.others.alpha = [
      { _id: 'zion-web-agent', _type: { _id: 'WebAgent' } },
    ];

    expect(await configManagerDeleteSoftwarePublishers()).toBe(true);

    expect(output()).toContain('No software publishers found to delete.');
    expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
  });

  test('a publisher whose delete fails is named, the others are still deleted, and --allow-failures reports it and succeeds', async () => {
    world.publishers.alpha = ['zion-a', 'zion-b', 'zion-c'];
    world.deleteFails.set('alpha/zion-b', 'the server answered 500');

    expect(await configManagerDeleteSoftwarePublishers()).toBe(false);

    expect(deleted).toEqual(['alpha/zion-a', 'alpha/zion-c']);
    expect(output()).toContain('1 of 3 software publishers failed');
    expect(output()).toContain('alpha/zion-b: the server answered 500');

    printed = [];
    expect(
      await configManagerDeleteSoftwarePublishers(
        undefined,
        undefined,
        false,
        true
      )
    ).toBe(true);
    expect(output()).toContain('alpha/zion-b');
  });

  test('a realm whose publishers cannot be listed is one failed operation named after the realm, and the other realm is deleted', async () => {
    world.publishers.bravo = ['matrix-publisher'];
    world.listFails.add('alpha');

    expect(await configManagerDeleteSoftwarePublishers()).toBe(false);

    expect(deleted).toEqual(['bravo/matrix-publisher']);
    expect(output()).toContain('realm alpha');
  });

  test('a realm that does not offer the agent type has nothing to delete: nothing is listed and the run succeeds', async () => {
    world.types = ['WebAgent'];
    world.publishers.alpha = ['zion-a'];

    expect(await configManagerDeleteSoftwarePublishers()).toBe(true);

    expect(readSoftwarePublishers).not.toHaveBeenCalled();
    expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
  });
});

describe('deleting one named software publisher', () => {
  test('deletes only that publisher, by its id', async () => {
    world.publishers.alpha = ['zion-a', 'zion-b'];

    expect(await configManagerDeleteSoftwarePublishers('zion-b', 'alpha')).toBe(
      true
    );

    expect(deleted).toEqual(['alpha/zion-b']);
  });

  test.each(['My Publisher', 'my publisher', 'MY PUBLISHER'])(
    'a name typed as %p deletes the stored id "My Publisher", once, and not the name that was typed',
    async (typed) => {
      world.publishers.alpha = ['My Publisher', 'zion-a'];

      expect(await configManagerDeleteSoftwarePublishers(typed, 'alpha')).toBe(
        true
      );

      expect(deleteSoftwarePublisher).toHaveBeenCalledTimes(1);
      expect(deleteSoftwarePublisher).toHaveBeenCalledWith('My Publisher');
      expect(deleted).toEqual(['alpha/My Publisher']);
    }
  );

  test('does not delete an agent of another type that has the name, and says there is no such publisher', async () => {
    world.publishers.alpha = ['zion-a'];
    world.others.alpha = [
      { _id: 'zion-web-agent', _type: { _id: 'WebAgent' } },
    ];

    for (const allowFailures of [false, true]) {
      expect(
        await configManagerDeleteSoftwarePublishers(
          'zion-web-agent',
          'alpha',
          false,
          allowFailures
        )
      ).toBe(false);
    }

    expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
  });

  test('in a realm that does not offer the type is a failure whatever --allow-failures says', async () => {
    world.types = ['WebAgent'];

    for (const allowFailures of [false, true]) {
      expect(
        await configManagerDeleteSoftwarePublishers(
          'zion-a',
          'alpha',
          false,
          allowFailures
        )
      ).toBe(false);
    }

    expect(output()).toContain("so 'zion-a' cannot be deleted");
    expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
  });
});

describe('the plan', () => {
  test('lists exactly what the deletion deletes, then says what that does to the registrations', async () => {
    world.publishers.alpha = ['zion-b', 'zion-a'];
    world.publishers.bravo = ['matrix-publisher'];
    world.others.alpha = [
      { _id: 'zion-web-agent', _type: { _id: 'WebAgent' } },
    ];

    expect(await showSoftwarePublisherDeletePlan()).toBe(true);
    const plan = printed.slice();
    printed = [];
    await configManagerDeleteSoftwarePublishers(undefined, undefined, true);

    expect(plan.filter((line) => line.startsWith('TEXT'))).toEqual(
      printed.filter((line) => line.startsWith('TEXT'))
    );
    expect(plan).toEqual([
      'TEXT Dry run: Deleting software publisher: alpha/zion-a',
      'TEXT Dry run: Deleting software publisher: alpha/zion-b',
      'TEXT Dry run: Deleting software publisher: bravo/matrix-publisher',
      `WARN 3 software publishers would be deleted. ${EFFECT}`,
    ]);
    expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
  });
});

describe('the rules of the delete that every type of the family follows', () => {
  test('a rejection that is a raw HTTP error and not a FrodoError (the shape the library gives when the call is not awaited) is a named failure; the others still run', async () => {
    world.publishers.alpha = ['zion-a', 'zion-b', 'zion-c'];
    world.deleteFails.set(
      'alpha/zion-b',
      Object.assign(new Error('Request failed with status code 500'), {
        isAxiosError: true,
        config: { url: 'https://openam-matrix.example.com/am/json/x/zion-b' },
      })
    );

    expect(await configManagerDeleteSoftwarePublishers()).toBe(false);

    expect(deleted).toEqual(['alpha/zion-a', 'alpha/zion-c']);
    expect(output()).toContain('1 of 3 software publishers failed');
    expect(output()).toContain(
      'alpha/zion-b: Request failed with status code 500'
    );

    printed = [];
    expect(
      await configManagerDeleteSoftwarePublishers(
        undefined,
        undefined,
        false,
        true
      )
    ).toBe(true);
    expect(output()).toContain('The exit code stays 0');
  });

  test.each(['forgeops', 'classic'])(
    'on %s the root realm is visited, and the output names it root',
    async (shape) => {
      deployment = shape;
      world.publishers['/'] = ['zion-root'];

      expect(await configManagerDeleteSoftwarePublishers()).toBe(true);

      expect(deleted).toEqual(['//zion-root']);
      expect(output()).toContain('Deleted software publisher: root/zion-root');
    }
  );

  test('the root realm of a Cloud tenant given as the realm is a message and a success', async () => {
    world.publishers['/'] = ['zion-root'];

    expect(await configManagerDeleteSoftwarePublishers(undefined, '/')).toBe(
      true
    );

    expect(output()).toContain(
      'The root realm of an Identity Cloud tenant has no software publishers.'
    );
    expect(readSoftwarePublishers).not.toHaveBeenCalled();
  });

  test('an exact match wins over a match ignoring case, so two ids that differ only in case are never both deleted', async () => {
    world.publishers.alpha = ['Zion', 'zion'];

    expect(await configManagerDeleteSoftwarePublishers('zion', 'alpha')).toBe(
      true
    );

    expect(deleted).toEqual(['alpha/zion']);
  });

  test('refuses a name that matches several ids ignoring case and none exactly', async () => {
    world.publishers.alpha = ['Zion-A', 'ZION-A'];

    expect(await configManagerDeleteSoftwarePublishers('zion-a', 'alpha')).toBe(
      false
    );

    expect(deleted).toEqual([]);
    expect(output()).toContain(
      "Software publisher 'zion-a' matches several software publishers in realm 'alpha' (Zion-A, ZION-A); use the exact name."
    );
  });

  test('finds a publisher with a character outside the basic multilingual plane, because it is picked from the list', async () => {
    const id = 'zion-\u{1F916}';
    world.publishers.alpha = [id];

    expect(await configManagerDeleteSoftwarePublishers(id, 'alpha')).toBe(true);

    expect(deleted).toEqual([`alpha/${id}`]);
  });

  test('a dry run with a name deletes nothing', async () => {
    world.publishers.alpha = ['zion-a'];

    expect(
      await configManagerDeleteSoftwarePublishers('zion-a', 'alpha', true)
    ).toBe(true);

    expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
    expect(output()).toContain(
      'Dry run: Deleting software publisher: alpha/zion-a'
    );
  });

  test.each([false, true])(
    'a name that does not exist fails in plain words whatever --allow-failures says (%s)',
    async (allowFailures) => {
      world.publishers.alpha = ['zion-a'];

      expect(
        await configManagerDeleteSoftwarePublishers(
          'zion-missing',
          'alpha',
          false,
          allowFailures
        )
      ).toBe(false);

      expect(output()).toContain(
        "Software publisher 'zion-missing' not found in realm 'alpha'."
      );
      expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
    }
  );

  test.each(['', '   '])(
    'an empty name (%j) fails before any request: it is never "all"',
    async (name) => {
      world.publishers.alpha = ['zion-a'];

      expect(await configManagerDeleteSoftwarePublishers(name, 'alpha')).toBe(
        false
      );

      expect(output()).toContain(
        'The software publisher id (-i) must not be empty. To delete all software publishers, use -a.'
      );
      expect(isSoftwarePublisherAvailable).not.toHaveBeenCalled();
      expect(readSoftwarePublishers).not.toHaveBeenCalled();
      expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
    }
  );

  test('a name needs a single realm: with two realms it is an error before any request', async () => {
    expect(await configManagerDeleteSoftwarePublishers('zion-a')).toBe(false);

    expect(output()).toContain(
      'Error: for a named software publisher, specify a single realm'
    );
    expect(isSoftwarePublisherAvailable).not.toHaveBeenCalled();
    expect(deleteSoftwarePublisher).not.toHaveBeenCalled();
  });

  test('a failed deletion of the named publisher is a failure, and --allow-failures does not make it a success of the name', async () => {
    world.publishers.alpha = ['zion-a'];
    world.deleteFails.set('alpha/zion-a', 'the server answered 500');

    expect(await configManagerDeleteSoftwarePublishers('zion-a', 'alpha')).toBe(
      false
    );
    expect(output()).toContain('alpha/zion-a: the server answered 500');
  });

  test('a list that cannot be read is a failure whatever --allow-failures says', async () => {
    world.listFails.add('alpha');

    expect(
      await configManagerDeleteSoftwarePublishers('zion-a', 'alpha', false, true)
    ).toBe(false);
  });
});
