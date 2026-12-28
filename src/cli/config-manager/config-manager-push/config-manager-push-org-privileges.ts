import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportOrgPrivileges } from '../../../ops/configManager/FrConfigOrgPrivilegesOps';
import { refusesRootRealmOfCloud } from '../../../ops/configManager/RealmRefusal';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import { realmOfRun } from '../../../utils/interactive/PositionalArgs';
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
    'frodo config push org-privileges',
    [],
    deploymentTypes
  );

  program
    .summary('Import organization privileges config.')
    .description(
      `Import organization privileges config.\n\nA realm argument (or FRODO_REALM) limits the push to the configuration of that realm and the global privilege assignments; without one every configuration of the folder is pushed.`
    )
    .addOption(
      selectorOption(
        '-i, --org-privileges-id <id>',
        'Organization privileges id; only imports the privileges with the specified id.',
        ['-n', '--name']
      )
    )
    .multiOp()
    .usesRealm()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the organization privileges of the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push org-privileges -D ./config ${s.connId}\n`
        ) +
        `  Push the organization privileges of one realm and the global privilege assignments:\n` +
        c.command(
          `  $ frodo config push org-privileges -D ./config ${s.connId} ${s.realm}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push org-privileges -D ./config --allow-unresolved-esv ${s.connId}\n`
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

      const getTokensIsSuccessful = await getTokens(
        false,
        true,
        deploymentTypes
      );
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      const pushedTo = realmOfRun(command, realm);
      // the global assignments are of no realm, so they can be pushed whatever the realm
      if (
        options.orgPrivilegesId !== 'privilegeAssignments' &&
        refusesRootRealmOfCloud(pushedTo, 'organization privileges of its own')
      ) {
        process.exitCode = 1;
        return;
      }
      verboseMessage(
        `Importing organization privileges config for ${options.orgPrivilegesId || 'all realms'}`
      );
      const outcome = await configManagerImportOrgPrivileges(
        options.orgPrivilegesId,
        options.allowFailures,
        pushedTo
      );
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
