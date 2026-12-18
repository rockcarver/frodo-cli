import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  exportInternalRolesToFile,
  exportInternalRolesToFiles,
  exportInternalRoleToFile,
} from '../../ops/InternalRoleOps';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand('frodo role export', [], deploymentTypes);

  program
    .description('Export internal roles.')
    .addOption(
      new Option(
        '-i, --role-id <role-id>',
        'Internal role id. If specified, only one internal role is exported and the options -n, -a or -A cannot be used.'
      ).conflicts(['roleName', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-n, --role-name <role-name>',
        'Internal role name. If specified, only one internal role is exported and the options -i, -a or -A cannot be used.'
      ).conflicts(['roleId', 'all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the export file. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Export all internal roles to a single file. Cannot be used with -i, -n or -A.'
      ).conflicts(['roleId', 'roleName', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Export all internal roles to separate files (*.internalRole.json) in the current directory. Cannot be used with -i, -n or -a.'
      ).conflicts(['roleId', 'roleName', 'all'])
    )
    .addOption(
      new Option(
        '-N, --no-metadata',
        'Does not include metadata in the export file.'
      )
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'roleId', 'roleName'],
      purpose: 'what to export',
    })
    .multiOp()
    .action(
      // implement command logic inside action handler
      async (host, realm, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          realm,
          user,
          password,
          options,
          command
        );
        // the framework offers a picker for a missing -i/-n after the login
        // (decision record 0038), so the login comes before the branches
        if (await getTokens(false, true, deploymentTypes)) {
          // export by id or name
          if (options.roleId || options.roleName) {
            verboseMessage(
              `Exporting internal role ${options.roleId || options.roleName}...`
            );
            const outcome = await exportInternalRoleToFile(
              options.roleId,
              options.roleName,
              options.file,
              options.metadata
            );
            if (!outcome) process.exitCode = 1;
          }
          // --all -a
          else if (options.all) {
            verboseMessage(`Exporting all internal roles to a single file...`);
            const outcome = await exportInternalRolesToFile(
              options.file,
              options.metadata
            );
            if (!outcome) process.exitCode = 1;
          }
          // --all-separate -A
          else if (options.allSeparate) {
            verboseMessage('Exporting all internal roles to separate files...');
            const outcome = await exportInternalRolesToFiles(
              options.metadata,
              options.allowFailures
            );
            if (!outcome) process.exitCode = 1;
          }
          // unrecognized combination of options or no options
          else {
            printMessage(
              'Unrecognized combination of options or no options...',
              'error'
            );
            process.exitCode = 1;
            program.help();
          }
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
