/**
 * Run tests
 *
 *        npm run test:only McpProfileOption
 *
 * `--profile` of the `mcp server` commands: the same choices in each of them, the profiles that `mcp server profiles`
 * lists. Unit test: no tenant, no recordings.
 */
import { describe, expect, it } from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';
import { fullName, loadCommandTree } from '../utils/CommandExamples.js';

describe('--profile of the mcp server commands', () => {
  it('takes the profiles that `mcp server profiles` lists, in every command that has it', async () => {
    const { leaves } = await loadCommandTree();
    const choices = Object.fromEntries(
      leaves
        .filter((command) => fullName(command).startsWith('frodo mcp server '))
        .flatMap((command) =>
          command.options
            .filter((option) => option.long === '--profile')
            .map((option) => [command.name(), option.argChoices])
        )
    );
    const listed = frodo.mcp.listProfiles().map((profile) => profile.name);
    expect(listed).toContain('security');
    expect(choices).toEqual({
      capabilities: listed,
      info: listed,
      start: listed,
      tools: listed,
    });
  });
});
