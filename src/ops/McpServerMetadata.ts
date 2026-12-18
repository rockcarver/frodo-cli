import { SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/server';
import packageJson from '../../package.json' with { type: 'json' };
import { getCliBuildTimestamp } from '../utils/settings/Version';

const MCP_LATEST_PROTOCOL_VERSION = '2026-07-28';

export const MCP_SERVER_NAME = 'frodo-mcp';
export const MCP_SERVER_DISCOVERY_INSTRUCTIONS =
  'Frodo MCP server exposes a tools-first capability surface. A capability is one operation of the Frodo library, named by a dotted capabilityId such as authn.journey.readJourney; it is not one of the protocol capabilities that client and server exchange when they connect. Call frodo_discover at most once per task and trust its active target; catalog detail is only for diagnostics. Call frodo_find_capabilities once with concise intent, operationTypes, objectFamily when applicable, and limit 5. Unique deterministic read-only recommendations execute automatically; when execution is returned, make no further discovery calls and answer from execution.data, unless execution.truncated is true: then the result is not complete, so do not answer a question about counts or missing items from it, and read on with pageOffset or pageToken through frodo_dispatch_read_only, or use a count capability. On Cloud and ForgeOps, semantic count execution aggregates matching realm-qualified types and returns a per-type breakdown. Ambiguous concepts return candidates and must not be guessed. Describe the chosen capability only before mutating tools. A list or search result says whether it is complete (truncated, returned, total): when truncated is true, read on with pageOffset or pageToken or use a count capability, and do not conclude that something is missing from one page. The credential this server runs with (see authMode) is the only one that these tools use: a local `frodo` command in a shell runs under the login of the operator, which can be wider than that credential, so do not run one in a read-only task unless asked to. Never write `&{esv.<name>}` into script or custom node script text unless that ESV exists in the tenant, not even in a comment: a missing ESV can stop AM from starting, and then nothing can log in to repair it, so the server refuses such text and no tool call can switch that off. Read an ESV in a script with `systemEnv.getProperty("esv.my.variable")`; that ESV must exist as well, and frodo does not check this form.';

export const MCP_SUPPORTED_PROTOCOL_VERSIONS = [
  MCP_LATEST_PROTOCOL_VERSION,
  ...SUPPORTED_PROTOCOL_VERSIONS.filter(
    (version) => version !== MCP_LATEST_PROTOCOL_VERSION
  ),
];

/**
 * Reported to every MCP client at protocol handshake ({name, version} — see
 * McpServerOps.ts) and by `frodo mcp server info`. Carries the CLI build
 * timestamp in parentheses, matching `frodo -v`'s `cli: vX (timestamp)`
 * format, so a client (or an agent debugging a "why doesn't this behave
 * like the source I just changed" problem) can verify which build is
 * actually running without needing shell access to grep or introspect the
 * binary — standard MCP protocol introspection is enough. The lib build
 * timestamp — a dependency's build, not this server's own — is available
 * via `frodo mcp server info` rather than crammed into this single field.
 */
export const MCP_SERVER_VERSION = `${packageJson.version} (${getCliBuildTimestamp()})`;
