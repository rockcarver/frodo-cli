import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportCors } from '../../../ops/configManager/FrConfigCorsOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config push cors');

  program
    .description('Import CORS configuration.')
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the global CORS configuration of the file ./config/cors/cors-config.json (the filter of IDM, the global service and its configurations; nothing is deleted):\n` +
        c.command(`  $ frodo config push cors -D ./config ${s.connId}\n`) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push cors -D ./config --allow-unresolved-esv ${s.connId}\n`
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

      const getTokensIsSuccessful = await getTokens();
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing cors configuration.');
      const outcome = await configManagerImportCors();
      if (!outcome) process.exitCode = 1;
    });

  return program;
}
