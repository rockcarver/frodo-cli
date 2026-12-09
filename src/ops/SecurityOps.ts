import { existsSync, readdirSync } from 'node:fs';
import {
  frodo,
  state,
  type SecurityBaseline,
  type SecurityCatalogueInput,
  type SecurityCheck,
  type SecurityComparedFinding,
  type SecurityComparisonStatus,
  type SecurityDocumentation,
  type SecurityRisk,
  type SecurityScanReport,
  type SecuritySourceReader,
  type SecurityVersions,
} from '@rockcarver/frodo-lib';
import sanitizeFilename from 'sanitize-filename';
import packageJson from '../../package.json' with { type: 'json' };
import c from '../utils/ColorTheme';
import {
  createTable,
  printError,
  printMessage,
  verboseMessage,
  type MessageType,
} from '../utils/Console';
import { OperationRun } from '../utils/OperationRun';
import { wrapText } from '../utils/TextLayout';

const { getFilePath, readJsonFile, saveTextToFile } = frodo.utils;
const SecurityDirectory = '.frodo/security-scan';
const DefaultConfigFile = `${SecurityDirectory}/config.json`;
const DefaultLayerDirectory = `${SecurityDirectory}/layers`;

export interface SecurityOptions {
  json?: boolean;
  baseline?: string;
  policy?: string;
  catalogue?: string[];
  allowCustomAutomatic?: boolean;
  customLayerWarning?: boolean;
  checks?: string[];
  families?: string[];
  findingId?: string;
  failOn?: SecurityRisk;
  risk?: SecurityRisk;
  strictCatalogue?: boolean;
  prune?: boolean;
  id?: string;
  check?: string;
  reason?: string;
  owner?: string;
  expires?: string;
  config?: string;
  readSource?: SecuritySourceReader;
  /** Test seam for host-independent multi-realm composition. */
  readRealms?: () => Promise<{ name: string; parentPath: string | null }[]>;
  realm?: string;
  skipped?: boolean;
  allowFailures?: boolean;
  references?: boolean;
  /** Test seam for unreleased catalogue version gates. */
  versions?: SecurityVersions;
}

interface LocalConfiguration {
  customLayerWarnings?: boolean;
  allowCustomAutomatic?: boolean;
}

function readJson<T>(file: string): T {
  return readJsonFile(getFilePath(file, false), false) as T;
}

function pathExists(file: string): boolean {
  return existsSync(getFilePath(file, false));
}

function runtimeVersions(options: SecurityOptions) {
  if (options.versions)
    return { ...options.versions, cli: packageJson.version };
  const versions = frodo.security.checks.status().versions;
  if (!versions) throw new Error('Unable to determine frodo-lib version');
  return { ...versions, cli: packageJson.version };
}

function scanArguments(
  local: ReturnType<typeof localOptions>,
  options: SecurityOptions
) {
  return {
    realm: options.realm ?? state.getRealm(),
    layers: local.layers,
    policy: local.policy,
    allowCustomAutomatic: local.allowCustomAutomatic,
    checks: options.checks,
    families: options.families,
    readSource: options.readSource,
    versions: runtimeVersions(options),
  };
}

function localOptions(options: SecurityOptions): {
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

function baselineFile(options: SecurityOptions): string {
  if (options.baseline) return options.baseline;
  const alias = sanitizeFilename(state.getAlias() || 'default') || 'default';
  return `${SecurityDirectory}/${alias}.baseline.json`;
}

function readBaseline(options: SecurityOptions): SecurityBaseline | null {
  const file = baselineFile(options);
  return pathExists(file) ? readJson<SecurityBaseline>(file) : null;
}

function saveBaseline(
  baseline: SecurityBaseline,
  options: SecurityOptions
): string {
  const file = getFilePath(baselineFile(options), true);
  saveTextToFile(JSON.stringify(baseline, null, 2) + '\n', file);
  return file;
}

function printCatalogueWarnings(
  catalogue: Pick<
    SecurityScanReport['catalogue'],
    'layers' | 'notLoaded' | 'problems'
  >,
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
  }
  for (const entry of catalogue.notLoaded) {
    printMessage(
      `WARNING ${entry.scope} not loaded ${entry.id}: ${entry.reason}`,
      'warn'
    );
  }
  for (const problem of catalogue.problems) {
    printMessage(`WARNING catalogue: ${problem}`, 'warn');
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

function printDetail(
  label: string,
  value: string,
  options: { indent?: string; type?: MessageType; width?: number } = {}
): void {
  const indent = options.indent ?? '';
  const type = options.type ?? 'data';
  const prefix = `${indent}${label ? `${label}: ` : ''}`;
  const width = options.width ?? process.stdout.columns ?? 80;
  // Measure uncolored text before Console applies any message styling.
  for (const [index, line] of wrapText(
    value,
    Math.max(1, width - prefix.length)
  ).entries())
    printMessage(
      `${index === 0 ? prefix : ' '.repeat(prefix.length)}${line}`,
      type
    );
}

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

function printManualMitigationRoute(
  manual: SecurityCheck['mitigation']['manual']
): void {
  if (!manual) return;
  if (manual.console)
    printDetail('Console route', manual.console, { indent: '  ' });
  if (manual.rest) printDetail('REST route', manual.rest, { indent: '  ' });
  // manual.docs and check.guide are already de-duplicated into documentation.
}

function printExplanation(
  subject: Pick<SecurityCheck, 'explanation' | 'risk' | 'riskRationale'>
): void {
  if (subject.riskRationale) printDetail('Severity', subject.riskRationale);
  if (subject.explanation) printDetail('Impact', subject.explanation);
  else
    printDetail(
      'Impact',
      "No explanation supplied by this check's author. Provide explanation and riskRationale in its JSON definition.",
      { type: 'warn' }
    );
}

function formatRisk(risk: SecurityRisk, label: string): string {
  if (risk === 'critical' || risk === 'high') return c.error(label);
  if (risk === 'medium') return c.warning(label);
  return c.muted(label);
}

function printRisk(risk: SecurityRisk): void {
  printMessage(`Risk: ${formatRisk(risk, risk.toUpperCase())}`, 'data');
}

function definitionLabel(origin: SecurityCheck['origin']): string {
  return origin === 'custom'
    ? 'Custom (customer-provided)'
    : 'Bundled with Frodo';
}

function printScanReport(
  report: SecurityScanReport,
  minimumRisk?: SecurityRisk,
  references = false
): void {
  const path = report.environment.realms.join(', ');
  printMessage(c.realmHeading(`Security scan: ${path}`), 'data');
  printMessage(
    `  Outcome: ${report.summary.total} finding(s), ${report.summary.byStatus.new} new, ${report.summary.byStatus.reopened} reopened, ${report.summary.byStatus.resolved} resolved`,
    'data'
  );
  printMessage(
    `  Coverage: ${report.coverage.checksRun} checks run, ${report.coverage.checksNotLoaded} not loaded, ${report.coverage.checksSkipped} not applicable, ${report.coverage.sourcesUnreadable.length} sources unreadable${report.coverage.advisoryOnly ? `, ${report.coverage.advisoryOnly} checks unevaluated` : ''}`,
    report.exitCode === 2 ? 'warn' : 'data'
  );
  if (report.coverage.sourcesUnreadable.length) {
    printMessage(
      c.warning(
        `  Unreadable sources: ${report.coverage.sourcesUnreadable
          .map((source) => source.source)
          .join(', ')}`
      ),
      'data'
    );
  }

  const groups = new Map<string, SecurityComparedFinding[]>();
  for (const finding of report.findings) {
    const group = groups.get(finding.check) ?? [];
    group.push(finding);
    groups.set(finding.check, group);
  }
  const severity = (finding: SecurityComparedFinding): string =>
    formatRisk(
      finding.risk,
      `[${finding.risk.toUpperCase()}/${finding.status}]`
    );
  for (const [check, findings] of groups) {
    const subject = findings[0];
    const noun = findings.length === 1 ? 'finding' : 'findings';
    printMessage(
      c.heading(`${subject.name ?? check} — ${findings.length} ${noun}`),
      'data'
    );
    if (references)
      printGuides(
        subject.documentation ??
          subject.guide?.map((reference) => ({ reference }))
      );
    for (const finding of findings) {
      if (
        minimumRisk &&
        RISK_ORDER.indexOf(finding.risk) > RISK_ORDER.indexOf(minimumRisk)
      )
        continue;
      printMessage(
        `  ${finding.id} ${severity(finding)} ${finding.title}`,
        'data'
      );
    }
  }
  if (
    report.findings.some(
      (finding) => finding.status === 'new' || finding.status === 'reopened'
    )
  ) {
    printMessage(
      c.muted(
        `  Describe: frodo security describe -i <finding-id> <connection> ${path}`
      ),
      'data'
    );
  }
}

function printOverallScanReport(
  reports: SecurityScanReport[],
  discoveredRealms: number
): void {
  const total = (status: SecurityComparisonStatus) =>
    reports.reduce((sum, report) => sum + report.summary.byStatus[status], 0);
  printMessage(c.heading('Overall scan result'), 'data');
  printMessage(
    `  Realms scanned: ${reports.length}/${discoveredRealms}; findings: ${reports.reduce((sum, report) => sum + report.summary.total, 0)} (${total('new')} new, ${total('reopened')} reopened, ${total('resolved')} resolved); incomplete coverage: ${reports.filter((report) => report.exitCode === 2).length} realm(s)`,
    reports.some((report) => report.exitCode === 2) ? 'warn' : 'data'
  );
}

async function scanOneRealm(options: SecurityOptions): Promise<0 | 1 | 2> {
  try {
    const local = localOptions(options);
    verboseMessage(
      `Scanning security configuration in realm "${state.getRealm()}"...`
    );
    const report = await frodo.security.scan({
      ...scanArguments(local, options),
      baseline: readBaseline(options),
      failOn: options.failOn,
      strictCatalogue: options.strictCatalogue,
    });
    if (options.json) {
      printMessage(
        JSON.stringify(publicScanReport(report, options.risk), null, 2),
        'data'
      );
    } else {
      printScanReport(report, options.risk, options.references);
    }
    if (!report.deploymentValidated) {
      printMessage(
        'NOTICE this deployment type is best-effort and has not been validated for security scans',
        'warn'
      );
    }
    printCatalogueWarnings(report.catalogue, local.customLayerWarnings);
    return report.exitCode;
  } catch (error) {
    printError(error, 'Error scanning security configuration');
    return 1;
  }
}

/** Scan one realm or compose independent scans across every realm. */
export async function scanSecurity(
  options: SecurityOptions
): Promise<0 | 1 | 2> {
  if (options.realm) return scanOneRealm(options);
  let discovered: { name: string; parentPath: string | null }[];
  try {
    discovered = await (options.readRealms ?? frodo.realm.readRealms)();
  } catch (error) {
    printError(error, 'Error listing realms for security scan');
    return 1;
  }
  if (!discovered.length) {
    printMessage('No realms found; security coverage is incomplete', 'error');
    return 2;
  }
  const reports: SecurityScanReport[] = [];
  const run = new OperationRun({
    unit: 'realm',
    allowFailures: options.allowFailures,
  });
  let failed = false;
  for (const realm of discovered) {
    const path =
      realm.name === '/' || (realm.name === 'root' && !realm.parentPath)
        ? '/'
        : `${realm.parentPath ?? ''}/${realm.name}`.replace(/^\/\//, '/');
    const succeeded = await run.run(path, async () => {
      try {
        const local = localOptions(options);
        const report = await frodo.security.scan({
          ...scanArguments(local, { ...options, realm: path }),
          baseline: readBaseline(options),
          failOn: options.failOn,
          strictCatalogue: options.strictCatalogue,
        });
        reports.push(report);
        printCatalogueWarnings(report.catalogue, local.customLayerWarnings);
        if (!options.json)
          printScanReport(report, options.risk, options.references);
      } catch (error) {
        printError(error, `Error scanning security configuration in ${path}`);
        return false;
      }
    });
    if (!succeeded) failed = true;
  }
  run.finish();
  if (!options.json) printOverallScanReport(reports, discovered.length);
  if (options.json) {
    printMessage(
      JSON.stringify(
        reports.map((report) => publicScanReport(report, options.risk)),
        null,
        2
      ),
      'data'
    );
  }
  if (failed) return options.allowFailures ? 0 : 1;
  if (reports.some((report) => report.exitCode === 2)) return 2;
  return reports.some((report) => report.exitCode === 1) ? 1 : 0;
}

/** Describe one finding in full by rescanning its current subject realm. */
export async function describeSecurityFinding(
  options: SecurityOptions
): Promise<boolean> {
  try {
    if (!options.findingId) {
      printMessage('A finding id is required', 'error');
      return false;
    }
    const local = localOptions(options);
    const report = await frodo.security.scan({
      ...scanArguments(local, options),
      baseline: readBaseline(options),
      findingIds: [options.findingId],
    });
    printCatalogueWarnings(report.catalogue, local.customLayerWarnings);
    if (!report.findings.length) {
      printMessage(`Finding not found: ${options.findingId}`, 'error');
      return false;
    }
    const description = frodo.security.describe(report.findings[0]);
    if (options.json)
      printMessage(JSON.stringify(description, null, 2), 'data');
    else {
      printDetail(description.id, description.title, { indent: '' });
      printDetail('Check', description.check, { indent: '' });
      if (description.familyLabel)
        printDetail('Family', description.familyLabel, { indent: '' });
      printRisk(description.risk);
      printDetail('Definition', definitionLabel(description.origin), {
        indent: '',
      });
      printDetail(
        'Subject',
        `${description.subject.type}/${description.subject.id}`,
        { indent: '' }
      );
      printDetail('Evidence', JSON.stringify(description.evidence), {
        indent: '',
      });
      printExplanation(description);
      printDetail('Mitigation', description.mitigation.summary);
      for (const step of description.mitigation.steps) {
        printDetail(
          step.op,
          `${step.path ?? step.list ?? ''}: ${JSON.stringify(step.from)} -> ${JSON.stringify(step.to)}`,
          { indent: '  ' }
        );
      }
      for (const precondition of description.mitigation.preconditions ?? []) {
        printDetail(precondition.kind, precondition.message, { indent: '  ' });
      }
      if (description.mitigation.warning) {
        printDetail('Warning', description.mitigation.warning, {
          indent: '',
          type: 'warn',
        });
      }
      printManualMitigationRoute(description.mitigation.manual);
      printGuides(
        description.documentation ??
          description.guide?.map((reference) => ({ reference }))
      );
    }
    return true;
  } catch (error) {
    printError(error, `Error describing finding ${options.findingId}`);
    return false;
  }
}

/** List loaded security checks without contacting a tenant. */
export async function listSecurityChecks(
  options: SecurityOptions
): Promise<boolean> {
  try {
    const local = localOptions(options);
    const loaded = frodo.security.checks.load({
      layers: local.layers,
      policy: local.policy,
      allowCustomAutomatic: local.allowCustomAutomatic,
      versions: runtimeVersions(options),
    });
    printCatalogueWarnings(loaded, local.customLayerWarnings);
    if (options.json) {
      printMessage(JSON.stringify(loaded, null, 2), 'data');
      return true;
    }
    const table = createTable([
      'Name',
      'Id',
      'Family',
      'Risk',
      'Origin',
      'Strategy',
      'Min lib',
    ]);
    for (const check of loaded.checks) {
      table.push([
        check.name ?? check.id,
        check.id,
        check.family,
        check.risk,
        check.origin ?? 'frodo',
        check.mitigation.strategy,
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
    const local = localOptions(options);
    const loaded = frodo.security.checks.load({
      layers: local.layers,
      policy: local.policy,
      allowCustomAutomatic: local.allowCustomAutomatic,
      versions: runtimeVersions(options),
    });
    const check = loaded.checks.find((entry) => entry.id === id);
    if (!check) {
      printMessage(`Check not found or not loaded: ${id}`, 'error');
      return false;
    }
    if (options.json) {
      printMessage(JSON.stringify(check, null, 2), 'data');
    } else {
      printMessage(c.heading(check.name ?? check.title), 'data');
      printDetail('Check', check.id, { indent: '' });
      printDetail('Family', check.familyLabel ?? check.family, { indent: '' });
      printRisk(check.risk);
      printDetail('Definition', definitionLabel(check.origin), { indent: '' });
      printDetail('Configuration source', check.read, { indent: '' });
      printDetail('Deployments', check.applies.deployments.join(', '), {
        indent: '',
      });
      printDetail('Requires', `frodo-lib >= ${check.requires.lib}`, {
        indent: '',
      });
      if (check.requires.cli)
        printDetail('Requires', `frodo-cli >= ${check.requires.cli}`, {
          indent: '',
        });
      printDetail('Inline tests', String(check.tests?.length ?? 0), {
        indent: '',
      });
      printExplanation(check);
      printDetail('Mitigation', check.mitigation.summary);
      printManualMitigationRoute(check.mitigation.manual);
      if (check.basis) printDetail('Review note', check.basis);
      printGuides(
        check.documentation ?? check.guide?.map((reference) => ({ reference }))
      );
    }
    printCatalogueWarnings(loaded, local.customLayerWarnings);
    return true;
  } catch (error) {
    printError(error, `Error describing security check ${id}`);
    return false;
  }
}

/** Validate local catalogue layers and all inline mitigation simulations. */
export async function validateSecurityChecks(
  files: string[],
  options: SecurityOptions
): Promise<0 | 1> {
  try {
    const local = localOptions({ ...options, catalogue: files });
    const result = await frodo.security.checks.validate({
      layers: local.layers,
      policy: local.policy,
      allowCustomAutomatic: true,
      versions: runtimeVersions(options),
    });
    printCatalogueWarnings(result, true);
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
      allowCustomAutomatic: local.allowCustomAutomatic,
      versions: runtimeVersions(options),
    });
    if (options.json) printMessage(JSON.stringify(status, null, 2), 'data');
    else {
      printMessage(`Catalogue: ${status.version}`, 'data');
      printMessage(`Tool: ${JSON.stringify(status.versions)}`, 'data');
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
    return true;
  } catch (error) {
    printError(error, 'Error reading security catalogue status');
    return false;
  }
}

async function scanForBaseline(options: SecurityOptions) {
  const local = localOptions(options);
  const report = await frodo.security.scan({
    ...scanArguments(local, options),
    baseline: readBaseline(options),
  });
  printCatalogueWarnings(report.catalogue, local.customLayerWarnings);
  return report;
}

/** Create a baseline from a fresh scan, refusing to overwrite an existing file. */
export async function createSecurityBaseline(
  options: SecurityOptions
): Promise<boolean> {
  try {
    const file = baselineFile(options);
    if (pathExists(file)) {
      printMessage(`Baseline already exists: ${file}`, 'error');
      return false;
    }
    const report = await scanForBaseline(options);
    if (report.exitCode === 2) {
      printMessage(
        'Refusing to create a baseline with incomplete coverage',
        'error'
      );
      return false;
    }
    const saved = saveBaseline(report.nextBaseline, options);
    printMessage(`Created security baseline: ${saved}`, 'data');
    return true;
  } catch (error) {
    printError(error, 'Error creating security baseline');
    return false;
  }
}

/** Update an existing baseline from a fresh scan, optionally pruning resolved records. */
export async function updateSecurityBaseline(
  options: SecurityOptions
): Promise<boolean> {
  try {
    if (!readBaseline(options)) {
      printMessage(
        `Baseline does not exist: ${baselineFile(options)}`,
        'error'
      );
      return false;
    }
    const local = localOptions(options);
    const report = await frodo.security.scan({
      ...scanArguments(local, options),
      baseline: readBaseline(options),
      pruneBaseline: options.prune,
    });
    printCatalogueWarnings(report.catalogue, local.customLayerWarnings);
    if (report.exitCode === 2) {
      printMessage(
        'Refusing to update a baseline with incomplete coverage',
        'error'
      );
      return false;
    }
    const saved = saveBaseline(report.nextBaseline, options);
    printMessage(`Updated security baseline: ${saved}`, 'data');
    return true;
  } catch (error) {
    printError(error, 'Error updating security baseline');
    return false;
  }
}

function baselineMetadataChanges(
  report: SecurityScanReport,
  baseline: SecurityBaseline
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
    baseline.policySha256 !== report.nextBaseline.policySha256
  )
    changes.push('policy');
  return changes;
}

/** Diff current findings against a baseline without modifying it. */
export async function diffSecurityBaseline(
  options: SecurityOptions
): Promise<0 | 1 | 2> {
  try {
    if (!readBaseline(options)) {
      printMessage(
        `Baseline does not exist: ${baselineFile(options)}`,
        'error'
      );
      return 1;
    }
    const previous = readBaseline(options);
    const report = await scanForBaseline(options);
    const changes = baselineMetadataChanges(report, previous!);
    if (options.json) {
      const output = publicScanReport(report) as ReturnType<
        typeof publicScanReport
      > & { metadataChanges: typeof changes };
      output.metadataChanges = changes;
      printMessage(JSON.stringify(output, null, 2), 'data');
    } else {
      printScanReport(report);
      for (const change of changes)
        printMessage(`Baseline metadata changed: ${change}`, 'warn');
    }
    return report.exitCode;
  } catch (error) {
    printError(error, 'Error diffing security baseline');
    return 1;
  }
}

/** Accept one finding or whole check in a local baseline file. */
export async function acceptSecurityBaseline(
  options: SecurityOptions
): Promise<boolean> {
  try {
    const baseline = readBaseline(options);
    if (!baseline) {
      printMessage(
        `Baseline does not exist: ${baselineFile(options)}`,
        'error'
      );
      return false;
    }
    const accepted = frodo.security.baseline.accept(baseline, {
      id: options.id,
      check: options.check,
      reason: options.reason,
      owner: options.owner,
      expires: options.expires,
    });
    const saved = saveBaseline(accepted, options);
    printMessage(`Accepted security finding(s) in: ${saved}`, 'success');
    return true;
  } catch (error) {
    printError(error, 'Error accepting security finding');
    return false;
  }
}
