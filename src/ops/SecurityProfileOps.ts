/**
 * The work of `frodo security profile list` and `frodo security profile describe`: the profiles that come with frodo,
 * those of the profiles folder of the working directory and, when the configuration names a file of its own, that one.
 * Nothing is read from a tenant. Whether a profile can be used, and what it takes away against `nist`, is asked of the
 * library.
 */

import { resolve } from 'node:path';
import {
  frodo,
  FrodoError,
  type SecurityProfile,
  type SecurityProfileInForce,
  type SecurityProfileInput,
} from '@rockcarver/frodo-lib';
import {
  bundledProfiles,
  DefaultSecurityProfileId,
  localOptions,
  localProfileFiles,
  namedProfile,
  pathExists,
  readProfileDocument,
  runtimeVersions,
  type SecurityCatalogueOptions,
} from '../utils/domain/SecurityCatalogue';
import {
  createTable,
  printDocument,
  printError,
  printMessage,
} from '../utils/terminal/Console';
import {
  neutralise,
  type DocumentPart,
} from '../utils/terminal/PropertyLayout';

const { getFilePath } = frodo.utils;

export interface SecurityProfileOptions extends SecurityCatalogueOptions {
  json?: boolean;
  /** `-l, --long`: the list prints its table, not only the ids. */
  long?: boolean;
}

/** A profile as the two commands show it. */
export interface SecurityProfileEntry {
  /** Absent for a file that gives no id. */
  id?: string;
  origin: 'frodo' | 'custom';
  file?: string;
  document?: SecurityProfile;
  /** Whether a run without `--profile` uses it. */
  inForce: boolean;
  /** Why it cannot be used. */
  problem?: string;
  /** What the library says of it, when it can be used. */
  resolved?: SecurityProfileInForce;
}

/** The names of the schedules that a check may follow, in the order of the library. */
const SCHEDULE_NAMES = ['transport', 'signatures', 'encryption'] as const;

const idOf = (document: SecurityProfile): string | undefined =>
  Object.hasOwn(document, 'profile') && typeof document.profile === 'string'
    ? document.profile
    : undefined;

const samePlace = (one: string, other: string): boolean =>
  resolve(getFilePath(one, false)) === resolve(getFilePath(other, false));

/**
 * Every profile that there is, each asked of the library whether it can be used.
 * @param options the options of the command
 * @param onPolicyProblem told why the policy file cannot be used, once: that is no problem of a profile, and the
 * profiles are then asked without it
 * @returns the bundled profiles, then those of the profiles folder, then a file that the configuration names outside it
 */
export function securityProfileEntries(
  options: SecurityProfileOptions,
  onPolicyProblem: (problem: string) => void
): SecurityProfileEntry[] {
  const local = localOptions(options, { withProfile: false });
  const entries: SecurityProfileEntry[] = bundledProfiles(options).map(
    (document) => ({
      id: document.profile,
      origin: 'frodo',
      document,
      inForce: false,
    })
  );
  const files = localProfileFiles();
  for (const file of files)
    entries.push({
      ...(file.id === undefined ? {} : { id: file.id }),
      origin: 'custom',
      file: file.file,
      ...(file.document ? { document: file.document } : {}),
      ...(file.error ? { problem: file.error } : {}),
      inForce: false,
    });
  for (const entry of entries) {
    if (
      entry.origin === 'custom' &&
      entry.id !== undefined &&
      files.filter((file) => file.id === entry.id).length > 1
    )
      entry.problem =
        'More than one file of the folder holds a profile of this id';
  }

  const named = namedProfile(options) ?? DefaultSecurityProfileId;
  let inForce =
    entries.find((entry) => entry.id === named) ??
    entries.find((entry) => entry.file && samePlace(entry.file, named));
  if (!inForce && pathExists(named)) {
    try {
      const document = readProfileDocument(named);
      const id = idOf(document);
      inForce = {
        ...(id === undefined ? {} : { id }),
        origin: 'custom',
        file: named,
        document,
        inForce: false,
      };
    } catch (error) {
      inForce = {
        origin: 'custom',
        file: named,
        problem: (error as Error).message,
        inForce: false,
      };
    }
    entries.push(inForce);
  }
  if (inForce) inForce.inForce = true;
  else
    printMessage(
      `WARNING the profile in force, ${neutralise(named)}, is not found`,
      'warn'
    );

  const resolved = (
    policy: Record<string, unknown> | undefined,
    profile?: SecurityProfileInput
  ) =>
    frodo.security.checks.status({
      layers: local.layers,
      policy,
      profile,
      versions: runtimeVersions(options),
    }).profile;
  let { policy } = local;
  if (policy) {
    try {
      // under the default profile, which can always be used: what is refused here is the policy
      resolved(policy);
    } catch (error) {
      onPolicyProblem(
        `the policy file ${local.policyFile} cannot be used: ${(error as Error).message}`
      );
      policy = undefined;
    }
  }
  for (const entry of entries) {
    if (entry.problem || !entry.document) continue;
    try {
      entry.resolved = resolved(
        policy,
        (entry.origin === 'frodo'
          ? entry.id
          : entry.document) as SecurityProfileInput
      );
    } catch (error) {
      entry.problem = (error as Error).message;
    }
  }
  return entries;
}

/** The members of a profile that `--json` prints: its document, and where it comes from. */
function profileJson(entry: SecurityProfileEntry): Record<string, unknown> {
  return {
    ...entry.document,
    origin: entry.origin,
    ...(entry.file ? { file: entry.file } : {}),
    inForce: entry.inForce,
    ...(entry.problem ? { problem: entry.problem } : {}),
  };
}

const text = (value: unknown): string =>
  typeof value === 'string' && value ? neutralise(value) : '-';

/** The profile that a custom profile changes, which is `nist` when it names none. */
const extendedId = (document: SecurityProfile | undefined): string =>
  document?.extends ?? DefaultSecurityProfileId;

/** `frodo security profile list`. */
export async function listSecurityProfiles(
  options: SecurityProfileOptions
): Promise<boolean> {
  try {
    const entries = securityProfileEntries(options, (problem) =>
      printMessage(`WARNING ${neutralise(problem)}`, 'warn')
    );
    for (const entry of entries.filter((entry) => entry.problem))
      printMessage(
        `WARNING profile ${text(entry.id?.trim() || entry.file)} cannot be used: ${neutralise(entry.problem)}`,
        'warn'
      );
    if (options.json) {
      printMessage(JSON.stringify(entries.map(profileJson), null, 2), 'data');
      return true;
    }
    if (!options.long) {
      // each id once; a file without an id names no profile, and the warning above names the file
      const ids = entries.map((entry) => neutralise(entry.id ?? '').trim());
      for (const id of new Set(ids.filter(Boolean))) printMessage(id, 'data');
      return true;
    }
    const files = entries.some((entry) => entry.file);
    const table = createTable([
      'Id',
      'Title',
      'Origin',
      'Extends',
      'In force',
      ...(files ? ['File'] : []),
    ]);
    for (const entry of entries)
      table.push([
        text(entry.id),
        text(entry.document?.title),
        entry.origin,
        entry.origin === 'custom' ? text(extendedId(entry.document)) : '-',
        entry.inForce ? 'yes' : '',
        ...(files ? [entry.file ? neutralise(entry.file) : '-'] : []),
      ]);
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error, 'Error listing security profiles');
    return false;
  }
}

/** The steps of one schedule as one line: `info, medium from 2031-01-01`. */
function stepsText(
  steps: NonNullable<SecurityProfile['schedules']>['signatures']
): string {
  return (steps ?? [])
    .map((step) => (step.from ? `${step.risk} from ${step.from}` : step.risk))
    .join(', ');
}

/** The values of a policy, one line for each: `crypto.minRsaBits: 3072`. */
function policyItems(value: unknown, path = ''): string[] {
  if (value && typeof value === 'object' && !Array.isArray(value))
    return Object.entries(value).flatMap(([key, member]) =>
      policyItems(member, path ? `${path}.${key}` : key)
    );
  return [
    `${path}: ${Array.isArray(value) ? value.join(', ') : String(value)}`,
  ];
}

/** The document of a profile. */
function profileParts(
  entry: SecurityProfileEntry,
  bundled: SecurityProfile[]
): DocumentPart[] {
  const document = entry.document;
  const custom = entry.origin === 'custom';
  const rows: Array<[string, unknown]> = [
    ['Profile', entry.id],
    [
      'Definition',
      custom ? 'Custom (customer-provided)' : 'Bundled with Frodo',
    ],
  ];
  if (entry.file) rows.push(['File', entry.file]);
  if (custom) rows.push(['Extends', extendedId(document)]);
  rows.push(['In force', entry.inForce ? 'yes' : 'no']);
  if (document.basis) rows.push(['Basis', document.basis]);
  if (document.requires?.lib)
    rows.push(['Requires', `frodo-lib >= ${document.requires.lib}`]);
  if (document.requires?.cli)
    rows.push(['Requires', `frodo-cli >= ${document.requires.cli}`]);

  // a custom profile replaces the schedules of the one that it extends, name by name
  const base = custom
    ? bundled.find((profile) => profile.profile === extendedId(document))
    : undefined;
  const schedules = SCHEDULE_NAMES.map((name): [string, unknown] => {
    const own = document.schedules?.[name];
    return [
      name,
      own || !base
        ? stepsText(own)
        : `${stepsText(base.schedules?.[name])} (from ${base.profile})`,
    ];
  });

  const parts: DocumentPart[] = [
    { heading: document.title },
    { section: '', rows },
    { section: 'Schedules', rows: schedules },
  ];
  const items = (section: string, lines: string[]) => {
    if (lines.length) parts.push({ section, items: lines });
  };
  items(
    'Fixed risks',
    Object.entries(document.risk ?? {}).map(
      ([check, risk]) => `${check}: ${risk}`
    )
  );
  items(
    'Selection',
    (
      [
        ['Families', document.select?.families],
        ['Checks', document.select?.checks],
        ['Excluded', document.select?.exclude],
      ] as const
    )
      .filter(([, values]) => values)
      .map(([label, values]) => `${label}: ${values.join(', ')}`)
  );
  items('Policy', document.policy ? policyItems(document.policy) : []);
  items('Checks not run', entry.resolved.notRun);
  items(
    'Lower than nist',
    entry.resolved.lowered.map(
      (lower) =>
        `${lower.check}: ${lower.risk} on ${lower.on}, where nist gives ${lower.nist}`
    )
  );
  return parts;
}

/** `frodo security profile describe`. */
export async function describeSecurityProfile(
  id: string,
  options: SecurityProfileOptions
): Promise<boolean> {
  try {
    let policyProblem: string | undefined;
    const entries = securityProfileEntries(options, (problem) => {
      policyProblem = problem;
    });
    const entry = entries.find((entry) => entry.id === id);
    if (!entry) {
      printMessage(`Unknown security profile: ${neutralise(id)}`, 'error');
      return false;
    }
    const problem = entry.problem ?? policyProblem;
    if (problem) throw new FrodoError(problem);
    if (options.json)
      printMessage(
        JSON.stringify(
          {
            ...profileJson(entry),
            sha256: entry.resolved.sha256,
            lowered: entry.resolved.lowered,
            notRun: entry.resolved.notRun,
          },
          null,
          2
        ),
        'data'
      );
    else
      printDocument(profileParts(entry, bundledProfiles(options)), {
        maxDepth: 0,
      });
    return true;
  } catch (error) {
    printError(error, `Error describing security profile ${neutralise(id)}`);
    return false;
  }
}
