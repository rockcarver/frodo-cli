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
 * Decision records 0040 and 0041 for `config-manager pull` and `push` of
 * `authz-policies` and `oauth2-agents`. When one item fails, the
 * others still run, one summary names the failed one, and the command fails,
 * unless --allow-failures was given. A failure to read what there is to export
 * or the files to import fails the command whatever the flag says. The
 * authentication settings and the organization privileges are the library's
 * file-set functions now: their rows are in
 * ConfigManagerStaticTypesFakeTenant.test.js. So are the journeys: the rows of
 * ConfigManagerJourneysFakeTenant.test.js run the failures of `pull journeys` and `push journeys`
 * (`pull: the tree of one journey cannot be read`,
 * `pull: the folder of the journeys is a file`, `push: one journey of three cannot be read, the others are pushed, nothing is
 * deleted`, `push: the tenant fails one journey of two`, `push: the tenant cannot list the journeys of one realm of two`,
 * `pull: a journey by its id that no realm has` and `pull: the tree of the journey that is named cannot be read`), with and
 * without --allow-failures.
 *
 * Same technique as ConfigManagerDeleteFailures.test.js: the library is a deep
 * stub and every relative import of the modules under test is a set of spies,
 * while OperationRun, ErrorCause, the path helper ConfigTreePath, the text helper
 * PlainName (both pure) and the modules themselves stay real. The push
 * commands read the file system, so they run on a folder in the temp
 * directory.
 */

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

/** A function that is a spy and, for any property read, another such function. */
function deepStub() {
  const children = new Map();
  return new Proxy(jest.fn(), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      if (!children.has(prop)) children.set(prop, deepStub());
      return children.get(prop);
    },
  });
}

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
const frodo = deepStub();
const state = deepStub();
// the modules read these constants when they are loaded
const DEFAULT_REALM_KEY = '__default__realm__';
frodo.utils.constants = {
  DEFAULT_REALM_KEY,
  CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
  FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo,
  state,
  FrodoError,
}));

const IDS = ['a', 'b', 'c'];
const nameOf = (id) => id;
const boom = (id) => new Error(`could not process ${id}`);

/** The realm that the module under test has set last. */
let currentRealm;
/** The folder that the push commands read. */
let folder;

const write = (relative, content = {}) => {
  const file = path.join(folder, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(content));
};

/** Leaves an empty folder where there were files. */
const emptyFolder = (relative) => {
  fs.rmSync(path.join(folder, relative), { recursive: true, force: true });
  fs.mkdirSync(path.join(folder, relative), { recursive: true });
};

/** Stubs of the library that every case needs: the realm and the file system. */
function arrangeCommon() {
  currentRealm = undefined;
  state.setRealm.mockReset().mockImplementation((realm) => {
    currentRealm = realm;
  });
  state.getRealm.mockReset().mockImplementation(() => currentRealm);
  state.getDeploymentType.mockReset().mockReturnValue('classic');
  frodo.utils.getFilePath
    .mockReset()
    .mockImplementation((relative) => path.join(folder, relative));
  frodo.utils.getWorkingDirectory.mockReset().mockImplementation(() => folder);
  frodo.utils.readJsonFile
    .mockReset()
    .mockImplementation((file) => JSON.parse(fs.readFileSync(file, 'utf8')));
  frodo.utils.saveJsonToFile.mockReset();
  frodo.utils.escapePlaceholders.mockReset().mockImplementation((x) => x);
}

/**
 * Every case arranges the stubs so that the items `a`, `b` and `c` exist and
 * the ones in `failing` cannot be processed. `attempted` collects what was
 * tried. `run(module, allowFailures)` calls the function under test for all
 * items. `total` is the number of items the run counts (default 3), `unit` what
 * the summary calls them and `summaryName(id)` how it names the failed one.
 */
const CASES = [
  {
    name: 'config-manager pull authz-policies',
    file: 'src/configManagerOps/FrConfigAuthzPoliciesOps.ts',
    summaryName: (id) => `alpha/${id}`,
    unit: 'policy set',
    arrange({ failing, attempted }) {
      write('authz-policies.json', { alpha: IDS });
      frodo.authz.policySet.readPolicySet
        .mockReset()
        .mockImplementation(async (setName) => {
          attempted.push(setName);
          if (failing.has(setName)) throw boom(setName);
          return { name: setName };
        });
      frodo.authz.policy.readPoliciesByPolicySet
        .mockReset()
        .mockResolvedValue([]);
    },
    empty: () => write('authz-policies.json', {}),
    failToRead: () => fs.rmSync(path.join(folder, 'authz-policies.json')),
    run: (m, allowFailures) =>
      m.configManagerExportAuthzPolicySets(
        path.join(folder, 'authz-policies.json'),
        allowFailures
      ),
  },
  {
    name: 'config-manager push authz-policies',
    file: 'src/configManagerOps/FrConfigAuthzPoliciesOps.ts',
    summaryName: nameOf,
    unit: 'realm',
    arrange({ failing, attempted }) {
      for (const id of IDS) {
        fs.mkdirSync(path.join(folder, 'realms', id, 'authorization'), {
          recursive: true,
        });
      }
      frodo.authz.resourceType.importResourceTypes
        .mockReset()
        .mockImplementation(async () => {
          attempted.push(currentRealm);
          if (failing.has(currentRealm)) throw boom(currentRealm);
          return [];
        });
      frodo.authz.policySet.importPolicySets.mockReset().mockResolvedValue([]);
      frodo.authz.policy.importPolicies.mockReset().mockResolvedValue([]);
    },
    empty: () => emptyFolder('realms'),
    failMessage: /No realms folder found to import policy sets from/,
    failToRead: () =>
      fs.rmSync(path.join(folder, 'realms'), { recursive: true }),
    run: (m, allowFailures) =>
      m.configManagerImportAuthzPolicies(allowFailures),
  },
  {
    name: 'config-manager pull oauth2-agents',
    file: 'src/configManagerOps/FrConfigOauth2AgentOps.ts',
    summaryName: (id) => `alpha/OAuth2Client/${id}`,
    unit: 'agent',
    arrange({ failing, attempted }) {
      write('oauth2-agents.json', {
        alpha: { OAuth2Client: IDS.map((id) => ({ id })) },
      });
      frodo.agent.readAgentByTypeAndId
        .mockReset()
        .mockImplementation(async (type, id) => {
          attempted.push(id);
          if (failing.has(id)) throw boom(id);
          return { _id: id };
        });
    },
    empty: () => write('oauth2-agents.json', {}),
    failToRead: () => fs.rmSync(path.join(folder, 'oauth2-agents.json')),
    run: (m, allowFailures) =>
      m.configManagerExportOAuth2Agents(
        path.join(folder, 'oauth2-agents.json'),
        allowFailures
      ),
  },
  {
    name: 'config-manager push oauth2-agents',
    file: 'src/configManagerOps/FrConfigOauth2AgentOps.ts',
    summaryName: (id) => `alpha/OAuth2Client/${id}.json`,
    unit: 'agent',
    arrange({ failing, attempted, spy }) {
      for (const id of IDS) {
        write(`realms/alpha/realm-config/agents/OAuth2Client/${id}.json`, {
          _id: id,
        });
      }
      // the agents of every other type are the library's push of them: nothing in this tree is one
      spy('src/ops/FileSetRuns').pushIntoFolder.mockReset().mockResolvedValue(true);
      frodo.agent.importAgent.mockReset().mockImplementation(async (id) => {
        attempted.push(id);
        if (failing.has(id)) throw boom(id);
      });
    },
    empty: () =>
      fs.rmSync(path.join(folder, 'realms/alpha'), { recursive: true }),
    failMessage: /No realms folder found to import OAuth2 agents from/,
    failToRead: () =>
      fs.rmSync(path.join(folder, 'realms'), { recursive: true }),
    run: (m, allowFailures) => m.configManagerImportAgents(allowFailures),
  },
];

// every relative import of the modules under test becomes spies, except the
// run tracker, the cause helper, the function that writes an agent in the plain
// shape, the one that replaces a key set with private key material, the one that
// makes a selector a file name and the two tables of agent types (all pure: the modules
// under test need their results)
// and the modules under test themselves
const modulesUnderTest = new Set(
  CASES.map((c) => path.resolve(root, c.file).replace(/\.ts$/, ''))
);
const mocked = new Map();
for (const file of new Set(CASES.map((c) => c.file))) {
  const source = fs.readFileSync(path.resolve(root, file), 'utf8');
  const importer = path.dirname(path.resolve(root, file));
  for (const [, clause, from] of source.matchAll(
    /^import (?!type )([^;]*?) from '(\.[^']+)';/gms
  )) {
    const target = path.resolve(importer, from).replace(/\.(js|ts)$/, '');
    if (
      modulesUnderTest.has(target) ||
      target.endsWith('/utils/OperationRun') ||
      target.endsWith('/utils/advice/ErrorCause') ||
      target.endsWith('/utils/ConfigTreePath') ||
      target.endsWith('/utils/PlainName') ||
      target.endsWith('/ops/AgentFamilies') ||
      target.endsWith('/ops/AgentFileShape') ||
      target.endsWith('/ops/AgentKeySets') ||
      target.endsWith('/ops/DedicatedAgentKinds')
    ) {
      continue;
    }
    const names = mocked.get(target) ?? new Set();
    const named = clause.match(/\{([^}]*)\}/s)?.[1] ?? '';
    for (const part of named.split(',')) {
      const name = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0];
      if (name && !part.trim().startsWith('type ')) names.add(name);
    }
    if (/^[A-Za-z_$][\w$]*\s*(,|$)/.test(clause.trim())) names.add('default');
    mocked.set(target, names);
  }
}
// the real OperationRun prints through these
const consoleTarget = path.resolve(root, 'src/utils/terminal/Console');
mocked.set(
  consoleTarget,
  new Set([...(mocked.get(consoleTarget) ?? []), 'printError', 'printMessage'])
);
const spies = new Map();
for (const [target, names] of mocked) {
  const exports = {};
  for (const name of names) exports[name] = jest.fn();
  spies.set(target, exports);
  jest.unstable_mockModule(target, () => exports);
}
const { printError, printMessage } = spies.get(consoleTarget);
const spy = (file) => spies.get(path.resolve(root, file));

const modules = {};
for (const { file } of CASES) {
  modules[file] ??= await import(path.resolve(root, file));
}

// the summary is the one message of the shape "N of M <units> failed"
const SUMMARY = /^\d+ of \d+ [\w ]+ failed/;
const summaries = () =>
  printMessage.mock.calls.filter(([text]) => SUMMARY.test(String(text)));
const summary = () =>
  summaries()
    .map(([text]) => text)
    .join('\n');
const level = () => summaries()[0]?.[1];
const messages = () =>
  printMessage.mock.calls.map(([text]) => String(text)).join('\n');

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-realm-config-'));
});
afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true });
});

describe.each(CASES)('$name', (c) => {
  let attempted;
  let failing;
  const ctx = () => ({ failing, attempted, spy });

  beforeEach(() => {
    jest.clearAllMocks();
    arrangeCommon();
    attempted = [];
    failing = new Set(['b']);
    c.arrange(ctx());
  });

  const run = (allowFailures) => c.run(modules[c.file], allowFailures);

  test('runs every item after one failed, names it in one summary and fails', async () => {
    expect(await run()).toBe(false);

    expect(attempted).toEqual(IDS);
    // the failure itself is shown too, not only counted
    expect(printError).toHaveBeenCalled();
    expect(summaries()).toHaveLength(1);
    expect(level()).toBe('error');
    expect(summary()).toMatch(
      new RegExp(
        `^1 of ${c.total ?? 3} ${c.unit}s failed:\\n {2}- ${c.summaryName('b').replace(/[/]/g, '\\/')}: could not process b`
      )
    );
  });

  test('--allow-failures keeps the command successful, still printing the summary as a warning', async () => {
    expect(await run(true)).toBe(true);

    expect(attempted).toEqual(IDS);
    expect(level()).toBe('warn');
    expect(summary()).toContain(c.summaryName('b'));
    expect(summary()).toContain(
      'The exit code stays 0 because --allow-failures was given.'
    );
  });

  test('prints no summary when every item succeeds', async () => {
    failing = new Set();
    c.arrange(ctx());

    expect(await run()).toBe(true);
    expect(attempted).toEqual(IDS);
    expect(summaries()).toHaveLength(0);
    expect(printError).not.toHaveBeenCalled();
  });

  test('fails whatever --allow-failures says when it cannot read what there is to process', async () => {
    c.failToRead(ctx());

    expect(await run(true)).toBe(false);
    expect(
      printError.mock.calls.length + printMessage.mock.calls.length
    ).toBeGreaterThan(0);
    expect(summaries()).toHaveLength(0); // the error is shown once, no summary
  });

  if (c.failMessage) {
    test('says plainly what is missing, not with a file system error', async () => {
      c.failToRead(ctx());

      expect(await run()).toBe(false);
      expect(messages()).toMatch(c.failMessage);
      expect(printError).not.toHaveBeenCalled();
    });
  }

  if (c.empty) {
    test('nothing to process is a success', async () => {
      c.empty(ctx());

      expect(await run()).toBe(true);
      expect(printError).not.toHaveBeenCalled();
      expect(summaries()).toHaveLength(0);
    });
  }

  if (c.notFound) {
    test('a named item that is not there fails the command', async () => {
      // nothing else failed, so the missing name is the one thing the command says
      failing = new Set();
      c.arrange(ctx());

      expect(await c.notFound(modules[c.file])).toBe(false);
      expect(attempted).toEqual(c.notFoundAttempted ?? []);
      expect(summaries()).toHaveLength(0);
    });
  }
});

describe('config-manager push authz-policies', () => {
  const file = 'src/configManagerOps/FrConfigAuthzPoliciesOps.ts';
  let order;

  beforeEach(() => {
    jest.clearAllMocks();
    arrangeCommon();
    order = [];
    for (const id of IDS) {
      fs.mkdirSync(path.join(folder, 'realms', id, 'authorization'), {
        recursive: true,
      });
    }
    frodo.authz.resourceType.importResourceTypes
      .mockReset()
      .mockImplementation(async () => {
        order.push(`${currentRealm}:types`);
        if (currentRealm === 'b') throw boom('b');
        return [];
      });
    frodo.authz.policySet.importPolicySets
      .mockReset()
      .mockImplementation(async () => {
        order.push(`${currentRealm}:sets`);
        return [];
      });
    frodo.authz.policy.importPolicies
      .mockReset()
      .mockImplementation(async () => {
        order.push(`${currentRealm}:policies`);
        return [];
      });
  });

  test('a realm whose resource types failed does not import its policy sets or policies, and the other realms still do', async () => {
    expect(await modules[file].configManagerImportAuthzPolicies()).toBe(false);

    expect(order).toEqual([
      'a:types',
      'a:sets',
      'a:policies',
      'b:types',
      'c:types',
      'c:sets',
      'c:policies',
    ]);
  });
});

describe('config-manager push oauth2-agents on a Cloud tenant', () => {
  test('config-manager push oauth2-agents skips the root folder on Cloud', async () => {
    arrangeCommon();
    state.getDeploymentType.mockReturnValue('cloud');
    write('realms/root/realm-config/agents/OAuth2Client/r.json', { _id: 'r' });
    write('realms/alpha/realm-config/agents/OAuth2Client/a.json', { _id: 'a' });
    const attempted = [];
    spy('src/ops/FileSetRuns').pushIntoFolder.mockReset().mockResolvedValue(true);
    frodo.agent.importAgent.mockReset().mockImplementation(async (id) => {
      attempted.push(id);
    });

    expect(
      await modules[
        'src/configManagerOps/FrConfigOauth2AgentOps.ts'
      ].configManagerImportAgents()
    ).toBe(true);

    expect(attempted).toEqual(['a']);
  });
});
