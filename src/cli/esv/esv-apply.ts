import confirm from '@inquirer/confirm';
import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import { createTable, printMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

const { checkForUpdates, applyUpdates } = frodo.cloud.startup;
const { resolveUserName } = frodo.idm.managed;

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

/**
 * Ask yes or no, and take the end of the input for no. A question that nobody can answer (`< /dev/null`, or a pipe
 * that ran out) would otherwise be rejected only while the process is already ending, with a message of the prompt
 * library that says nothing of what to do, and the exit code would hang on that. A piped answer is taken as before.
 * @param {string} message the question
 * @returns {Promise<boolean>} true for a yes
 */
async function confirmBeforeInputEnds(message: string): Promise<boolean> {
  const inputEnd = new AbortController();
  const end = () => inputEnd.abort();
  process.stdin.once('end', end);
  if (process.stdin.readableEnded) end();
  try {
    return await confirm(
      { message, default: false },
      { signal: inputEnd.signal }
    );
  } catch (error) {
    if (error.name !== 'AbortPromptError') throw error;
    printMessage(
      '\nThe input ended before the question was answered. -y, --yes applies without the question.',
      'error'
    );
    return false;
  } finally {
    process.stdin.removeListener('end', end);
  }
}

export default function setup() {
  const program = new FrodoCommand(
    'frodo esv apply',
    ['realm'],
    deploymentTypes
  );

  program
    .description(
      'Apply pending changes to secrets and variables. Applying pending changes requires a restart of the AM and IDM pods and can take up to 10 minutes to complete.'
    )
    .addOption(
      new Option(
        '--check-only',
        "Check if updated need to be apply but don't apply them."
      ).default(false, 'false')
    )
    .addOption(
      new Option(
        '--force',
        'Force restart of services if no updates are found.'
      )
    )
    .addOption(
      new Option('--no-wait', "Don't wait for the updates to finish applying.")
    )
    .addOption(
      new Option(
        '--timeout <seconds>',
        'Specify a timeout in seconds how long the tool should wait for the apply command to finish. Only effective without --no-wait.'
      ).default(600, '600 secs (10 mins)')
    )
    .addOption(new Option('-y, --yes', 'Answer y/yes to all prompts.'))
    .action(
      // implement command logic inside action handler
      async (host, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          user,
          password,
          options,
          command
        );
        if (await getTokens(false, true, deploymentTypes)) {
          const updates = await checkForUpdates();
          const updatesTable = createTable([
            'Type',
            'Name',
            'Modified',
            'Modifier',
          ]);
          for (const secret of updates.secrets) {
            if (!secret['loaded']) {
              updatesTable.push([
                'secret',
                secret['_id'],
                new Date(secret['lastChangeDate']).toLocaleString(),

                await resolveUserName('teammember', secret['lastChangedBy']),
              ]);
            }
          }
          for (const variable of updates.variables) {
            if (!variable['loaded']) {
              updatesTable.push([
                'variable',
                variable['_id'],
                new Date(variable['lastChangeDate']).toLocaleString(),

                await resolveUserName('teammember', variable['lastChangedBy']),
              ]);
            }
          }
          if (updatesTable.length > 0) {
            printMessage(updatesTable.toString(), 'data');
          }
          if (!options.checkOnly) {
            if (
              updates.secrets?.length ||
              updates.variables?.length ||
              options.force
            ) {
              const ok =
                options.yes ||
                (await confirmBeforeInputEnds(
                  '\nChanges may take up to 10 minutes to propagate, during which time you will not be able to make further updates.\n\nApply updates?'
                ));
              if (ok) {
                if (
                  !(await applyUpdates(options.wait, options.timeout * 1000))
                ) {
                  process.exitCode = 1;
                }
              } else {
                // a no is not done (record 0074)
                printMessage('Nothing was applied.', 'warn');
                process.exitCode = 1;
              }
            }
          }
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
