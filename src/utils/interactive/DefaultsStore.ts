import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Command, Option } from 'commander';
import { isSecretOption } from './SecretOptions';

/**
 * Persistent per-command defaults (docs/INTERACTIVE-COMMANDS.md):
 * values committed through the invocation editor with --save-defaults
 * land here and become the starting values for FUTURE runs of the same
 * command. Deliberately a sibling of SettingsStore (plain user
 * preferences, not secrets; a file that cannot be read applies nothing
 * and is never written over, and the run goes on):
 * ~/.frodo/Defaults.json, keyed by the command's full path with the root
 * word ("frodo journey list"), then by the option's attributeName:
 *
 *   {
 *     "frodo journey list": { "long": true },
 *     "frodo esv secret list": { "flat": "all" }
 *   }
 *
 * PRECEDENCE (the plan's chain: explicit CLI flag > env var > persisted
 * default > built-in default) is enforced by the RESOLUTION PASS, not
 * here -- this module only reads/writes the store. The pass applies a
 * persisted value only when the option has no value from flag or env
 * (source undefined or 'default'), writing it with source 'cli': a
 * persisted default is user-authored configuration -- the serializer's
 * "only user-provided tokens" rule and the editor's (current: x)
 * display must both see it as real input.
 */

const DEFAULTS_FILENAME = 'Defaults.json';

/**
 * Options that are a decision for one run and are never persisted as a
 * default, such as the one that prints credentials in the curl output. The
 * mark lives under a symbol on the option itself, as an own enumerable
 * property, so that the clones FrodoCommand makes of shared options keep it
 * (the same way SecretOptions marks a secret). Unlike a secret option it does
 * not change how the value is asked for or shown.
 */
const NEVER_SAVED_KEY = Symbol.for('frodo.neverSavedOption');

/** Marks an option as never saved as a default. Returns the same option. */
export function markNeverSaved<T extends Option>(option: T): T {
  (option as unknown as Record<symbol, boolean>)[NEVER_SAVED_KEY] = true;
  return option;
}

/** Whether the option was marked as never saved as a default. */
export function isNeverSavedOption(option: Option): boolean {
  return (
    (option as unknown as Record<symbol, boolean>)[NEVER_SAVED_KEY] === true
  );
}

/**
 * The options that answer a confirmation in advance: `-y, --yes` (every
 * command that asks before a delete or a replace), `--force` (the delete
 * commands that refuse an object that other objects still name) and
 * `-I, --ignore-encrypted-secrets` (the two promotion commands, see below).
 * They are decided on the command line of the run, so they are never written
 * as a default and never applied from one, by attribute name, whatever command
 * declares them and whether or not it marks the option. A saved one would
 * give the consent that
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0047-the-interactive-prompting-framework-never-changes-a-complete-command-line-and-is-invisible-when-it-is-off.md
 * says only the person gives, at the run, and would switch off the question of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md
 * for every later run, against every tenant, without a word on the screen.
 */
export const CONFIRMATION_BYPASS_ATTRIBUTES: readonly string[] = [
  'yes',
  'force',
  // `config promote run` and `dry-run` ask whether to go on although the
  // platform found encrypted secrets, a question that `-y` does not answer;
  // this option answers it in advance, so a saved one would never let it appear
  'ignoreEncryptedSecrets',
];

/** Whether the attribute name is one of the options that answer a confirmation in advance. */
export function isConfirmationBypassAttribute(attributeName: string): boolean {
  return CONFIRMATION_BYPASS_ATTRIBUTES.includes(attributeName);
}

/**
 * The options that are not a confirmation but change what a run does to a
 * tenant, to the connection it uses or to what it shows of a secret, so that a
 * saved one would change every later run of the command, against every tenant,
 * without a word on the screen
 * (https://github.com/rockcarver/frodo-cli/issues/1673 and
 * https://github.com/rockcarver/frodo-cli/issues/1769). Like the bypass list
 * above they are decided on the command line of the run, never written as a
 * default and never applied from one, by attribute name, whatever command
 * declares them and whether or not it marks the option. This is a second
 * list and not more rows of the first, because none of them answers a
 * question, and the first list is named for confirmations.
 *
 * - `insecure` (`-k, --insecure`, every command that logs in) turns off the
 *   check of the TLS certificate of the tenant;
 * - `allowInsecure` (`--allow-insecure` of `conn set`) writes the same switch
 *   to a connection profile;
 * - `requirePqc` (`--require-pqc`) refuses every server and proxy that cannot
 *   do the post-quantum key exchange;
 * - `dcc` (`--dcc`, every command of a Cloud tenant) makes the writes to static
 *   configuration take effect in the Direct Configuration Control session that
 *   the tenant has open;
 * - `allowFailures` (`--allow-failures`, every command that runs many
 *   operations) makes the exit code 0 for operations that failed;
 * - `allowUnauthenticated` (`--allow-unauthenticated` of `mcp server start`)
 *   binds a non-loopback host without a token;
 * - `llt` (`--llt` of `admin create-oauth2-client-with-admin-privileges`)
 *   creates a long-lived token;
 * - `clean` (`--clean` of `config import`, `service import` and
 *   `config pull journeys`) removes what the command does not write;
 * - `deep` (`--deep` of `connector delete`, `journey delete` and
 *   `service cors delete`; the attribute of `--no-deep` of `app delete` and
 *   `journey delete` too) changes how much a delete removes;
 * - `prune` (`--prune` of `config push secrets`, which deletes secret versions
 *   for good, and of `security baseline update`, which drops records);
 * - `rotateSecret` (`--rotate-secret` of `idm remote-proxy setup`) writes a
 *   new client secret;
 * - `reUuid`, `reUuidScripts`, `reUuidJourneys`, `reUuidCustomNodes` (the
 *   `--re-uuid` options of the imports) create new objects on every import;
 * - `repair` (`--repair` of `feature validate`) writes to the tenant;
 * - `validate` (`--no-validate`) and `notValidate` (`--not-validate`) skip a
 *   check before a write;
 * - `includeActiveValues` (`--include-active-values`) puts secret values into
 *   an export, or writes the ones of a file to the tenant;
 * - `env` (`-E, --env`) fills the placeholders of what is written, and its
 *   values are often secrets; `envFile` (`--env-file`) reads them from a file;
 * - `forceUpdate` (`-F, --force-update`) writes although nothing changed;
 * - `showSecrets` (`--show-secrets` of `info`, `conn describe`, `conn
 *   service-account describe` and `mcp server start`) prints credentials, or
 *   hands them to an AI client;
 * - `allowedHosts` and `externalIdpIssuer` (of `mcp server start`) widen what
 *   the server accepts.
 *
 * `--default` and `--no-deps` change what an import writes, and only what
 * an export reads: the imports and pushes that declare them mark them as never
 * saved (`markNeverSaved`), and the exports keep them.
 */
export const TENANT_EFFECT_ATTRIBUTES: readonly string[] = [
  'insecure',
  'allowInsecure',
  'allowLocalMasterKey',
  'requirePqc',
  'dcc',
  'allowFailures',
  'allowUnauthenticated',
  'llt',
  'clean',
  'deep',
  'prune',
  'rotateSecret',
  'reUuid',
  'reUuidScripts',
  'reUuidJourneys',
  'reUuidCustomNodes',
  'repair',
  'validate',
  'notValidate',
  'includeActiveValues',
  'env',
  'envFile',
  'forceUpdate',
  'showSecrets',
  'allowedHosts',
  'externalIdpIssuer',
];

/** Whether the attribute name is one of the options that change what a run does to a tenant or its connection. */
export function isTenantEffectAttribute(attributeName: string): boolean {
  return TENANT_EFFECT_ATTRIBUTES.includes(attributeName);
}

/** Whether the attribute name is decided on the command line of the run only (either list). */
function isDecidedAtTheRunAttribute(attributeName: string): boolean {
  return (
    isConfirmationBypassAttribute(attributeName) ||
    isTenantEffectAttribute(attributeName)
  );
}

/** A single command's persisted defaults: attributeName -> value. */
export type CommandDefaults = Record<string, unknown>;

/** The whole store: full command path -> that command's defaults. */
export type DefaultsStore = Record<string, CommandDefaults>;

/**
 * Test seam: overrides the ~/.frodo base directory for the duration of
 * a test (jest workers share process.env.HOME, and os.homedir() can
 * cache -- an env fiddle in one test leaks into its siblings).
 * Production callers never touch this.
 */
let baseDirOverride: string | undefined;

/** FOR TESTS ONLY: redirects the store's base directory (undefined = ~/.frodo). */
export function setDefaultsBaseDirForTests(dir: string | undefined): void {
  baseDirOverride = dir;
}

export function getDefaultsPath(): string {
  return path.join(
    baseDirOverride ?? path.join(os.homedir(), '.frodo'),
    DEFAULTS_FILENAME
  );
}

/** Whether the value is an object that is no list: what the store, and each entry of it, has to be. */
export function isDefaultsEntry(value: unknown): value is CommandDefaults {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The store as the file holds it. A missing file is an empty store. A file that is there and cannot be used (it cannot
 * be opened, is not JSON, or holds something else than an object) is an empty store with a `problem`: the sentence that
 * says so. It names the file and never quotes what it holds.
 */
export function readDefaultsFile(): {
  store: DefaultsStore;
  problem?: string;
} {
  const file = getDefaultsPath();
  const unusable = (why: string) => ({
    store: {},
    problem: `The saved defaults in ${file} ${why}. They are not applied and the file is left as it is: correct it or delete it.`,
  });
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === 'ENOENT'
      ? { store: {} }
      : unusable(`cannot be opened (${code})`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return unusable('are not valid JSON');
  }
  return isDefaultsEntry(parsed)
    ? { store: parsed as DefaultsStore }
    : unusable('are not a JSON object');
}

/** Reads the store; missing or unusable file = empty store. */
export function readDefaultsStore(): DefaultsStore {
  return readDefaultsFile().store;
}

/** What this run has already said, so that it says each thing once. */
const warned = new Set<string>();

/** Says a problem of the store on stderr. No Console: this module loads without frodo-lib. */
function warn(sentence: string): void {
  if (warned.has(sentence)) return;
  warned.add(sentence);
  process.stderr.write(`${sentence}\n`);
}

/** The store to change and write back; throws when the file cannot be used, so that it is never written over. */
function readStoreToWrite(): DefaultsStore {
  const { store, problem } = readDefaultsFile();
  if (problem) throw new Error(problem);
  return store;
}

/** Writes the store (creating ~/.frodo as needed). */
export function writeDefaultsStore(store: DefaultsStore): void {
  const file = getDefaultsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(store, null, 2));
}

/**
 * The `frodo x y z` path of the command (root name + ancestors + this) --
 * the store's key. Matches CommandPreview's commandPath; duplicated here
 * to keep this module free of the preview graph (the store must load in
 * tests that mock frodo-lib wholesale, same constraint as the other
 * zero-import modules in this directory).
 */
export function commandStoreKey(command: Command): string {
  const names: string[] = [];
  for (
    let cursor: Command | undefined = command;
    cursor;
    cursor = cursor.parent
  ) {
    names.unshift(cursor.name());
  }
  return names.join(' ');
}

/** The persisted defaults for one command (empty when none). */
export function readCommandDefaults(command: Command): CommandDefaults {
  const { store, problem } = readDefaultsFile();
  if (problem) warn(problem);
  const key = commandStoreKey(command);
  if (!Object.hasOwn(store, key)) return {};
  const entry = store[key];
  if (isDefaultsEntry(entry)) return entry;
  warn(
    `The entry '${key}' in ${getDefaultsPath()} is not a set of options and is ignored.`
  );
  return {};
}

/**
 * Merges `values` into the command's persisted defaults (a partial
 * save: only the options committed this session change). Returns the
 * attribute names that were written: a secret, an option that is never saved,
 * a confirmation bypass (CONFIRMATION_BYPASS_ATTRIBUTES) and an option with a
 * tenant effect (TENANT_EFFECT_ATTRIBUTES) are left out whatever the editor
 * committed, and nothing is written when none is left.
 */
export function saveCommandDefaults(
  command: Command,
  values: CommandDefaults
): string[] {
  const withheld = new Set(
    command.options
      .filter((o) => isSecretOption(o) || isNeverSavedOption(o))
      .map((o) => o.attributeName())
  );
  const safe = Object.fromEntries(
    Object.entries(values).filter(
      ([name]) => !withheld.has(name) && !isDecidedAtTheRunAttribute(name)
    )
  );
  if (Object.keys(safe).length === 0) return [];
  const { store, problem } = readDefaultsFile();
  if (problem) {
    warn(problem);
    return [];
  }
  const key = commandStoreKey(command);
  const previous = Object.hasOwn(store, key) ? store[key] : undefined;
  store[key] = { ...(isDefaultsEntry(previous) ? previous : {}), ...safe };
  writeDefaultsStore(store);
  return Object.keys(safe);
}

/** Drops one command's defaults entirely (frodo settings defaults --clear). */
export function clearCommandDefaults(command: Command): void {
  const store = readStoreToWrite();
  delete store[commandStoreKey(command)];
  writeDefaultsStore(store);
}

/**
 * Drops one command's defaults by its verbatim store path -- the
 * `frodo settings defaults --clear <path>` form. Path-keyed (not
 * Command-keyed) on purpose: clearing must work even when the command's
 * option set changed since the save.
 */
export function clearDefaultsByPath(commandPath: string): void {
  const store = readStoreToWrite();
  delete store[commandPath];
  writeDefaultsStore(store);
}

/**
 * The persisted values that still make sense for this command: keys the
 * command actually declares as options (the store outlives code -- a
 * removed or renamed option's stale entry is skipped, not applied; neither
 * is a secret, an option that is never saved, a confirmation bypass or an
 * option with a tenant effect). Returns attributeName -> value.
 */
export function applicableCommandDefaults(command: Command): CommandDefaults {
  const persisted = readCommandDefaults(command);
  const known = new Set(
    command.options
      .filter(
        (option) => !isSecretOption(option) && !isNeverSavedOption(option)
      )
      .map((option) => option.attributeName())
  );
  // A confirmation bypass and an option with a tenant effect are skipped on
  // READ as well: one that an earlier version saved stays in the file, and is
  // never applied.
  return Object.fromEntries(
    Object.entries(persisted).filter(
      ([name]) => known.has(name) && !isDecidedAtTheRunAttribute(name)
    )
  );
}

/**
 * Whether `option` may take a persisted default this invocation: it has
 * NO value from flag or env. Commander source semantics: an untouched
 * option with a built-in default reads (value, 'default'); one without
 * any default reads (undefined, undefined). Both mean "the user did not
 * provide anything" -- the persisted default may fill the gap. Anything
 * else ('cli', 'env', 'config'...) means the user (or this pass) already
 * authored a value -- the persisted default must NOT override it.
 */
export function optionMissingUserValue(
  command: Command,
  option: Option
): boolean {
  const source = command.getOptionValueSource(option.attributeName());
  return source === undefined || source === 'default';
}
