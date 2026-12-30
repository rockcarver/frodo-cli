import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import { describeScript } from '../../ops/ScriptOps';
import { verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo script describe');

  program
    .description('Describe script.')
    .addOption(
      new Option(
        '-i, --script-id <uuid>',
        'Uuid of the script. Cannot be used with -n.'
      ).conflicts(['scriptName'])
    )
    .addOption(
      new Option(
        '-n, --script-name <name>',
        'Name of the script. Cannot be used with -i.'
      ).conflicts(['scriptId'])
    )
    .addOption(
      new Option(
        '-f, --file [file]',
        'Optional export file to use to determine usage. Overrides -D, --directory. Only used if -u or --usage is provided as well.'
      )
    )
    .addOption(
      new Option(
        '-u, --usage',
        'List all uses of the script. If a file is provided with -f or --file, it will search for usage in the file. If a directory is provided with -D or --directory, it will search for usage in all .json files in the directory and sub-directories. If no file or directory is provided, it will perform a full export automatically to determine usage.'
      ).default(false, 'false')
    )
    .addOption(new Option('--json', 'Output in JSON format.'))
    .requireOneOf({
      options: ['scriptName', 'scriptId'],
      purpose: 'which script',
    })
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
        // On a terminal the framework offers a script to pick, after the
        // login, when -i and -n were both left out (cli record 0038).
        if ((await getTokens()) && (options.scriptName || options.scriptId)) {
          verboseMessage(
            `Describing script ${options.scriptName ? options.scriptName : options.scriptId}...`
          );
          const outcome = await describeScript(
            options.scriptId,
            options.scriptName,
            options.file,
            options.usage,
            options.json
          );
          if (!outcome) process.exitCode = 1;
        }
        // No branch ran: with requireOneOf satisfied, the only way here is
        // getTokens() failing -- keep the old exit-1 semantics.
        else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
