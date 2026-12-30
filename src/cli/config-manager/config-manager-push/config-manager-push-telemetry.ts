import { frodo } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerImportTelemetry } from '../../../ops/configManager/FrConfigTelemetryOps';
import { ESV_OVERRIDE_EXAMPLE } from '../../../utils/advice/EsvPlaceholderHint';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config push telemetry',
    [],
    deploymentTypes
  );
  program
    .description('Import telemetry exporters.')
    .option(
      '-c, --category <category>',
      'Telemetry category to import (otlp or splunk).'
    )
    .addOption(
      selectorOption(
        '-i, --exporter-id <id>',
        'Id of a single exporter to import. Requires --category.',
        ['-n', '--name']
      )
    )
    .multiOp()
    .writesEsvPlaceholders({ files: true })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Push the log exporters of the folder ./config:\n` +
        c.command(`  $ frodo config push telemetry -D ./config ${s.connId}\n`) +
        `  Push the otlp log exporter with the id test-otlp only, with the value of its header placeholder:\n` +
        c.command(
          `  $ frodo config push telemetry -D ./config -c otlp -i test-otlp -E TELEMETRY_HEADER_OTLP_TEST_OTLP_API_KEY=my-key ${s.connId}\n`
        ) +
        `  ${ESV_OVERRIDE_EXAMPLE}\n` +
        c.command(
          `  $ frodo config push telemetry -D ./config --allow-unresolved-esv ${s.connId}\n`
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
      if (options.exporterId && !options.category) {
        printMessage(
          'Named telemetry config requires category (e.g. --category otlp)',
          'error'
        );
        process.exitCode = 1;
        program.help();
      }

      const getTokensIsSuccessful = await getTokens(
        false,
        true,
        deploymentTypes
      );
      if (!getTokensIsSuccessful) {
        process.exitCode = 1;
        return;
      }
      verboseMessage('Importing telemetry.');
      const outcome = await configManagerImportTelemetry(
        options.category,
        options.exporterId,
        options.allowFailures
      );
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
