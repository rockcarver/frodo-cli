import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportInternalRoles } from '../../../ops/configManager/FrConfigInternalRolesOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY, FORGEOPS_DEPLOYMENT_TYPE_KEY } =
  frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push internal-roles',
    [],
    deploymentTypes
  );

  program

    .description('Import internal roles.')
    .addOption(
      selectorOption(
        '-i, --role-id <id>',
        'Internal role id, imports the specified role id. Cannot be used with -n.'
      ).conflicts(['roleName'])
    )
    .addOption(
      selectorOption(
        '-n, --role-name <name>',
        'Internal role name, imports the specified role name. Cannot be used with -i.',
        ['--name']
      ).conflicts(['roleId'])
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the internal roles of the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push internal-roles -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push internal-roles -D ./config --allow-unresolved-esv ${s.connId}\n`
        )
    )
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );

      if (await getTokens(false, true, deploymentTypes)) {
        verboseMessage('Importing internal roles');
        const outcome = await configManagerImportInternalRoles(
          options.roleName,
          options.allowFailures,
          options.roleId
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
