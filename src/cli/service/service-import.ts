import { Option } from 'commander';
import { trackLogin } from '../../ops/AuthenticateOps';
import {
  importFirstServiceFromFile,
  importServiceFromFile,
  importServicesFromFile,
  importServicesFromFiles,
} from '../../ops/ServiceOps.js';
import {
  checkCleanImport,
  confirmCleanImport,
  SERVICE_CLEAN_HELP,
} from '../../utils/operation/CleanImport';
import { printMessage, verboseMessage } from '../../utils/terminal/Console.js';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand('frodo service import');

  interface ServiceImportOptions {
    file?: string;
    all?: boolean;
    serviceId?: string;
    allSeparate?: boolean;
    type?: string;
    insecure?: boolean;
    clean?: boolean;
    yes?: boolean;
    directory?: string;
    verbose?: boolean;
    debug?: boolean;
    curlirize?: boolean;
    global?: boolean;
    currentRealm?: boolean;
    allowFailures?: boolean;
  }

  program
    .description('Import AM services.')
    .addOption(
      new Option(
        '-i, --service-id <service-id>',
        'Service id. Cannot be used with -a or -A.'
      ).conflicts(['all', 'allSeparate'])
    )
    .addOption(
      new Option(
        '-f, --file <file>',
        'Name of the file to import services from. Cannot be used with -A.'
      ).conflicts(['allSeparate'])
    )
    .addOption(
      new Option(
        '-a, --all',
        'Import all services from a single file. Cannot be used with -i or -A.'
      ).conflicts(['serviceId', 'allSeparate'])
    )
    .addOption(new Option('--clean', SERVICE_CLEAN_HELP))
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation before --clean deletes the services of -a or -A. Required with them when there is no terminal. An import of one service never asks.'
      )
    )
    .addOption(
      new Option(
        '-A, --all-separate',
        'Import all services from separate files <id>.service.json. Cannot be used with -i, -f or -a.'
      ).conflicts(['serviceId', 'file', 'all'])
    )
    .addOption(
      new Option(
        '-g, --global',
        'Import service(s) as global service(s).'
      ).default(false)
    )
    .addOption(
      new Option(
        '-r, --current-realm',
        'Import service(s) into the current realm. Use this flag if you exported a service from one realm and are importing into another realm.'
      ).default(false)
    )
    .requireOneOf({
      options: ['all', 'allSeparate', 'file', 'serviceId'],
      purpose: 'what to import',
    })
    .multiOp()
    .action(
      async (
        host: string,
        realm: string,
        user: string,
        password: string,
        options: ServiceImportOptions,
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
        // a failed login has said why: it must not be reported as unrecognized options
        const { login, loginFailed } = trackLogin();

        const clean = options.clean ?? false;
        const globalConfig = options.global ?? false;
        const realmConfig = globalConfig
          ? false
          : (options.currentRealm ?? false);

        // --clean with -a or -A deletes several services, so it asks first
        // (cli record 0037: one named service never asks); a run that nobody
        // can be asked about is refused before the login
        const cleansMany =
          clean &&
          Boolean((options.all && options.file) || options.allSeparate);
        if (cleansMany && !checkCleanImport(options.yes)) {
          process.exitCode = 1;
          return;
        }
        const agreed = async () =>
          !cleansMany || (await confirmCleanImport(options.yes));

        // import by id
        if (options.serviceId && options.file && (await login())) {
          verboseMessage('Importing service...');
          const outcome = await importServiceFromFile(
            options.serviceId,
            options.file,
            {
              clean,
              global: globalConfig,
              realm: realmConfig,
            }
          );
          if (!outcome) process.exitCode = 1;
        }
        // -a / --all
        else if (options.all && options.file && (await login())) {
          if (!(await agreed())) {
            process.exitCode = 1;
            return;
          }
          verboseMessage('Importing all services from a single file...');
          const outcome = await importServicesFromFile(
            options.file,
            {
              clean,
              global: globalConfig,
              realm: realmConfig,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // -A / --all-separate
        else if (options.allSeparate && (await login())) {
          if (!(await agreed())) {
            process.exitCode = 1;
            return;
          }
          verboseMessage('Importing all services from separate files...');
          const outcome = await importServicesFromFiles(
            {
              clean,
              global: globalConfig,
              realm: realmConfig,
            },
            options.allowFailures
          );
          if (!outcome) process.exitCode = 1;
        }
        // import file
        else if (options.file && (await login())) {
          verboseMessage('Importing service...');
          const outcome = await importFirstServiceFromFile(options.file, {
            clean,
            global: globalConfig,
            realm: realmConfig,
          });
          if (!outcome) process.exitCode = 1;
        }
        // a failed login has been reported by getTokens
        else if (loginFailed()) {
          process.exitCode = 1;
        }
        // unrecognized combination of options or no options
        else {
          printMessage(
            'Unrecognized combination of options or no options...',
            'error'
          );
          process.exitCode = 1;
          program.help();
        }
      }
      // end command logic inside action handler
    );

  return program;
}
