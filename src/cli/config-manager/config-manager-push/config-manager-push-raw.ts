import { Option } from 'commander';
import { configManagerImportRaw } from '../../../configManagerOps/FrConfigRawOps';
import { getTokens } from '../../../ops/AuthenticateOps';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
import { DRY_RUN_CHANGE_HELP } from '../../../utils/operation/PlanHeading';
import { printMessage, verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config push raw');

  program
    .summary('Import raw configurations.')
    .description(
      'Import raw configurations.\n\nEach configuration is written as its file holds it, so what the file of openidm/config/managed, sync, ui/themerealm, selfservice.terms, selfservice.kba, provisioner.openicf.connectorinfoprovider, privilegeAssignments, privileges or <realm>OrgPrivileges lacks of its list (managed object types, connector mappings, themes, terms and conditions versions, security questions, connector servers, organization privileges) is deleted: when the tenant holds something that a file would delete, a terminal is asked first, before anything is written, and the answer no sends nothing at all; without a terminal the command refuses, sends nothing and exits with code 1 (-y goes ahead without asking).\n\nA realm argument (or FRODO_REALM) limits the push to the files whose path is of that realm (/am/json/realms/root/realms/<realm>/...) and of no realm; without one every file of the raw folder is pushed.'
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
        'Do not ask for confirmation before the push deletes anything. Only a push of one of the configurations above asks, and only when the tenant holds something that the file lacks; without a terminal, as with --stdin, it refuses in that case unless -y or -d is given.'
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Send nothing: list the raw configurations that a push would write, check that each file can be read, and for the configurations above show what it would replace, add and delete.'
      )
    )
    .addHelpText('after', `\n${DRY_RUN_CHANGE_HELP}`)
    .multiOp()
    .usesRealm()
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
        { yes: options.yes, dryRun: options.dryRun },
        realmOfRun(command, realm)
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
