import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteCustomNode,
  deleteCustomNodes,
  previewCustomNodeDelete,
  printCustomNodesDeletePlan,
} from '../../ops/NodeOps';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import c from '../../utils/terminal/ColorTheme';
import { printMessage, verboseMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo node delete');

  program
    .description('Delete custom nodes.')
    .addOption(
      selectorOption(
        '-i, --node-id <node-id>',
        'Custom node id or service name. Cannot be used with -n or -a.'
      ).conflicts(['nodeName', 'all'])
    )
    .addOption(
      selectorOption(
        '-n, --node-name <node-name>',
        'Custom node display name. Cannot be used with -i or -a.'
      ).conflicts(['nodeId', 'all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all custom nodes. Cannot be used with -i or -n.'
      ).conflicts(['nodeId', 'nodeName'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which custom nodes would be deleted without deleting them.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all custom nodes. Required with -a when there is no terminal.'
      )
    )
    .addHelpText(
      'after',
      `Usage Examples:\n` +
        `  Delete a custom node by id or service name:\n` +
        c.command(`  $ frodo node delete -i ExampleNode ${s.connId}\n`) +
        `  Delete a custom node by display name:\n` +
        c.command(`  $ frodo node delete -n 'Example Node' ${s.connId}\n`) +
        `  Show which custom node would be deleted, without deleting it:\n` +
        c.command(`  $ frodo node delete -i ExampleNode -d ${s.connId}\n`) +
        `  Show which custom nodes would be deleted, without deleting any:\n` +
        c.command(`  $ frodo node delete -a -d ${s.connId}\n`) +
        `  Delete all custom nodes without asking, which is required without a terminal (without -y a terminal is asked first), and log in with AM base URL, username, and password:\n` +
        c.command(
          `  $ frodo node delete -a -y ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        )
    )
    .requireOneOf({
      options: ['all', 'nodeId', 'nodeName'],
      purpose: 'what to delete',
    })
    .multiOp()
    .action(async (host, realm, user, password, options, command) => {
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
          what: 'all custom nodes',
          yes: options.yes,
          dryRun: options.dryRun,
        })
      ) {
        process.exitCode = 1;
        return;
      }
      // On a terminal the framework offers a custom node to pick, after the
      // login, when -i and -n were both left out (cli record 0038). A failed
      // login, a declined pick and a failed read all stop here.
      if (!(await getTokens())) {
        process.exitCode = 1;
        return;
      }
      if (options.nodeId || options.nodeName) {
        // a preview reads the custom node and deletes nothing; one that is not
        // there fails it, as it fails the delete
        if (options.dryRun) {
          const outcome = await previewCustomNodeDelete(
            options.nodeId,
            options.nodeName
          );
          if (!outcome) process.exitCode = 1;
          return;
        }
        verboseMessage(
          `Deleting custom node ${options.nodeName ? options.nodeName : options.nodeId}...`
        );
        const outcome = await deleteCustomNode(
          options.nodeId,
          options.nodeName
        );
        if (!outcome) process.exitCode = 1;
      } else if (options.all) {
        if (
          !(await confirmBulkDelete({
            what: 'all custom nodes',
            yes: options.yes,
            dryRun: options.dryRun,
            showPlan: printCustomNodesDeletePlan,
          }))
        ) {
          process.exitCode = 1;
          return;
        }
        if (options.dryRun) {
          const outcome = await printCustomNodesDeletePlan();
          if (!outcome) process.exitCode = 1;
          return;
        }
        verboseMessage(`Deleting all custom nodes...`);
        const outcome = await deleteCustomNodes(options.allowFailures);
        if (!outcome) process.exitCode = 1;
      } else {
        // an empty list leaves nothing to pick from
        printMessage('No custom nodes found to delete.');
      }
    });

  return program;
}
