import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';

/**
 * `--profile` of the `mcp server` commands. Its choices are the profiles that `frodo mcp server profiles` lists, as
 * the library gives them: not the ones that it keeps for itself (`platform-admin`, `disabled`). Asked of the library,
 * so that no command can have a list of its own that misses a profile.
 */
export function mcpProfileOption(): Option {
  return new Option(
    '--profile <profile>',
    'Subject profile controlling the capability surface.'
  )
    .choices(frodo.mcp.listProfiles().map((profile) => profile.name))
    .default('all');
}
