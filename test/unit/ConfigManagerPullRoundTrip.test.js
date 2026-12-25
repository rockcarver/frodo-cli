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

/**
 * What a pull writes for a name that holds a character of a path, a push finds again: the file or
 * folder has the name as `%XX` (`a/b` is `a%2Fb`), and the push imports the object whose name is the
 * name that the tenant gave, by listing the folder and by naming the object.
 *
 * ConfigManagerPullHostileNames.test.js is the table of what a pull writes; ConfigManagerPushHostileSelectors.test.js
 * is the table of what a push looks for. The journeys are not in the rows of this file: `pull journeys` and `push journeys` run through the file-set functions of the library, which
 * write an id that is one name as it is, refuse any other, and find the journey by the `_id` that its file holds; the rows `pull: a journey whose id is a path`, `pull: a journey whose id holds a colon and a backslash`, `pull: a journey whose id is two dots`, `pull: a journey whose id starts with two dots`, `pull: a journey whose id holds a space and an accent`,
 * `push: a journey is named by two dots`, `push: a journey is named by one dot` and `push: a journey is named a/b, a folder holds it as a%2Fb` of
 * ConfigManagerJourneysFakeTenant.test.js run it against the real command (the refusal of `.` and `..` by a pull and by a push among them). The locales are not in the rows of this file: they run through the file-set
 * functions of the library, and their round trip of the same names (and the refusal of `C:\x` and `a\b`) is in
 * ConfigManagerLocalesFakeTenant.test.js; only the refusal of `.` and `..` by a push stays here. The custom nodes, the endpoints and the
 * schedules are only in the refusal of `.` and `..`: they run through the file-set functions too, and the round trip of their
 * names is in ConfigManagerObjectFoldersFakeTenant.test.js. The library is a set of fakes here, the file functions are
 * real, and the files are in a temporary folder.
 */

const realLib = await import('@rockcarver/frodo-lib');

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
const namespaces = new Map();
const facade = new Proxy(realLib.frodo, {
  get(target, prop) {
    if (prop === 'utils') return realLib.frodo.utils;
    if (typeof prop === 'symbol') return target[prop];
    if (!namespaces.has(prop)) namespaces.set(prop, deepStub());
    return namespaces.get(prop);
  },
});
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  ...realLib,
  frodo: facade,
}));
const printed = [];
const consoleNames = [
  ...fs
    .readFileSync(
      new URL('../../src/utils/terminal/Console.ts', import.meta.url),
      'utf8'
    )
    .matchAll(/^export (?:async )?(?:function|const) (\w+)/gm),
].map((match) => match[1]);
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  ...Object.fromEntries(consoleNames.map((name) => [name, () => {}])),
  printMessage: (msg) => printed.push(String(msg)),
  printError: (error, message) =>
    printed.push(`${message ?? ''} ${error?.message ?? error}`.trim()),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));

const ops = async (file) => import(`../../src/ops/configManager/${file}.ts`);
const locales = await ops('FrConfigLocalesOps');
const endpoints = await ops('FrConfigEndpointsOps');
const schedules = await ops('FrConfigSchedulesOps');
const customNodes = await ops('FrConfigCustomNodesOps');
const emailTemplates = await ops('FrConfigEmailTemplatesOps');
const internalRoles = await ops('FrConfigInternalRolesOps');
const igaWorkflows = await ops('FrConfigIgaWorkflowsOps');

/** The names that a push has to find again. A name with `/` cannot be an id that is split at its first `/`. */
const NAMES = [
  ['a:b', 'a:b'],
  ['Login:SSO', 'Login:SSO'],
  ['C:\\x', 'C:\\x'],
  ['a\\b', 'a\\b'],
  ['é', 'é'],
  ['..foo', '..foo'],
  ['a b', 'a b'],
];

let root;
let tree;
let directoryBefore;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-pull-roundtrip-'));
  tree = path.join(root, 'tree');
  fs.mkdirSync(tree, { recursive: true });
  directoryBefore = realLib.state.getDirectory();
  realLib.state.setDirectory(tree);
  printed.length = 0;
  facade.idm.config.importConfigEntities
    .mockReset()
    .mockImplementation(async (_data, _id, _options, callback) => {
      for (const _item of Object.keys(_data.idm)) callback?.(undefined, {});
    });
});
afterEach(() => {
  realLib.state.setDirectory(directoryBefore);
  fs.rmSync(root, { recursive: true, force: true });
});

describe('a push that names `.` or `..` is refused with the words of a pull', () => {
  const WORDS = (id) =>
    `'${id}' does not name an object: an id or a name is not a path`;

  test.each([
    ['endpoints', () => endpoints.configManagerImportEndpoints],
    ['schedules', () => schedules.configManagerImportSchedules],
    ['custom nodes', () => customNodes.configManagerImportCustomNodes],
    ['email templates', () => emailTemplates.configManagerImportEmailTemplates],
    ['locales', () => locales.configManagerImportLocales],
    ['internal roles', () => internalRoles.configManagerImportInternalRoles],
    ['iga workflows', () => igaWorkflows.configManagerImportIgaWorkflows],
  ])('%s', async (_family, push) => {
    for (const id of ['..', '.']) {
      printed.length = 0;

      expect(await push()(id)).toBe(false);

      expect(printed.join('\n')).toContain(WORDS(id));
    }
  });
});
