import { state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  deleteRealmServices,
  deleteService,
  deleteServices,
  previewServiceDelete,
} from '../../ops/ServiceOps.js';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { PLAIN_NAME_RULE } from '../../utils/PlainName';
import c from '../../utils/terminal/ColorTheme';
import { printMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo service delete');

  interface ServiceDeleteOptions {
    serviceId?: string;
    yes?: boolean;
    type?: string;
    insecure?: boolean;
    verbose?: boolean;
    debug?: boolean;
    curlirize?: boolean;
    all?: boolean;
    dryRun?: boolean;
    global?: boolean;
    allowFailures?: boolean;
  }

  program
    .description('Delete AM services.')
    .multiOp()
    .addOption(
      selectorOption(
        '-i, --service-id <service-id>',
        'Id of Service to be deleted. Cannot be used with -a.',
        ['--id']
      ).conflicts(['all'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Delete all services. In a realm DataStoreService is kept; with -g every global service is deleted. Cannot be used with -i.'
      ).conflicts(['serviceId'])
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which services would be deleted without deleting them.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before deleting all services. Required with -a when there is no terminal.'
      )
    )
    .addOption(new Option('-g, --global', 'Delete global services.'))
    .addHelpText(
      'after',
      `A delete of all services (-a) of a realm names the services that a realm commonly depends on (the identity stores, the OAuth 2.0 provider, the social identity providers, the email service, the PingOne connection, the self-service journeys, the session settings, the base URL and the valid goto URLs) in its plan, and says what goes with them. It does not refuse to delete them: AM accepts every one of these deletions, and what a realm does without one has not been observed by this command. A service that was deleted by mistake can be created again with frodo config push services from a frodo config pull services made before, as far as pull services exports it: it never exports DataStoreService, which -a keeps and a delete that names it with -i can still delete.\n` +
        `What a delete does when something fails, for the services of a realm (the global services of -g are not covered here): every service is one operation, named realm/service (root/service in the root realm), and a realm whose services cannot be listed is one operation too, named realm and its name (realm alpha). One that fails does not stop the others: a delete that runs prints one summary of what failed and exits with code 1 if any failed.\n` +
        `For the services of a realm, a service whose id, or the type or id of one of its next descendents, is not a plain name (${PLAIN_NAME_RULE}) is never deleted: no delete request is sent for it, and in a delete of all services it counts as one failed service, however many of its next descendents are not plain; a delete that names it with -i is refused with an error and exit code 1, and prints no summary.\n` +
        `For the services of a realm, --allow-failures keeps the exit code at 0 in a delete that runs (-i, -a with -y, or -a after the question was answered yes), for a service that could not be read or deleted and for a realm that could not be listed. In a delete of all services with -y it forgives a service with such an id too; in a delete that names the service with -i it never does.\n` +
        `For the services of a realm, --allow-failures never forgives a service that is not in the realm: -i names one service, so one that the realm does not list exits with code 1, also with -d and with --allow-failures.\n` +
        `For the services of a realm, a dry run (-d) does not depend on --allow-failures: it exits with code 1 for a service that is not in the realm, that cannot be read or that has such an id, and for a realm that cannot be listed, also with it.\n` +
        `For the services of a realm, on a terminal, -a without -y shows a plan before it asks. The plan is a dry run, so it ignores --allow-failures: it stops at any service that failed in it, one that cannot be read or one with such an id, and at a realm that cannot be listed, also with --allow-failures, with exit code 1, before the question and with nothing deleted.\n` +
        `For the services of a realm, a plan that shows a next descendent whose type or id is not a plain name says that nothing was asked and nothing was deleted. A service that is not read because of its own id (a / or a ; in it, for example) is reported as one that could not be read.\n` +
        `With -y and without -d there is no plan: the services that can be deleted are deleted, and each one that failed counts as a failed service. A delete that names one service with -i deletes only that one.\n` +
        `For the services of a realm, with -i only the named service counts: another service of the realm that cannot be read is a warning.\n` +
        `Usage Examples:\n` +
        `  Delete a service of the realm, and log in with AM base URL, realm, username, and password:\n` +
        c.command(
          `  $ frodo service delete -i baseurl ${s.amBaseUrl} ${s.realm} ${s.username} '${s.password}'\n`
        ) +
        `  Show which service would be deleted, without deleting it:\n` +
        c.command(`  $ frodo service delete -i baseurl -d ${s.connId}\n`) +
        `  Show which services of the realm would be deleted, without deleting any:\n` +
        c.command(`  $ frodo service delete -a -d ${s.connId}\n`) +
        `  Delete all services of the realm except the data store without asking, which is required without a terminal (without -y a terminal is asked first):\n` +
        c.command(`  $ frodo service delete -a -y ${s.connId}\n`) +
        `  Show which global services would be deleted, without deleting any:\n` +
        c.command(`  $ frodo service delete -g -a -d ${s.connId}\n`)
    )
    // without it `-y` alone reached the delete of every service
    .requireOneOf({
      options: ['serviceId', 'all'],
      purpose: 'what to delete',
    })
    .action(
      async (
        host: string,
        realm: string,
        user: string,
        password: string,
        options: ServiceDeleteOptions,
        command
      ) => {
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
            what: 'all services',
            yes: options.yes,
            dryRun: options.dryRun,
          })
        ) {
          process.exitCode = 1;
          return;
        }

        const globalConfig = options.global ?? false;

        // The login comes first: a service that was not given is asked for by
        // the framework once it worked (a service picker, record 0038), and a
        // declined pick makes getTokens fail.
        if (await getTokens()) {
          // delete by id
          if (options.serviceId) {
            // a preview reads the services and deletes nothing; a service that
            // is not there fails it, as it fails the delete
            if (options.dryRun) {
              const outcome = await previewServiceDelete(
                options.serviceId,
                globalConfig
              );
              if (!outcome) process.exitCode = 1;
              return;
            }
            // the services of a realm are deleted by
            // `configManagerDeleteServices`, given the one realm; the global
            // services keep their own delete
            const outcome = globalConfig
              ? await deleteService(options.serviceId, true)
              : await deleteRealmServices(
                  options.serviceId,
                  options.allowFailures
                );
            if (!outcome) process.exitCode = 1;
          }
          // --all -a
          else if (options.all) {
            if (
              !(await confirmBulkDelete({
                what: 'all services',
                yes: options.yes,
                dryRun: options.dryRun,
                // the question of the realm names the realm and the host; the
                // one of the global services says that they are global
                warning: globalConfig
                  ? `This permanently deletes all global services from ${state.getHost()}.`
                  : undefined,
                showPlan: () => previewServiceDelete(undefined, globalConfig),
              }))
            ) {
              process.exitCode = 1;
              return;
            }
            if (options.dryRun) {
              const outcome = await previewServiceDelete(
                undefined,
                globalConfig
              );
              if (!outcome) process.exitCode = 1;
              return;
            }
            const outcome = globalConfig
              ? await deleteServices(true, options.allowFailures)
              : await deleteRealmServices(undefined, options.allowFailures);
            if (!outcome) process.exitCode = 1;
          }
          // neither -i nor -a: the picker had no service to offer. Never fall
          // through to deleting all services.
          else {
            printMessage('There is no service to choose from.', 'error');
            process.exitCode = 1;
          }
        }
        // getTokens() failed, or the user escaped the entity picker (declined
        // to run): keep the old exit-1 semantics.
        else {
          process.exitCode = 1;
        }
      }
    );

  return program;
}
