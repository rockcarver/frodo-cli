import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import { getTokens } from '../../ops/AuthenticateOps';
import { allowCredentialStorage } from '../../ops/CredentialStorageOps';
import { fetchLogs, provisionCreds } from '../../ops/LogOps';
import * as config from '../../utils/Config';
import {
  printError,
  printMessage,
  verboseMessage,
} from '../../utils/terminal/Console';
import { allowLocalMasterKeyOption, FrodoCommand } from '../FrodoCommand';
import { sourcesOptionM } from './log';

const { resolveLevel } = frodo.cloud.log;
const { getConnectionProfile, saveConnectionProfile } = frodo.conn;

const SECONDS_IN_30_DAYS = 2592000;
const SECONDS_IN_1_HOUR = 3600;
const LOG_TIME_WINDOW_MAX = SECONDS_IN_30_DAYS;

const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

export default function setup() {
  const program = new FrodoCommand(
    'frodo log fetch',
    ['realm'],
    deploymentTypes
  );
  program
    .description(
      'Fetch Identity Cloud logs between a specified begin and end time period.\
  WARNING: depending on filters and time period specified, this could take substantial time to complete.'
    )
    .addOption(sourcesOptionM)
    .addOption(allowLocalMasterKeyOption)
    .addOption(
      new Option(
        '-l, --level <level>',
        'Set log level filter. You can specify the level as a number or a string. \
  Following values are possible (values on the same line are equivalent): \
  \n0, SEVERE, FATAL, or ERROR\n1, WARNING, WARN or CONFIG\
  \n2, INFO or INFORMATION\n3, DEBUG, FINE, FINER or FINEST\
  \n4 or ALL'
      ).default('ALL', `${resolveLevel('ALL')}`)
    )
    .addOption(
      new Option('-t, --transaction-id <txid>', 'Filter by transactionId.')
    )
    .addOption(
      new Option(
        '-f, --query-filter <filter exp>',
        'Filter using a query expression.'
      )
    )
    .addOption(
      new Option(
        '-b, --begin-timestamp <beginTs>',
        'Begin timestamp for period (in ISO8601, example: "2022-10-13T19:06:28Z", or "2022-09.30". \
  Cannot be more than 30 days in the past. If not specified, logs from one hour ago are fetched.'
      )
    )
    .addOption(
      new Option(
        '-e, --end-timestamp <endTs>',
        'End timestamp for period. Default: "now".'
      )
    )
    .addOption(
      new Option(
        '-s, --search-string <ss>',
        'Filter by a specific string (ANDed with transactionID filter).'
      )
    )
    .addOption(
      new Option(
        '-d, --defaults',
        'Use default logging noise filters.'
      ).default(
        false,
        `Use custom logging noise filters defined in $HOME/${config.FRODO_LOG_NOISEFILTER_FILENAME}`
      )
    )
    .action(async (host, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(host, user, password, options, command);

      let foundCredentials = false;

      if (!state.getHost()) {
        printMessage(
          'No host specified. Provide a host URL, or a unique substring/alias identifying a saved connection profile.',
          'error'
        );
        process.exitCode = 1;
        return;
      }

      const conn = await getConnectionProfile();
      if (conn) state.setHost(conn.tenant);

      // log api creds have been supplied as username and password arguments
      if (state.getUsername() && state.getPassword()) {
        verboseMessage(`Using log api credentials from command line.`);
        state.setLogApiKey(state.getUsername());
        state.setLogApiSecret(state.getPassword());
        foundCredentials = true;
      }
      // log api creds from connection profile
      else if (conn && conn.logApiKey != null && conn.logApiSecret != null) {
        verboseMessage(`Using log api credentials from connection profile.`);
        state.setLogApiKey(conn.logApiKey);
        state.setLogApiSecret(conn.logApiSecret);
        foundCredentials = true;
      }
      // log api creds have been supplied via env variables
      else if (state.getLogApiKey() && state.getLogApiSecret()) {
        verboseMessage(`Using log api credentials from environment variables.`);
        foundCredentials = true;
      }
      // no log api creds but got username and password, so can try to create them
      else if (conn && conn.username && conn.password) {
        printMessage(
          `Found admin credentials in connection profile, attempting to create log api credentials...`
        );
        state.setUsername(conn.username);
        state.setPassword(conn.password);
        if (await getTokens(true, true, deploymentTypes)) {
          if (
            !(await allowCredentialStorage(state.getHost(), {
              adding: ['logApi'],
              allowLocalMasterKey: options.allowLocalMasterKey,
              logApi: true,
            }))
          ) {
            process.exitCode = 1;
            return;
          }
          const creds = await provisionCreds();
          state.setLogApiKey(creds.api_key_id as string);
          state.setLogApiSecret(creds.api_key_secret as string);
          try {
            await saveConnectionProfile(state.getHost(), { automatic: true });
          } catch (error) {
            printError(error);
          }
          foundCredentials = true;
        }
        // unable to create credentials
        else {
          printMessage(`Unable to create log api credentials.`);
        }
      }

      if (foundCredentials) {
        const now = Date.now() / 1000;
        const nowString = new Date(now * 1000).toISOString();
        let beginTs;
        let endTs;

        if (
          (typeof options.beginTimestamp === 'undefined' ||
            !options.beginTimestamp) &&
          (typeof options.endTimestamp === 'undefined' || !options.endTimestamp)
        ) {
          beginTs = -1;
          endTs = -1;
        } else {
          if (
            typeof options.beginTimestamp === 'undefined' ||
            !options.beginTimestamp
          ) {
            // no beginTimestamp value specified, default is 1 hour ago
            const tempStartDate = new Date();
            tempStartDate.setTime((now - SECONDS_IN_1_HOUR) * 1000);
            options.beginTimestamp = tempStartDate.toISOString();
            // also override endTimestamp to now
            const tempEndDate = new Date();
            tempEndDate.setTime(now * 1000);
            options.endTimestamp = tempEndDate;
            printMessage(
              'No begin timestamp specified, defaulting to logs from 1 hour ago',
              'info'
            );
          }
          if (
            typeof options.endTimestamp === 'undefined' ||
            !options.endTimestamp
          ) {
            // no endTimestamp value specified, default is now
            options.endTimestamp = nowString;
            printMessage(
              'No end timestamp specified, defaulting end timestamp to "now"',
              'info'
            );
          }
          beginTs = Date.parse(options.beginTimestamp) / 1000;
          endTs = Date.parse(options.endTimestamp) / 1000;
          if (endTs < beginTs) {
            printMessage(
              'End timestamp can not be before begin timestamp',
              'error'
            );
            process.exitCode = 1;
            return;
          }
          if (now - beginTs > LOG_TIME_WINDOW_MAX) {
            printMessage(
              'Begin timestamp can not be more than 30 days in the past',
              'error'
            );
            process.exitCode = 1;
            return;
          }
        }
        printMessage(
          `Fetching ID Cloud logs from the following sources: ${
            command.opts().sources
          } and levels [${resolveLevel(command.opts().level)}] of ${
            conn.tenant
          }...`
        );

        await fetchLogs(
          command.opts().sources,
          beginTs == -1 ? null : new Date(beginTs * 1000).toISOString(),
          endTs == -1 ? null : new Date(endTs * 1000).toISOString(),
          resolveLevel(command.opts().level),
          command.opts().transactionId,
          command.opts().queryFilter,
          command.opts().searchString,
          null,
          config.getNoiseFilters(options.defaults)
        );
        // printMessage(`count: ${counter++}, ts: ${new Date().toISOString()}`);
      }
      // no log api credentials
      else {
        printMessage('No log api credentials found!');
        process.exitCode = 1;
        program.help();
      }
    });

  return program;
}
