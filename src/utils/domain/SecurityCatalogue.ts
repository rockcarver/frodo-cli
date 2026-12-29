/**
 * The security catalogue of a command line: the checks that come with frodo, plus the layers, the policy, the
 * profile and the configuration of the working directory and of the command line. The `frodo security` operations
 * (SecurityOps, SecurityProfileOps) and the pickers of the check and profile ids (EntityPickFamilies) read it here,
 * so that a picker offers what the command loads.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import {
  frodo,
  FrodoError,
  type SecurityCatalogueInput,
  type SecurityProfile,
  type SecurityProfileInput,
  type SecurityVersions,
} from '@rockcarver/frodo-lib';
import packageJson from '../../../package.json' with { type: 'json' };

const { getFilePath } = frodo.utils;

export const SecurityDirectory = '.frodo/security-scan';
const DefaultConfigFile = `${SecurityDirectory}/config.json`;
const DefaultLayerDirectory = `${SecurityDirectory}/layers`;
/** The folder of the profiles of a person, each of which is named by the id that its file gives it. */
export const SecurityProfileDirectory = `${SecurityDirectory}/profiles`;
/** The profile that is in force when nothing names one. */
export const DefaultSecurityProfileId = 'nist';

/** What of the options of a command decides which catalogue it loads. */
export interface SecurityCatalogueOptions {
  policy?: string;
  catalogue?: string[];
  allowCustomAutomatic?: boolean;
  customLayerWarning?: boolean;
  config?: string;
  /** The profile of `--profile`: the id of a profile, or the path of a profile file. */
  profile?: string;
  /** Test seam for unreleased catalogue version gates. */
  versions?: SecurityVersions;
}

interface LocalConfiguration {
  customLayerWarnings?: boolean;
  allowCustomAutomatic?: boolean;
  /** The id or the path of the profile that is in force when `--profile` names none. */
  profile?: unknown;
}

/**
 * Reads a JSON file of the working directory. A byte order mark at the start of the text (an editor
 * on Windows puts one there) is not part of the JSON.
 * @param file the file, relative to the working directory or absolute
 * @returns the parsed JSON
 * @throws {FrodoError} if the file cannot be read or is not JSON; the message names the file
 */
export function readJson<T>(file: string): T {
  const path = getFilePath(file, false);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new FrodoError(`Error reading file ${path}`, error);
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) as T;
  } catch (error) {
    throw new FrodoError(`Error parsing JSON from ${path}`, error);
  }
}

export function pathExists(file: string): boolean {
  return existsSync(getFilePath(file, false));
}

export function runtimeVersions(options: SecurityCatalogueOptions) {
  if (options.versions)
    return { ...options.versions, cli: packageJson.version };
  const versions = frodo.security.checks.status().versions;
  if (!versions) throw new Error('Unable to determine frodo-lib version');
  return { ...versions, cli: packageJson.version };
}

/** The names of the JSON files of a folder of the working directory, in their order; none when there is no folder. */
function jsonFilesOf(folder: string): string[] {
  if (!pathExists(folder)) return [];
  return readdirSync(getFilePath(folder, false), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => `${folder}/${entry.name}`)
    .sort();
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A file of the profiles folder, as far as it can be read. */
export interface LocalProfileFile {
  file: string;
  /** What the file holds, when it holds a JSON object. */
  document?: SecurityProfile;
  /** The id that the document gives itself, when it gives one. */
  id?: string;
  /** Why the file holds no profile document. */
  error?: string;
}

/**
 * Reads a file that is meant to hold a profile. Whether the profile can be used is for the library to say.
 * @param file the file, relative to the working directory or absolute
 * @returns the document
 * @throws {FrodoError} if the file cannot be read, is not JSON or holds no JSON object (the library would take a text
 * for the id of a bundled profile)
 */
export function readProfileDocument(file: string): SecurityProfile {
  const document = readJson<unknown>(file);
  if (!isObject(document))
    throw new FrodoError(
      `${file} is not a security profile: it holds no JSON object`
    );
  return document as unknown as SecurityProfile;
}

/**
 * Reads a policy file. A file that holds `null` would pass for no policy and run on the defaults without a word, so
 * what is no JSON object is refused.
 * @param file the file, relative to the working directory or absolute
 * @returns the values of the file
 * @throws {FrodoError} if the file cannot be read, is not JSON or holds no JSON object
 */
function readPolicyDocument(file: string): Record<string, unknown> {
  const document = readJson<unknown>(file);
  if (!isObject(document))
    throw new FrodoError(
      `${file} is not a security policy: it holds no JSON object`
    );
  return document;
}

/** The files of the profiles folder. */
export function localProfileFiles(): LocalProfileFile[] {
  return jsonFilesOf(SecurityProfileDirectory).map((file) => {
    try {
      const document = readProfileDocument(file);
      const id = Object.hasOwn(document, 'profile')
        ? document.profile
        : undefined;
      return { file, document, ...(typeof id === 'string' ? { id } : {}) };
    } catch (error) {
      return { file, error: (error as Error).message };
    }
  });
}

/** The profiles that come with frodo. */
export function bundledProfiles(
  options: SecurityCatalogueOptions
): SecurityProfile[] {
  return frodo.security.checks.load({ versions: runtimeVersions(options) })
    .profiles;
}

/**
 * What the library is given for a profile that a person named: the id of a bundled profile as it is, the document of
 * the file of the profiles folder that has that id, or the document of the file of that name. A name that is none of
 * these is refused: a profile is never left out, which would lower risks without a word.
 * @param value the id or the path
 * @param options the options of the command
 * @returns the id or the document
 * @throws {FrodoError} if the value names no profile, or names one that more than one file holds
 */
export function securityProfileInput(
  value: string,
  options: SecurityCatalogueOptions
): SecurityProfileInput {
  const bundled = bundledProfiles(options).map((profile) => profile.profile);
  if (bundled.includes(value)) return value;
  const files = localProfileFiles();
  const named = files.filter((entry) => entry.id === value);
  if (named.length > 1)
    throw new FrodoError(
      `More than one file holds the security profile ${value}: ${named.map((entry) => entry.file).join(', ')}`
    );
  if (named.length) return named[0].document;
  if (value && pathExists(value)) return readProfileDocument(value);
  const unreadable = files
    .filter((entry) => entry.error)
    .map((entry) => entry.error);
  throw new FrodoError(
    `Unknown security profile ${JSON.stringify(value)}: name a bundled profile (${bundled.join(', ')}), the id of a profile in ${SecurityProfileDirectory}, or a profile file${unreadable.length ? `. Not readable: ${unreadable.join('; ')}` : ''}`
  );
}

function localConfiguration(
  options: SecurityCatalogueOptions
): LocalConfiguration {
  const configFile = options.config ?? DefaultConfigFile;
  return pathExists(configFile) ? readJson<LocalConfiguration>(configFile) : {};
}

/**
 * The profile that a run is told to use: `--profile`, else the `profile` of the configuration.
 * @param options the options of the command
 * @returns the id or path, or undefined when nothing names one (the default of the library then)
 * @throws {FrodoError} if the configuration names a profile that is no text
 */
export function namedProfile(
  options: SecurityCatalogueOptions
): string | undefined {
  if (options.profile !== undefined) return options.profile;
  const config = localConfiguration(options);
  if (!isObject(config) || !Object.hasOwn(config, 'profile')) return undefined;
  const { profile } = config;
  if (typeof profile !== 'string' || !profile.trim())
    throw new FrodoError(
      `The "profile" of ${options.config ?? DefaultConfigFile} must be the id of a profile or the path of a profile file`
    );
  return profile;
}

/**
 * The local files of a run.
 * @param options the options of the command
 * @param settings `withProfile`: false for a command that names its profiles itself, so that a profile that cannot be
 * used does not stop it
 */
export function localOptions(
  options: SecurityCatalogueOptions,
  { withProfile = true }: { withProfile?: boolean } = {}
): {
  layers: SecurityCatalogueInput[];
  policy?: Record<string, unknown>;
  /** The file that `policy` was read from. */
  policyFile?: string;
  profile?: SecurityProfileInput;
  allowCustomAutomatic: boolean;
  customLayerWarnings: boolean;
} {
  const config = localConfiguration(options);
  const profile = withProfile ? namedProfile(options) : undefined;
  const defaultPolicy = `${SecurityDirectory}/policy.json`;
  const policyFile =
    options.policy ?? (pathExists(defaultPolicy) ? defaultPolicy : undefined);
  return {
    layers: [
      ...jsonFilesOf(DefaultLayerDirectory),
      ...(options.catalogue ?? []),
    ].map((file) => readJson<SecurityCatalogueInput>(file)),
    policy: policyFile ? readPolicyDocument(policyFile) : undefined,
    policyFile,
    profile:
      profile === undefined
        ? undefined
        : securityProfileInput(profile, options),
    allowCustomAutomatic:
      options.allowCustomAutomatic || config.allowCustomAutomatic === true,
    customLayerWarnings:
      options.customLayerWarning !== false &&
      config.customLayerWarnings !== false,
  };
}

export type LocalOptions = ReturnType<typeof localOptions>;

/**
 * The checks of the catalogue of a command line.
 * @param options the options of the command
 * @returns the loaded catalogue, whether the warnings about layers of the user's own are shown, and the local files
 * @throws {FrodoError} if a file of the catalogue cannot be read
 */
export function loadSecurityChecks(options: SecurityCatalogueOptions) {
  const local = localOptions(options);
  return {
    loaded: frodo.security.checks.load({
      layers: local.layers,
      policy: local.policy,
      profile: local.profile,
      allowCustomAutomatic: local.allowCustomAutomatic,
      versions: runtimeVersions(options),
    }),
    customLayerWarnings: local.customLayerWarnings,
    local,
  };
}
