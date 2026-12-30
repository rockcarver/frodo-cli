import path from 'path';
import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configFolderProblem } from '../../../ops/configManager/ConfigFileStep';
import { configManagerExportAllWithConfigFolder } from '../../../ops/configManager/FrConfigAllOps';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

const { getWorkingDirectory } = frodo.utils;

/**
 * The folder that the config files are read from: the one that -C names, otherwise the working directory, which is also where
 * the files are exported to. A working directory that is not there yet (the command is about to make it) holds no config
 * files, and is no config folder to complain about, as nobody named it.
 * @param {string | undefined} given the value of -C, if there was one
 * @returns {string | undefined} the config folder, none for a default that is not there
 */
function configFolderOf(given: string | undefined): string | undefined {
  if (given) return given;
  const workingDirectory = path.resolve(getWorkingDirectory());
  return configFolderProblem(workingDirectory) ? undefined : workingDirectory;
}

export default function setup() {
  const program = new FrodoCommand('frodo config pull all');
  program
    .description('Export all config.')
    .multiOp()
    .addHelpText(
      'after',
      '\nNote: with a realm, the realm-specific config is exported for that realm only. The result is a partial snapshot, which cannot be promoted by itself, because promotion always covers all realms. Tenant-wide config is always exported in full.\n'
    )
    .addOption(
      new Option(
        '-C, --config-folder <config-folder-path>',
        'Path to the folder containing the config files that the entities below read. It is only read from: the exported files are written to the working directory (-D), which the command names when it starts. Default: the working directory.'
      )
    )
    .addHelpText(
      'after',
      'The config folder is the one given with -C. Without -C it is the working directory (-D),\n' +
        'so a pipeline that keeps the config files where it exports to needs no option.\n\n' +
        'The following entities read a config file from the config folder to know what to export:\n' +
        '- agents\n' +
        '- authz-policies\n' +
        '- oauth-clients\n' +
        '- saml\n' +
        '- service-objects\n\n' +
        'agents, authz-policies, oauth-clients and saml need no config file: when the\n' +
        'config folder has agents.json, authz-policies.json, oauth-clients.json or\n' +
        'saml.json, the file selects what is exported; when it does not, everything is\n' +
        'exported, for the realm that was given or for every realm. A realm that is\n' +
        'given limits the entries of a file, too. agents and oauth-clients also read the\n' +
        'file of the deprecated "pull oauth2-agents", oauth2-agents.json, when their own\n' +
        'is not there; with both, the old one is not read for that step, and a warning\n' +
        'says so. service-objects cannot export anything without its file: it is skipped\n' +
        'with a warning when service-objects.json is not in the config folder, and the\n' +
        'others are still exported. A config file that exists but cannot be read is a\n' +
        'failed step. A config folder that does not exist is said once: service-objects\n' +
        'is skipped and the other four are exported in full.\n\n' +
        'oauth-cimd-profiles, oauth-issuers and oauth-software-publishers need no\n' +
        'config file. If the config folder has an oauth-cimd-profiles.json, an\n' +
        'oauth-issuers.json or an oauth-software-publishers.json, its overrides are\n' +
        'applied to the pulled profiles, issuers or publishers (placeholders for values\n' +
        'that differ between environments); without it they are pulled unchanged.\n' +
        'aiagents needs no config file and reads none: the AI agents are pulled\n' +
        'unchanged ("pull aiagents --config-file" applies overrides to them).\n\n' +
        'Each config file must be named after the command it applies to. For example,\n' +
        'the config file for "authz-policies" should be named "authz-policies.json".\n' +
        'Please refer to the help message of each command to see an example config file by running:\n' +
        '"frodo config pull <entity-name> -h"'
    )
    .usesRealm({ tenantWide: true })
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (!(await getTokens())) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Exporting config files that fr-config-manager supports.');
      const outcome = await configManagerExportAllWithConfigFolder({
        configFolder: configFolderOf(options.configFolder),
        realm: realmOfRun(command, realm),
        allowFailures: options.allowFailures,
      });
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
