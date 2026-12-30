import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';
import { fullName } from '../utils/CommandExamples.js';

/**
 * The slashes around a realm come off once, where the command line reads it, for every command that takes a realm: the real
 * commands are parsed here with the real hooks, and the action, which would log in, is replaced by one that only keeps the
 * realm it got. What the commands then send and write is in RealmSlashFakeTenant.test.js.
 *
 * The themes functions take the slashes off once more: the library takes the realm text as a key of the theme document of the
 * tenant, so a slash realm never goes to it, whoever calls them.
 */

const HOST = 'https://matrix.example.com/am';

let leaves;
let themes;
let tmp;
let envBefore;
const library = {};

beforeAll(async () => {
  envBefore = process.env.FRODO_REALM;
  // set before the commands are loaded: the default of the realm argument is read then
  process.env.FRODO_REALM = '/bravo/';

  // spied before the themes functions are loaded: they keep the delete functions of the library
  library.pull = jest.spyOn(frodo.theme, 'pullThemesConfig').mockResolvedValue({
    fileSet: { files: [], ownedFolders: [] },
    findings: [],
  });
  library.push = jest
    .spyOn(frodo.theme, 'pushThemesConfig')
    .mockResolvedValue([]);
  library.delete = jest
    .spyOn(frodo.theme, 'deleteThemes')
    .mockResolvedValue([]);
  themes = await import('../../src/ops/configManager/FrConfigThemeOps.ts');

  const tree = await import('../utils/CommandExamples.js');
  leaves = (await tree.loadLeafCommands()).filter((leaf) =>
    leaf.registeredArguments.some((argument) => argument.name() === 'realm')
  );

  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-slash-themes-'));
  fs.mkdirSync(path.join(tmp, 'realms', 'alpha', 'themes'), {
    recursive: true,
  });
});

afterAll(() => {
  if (envBefore === undefined) delete process.env.FRODO_REALM;
  else process.env.FRODO_REALM = envBefore;
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** The realm that the action of a command gets, in both places that are read: undefined when the command does not run. */
async function realmOfTheAction(leaf, args) {
  let got;
  leaf.exitOverride();
  leaf.configureOutput({ writeOut: () => {}, writeErr: () => {} });
  leaf.action(async (...values) => {
    const command = values.at(-1);
    const index = command.registeredArguments.findIndex(
      (argument) => argument.name() === 'realm'
    );
    got = {
      bound: values[index],
      typed: command.args[index] ?? command.processedArgs[index],
    };
  });
  await leaf.parseAsync(args, { from: 'user' }).catch(() => {});
  return got;
}

/** Runs every command that takes a realm and answers the ones whose action got something else than the realm. */
async function commandsThatGet(args, realm) {
  let ran = 0;
  const others = [];
  for (const leaf of leaves) {
    const got = await realmOfTheAction(leaf, args);
    if (got === undefined) continue;
    ran += 1;
    if (got.bound !== realm || got.typed !== realm) {
      others.push([fullName(leaf), got]);
    }
  }
  return { ran, others };
}

describe('every command that takes a realm takes it without the slashes around it', () => {
  // a command that needs an option (a mandatory one, or one of several) does not get as far as its action with a host
  // and a realm alone: about half of them do
  it.each([
    ['/alpha', 'alpha'],
    ['alpha/', 'alpha'],
    ['/parent/child', 'parent/child'],
    ['//', '/'],
  ])('%j is the realm %j', async (typed, realm) => {
    const { ran, others } = await commandsThatGet([HOST, typed], realm);

    expect(others).toEqual([]);
    expect(ran).toBeGreaterThan(150);
  });

  it('takes the slashes off FRODO_REALM too, which the library reads for itself', async () => {
    expect(process.env.FRODO_REALM).toBe('bravo');

    const { ran, others } = await commandsThatGet([HOST], 'bravo');

    expect(others).toEqual([]);
    expect(ran).toBeGreaterThan(150);
  });
});

describe('the themes functions give the library no slash realm', () => {
  it('a pull', async () => {
    await themes.configManagerExportThemes('/alpha');

    expect(library.pull.mock.calls).toEqual([['alpha', undefined]]);
  });

  it('a push', async () => {
    state.setDirectory(tmp);

    await themes.configManagerImportThemes('/alpha/');

    expect(library.push.mock.calls).toEqual([
      [expect.anything(), 'alpha', undefined, 'folder-name'],
    ]);
  });

  it('a delete', async () => {
    await themes.configManagerDeleteThemes(undefined, '/alpha');

    expect(library.delete.mock.calls).toEqual([['alpha']]);
    expect(state.getRealm()).toBe('alpha');
  });
});
