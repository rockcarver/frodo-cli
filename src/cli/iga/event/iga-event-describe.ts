import { frodo, state } from '@rockcarver/frodo-lib';
import * as s from '../../../help/SampleData';
import { getTokens } from '../../../ops/AuthenticateOps';
import { describeEvent } from '../../../ops/cloud/iga/IgaEventOps';
import c from '../../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../../utils/terminal/Console';
import { FrodoCommand } from '../../FrodoCommand';
import { selectorOption } from '../../SelectorOption';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;
const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo iga event describe',
    [],
    deploymentTypes
  );
  program
    .description('Describe an event.')
    .addOption(
      selectorOption(
        '-i, --event-id <event-id>',
        'Event id. Cannot be used with -n.'
      ).conflicts(['eventName'])
    )
    .addOption(
      selectorOption(
        '-n, --event-name <event-name>',
        'Event name. Will fail if multiple events of the same name. Cannot be used with -i.'
      ).conflicts(['eventId'])
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Describe the event with the id '${s.eventId}' and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo iga event describe -i ${s.eventId} ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Describe the event named '${s.eventName}' using a connection profile:\n` +
        c.command(
          `  $ frodo iga event describe -n '${s.eventName}' ${s.connId}\n`
        )
    )
    .requireOneOf({
      options: ['eventId', 'eventName'],
      purpose: 'which event',
    })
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
      if (!state.getIsIGA()) {
        printMessage(
          'Command not supported for non-IGA cloud tenants',
          'error'
        );
        process.exitCode = 1;
        return;
      }
      verboseMessage(
        `Describing event ${options.eventId || options.eventName}...`
      );
      const outcome = await describeEvent(options.eventId, options.eventName);
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
