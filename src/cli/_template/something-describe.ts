import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const { DEPLOYMENT_TYPES } = frodo.utils.constants;

const deploymentTypes = DEPLOYMENT_TYPES;

export default function setup() {
  const program = new FrodoCommand(
    'frodo something describe',
    [],
    deploymentTypes
  );

  program
    .description('Describe something.')
    // a describe that needs an id declares it required (or in a one-of group);
    // one that describes all without it says so in the help
    .addOption(
      new Option(
        '-i, --something-id <something-id>',
        '[Something] id.'
      ).makeOptionMandatory()
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Describe one of the [somethings] using a connection profile:\n` +
        c.command(`  $ frodo something describe -i example-id ${s.connId}\n`) +
        `  Print it as JSON and log in with AM base URL, realm, username and password:\n` +
        c.command(
          `  $ frodo something describe -i example-id --json ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        )
    )
    .action(
      // implement command logic inside action handler
      async (host, realm, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          realm,
          user,
          password,
          options,
          command
        );
        if (await getTokens(false, true, deploymentTypes)) {
          // code goes here
          // A describe prints through printDocument; wrap nothing by hand:
          //   import { printDocument } from '../../utils/terminal/Console';
          //   import { partsOfObject } from '../../utils/terminal/PropertyLayout';
          //   printDocument([
          //     { heading: `${thing.id}: ${thing.name}` },
          //     { block: { Type: thing.type, Enabled: thing.enabled } },
          //     { section: 'Details', rows: thing.details },
          //   ]); // or printDocument(partsOfObject(thing)) for any plain object
          // A part has exactly one shape: { heading }, { block }, or
          // { section } with rows, text or items. The layout never cuts a URL
          // or an id, so one that does not fit runs past the edge.
          // For --json print the library's object as text, with
          // printMessage(JSON.stringify(thing, null, 2), 'data'): an object
          // given to printMessage itself is dumped as a JavaScript value, not
          // written as JSON.
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
