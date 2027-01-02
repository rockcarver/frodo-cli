import { basename, dirname } from 'node:path';
import {
  frodo,
  FrodoError,
  state,
  type ScanSecurityOptions,
  type SecurityBaseline,
  type SecurityCatalogueInput,
  type SecurityCheck,
  type SecurityChecksValidationResult,
  type SecurityComparedFinding,
  type SecurityComparisonStatus,
  type SecurityComponent,
  type SecurityDocumentation,
  type SecurityFinding,
  type SecurityMitigation,
  type SecurityMitigationEntry,
  type SecurityMitigationPlan,
  type SecurityProfile,
  type SecurityProfileInForce,
  type SecurityResolvedWrite,
  type SecurityRisk,
  type SecurityRiskStep,
  type SecurityScanReport,
  type SecuritySourceReader,
  type SecuritySubjectListers,
} from '@rockcarver/frodo-lib';
import sanitizeFilename from 'sanitize-filename';
import { sessionAdviceLine } from '../utils/AccessProfileText';
import { causeOf } from '../utils/advice/ErrorCause';
import { fsFileSetWriter } from '../utils/configtree/FsFileSetWriter';
import { removeUserInfo } from '../utils/connection/HostUserInfo';
import {
  normalizedHost,
  sameHost,
  savedConnectionProfiles,
} from '../utils/connection/SavedProfiles';
import {
  bundledProfiles,
  DefaultSecurityProfileId,
  loadSecurityChecks,
  localOptions,
  pathExists,
  readJson,
  runtimeVersions,
  SecurityDirectory,
  type LocalOptions,
  type SecurityCatalogueOptions,
} from '../utils/domain/SecurityCatalogue';
import { terminalProgress } from '../utils/operation/TerminalProgress';
import { ALLOW_FAILURES_OPTION, OperationRun } from '../utils/OperationRun';
import { printable, shownName } from '../utils/PlainName';
import c from '../utils/terminal/ColorTheme';
import {
  createTable,
  printDocument,
  printError,
  printMessage,
  verboseMessage,
} from '../utils/terminal/Console';
import {
  displayWidth,
  neutralise,
  wrapToWidth,
  type DocumentPart,
  type Paint,
} from '../utils/terminal/PropertyLayout';
import { wrapText } from '../utils/TextLayout';

const { getFilePath } = frodo.utils;
const { DEFAULT_REALM_KEY } = frodo.utils.constants;

export interface SecurityOptions extends SecurityCatalogueOptions {
  json?: boolean;
  baseline?: string;
  checks?: string[];
  families?: string[];
  findingId?: string;
  /** The host as the command line gave it, for a command that is printed to be typed. */
  connection?: string;
  failOn?: SecurityRisk;
  risk?: SecurityRisk;
  strictCatalogue?: boolean;
  prune?: boolean;
  check?: string;
  reason?: string;
  owner?: string;
  expires?: string;
  readSource?: SecuritySourceReader;
  /** Test seam: the lists of the subjects that `describe` searches, as `readSource` stands for what is read of them. */
  listers?: SecuritySubjectListers;
  /** Test seam for host-independent multi-realm composition. */
  readRealms?: () => Promise<{ name: string; parentPath: string | null }[]>;
  /** The realm to look at. Without one (or with the default that stands for none), every realm is. */
  realm?: string;
  skipped?: boolean;
  /** `-l, --long`: a list command prints its table, not only the ids. */
  long?: boolean;
  allowFailures?: boolean;
  references?: boolean;
  /** The day of `--as-of`: the risks and the acceptances are read as they are then, and nothing is written. */
  asOf?: string;
  /** `--realm-only`: what belongs to no realm is left out of the run. */
  realmOnly?: boolean;
  /** `--include-none-realm`: a write for a named realm also writes what belongs to no realm. */
  includeNoneRealm?: boolean;
}

/** The realm that the command was told to look at, or undefined when it was not told one: every realm then. */
export function namedRealm(options: SecurityOptions): string | undefined {
  return options.realm && options.realm !== DEFAULT_REALM_KEY
    ? options.realm
    : undefined;
}

export function scanArguments(
  local: LocalOptions,
  options: SecurityOptions,
  realm: string
): ScanSecurityOptions {
  return {
    realm,
    layers: local.layers,
    policy: local.policy,
    profile: local.profile,
    asOf: options.asOf,
    checks: options.checks,
    families: options.families,
    readSource: options.readSource,
    versions: runtimeVersions(options),
  };
}

/**
 * The part of a name that says which environment a baseline file belongs to: the connection alias,
 * else the host of the connection (without scheme, with the port and the path), else `default`.
 * The name is safe as a file name: nothing in it leaves the folder.
 * @param alias the alias of the connection profile, if the run used one
 * @param host the host of the connection
 * @returns the name, without the extension
 */
export function baselineName(
  alias: string | undefined,
  host: string | undefined
) {
  let fromHost: string | undefined;
  if (host) {
    try {
      const url = new URL(host);
      fromHost = `${url.host}${url.pathname}`;
    } catch {
      fromHost = host;
    }
    fromHost = fromHost.replace(/\/+$/, '').replace(/[/:]/g, '-');
  }
  return sanitizeFilename(alias || fromHost || 'default') || 'default';
}

/**
 * The alias of the connection of this run: the alias that was set in this process, else the alias of the saved
 * connection profile that the host of the run belongs to. A command is given a profile by its alias or by a
 * part of its host, and the library loads it without telling the alias, so the saved profiles are asked.
 * @returns the alias, or undefined when the run has none (a host that is no saved profile, or a profile without alias)
 */
export function connectionAlias(): string | undefined {
  const alias = state.getAlias();
  if (alias) return alias;
  const host = state.getHost();
  return host ? aliasOfHost(host) : undefined;
}

/** The alias of the saved connection profile of a host, whatever its case and a trailing slash. */
export function aliasOfHost(host: string): string | undefined {
  return savedConnectionProfiles().find(
    (profile) => profile.alias && sameHost(profile.host, host)
  )?.alias;
}

/**
 * The journal file of `security mitigate` when `-f` names none: next to the baseline of the connection.
 * @param alias the alias of the connection profile, if the connection has one
 * @param host the host of the connection
 */
export function journalFileName(
  alias: string | undefined,
  host: string | undefined
): string {
  return `${SecurityDirectory}/${baselineName(alias, host)}.journal.json`;
}

function baselineFile(options: SecurityOptions): string {
  if (options.baseline) return options.baseline;
  return `${SecurityDirectory}/${baselineName(connectionAlias(), state.getHost())}.baseline.json`;
}

export interface LoadedBaseline {
  file: string;
  data: SecurityBaseline;
}

function isBaseline(value: unknown): value is SecurityBaseline {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return false;
  const { schema, findings } = value as Record<string, unknown>;
  return (
    schema === 1 &&
    typeof findings === 'object' &&
    findings !== null &&
    !Array.isArray(findings)
  );
}

/**
 * A baseline that the library refuses: a record of it is damaged or was edited by hand. The input of the
 * command is at fault, not one realm, so the run ends before any realm is looked at, with exit code 2 (see
 * https://github.com/rockcarver/frodo-lib/blob/v5.0.0-71/SPEC-security.md, section 5).
 */
class UnusableBaselineError extends FrodoError {
  constructor(file: string, reason: unknown) {
    super(
      `Baseline file ${file} cannot be used: ${reason instanceof Error ? reason.message : String(reason)}`
    );
    this.name = 'UnusableBaselineError';
  }
}

/** The exit code of a command that ended on an error before it looked at a realm. */
function exitCodeOfError(error: unknown): 1 | 2 {
  return error instanceof UnusableBaselineError ? 2 : 1;
}

/**
 * Reads the baseline file once, so that a run works with one copy of it.
 * @param options the options of the command
 * @returns the file and its content, or null when there is no such file
 * @throws {FrodoError} if the file is not JSON or is not a security baseline
 * @throws {UnusableBaselineError} if the library refuses the baseline
 */
function readBaseline(options: SecurityOptions): LoadedBaseline | null {
  const file = baselineFile(options);
  if (!pathExists(file)) return null;
  const data = readJson<unknown>(file);
  if (!isBaseline(data))
    throw new FrodoError(`Baseline file ${file} is not a security baseline`);
  try {
    // the library checks the records of a baseline when it compares with it, and the same check here
    // refuses a damaged file once, before the first realm, instead of once for every realm
    frodo.security.baseline.compare([], { baseline: data });
  } catch (error) {
    throw new UnusableBaselineError(file, error);
  }
  return { file, data };
}

/**
 * Reads the baseline of a scan or a describe, which also run without one. A baseline that was named and
 * does not exist is said once, because a typo in a file name must not pass as a baseline in which
 * every finding is new.
 * @param options the options of the command
 * @returns the baseline, or null when there is none
 */
export function readBaselineIfAny(
  options: SecurityOptions
): LoadedBaseline | null {
  const loaded = readBaseline(options);
  if (!loaded && options.baseline)
    printMessage(
      `No baseline at ${options.baseline}: every finding is new`,
      'warn'
    );
  return loaded;
}

/**
 * Whether a baseline file may be compared with what this run scans. A baseline records the host and
 * the deployment type it was made for; the finding ids do not hold either, so the findings of one
 * tenant would count as known in another tenant's baseline. A file found by its derived name
 * (no `--baseline`) that belongs to another environment is refused. A file that was named is the
 * person's choice: the difference is a warning.
 * @param loaded the baseline
 * @param options the options of the command
 * @returns false after it printed why the run must not go on
 */
export function belongsToThisEnvironment(
  loaded: LoadedBaseline,
  options: SecurityOptions
): boolean {
  const recorded = loaded.data.environment as
    { host?: unknown; deployment?: unknown } | undefined;
  const host = state.getHost();
  const deployment = state.getDeploymentType();
  const otherHost =
    typeof recorded?.host === 'string' &&
    !!host &&
    normalizedHost(recorded.host) !== normalizedHost(host);
  const otherDeployment =
    typeof recorded?.deployment === 'string' &&
    !!deployment &&
    recorded.deployment !== deployment;
  if (!otherHost && !otherDeployment) return true;
  // a saved connection profile or a baseline of an earlier version may hold user information, which no message says
  const describe = (where: unknown, kind: unknown) =>
    `${typeof where === 'string' ? removeUserInfo(where) : 'an unknown host'} (${typeof kind === 'string' ? kind : 'unknown deployment type'})`;
  const was = describe(recorded?.host, recorded?.deployment);
  const now = describe(host, deployment);
  if (options.baseline) {
    printMessage(
      `WARNING baseline ${loaded.file} was made for ${was}, not for ${now}; its records are compared anyway`,
      'warn'
    );
    return true;
  }
  printMessage(
    `Refusing to use baseline ${loaded.file}: it was made for ${was}, not for ${now}. Name a baseline file with --baseline to use it anyway.`,
    'error'
  );
  return false;
}

/**
 * Writes the baseline so that a crash never leaves half a file: the text goes to a temporary file in
 * the folder of the baseline, which is then renamed onto it (the writer of file sets does that).
 * @param baseline the baseline
 * @param options the options of the command
 * @returns the path of the file
 * @throws {FrodoError} if the file cannot be written
 */
async function saveBaseline(
  baseline: SecurityBaseline,
  options: SecurityOptions
): Promise<string> {
  const file = getFilePath(baselineFile(options), true);
  const result = await fsFileSetWriter(dirname(file)).write({
    files: [
      {
        path: basename(file),
        content: JSON.stringify(baseline, null, 2) + '\n',
      },
    ],
    ownedFolders: [],
  });
  if (result.failed.length) throw result.failed[0].error;
  return file;
}

/**
 * A value of a definition as text. An id comes from what a layer of a person declares: the library loads a check only
 * with a text, and this keeps any other value, an object with a member `toString` included, from ending a command.
 */
function valueText(value: unknown): string {
  try {
    return String(value);
  } catch {
    return JSON.stringify(value);
  }
}

function printCatalogueWarnings(
  catalogue: Pick<
    SecurityScanReport['catalogue'],
    'layers' | 'notLoaded' | 'problems'
  > &
    Partial<Pick<SecurityScanReport['catalogue'], 'disabled' | 'overridden'>>,
  customLayerWarnings: boolean
): void {
  if (customLayerWarnings) {
    for (const layer of catalogue.layers.filter(
      (layer) => layer.origin === 'custom'
    )) {
      printMessage(
        `WARNING custom layer ${layer.name} is in use; findings remain marked origin=custom`,
        'warn'
      );
    }
    for (const entry of catalogue.disabled ?? []) {
      printMessage(
        `WARNING check ${entry.id} is switched off by custom layer ${entry.layer}`,
        'warn'
      );
    }
    for (const entry of catalogue.overridden ?? []) {
      printMessage(
        `WARNING check ${entry.id} has its risk changed from ${entry.oldRisk} to ${entry.newRisk} by custom layer ${entry.layer}${entry.endsSchedule ? `; it no longer follows the dates of the schedule ${entry.endsSchedule}` : ''}`,
        'warn'
      );
    }
  }
  for (const entry of catalogue.notLoaded) {
    printMessage(
      `WARNING ${entry.scope} not loaded ${valueText(entry.id)}: ${entry.reason}`,
      'warn'
    );
  }
  for (const problem of catalogue.problems) {
    printMessage(`WARNING catalogue: ${problem}`, 'warn');
  }
}

/**
 * What the profile in force takes away, against the default profile: nothing is weakened silently.
 * @param profile the profile of the run
 * @param only the id of the one check that is asked about, when the output is about one
 */
function printProfileNotes(
  profile: SecurityProfileInForce,
  only?: string
): void {
  const asked = (id: string) => only === undefined || id === only;
  for (const entry of profile.lowered.filter((entry) => asked(entry.check)))
    printMessage(
      `WARNING profile ${profile.id} lowers check ${oneLine(valueText(entry.check))} to ${entry.risk} on ${entry.on}, where nist gives ${entry.nist}`,
      'warn'
    );
  const notRun = profile.notRun.filter(asked);
  if (notRun.length)
    printMessage(
      `WARNING profile ${profile.id} does not run: ${notRun.map((id) => oneLine(valueText(id))).join(', ')}`,
      'warn'
    );
}

/** One value of a policy: its path, the value and where it comes from. A list is one value. */
interface PolicyValue {
  path: string[];
  value: unknown;
  from: string;
}

/** The values that a policy holds, each with its path. */
function policyValues(
  policy: unknown,
  from: string,
  path: string[] = []
): PolicyValue[] {
  if (policy && typeof policy === 'object' && !Array.isArray(policy))
    return Object.entries(policy).flatMap(([key, value]) =>
      policyValues(value, from, [...path, key])
    );
  return path.length ? [{ path, value: policy, from }] : [];
}

/**
 * The policy values that the profile and the policy file of a run set, the value that counts for each path: the
 * policy file is applied on the profile, which is applied on the profile that it extends. A layer of the catalogue
 * holds no policy value.
 */
function setPolicyValues(
  options: SecurityOptions,
  local: LocalOptions
): PolicyValue[] {
  const bundled = bundledProfiles(options);
  const profile =
    typeof local.profile === 'string'
      ? bundled.find((entry) => entry.profile === local.profile)
      : local.profile;
  const extended =
    typeof local.profile === 'string'
      ? undefined
      : bundled.find(
          (entry) =>
            entry.profile === (profile?.extends ?? DefaultSecurityProfileId)
        );
  const from = `profile ${profile?.profile}`;
  const values = new Map<string, PolicyValue>();
  for (const value of [
    ...policyValues(extended?.policy, from),
    ...policyValues(profile?.policy, from),
    ...policyValues(local.policy, `the policy file ${local.policyFile}`),
  ])
    values.set(JSON.stringify(value.path), value);
  return [...values.values()];
}

/**
 * The digest of the shipped policy with these values alone. A scan of no check reads nothing, and the baseline that it
 * returns holds the digest of its merged policy.
 */
async function digestOfPolicy(
  options: SecurityOptions,
  policy?: Record<string, unknown>
): Promise<unknown> {
  const report = await frodo.security.scan({
    policy,
    checks: [],
    versions: runtimeVersions(options),
  });
  return report.nextBaseline?.policySha256;
}

/** A policy value as a warning names it. */
function policyValueText(value: unknown): string {
  if (Array.isArray(value) && !value.length) return 'an empty list';
  const text = Array.isArray(value)
    ? value.map((entry) => String(entry)).join(', ')
    : String(value);
  return shortened(oneLine(text), SUMMARY_TITLE_LENGTH).text;
}

/**
 * Every policy value that the profile or the policy file sets differently from the shipped default, each said once a
 * run: a threshold that is loosened drops findings, and nothing is weakened silently. Whether a value differs is what
 * the library says of it: the shipped policy with that value alone has another digest than the shipped one.
 */
async function printPolicyNotes(
  options: SecurityOptions,
  local: LocalOptions
): Promise<void> {
  const values = setPolicyValues(options, local);
  if (!values.length) return;
  const shipped = await digestOfPolicy(options);
  for (const { path, value, from } of values) {
    const alone = path.reduceRight<unknown>(
      (member, key) => ({ [key]: member }),
      value
    ) as Record<string, unknown>;
    let digest: unknown;
    try {
      digest = await digestOfPolicy(options, alone);
    } catch {
      // a key of a custom layer's own, which has no default; or a value that the run itself refuses
      continue;
    }
    if (digest !== shipped)
      printMessage(
        `WARNING ${oneLine(from)} sets policy ${oneLine(path.join('.'))} to ${policyValueText(value)}, which is not the default`,
        'warn'
      );
  }
}

/** The components of the platform, as a person reads them. Only `am` has realms. */
const COMPONENT_NAMES: Record<SecurityComponent, string> = {
  am: 'AM',
  idm: 'IDM',
  cloud: 'Cloud Environment',
};

/** What a run calls the findings and checks of the components that have no realm. */
const NO_REALM = 'no realm';

/** Whether a report is of what belongs to no realm: the library lists no realm for it. */
function isNoRealmReport(
  report: Pick<SecurityScanReport, 'environment'>
): boolean {
  return report.environment.realms.length === 0;
}

/** What a report of what belongs to no realm is called: `no realm (IDM, Cloud Environment)`. */
function noRealmTitle(report: Pick<SecurityScanReport, 'environment'>): string {
  return `${NO_REALM} (${report.environment.components.map((component) => COMPONENT_NAMES[component]).join(', ')})`;
}

/**
 * The components that have no realm and of which the run has a check: what a run without a realm asks once, after the
 * realms. Nothing when the catalogue cannot be loaded; the scan of a realm says why then.
 */
function componentsWithoutRealm(
  options: SecurityOptions,
  local: LocalOptions
): SecurityComponent[] {
  try {
    const { checks } = frodo.security.checks.load({
      layers: local.layers,
      policy: local.policy,
      profile: local.profile,
      versions: runtimeVersions(options),
    });
    // the checks that the scan runs, selected as the library selects them
    const selected = checks.filter(
      (check) =>
        (!options.checks || options.checks.includes(check.id)) &&
        (!options.families ||
          options.families.some(
            (family) => family.toUpperCase() === check.family.toUpperCase()
          ))
    );
    return [
      ...new Set(
        selected
          .map((check) => check.component)
          .filter((component) => component && component !== 'am')
      ),
    ];
  } catch {
    return [];
  }
}

const RISK_ORDER: SecurityRisk[] = [
  'critical',
  'high',
  'medium',
  'low',
  'review',
  'info',
];

function publicScanReport(
  report: SecurityScanReport,
  minimumRisk?: SecurityRisk
): Omit<SecurityScanReport, 'nextBaseline'> {
  const output: Omit<SecurityScanReport, 'nextBaseline'> & {
    nextBaseline?: SecurityScanReport['nextBaseline'];
  } = { ...report };
  if (minimumRisk)
    output.findings = report.findings.filter(
      (finding) =>
        RISK_ORDER.indexOf(finding.risk) <= RISK_ORDER.indexOf(minimumRisk)
    );
  delete output.nextBaseline;
  return output;
}

/**
 * One line of the guides of `scan --references`, wrapped at the terminal (80 columns when there is none), with the
 * hanging indent of its own prefix. The description of a finding or a check lays its guides out with the rest of
 * the document (`guidesSection`), not with this.
 */
function printDetail(
  label: string,
  value: string,
  options: { indent?: string } = {}
): void {
  const indent = options.indent ?? '';
  const prefix = `${indent}${label ? `${label}${value ? ': ' : ''}` : ''}`;
  const width = process.stdout.columns ?? 80;
  // Measure uncolored text before Console applies any message styling.
  for (const [index, line] of wrapText(
    value,
    Math.max(1, width - prefix.length)
  ).entries())
    printMessage(
      `${index === 0 ? prefix : ' '.repeat(prefix.length)}${line}`,
      'data'
    );
}

/** The `Guides:` block of `scan --references`. A description prints its guides through `guidesSection`. */
function printGuides(guides: SecurityDocumentation[] | undefined): void {
  if (!guides?.length) return;
  printMessage('Guides:', 'data');
  for (const guide of guides) {
    printDetail(
      '',
      guide.title ?? `Unresolved documentation reference: ${guide.reference}`,
      { indent: '  ' }
    );
    if (guide.url) printMessage(`    ${c.command(guide.url)}`, 'data');
    else printMessage('    No URL is registered for this reference.', 'data');
  }
}

/** What a mitigation says about the one level it is for: the level, and whether it is the hard stop of its check. */
type MitigationLevel = Pick<SecurityMitigationPlan, 'level' | 'hardStop'>;

/**
 * Whether the mitigations of a finding or of a check need their level in what is printed. A check that has one level
 * prints what it printed before levels existed; a list of several, or a single mitigation that is not level 1 or is a
 * hard stop, says which level each is for.
 */
function showsLevels(mitigations: MitigationLevel[]): boolean {
  return (
    mitigations.length > 1 ||
    mitigations.some(
      (mitigation) => mitigation.level !== 1 || mitigation.hardStop
    )
  );
}

/**
 * What `--level` takes for a mitigation: its number, or `hard-stop`. The hard stop is a level that keeps this name
 * whatever the other levels of its check are, and is asked for by it and never by a number.
 */
export function levelName(mitigation: {
  level: number;
  hardStop?: boolean;
}): string {
  return mitigation.hardStop ? 'hard-stop' : String(mitigation.level);
}

/**
 * The connection to print in a command that is to be typed: what the person typed. One that was picked from the list of
 * saved profiles was not typed, and is named by the alias of its profile, if it has one.
 * @param connection the connection of the command line
 * @param picked whether it was picked from the list
 */
export function connectionToType(
  connection: string | undefined,
  picked = false
): string | undefined {
  if (!connection || !picked) return connection;
  return (
    savedConnectionProfiles().find((profile) => profile.host === connection)
      ?.alias || connection
  );
}

/** The host as it was given, ready to be typed again: without user info, quoted where a shell would read it. */
export function typedConnection(host: string): string {
  const shown = removeUserInfo(host);
  // a text that cannot be typed back, or that would be read as an option, is left for the person to put in
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(shown) || shown.startsWith('-'))
    return '<connection>';
  return /^[A-Za-z0-9_./:@%+-]+$/.test(shown)
    ? shown
    : `'${shown.replace(/'/g, `'\\''`)}'`;
}

/**
 * The command that applies one level of the mitigation of a finding. It holds the id, the level and the host as it
 * was given, and nothing else of the command line: no realm (`mitigate` looks at every realm), no user and no secret.
 */
export function mitigateCommand(
  findingId: string,
  mitigation: { level: number; hardStop?: boolean },
  connection?: string
): string {
  const host = connection ? ` ${typedConnection(connection)}` : '';
  return `frodo security mitigate -i ${findingId} --level ${levelName(mitigation)}${host}`;
}

/** The label of one mitigation: its level, as `--level` takes it. */
function mitigationLabel(mitigation: MitigationLevel, levels: boolean): string {
  if (!levels) return 'Mitigation';
  return `Mitigation (level ${levelName(mitigation)})`;
}

/**
 * The strategy of a check or a finding as a whole: `assisted` when any of its levels, the hard stop included, is
 * assisted, else that of the first level; `undefined` when there is no level. Each level shows its own where the
 * levels are listed.
 */
function overallStrategy(
  mitigations: Array<Pick<SecurityMitigationPlan, 'strategy'>>
): SecurityMitigationPlan['strategy'] | undefined {
  return (
    mitigations.find((mitigation) => mitigation.strategy === 'assisted') ??
    mitigations[0]
  )?.strategy;
}

function formatRisk(risk: SecurityRisk, label: string): string {
  if (risk === 'critical' || risk === 'high') return c.error(label);
  if (risk === 'medium') return c.warning(label);
  return c.muted(label);
}

/** Names the custom layer that changed a risk, so that nobody reads it as the risk of the bundled catalogue. */
function overrideMark(layer: string | undefined): string {
  return layer ? ` (risk set by custom layer ${layer})` : '';
}

function definitionLabel(origin: SecurityCheck['origin']): string {
  return origin === 'custom'
    ? 'Custom (customer-provided)'
    : 'Bundled with Frodo';
}

/**
 * The heading of a group of findings that one check reported, the same in every output that groups findings
 * (`scan` and `baseline diff`): the name of the check, its id in parentheses and the count, for example
 * `Account lockout disabled (authn.lockout-disabled) — 1 finding`. The id is the stable name of a check; the id of
 * a finding starts with the family of the check, which several checks share, and ends with a hash that differs
 * for every subject. A check without a name (a definition of a customer layer need not have one) is shown by its
 * id alone, which is then not repeated. The name and the id are shown as {@link printable} shows text, so that a
 * control or format character in the definition of a customer layer cannot break the line or change what the
 * terminal shows.
 */
function groupHeading(
  subject: Pick<SecurityComparedFinding, 'name' | 'check'>,
  count: number
): string {
  const id = printable(subject.check);
  const name =
    typeof subject.name === 'string' && subject.name.trim()
      ? printable(subject.name)
      : '';
  const label = name && name !== id ? `${name} (${id})` : id;
  return `${label} — ${count} ${count === 1 ? 'finding' : 'findings'}`;
}

/** The most characters that the title of a finding takes in the summary of a scan. */
const SUMMARY_TITLE_LENGTH = 200;
/**
 * The most characters that the steps of a path take in the summary of a scan, and that one node name and one outcome
 * take in it.
 */
const SUMMARY_PATH_LENGTH = 160;
const SUMMARY_NAME_LENGTH = 40;
const SUMMARY_OUTCOME_LENGTH = 24;
const STEP_ARROW = ' -> ';
const CUT_MARK = '...';

/** The outcome of a node that has only one, which a path does not have to say. */
const SOLE_OUTCOME = 'outcome';
/**
 * The node types that have, or whose script or author may give them, this outcome beside others (a configuration
 * provider, a scripted decision, a custom node): there it is written, because a path does not say how many outcomes a
 * node has.
 */
const HAS_OTHER_OUTCOMES =
  /^(?:ConfigProviderNode$|ScriptedDecisionNode$|designer-)/;
/**
 * The plainly ordinary outcomes by which a journey goes on, in lower case. Only a step that left by one of them may be
 * cut from a path. Any other outcome, one that nobody knows included, can be what a finding is about, so its step stays.
 */
const ORDINARY_OUTCOMES = [SOLE_OUTCOME, 'true', 'success'];
/** Some nodes end the id of an outcome in `Outcome` (`successOutcome`): the word before it says what it is. */
const OUTCOME_SUFFIX = /(?<=.)[\s_-]*outcome$/;
/** A page gives the outcome of a node inside it with the id of that node in front, which tells a reader nothing. */
const CHILD_NODE_PREFIX = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}-/i;

/**
 * Text that holds what a tenant says, as one line of the summary of a scan writes it: as `describe` writes it (control
 * and format characters written out, line breaks among them), and a run of blanks as one space.
 */
function oneLine(text: string): string {
  return neutralise(text).replace(/\s+/g, ' ').trim();
}

/** A text cut after a number of characters, and marked as cut. */
function shortened(
  text: string,
  length: number
): { text: string; cut: boolean } {
  const characters = [...text];
  return characters.length > length
    ? { text: `${characters.slice(0, length).join('')}${CUT_MARK}`, cut: true }
    : { text, cut: false };
}

/**
 * A label of a journey path, `name[node type]outcome`, taken apart, or nothing when it is of another shape (a marker, or
 * anything else). The name and the outcome may hold brackets of their own, so the node type is the last word in brackets
 * that names a node, and the last word in brackets when none does.
 */
function labelParts(
  label: string
): { name: string; type: string; outcome: string } | undefined {
  const groups = [...label.matchAll(/\[([\w.-]+)\]/g)];
  const group =
    groups.filter(([, type]) => /Node$|^designer-/.test(type)).pop() ??
    groups.pop();
  if (!group) return undefined;
  return {
    name: label.slice(0, group.index),
    type: group[1],
    outcome: label.slice(group.index + group[0].length),
  };
}

/**
 * One step of a journey path, as the summary of a scan shows it. The library writes a step as
 * `name[node type]outcome`. The summary writes the name, or the node type when the node has no name, and then the
 * outcome by which the path leaves the node, unless that is the only one the node has. A step of another shape (the mark
 * of a path that the library cut) is shown as it is. `ordinary` says that the step may be cut from a path that is too
 * long.
 */
function pathStep(
  step: string,
  nameLength = SUMMARY_NAME_LENGTH
): {
  text: string;
  cut: boolean;
  ordinary: boolean;
} {
  const {
    name: displayName = step,
    type: nodeType = '',
    outcome = '',
  } = labelParts(step) ?? {};
  const name = shortened(oneLine(displayName) || nodeType, nameLength);
  const taken = oneLine(outcome.replace(CHILD_NODE_PREFIX, ''));
  if (!taken || (taken === SOLE_OUTCOME && !HAS_OTHER_OUTCOMES.test(nodeType)))
    return { ...name, ordinary: true };
  const way = shortened(taken, SUMMARY_OUTCOME_LENGTH);
  return {
    text: `${name.text} (${way.text})`,
    cut: name.cut || way.cut,
    ordinary: ORDINARY_OUTCOMES.includes(
      taken.toLowerCase().replace(OUTCOME_SUFFIX, '')
    ),
  };
}

/**
 * The path of a CRITICAL journey finding as one line: the steps in order, or nothing for any other finding. A path that
 * is too long always keeps its first and last steps, which say how the journey is entered and how it reaches Success,
 * and every step that left by another outcome than an ordinary one, however long the line gets. While it stays short, it
 * also keeps steps with an ordinary outcome, from both ends.
 */
function summaryPath(
  finding: SecurityFinding
): { text: string; cut: boolean } | undefined {
  const path = finding.evidence?.path;
  if (
    finding.risk !== 'critical' ||
    finding.subject.type !== 'journey' ||
    !Array.isArray(path) ||
    !path.length
  )
    return undefined;
  const steps = path.map((step) => pathStep(String(step)));
  const whole = steps.map((step) => step.text).join(STEP_ARROW);
  if (whole.length <= SUMMARY_PATH_LENGTH)
    return { text: whole, cut: steps.some((step) => step.cut) };
  const last = steps.length - 1;
  const fromBothEnds = steps.map((_, index) =>
    index % 2 ? last - (index - 1) / 2 : index / 2
  );
  const shown = new Set([
    0,
    last,
    ...steps.flatMap((step, index) => (step.ordinary ? [] : [index])),
  ]);
  const line = () =>
    steps
      .flatMap((step, index) => {
        if (shown.has(index)) return [step.text];
        return index === 0 || shown.has(index - 1) ? [CUT_MARK] : [];
      })
      .join(STEP_ARROW);
  for (const index of fromBothEnds) {
    if (shown.has(index)) continue;
    shown.add(index);
    if (line().length > SUMMARY_PATH_LENGTH) {
      shown.delete(index);
      break;
    }
  }
  // the steps that are always kept can be all of them, and then only a cut name or outcome is missing
  return {
    text: line(),
    cut: shown.size < steps.length || steps.some((step) => step.cut),
  };
}

/** What the library puts before the node by which a journey is entered; that label has no outcome after the node. */
const ENTRY_STEP = '[entry]';

/**
 * One new step of a way to Success, as `scan`, `update` and `describe` write it: the node and the outcome by which the
 * way leaves it, or, for the way into a journey, `start ->` and the first node. The name of an inner journey stands
 * before its steps. A step is shown with more of its name than in a path, because it is one line of its own.
 */
function newStepText(step: string): string {
  // any other step ends with the outcome by which its node is left, so a node named like the mark is not taken for it
  const at = step.endsWith(']') ? step.indexOf(ENTRY_STEP) : -1;
  if (at < 0) return pathStep(step, SUMMARY_PATH_LENGTH).text;
  const node = pathStep(
    step.slice(at + ENTRY_STEP.length),
    SUMMARY_PATH_LENGTH
  ).text;
  return `${oneLine(step.slice(0, at))} start${STEP_ARROW}${node}`.trim();
}

/** What a comparison with the baseline says of a finding beside its status. */
function baselineMarks(finding: SecurityComparedFinding): string[] {
  return [
    ...(finding.reduced ? ['reduced'] : []),
    ...(finding.changed?.length ? ['changed since you reviewed it'] : []),
    ...(finding.dated ? [`risk rose on ${finding.dated}`] : []),
  ];
}

/**
 * The line of one finding: its id, risk and status, its title, and what the baseline marks. In the report of a realm
 * (`inRealm`) a finding that belongs to no realm says so, and to which component it does.
 */
function findingLine(
  finding: SecurityComparedFinding,
  inRealm: boolean
): string {
  const severity = formatRisk(
    finding.risk,
    `[${finding.risk.toUpperCase()}/${finding.status}]`
  );
  const component =
    inRealm && finding.component && finding.component !== 'am'
      ? [`${COMPONENT_NAMES[finding.component]}, ${NO_REALM}`]
      : [];
  const marks = [...component, ...baselineMarks(finding)];
  return `  ${finding.id} ${severity} ${shortened(oneLine(finding.title), SUMMARY_TITLE_LENGTH).text}${overrideMark(finding.riskOverriddenBy)}${marks.length ? ` (${marks.join(', ')})` : ''}`;
}

/** The lines under a finding line for the new steps of a reopened journey and for the records it takes the place of. */
function printComparisonDetail(finding: SecurityComparedFinding): void {
  for (const step of finding.newSteps ?? [])
    printMessage(`    new step: ${newStepText(step)}`, 'data');
  if (finding.supersedes?.length)
    printMessage(
      `    supersedes: ${finding.supersedes.map(oneLine).join(', ')}`,
      'data'
    );
}

/**
 * The accepted journey findings that have more than one way to Success, when the baseline takes in their ways: the
 * acceptance then covers all of them, so they are worth reading once.
 */
function printMultipleWays(ids: string[]): void {
  if (!ids.length) return;
  printMessage(
    `  ${ids.length} accepted journey ${ids.length === 1 ? 'finding has' : 'findings have'} more than one way to Success; the acceptance in the baseline covers all of them as they are now: ${ids.map(oneLine).join(', ')}`,
    'data'
  );
}

/** The realm argument of a command that a report names, or nothing for what belongs to no realm. */
function realmArgument(path: string): string {
  return path ? ` ${path}` : '';
}

/** How to accept a reopened finding again: the update comes first, because the baseline still holds what was accepted. */
function printAcceptAgain(path: string): void {
  printMessage(
    c.muted(
      `  Accept a reopened finding again: frodo security baseline update -b <file> <connection>${realmArgument(path)}, then frodo security baseline accept -i <finding-id> -b <file> --reason <text> --owner <who>`
    ),
    'data'
  );
}

/**
 * The counts of the outcome lines: what is new, reopened and resolved, and, when a record is one of them, what is
 * withdrawn and superseded.
 */
function comparisonCounts(
  count: (status: SecurityComparisonStatus) => number
): string {
  return (['new', 'reopened', 'resolved', 'withdrawn', 'superseded'] as const)
    .filter(
      (status) =>
        (status !== 'withdrawn' && status !== 'superseded') || count(status)
    )
    .map((status) => `${count(status)} ${status}`)
    .join(', ');
}

/** The line of a record that is gone: its key, what became of it, its check and its subject. */
function goneLine(record: SecurityScanReport['gone'][number]): string {
  const by = record.gone.check
    ? `, now reported by ${oneLine(record.gone.check)}`
    : '';
  return `${oneLine(record.id)} [${record.gone.outcome}] ${oneLine(record.check)} ${oneLine(subjectText(record.subject))}${by}`;
}

/** The records of the baseline that no finding is about any more, each with what became of it. */
function printGoneRecords(records: SecurityScanReport['gone']): void {
  if (!records.length) return;
  printMessage(
    c.heading(
      `Gone from the scan — ${records.length} ${records.length === 1 ? 'record' : 'records'}`
    ),
    'data'
  );
  for (const record of records) printMessage(`  ${goneLine(record)}`, 'data');
}

/** The line that names the profile of an output; the default profile is not named. */
function printProfileName(profile: string, indent = ''): void {
  if (profile !== DefaultSecurityProfileId)
    printMessage(`${indent}Profile: ${oneLine(profile)}`, 'data');
}

/**
 * The days on which findings of a report rise, the next one first, and how to see them as they will be then. Only
 * checks of cryptography follow dates. The dates of the default profile are those of a standard, which its title
 * names; another profile has dates of its own, so no standard is named then.
 */
function printDeadlines(report: SecurityScanReport): void {
  const steps = report.upcoming;
  if (!steps.length) return;
  const standard =
    report.profile.id === DefaultSecurityProfileId
      ? ` (${report.profile.title.replace(/ transition dates$/, '')})`
      : '';
  // "55 findings become medium on <day>, high on <day>" speaks of the same findings twice: only when the second
  // count is the first one again and no finding first rises on the second day
  const sameAgain =
    steps.length === 2 &&
    steps[0].findings === steps[1].findings &&
    !report.findings.some(
      (finding) => finding.schedule?.next?.on === steps[1].on
    );
  const deadlines = steps.map((step, index) => {
    const deadline = `${step.risk} on ${step.on}`;
    if (index && sameAgain) return deadline;
    return `${step.findings} ${step.findings === 1 ? 'finding becomes' : 'findings become'} ${deadline}`;
  });
  printMessage(
    `  Cryptography deadlines${standard}: ${deadlines.join(', ')}`,
    'data'
  );
  if (!report.preview)
    printMessage(`  Preview: --as-of ${steps[0].on}`, 'data');
}

/**
 * The report of one realm, or of what belongs to no realm. `listGone` adds the list of the records that are gone,
 * which `baseline diff` shows and `scan` only counts.
 */
function printScanReport(
  report: SecurityScanReport,
  minimumRisk?: SecurityRisk,
  references = false,
  listGone = false
): void {
  const path = oneLine(report.environment.realms.join(', '));
  const inRealm = !isNoRealmReport(report);
  printMessage(
    c.realmHeading(
      `Security scan: ${inRealm ? path : noRealmTitle(report)}, evaluated ${report.evaluatedOn}${report.preview ? ' (a preview: nothing is written)' : ''}`
    ),
    'data'
  );
  printProfileName(report.profile.id, '  ');
  printMessage(
    `  Outcome: ${report.summary.total} finding(s), ${comparisonCounts((status) => report.summary.byStatus[status])}`,
    'data'
  );
  const { coverage } = report;
  // a check that is skipped for the deployment type and one whose source this deployment does not offer are both
  // "not applicable here": neither is a failure and neither is counted as run
  const notApplicable =
    coverage.checksSkipped + (coverage.checksNotApplicable ?? 0);
  const layerEffects = [
    coverage.checksDisabled
      ? `${coverage.checksDisabled} switched off by a custom layer`
      : '',
    coverage.checksOverridden
      ? `${coverage.checksOverridden} with a risk changed by a custom layer`
      : '',
  ].filter(Boolean);
  printMessage(
    `  Coverage: ${coverage.checksRun} checks run, ${coverage.checksNotLoaded} not loaded, ${notApplicable} not applicable, ${coverage.sourcesUnreadable.length} sources unreadable${coverage.advisoryOnly ? `, ${coverage.advisoryOnly} checks unevaluated` : ''}${layerEffects.map((effect) => `, ${effect}`).join('')}`,
    report.exitCode === 2 ? 'warn' : 'data'
  );
  for (const source of coverage.sourcesNotApplicable ?? []) {
    printMessage(
      `  Not applicable on this deployment: ${source.source} (${source.reason}); checks: ${source.checks.join(', ')}`,
      'data'
    );
  }
  if (coverage.sourcesUnreadable.length) {
    printMessage(
      c.warning(
        `  Unreadable sources: ${coverage.sourcesUnreadable
          .map((source) =>
            source.check ? `${source.source} (${source.check})` : source.source
          )
          .join(', ')}`
      ),
      'data'
    );
  }
  if (coverage.secretLabelsUnknown) {
    printMessage(
      `  Secret mappings not judged: ${coverage.secretLabelsUnknown} (the label does not say what kind of key it takes)`,
      'data'
    );
  }
  printDeadlines(report);

  const groups = new Map<string, SecurityComparedFinding[]>();
  for (const finding of report.findings) {
    const group = groups.get(finding.check) ?? [];
    group.push(finding);
    groups.set(finding.check, group);
  }
  for (const findings of groups.values()) {
    // --risk hides lines, not counts; a group with no line left has no heading and no guides to show
    const shown = findings.filter(
      (finding) =>
        !minimumRisk ||
        RISK_ORDER.indexOf(finding.risk) <= RISK_ORDER.indexOf(minimumRisk)
    );
    if (!shown.length) continue;
    const subject = findings[0];
    printMessage(c.heading(groupHeading(subject, findings.length)), 'data');
    if (references)
      printGuides(
        subject.documentation ??
          subject.guide?.map((reference) => ({ reference }))
      );
    for (const finding of shown) {
      printMessage(findingLine(finding, inRealm), 'data');
      const route = summaryPath(finding);
      if (route) {
        printMessage(`    path: ${route.text}`, 'data');
        if (route.cut)
          printMessage(
            c.muted(
              `    Whole path: frodo security describe -i ${finding.id} <connection> ${path}`
            ),
            'data'
          );
      }
      printComparisonDetail(finding);
    }
  }
  printMultipleWays(report.multipleWays);
  if (listGone) printGoneRecords(report.gone);
  if (
    report.findings.some(
      (finding) => finding.status === 'new' || finding.status === 'reopened'
    )
  ) {
    printMessage(
      c.muted(
        `  Describe: frodo security describe -i <finding-id> <connection>${realmArgument(path)}`
      ),
      'data'
    );
  }
  if (report.findings.some((finding) => finding.status === 'reopened'))
    printAcceptAgain(path);
}

function printOverallScanReport(
  reports: SecurityScanReport[],
  discoveredRealms: number
): void {
  const total = (status: SecurityComparisonStatus) =>
    reports.reduce((sum, report) => sum + report.summary.byStatus[status], 0);
  const realms = reports.filter((report) => !isNoRealmReport(report));
  const outside = reports.find(isNoRealmReport);
  printMessage(c.heading('Overall scan result'), 'data');
  printMessage(
    `  Realms scanned: ${realms.length}/${discoveredRealms}; findings: ${reports.reduce((sum, report) => sum + report.summary.total, 0)} (${comparisonCounts(total)})${outside ? `, ${outside.summary.total} of them with ${NO_REALM}` : ''}; incomplete coverage: ${realms.filter((report) => report.exitCode === 2).length} realm(s)${outside?.exitCode === 2 ? ` and what has ${NO_REALM}` : ''}`,
    reports.some((report) => report.exitCode === 2) ? 'warn' : 'data'
  );
}

/** The path of a realm that the library lists: `/` for the root realm, else `/parent/child`. */
function realmPathOf(realm: {
  name: string;
  parentPath: string | null;
}): string {
  return realm.name === '/' || (realm.name === 'root' && !realm.parentPath)
    ? '/'
    : `${realm.parentPath ?? ''}/${realm.name}`.replace(/^\/\//, '/');
}

/** What a run over the realms needs of the answer of a realm: a scan report holds it, and so does what `describe` asks. */
type RealmAnswer = Pick<SecurityScanReport, 'findings' | 'exitCode'>;

/** The answer of a search by id: `complete` is false when a part of what the search needed could not be read. */
export type FoundInRealm = RealmAnswer & { complete: boolean };

/** What a run over the realms did. */
interface RealmRun<Answer extends RealmAnswer = SecurityScanReport> {
  /** The answer of every realm that was looked at, in the order of the realms. */
  reports: Answer[];
  /** How many realms the run was to scan. */
  total: number;
  /** Whether a realm could not be scanned: its error is printed and named in the summary. */
  failed: boolean;
}

/** What a run over the realms asks of each of them, and when it stops. */
interface RealmQuestion<Answer extends RealmAnswer> {
  ask: (path: string) => Promise<Answer>;
  /** What is asked once, after the realms, of what belongs to no realm; absent when the run has nothing to ask. */
  askNoRealm?: () => Promise<Answer>;
  /** Called with the answer of a realm right after it was given. */
  onAnswer?: (answer: Answer) => void;
  /** The run stops after the first realm whose answer this accepts. */
  stopWhen?: (answer: Answer) => boolean;
  allowFailures?: boolean;
}

/** What a run over the realms asks of each scan. */
interface RealmRunSettings {
  /** The baseline the scans compare with. */
  baseline: SecurityBaseline | null;
  /**
   * Hands the baseline that the scan of a realm returns to the scan of the next realm, so that the baseline of
   * the last one holds the records of every realm. A baseline that is written needs it, and a run that writes one
   * covers, for a realm that is named, what belongs to no realm only when `--include-none-realm` says so.
   */
  chain?: boolean;
  /** What the library is told besides the common arguments. */
  scan?: Pick<
    ScanSecurityOptions,
    'failOn' | 'strictCatalogue' | 'pruneBaseline' | 'findingIds'
  >;
  /** Called with the report of a realm right after the realm was scanned. */
  onReport?: (report: SecurityScanReport) => void;
  /** The run stops after the first realm whose report this accepts. */
  stopWhen?: (report: SecurityScanReport) => boolean;
  allowFailures?: boolean;
}

/** What the progress of a run says while the realm is scanned: the realm path is tenant text. */
function scanning(path: string): string {
  return `Scanning ${shownName(path)}`;
}

/** The texts that the message of an error is made of: those that a server answered, and those of the errors under it. */
function errorTexts(error: unknown, seen = new Set<unknown>()): string[] {
  if (!error || typeof error !== 'object' || seen.has(error)) return [];
  seen.add(error);
  const { message, originalErrors, config, response } = error as {
    message?: unknown;
    originalErrors?: unknown;
    config?: { url?: unknown };
    response?: { data?: Record<string, unknown> };
  };
  const answer = ['error', 'reason', 'message', 'detail', 'error_description'];
  // the body as the server sent it, and as the library writes it into a message
  const printed = response?.data
    ? (frodo.utils.getPrintableResponseData(error) as Record<string, unknown>)
    : undefined;
  return [
    message,
    config?.url,
    ...answer.flatMap((member) => [
      response?.data?.[member],
      printed?.[member],
    ]),
    ...(Array.isArray(originalErrors) ? originalErrors : []).flatMap((under) =>
      errorTexts(under, seen)
    ),
  ].filter((text): text is string => typeof text === 'string' && !!text);
}

/**
 * Prints an error of a scan as every error is printed, with each text that it is made of written out as `describe`
 * writes text, so that what a server answered keeps to its own line of the block.
 */
export function printScanError(error: Error, message?: string): void {
  // the longer texts first: one can hold another
  const texts = errorTexts(error).sort((one, two) => two.length - one.length);
  printError(error, message, (block) =>
    texts
      .reduce(
        (written, text) => written.split(text).join(neutralise(text)),
        block
      )
      .split('\n')
      .map(neutralise)
      .join('\n')
  );
}

/**
 * Scans the realms, one after the other (see {@link overRealms}). A realm that is named is one scan of everything
 * that the run covers. Without one, each realm is scanned for Access Management, the only component that has realms,
 * and what belongs to no realm is scanned once, after them; `--realm-only` leaves it out of both.
 * @param options the options of the command
 * @param local the local files, read once before the run
 * @param settings what each scan asks for
 * @returns what the run did, or the exit code of a run that could not start
 */
async function scanRealms(
  options: SecurityOptions,
  local: LocalOptions,
  settings: RealmRunSettings
): Promise<RealmRun | { refused: 1 | 2 }> {
  let baseline = settings.baseline;
  const scanOf = async (
    path: string | undefined,
    components: SecurityComponent[] | undefined
  ) => {
    const report = await frodo.security.scan({
      ...scanArguments(local, options, path),
      ...settings.scan,
      components,
      baseline,
    });
    if (settings.chain) baseline = report.nextBaseline;
    return report;
  };
  const named = namedRealm(options);
  const noRealm =
    named || options.realmOnly ? [] : componentsWithoutRealm(options, local);
  const realmsAlone =
    !named ||
    options.realmOnly ||
    (settings.chain && !options.includeNoneRealm);
  return overRealms(options, local, {
    ask: (path) => scanOf(path, realmsAlone ? ['am'] : undefined),
    askNoRealm: noRealm.length ? () => scanOf(undefined, noRealm) : undefined,
    onAnswer: settings.onReport,
    stopWhen: settings.stopWhen,
    allowFailures: settings.allowFailures,
  });
}

/**
 * Looks at the realms, one after the other: the realm that is named, or every realm of the tenant when none is.
 * A realm is independent of the others: one that fails does not stop the run, and the
 * run ends in one summary of what failed (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md).
 * @param options the options of the command
 * @param local the local files, read once before the run
 * @param question what is asked of each realm
 * @returns what the run did, or the exit code of a run that could not start
 */
export async function overRealms<Answer extends RealmAnswer>(
  options: SecurityOptions,
  local: LocalOptions,
  question: RealmQuestion<Answer>
): Promise<RealmRun<Answer> | { refused: 1 | 2 }> {
  const unknown = unknownSelection(options, local);
  if (unknown.length) {
    printMessage(
      `Unknown security check or family: ${unknown.join(', ')}`,
      'error'
    );
    return { refused: 1 };
  }
  try {
    // a profile or a day that the library refuses is said once, before the first realm, and not once for each
    frodo.security.checks.status({
      layers: local.layers,
      policy: local.policy,
      profile: local.profile,
      asOf: options.asOf,
      versions: runtimeVersions(options),
    });
  } catch (error) {
    printScanError(error);
    return { refused: 1 };
  }
  const named = namedRealm(options);
  let paths: string[];
  if (named) paths = [named];
  else {
    let discovered: { name: string; parentPath: string | null }[];
    try {
      discovered = await (options.readRealms ?? frodo.realm.readRealms)();
    } catch (error) {
      printScanError(error, 'Error listing realms for security scan');
      return { refused: 1 };
    }
    if (!discovered.length) {
      printMessage('No realms found; security coverage is incomplete', 'error');
      return { refused: 2 };
    }
    paths = discovered.map(realmPathOf);
  }
  /** One thing that the run asks: a realm, or, after the realms, what belongs to no realm. */
  interface Turn {
    /** What the summary of failures calls it. */
    name: string;
    /** What the progress says while it is asked. */
    doing: string;
    /** What the lines of `--verbose` call it, and its place among the realms. */
    what: string;
    place: string;
    ofRealm: boolean;
    ask: () => Promise<Answer>;
  }
  const turns: Turn[] = paths.map((path, index) => ({
    name: path,
    doing: scanning(path),
    what: `realm "${shownName(path)}"`,
    place: ` (${index + 1} of ${paths.length})`,
    ofRealm: true,
    ask: () => question.ask(path),
  }));
  if (question.askNoRealm)
    turns.push({
      name: NO_REALM,
      doing: `Scanning what has ${NO_REALM}`,
      what: `what has ${NO_REALM}`,
      place: '',
      ofRealm: false,
      ask: question.askNoRealm,
    });
  const reports: Answer[] = [];
  const outcomes: { name: string; ofRealm: boolean; failure?: string }[] = [];
  let realmsScanned = 0;
  // One indicator for the run, on stderr, at a terminal and not under --verbose or --debug: a bar over the realms,
  // or a spinner for the one realm there is. It names the realm that is being scanned and counts those that are
  // done, and it is stopped before anything is summed up, whatever ended the run.
  // The bar counts the realms: what belongs to no realm is asked when all of them are done, and the bar says so.
  const progress = terminalProgress(
    paths.length > 1 ? paths.length : undefined,
    turns[0].doing
  );
  try {
    for (const [index, turn] of turns.entries()) {
      progress.update(turn.doing, index);
      let scanned = true;
      try {
        verboseMessage(
          `Scanning security configuration in ${turn.what}${turn.place}...`
        );
        const answer = await turn.ask();
        reports.push(answer);
        if (turn.ofRealm) realmsScanned++;
        question.onAnswer?.(answer);
        outcomes.push({ name: turn.name, ofRealm: turn.ofRealm });
      } catch (error) {
        // the summary names the realm and what went wrong at the bottom of the error, not what the library was doing
        printScanError(error);
        outcomes.push({
          name: turn.name,
          ofRealm: turn.ofRealm,
          failure: causeOf(error),
        });
        scanned = false;
      }
      verboseMessage(
        scanned
          ? `Scanned ${turn.what}${turn.place}.`
          : `Could not scan ${turn.what}${turn.place}.`
      );
      if (reports.length && question.stopWhen?.(reports[reports.length - 1]))
        break;
    }
  } finally {
    progress.stop();
  }
  // The summary says that --allow-failures keeps the exit code at 0 only when it does: a failure is forgiven only
  // when a realm was scanned (see exitCodeOf), and a finding or an unreadable source of what was scanned still
  // decides the exit code.
  const forgiven =
    !!question.allowFailures &&
    realmsScanned > 0 &&
    reports.every((report) => report.exitCode === 0);
  // the summary counts realms; what has no realm is not one, and its failure is said on its own
  const run = new OperationRun({ unit: 'realm', allowFailures: forgiven });
  for (const outcome of outcomes.filter((outcome) => outcome.ofRealm))
    if (outcome.failure === undefined) run.recordSuccess();
    else run.recordFailure(oneLine(outcome.name), oneLine(outcome.failure));
  run.finish();
  const noRealm = outcomes.find(
    (outcome) => !outcome.ofRealm && outcome.failure !== undefined
  );
  if (noRealm) {
    // the summary of the realms has said already that the exit code stays 0
    const stays =
      forgiven && !run.hasFailures
        ? `\nThe exit code stays 0 because ${ALLOW_FAILURES_OPTION} was given.`
        : '';
    printMessage(
      `What has ${NO_REALM} could not be scanned: ${oneLine(noRealm.failure)}${stays}`,
      forgiven ? 'warn' : 'error'
    );
  }
  return {
    reports,
    total: paths.length,
    failed: run.hasFailures || !!noRealm,
  };
}

/**
 * The ids of `--checks` and the families of `--families` that no check has, so that a mistyped one is said once
 * before any realm is looked at, not once for every realm. The library checks the same on every scan; this asks
 * it the same question with the checks it would load. A family that the library may know and this cannot (all its
 * checks are not loaded or are switched off) is left to the library.
 * @param options the options of the command
 * @param local the local files of the run
 * @returns the unknown ids and families
 */
function unknownSelection(
  options: SecurityOptions,
  local: LocalOptions
): string[] {
  if (!options.checks?.length && !options.families?.length) return [];
  try {
    const loaded = frodo.security.checks.load({
      layers: local.layers,
      policy: local.policy,
      versions: runtimeVersions(options),
    });
    const knownIds = new Set([
      ...loaded.checks.map((check) => check.id),
      ...loaded.notLoaded.map((entry) => entry.id),
      ...(loaded.disabled ?? []).map((entry) => entry.id),
    ]);
    const unknown = (options.checks ?? []).filter((id) => !knownIds.has(id));
    if (!loaded.notLoaded.length && !loaded.disabled?.length) {
      const knownFamilies = new Set(
        loaded.checks.map((check) => check.family.toUpperCase())
      );
      unknown.push(
        ...(options.families ?? []).filter(
          (family) => !knownFamilies.has(family.toUpperCase())
        )
      );
    }
    return unknown;
  } catch {
    // what the library refuses here, it refuses in the scan, which says why
    return [];
  }
}

/**
 * What the run says once, however many realms it scanned: the deployment type that no security scan has been
 * validated for, and what the custom layers do to the catalogue.
 * @param reports the reports of the realms that were scanned
 * @param local the local files of the run
 */
export async function printRunNotes(
  reports: SecurityScanReport[],
  options: SecurityOptions,
  local: LocalOptions
): Promise<void> {
  if (reports.some((report) => !report.deploymentValidated)) {
    printMessage(
      'NOTICE this deployment type is best-effort and has not been validated for security scans',
      'warn'
    );
  }
  if (!reports.length) return;
  printCatalogueWarnings(reports[0].catalogue, local.customLayerWarnings);
  printProfileNotes(reports[0].profile);
  for (const change of reports[0].catalogue.policyChanged)
    printMessage(
      `WARNING the policy leaves out entries of the default list ${change.path}: ${change.removed.map((entry) => oneLine(String(entry))).join(', ')}`,
      'warn'
    );
  await printPolicyNotes(options, local);
}

/**
 * The sources whose read needs a scope that not every login of a person has: what an unreadable one means, and for
 * those of no realm the way to leave them out.
 */
const SCOPED_SOURCES = [
  {
    source: 'env-certificates',
    needs:
      'The certificates of the Cloud Environment are read with the scope fr:idc:certificate:read, which a browser or device login does not get: use a service account that has it.',
    hint: '--realm-only leaves the checks that belong to no realm (IDM, Cloud Environment) out of a run.',
  },
  {
    source: 'secret-mapping-targets',
    needs:
      'The check of mappings to missing ESV secrets lists the secrets with the scope fr:idc:esv:read: a service account needs it granted, and a login with a client or a scope of your own may not have it.',
  },
] as const;

/**
 * A scan is incomplete when the login does not reach a source: what the login of a person can do, and what the source
 * needs.
 */
function printUnreadableAdvice(reports: SecurityScanReport[]): void {
  const unreadable = SCOPED_SOURCES.filter(({ source }) =>
    reports.some((report) =>
      report.coverage.sourcesUnreadable.some((entry) => entry.source === source)
    )
  );
  if (!unreadable.length) return;
  try {
    const profile = frodo.login.getAccessProfile();
    const line = profile ? sessionAdviceLine(profile) : undefined;
    if (line) printMessage(line, 'info');
  } catch {
    // advice only decorates the report
  }
  for (const entry of unreadable) {
    printMessage(entry.needs, 'info');
    if ('hint' in entry) printMessage(entry.hint, 'info');
  }
}

/**
 * The exit code of a scan over realms (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md):
 * 1 when a realm could not be scanned, unless the run was told to go on; 2 when a source could not be read
 * (coverage is incomplete) and when no realm was scanned at all, whatever the option says, because
 * a run that looked at nothing says nothing about security; else 1 for a finding that fails and 0.
 * @param run what the run did
 * @param allowFailures whether a failed realm is forgiven
 * @returns the exit code
 */
function exitCodeOf(run: RealmRun, allowFailures?: boolean): 0 | 1 | 2 {
  if (run.failed && !allowFailures) return 1;
  if (run.reports.every(isNoRealmReport)) {
    printMessage(
      `No realm was scanned; security coverage is incomplete.${allowFailures ? ' --allow-failures does not apply to that: the exit code is 2.' : ''}`,
      'error'
    );
    return 2;
  }
  if (run.reports.some((report) => report.exitCode === 2)) return 2;
  return run.reports.some((report) => report.exitCode === 1) ? 1 : 0;
}

/**
 * Prints the reports of a run as JSON, by one rule: stdout holds one JSON array with the report of each realm
 * that was scanned, and a run for the one realm that is named holds that report as an object. A run that scanned
 * no realm holds `[]`, whatever stopped it: a local file, the login, the list of realms or every realm.
 * @param options the options of the command
 * @param reports the reports to print, in the order of the realms
 */
function printJsonReports(options: SecurityOptions, reports: object[]): void {
  const one = namedRealm(options) && reports.length === 1;
  printMessage(JSON.stringify(one ? reports[0] : reports, null, 2), 'data');
}

/**
 * Says on stdout that a run with `--json` scanned no realm, for a run that ends before it looks at one.
 * @param options the options of the command
 */
export function printNoJsonReport(options: SecurityOptions): void {
  if (options.json) printJsonReports(options, []);
}

/** What a run says when the baseline was made with another profile than its own. */
const PROFILE_CHANGED = 'Baseline metadata changed: profile';

/** Whether the baseline records a profile and it is not the one of this report. */
function profileChanged(
  report: SecurityScanReport,
  baseline: SecurityBaseline
): boolean {
  const recorded = (baseline.profile as { sha256?: unknown } | undefined)
    ?.sha256;
  return typeof recorded === 'string' && recorded !== report.profile.sha256;
}

/** Scan one realm or compose independent scans across every realm. */
export async function scanSecurity(
  options: SecurityOptions
): Promise<0 | 1 | 2> {
  let local: LocalOptions;
  let baseline: LoadedBaseline | null;
  try {
    local = localOptions(options);
    baseline = readBaselineIfAny(options);
  } catch (error) {
    printError(error, 'Error scanning security configuration');
    printNoJsonReport(options);
    return exitCodeOfError(error);
  }
  if (baseline && !belongsToThisEnvironment(baseline, options)) {
    printNoJsonReport(options);
    return 1;
  }
  const run = await scanRealms(options, local, {
    baseline: baseline?.data ?? null,
    scan: { failOn: options.failOn, strictCatalogue: options.strictCatalogue },
    onReport: (report) => {
      if (!options.json)
        printScanReport(report, options.risk, options.references);
    },
    allowFailures: options.allowFailures,
  });
  if ('refused' in run) {
    printNoJsonReport(options);
    return run.refused;
  }
  if (options.json) {
    printJsonReports(
      options,
      run.reports.map((report) => publicScanReport(report, options.risk))
    );
  } else if (!namedRealm(options))
    printOverallScanReport(run.reports, run.total);
  if (
    baseline &&
    run.reports.length &&
    profileChanged(run.reports[0], baseline.data)
  )
    printMessage(PROFILE_CHANGED, 'warn');
  await printRunNotes(run.reports, options, local);
  printUnreadableAdvice(run.reports);
  return exitCodeOf(run, options.allowFailures);
}

/**
 * Compact JSON with a space after each comma and colon that is outside a string, so that a line of it can wrap there
 * (the layout writes the JSON of a value the same way). `undefined` for what JSON cannot show.
 */
function spacedJson(value: unknown): string | undefined {
  return JSON.stringify(value)?.replace(
    /("(?:[^"\\]|\\.)*")|([,:])/g,
    (_match, text: string | undefined, mark: string) => text ?? `${mark} `
  );
}

/** A condition as one line: `path op value` when it is that simple, else as the library gives it. */
function predicateText(
  predicate: NonNullable<SecurityResolvedWrite['that']>
): string {
  const { path, op, all, any, not } = predicate;
  if (path && op && !all && !any && !not)
    return [path, op, spacedJson(predicate.value)]
      .filter((part) => part !== undefined)
      .join(' ');
  return spacedJson(predicate) ?? '';
}

/** What a mitigation step does, in the words of the parts it has: its target, its change, its assertion. */
export function stepText(step: SecurityResolvedWrite): string {
  const parts: string[] = [];
  const target = step.path ?? step.list;
  if (target) parts.push(target);
  if (step.from !== undefined || step.to !== undefined)
    parts.push(`${spacedJson(step.from)} -> ${spacedJson(step.to)}`);
  if (step.that) parts.push(predicateText(step.that));
  return parts.join(': ');
}

/** The subject of a finding as one path: its id may start with the slash of a realm path already. */
function subjectText(subject: { type: string; id: string }): string {
  return subject.id.startsWith('/')
    ? `${subject.type}${subject.id}`
    : `${subject.type}/${subject.id}`;
}

// ---- what `describe` and `check describe` print
//
// Both commands build the parts of a document (a heading, a block of rows, a section for the evidence, one for each
// level of the mitigation and one for the guides) and print them with `printDocument`, which wraps them to the
// terminal, prints them whole when stdout is not one, and writes what a tenant says as text. The functions above
// decide WHAT is said (`showsLevels`, `mitigationLabel`, `stepText`, `subjectText`, `definitionLabel`); the ones
// below only put it into rows. A warning is not a row: it is a line of stderr after the document.

/** The rows of a block or a section: a label and its value, in order. A list value is one line for each item. */
type Rows = Array<[string, unknown]>;

/** The line of a step or a precondition: what it is, and its text when it has one. */
export function labelledLine(label: string, text: string): string {
  return text ? `${label}: ${text}` : label;
}

/**
 * The text of the `Risk` row: the risk, the next day on which it rises when it follows dates, and the custom layer
 * that set it when one did.
 */
function riskText(
  risk: SecurityRisk,
  overriddenBy?: string,
  next?: SecurityRiskStep
): string {
  return `${risk.toUpperCase()}${next ? ` (${next.risk} from ${next.on})` : ''}${overrideMark(overriddenBy)}`;
}

/**
 * The row `Mitigation` of the block: `assisted` when any level of the mitigation is, else `manual`, of a check or of
 * the plans of a finding. None when there is no level.
 */
function strategyRows(
  mitigations: Array<Pick<SecurityMitigationPlan, 'strategy'>>
): Rows {
  const strategy = overallStrategy(mitigations);
  return strategy ? [['Mitigation', strategy]] : [];
}

/** The row `Component` of a finding or a check that belongs to no realm; none for Access Management. */
function componentRows(component: SecurityComponent | undefined): Rows {
  return component && component !== 'am'
    ? [['Component', `${COMPONENT_NAMES[component]}, ${NO_REALM}`]]
    : [];
}

/** The row `Profile`, of a document that was read under another profile than the default one. */
function profileRows(profile: string): Rows {
  return profile === DefaultSecurityProfileId ? [] : [['Profile', profile]];
}

/** The row `Schedule` of a check that follows dates: the name of its schedule, and the steps of the profile in force. */
function scheduleRows(check: SecurityCheck): Rows {
  const { schedule, riskDates, risk } = check;
  if (!schedule || !riskDates) return [];
  const steps = [
    ...(riskDates.since ? [`${risk} since ${riskDates.since}`] : []),
    ...riskDates.rises.map((step) => `${step.risk} from ${step.on}`),
  ];
  return [
    ['Schedule', steps.length ? `${schedule}: ${steps.join(', ')}` : schedule],
  ];
}

/**
 * The colours that `describe` asks of the layout for the lines of a value, after it has laid the text out (the layout
 * paints labels, bar, heading and section titles itself): the word of the risk, as `scan` paints it, on the first line
 * of the `Risk` row only, and the note about a custom layer stays plain; the URL of a guide, as `scan --references`
 * paints it; and the key of an evidence entry in the list form, which is the first line of its item, with the colour
 * that the layout gives a label. What a tenant says never reaches this as a colour: the layout has written it out as
 * text already.
 *
 * The hook is given the label of a row (the title of the section for the items of a section), not the section itself,
 * so an evidence row whose key is `Risk` is painted like the real `Risk` row, one whose key is `Guides` and whose value
 * is a URL like a guide, and one whose key is `Evidence` gets the colour of a key on its first line. This is accepted:
 * it is a colour and nothing else (no text changes, the layout has written the value out already), and no bundled check
 * has such a key. A key so long that it wraps (on a terminal narrower than the key) has the colour on its first line
 * only: the hook cannot tell the other lines of the key from the lines of the value.
 */
function describePaint(risk: SecurityRisk): Paint['value'] {
  const word = risk.toUpperCase();
  return (line, label, index) => {
    if (label === 'Risk')
      return index === 0 && (line === word || line.startsWith(`${word} (`))
        ? `${formatRisk(risk, word)}${line.slice(word.length)}`
        : line;
    if (label === 'Evidence') return index === 0 ? c.heading(line) : line;
    return label === 'Guides' && /^https?:\/\/\S+$/.test(line)
      ? c.command(line)
      : line;
  };
}

/** The warning that a check without an explanation prints on stderr: the row `Impact` has nothing to say. */
const NO_EXPLANATION =
  "Impact: No explanation supplied by this check's author. Provide explanation and riskRationale in its JSON definition.";

/** The rows `Severity` and `Impact` of a finding or a check. */
function explanationRows(
  subject: Pick<SecurityCheck, 'explanation' | 'riskRationale'>
): Rows {
  const rows: Rows = [];
  if (subject.riskRationale) rows.push(['Severity', subject.riskRationale]);
  if (subject.explanation) rows.push(['Impact', subject.explanation]);
  return rows;
}

/**
 * A console route of a catalogue layer with its placeholders filled in for one finding: `<journey>`, or the last part
 * of another subject type (`<client>` for an `oauth2-client`), is the name of the subject, and `<realm>` the realm of
 * the finding. Any other text in angle brackets stays as it is. The layout writes the result out as text.
 */
function filledRoute(route: string, finding: SecurityFinding): string {
  const { type, id } = finding.subject;
  return route.replace(
    /<([a-z0-9]+(?:-[a-z0-9]+)*)>/g,
    (placeholder: string, word: string) => {
      if (word === type || type.endsWith(`-${word}`)) return id;
      if (word === 'realm' && finding.realm) return finding.realm;
      return placeholder;
    }
  );
}

/**
 * The rows for the ways to do a mitigation by hand. `manual.docs` and `check.guide` are already in the guides. The
 * checks that come with Frodo give no console route (menus change); a layer of a customer may, and for a finding its
 * placeholders are filled in.
 */
export function routeRows(
  manual: SecurityMitigation['manual'],
  finding?: SecurityFinding
): Rows {
  const rows: Rows = [];
  if (manual?.console)
    rows.push([
      'In the console',
      finding && typeof manual.console === 'string'
        ? filledRoute(manual.console, finding)
        : manual.console,
    ]);
  if (manual?.rest) rows.push(['Via REST', manual.rest]);
  return rows;
}

/**
 * One section for each mitigation of a finding, from the lowest level, with the rows that a single plan always had: its
 * summary, its steps, its preconditions and its manual routes, and its strategy when levels are shown. The
 * preconditions are shown as the library gives them (the plan of a hard stop holds the sentence of the library among
 * them).
 */
function planSections(
  finding: SecurityFinding,
  connection: string | undefined
): DocumentPart[] {
  const plans = finding.mitigation;
  const levels = showsLevels(plans);
  return plans.map((plan) => {
    const rows: Rows = [['Summary', plan.summary]];
    if (levels) rows.push(['Mitigation', plan.strategy]);
    if (plan.steps.length)
      rows.push([
        'Steps',
        plan.steps.map((step) => labelledLine(step.op, stepText(step))),
      ]);
    if (plan.preconditions?.length)
      rows.push([
        'Preconditions',
        plan.preconditions.map((precondition) =>
          labelledLine(precondition.kind, precondition.message)
        ),
      ]);
    rows.push(...routeRows(plan.manual, finding));
    return {
      section: mitigationLabel(plan, levels),
      rows,
      // only a level that frodo can apply has a command
      lines:
        plan.strategy === 'assisted'
          ? [`Run: ${mitigateCommand(finding.id, plan, connection)}`]
          : [],
    };
  });
}

/**
 * One section for each mitigation of a check, from the lowest level. A check that has one level shows its summary and
 * its manual routes, as it did before levels; a check that has several shows, for each level, its strategy and its
 * preconditions too, as the check lists them.
 */
function entrySections(entries: SecurityMitigationEntry[]): DocumentPart[] {
  const levels = showsLevels(entries);
  return entries.map((entry) => {
    const rows: Rows = [['Summary', entry.summary]];
    if (levels) {
      rows.push(['Mitigation', entry.strategy]);
      if (entry.preconditions?.length)
        rows.push([
          'Preconditions',
          entry.preconditions.map((precondition) =>
            labelledLine(precondition.kind, precondition.message)
          ),
        ]);
    }
    rows.push(...routeRows(entry.manual));
    return { section: mitigationLabel(entry, levels), rows };
  });
}

/**
 * The guides: each one is its title and, on a line of its own below it, its URL, which the layout never cuts, so that it
 * can be copied. A guide that has no title is named by its reference, and one that has no URL says so.
 */
function guidesSection(
  guides: SecurityDocumentation[] | undefined
): DocumentPart[] {
  if (!guides?.length) return [];
  return [
    {
      section: 'Guides',
      items: guides.map(
        (guide) =>
          `${guide.title ?? `Unresolved documentation reference: ${guide.reference}`}\n${guide.url || 'No URL is registered for this reference.'}`
      ),
    },
  ];
}

/**
 * The widest evidence key that shares its label column with the rest of the document. The key of a finding of a
 * bundled check can be 50 characters long (`signEncOAuth2ClientConfig.idTokenEncryptionEnabled`): as a label it would
 * widen the column of every row, or be cut. With a longer key the whole section is a list instead, the key on a line
 * of its own and its value below it, as the guides are.
 */
const EVIDENCE_LABEL_LIMIT = 16;

/** What a value that cannot be written as text is shown as: the layout says the same for a getter that throws. */
const CANNOT_BE_SHOWN = '[cannot be shown]';

/**
 * The value of one evidence entry as lines of text (an empty value has none): what the layout shows on a row. What
 * the library describes is a copy of plain data (a function, a getter or a revoked proxy never gets here), but a
 * value can still be one that JSON cannot write (a cycle, a big integer): it is said so, it does not stop the
 * description.
 */
function evidenceLines(value: unknown): string[] {
  try {
    if (value === undefined || value === null) return [];
    if (typeof value === 'string') return [value];
    if (typeof value !== 'object') return [String(value)];
    if (
      Array.isArray(value) &&
      value.every((item) => item === null || typeof item !== 'object')
    )
      return value.map((item) => (item === null ? '' : String(item)));
    return [spacedJson(value) ?? CANNOT_BE_SHOWN];
  } catch {
    return [CANNOT_BE_SHOWN];
  }
}

/**
 * An evidence key as it is written: the control characters written out as the layout writes them, the spaces at its
 * start written as `\x20` (a key that starts with spaces would print at the indentation of a value, or of a nested
 * row), and a key of nothing as `""`, so that it is a key and not a gap. A key that is written `\x20x` itself reads the
 * same as the key ` x`: that is inherent to writing a character out, and `--json` tells them apart.
 */
function evidenceKey(key: string): string {
  const written = neutralise(key).replace(/^ +/, (spaces) =>
    '\\x20'.repeat(spaces.length)
  );
  return written === '' ? '""' : written;
}

/** Whether an item of a list is no object: such a list is shown one item to a line, any other as one JSON text. */
const isScalar = (item: unknown): boolean =>
  item === null || typeof item !== 'object';

/**
 * Whether an item of a list of scalars has no text: `null`, `undefined` and a string that the layout writes as nothing
 * but spaces and line breaks. A control character is text, because the layout writes it out (`\x0d`, `\u{2028}`,
 * `\u{feff}`): such an item is kept, as it is on a row.
 */
const hasNoText = (item: unknown): boolean =>
  item === undefined ||
  item === null ||
  (typeof item === 'string' &&
    item.split(/\r\n|\n/).every((line) => neutralise(line).trim() === ''));

/**
 * A list of scalars without the items at its end that have no text. The layout drops the blank lines at the end of a
 * value, so the list form cannot show them: the rows form leaves them out too, and both forms say the same. A list that
 * holds an object is one JSON text, the same as `--json` has: it is left as it is, and so is anything that is no list.
 */
function withoutTrailingEmpty(value: unknown): unknown {
  try {
    if (!Array.isArray(value) || !value.every(isScalar)) return value;
    let end = value.length;
    while (end > 0 && hasNoText(value[end - 1])) end -= 1;
    return end === value.length ? value : value.slice(0, end);
  } catch {
    return value;
  }
}

/**
 * The entries of the evidence, in the order of the library, as the two forms of the section show them: the key as it is
 * written and the value that is read once, in one place, for both forms. A value that cannot be read (a getter that
 * throws) is `[cannot be shown]` in both, and so is a value that is a cycle (the rows form printed `[circular]` for it
 * before, the list form did not): the library describes a copy of plain data, so neither can come from a tenant, and the
 * rows are cut apart from their object, which is where the layout knows what it has met. Nothing when there are no
 * entries to read because the evidence is no object with keys (`null`, a list, a scalar): the layout shows what it can
 * of that, as it did. Throws when the evidence is an object that cannot be read at all.
 */
function evidenceEntries(
  evidence: SecurityFinding['evidence']
): Array<[string, unknown]> | undefined {
  if (
    typeof evidence !== 'object' ||
    evidence === null ||
    Array.isArray(evidence)
  )
    return undefined;
  return Object.keys(evidence).map((key): [string, unknown] => {
    try {
      return [evidenceKey(key), withoutTrailingEmpty(evidence[key])];
    } catch {
      return [evidenceKey(key), CANNOT_BE_SHOWN];
    }
  });
}

// ---- the path and the verdict of a journey finding
//
// A finding of a journey has its way to Success in the evidence `path`, as the labels of the library,
// `name[NodeType]outcome` (a long way is cut in the middle by the marker `[n steps not shown]`, and a journey that the
// analysis could not follow has a marker in brackets instead of a way), and what the analysis concluded in `verdict`.
// Where other ways are as serious, the library gives up to four of them in `otherPaths`, each like `path`, the number
// of further ones that it found in `morePaths`, and `morePathsIsMinimum` when there may be still more.
// The description shows each way as a table, from Start to Success, and says what the verdict means. Only this text
// changes: the finding, a baseline and `--json` hold what the library says.

/**
 * The verdicts of the journey analysis of the library (`src/ops/security/Journeys/Analysis.ts`): what each means, and,
 * for a verdict that has a way to Success, how that way reaches it. `docs/SECURITY_WORKFLOW.md` lists the meanings.
 */
const VERDICTS: Record<string, { meaning: string; ending?: string }> = {
  GATED: {
    meaning: 'every way to Success passes a step that proves who is asking',
  },
  PROBABLY_GATED: {
    meaning:
      'every way to Success that no known proof guards passes a custom step that seems to decide',
    ending:
      'reached past a custom step that seems to decide, and no known proof',
  },
  UNGATED_POSSIBLE: {
    meaning:
      'a way to Success that no known proof guards passes a step that the scan cannot judge, or the journey is too large to follow',
    ending: 'reached past no step that is known to prove who is asking',
  },
  UNGATED_DEFINITE: {
    meaning:
      'a way reaches Success with no proof of who is asking, through steps that the scan understands',
    ending: 'reached with no proof of who is asking',
  },
  EMAIL_LINK_NOT_BOUND: {
    meaning:
      'the only proof on a way to Success is an emailed link that is not shown to belong to the account',
    ending:
      'reached with only an emailed link, not shown to belong to the account, as proof',
  },
  GATE_CONDITION: {
    meaning:
      'Success is reached through a side exit of a proof step, such as for an expired password',
    ending: 'reached through a side exit of a proof step',
  },
  NO_SUCCESS_PATH: { meaning: 'the journey cannot reach Success' },
};

/** How a way ends that goes through a gate outcome that should deny: the library says so in `denyReachesSuccess`. */
const DENIED_ENDING =
  'reached through an outcome of a proof step that should deny';

/** The marker of the steps that the library leaves out of the middle of a long way, and how many they are. */
const CUT_MARKER = /^\[(\d+) steps not shown\]$/;

/** Whether a label of a path is that marker: a way that was cut is still whole. */
const isCutMarker = (label: unknown): boolean =>
  typeof label === 'string' && CUT_MARKER.test(label);

const PATH_HEAD = ['#', 'Node type', 'Node', 'Outcome'];
/** The columns of that table that wrap on a narrow terminal: the outcome (the comment of `Success`), then the node. */
const PATH_WRAPS = [3, 2];
/** The node types of the first and the last row of the table, which are no steps of the path of the library. */
const ENTRY_NODE_TYPE = 'EntryNode';
const SUCCESS_NODE_TYPE = 'SuccessOutcomeNode';

/**
 * One path of a journey finding as a section: a table of the position on the way (`#`), the node type, the node and the
 * outcome that leaves it, from `Start` to `Success` with how it is reached. A label that is no step (the marker of the
 * steps left out, or anything else) is a row of its own without a number, and after the marker the positions go on past
 * the steps that it stands for. `Success` is written only for a path that is whole, every
 * line a step or that marker, and only when the verdict says that the path reaches it. A path that holds no step at all
 * (a journey that was not verified or not analysed) is written as it is. On a terminal too narrow for the table, each
 * node is an item of two lines: its number and name, then its node type and outcome.
 */
function journeyPathSection(
  title: string,
  labels: readonly unknown[],
  ending: string | undefined
): DocumentPart {
  const lines = labels.map((label): string[] | string => {
    const step = typeof label === 'string' ? labelParts(label) : undefined;
    return step
      ? [
          step.type,
          step.name || '(no name)',
          step.outcome.replace(CHILD_NODE_PREFIX, ''),
        ].map((cell) => neutralise(cell))
      : neutralise(evidenceLines(label).join(' '));
  });
  if (!lines.some(Array.isArray))
    return { section: title, text: lines.join('\n') };
  const whole = labels.every(
    (label, index) => Array.isArray(lines[index]) || isCutMarker(label)
  );
  const nodes = [
    [ENTRY_NODE_TYPE, 'Start', ''],
    ...lines,
    ...(whole && ending ? [[SUCCESS_NODE_TYPE, 'Success', ending]] : []),
  ];
  const rows: string[][] = [];
  const narrow: string[] = [];
  let number = 0;
  for (const node of nodes) {
    if (!Array.isArray(node)) {
      number += Number(CUT_MARKER.exec(node)?.[1] ?? 0);
      rows.push(['', '', node, '']);
      narrow.push(node);
      continue;
    }
    const [type, name, outcome] = node;
    number += 1;
    rows.push([String(number), type, name, outcome]);
    narrow.push(
      `${number}. ${name}\n${type}${outcome ? ` -> ${outcome}` : ''}`
    );
  }
  return {
    section: title,
    table: { head: PATH_HEAD, rows, wraps: PATH_WRAPS, narrow },
  };
}

/** The members of the evidence that say what other ways there are than `path`. */
const OTHER_PATHS_EVIDENCE = ['otherPaths', 'morePaths', 'morePathsIsMinimum'];

/**
 * The other ways of a journey finding: the ways of `otherPaths`, and the line that says that there are more than are
 * shown, when there are. Nothing when the evidence has no `otherPaths`, or one of the three members is of another shape
 * than the library gives: they then stay with the other entries.
 */
function otherWays(
  value: (name: string) => unknown
): { paths: unknown[]; more?: string } | undefined {
  const others = value('otherPaths');
  const counted = value('morePaths') ?? 0;
  const minimum = value('morePathsIsMinimum') ?? false;
  if (
    !Array.isArray(others) ||
    typeof counted !== 'number' ||
    !Number.isSafeInteger(counted) ||
    counted < 0 ||
    typeof minimum !== 'boolean'
  )
    return undefined;
  // `Array.from`, so that a missing item of a list is no way either
  const paths = Array.from(others, withoutTrailingEmpty);
  if (!paths.every((path) => Array.isArray(path) && path.length > 0))
    return undefined;
  if (counted > 0)
    return {
      paths,
      more: `and ${minimum ? 'at least ' : ''}${counted} more`,
    };
  return { paths, more: minimum ? 'there may be more' : undefined };
}

/**
 * The evidence of a journey finding: the meaning of its verdict beside the verdict, and its ways as sections of their
 * own, `Journey path` when `path` is the only one, else `Path 1` (that of `path`), `Path 2` and so on, with the line
 * about further ways after the last. Evidence that is not of this shape, and a path that is empty, stay with the other
 * entries.
 */
function journeyEvidence(entries: Array<[string, unknown]>): {
  entries: Array<[string, unknown]>;
  paths: DocumentPart[];
} {
  const value = (name: string): unknown =>
    entries.find(([key]) => key === name)?.[1];
  const verdict = value('verdict');
  const known =
    typeof verdict === 'string' && Object.hasOwn(VERDICTS, verdict)
      ? VERDICTS[verdict]
      : undefined;
  const labels = value('path');
  const described = entries.map(([key, item]): [string, unknown] =>
    key === 'verdict' && known
      ? [key, `${verdict}: ${known.meaning}`]
      : [key, item]
  );
  if (!Array.isArray(labels) || labels.length === 0)
    return { entries: described, paths: [] };
  const ending =
    known?.ending && value('denyReachesSuccess') === true
      ? DENIED_ENDING
      : known?.ending;
  const others = otherWays(value);
  const ways = [labels, ...((others?.paths ?? []) as unknown[][])];
  // the ways are numbered when there is something to say of another one
  const numbered = ways.length > 1 || others?.more !== undefined;
  const paths = ways.map((way, index) =>
    journeyPathSection(
      numbered ? `Path ${index + 1}` : 'Journey path',
      way,
      ending
    )
  );
  if (others?.more) paths.push({ section: '', text: others.more });
  const shown = others ? ['path', ...OTHER_PATHS_EVIDENCE] : ['path'];
  return {
    entries: described.filter(([key]) => !shown.includes(key)),
    paths,
  };
}

/** The evidence entries as a section: rows with the rest of the document, or a list when a key is too long for a label. */
function evidenceSection(entries: Array<[string, unknown]>): DocumentPart {
  if (!entries.some(([key]) => displayWidth(key) > EVIDENCE_LABEL_LIMIT))
    return { section: 'Evidence', rows: entries };
  return {
    section: 'Evidence',
    items: entries.map(([key, value]) =>
      [key, ...evidenceLines(value)].join('\n')
    ),
  };
}

/**
 * The evidence of a finding, and for a journey finding its ways after it. Evidence that cannot be read (a revoked proxy,
 * keys that throw) is one line that says so; the rest of the finding is printed.
 */
function evidenceSections(finding: SecurityFinding): DocumentPart[] {
  const { evidence } = finding;
  let entries: Array<[string, unknown]> | undefined;
  try {
    entries = evidenceEntries(evidence);
  } catch {
    return [{ section: 'Evidence', text: CANNOT_BE_SHOWN }];
  }
  if (entries === undefined) return [{ section: 'Evidence', rows: evidence }];
  if (finding.subject.type !== 'journey') return [evidenceSection(entries)];
  let shown: ReturnType<typeof journeyEvidence>;
  try {
    shown = journeyEvidence(entries);
  } catch {
    // a path that cannot be read stays an evidence entry, as the layout shows it
    return [evidenceSection(entries)];
  }
  return [evidenceSection(shown.entries), ...shown.paths];
}

/**
 * What a comparison with the baseline says of a finding beside its status, as a section of its own: nothing when it
 * says nothing more, so that a finding without a baseline is described as before.
 */
function baselineSection(finding: SecurityComparedFinding): DocumentPart[] {
  const rows: Rows = [];
  if (finding.dated)
    rows.push(['Risk rose', `on ${finding.dated}, by the dates of the check`]);
  if (finding.newSteps?.length)
    rows.push(['New steps', finding.newSteps.map(newStepText)]);
  if (finding.changed?.length) rows.push(['Changed', finding.changed]);
  if (finding.supersedes?.length) rows.push(['Supersedes', finding.supersedes]);
  if (!finding.reduced && !rows.length) return [];
  const status = [finding.status, ...baselineMarks(finding)].join(', ');
  return [{ section: 'Baseline', rows: [['Status', status], ...rows] }];
}

/** The document of a finding, read under this profile; `asOf` is the day of a preview, which the block names. */
function findingParts(
  finding: SecurityComparedFinding,
  profile: string,
  asOf?: string,
  connection?: string
): DocumentPart[] {
  const block: Rows = [['Check', finding.check]];
  if (finding.familyLabel) block.push(['Family', finding.familyLabel]);
  block.push(
    ...componentRows(finding.component),
    [
      'Risk',
      riskText(finding.risk, finding.riskOverriddenBy, finding.schedule?.next),
    ],
    ...strategyRows(finding.mitigation),
    ...profileRows(profile),
    ...(asOf ? ([['Evaluated', `${asOf}, a preview`]] as Rows) : []),
    ['Definition', definitionLabel(finding.origin)],
    ['Subject', subjectText(finding.subject)],
    ...explanationRows(finding)
  );
  return [
    { heading: `${finding.id}: ${finding.title}` },
    // a section without a title: the layout puts a block directly under the heading, the mocks leave a blank line
    { section: '', rows: block },
    ...baselineSection(finding),
    ...evidenceSections(finding),
    ...planSections(finding, connection),
    ...guidesSection(
      finding.documentation ??
        finding.guide?.map((reference) => ({ reference }))
    ),
  ];
}

/** The document of a check, as this profile loads it. */
function checkParts(check: SecurityCheck, profile: string): DocumentPart[] {
  const block: Rows = [
    ['Check', check.id],
    ['Family', check.familyLabel ?? check.family],
    ...componentRows(check.component),
    [
      'Risk',
      riskText(check.risk, check.riskOverriddenBy, check.riskDates?.rises[0]),
    ],
    ...strategyRows(check.mitigation),
    ...scheduleRows(check),
    ...profileRows(profile),
    ['Definition', definitionLabel(check.origin)],
    ['Configuration source', check.read],
    ['Deployments', check.applies.deployments.join(', ')],
    ['Requires', `frodo-lib >= ${check.requires.lib}`],
  ];
  if (check.requires.cli)
    block.push(['Requires', `frodo-cli >= ${check.requires.cli}`]);
  block.push(...explanationRows(check));
  if (check.basis) block.push(['Review note', check.basis]);
  return [
    { heading: check.name ?? check.title },
    { section: '', rows: block },
    ...entrySections(check.mitigation),
    ...guidesSection(
      check.documentation ?? check.guide?.map((reference) => ({ reference }))
    ),
  ];
}

/**
 * The lines that are not part of the document and go to stderr after it: the missing explanation, and the warning of
 * each plan. When the plans are listed by level, a warning says which level it is for.
 */
function descriptionWarnings(
  subject: Pick<SecurityCheck, 'explanation'>,
  plans: SecurityMitigationPlan[] = []
): string[] {
  const levels = showsLevels(plans);
  const warnings = subject.explanation ? [] : [NO_EXPLANATION];
  for (const plan of plans) {
    if (plan.warning) {
      const label = mitigationLabel(plan, levels).replace(
        /^Mitigation/,
        'Warning'
      );
      warnings.push(`${label}: ${neutralise(plan.warning)}`);
    }
  }
  return warnings;
}

/**
 * Print the document of a finding or a check, and its warnings after it. Anything that is not a scalar or a list of
 * scalars (an object in the evidence) is one wrapped JSON text on its row, never a group of rows: `maxDepth: 0`.
 */
function printDescription(
  parts: DocumentPart[],
  risk: SecurityRisk,
  warnings: string[]
): void {
  printDocument(parts, {
    maxDepth: 0,
    paint: { value: describePaint(risk) },
  });
  // stderr is a terminal of its own width, which is not the width of stdout: a warning is broken at its spaces there, as
  // the document is, and written whole when stderr is a file or a pipe
  const columns = process.stderr.isTTY ? process.stderr.columns : undefined;
  for (const warning of warnings)
    for (const line of wrapToWidth(warning, columns))
      printMessage(line, 'warn');
}

/**
 * Whether the baseline holds a record of another journey check about the journey of this finding that is not gone
 * yet: the finding may then take the place of that record, which a scan of the realm says (`Supersedes`) and a
 * search by id does not. The realm is not compared: a record may write it in another way than a finding does
 * (`alpha`, `/alpha/`), and a record of another realm costs no more than a scan that was not needed.
 */
function mayTakeThePlaceOfARecord(
  finding: SecurityComparedFinding,
  baseline: SecurityBaseline | null
): boolean {
  if (finding.subject.type !== 'journey') return false;
  return Object.values(baseline?.findings ?? {}).some(
    (record) =>
      record.check !== finding.check &&
      record.subject?.type === 'journey' &&
      record.subject.id === finding.subject.id &&
      !record.gone
  );
}

/**
 * What `describe` asks of one realm: the library's `find`, which searches the finding that the id names and reads what
 * that finding needs, not the whole realm. The finding is the one that a scan makes, with its status against the
 * baseline; a finding that may take the place of a record of another journey check is taken from a scan instead.
 */
export async function findInRealm(
  options: SecurityOptions,
  local: LocalOptions,
  realm: string,
  baseline: SecurityBaseline | null
): Promise<FoundInRealm> {
  const found = await frodo.security.find(options.findingId, {
    realm,
    baseline,
    layers: local.layers,
    policy: local.policy,
    profile: local.profile,
    asOf: options.asOf,
    versions: runtimeVersions(options),
    readSource: options.readSource,
    listers: options.listers,
  });
  // the findings of exactly this id, as the filter of a scan takes them: digits that fit two findings name neither
  const findings = found.findings.filter(
    (finding) => finding.id === options.findingId
  );
  // a check of a layer can have subjects that are in no list that the library searches by id: the scan answers then.
  // A check that comes with Frodo is not searched only when its list cannot be read, which stops a scan too
  if (
    findings.some((finding) => mayTakeThePlaceOfARecord(finding, baseline)) ||
    (!findings.length &&
      local.layers.length > 0 &&
      found.located.unsearched?.length)
  ) {
    const report = await frodo.security.scan({
      ...scanArguments(local, options, realm),
      baseline,
      findingIds: [options.findingId],
    });
    return {
      findings: report.findings,
      exitCode: report.exitCode,
      complete: !report.coverage.sourcesUnreadable.length,
    };
  }
  return { findings, exitCode: 0, complete: found.coverage.complete };
}

/**
 * Describe one finding in full by looking it up in the realm it belongs to: the realm that is named, or every
 * realm in turn when none is (a finding id does not say which realm it is in).
 */
export async function describeSecurityFinding(
  options: SecurityOptions
): Promise<boolean> {
  if (!options.findingId) {
    printMessage('A finding id is required', 'error');
    return false;
  }
  let local: LocalOptions;
  let baseline: LoadedBaseline | null;
  try {
    local = localOptions(options);
    baseline = readBaselineIfAny(options);
  } catch (error) {
    printError(error, `Error describing finding ${options.findingId}`);
    return false;
  }
  if (baseline && !belongsToThisEnvironment(baseline, options)) return false;
  const run = await overRealms(options, local, {
    ask: (path) => findInRealm(options, local, path, baseline?.data ?? null),
    stopWhen: (answer) => answer.findings.length > 0,
  });
  if ('refused' in run) return false;
  let profile = DefaultSecurityProfileId;
  if (run.reports.length) {
    try {
      // what a scan says besides its findings, the catalogue, the profile and the deployment type: a scan of no check
      // reads nothing
      const basis = await frodo.security.scan({
        ...scanArguments(local, options, namedRealm(options)),
        checks: [],
      });
      profile = basis.profile.id;
      await printRunNotes([basis], options, local);
    } catch (error) {
      printScanError(error, `Error describing finding ${options.findingId}`);
      return false;
    }
  }
  const report = run.reports.find((candidate) => candidate.findings.length);
  if (!report) {
    printMessage(`Finding not found: ${options.findingId}`, 'error');
    return false;
  }
  try {
    // the description is a copy of the finding, with what the comparison with the baseline said of it
    const description = frodo.security.describe(
      report.findings[0]
    ) as SecurityComparedFinding;
    if (options.json)
      printMessage(JSON.stringify(description, null, 2), 'data');
    else {
      printDescription(
        findingParts(description, profile, options.asOf, options.connection),
        description.risk,
        descriptionWarnings(description, description.mitigation)
      );
    }
    return true;
  } catch (error) {
    printError(error, `Error describing finding ${options.findingId}`);
    return false;
  }
}

/**
 * The ids of a list of checks, each once; with `skipped` those of the checks that were not loaded too. A definition
 * that was not loaded may give no id (none, a number, or the `(no id)` of the library), which is said on stderr.
 */
function printCheckIds(
  loaded: {
    checks: SecurityCheck[];
    notLoaded: SecurityScanReport['catalogue']['notLoaded'];
  },
  skipped: boolean | undefined
): void {
  const ids = loaded.checks.map((check) => oneLine(valueText(check.id)));
  // an entry of the scope `mitigation` is about a check that was loaded
  for (const entry of skipped ? loaded.notLoaded : []) {
    if (entry.scope !== 'check') continue;
    const id = typeof entry.id === 'string' ? oneLine(entry.id) : '';
    if (id && id !== '(no id)') ids.push(id);
    else
      printMessage(
        `WARNING a check of ${oneLine(entry.layer)} that was not loaded has no id and is not listed`,
        'warn'
      );
  }
  for (const id of new Set(ids)) printMessage(id, 'data');
}

/**
 * List loaded security checks without contacting a tenant: their ids, one to a line, or with `long` their table.
 * What the profile lowers or does not run, and what was not loaded, is warned about in both.
 */
export async function listSecurityChecks(
  options: SecurityOptions
): Promise<boolean> {
  try {
    const { loaded, customLayerWarnings, local } = loadSecurityChecks(options);
    printCatalogueWarnings(loaded, customLayerWarnings);
    printProfileNotes(loaded.profile);
    await printPolicyNotes(options, local);
    if (options.json) {
      printMessage(JSON.stringify(loaded, null, 2), 'data');
      return true;
    }
    if (!options.long) {
      printCheckIds(loaded, options.skipped);
      return true;
    }
    printProfileName(loaded.profile.id);
    printMessage(`Evaluated: ${loaded.evaluatedOn}`, 'data');
    const table = createTable([
      'Name',
      'Id',
      'Family',
      'Risk',
      'Next risk',
      'Origin',
      'Mitigation',
      'Min lib',
    ]);
    for (const check of loaded.checks) {
      const next = check.riskDates?.rises[0];
      table.push([
        check.name ?? check.id,
        check.id,
        check.family,
        check.risk,
        next ? `${next.risk} from ${next.on}` : '-',
        check.origin ?? 'frodo',
        overallStrategy(check.mitigation) ?? '-',
        check.requires.lib,
      ]);
    }
    if (options.skipped) {
      for (const entry of loaded.notLoaded) {
        table.push([
          entry.id,
          entry.id,
          '-',
          '-',
          '-',
          entry.layer,
          `not loaded (${entry.scope})`,
          entry.reason,
        ]);
      }
    }
    printMessage(table.toString(), 'data');
    return true;
  } catch (error) {
    printError(error, 'Error listing security checks');
    return false;
  }
}

/** Describe one loaded check, including its full data definition and tests. */
export async function describeSecurityCheck(
  id: string,
  options: SecurityOptions
): Promise<boolean> {
  try {
    const { loaded, customLayerWarnings, local } = loadSecurityChecks(options);
    const check = loaded.checks.find((entry) => entry.id === id);
    if (!check) {
      printMessage(
        loaded.profile.notRun.includes(id)
          ? `Check ${id} is not run by the profile ${loaded.profile.id}`
          : `Check not found or not loaded: ${id}`,
        'error'
      );
      return false;
    }
    if (options.json) {
      printMessage(JSON.stringify(check, null, 2), 'data');
    } else {
      printDescription(
        checkParts(check, loaded.profile.id),
        check.risk,
        descriptionWarnings(check)
      );
    }
    printCatalogueWarnings(loaded, customLayerWarnings);
    printProfileNotes(loaded.profile, id);
    await printPolicyNotes(options, local);
    return true;
  } catch (error) {
    printError(error, `Error describing security check ${id}`);
    return false;
  }
}

/** Whether the JSON of a file is a profile document and not a layer of checks. */
function isProfileDocument(value: unknown): value is SecurityProfile {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'profile'
  );
}

/**
 * The answers of one validation for each profile file as one: every problem once, and a test that fails under any of
 * the profiles fails (a test of a check of a layer runs with the policy values of the profile). The same checks are
 * loaded and tested in each, in the same order.
 */
function mergedValidation(
  results: SecurityChecksValidationResult[]
): SecurityChecksValidationResult {
  if (results.length === 1) return results[0];
  return {
    ...results[0],
    problems: [...new Set(results.flatMap((result) => result.problems))],
    testResults: results[0].testResults.map(
      (test, index) =>
        results
          .map((result) => result.testResults[index])
          .find((other) => other && !other.ok) ?? test
    ),
    ok: results.every((result) => result.ok),
  };
}

/** Validate local catalogue layers, profile files and all inline mitigation simulations. */
export async function validateSecurityChecks(
  files: string[],
  options: SecurityOptions
): Promise<0 | 1> {
  try {
    // the files name what is validated: a profile of the configuration has no part in it
    const local = localOptions(
      { ...options, catalogue: [] },
      { withProfile: false }
    );
    const documents = files.map((file) => ({
      file,
      document: readJson<unknown>(file),
    }));
    const profiles = documents.filter((entry) =>
      isProfileDocument(entry.document)
    );
    const layers = [
      ...local.layers,
      ...documents
        .filter((entry) => !isProfileDocument(entry.document))
        .map((entry) => entry.document as SecurityCatalogueInput),
    ];
    // the library validates one profile at a time, together with the layers
    const results: SecurityChecksValidationResult[] = [];
    for (const entry of profiles.length ? profiles : [undefined])
      results.push(
        await frodo.security.checks.validate({
          layers,
          policy: local.policy,
          profile: entry?.document as SecurityProfile | undefined,
          versions: runtimeVersions(options),
        })
      );
    const result = mergedValidation(results);
    // the problems and the definitions not loaded are what this command is for: the text prints each once, below,
    // and not once more as a warning of the catalogue
    printCatalogueWarnings(
      options.json ? result : { ...result, problems: [], notLoaded: [] },
      true
    );
    if (options.json) printMessage(JSON.stringify(result, null, 2), 'data');
    else {
      for (const problem of result.problems) printMessage(problem, 'error');
      for (const entry of result.notLoaded) {
        printMessage(`WARNING ${entry.id}: ${entry.reason}`, 'warn');
      }
      for (const test of result.testResults) {
        if (!test.ok) {
          printMessage(
            `FAIL ${test.check} :: ${test.name}: ${test.detail}`,
            'error'
          );
        }
      }
      // a library release without notes has none
      for (const note of (result as { notes?: string[] }).notes ?? [])
        printMessage(note, 'info');
      for (const entry of profiles)
        printMessage(`Validated the profile file ${entry.file}`, 'data');
      printMessage(
        `${result.testResults.filter((test) => test.ok).length}/${result.testResults.length} inline tests passed; ${result.problems.length} definition problems`,
        'data'
      );
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    printError(error, 'Error validating security catalogue');
    return 1;
  }
}

/** Report bundled catalogue and current tool-version status locally. */
export async function statusSecurityChecks(
  options: SecurityOptions
): Promise<boolean> {
  try {
    const local = localOptions(options);
    const status = frodo.security.checks.status({
      layers: local.layers,
      policy: local.policy,
      profile: local.profile,
      versions: runtimeVersions(options),
    });
    if (options.json) printMessage(JSON.stringify(status, null, 2), 'data');
    else {
      printMessage(`Catalogue: ${status.version}`, 'data');
      printMessage(`Tool: ${JSON.stringify(status.versions)}`, 'data');
      printProfileName(status.profile.id);
      printMessage(`Evaluated: ${status.evaluatedOn}`, 'data');
      for (const layer of status.layers) {
        printMessage(
          `${layer.name} (${layer.origin}): ${layer.checks}/${layer.declared} checks; sha256 ${layer.sha256}`,
          'data'
        );
      }
      for (const entry of status.notLoaded) {
        printMessage(`WARNING ${entry.id}: ${entry.reason}`, 'warn');
      }
    }
    printCatalogueWarnings(
      { ...status, problems: [] },
      local.customLayerWarnings
    );
    printProfileNotes(status.profile);
    await printPolicyNotes(options, local);
    return true;
  } catch (error) {
    printError(error, 'Error reading security catalogue status');
    return false;
  }
}

/**
 * Why a baseline must not be written from a run, or undefined when it may be: every realm was scanned, no
 * source was unreadable, and a check ran in every realm (a baseline made from a scan in which nothing ran
 * would say that nothing is wrong).
 */
function refusalToWrite(
  run: RealmRun,
  verb: 'create' | 'update'
): string | undefined {
  if (run.failed || run.reports.some((report) => report.exitCode === 2))
    return `Refusing to ${verb} a baseline with incomplete coverage`;
  // what belongs to no realm can have nothing to run, on a deployment that does not offer it
  const idle = run.reports.find(
    (report) => !isNoRealmReport(report) && report.coverage.checksRun === 0
  );
  if (idle)
    return `Refusing to ${verb} a baseline: no check ran in ${idle.environment.realms.join(', ')}`;
  return undefined;
}

/**
 * Scans the realms for a baseline that is written: the realms are chained, so that the baseline of the last
 * scan holds the records of every realm.
 * @returns the baseline to write and the report of each realm, or undefined when nothing may be written
 */
async function scanForBaselineWrite(
  options: SecurityOptions,
  local: LocalOptions,
  baseline: SecurityBaseline | null,
  verb: 'create' | 'update'
): Promise<
  { baseline: SecurityBaseline; reports: SecurityScanReport[] } | undefined
> {
  const run = await scanRealms(options, local, {
    baseline,
    chain: true,
    scan: { pruneBaseline: options.prune },
  });
  if ('refused' in run) return undefined;
  await printRunNotes(run.reports, options, local);
  const refusal = refusalToWrite(run, verb);
  if (refusal) {
    printMessage(refusal, 'error');
    printUnreadableAdvice(run.reports);
    return undefined;
  }
  // a baseline records its profile: one that is not the default is named, as the header of a scan names it
  const { id } = run.reports[0].profile;
  if (id !== DefaultSecurityProfileId)
    printMessage(`The baseline is made with the profile ${id}`, 'info');
  return {
    baseline: run.reports[run.reports.length - 1].nextBaseline,
    reports: run.reports,
  };
}

/**
 * A write for a realm that is named leaves out what belongs to no realm, unless `--include-none-realm` says otherwise
 * (`--realm-only` says not to look at it). What is found there is counted and said, so that it is not taken for
 * nothing. It is looked at with the baseline as it was, which holds what was written for it before.
 * @param options the options of the command
 * @param local the local files of the run
 * @param previous the baseline that was there before the run, or null
 */
async function printNotWritten(
  options: SecurityOptions,
  local: LocalOptions,
  previous: SecurityBaseline | null
): Promise<void> {
  if (!namedRealm(options) || options.includeNoneRealm || options.realmOnly)
    return;
  const components = componentsWithoutRealm(options, local);
  if (!components.length) return;
  let report: SecurityScanReport;
  try {
    report = await frodo.security.scan({
      ...scanArguments(local, options, undefined),
      components,
      baseline: previous,
    });
  } catch (error) {
    printScanError(
      error,
      `Error looking at what has ${NO_REALM}; nothing of it was written`
    );
    return;
  }
  if (report.exitCode === 2)
    printMessage(
      `What has ${NO_REALM} could not be read completely (${report.coverage.sourcesUnreadable.map((source) => source.source).join(', ')}); nothing of it was written`,
      'warn'
    );
  const count = report.findings.filter(
    (finding) => finding.status === 'new' || finding.status === 'reopened'
  ).length;
  if (count)
    printMessage(
      `Not written: ${count} new or reopened ${count === 1 ? 'finding' : 'findings'} with ${noRealmTitle(report)}. To write them, run frodo security baseline update with --include-none-realm.`,
      'warn'
    );
  printUnreadableAdvice([report]);
}

/**
 * What an update changed that a person has to know, for each realm that has something: the findings that are reopened,
 * with the new steps, which the baseline holds from now on, and the findings that another record was superseded by;
 * how many records are gone, and which of them it removed (`--prune`); and the accepted findings that have more than
 * one way.
 */
function printUpdateChanges(reports: SecurityScanReport[]): void {
  for (const report of reports) {
    const findings = report.findings.filter(
      (finding) => finding.status === 'reopened' || finding.supersedes?.length
    );
    if (!findings.length && !report.gone.length && !report.multipleWays.length)
      continue;
    const inRealm = !isNoRealmReport(report);
    const path = inRealm
      ? oneLine(report.environment.realms.join(', '))
      : noRealmTitle(report);
    printMessage(c.realmHeading(`Baseline update: ${path}`), 'data');
    printMessage(
      `  Outcome: ${report.summary.total} finding(s), ${comparisonCounts((status) => report.summary.byStatus[status])}`,
      'data'
    );
    const removed = report.gone.filter(
      (record) => !Object.hasOwn(report.nextBaseline.findings, record.id)
    );
    if (removed.length) {
      printMessage(
        `  Removed from the baseline: ${removed.length} ${removed.length === 1 ? 'record' : 'records'}`,
        'data'
      );
      for (const record of removed)
        printMessage(`    ${goneLine(record)}`, 'data');
    }
    for (const finding of findings) {
      printMessage(findingLine(finding, inRealm), 'data');
      printComparisonDetail(finding);
    }
    printMultipleWays(report.multipleWays);
    if (findings.length)
      printMessage(
        c.muted(
          '  To accept one of these findings: frodo security baseline accept -i <finding-id> -b <file> --reason <text> --owner <who>'
        ),
        'data'
      );
  }
}

/** Create a baseline from a fresh scan, refusing to overwrite an existing file. */
export async function createSecurityBaseline(
  options: SecurityOptions
): Promise<boolean> {
  try {
    const file = baselineFile(options);
    if (pathExists(file)) {
      printMessage(
        `Baseline already exists: ${file}. To add a realm to it, use baseline update.`,
        'error'
      );
      return false;
    }
    const local = localOptions(options);
    // a baseline is written from what is there today: a day of --as-of has no part in a write
    const run = { ...options, asOf: undefined };
    const scanned = await scanForBaselineWrite(run, local, null, 'create');
    if (!scanned) return false;
    const saved = await saveBaseline(scanned.baseline, options);
    printMessage(`Created security baseline: ${saved}`, 'data');
    await printNotWritten(run, local, null);
    return true;
  } catch (error) {
    printError(error, 'Error creating security baseline');
    return false;
  }
}

/** Update an existing baseline from a fresh scan, optionally pruning resolved and superseded records. */
export async function updateSecurityBaseline(
  options: SecurityOptions
): Promise<boolean> {
  try {
    const previous = readBaseline(options);
    if (!previous) {
      printMessage(
        `Baseline does not exist: ${baselineFile(options)}`,
        'error'
      );
      return false;
    }
    if (!belongsToThisEnvironment(previous, options)) return false;
    const local = localOptions(options);
    const run = { ...options, asOf: undefined };
    const scanned = await scanForBaselineWrite(
      run,
      local,
      previous.data,
      'update'
    );
    if (!scanned) return false;
    const saved = await saveBaseline(scanned.baseline, options);
    printUpdateChanges(scanned.reports);
    if (profileChanged(scanned.reports[0], previous.data))
      printMessage(PROFILE_CHANGED, 'warn');
    printMessage(`Updated security baseline: ${saved}`, 'data');
    await printNotWritten(run, local, previous.data);
    return true;
  } catch (error) {
    printError(error, 'Error updating security baseline');
    return false;
  }
}

/**
 * The digest of the policy of a run. A preview (`--as-of`) returns no baseline that would hold it, so a scan of no
 * check, which reads nothing, is asked for it.
 */
async function policyDigest(
  options: SecurityOptions,
  local: LocalOptions,
  report: SecurityScanReport
): Promise<unknown> {
  if (!report.preview) return report.nextBaseline?.policySha256;
  const today = await frodo.security.scan({
    ...scanArguments(local, options, namedRealm(options)),
    asOf: undefined,
    checks: [],
    families: undefined,
  });
  return today.nextBaseline?.policySha256;
}

function baselineMetadataChanges(
  report: SecurityScanReport,
  baseline: SecurityBaseline,
  policySha256: unknown
): string[] {
  const changes: string[] = [];
  const previousTool = baseline.tool as
    { catalogue?: { layers?: { name: string; sha256: string }[] } } | undefined;
  const previousLayers = new Map(
    (previousTool?.catalogue?.layers ?? []).map((layer) => [
      layer.name,
      layer.sha256,
    ])
  );
  for (const layer of report.catalogue.layers) {
    const previous = previousLayers.get(layer.name);
    if (previous && previous !== layer.sha256)
      changes.push(`catalogue layer ${layer.name}`);
    previousLayers.delete(layer.name);
  }
  for (const removed of previousLayers.keys())
    changes.push(`catalogue layer ${removed} removed`);
  if (
    typeof baseline.policySha256 === 'string' &&
    baseline.policySha256 !== policySha256
  )
    changes.push('policy');
  if (profileChanged(report, baseline)) changes.push('profile');
  return changes;
}

/** Diff current findings against a baseline without modifying it. */
export async function diffSecurityBaseline(
  options: SecurityOptions
): Promise<0 | 1 | 2> {
  let local: LocalOptions;
  let baseline: LoadedBaseline | null;
  try {
    local = localOptions(options);
    baseline = readBaseline(options);
  } catch (error) {
    printError(error, 'Error diffing security baseline');
    printNoJsonReport(options);
    return exitCodeOfError(error);
  }
  if (!baseline) {
    printMessage(`Baseline does not exist: ${baselineFile(options)}`, 'error');
    printNoJsonReport(options);
    return 1;
  }
  if (!belongsToThisEnvironment(baseline, options)) {
    printNoJsonReport(options);
    return 1;
  }
  const run = await scanRealms(options, local, {
    baseline: baseline.data,
    onReport: (report) => {
      if (!options.json) printScanReport(report, undefined, false, true);
    },
  });
  if ('refused' in run) {
    printNoJsonReport(options);
    return run.refused;
  }
  let changes: string[] = [];
  if (run.reports.length) {
    try {
      changes = baselineMetadataChanges(
        run.reports[0],
        baseline.data,
        await policyDigest(options, local, run.reports[0])
      );
    } catch (error) {
      printScanError(error, 'Error diffing security baseline');
      printNoJsonReport(options);
      return 1;
    }
  }
  if (options.json) {
    printJsonReports(
      options,
      run.reports.map((report) => ({
        ...publicScanReport(report),
        metadataChanges: changes,
      }))
    );
  } else {
    if (!namedRealm(options)) printOverallScanReport(run.reports, run.total);
    for (const change of changes)
      printMessage(`Baseline metadata changed: ${change}`, 'warn');
  }
  await printRunNotes(run.reports, options, local);
  printUnreadableAdvice(run.reports);
  return exitCodeOf(run);
}

/**
 * How long what was just accepted holds: until the acceptance expires, or, when the risk of the finding rises on an
 * earlier day, until that day, on which the finding is reopened.
 */
function printHowLongItHolds(
  accepted: SecurityBaseline,
  previous: SecurityBaseline,
  findingId: string | undefined
): void {
  const ids = findingId
    ? [findingId]
    : Object.keys(accepted.findings).filter(
        (id) =>
          JSON.stringify(accepted.findings[id].acknowledgement) !==
          JSON.stringify(previous.findings[id]?.acknowledgement)
      );
  const ends = new Map<string, number>();
  for (const id of ids) {
    const record = accepted.findings[id];
    const expires = record?.acknowledgement?.expires;
    if (!expires) continue;
    const { next } = record;
    const end =
      next && next.on <= expires
        ? `${next.on}, when the risk rises to ${next.risk}`
        : expires;
    ends.set(end, (ends.get(end) ?? 0) + 1);
  }
  for (const [end, count] of ends)
    printMessage(
      `${count === 1 ? 'The acceptance holds' : `${count} acceptances hold`} until ${end}`,
      'info'
    );
}

/** Whether the risk of a record that the command names has risen since the record was written. */
function namesARisenRecord(
  baseline: SecurityBaseline,
  options: SecurityOptions
): boolean {
  const today = new Date().toISOString().slice(0, 10);
  return Object.entries(baseline.findings).some(
    ([id, record]) =>
      (options.findingId
        ? id === options.findingId
        : record.check === options.check) &&
      !record.gone &&
      !!record.next &&
      record.next.on <= today
  );
}

/** Accept one finding or whole check in a local baseline file. */
export async function acceptSecurityBaseline(
  options: SecurityOptions
): Promise<boolean> {
  let loaded: LoadedBaseline | null = null;
  try {
    loaded = readBaseline(options);
    if (!loaded) {
      printMessage(
        `Baseline does not exist: ${baselineFile(options)}`,
        'error'
      );
      return false;
    }
    const accepted = frodo.security.baseline.accept(loaded.data, {
      id: options.findingId,
      check: options.check,
      reason: options.reason,
      owner: options.owner,
      expires: options.expires,
      realm: namedRealm(options),
    });
    const saved = await saveBaseline(accepted, options);
    printMessage(`Accepted security finding(s) in: ${saved}`, 'success');
    printHowLongItHolds(accepted, loaded.data, options.findingId);
    return true;
  } catch (error) {
    printError(error, 'Error accepting security finding');
    if (loaded && namesARisenRecord(loaded.data, options))
      printMessage(
        'Run frodo security baseline update first: the baseline then holds the new risk, and the finding can be accepted with it.',
        'info'
      );
    return false;
  }
}
