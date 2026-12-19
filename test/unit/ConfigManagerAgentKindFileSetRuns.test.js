import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { frodo, FrodoError, state } from '@rockcarver/frodo-lib';

/**
 * What the commands of the agent types that run on the library's file-set functions (`oauth-cimd-profiles`,
 * `oauth-issuers`, `oauth-software-publishers`, `aiagents`) do with the command line, as the runners for one agent type
 * `pullAgentKindFileSet` and `pushAgentKindFileSet` (src/ops/ConfigManagerAgentKind.ts) and the wrappers of the commands
 * see it. The library is the real facade with the pull and the push of the type replaced by stubs that record what they are
 * asked, and the realm list of the tenant is a stub too; the runners, `pullToFolder`, `pushFromFolder`,
 * `OperationRun` and the reader of the folder are real, the working directory is a real temporary directory, and no tenant
 * is contacted. What the library does with a file, a placeholder, an id or a request is the library's own tests'
 * and the end-to-end runs of ConfigManagerAgentsFamilyFakeTenant.test.js; this file pins the part that is the command's:
 * - a name is looked for in one realm and reaches the library as the selection of that realm, and the realm list is read
 *   only when a name has no realm, once;
 * - the root realm of a Cloud tenant, an overrides file that cannot be read, a name without a single realm, and the
 *   folder of the push that is not there are answered by the command, before the library is asked for anything;
 * - the one object that was named must be there whatever `--allow-failures` says;
 * - the step of `pull all` (quiet) says nothing about a realm that has nothing to export, and everything else;
 * - the push narrows the folder of the type to the one file that a name stands for, and tells the library nothing else.
 */

const printed = [];
const actualConsole = await import('../../src/utils/terminal/Console.ts');
jest.unstable_mockModule('../../src/utils/terminal/Console.ts', () => ({
  ...actualConsole,
  printMessage: (message, type) => {
    printed.push([String(message), type ?? 'text']);
  },
  printError: (error, header) => {
    printed.push([
      [header, error?.message].filter((part) => part !== undefined).join(': '),
      'error',
    ]);
  },
  verboseMessage: (message) => {
    printed.push([String(message), 'verbose']);
  },
}));

// the realm list of the tenant: the names that the test gives
let realmNames;
const actualFrConfig = await import('../../src/utils/configtree/FrConfig.ts');
jest.unstable_mockModule('../../src/utils/configtree/FrConfig.ts', () => ({
  ...actualFrConfig,
  realmList: jest.fn(async () => realmNames),
}));
const { realmList } = await import('../../src/utils/configtree/FrConfig.ts');

const { configManagerExportCIMDProfiles, configManagerImportCIMDProfiles } =
  await import('../../src/ops/CIMDProfileConfigOps.ts');
const {
  configManagerExportTrustedJwtIssuers,
  configManagerImportTrustedJwtIssuers,
} = await import('../../src/ops/OAuth2TrustedJwtIssuerConfigOps.ts');
const {
  configManagerExportSoftwarePublishers,
  configManagerImportSoftwarePublishers,
} = await import('../../src/ops/SoftwarePublisherConfigOps.ts');

const { configManagerExportAiAgents, configManagerImportAiAgents } =
  await import('../../src/ops/AiAgentConfigOps.ts');

const { cimd } = frodo.oauth2oidc;
const AGENTS = 'realms/alpha/realm-config/agents/CIMDProfile';
const SET = (realm, id) => ({
  files: [
    {
      path: `realms/${realm}/realm-config/agents/CIMDProfile/${id}.json`,
      content: `{\n  "_id": "${id}"\n}\n`,
    },
  ],
  ownedFolders: [],
});

let base;
let root;
let pull;
let push;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-agent-runs-'));
  root = path.join(base, 'tree');
  state.setDirectory(root);
  state.setDeploymentType('classic');
  printed.length = 0;
  pull = jest
    .spyOn(cimd, 'pullCimdProfilesConfig')
    .mockImplementation(async () => ({
      fileSet: SET('alpha', 'zion'),
      findings: [],
    }));
  push = jest
    .spyOn(cimd, 'pushCimdProfilesConfig')
    .mockImplementation(async () => []);
  realmNames = ['/', 'alpha'];
  realmList.mockClear();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  state.setDirectory('');
  state.setDeploymentType('');
  fs.rmSync(base, { recursive: true, force: true });
});

const messages = () => printed.map(([text, level]) => [text, level]);
const texts = () => printed.map(([text]) => text);
const at = (relative) => path.join(root, ...relative.split('/'));
const put = (relative, text) => {
  fs.mkdirSync(path.dirname(at(relative)), { recursive: true });
  fs.writeFileSync(at(relative), text);
};
const NOT_FOUND = {
  kind: 'unreadable',
  id: 'alpha/missing',
  message: 'it does not exist in the realm',
};

describe('a pull', () => {
  test('of everything asks the library with the realm as it was given and no selection, writes the files and says nothing', async () => {
    expect(await configManagerExportCIMDProfiles()).toBe(true);
    expect(pull.mock.calls).toEqual([[undefined, undefined, undefined]]);
    expect(realmList).not.toHaveBeenCalled();
    expect(fs.existsSync(at(`${AGENTS}/zion.json`))).toBe(true);
    expect(messages()).toEqual([]);

    expect(await configManagerExportCIMDProfiles(undefined, 'alpha')).toBe(
      true
    );
    expect(pull.mock.calls[1]).toEqual(['alpha', undefined, undefined]);
  });

  test('of a name in a realm selects that name in that realm, and never reads the realm list', async () => {
    expect(await configManagerExportCIMDProfiles('zion', 'alpha')).toBe(true);
    expect(pull.mock.calls).toEqual([
      ['alpha', { alpha: ['zion'] }, undefined],
    ]);
    expect(realmList).not.toHaveBeenCalled();
  });

  test('of a name without a realm reads the realm list once, and takes the one realm that the tenant has', async () => {
    state.setDeploymentType('cloud');
    realmNames = ['/', 'alpha'];

    expect(await configManagerExportCIMDProfiles('zion')).toBe(true);
    expect(realmList).toHaveBeenCalledTimes(1);
    expect(pull.mock.calls).toEqual([
      ['alpha', { alpha: ['zion'] }, undefined],
    ]);
  });

  test('of a name without a realm needs a single realm: with two it is one line and the library is not asked', async () => {
    realmNames = ['alpha', 'bravo'];

    expect(
      await configManagerExportCIMDProfiles('zion', undefined, false, true)
    ).toBe(false);
    expect(messages()).toEqual([
      ['Error: for a named CIMD profile, specify a single realm', 'error'],
    ]);
    expect(pull).not.toHaveBeenCalled();
  });

  test('of the root realm of a Cloud tenant is a line and a success, a failure with a name, and nothing for the step of pull all; the library is never asked', async () => {
    state.setDeploymentType('cloud');

    expect(await configManagerExportCIMDProfiles(undefined, '/')).toBe(true);
    expect(await configManagerExportCIMDProfiles('zion', '/')).toBe(false);
    expect(await configManagerExportCIMDProfiles(undefined, '/', true)).toBe(
      true
    );
    expect(messages()).toEqual([
      [
        'The root realm of an Identity Cloud tenant has no CIMD profiles.',
        'info',
      ],
      [
        'The root realm of an Identity Cloud tenant has no CIMD profiles.',
        'error',
      ],
    ]);
    expect(pull).not.toHaveBeenCalled();
  });

  test('with an overrides file hands the library its entries as they are, and the file is read before anything is asked of the tenant', async () => {
    const entries = { alpha: [{ id: 'zion', overrides: { a: '${B}' } }] };
    put('overrides.json', JSON.stringify(entries));

    expect(
      await configManagerExportCIMDProfiles(
        undefined,
        undefined,
        false,
        false,
        at('overrides.json')
      )
    ).toBe(true);
    expect(pull.mock.calls).toEqual([[undefined, undefined, entries]]);
  });

  test('with an overrides file that cannot be read fails whatever --allow-failures says, and costs no request', async () => {
    put('overrides.json', 'not json');

    expect(
      await configManagerExportCIMDProfiles(
        undefined,
        undefined,
        false,
        true,
        at('overrides.json')
      )
    ).toBe(false);
    expect(pull).not.toHaveBeenCalled();
    expect(realmList).not.toHaveBeenCalled();
    expect(messages().at(-1)[1]).toBe('error');
  });

  test.each([
    ['an entry without an id', { alpha: [{ overrides: {} }] }, 'without an id'],
    ['an entry that is not an object', { alpha: ['zion'] }, 'without an id'],
    ['an entry that is null', { alpha: [null] }, 'without an id'],
    [
      'an entry whose id is not a string',
      { alpha: [{ id: 1 }] },
      'without an id',
    ],
    ['an entry with an empty id', { alpha: [{ id: '' }] }, 'without an id'],
    [
      'overrides that are a string',
      { alpha: [{ id: 'zion', overrides: 'x' }] },
      'whose overrides are not an object',
    ],
    [
      'overrides that are a list',
      { alpha: [{ id: 'zion', overrides: ['x'] }] },
      'whose overrides are not an object',
    ],
    [
      'overrides that are a number',
      { alpha: [{ id: 'zion', overrides: 5 }] },
      'whose overrides are not an object',
    ],
    [
      'a realm that holds a string',
      { alpha: 'zion' },
      "has no list for the realm 'alpha'",
    ],
    ['a file that is a list', [], 'is not a JSON object'],
    ['a file that is a number', 5, 'is not a JSON object'],
    ['a file that is a string', 'zion', 'is not a JSON object'],
    ['a file that is null', null, 'is not a JSON object'],
  ])(
    'with an overrides file that holds %s fails whatever --allow-failures says, names the file and the problem, and costs no request',
    async (_what, content, reason) => {
      put('overrides.json', JSON.stringify(content));

      expect(
        await configManagerExportCIMDProfiles(
          undefined,
          undefined,
          false,
          true,
          at('overrides.json')
        )
      ).toBe(false);
      expect(pull).not.toHaveBeenCalled();
      expect(realmList).not.toHaveBeenCalled();
      const text = texts().join('\n');
      expect(text).toContain(reason);
      expect(text).toContain('overrides.json');
    }
  );

  test('with an overrides file that holds an entry with an id and overrides that are an object is read', async () => {
    const entries = { alpha: [{ id: 'zion', overrides: {} }, { id: 'neo' }] };
    put('overrides.json', JSON.stringify(entries));

    expect(
      await configManagerExportCIMDProfiles(
        undefined,
        undefined,
        false,
        false,
        at('overrides.json')
      )
    ).toBe(true);
    expect(pull.mock.calls).toEqual([[undefined, undefined, entries]]);
  });

  test('of a name that does not exist fails whatever --allow-failures says, and the finding is the whole answer', async () => {
    pull.mockImplementation(async () => ({
      fileSet: { files: [], ownedFolders: [] },
      findings: [NOT_FOUND],
    }));

    expect(
      await configManagerExportCIMDProfiles('missing', 'alpha', false, true)
    ).toBe(false);
    expect(texts()).toContain(
      "CIMD profiles 'alpha/missing': it does not exist in the realm"
    );
  });

  test('that fails for an object does not fail the run when failures are allowed and no name was given, and the summary says so', async () => {
    pull.mockImplementation(async () => ({
      fileSet: SET('alpha', 'zion'),
      findings: [NOT_FOUND],
    }));

    expect(
      await configManagerExportCIMDProfiles(undefined, 'alpha', false, true)
    ).toBe(true);
    expect(texts().join('\n')).toContain('1 of 2 CIMD profiles failed');
    expect(
      await configManagerExportCIMDProfiles(undefined, 'alpha', false, false)
    ).toBe(false);
  });

  test('that gives a notice is a warning and not a failure', async () => {
    pull.mockImplementation(async () => ({
      fileSet: { files: [], ownedFolders: [] },
      findings: [
        {
          kind: 'notice',
          id: 'alpha',
          message: 'the realm does not offer this type of object',
        },
      ],
    }));

    expect(await configManagerExportCIMDProfiles()).toBe(true);
    expect(messages()).toEqual([
      [
        "CIMD profiles 'alpha': the realm does not offer this type of object",
        'warn',
      ],
    ]);
  });

  test('in the step of pull all (quiet) drops the notices about a realm and keeps every other finding', async () => {
    pull.mockImplementation(async () => ({
      fileSet: SET('alpha', 'zion'),
      findings: [
        { kind: 'notice', id: 'root', message: 'the root realm has none' },
        {
          kind: 'notice',
          id: 'bravo',
          message: 'the realm does not offer this type of object',
        },
        {
          kind: 'notice',
          id: 'alpha/zion',
          message: 'its key set was replaced by a variable',
        },
        { kind: 'refused', id: 'alpha/a', message: 'Refused.' },
      ],
    }));

    expect(
      await configManagerExportCIMDProfiles(undefined, undefined, true)
    ).toBe(false);
    expect(messages()).toEqual([
      [
        "CIMD profiles 'alpha/zion': its key set was replaced by a variable",
        'warn',
      ],
      ["CIMD profiles 'alpha/a': Refused.", 'error'],
      ['1 of 2 CIMD profiles failed:\n  - alpha/a: Refused.', 'error'],
    ]);
  });

  test('says "No CIMD profiles found." when there is nothing and nothing was said, and not in the step of pull all', async () => {
    pull.mockImplementation(async () => ({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    }));

    expect(await configManagerExportCIMDProfiles()).toBe(true);
    expect(messages()).toEqual([['No CIMD profiles found.', 'info']]);

    printed.length = 0;
    expect(
      await configManagerExportCIMDProfiles(undefined, undefined, true)
    ).toBe(true);
    expect(messages()).toEqual([]);
  });

  test('that the library throws is the header "Error exporting" and its cause, and fails', async () => {
    pull.mockImplementation(async () => {
      throw new FrodoError('the library broke');
    });

    expect(
      await configManagerExportCIMDProfiles(undefined, undefined, false, true)
    ).toBe(false);
    expect(texts().join('\n')).toContain('Error exporting CIMD profiles');
  });
});

describe('a push', () => {
  const FILE_A = `${AGENTS}/zion-a.json`;
  const FILE_B = `${AGENTS}/zion-b.json`;

  /** A push that lists the folder of the type through the reader, reads what is listed, and says what it saw. */
  const listing = (seen, outcomes = []) =>
    push.mockImplementation(async (reader, realm) => {
      seen.realm = realm;
      seen.listed = await reader.listDirectory(AGENTS);
      seen.read = [];
      for (const entry of seen.listed ?? []) {
        seen.read.push([
          entry.name,
          await reader.readFile(`${AGENTS}/${entry.name}`),
        ]);
      }
      return outcomes;
    });

  test('without a realms folder is one line and a failure, and the library is not asked', async () => {
    expect(
      await configManagerImportCIMDProfiles(undefined, undefined, true)
    ).toBe(false);
    expect(messages()).toEqual([
      [
        `There is no 'realms' folder in '${root}', so there are no CIMD profiles to push.`,
        'error',
      ],
    ]);
    expect(push).not.toHaveBeenCalled();
  });

  test('of everything gives the library the reader of the folder and the realm as it was given, and says nothing when it succeeds', async () => {
    put(FILE_A, '{"_id":"zion-a"}');
    put(FILE_B, '{"_id":"zion-b"}');
    const seen = {};
    listing(seen, [{ id: 'alpha/zion-a' }, { id: 'alpha/zion-b' }]);

    expect(await configManagerImportCIMDProfiles()).toBe(true);
    expect(seen.realm).toBeUndefined();
    expect(seen.listed.map((entry) => entry.name)).toEqual([
      'zion-a.json',
      'zion-b.json',
    ]);
    expect(messages()).toEqual([]);

    expect(await configManagerImportCIMDProfiles(undefined, 'alpha')).toBe(
      true
    );
    expect(seen.realm).toBe('alpha');
  });

  test('of a name lists the file of that name only, so the library never reads another file, and pushes into that realm only', async () => {
    put(FILE_A, '{"_id":"zion-a"}');
    put(FILE_B, '{"_id":"zion-b"}');
    put(`${AGENTS}/sub/zion-a.json`, '{"_id":"zion-a"}');
    const seen = {};
    listing(seen, [{ id: 'alpha/zion-b' }]);

    expect(await configManagerImportCIMDProfiles('zion-b', 'alpha')).toBe(true);
    expect(seen.realm).toBe('alpha');
    expect(seen.listed.map((entry) => entry.name)).toEqual(['zion-b.json']);
    expect(seen.read).toEqual([['zion-b.json', '{"_id":"zion-b"}']]);
  });

  test('of a name takes the file name of the id: an id with a slash is the file with %2F, never a path', async () => {
    put(`${AGENTS}/a%2Fb.json`, '{"_id":"a/b"}');
    put(`${AGENTS}/a/b.json`, '{"_id":"decoy"}');
    const seen = {};
    listing(seen, [{ id: 'alpha/a/b' }]);

    expect(await configManagerImportCIMDProfiles('a/b', 'alpha')).toBe(true);
    expect(seen.read).toEqual([['a%2Fb.json', '{"_id":"a/b"}']]);
  });

  test('of a name that has no file is one line that names the file and the folder, and fails whatever --allow-failures says', async () => {
    put(FILE_A, '{"_id":"zion-a"}');
    listing({});

    expect(await configManagerImportCIMDProfiles('zion-z', 'alpha', true)).toBe(
      false
    );
    expect(messages()).toEqual([
      ["No CIMD profile file 'zion-z.json' in " + at(AGENTS) + '.', 'error'],
    ]);
  });

  test('of a name without a realm needs a single realm folder: with two the library is not asked', async () => {
    put(FILE_A, '{"_id":"zion-a"}');
    put(
      'realms/bravo/realm-config/agents/CIMDProfile/zion-b.json',
      '{"_id":"zion-b"}'
    );

    expect(await configManagerImportCIMDProfiles('zion-a')).toBe(false);
    expect(messages()).toEqual([
      ['Error: for a named CIMD profile, specify a single realm', 'error'],
    ]);
    expect(push).not.toHaveBeenCalled();
  });

  test('of a name without a realm takes the one realm folder of the tree, and on Cloud the root realm folder does not count', async () => {
    state.setDeploymentType('cloud');
    put(FILE_A, '{"_id":"zion-a"}');
    put(
      'realms/root/realm-config/agents/CIMDProfile/zion-a.json',
      '{"_id":"zion-a"}'
    );
    const seen = {};
    listing(seen, [{ id: 'alpha/zion-a' }]);

    expect(await configManagerImportCIMDProfiles('zion-a')).toBe(true);
    expect(seen.realm).toBe('alpha');
  });

  test('of the root realm of a Cloud tenant is a line and a success, and a failure with a name; the folder is not looked at', async () => {
    state.setDeploymentType('cloud');

    expect(await configManagerImportCIMDProfiles(undefined, '/')).toBe(true);
    expect(await configManagerImportCIMDProfiles('zion', '/')).toBe(false);
    expect(messages()).toEqual([
      [
        'The root realm of an Identity Cloud tenant has no CIMD profiles.',
        'info',
      ],
      [
        'The root realm of an Identity Cloud tenant has no CIMD profiles.',
        'error',
      ],
    ]);
    expect(push).not.toHaveBeenCalled();
  });

  test('that the library skipped is a warning that is no failure; with a name it is a failure whatever --allow-failures says', async () => {
    put(FILE_A, '{"_id":"zion-a"}');
    listing({}, [
      { id: 'alpha', skipped: 'the realm does not offer this type of object' },
    ]);

    expect(await configManagerImportCIMDProfiles()).toBe(true);
    expect(messages()).toEqual([
      [
        "CIMD profiles 'alpha': the realm does not offer this type of object",
        'warn',
      ],
    ]);

    printed.length = 0;
    expect(await configManagerImportCIMDProfiles('zion-a', 'alpha', true)).toBe(
      false
    );
    expect(texts().join('\n')).toContain(
      "CIMD profiles are not available in realm 'alpha' of this deployment, so 'zion-a' cannot be pushed."
    );
  });

  test('with nothing to push says so once, as information, and succeeds', async () => {
    put('realms/alpha/readme.txt', 'nothing here');
    listing({});

    expect(await configManagerImportCIMDProfiles()).toBe(true);
    expect(messages()).toEqual([
      ['No CIMD profiles in ' + `${at(AGENTS)}.`, 'verbose'],
      ['No CIMD profile files found in ' + `'${at('realms')}'.`, 'info'],
    ]);
  });

  test('that fails for a file is counted, the others are not hidden, and --allow-failures keeps the answer true unless a name was given', async () => {
    put(FILE_A, '{"_id":"zion-a"}');
    put(FILE_B, '{"_id":"zion-b"}');
    listing({}, [
      {
        id: 'alpha/zion-a',
        error: new FrodoError('refused', new Error('the tenant said no')),
      },
      { id: 'alpha/zion-b' },
    ]);

    expect(await configManagerImportCIMDProfiles(undefined, 'alpha')).toBe(
      false
    );
    expect(texts().join('\n')).toContain('1 of 2 CIMD profiles failed');

    expect(
      await configManagerImportCIMDProfiles(undefined, 'alpha', true)
    ).toBe(true);
    expect(await configManagerImportCIMDProfiles('zion-a', 'alpha', true)).toBe(
      false
    );
  });

  test('that the library throws is its error and a failure, and the named file is not "not found" for it', async () => {
    put(FILE_A, '{"_id":"zion-a"}');
    push.mockImplementation(async () => {
      throw new FrodoError('the library broke');
    });

    expect(await configManagerImportCIMDProfiles('zion-q', 'alpha')).toBe(
      false
    );
    const all = texts().join('\n');
    expect(all).toContain('Error importing CIMD profiles');
    expect(all).not.toContain('No CIMD profile file');
  });

  test('writes out a control character of the id in the warning about an unusual id, so that none reaches the terminal', async () => {
    put(
      `${AGENTS}/x.json`,
      JSON.stringify({ _id: 'bad id\u001b[31mRED\u001b[0m' })
    );
    listing({}, [{ id: 'alpha/bad id' }]);

    expect(await configManagerImportCIMDProfiles(undefined, 'alpha')).toBe(
      true
    );
    expect(messages()).toEqual([
      [
        "CIMD profile 'bad id\\u001b[31mRED\\u001b[0m' (x.json) of realm 'alpha' has a space, a bracket or a pipe character in its id. The server accepts it, but the console may not manage the profile.",
        'warn',
      ],
    ]);
    expect(texts().join('')).not.toContain('\u001b');
  });

  test('warns about an id with a space, a bracket or a pipe in a file that the library reads, says nothing for another id or a file that is not JSON, and changes no answer', async () => {
    put(`${AGENTS}/a-space.json`, '{"_id":"with space"}');
    put(`${AGENTS}/b-open.json`, '{"_id":"with[bracket"}');
    put(`${AGENTS}/c-close.json`, '{"_id":"with]bracket"}');
    put(`${AGENTS}/d-pipe.json`, '{"_id":"with|pipe"}');
    put(`${AGENTS}/e-fine.json`, '{"_id":"fine-id_1.2"}');
    put(`${AGENTS}/f-broken.json`, '{ broken');
    put(`${AGENTS}/g-no-id.json`, '{"description":"no id"}');
    listing({}, [{ id: 'alpha/with space' }]);

    expect(await configManagerImportCIMDProfiles(undefined, 'alpha')).toBe(
      true
    );
    const warning = (id, file) => [
      `CIMD profile '${id}' (${file}) of realm 'alpha' has a space, a bracket or a pipe character in its id. The server accepts it, but the console may not manage the profile.`,
      'warn',
    ];
    expect(messages()).toEqual([
      warning('with space', 'a-space.json'),
      warning('with[bracket', 'b-open.json'),
      warning('with]bracket', 'c-close.json'),
      warning('with|pipe', 'd-pipe.json'),
    ]);
  });
});

/**
 * The other commands of the family are the same two runners with the library's functions of their own type: what each of them
 * hands the library and which folder it reads is pinned here, with the words of its messages. The rules of the runners are
 * pinned above, once.
 */
describe.each([
  {
    word: 'oauth-issuers',
    agentType: 'TrustedJwtIssuer',
    label: 'trusted JWT issuer',
    plural: 'trusted JWT issuers',
    facade: () => frodo.oauth2oidc.issuer,
    pullName: 'pullTrustedJwtIssuersConfig',
    pushName: 'pushTrustedJwtIssuersConfig',
    exportCommand: configManagerExportTrustedJwtIssuers,
    importCommand: configManagerImportTrustedJwtIssuers,
  },
  {
    word: 'oauth-software-publishers',
    agentType: 'SoftwarePublisher',
    label: 'software publisher',
    plural: 'software publishers',
    facade: () => frodo.agent,
    pullName: 'pullSoftwarePublishersConfig',
    pushName: 'pushSoftwarePublishersConfig',
    exportCommand: configManagerExportSoftwarePublishers,
    importCommand: configManagerImportSoftwarePublishers,
  },
  {
    word: 'aiagents',
    agentType: 'AIAgent',
    label: 'AI agent',
    plural: 'AI agents',
    facade: () => frodo.agent,
    pullName: 'pullAiAgentsConfig',
    pushName: 'pushAiAgentsConfig',
    exportCommand: configManagerExportAiAgents,
    importCommand: configManagerImportAiAgents,
  },
])('the command $word', (spec) => {
  const folder = `realms/alpha/realm-config/agents/${spec.agentType}`;
  let pullStub;
  let pushStub;

  beforeEach(() => {
    pullStub = jest
      .spyOn(spec.facade(), spec.pullName)
      .mockImplementation(async () => ({
        fileSet: {
          files: [{ path: `${folder}/zion.json`, content: '{"_id":"zion"}\n' }],
          ownedFolders: [],
        },
        findings: [],
      }));
    pushStub = jest
      .spyOn(spec.facade(), spec.pushName)
      .mockImplementation(async () => []);
  });

  test('a pull hands the library the realm, the selection of a name and the overrides, and writes the files that it gives', async () => {
    expect(await spec.exportCommand()).toBe(true);
    expect(await spec.exportCommand('zion', 'alpha')).toBe(true);
    const entries = { alpha: [{ id: 'zion', overrides: { a: 'b' } }] };
    put('overrides.json', JSON.stringify(entries));
    expect(
      await spec.exportCommand(
        undefined,
        'alpha',
        false,
        false,
        at('overrides.json')
      )
    ).toBe(true);

    expect(pullStub.mock.calls).toEqual([
      [undefined, undefined, undefined],
      ['alpha', { alpha: ['zion'] }, undefined],
      ['alpha', undefined, entries],
    ]);
    expect(fs.existsSync(at(`${folder}/zion.json`))).toBe(true);
    expect(pull).not.toHaveBeenCalled();
  });

  test('a push hands the library the reader of the folder of the type and the realm, and only the file of a name', async () => {
    put(`${folder}/zion-a.json`, '{"_id":"zion-a"}');
    put(`${folder}/zion-b.json`, '{"_id":"zion-b"}');
    const seen = [];
    pushStub.mockImplementation(async (reader, realm) => {
      seen.push([
        realm,
        (await reader.listDirectory(folder)).map((entry) => entry.name),
      ]);
      return [];
    });

    expect(await spec.importCommand(undefined, 'alpha')).toBe(true);
    expect(await spec.importCommand('zion-b', 'alpha')).toBe(true);

    expect(seen).toEqual([
      ['alpha', ['zion-a.json', 'zion-b.json']],
      ['alpha', ['zion-b.json']],
    ]);
    expect(push).not.toHaveBeenCalled();
  });

  test('a pull in the step of pull all (quiet) says nothing where there is nothing, and --allow-failures reaches the run', async () => {
    pullStub.mockImplementation(async () => ({
      fileSet: { files: [], ownedFolders: [] },
      findings: [],
    }));
    expect(await spec.exportCommand(undefined, undefined, true)).toBe(true);
    expect(messages()).toEqual([]);
    expect(await spec.exportCommand()).toBe(true);
    expect(messages()).toEqual([[`No ${spec.plural} found.`, 'info']]);

    pullStub.mockImplementation(async () => ({
      fileSet: SET('alpha', 'zion'),
      findings: [NOT_FOUND],
    }));
    expect(await spec.exportCommand(undefined, 'alpha', false, true)).toBe(
      true
    );
    expect(await spec.exportCommand(undefined, 'alpha', false, false)).toBe(
      false
    );
  });

  test('a push with --allow-failures succeeds although a file failed, and without it fails', async () => {
    put(`${folder}/zion-a.json`, '{"_id":"zion-a"}');
    pushStub.mockImplementation(async () => [
      { id: 'alpha/zion-a', error: new FrodoError('the tenant refused it') },
    ]);

    expect(await spec.importCommand(undefined, 'alpha', true)).toBe(true);
    expect(await spec.importCommand(undefined, 'alpha', false)).toBe(false);
    expect(texts().join('\n')).toContain(`1 of 1 ${spec.label} failed`);
  });

  test('the messages use the words of the type: the root realm of a Cloud tenant, a name that needs a realm, a realm that cannot receive the files', async () => {
    state.setDeploymentType('cloud');
    expect(await spec.exportCommand(undefined, '/')).toBe(true);
    state.setDeploymentType('classic');
    realmNames = ['alpha', 'bravo'];
    expect(await spec.exportCommand('zion')).toBe(false);
    put(`${folder}/zion-a.json`, '{"_id":"zion-a"}');
    pushStub.mockImplementation(async () => [
      { id: 'alpha', skipped: 'the realm does not offer this type of object' },
    ]);
    expect(await spec.importCommand(undefined, 'alpha')).toBe(true);

    expect(messages()).toEqual([
      [
        `The root realm of an Identity Cloud tenant has no ${spec.plural}.`,
        'info',
      ],
      [`Error: for a named ${spec.label}, specify a single realm`, 'error'],
      [
        `${spec.plural} 'alpha': the realm does not offer this type of object`,
        'warn',
      ],
    ]);
  });
});
