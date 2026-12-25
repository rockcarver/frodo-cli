import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportCors } from '../../../ops/configManager/FrConfigCorsOps';
import c from '../../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo config pull cors');

  program
    .description('Export CORS configuration.')
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Export the global CORS configuration (the filter of IDM, the global service and its configurations) to the file ./config/cors/cors-config.json:\n` +
        c.command(`  $ frodo config pull cors -D ./config ${s.connId}\n`)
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

      if (await getTokens()) {
        verboseMessage('Exporting CORS configuration');
        const outcome = await configManagerExportCors();
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
