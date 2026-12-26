/**
 * The security catalogue of a command line: the checks that come with frodo, plus the layers, the policy and the
 * configuration of the working directory and of the command line. The `frodo security` operations (SecurityOps)
 * and the picker of the check id (EntityPickFamilies) read it here, so that the picker offers what the command
 * loads.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import {
  frodo,
  FrodoError,
  type SecurityCatalogueInput,
  type SecurityVersions,
} from '@rockcarver/frodo-lib';
import packageJson from '../../../package.json' with { type: 'json' };

const { getFilePath } = frodo.utils;

export const SecurityDirectory = '.frodo/security-scan';
const DefaultConfigFile = `${SecurityDirectory}/config.json`;
const DefaultLayerDirectory = `${SecurityDirectory}/layers`;

/** What of the options of a command decides which catalogue it loads. */
export interface SecurityCatalogueOptions {
  policy?: string;
  catalogue?: string[];
  allowCustomAutomatic?: boolean;
  customLayerWarning?: boolean;
  config?: string;
  /** Test seam for unreleased catalogue version gates. */
  versions?: SecurityVersions;
}

interface LocalConfiguration {
  customLayerWarnings?: boolean;
  allowCustomAutomatic?: boolean;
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

export function localOptions(options: SecurityCatalogueOptions): {
  layers: SecurityCatalogueInput[];
  policy?: Record<string, unknown>;
  allowCustomAutomatic: boolean;
  customLayerWarnings: boolean;
} {
  const configFile = options.config ?? DefaultConfigFile;
  const config = pathExists(configFile)
    ? readJson<LocalConfiguration>(configFile)
    : {};
  const defaultPolicy = `${SecurityDirectory}/policy.json`;
  const policyFile =
    options.policy ?? (pathExists(defaultPolicy) ? defaultPolicy : undefined);
  const defaultLayers = pathExists(DefaultLayerDirectory)
    ? readdirSync(getFilePath(DefaultLayerDirectory, false), {
        withFileTypes: true,
      })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
        .map((entry) => `${DefaultLayerDirectory}/${entry.name}`)
        .sort()
    : [];
  return {
    layers: [...defaultLayers, ...(options.catalogue ?? [])].map((file) =>
      readJson<SecurityCatalogueInput>(file)
    ),
    policy: policyFile ? readJson(policyFile) : undefined,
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
 * @returns the loaded catalogue, and whether the warnings about layers of the user's own are shown
 * @throws {FrodoError} if a file of the catalogue cannot be read
 */
export function loadSecurityChecks(options: SecurityCatalogueOptions) {
  const local = localOptions(options);
  return {
    loaded: frodo.security.checks.load({
      layers: local.layers,
      policy: local.policy,
      allowCustomAutomatic: local.allowCustomAutomatic,
      versions: runtimeVersions(options),
    }),
    customLayerWarnings: local.customLayerWarnings,
  };
}
