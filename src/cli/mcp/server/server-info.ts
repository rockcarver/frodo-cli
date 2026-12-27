import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import packageJson from '../../../../package.json' with { type: 'json' };
import {
  MCP_SERVER_VERSION,
  MCP_SUPPORTED_PROTOCOL_VERSIONS,
} from '../../../ops/McpServerMetadata.js';
import { getCliBuildTimestamp } from '../../../utils/settings/Version.js';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage } from '../../../utils/terminal/Console';
import { FrodoStubCommand } from '../../FrodoCommand';
import { resolvePolicySelection, type McpPolicyPreset } from './server-policy';

type McpProfileName =
  | 'all'
  | 'authentication'
  | 'journey-dev'
  | 'authorization'
  | 'federation'
  | 'iga'
  | 'apps'
  | 'managed-objects'
  | 'self-service';

type McpInfoOptions = {
  policy: McpPolicyPreset;
  profile: McpProfileName;
  includeDomains?: string[];
  excludeDomains?: string[];
  includeUtils?: boolean;
  json?: boolean;
};

function buildEffectiveInventoryOptions(opts: McpInfoOptions) {
  const profileSelection = frodo.mcp.resolveProfileSelection(opts.profile);
  return {
    ...profileSelection.inventoryOptions,
    includeTopLevelDomains:
      opts.includeDomains ??
      profileSelection.inventoryOptions?.includeTopLevelDomains,
    excludeTopLevelDomains:
      opts.excludeDomains ??
      profileSelection.inventoryOptions?.excludeTopLevelDomains,
    includeUtils: !!opts.includeUtils,
  };
}

/**
 * Shows MCP server identity, protocol support, and capability-surface summary.
 */
export default function setup() {
  const program = new FrodoStubCommand('info')
    .description(
      'Show MCP server identity, protocol support, and summary info.'
    )
    .withStability('experimental')
    .addOption(
      new Option('--policy <preset>', 'Capability policy preset.')
        .choices(['read-only', 'agentic', 'standard', 'admin'])
        .default('agentic')
    )
    .addOption(
      new Option(
        '--profile <profile>',
        'Subject profile controlling the capability surface.'
      )
        .choices([
          'all',
          'authentication',
          'journey-dev',
          'authorization',
          'federation',
          'iga',
          'apps',
          'managed-objects',
          'self-service',
        ])
        .default('all')
    )
    .addOption(
      new Option(
        '--include-domains <domain...>',
        'Only include listed top-level domains in capability discovery.'
      )
    )
    .addOption(
      new Option(
        '--exclude-domains <domain...>',
        'Exclude listed top-level domains from capability discovery.'
      )
    )
    .addOption(
      new Option(
        '--include-utils',
        'Include the utils domain in discovery.'
      ).default(false)
    )
    .addOption(
      new Option('--json', 'Print server info payload as JSON.').default(false)
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Show default MCP server info:\n` +
        c.command(`  $ frodo mcp server info\n`) +
        `  Show info for read-only authentication scope:\n` +
        c.command(
          `  $ frodo mcp server info --policy read-only --profile authentication\n`
        ) +
        `  Show info for selected domains only:\n` +
        c.command(`  $ frodo mcp server info --include-domains authn idm\n`) +
        `  Export info payload as JSON:\n` +
        c.command(`  $ frodo mcp server info --json\n`)
    );

  program.action((options) => {
    const opts = options as McpInfoOptions;
    const policySelection = resolvePolicySelection(opts.policy);
    const inventoryOptions = buildEffectiveInventoryOptions(opts);
    const service = frodo.mcp.createService({
      profileName: opts.profile,
      policyPreset: policySelection.policyPreset,
      policyOverride: policySelection.policyOverride,
      inventoryOptions,
    });
    const inventory = frodo.mcp.buildCapabilityInventory(inventoryOptions);
    const inventoryCapabilityCount = inventory.length;
    const specialInInventory = inventory.filter((c) => c.kind === 'special');
    const specialActive = service.capabilities.filter(
      (c) => c.kind === 'special'
    );
    const activeByRiskClass: Record<string, number> = {};
    for (const capability of specialActive) {
      activeByRiskClass[capability.riskClass] =
        (activeByRiskClass[capability.riskClass] ?? 0) + 1;
    }

    const info = {
      server: {
        name: 'Frodo MCP Server',
        // MCP_SERVER_VERSION already carries the cli build timestamp (the
        // format handshake/introspecting MCP clients see); cli/lib below
        // spell out both build timestamps in the same `frodo -v` format —
        // verify a running process actually reflects a given source change
        // without needing shell access to the host it's running on.
        version: MCP_SERVER_VERSION,
        cli: {
          version: packageJson.version,
          buildTimestamp: getCliBuildTimestamp(),
        },
        lib: {
          version: frodo.utils.version.getVersion(),
          buildTimestamp: frodo.utils.version.getBuildTimestamp(),
        },
      },
      protocol: {
        supportedVersions: [...MCP_SUPPORTED_PROTOCOL_VERSIONS],
      },
      service: {
        policy: service.policy.name,
        profile: opts.profile,
        capabilityCounts: {
          inventory: inventoryCapabilityCount,
          active: service.capabilities.length,
          special: {
            // 'special' capabilities (non-CRUD, e.g. tail/evaluateScript/getTokens)
            // are governed by includeSpecial rather than allowOperationTypes/
            // denyOperationTypes — surfaced explicitly here since that gate is easy
            // to get wrong silently. See CapabilityPolicy.ts.
            inventory: specialInInventory.length,
            active: specialActive.length,
            activeByRiskClass,
          },
        },
        toolCounts: {
          total: service.manifest.totalToolCount,
          canonical: service.manifest.canonicalTools?.length ?? 0,
          discovery: 1,
        },
        domainCount: service.manifest.discoveryTool.domains.length,
      },
      profileRegistry: {
        count: frodo.mcp.listProfiles().length,
      },
      policyRegistry: {
        count: Object.keys(frodo.mcp.policyPresets).length,
      },
    };

    if (opts.json) {
      printMessage(JSON.stringify(info, null, 2), 'data');
      return;
    }

    printMessage('MCP server info:', 'info');
    printMessage(`  ${info.server.name}`);
    printMessage(
      `  cli: v${info.server.cli.version} (${info.server.cli.buildTimestamp})`
    );
    printMessage(
      `  lib: v${info.server.lib.version} (${info.server.lib.buildTimestamp})`
    );
    printMessage(
      `  Supported protocol versions: ${info.protocol.supportedVersions.join(', ')}`
    );
    printMessage(`  Active profile: ${info.service.profile}`);
    printMessage(`  Active policy: ${info.service.policy}`);
    printMessage(
      `  Active capabilities: ${info.service.capabilityCounts.active} (total: ${info.service.capabilityCounts.inventory})`
    );
    const special = info.service.capabilityCounts.special;
    const riskBreakdown = Object.entries(special.activeByRiskClass)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([riskClass, count]) => `${count} ${riskClass}`)
      .join(', ');
    printMessage(
      `  Active special capabilities: ${special.active} (available: ${special.inventory})` +
        (riskBreakdown ? ` — by risk: ${riskBreakdown}` : '')
    );
    printMessage(
      `  Active tools: ${info.service.toolCounts.total} (${info.service.toolCounts.canonical} canonical, ${info.service.toolCounts.discovery} discovery)`
    );
  });

  return program;
}
