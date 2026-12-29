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
import { configOfStub } from '../utils/SupportedConfigTypes.js';

/**
 * The steps of `config pull all` and `config pull all-static`: which ones run for each deployment type, in which order, what
 * each one is called with, which ones are skipped, and what the run says about them. The two commands are called through the
 * functions that their command files call, and every expectation is written out here and not read from
 * `src/ops/configManager/FrConfigAllOps.ts`, which makes its lists from the types of the library (the stub answers with the
 * real list of them). A row that changes is a change of behaviour, also when a new version of the library moved it.
 * ConfigManagerAggregateRequests.test.js pins what reaches a tenant, with the real CLI and the real library, and
 * ConfigManagerPushAllStatic.test.js pins `push all-static`.
 *
 * The real import graph of the exporters pulls in all of frodo-lib, whose bundled ESM cannot load under jest's ESM runtime,
 * so the library is a stub and every relative import of FrConfigAllOps (the exporters) is a spy that writes down its call.
 * The step wrapper (ConfigFileStep), the run tracker and the folder names of a realm stay real.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const allOps = path.resolve(root, 'src/ops/configManager/FrConfigAllOps.ts');

let deploymentType = 'cloud';
let workingDirectory = '.';
/** A function of the stubbed library answers its own name, so that a spy can tell which one a step hands over. */
const namesOf = (namespace) =>
  new Proxy(
    {},
    { get: (_target, name) => () => `${namespace}.${String(name)}` }
  );
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: {
    config: configOfStub,
    utils: {
      getWorkingDirectory: () => workingDirectory,
      constants: {
        CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
        CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
        FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
        DEFAULT_REALM_KEY: '__default__realm__',
      },
    },
    idm: { config: namesOf('idm.config') },
    cloud: { env: namesOf('cloud.env') },
  },
  state: { getDeploymentType: () => deploymentType },
}));

const spies = new Map();
const source = fs.readFileSync(allOps, 'utf8');
for (const [, names, from] of source.matchAll(
  /^import \{([^}]*)\} from '(\.[^']+)';/gms
)) {
  const target = path.resolve(path.dirname(allOps), from);
  if (/\/(ConfigFileStep|OperationRun|ConfigTreePath)$/.test(target)) continue;
  const exports = spies.get(target) ?? {};
  for (const entry of names.split(',')) {
    const name = entry.replace(/^\s*type\s+/, '').trim();
    if (name) exports[name] = jest.fn();
  }
  spies.set(target, exports);
}
// the step wrapper prints a verbose line too, so the console has that function whether the file under test imports it or not
const consoleTarget = path.resolve(root, 'src/utils/terminal/Console');
spies.set(consoleTarget, {
  printError: jest.fn(),
  printMessage: jest.fn(),
  verboseMessage: jest.fn(),
});
for (const [target, exports] of spies) {
  jest.unstable_mockModule(target, () => exports);
}
const { printError, printMessage, verboseMessage } = spies.get(consoleTarget);

const { configManagerExportAllWithConfigFolder, configManagerExportAllStatic } =
  await import(allOps);

/** Every call of a step, and of the decision of the application layout, in the order in which they were made. */
let calls = [];
/** What a step answers: a test changes it for a step that fails. */
let answer = () => true;

const LAYOUT = { layout: 'the layout that the run decided' };
const RUNNERS = [...spies]
  .filter(([target]) => target !== consoleTarget)
  .flatMap(([, exports]) => Object.entries(exports));

function arm() {
  calls = [];
  answer = () => true;
  for (const fn of [printError, printMessage, verboseMessage]) fn.mockReset();
  for (const [name, fn] of RUNNERS) {
    fn.mockReset();
    if (name === 'decideApplicationLayout') {
      fn.mockImplementation((directory) => {
        calls.push([name, directory]);
        return LAYOUT;
      });
    } else if (name === 'pullToFolder') {
      // the function of the library that the step hands over, and the name of what it pulls
      fn.mockImplementation(async (pull, label) => {
        const call = [name, pull(), label];
        calls.push(call);
        return answer(call);
      });
    } else {
      fn.mockImplementation(async (...args) => {
        const call = [name, ...args];
        calls.push(call);
        return answer(call);
      });
    }
  }
}

/** The calls of the steps. */
const stepCalls = () =>
  calls.filter(([name]) => name !== 'decideApplicationLayout');
const messages = (level) =>
  printMessage.mock.calls
    .filter(([, kind]) => kind === level)
    .map(([text]) => text);
const verbose = () => verboseMessage.mock.calls.map(([text]) => text);

/** Every file that a step may read from the config folder. */
const CONFIG_FILES = [
  'agents.json',
  'authz-policies.json',
  'csp-overrides.json',
  'oauth-cimd-profiles.json',
  'oauth-clients.json',
  'oauth-issuers.json',
  'oauth-software-publishers.json',
  'raw.json',
  'saml.json',
  'service-objects.json',
];

const tmpDirs = [];
const folderWith = (...files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-aggregate-'));
  tmpDirs.push(dir);
  for (const file of files) fs.writeFileSync(path.join(dir, file), '[]');
  return dir;
};

beforeEach(() => {
  arm();
  deploymentType = 'cloud';
  workingDirectory = folderWith();
});
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** A step that hands a pull of the library to the runner of the file-set functions. */
const toFolder = (libraryFunction, label) => () => [
  'pullToFolder',
  libraryFunction,
  label,
];
/** A step that pulls a kind of agent: every one of the realm, quietly. */
const agentKind =
  (exporter, fileName) =>
  ({ realm, file }) => [
    exporter,
    undefined,
    realm,
    true,
    false,
    file(fileName),
  ];

/** What both commands call for the steps that they share. */
const SHARED = {
  'access-config': toFolder(
    'idm.config.pullAccessConfig',
    'IDM access configuration'
  ),
  audit: toFolder('idm.config.pullAuditConfig', 'IDM audit configuration'),
  authn: ({ realm }) => ['configManagerExportAuthentication', realm],
  'cookie-domains': toFolder(
    'cloud.env.pullCookieDomainsConfig',
    'cookie domains'
  ),
  cors: () => ['configManagerExportCors'],
  nodes: () => ['configManagerExportCustomNodes'],
  'email-provider': toFolder(
    'idm.config.pullEmailProviderConfig',
    'email provider configuration'
  ),
  'email-templates': () => ['configManagerExportEmailTemplates'],
  endpoints: () => ['configManagerExportEndpoints'],
  'idm-authentication': toFolder(
    'idm.config.pullIdmAuthenticationConfig',
    'IDM authentication configuration'
  ),
  journeys: ({ realm }) => [
    'configManagerExportJourneys',
    undefined,
    realm,
    false,
  ],
  kba: toFolder('idm.config.pullKbaConfig', 'KBA'),
  locales: () => ['configManagerExportLocales'],
  'org-privileges': ({ realm }) => [
    'configManagerExportOrgPrivileges',
    undefined,
    false,
    realm,
  ],
  'password-policy': ({ realm }) => [
    'configManagerExportPasswordPolicy',
    realm,
  ],
  'remote-proxies': () => [
    'configManagerExportRemoteProxies',
    undefined,
    // quiet: a tenant without remote proxies is not told so
    true,
  ],
  'connector-servers': toFolder(
    'idm.config.pullConnectorServersConfig',
    'connector servers'
  ),
  schedules: () => ['configManagerExportSchedules'],
  scripts: ({ realm }) => ['configManagerExportScripts', undefined, realm],
  'secretstore-mappings': ({ realm }) => [
    'configManagerExportSecretMappings',
    undefined,
    realm,
  ],
  services: ({ realm }) => ['configManagerExportServices', realm],
  'terms-and-conditions': toFolder(
    'idm.config.pullTermsAndConditionsConfig',
    'terms and conditions'
  ),
  themes: ({ realm }) => ['configManagerExportThemes', realm],
  'ui-config': toFolder('idm.config.pullUiConfig', 'IDM UI configuration'),
};

/** The managed objects of a Cloud tenant are pulled with their custom relationships. */
const managedObjects = ({ type }) =>
  type === 'cloud'
    ? ['configManagerExportManagedObjects', undefined, true]
    : ['configManagerExportManagedObjects'];

const PULL_ALL_CALLS = {
  ...SHARED,
  'authz-policies': ({ realm, file }) => [
    'configManagerExportAuthzPolicySets',
    file('authz-policies.json'),
    false,
    realm,
  ],
  csp: ({ file }) => ['configManagerExportCsp', file('csp-overrides.json')],
  'internal-roles': () => ['configManagerExportInternalRoles'],
  'managed-objects': managedObjects,
  // the realm limits the paths of the file
  raw: ({ realm, file }) => [
    'configManagerExportRaw',
    file('raw.json'),
    false,
    undefined,
    false,
    undefined,
    realm,
  ],
  secrets: () => ['configManagerExportSecrets'],
  'service-objects': ({ file }) => [
    'configManagerExportServiceObjectsFromFile',
    file('service-objects.json'),
  ],
  variables: () => ['configManagerExportVariables'],
  'oauth-cimd-profiles': agentKind(
    'configManagerExportCIMDProfiles',
    'oauth-cimd-profiles.json'
  ),
  'oauth-issuers': agentKind(
    'configManagerExportTrustedJwtIssuers',
    'oauth-issuers.json'
  ),
  'oauth-software-publishers': agentKind(
    'configManagerExportSoftwarePublishers',
    'oauth-software-publishers.json'
  ),
  connectors: ({ layout }) => [
    'configManagerExportConnectorDefinitions',
    undefined,
    false,
    layout,
  ],
  agents: ({ realm, file, layout }) => [
    'configManagerExportOAuth2Agents',
    file('agents.json'),
    false,
    layout,
    realm,
    undefined,
    'agents',
    false,
  ],
  'oauth-clients': ({ realm, file, layout }) => [
    'configManagerExportOAuth2Clients',
    file('oauth-clients.json'),
    false,
    layout,
    realm,
    undefined,
    false,
  ],
  'connector-mappings': ({ layout }) => [
    'configManagerExportMappings',
    undefined,
    false,
    layout,
  ],
  saml: ({ realm, file, layout }) => [
    'configManagerExportSaml',
    file('saml.json'),
    false,
    layout,
    realm,
  ],
  aiagents: ({ realm }) => [
    'configManagerExportAiAgents',
    undefined,
    realm,
    true,
    false,
  ],
  apps: ({ realm, layout }) => [
    'configManagerExportApplications',
    undefined,
    realm,
    true,
    false,
    layout,
  ],
};

const PULL_ALL_STATIC_CALLS = {
  ...SHARED,
  connectors: () => ['configManagerExportConnectorDefinitions'],
  'connector-mappings': () => ['configManagerExportMappings'],
  csp: () => ['configManagerExportCsp'],
  'managed-objects': managedObjects,
};

const PULL_ALL_STEPS = {
  cloud: [
    'access-config',
    'audit',
    'authn',
    'authz-policies',
    'cookie-domains',
    'cors',
    'csp',
    'nodes',
    'email-provider',
    'email-templates',
    'endpoints',
    'internal-roles',
    'journeys',
    'kba',
    'locales',
    'managed-objects',
    'org-privileges',
    'password-policy',
    'raw',
    'remote-proxies',
    'connector-servers',
    'schedules',
    'scripts',
    'secrets',
    'secretstore-mappings',
    'service-objects',
    'services',
    'terms-and-conditions',
    'themes',
    'ui-config',
    'variables',
    'oauth-cimd-profiles',
    'oauth-issuers',
    'oauth-software-publishers',
    'connectors',
    'agents',
    'oauth-clients',
    'connector-mappings',
    'saml',
    'aiagents',
    'apps',
  ],
  forgeops: [
    'access-config',
    'audit',
    'authn',
    'authz-policies',
    'cors',
    'nodes',
    'email-provider',
    'email-templates',
    'endpoints',
    'idm-authentication',
    'internal-roles',
    'journeys',
    'kba',
    'locales',
    'managed-objects',
    'org-privileges',
    'password-policy',
    'raw',
    'connector-servers',
    'schedules',
    'scripts',
    'service-objects',
    'services',
    'terms-and-conditions',
    'themes',
    'ui-config',
    'oauth-cimd-profiles',
    'oauth-issuers',
    'oauth-software-publishers',
    'connectors',
    'agents',
    'oauth-clients',
    'connector-mappings',
    'saml',
    'aiagents',
    'apps',
  ],
  classic: [
    'authn',
    'authz-policies',
    'cors',
    'nodes',
    'journeys',
    'raw',
    'scripts',
    'services',
    'oauth-cimd-profiles',
    'oauth-issuers',
    'oauth-software-publishers',
    'agents',
    'oauth-clients',
    'saml',
    'aiagents',
  ],
};

const PULL_ALL_STATIC_STEPS = {
  cloud: [
    'access-config',
    'audit',
    'connectors',
    'connector-mappings',
    'cookie-domains',
    'cors',
    'csp',
    'nodes',
    'email-provider',
    'email-templates',
    'endpoints',
    'kba',
    'locales',
    'managed-objects',
    'org-privileges',
    'password-policy',
    'remote-proxies',
    'connector-servers',
    'schedules',
    'terms-and-conditions',
    'themes',
    'ui-config',
    'secretstore-mappings',
    'scripts',
    'authn',
    'services',
    'journeys',
  ],
  forgeops: [
    'access-config',
    'audit',
    'connectors',
    'connector-mappings',
    'cors',
    'nodes',
    'email-provider',
    'email-templates',
    'endpoints',
    'idm-authentication',
    'kba',
    'locales',
    'managed-objects',
    'org-privileges',
    'password-policy',
    'connector-servers',
    'schedules',
    'terms-and-conditions',
    'themes',
    'ui-config',
    'scripts',
    'authn',
    'services',
    'journeys',
  ],
  classic: ['cors', 'nodes', 'scripts', 'authn', 'services', 'journeys'],
};

const TYPES = Object.keys(PULL_ALL_STEPS);

/** The steps of `pull all` that have nothing to pull without their file. */
const NEED_THEIR_FILE = ['raw', 'service-objects'];

/** The calls that `steps` of `pull all` are to make. */
const expectedPullAll = (type, steps, { realm, configFolder } = {}) => {
  const file = (name) =>
    configFolder && fs.existsSync(path.join(configFolder, name))
      ? `${configFolder}/${name}`
      : null;
  const layout = PULL_ALL_STEPS[type].includes('apps') ? LAYOUT : undefined;
  return steps.map((step) =>
    PULL_ALL_CALLS[step]({ type, realm, file, layout })
  );
};

const summary = (steps, total = steps.length) =>
  `${steps.length} of ${total} steps failed:\n${steps
    .map((step) => `  - ${step}`)
    .join('\n')}`;
const STAYS_0 = '\nThe exit code stays 0 because --allow-failures was given.';

describe.each(TYPES)('pull all on a %s deployment', (type) => {
  const steps = PULL_ALL_STEPS[type];
  const withoutFiles = steps.filter((s) => !NEED_THEIR_FILE.includes(s));
  const pull = (options) => configManagerExportAllWithConfigFolder(options);

  beforeEach(() => {
    deploymentType = type;
  });

  test.each([
    ['a realm', 'alpha'],
    ['no realm', undefined],
  ])(
    'with every config file and %s, runs these steps in this order with these arguments, and says only where it writes',
    async (_name, realm) => {
      const configFolder = folderWith(...CONFIG_FILES);

      expect(
        await pull({ configFolder, realm, allowFailures: true, yes: true })
      ).toBe(true);

      expect(stepCalls()).toStrictEqual(
        expectedPullAll(type, steps, { realm, configFolder })
      );
      expect(messages('info')).toEqual([
        `Exporting to ${workingDirectory}`,
        `Exported to ${workingDirectory}`,
      ]);
      expect(messages('warn')).toEqual([]);
      expect(messages('error')).toEqual([]);
      expect(printError).not.toHaveBeenCalled();
      expect(verbose()).toEqual([]);
    }
  );

  /** What the verbose output says for the steps that have no file, in the order of the steps. */
  const quietlyOf = (where, unusable = false) =>
    steps.flatMap((step) => {
      const everything = {
        agents: ['agents.json', 'agents'],
        'authz-policies': ['authz-policies.json', 'Authz Policy Sets'],
        'oauth-clients': ['oauth-clients.json', 'OAuth2 clients'],
        saml: ['saml.json', 'SAML'],
      }[step];
      if (everything) {
        return [
          `No ${everything[0]} in ${where}: pulling everything for ${everything[1]}.`,
        ];
      }
      if (step === 'raw') {
        return ['Skipping raw config: no raw.json in the config folder.'];
      }
      if (step === 'service-objects' && unusable) {
        return [
          'Skipping service objects: no service-objects.json in the config folder.',
        ];
      }
      return [];
    });
  const hasServiceObjects = steps.includes('service-objects');

  test('with a config folder that has none of the files, skips raw and service objects, and warns for the service objects only', async () => {
    const configFolder = folderWith();

    expect(await pull({ configFolder })).toBe(true);

    expect(stepCalls()).toStrictEqual(
      expectedPullAll(type, withoutFiles, { configFolder })
    );
    expect(messages('warn')).toEqual(
      hasServiceObjects
        ? [
            `Skipping service objects: no service-objects.json in '${configFolder}'.`,
          ]
        : []
    );
    expect(verbose()).toEqual(quietlyOf(`'${configFolder}'`));
    expect(messages('error')).toEqual([]);
  });

  test('without a config folder, does the same and names no folder', async () => {
    expect(await pull({})).toBe(true);

    expect(stepCalls()).toStrictEqual(expectedPullAll(type, withoutFiles));
    expect(messages('warn')).toEqual(
      hasServiceObjects
        ? [
            'Skipping service objects: no service-objects.json in the config folder.',
          ]
        : []
    );
    expect(verbose()).toEqual(quietlyOf('the config folder'));
  });

  test.each([
    ['does not exist', () => path.join(folderWith(), 'missing')],
    ['is not a folder', () => path.join(folderWith('raw.json'), 'raw.json')],
  ])(
    'with a config folder that %s, says so once, naming the steps, and no step warns for itself',
    async (what, folderOf) => {
      const configFolder = folderOf();

      expect(await pull({ configFolder })).toBe(true);

      expect(stepCalls()).toStrictEqual(
        expectedPullAll(type, withoutFiles, { configFolder })
      );
      const skipped = hasServiceObjects
        ? 'the steps that need a file from it are skipped (service-objects) and '
        : '';
      expect(messages('warn')).toEqual([
        `The config folder '${configFolder}' ${what}, so ${skipped}the steps that can pull everything without a file do so (agents, authz-policies, oauth-clients, saml).`,
      ]);
      expect(verbose()).toEqual(quietlyOf(`'${configFolder}'`, true));
    }
  );

  test.each([
    ['fails the command', false, false],
    ['succeeds with --allow-failures', true, true],
  ])(
    'with every step failing, runs them all and names each in one summary, in order, and %s',
    async (_name, allowFailures, outcome) => {
      const configFolder = folderWith(...CONFIG_FILES);
      answer = () => false;

      expect(await pull({ configFolder, allowFailures })).toBe(outcome);

      expect(stepCalls()).toStrictEqual(
        expectedPullAll(type, steps, { configFolder })
      );
      expect(messages(allowFailures ? 'warn' : 'error')).toEqual([
        summary(steps) + (allowFailures ? STAYS_0 : ''),
      ]);
      expect(messages(allowFailures ? 'error' : 'warn')).toEqual([]);
    }
  );

  test('a step that answers nothing did not fail', async () => {
    answer = () => undefined;

    expect(await pull({ configFolder: folderWith(...CONFIG_FILES) })).toBe(
      true
    );
  });

  test('a step that throws is named with its error, and the steps after it run', async () => {
    const configFolder = folderWith(...CONFIG_FILES);
    answer = ([name]) => {
      if (name === 'configManagerExportCors') throw new Error('boom');
      return true;
    };

    expect(await pull({ configFolder })).toBe(false);

    expect(stepCalls()).toHaveLength(steps.length);
    expect(messages('error')).toEqual([
      `1 of ${steps.length} steps failed:\n  - cors: boom`,
    ]);
  });

  /** The steps that read a file: what each is called in its own error. */
  const FILE_STEPS = [
    [
      'authz-policies',
      'configManagerExportAuthzPolicySets',
      'authz-policies.json',
      'Authz Policy Sets',
    ],
    ['raw', 'configManagerExportRaw', 'raw.json', 'raw config'],
    [
      'service-objects',
      'configManagerExportServiceObjectsFromFile',
      'service-objects.json',
      'service objects',
    ],
    ['agents', 'configManagerExportOAuth2Agents', 'agents.json', 'agents'],
    [
      'oauth-clients',
      'configManagerExportOAuth2Clients',
      'oauth-clients.json',
      'OAuth2 clients',
    ],
    ['saml', 'configManagerExportSaml', 'saml.json', 'SAML'],
  ].filter(([step]) => steps.includes(step));

  test.each(FILE_STEPS)(
    'the step %s that throws says which file to check, and is named in the summary',
    async (step, exporter, fileName, label) => {
      const failure = new Error('boom');
      answer = ([name]) => {
        if (name === exporter) throw failure;
        return true;
      };

      expect(await pull({ configFolder: folderWith(...CONFIG_FILES) })).toBe(
        false
      );

      expect(printError.mock.calls).toEqual([
        [
          failure,
          `Error exporting ${label}, please make sure ${fileName} in the config folder can be read and has the expected content.`,
        ],
      ]);
      expect(messages('error')).toEqual([
        `1 of ${steps.length} steps failed:\n  - ${step}`,
      ]);
    }
  );

  test('decides the layout of the applications once, before the first step, when there is an apps step, and hands it on', async () => {
    await pull({ configFolder: folderWith(...CONFIG_FILES) });

    const decisions = calls.filter(
      ([name]) => name === 'decideApplicationLayout'
    );
    if (type === 'classic') {
      expect(decisions).toEqual([]);
    } else {
      expect(decisions).toEqual([
        ['decideApplicationLayout', workingDirectory],
      ]);
      expect(calls[0][0]).toBe('decideApplicationLayout');
    }
  });
});

describe.each(TYPES)('pull all-static on a %s deployment', (type) => {
  const steps = PULL_ALL_STATIC_STEPS[type];
  const expected = (realm) =>
    steps.map((step) => PULL_ALL_STATIC_CALLS[step]({ type, realm }));

  beforeEach(() => {
    deploymentType = type;
  });

  test.each([
    ['a realm', 'alpha'],
    ['no realm', undefined],
  ])(
    'with %s, runs these steps in this order with these arguments, reads no file, decides no layout and says nothing',
    async (_name, realm) => {
      // the files of a config folder are there, and no step is given one
      workingDirectory = folderWith(...CONFIG_FILES);

      expect(
        await configManagerExportAllStatic({ realm, allowFailures: true })
      ).toBe(true);

      expect(calls).toStrictEqual(expected(realm));
      expect(printMessage).not.toHaveBeenCalled();
      expect(printError).not.toHaveBeenCalled();
      expect(verbose()).toEqual([]);
    }
  );

  test.each([
    ['fails the command', false, false],
    ['succeeds with --allow-failures', true, true],
  ])(
    'with every step failing, runs them all and names each in one summary, in order, and %s',
    async (_name, allowFailures, outcome) => {
      answer = () => false;

      expect(await configManagerExportAllStatic({ allowFailures })).toBe(
        outcome
      );

      expect(calls).toStrictEqual(expected(undefined));
      expect(printMessage.mock.calls).toEqual([
        [
          summary(steps) + (allowFailures ? STAYS_0 : ''),
          allowFailures ? 'warn' : 'error',
        ],
      ]);
    }
  );
});
