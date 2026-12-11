import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from '@jest/globals';
import { Command, Option } from 'commander';
import { serializeCommand } from '../../src/utils/interactive/CommandPreview';
import {
  applicableCommandDefaults,
  clearCommandDefaults,
  clearDefaultsByPath,
  commandStoreKey,
  CONFIRMATION_BYPASS_ATTRIBUTES,
  getDefaultsPath,
  isConfirmationBypassAttribute,
  isNeverSavedOption,
  markNeverSaved,
  optionMissingUserValue,
  readCommandDefaults,
  readDefaultsStore,
  saveCommandDefaults,
  setDefaultsBaseDirForTests,
  writeDefaultsStore,
} from '../../src/utils/interactive/DefaultsStore';
import { markSecret } from '../../src/utils/interactive/SecretOptions';

/**
 * The store reads/writes ~/.frodo/Defaults.json -- redirected at a temp
 * dir per test via the module's test seam (jest workers share
 * process.env.HOME; an env fiddle would leak across siblings).
 */
let baseDir: string;

function makeJourneyListCommand(): Command {
  const command = new Command('list');
  command.addOption(new Option('--long', 'Long listing').default(false));
  command.addOption(new Option('--flat <all|ids>', 'Flat').default('nothing'));
  command.parent = new Command('journey');
  command.parent.name('journey');
  return command;
}

afterEach(() => {
  setDefaultsBaseDirForTests(undefined);
  if (baseDir) {
    fs.rmSync(baseDir, { recursive: true, force: true });
    baseDir = undefined as unknown as string;
  }
});

function isolateHome(): void {
  baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-defaults-'));
  setDefaultsBaseDirForTests(baseDir);
}

describe('commandStoreKey', () => {
  it('joins the full command path', () => {
    expect(commandStoreKey(makeJourneyListCommand())).toBe('journey list');
  });
});

describe('read/write round trip', () => {
  it('missing file reads as an empty store', () => {
    isolateHome();
    expect(readDefaultsStore()).toEqual({});
    expect(readCommandDefaults(makeJourneyListCommand())).toEqual({});
  });

  it('corrupt file reads as an empty store (never a failure)', () => {
    isolateHome();
    fs.mkdirSync(path.join(baseDir, '.frodo'), { recursive: true });
    fs.writeFileSync(getDefaultsPath(), '{ not json');
    expect(readDefaultsStore()).toEqual({});
  });

  it('saves and reads back per command', () => {
    isolateHome();
    const command = makeJourneyListCommand();
    saveCommandDefaults(command, { long: true, flat: 'ids' });
    expect(readCommandDefaults(command)).toEqual({ long: true, flat: 'ids' });
    // On disk in the isolated home, under the command-path key.
    expect(readDefaultsStore()['journey list']).toEqual({
      long: true,
      flat: 'ids',
    });
  });

  it('merges a partial save without clobbering siblings', () => {
    isolateHome();
    const command = makeJourneyListCommand();
    saveCommandDefaults(command, { long: true, flat: 'ids' });
    saveCommandDefaults(command, { flat: 'all' });
    expect(readCommandDefaults(command)).toEqual({ long: true, flat: 'all' });
  });

  it('keeps other commands untouched', () => {
    isolateHome();
    const list = makeJourneyListCommand();
    saveCommandDefaults(list, { long: true });
    const other = new Command('delete');
    other.parent = new Command('journey');
    other.parent.name('journey');
    saveCommandDefaults(other, { verbose: true });
    expect(readCommandDefaults(list)).toEqual({ long: true });
    expect(readCommandDefaults(other)).toEqual({ verbose: true });
  });

  it('clearCommandDefaults drops only that command', () => {
    isolateHome();
    const command = makeJourneyListCommand();
    saveCommandDefaults(command, { long: true });
    const other = new Command('delete');
    other.parent = new Command('journey');
    other.parent.name('journey');
    saveCommandDefaults(other, { verbose: true });
    clearCommandDefaults(command);
    expect(readCommandDefaults(command)).toEqual({});
    expect(readCommandDefaults(other)).toEqual({ verbose: true });
  });
});

describe('applicableCommandDefaults', () => {
  it('skips stale entries for options the command no longer declares', () => {
    isolateHome();
    const command = makeJourneyListCommand();
    // Hand-write a store carrying an option the command doesn't have
    // (code moved on since the value was saved).
    writeDefaultsStore({ 'journey list': { long: true, retiredOption: 'x' } });
    expect(applicableCommandDefaults(command)).toEqual({ long: true });
  });
});

describe('optionMissingUserValue (the precedence gate)', () => {
  it('untouched option with a built-in default = missing user value', () => {
    const command = makeJourneyListCommand();
    command.parse([], { from: 'user' });
    expect(optionMissingUserValue(command, command.options[0])).toBe(true);
  });

  it('user-provided value (source cli) = NOT missing', () => {
    const command = makeJourneyListCommand();
    command.parse(['--flat', 'ids'], { from: 'user' });
    expect(optionMissingUserValue(command, command.options[1])).toBe(false);
  });

  it('env-sourced value = NOT missing (env beats persisted default)', () => {
    const command = makeJourneyListCommand();
    // No env mapping in this synthetic command -- set it the way the
    // resolver/env fallback does, with the 'env' source.
    command.setOptionValueWithSource('flat', 'ids', 'env');
    expect(optionMissingUserValue(command, command.options[1])).toBe(false);
  });
});

describe('secret options', () => {
  function secretCommand(): Command {
    const command = new Command('set');
    command.addOption(markSecret(new Option('--password [password]')));
    command.addOption(new Option('--alias [name]'));
    command.parent = new Command('conn');
    command.parent.name('conn');
    return command;
  }

  it('are never written to the store, whatever the editor committed', () => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'defaults-'));
    setDefaultsBaseDirForTests(baseDir);
    const command = secretCommand();
    saveCommandDefaults(command, { password: 'hunter2', alias: 'prod' });
    expect(readCommandDefaults(command)).toEqual({ alias: 'prod' });
    expect(fs.readFileSync(getDefaultsPath(), 'utf8')).not.toContain('hunter2');
  });

  it('are never applied from a store that holds one', () => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'defaults-'));
    setDefaultsBaseDirForTests(baseDir);
    const command = secretCommand();
    writeDefaultsStore({ 'conn set': { password: 'stale', alias: 'prod' } });
    expect(applicableCommandDefaults(command)).toEqual({ alias: 'prod' });
  });
});

describe('options that are never saved as a default (--curlirize-secrets)', () => {
  function curlCommand(): Command {
    const command = new Command('list');
    command.addOption(new Option('--curlirize', 'Curl'));
    command.addOption(
      markNeverSaved(new Option('--curlirize-secrets', 'Show credentials'))
    );
    command.addOption(new Option('--long', 'Long listing').default(false));
    command.parent = new Command('journey');
    command.parent.name('journey');
    return command;
  }

  it('are marked, and a plain option is not', () => {
    const command = curlCommand();
    const marked = command.options.filter(isNeverSavedOption);
    expect(marked.map((option) => option.attributeName())).toEqual([
      'curlirizeSecrets',
    ]);
  });

  it('survive the clone FrodoCommand makes of a shared option', () => {
    const option = markNeverSaved(new Option('--curlirize-secrets'));
    expect(isNeverSavedOption({ ...option } as Option)).toBe(true);
  });

  it('are never written to the store, whatever the editor committed', () => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'defaults-'));
    setDefaultsBaseDirForTests(baseDir);
    const command = curlCommand();
    saveCommandDefaults(command, {
      curlirize: true,
      curlirizeSecrets: true,
      long: true,
    });
    expect(readCommandDefaults(command)).toEqual({
      curlirize: true,
      long: true,
    });
    expect(fs.readFileSync(getDefaultsPath(), 'utf8')).not.toContain(
      'curlirizeSecrets'
    );
  });

  it('are never applied from a store that holds one', () => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'defaults-'));
    setDefaultsBaseDirForTests(baseDir);
    const command = curlCommand();
    writeDefaultsStore({
      'journey list': { curlirizeSecrets: true, long: true },
    });
    expect(applicableCommandDefaults(command)).toEqual({ long: true });
  });
});

/**
 * A saved `-y, --yes`, `--force` or `-I, --ignore-encrypted-secrets` would
 * answer a confirmation in advance: the question of a delete, a replace or a
 * promotion would never be asked again, on any tenant, without a word on the
 * screen (frodo-cli#1668). They are never written and never applied, by
 * attribute name, in one place. The same holds for every command of the real
 * tree (ConfirmationBypassDefaults.test.js).
 */
function makeDeleteCommand(): Command {
  const command = new Command('delete');
  command.addOption(new Option('-a, --all', 'Delete all').default(false));
  command.addOption(new Option('-y, --yes', 'Do not ask'));
  command.addOption(new Option('--force', 'Delete although named'));
  command.addOption(
    new Option('-I, --ignore-encrypted-secrets', 'Ignore encrypted secrets')
  );
  command.parent = new Command('journey');
  command.parent.name('journey');
  return command;
}

describe('a confirmation bypass is never saved', () => {
  it('names exactly yes, force and ignoreEncryptedSecrets', () => {
    expect([...CONFIRMATION_BYPASS_ATTRIBUTES].sort()).toEqual([
      'force',
      'ignoreEncryptedSecrets',
      'yes',
    ]);
    expect(isConfirmationBypassAttribute('yes')).toBe(true);
    expect(isConfirmationBypassAttribute('force')).toBe(true);
    expect(isConfirmationBypassAttribute('ignoreEncryptedSecrets')).toBe(true);
    // attribute names that only look alike are ordinary options
    expect(isConfirmationBypassAttribute('forceUpdate')).toBe(false);
    expect(isConfirmationBypassAttribute('all')).toBe(false);
  });

  it('saveCommandDefaults leaves out yes, force and ignoreEncryptedSecrets and writes the rest', () => {
    isolateHome();
    const command = makeDeleteCommand();
    const written = saveCommandDefaults(command, {
      all: true,
      yes: true,
      force: true,
      ignoreEncryptedSecrets: true,
    });
    expect(written).toEqual(['all']);
    expect(readDefaultsStore()).toEqual({ 'journey delete': { all: true } });
  });

  it('writes nothing, not even an empty entry, when only a bypass was committed', () => {
    isolateHome();
    const command = makeDeleteCommand();
    expect(saveCommandDefaults(command, { yes: true })).toEqual([]);
    expect(saveCommandDefaults(command, { force: true, yes: true })).toEqual(
      []
    );
    expect(fs.existsSync(getDefaultsPath())).toBe(false);
  });

  it('leaves out a bypass for a command that does not declare it, too (the rule is by name)', () => {
    isolateHome();
    const command = makeJourneyListCommand();
    expect(saveCommandDefaults(command, { long: true, yes: true })).toEqual([
      'long',
    ]);
    expect(readDefaultsStore()).toEqual({ 'journey list': { long: true } });
  });

  it('does not carry an entry that is already in the file into the next save, and does not drop the others', () => {
    isolateHome();
    const command = makeDeleteCommand();
    writeDefaultsStore({ 'journey delete': { yes: true, all: true } });
    saveCommandDefaults(command, { all: false });
    // the file keeps what it held for the bypass (applicableCommandDefaults ignores it), and the save changed only `all`
    expect(readDefaultsStore()['journey delete']).toEqual({
      yes: true,
      all: false,
    });
    expect(applicableCommandDefaults(command)).toEqual({ all: false });
  });

  it('applicableCommandDefaults never returns yes, force or ignoreEncryptedSecrets, even when the file holds them', () => {
    isolateHome();
    const command = makeDeleteCommand();
    writeDefaultsStore({
      'journey delete': {
        yes: true,
        force: true,
        ignoreEncryptedSecrets: true,
        all: true,
      },
    });
    expect(readCommandDefaults(command)).toEqual({
      yes: true,
      force: true,
      ignoreEncryptedSecrets: true,
      all: true,
    });
    expect(applicableCommandDefaults(command)).toEqual({ all: true });
  });

  it('applicableCommandDefaults skips a stale bypass whatever its value is, not only the boolean true', () => {
    isolateHome();
    const command = makeDeleteCommand();
    for (const stale of ['true', 1, 'yes', 'YES', {}, [true], null, false]) {
      writeDefaultsStore({
        'journey delete': {
          yes: stale,
          force: stale,
          ignoreEncryptedSecrets: stale,
          all: true,
        },
      });
      expect(applicableCommandDefaults(command)).toEqual({ all: true });
    }
  });

  it('a file that holds only a bypass applies nothing', () => {
    isolateHome();
    const command = makeDeleteCommand();
    writeDefaultsStore({ 'journey delete': { yes: true } });
    expect(applicableCommandDefaults(command)).toEqual({});
  });

  it('other options keep working: a value that is not a bypass is saved and applied', () => {
    isolateHome();
    const command = makeJourneyListCommand();
    expect(saveCommandDefaults(command, { long: true, flat: 'ids' })).toEqual([
      'long',
      'flat',
    ]);
    expect(applicableCommandDefaults(command)).toEqual({
      long: true,
      flat: 'ids',
    });
  });
});
