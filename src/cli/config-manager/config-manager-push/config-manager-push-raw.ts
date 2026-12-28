import { Option } from 'commander';
import { configManagerImportRaw } from '../../../configManagerOps/FrConfigRawOps';
import { getTokens } from '../../../ops/AuthenticateOps';
import { DRY_RUN_CHANGE_HELP } from '../../../utils/operation/PlanHeading';
import { printMessage, verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config push raw');

  program
    .summary('Import raw configurations.')
    .description(
      'Import raw configurations.\n\nEach configuration is written as its file holds it. The file of openidm/config/managed replaces the managed configuration of the tenant, so the managed object types that the file lacks are deleted, and the file of openidm/config/sync replaces the sync configuration, so the connector mappings that it lacks are deleted: when the tenant holds such a type or mapping, a terminal is asked first, before anything is written, and the answer no sends nothing at all; without a terminal the command refuses, sends nothing and exits with code 1 (-y goes ahead without asking).'
    )
    .addOption(
      new Option(
        '--path <path>',
        'The path of the service object configuration.'
      )
    )
    .addOption(
      new Option(
        '--stdin',
        'Read configuration from standard input. Requires --path.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before the managed or the sync configuration of the tenant is replaced. Only a push of openidm/config/managed or openidm/config/sync asks, and only when the tenant holds managed object types or connector mappings that the file lacks (they are deleted); without a terminal, as with --stdin, it refuses in that case unless -y or -d is given.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Send nothing: list the raw configurations that a push would write, check that each file can be read, and for openidm/config/managed and openidm/config/sync show which managed object types or connector mappings it would replace, add and delete.'
      )
    )
    .addHelpText('after', `\n${DRY_RUN_CHANGE_HELP}`)
    .multiOp()
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (options.stdin && !options.path) {
        printMessage(
          'The --path option is required when using --stdin.',
          'error'
        );
        process.exitCode = 1;
        return;
      }

      const getTokensIsSuccessful = await getTokens();
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }

      verboseMessage('Importing raw configurations.');
      const outcome = await configManagerImportRaw(
        options.path,
        options.stdin,
        options.allowFailures,
        { yes: options.yes, dryRun: options.dryRun }
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
