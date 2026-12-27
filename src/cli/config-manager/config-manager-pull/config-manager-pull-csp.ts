import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../../ops/AuthenticateOps';
import { configManagerExportCsp } from '../../../ops/configManager/FrConfigCspOps';
import { verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config pull csp',
    [],
    deploymentTypes
  );

  program
    .description('Export content security policy.')
    .addOption(
      new Option(
        '--config-file <file>',
        'The CSP_OVERRIDES json file. ex: "/home/trivir/Documents/csp-overrides.json", or "csp-overrides.json".'
      )
    )
    .addHelpText(
      'after',
      'There is an option to overrides the export file.\n' +
        '-----------------------  Example CSP_OVERRIDES json file ---------------------------------- \n' +
        '{\n' +
        ' "enforced": {\n' +
        '   "active": {\n' +
        '     "$bool": "${CSP_ENFORCED}"\n' +
        '   }\n' +
        ' },\n' +
        ' "report-only": {\n' +
        '"active": {\n' +
        '"$bool": "${CSP_REPORT_ONLY}"\n' +
        '}\n' +
        ' }\n' +
        '}\n'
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
        verboseMessage('Exporting content security policy');
        const outcome = await configManagerExportCsp(options.configFile);
        if (!outcome) process.exitCode = 1;
      } else {
        // getTokens() failed (any option combination is valid here).
        process.exitCode = 1;
      }
    });

  return program;
}
