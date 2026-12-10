import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from '@jest/globals';
import {
  applicableCommandDefaults,
  commandStoreKey,
  getDefaultsPath,
  readDefaultsStore,
  saveCommandDefaults,
  setDefaultsBaseDirForTests,
  writeDefaultsStore,
} from '../../src/utils/interactive/DefaultsStore.ts';
import { fullName, loadCommandTree } from '../utils/CommandExamples.js';

/**
 * No command of the tree can save or apply a default that answers a
 * confirmation in advance (frodo-cli#1668). `-y, --yes` answers the question of
 * a delete or a replace
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md),
 * and a confirmation "asks for consent, not for missing input", so a stored
 * default cannot give it
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0047-the-interactive-prompting-framework-never-changes-a-complete-command-line-and-is-invisible-when-it-is-off.md).
 * `--force` is held to the same rule. The rule is one place, by attribute name
 * (DefaultsStore.ts), so this test walks EVERY command of the tree, the groups
 * and the stubs between them as well as the leaves, and goes through the
 * store's own functions for each option that carries one of the two names: a
 * command that is added later, with either name, is covered without a line
 * here. What the editor does with them is in
 * SavedConfirmationBypass.pty.test.js.
 */

/** Every command of the tree: the groups, the stubs between them and the leaves. */
function allCommands(group) {
  return [group, ...group.commands.flatMap(allCommands)];
}

/**
 * The commands that declare `--force`, with what it does there. A new one needs
 * a line in this list, which is where a reviewer asks what the option
 * overrides; it is never saved either way. `refusal` = the command refuses
 * something without it, `question` = it also makes the command ask (a forced
 * delete is asked about unless -y is given), `other` = neither.
 */
const FORCE_MEANS = {
  'frodo config delete':
    'refusal: keeps a journey that an OAuth2 client, a SAML provider or an AI agent outside the run still names; with it the journey is deleted after clearing it there, and the forced delete is asked about',
  'frodo connector delete':
    'refusal: -i of a connector that other objects still name; with it the connector is deleted and the forced delete is asked about',
  'frodo connector server delete':
    'refusal: -i of a connector server that server clusters or connectors still name; with it it is deleted and the forced delete is asked about',
  'frodo esv apply':
    'other: applies (restarts the services) when there are no updates; the question of the apply is asked unless -y is given',
  'frodo idm schema object delete':
    'refusal: a type that has records, or whose record count cannot be confirmed; with it the type is deleted and the question is asked unless -y is given',
  'frodo iga workflow delete':
    'refusal: a workflow that is associated with request types is refused by the tenant; with it it is deleted, with no question of its own for -i',
  'frodo journey delete':
    'refusal: -i of a journey that other objects still name; with it the journey is cleared there and deleted, and the forced delete is asked about',
  'frodo mapping delete':
    'refusal: -i of a mapping that other objects still name; with it the mapping is deleted and the forced delete is asked about',
  'frodo mcp server stop':
    'other: sends SIGKILL when the server has not exited after SIGTERM; no refusal and no question',
  'frodo saml cot delete':
    'refusal: -i of a circle of trust that lists providers that exist; with it the circle is deleted and the forced delete is asked about',
};

const BYPASS = ['yes', 'force'];

let rows;
let home;

beforeAll(async () => {
  const { groups } = await loadCommandTree();
  rows = groups.flatMap(allCommands).flatMap((command) =>
    command.options.map((option) => ({
      command,
      option,
      attribute: option.attributeName(),
      id: `${fullName(command)} ${option.flags}`,
    }))
  );
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-bypass-defaults-'));
  setDefaultsBaseDirForTests(home);
});

afterEach(() => {
  setDefaultsBaseDirForTests(undefined);
  fs.rmSync(home, { recursive: true, force: true });
});

describe('the options that answer a confirmation in advance, in the command tree', () => {
  it('are found by the walk, so the checks below cannot run over nothing', () => {
    const yes = rows.filter((r) => r.attribute === 'yes');
    // 65 declare it today (64 as `-y, --yes`, `login setup` as `--yes`)
    expect(yes.length).toBeGreaterThanOrEqual(60);
    expect(
      yes.some((r) => r.id === 'frodo config push connector-mappings -y, --yes')
    ).toBe(true);
    expect(yes.some((r) => r.id === 'frodo saml cot delete -y, --yes')).toBe(
      true
    );
    expect(rows.filter((r) => r.attribute === 'force').length).toBe(
      Object.keys(FORCE_MEANS).length
    );
  });

  it('every option spelled -y or --yes has the attribute yes, and --force the attribute force', () => {
    for (const { option, attribute, id } of rows) {
      if (option.short === '-y' || option.long === '--yes') {
        expect(`${id}: ${attribute}`).toBe(`${id}: yes`);
      }
      if (option.long === '--force') {
        expect(`${id}: ${attribute}`).toBe(`${id}: force`);
      }
    }
  });

  it('--force is declared by exactly the commands that are listed here, each with what it does', () => {
    expect(
      rows
        .filter((r) => r.attribute === 'force')
        .map((r) => fullName(r.command))
        .sort()
    ).toEqual(Object.keys(FORCE_MEANS).sort());
    for (const [command, means] of Object.entries(FORCE_MEANS)) {
      expect(`${command}: ${means}`).toMatch(/: (refusal|other):/);
    }
  });

  describe('are never saved', () => {
    it('saveCommandDefaults writes none of them, for any command of the tree', () => {
      const failures = [];
      for (const { command, attribute, id } of rows.filter((r) =>
        BYPASS.includes(r.attribute)
      )) {
        fs.rmSync(getDefaultsPath(), { force: true });
        const written = saveCommandDefaults(command, {
          [attribute]: true,
        });
        const store = readDefaultsStore();
        const key = commandStoreKey(command);
        if (written.length > 0 || store[key]?.[attribute] !== undefined) {
          failures.push(id);
        }
      }
      expect(failures).toEqual([]);
    });

    it('saveCommandDefaults writes the other options of the same save', () => {
      const { command } = rows.find(
        (r) => r.id === 'frodo saml cot delete -a, --all'
      );
      expect(saveCommandDefaults(command, { yes: true, all: true })).toEqual([
        'all',
      ]);
      expect(readDefaultsStore()[commandStoreKey(command)]).toEqual({
        all: true,
      });
    });
  });

  describe('are never applied', () => {
    it('applicableCommandDefaults returns none of them, for any command of the tree, when the file holds them', () => {
      const failures = [];
      for (const { command, attribute, id } of rows.filter((r) =>
        BYPASS.includes(r.attribute)
      )) {
        writeDefaultsStore({
          [commandStoreKey(command)]: { [attribute]: true },
        });
        if (attribute in applicableCommandDefaults(command)) {
          failures.push(id);
        }
      }
      expect(failures).toEqual([]);
    });

    it('applicableCommandDefaults still returns the other options of the same entry', () => {
      const { command } = rows.find(
        (r) => r.id === 'frodo saml cot delete -a, --all'
      );
      writeDefaultsStore({
        [commandStoreKey(command)]: { yes: true, force: true, all: true },
      });
      expect(applicableCommandDefaults(command)).toEqual({ all: true });
    });
  });
});
