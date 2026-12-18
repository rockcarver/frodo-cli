import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { pushFromFolder } from '../../../ops/FileSetRuns';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push cookie-domains',
    [],
    deploymentTypes
  );

  program
    .description('Import cookie domains.')
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the cookie domains of the folder ./config using a connection profile:\n` +
        c.command(
          `  $ frodo config push cookie-domains -D ./config ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push cookie-domains -D ./config --allow-unresolved-esv ${s.connId}\n`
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
        verboseMessage('Importing cookie domains...');
        const outcome = await pushFromFolder(
          (reader) => frodo.cloud.env.pushCookieDomainsConfig(reader),
          'cookie domains'
        );
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
