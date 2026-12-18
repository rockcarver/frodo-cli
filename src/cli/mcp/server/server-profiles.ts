import { frodo } from '@rockcarver/frodo-lib';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage } from '../../../utils/terminal/Console';
import { FrodoStubCommand } from '../../FrodoCommand';

/**
 * Lists the current MCP profile registry.
 */
export default function setup() {
  const program = new FrodoStubCommand('profiles')
    .description('List MCP capability profiles exposed by frodo-lib.')
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  List all available MCP capability profiles:\n` +
        c.command(`  $ frodo mcp server profiles\n`) +
        `  Inspect profile impact with current default policy:\n` +
        c.command(
          `  $ frodo mcp server info --profile authentication && frodo mcp server info --profile managed-objects\n`
        ) +
        `  Compare profiles with capability listing:\n` +
        c.command(
          `  $ frodo mcp server capabilities --profile journey-dev --limit 25\n`
        )
    )
    .withStability('experimental');

  program.action(() => {
    const profiles = frodo.mcp.listProfiles();
    printMessage(`MCP profiles (${profiles.length}):`, 'info');
    for (const profile of profiles) {
      printMessage(`- ${profile.name}: ${profile.description}`);
    }
  });

  return program;
}
