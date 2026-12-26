import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteRemoteProxies,
  deleteRemoteProxy,
  previewDeleteRemoteProxies,
  previewDeleteRemoteProxy,
} from '../../ops/RemoteProxyOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { DRY_RUN_HELP } from '../../utils/operation/DeletePreview';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import { verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo idm remote-proxy delete',
    [],
    deploymentTypes
  );

  program
    .description('Delete IDM remote proxies.')
    .addOption(
      new Option(
        '-i, --proxy-id <proxy-id>',
        'Remote proxy name. Cannot be used with -a.'
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all remote proxies. Cannot be used with -i.'
      ).conflicts(['proxyId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which remote proxies would be deleted and delete nothing.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all remote proxies. Required with -a when there is no terminal.'
      )
    )
    .addHelpText('after', DRY_RUN_HELP)
    .requireOneOf({
      options: ['all', 'proxyId'],
      purpose: 'what to delete',
    })
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Delete the remote proxy "${s.remoteProxyId}":\n` +
        c.command(
          `  $ frodo idm remote-proxy delete -i ${s.remoteProxyId} ${s.amBaseUrl}\n`
        ) +
        `  Show which remote proxies a delete of all of them would remove, and delete nothing:\n` +
        c.command(`  $ frodo idm remote-proxy delete -a -d ${s.connId}\n`) +
        `  Delete all remote proxies without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo idm remote-proxy delete -a -y ${s.connId}\n`)
    )
    .multiOp()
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
        // a run that nobody can be asked about is refused before the login
        // (cli record 0037)
        if (
          options.all &&
          !checkBulkDelete({
            what: 'all remote proxies',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }
        if (await getTokens(false, true, deploymentTypes)) {
          let outcome: boolean;
          if (options.proxyId) {
            if (options.dryRun) {
              if (!(await previewDeleteRemoteProxy(options.proxyId)))
                process.exitCode = 1;
              return;
            }
            verboseMessage(`Deleting remote proxy "${options.proxyId}"...`);
            outcome = await deleteRemoteProxy(options.proxyId);
          } else {
            if (
              !(await confirmBulkDelete({
                what: 'all remote proxies',
                yes: options.yes,
                dryRun: options.dryRun,
                showPlan: planAfterHeading(() => previewDeleteRemoteProxies()),
              }))
            ) {
              process.exitCode = 1;
              return;
            }
            if (options.dryRun) {
              if (!(await previewDeleteRemoteProxies(options.allowFailures)))
                process.exitCode = 1;
              return;
            }
            verboseMessage('Deleting all remote proxies...');
            outcome = await deleteRemoteProxies(options.allowFailures);
          }
          if (!outcome) process.exitCode = 1;
        } else {
          process.exitCode = 1;
        }
      }
      // end command logic inside action handler
    );

  return program;
}
