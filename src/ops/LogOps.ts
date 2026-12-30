import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { ClientRequest } from 'node:http';
import {
  frodo,
  state,
  type LogApiKey,
  type LogEventPayloadSkeleton,
  type LogTailStream,
} from '@rockcarver/frodo-lib';
import { isNotFoundError } from '../utils/advice/ErrorCause';
import {
  previewDeleteAll,
  previewDeleteOne,
} from '../utils/operation/DeletePreview';
import { OperationRun } from '../utils/OperationRun';
import c from '../utils/terminal/ColorTheme';
import {
  createKeyValueTable,
  createTable,
  debugMessage,
  failSpinner,
  printError,
  printMessage,
  showSpinner,
  succeedSpinner,
  verboseMessage,
} from '../utils/terminal/Console';
import { getTokens } from './AuthenticateOps';
import { allowCredentialStorage } from './CredentialStorageOps';

const {
  getLogApiKey,
  getLogApiKeys,
  createLogApiKey,
  fetch,
  createLogTailStream,
  getDefaultNoiseFilter,
  resolvePayloadLevel,
  deleteLogApiKey: _deleteLogApiKey,
} = frodo.cloud.log;
const { getConnectionProfile, saveConnectionProfile } = frodo.conn;

/**
 * Resolves and applies Log API credentials onto `state`, in priority
 * order: explicit username/password on the command line, an existing
 * connection profile's saved log API key/secret, environment variables,
 * or (if the profile has admin username/password instead) provisioning a
 * fresh log API key on the fly. Shared by `frodo log tail` and
 * `frodo debug` — both need exactly this bootstrap before they can call
 * the Log API at all.
 * @param deploymentTypes the deployment types the command supports
 * @param options.allowLocalMasterKey the value of `--allow-local-master-key`
 * @returns whether usable Log API credentials ended up on `state`; `null` when a new one may not be saved, which has been said
 */
export async function ensureLogApiCredentials(
  deploymentTypes: string[],
  { allowLocalMasterKey }: { allowLocalMasterKey?: boolean } = {}
): Promise<boolean | null> {
  // Fail fast and clearly on a genuinely absent host -- unlike getTokens()'s
  // implicit path, this bootstrap resolves a connection profile directly
  // and has no guard of its own otherwise, so a missing host would
  // silently fall through to whatever profile matches an empty search
  // instead of reporting the real problem before any network call.
  if (!state.getHost()) {
    printMessage(
      'No host specified. Provide a host URL, or a unique substring/alias identifying a saved connection profile.',
      'error'
    );
    return false;
  }
  const conn = await getConnectionProfile();
  if (conn) state.setHost(conn.tenant);

  if (state.getUsername() && state.getPassword()) {
    verboseMessage(`Using log api credentials from command line.`);
    state.setLogApiKey(state.getUsername());
    state.setLogApiSecret(state.getPassword());
    return true;
  }
  if (conn && conn.logApiKey != null && conn.logApiSecret != null) {
    verboseMessage(`Using log api credentials from connection profile.`);
    state.setLogApiKey(conn.logApiKey);
    state.setLogApiSecret(conn.logApiSecret);
    return true;
  }
  if (state.getLogApiKey() && state.getLogApiSecret()) {
    verboseMessage(`Using log api credentials from environment variables.`);
    return true;
  }
  if (conn && conn.username && conn.password) {
    printMessage(
      `Found admin credentials in connection profile, attempting to create log api credentials...`
    );
    state.setUsername(conn.username);
    state.setPassword(conn.password);
    if (await getTokens(true, true, deploymentTypes)) {
      if (
        !(await allowCredentialStorage(state.getHost(), {
          adding: ['logApi'],
          allowLocalMasterKey,
          logApi: true,
        }))
      ) {
        return null;
      }
      const creds = await provisionCreds();
      state.setLogApiKey(creds.api_key_id as string);
      state.setLogApiSecret(creds.api_key_secret as string);
      try {
        await saveConnectionProfile(state.getHost(), { automatic: true });
      } catch (error) {
        printError(error);
      }
      return true;
    }
    printMessage(`Unable to create log api credentials.`);
  }
  return false;
}

export async function listLogApiKeys(long = false): Promise<boolean> {
  let outcome = false;
  try {
    const keys = await getLogApiKeys();
    if (long) {
      const table = createTable(['Key Id', 'Name', 'Created at']);
      for (const key of keys) {
        table.push([key.api_key_id, key.name, key.created_at]);
      }
      printMessage(table.toString(), 'data');
    } else {
      for (const key of keys) {
        printMessage(`${key.api_key_id}`, 'data');
      }
    }
    outcome = true;
  } catch (error) {
    printError(error);
  }
  return outcome;
}

/**
 * What `describe` shows of a log API key: its id, its name and when it was
 * created. The secret of a key is returned once, when the key is created, and is
 * never printed here, whatever the tenant answers.
 * @param {LogApiKey} key the key as the library reads it
 * @returns {Pick<LogApiKey, 'api_key_id' | 'name' | 'created_at'>} the fields that are shown
 */
function visibleFieldsOf(
  key: LogApiKey
): Pick<LogApiKey, 'api_key_id' | 'name' | 'created_at'> {
  return {
    api_key_id: key.api_key_id,
    name: key.name,
    created_at: key.created_at,
  };
}

/**
 * Describe a log API key
 * @param {string} keyId key id
 * @param {boolean} asJson output as JSON
 * @returns {Promise<boolean>} true if the key was printed, false if it could not be (it does not exist, or the read failed); the reason has been printed
 */
export async function describeLogApiKey(
  keyId: string,
  asJson: boolean = false
): Promise<boolean> {
  debugMessage(`cli.LogOps.describeLogApiKey: start`);
  try {
    const key = visibleFieldsOf(await getLogApiKey(keyId));
    if (asJson) {
      printMessage(JSON.stringify(key, null, 2), 'data');
    } else {
      const table = createKeyValueTable();
      table.push([c.heading('Key Id'), key.api_key_id]);
      table.push([c.heading('Name'), key.name]);
      table.push([c.heading('Created at'), key.created_at]);
      printMessage(table.toString(), 'data');
    }
    debugMessage(`cli.LogOps.describeLogApiKey: end [true]`);
    return true;
  } catch (error) {
    if (isNotFoundError(error)) {
      printMessage(`Log API key '${keyId}' not found.`, 'error');
    } else {
      printError(error, `Error describing log API key ${keyId}`);
    }
  }
  debugMessage(`cli.LogOps.describeLogApiKey: end [false]`);
  return false;
}

/**
 * Describe all log API keys
 * @param {boolean} asJson output as JSON
 * @returns {Promise<boolean>} true if the keys were printed, false if they could not be read; the reason has been printed
 */
export async function describeLogApiKeys(
  asJson: boolean = false
): Promise<boolean> {
  debugMessage(`cli.LogOps.describeLogApiKeys: start`);
  try {
    const keys = (await getLogApiKeys()).map(visibleFieldsOf);
    if (asJson) {
      printMessage(JSON.stringify(keys, null, 2), 'data');
    } else {
      const table = createTable(['Key Id', 'Name', 'Created at']);
      for (const key of keys) {
        table.push([key.api_key_id, key.name, key.created_at]);
      }
      printMessage(table.toString(), 'data');
    }
    debugMessage(`cli.LogOps.describeLogApiKeys: end [true]`);
    return true;
  } catch (error) {
    printError(error, 'Error describing log API keys');
  }
  debugMessage(`cli.LogOps.describeLogApiKeys: end [false]`);
  return false;
}

export async function provisionCreds() {
  try {
    let keyName = `frodo-${state.getUsername()}`;
    try {
      const keys = await getLogApiKeys();
      for (const key of keys) {
        if (key.name === keyName) {
          // append current timestamp to name if the named key already exists
          keyName = `${keyName}-${new Date().toISOString()}`;
        }
      }
      try {
        const resp: LogApiKey = await createLogApiKey(keyName);
        verboseMessage(
          `Created a new log API key [${keyName}] in ${state.getHost()}`
        );
        return resp;
      } catch (error) {
        printError(error);
        return null;
      }
    } catch (error) {
      printError(error);
      return null;
    }
  } catch (error) {
    printError(error);
    return null;
  }
}

export async function deleteLogApiKey(keyId) {
  let outcome = false;
  debugMessage(`cli.LogOps.deleteKey: start`);
  showSpinner(`Deleting ${keyId}...`);
  try {
    await _deleteLogApiKey(keyId);
    succeedSpinner(`Deleted ${keyId}.`);
    outcome = true;
  } catch (error) {
    failSpinner(`Error deleting ${keyId}`);
    printError(error);
  }
  debugMessage(`cli.LogOps.deleteKey: end [${outcome}]`);
  return outcome;
}

/**
 * Preview the delete of all log API keys
 * @param {boolean} allowFailures the value of `--allow-failures`. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function previewDeleteLogApiKeys(allowFailures = false) {
  return previewDeleteAll({
    kind: 'log API key',
    plural: 'log API keys',
    read: () => getLogApiKeys(),
    nameOf: (key) =>
      key.name ? `${key.api_key_id} (${key.name})` : key.api_key_id,
    allowFailures,
  });
}

/**
 * Preview the delete of one log API key
 * @param {string} keyId key id
 * @returns {Promise<boolean>} true if the key is there, false otherwise
 */
export async function previewDeleteLogApiKey(keyId: string) {
  return previewDeleteOne('log API key', keyId, () => getLogApiKey(keyId));
}

/**
 * Delete all log API keys
 * @param {boolean} allowFailures true to report keys that could not be deleted but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function deleteLogApiKeys(allowFailures = false) {
  let outcome = false;
  debugMessage(`cli.LogOps.deleteKeys: start`);
  showSpinner(`Deleting all keys...`);
  try {
    const keys = await getLogApiKeys();
    const run = new OperationRun({ unit: 'key', allowFailures });
    for (const key of keys) {
      await run.run(key.name || key.api_key_id, async () => {
        await _deleteLogApiKey(key.api_key_id);
      });
    }
    if (run.hasFailures) {
      failSpinner(`Some keys could not be deleted`);
    } else {
      succeedSpinner(`Deleted ${keys.length} keys.`);
    }
    outcome = run.finish();
  } catch (error) {
    failSpinner(`Error deleting keys`);
    printError(error);
  }
  debugMessage(`cli.LogOps.deleteKeys: end [${outcome}]`);
  return outcome;
}

function logPollError(error: unknown) {
  type Link = {
    httpStatus?: number;
    response?: { status?: number; headers?: Record<string, unknown> };
    originalErrors?: unknown[];
  };
  let status: number | undefined;
  let reset: unknown;
  const seen = new Set<unknown>();
  const visit = (error: unknown) => {
    if (!error || typeof error !== 'object' || seen.has(error)) return;
    seen.add(error);
    const link = error as Link;
    const code = link.response?.status ?? link.httpStatus;
    if (status == null || code === 401 || code === 403) status = code;
    for (const [name, value] of Object.entries(link.response?.headers ?? {})) {
      if (name.toLowerCase() === 'x-ratelimit-reset') reset = value;
    }
    if (Array.isArray(link.originalErrors)) link.originalErrors.forEach(visit);
  };
  visit(error);
  return { status, reset };
}

/** The signals that stop a tail: Ctrl+C, `kill` and a terminal that closes. */
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/** The diagnostics channel on which Node says each HTTP request that starts. */
const REQUEST_START = 'http.client.request.start';

/**
 * Tails the logs until it is stopped or gives up. A tail runs until somebody
 * stops it, so a stop is its normal end (record 0074): the answer is true. The
 * handlers go with the first signal, so that a second one ends a tail that a
 * poll without an answer still holds.
 * @returns {Promise<boolean>} true if the tail was stopped, false if it gave up
 */
export async function tailLogs(
  source: string,
  levels: string[],
  txid: string,
  nf: string[],
  stream?: LogTailStream,
  {
    keepTrying = false,
    sleep,
    now = Date.now,
  }: {
    keepTrying?: boolean;
    sleep?: (milliseconds: number) => Promise<void>;
    now?: () => number;
  } = {}
): Promise<boolean> {
  let pauseTimer: NodeJS.Timeout | undefined;
  let stopping = false;
  let stop: () => void;
  // the requests in flight while the tail runs: the library takes no signal to
  // end a poll, and one that gets no answer would hold the process until it
  // times out
  const inFlight = new Set<ClientRequest>();
  const track = (message: unknown) => {
    const { request } = message as { request: ClientRequest };
    inFlight.add(request);
    request.once('close', () => inFlight.delete(request));
  };
  subscribe(REQUEST_START, track);
  const stopped = new Promise<boolean>((resolve) => {
    stop = () => {
      stopping = true;
      // neither a pause nor a poll must hold the process after the stop
      clearTimeout(pauseTimer);
      inFlight.forEach((request) => request.destroy());
      release();
      resolve(true);
    };
  });
  const release = () =>
    STOP_SIGNALS.forEach((signal) => process.off(signal, stop));
  STOP_SIGNALS.forEach((signal) => process.on(signal, stop));
  const pause =
    sleep ??
    ((milliseconds: number) =>
      new Promise<void>((resolve) => {
        pauseTimer = setTimeout(resolve, milliseconds);
      }));
  try {
    // the loop of a tail that was stopped ends with the poll that the stop ended
    return await Promise.race([
      stopped,
      followLogs(stream ?? createLogTailStream(source), levels, txid, nf, {
        keepTrying,
        sleep: pause,
        now,
        stopping: () => stopping,
      }),
    ]);
  } finally {
    release();
    unsubscribe(REQUEST_START, track);
  }
}

/** Polls and prints until it gives up: the loop of {@link tailLogs}. */
async function followLogs(
  tailStream: LogTailStream,
  levels: string[],
  txid: string,
  nf: string[],
  {
    keepTrying,
    sleep,
    now,
    stopping,
  }: {
    keepTrying: boolean;
    sleep: (milliseconds: number) => Promise<void>;
    now: () => number;
    stopping: () => boolean;
  }
): Promise<boolean> {
  let failures = 0;
  let pauses = 0;
  let outageSince = 0;
  for (;;) {
    let delay = 5000;
    try {
      const events = await tailStream.poll();
      if (stopping()) return true;
      const noiseFilter = nf == null ? getDefaultNoiseFilter() : nf;
      const filteredLogs = events.filter(
        (el) =>
          !noiseFilter.includes(
            (el.payload as LogEventPayloadSkeleton).logger
          ) &&
          !noiseFilter.includes(el.type) &&
          (levels[0] === 'ALL' || levels.includes(resolvePayloadLevel(el))) &&
          (typeof txid === 'undefined' ||
            txid === null ||
            (el.payload as LogEventPayloadSkeleton).transactionId?.includes(
              txid
            ))
      );

      filteredLogs.forEach((e) => {
        printMessage(JSON.stringify(e), 'data');
      });
      if (failures > 0) {
        printMessage(
          `Log API is responding again after ${failures} failed polls.`
        );
        if (now() - outageSince > 15000) {
          printMessage(
            'Events from the outage may be missing: the Log API returns only recent events to a tail.',
            'warn'
          );
        }
      }
      failures = 0;
      pauses = 0;
    } catch (error) {
      if (stopping()) return true;
      const { status, reset } = logPollError(error);
      // a step of the pause schedule is used up only by a pause taken from it
      const nextPause = () =>
        [5000, 10000, 20000, 30000][Math.min(pauses++, 3)];
      if (status === 429) {
        delay =
          reset != null && reset !== '' && Number.isFinite(Number(reset))
            ? Math.min(
                60000,
                Math.max(5000, Math.ceil(Number(reset) * 1000 - now() + 1000))
              )
            : nextPause();
        printMessage(
          `Log API rate limit reached (60 requests per minute for the environment, shared with everything that reads its logs). Waiting ${Math.ceil(delay / 1000)} seconds.`,
          'warn'
        );
      } else {
        delay = nextPause();
        if (failures === 0) {
          outageSince = now();
          printError(error);
        }
        if (status === 401 || status === 403) {
          printMessage(
            `Log API credentials refused (HTTP ${status}). Stopping log tail.`,
            'error'
          );
          return false;
        }
        failures++;
        if (!keepTrying && failures >= 5) {
          printMessage(
            'Stopping log tail after 5 failed polls in a row. Use --keep-trying to keep following through outages.',
            'error'
          );
          return false;
        }
        printMessage(
          `Log API unreachable${status ? ` (HTTP ${status})` : ''}, retrying in ${delay / 1000} seconds (failure ${failures} in a row). Ctrl-C stops.`,
          'warn'
        );
      }
    }
    await sleep(delay);
  }
}

export async function fetchLogs(
  source: string,
  startTs: string,
  endTs: string,
  levels: string[],
  txid: string,
  filter: string,
  ffString: string,
  cookie: string,
  nf: string[]
) {
  try {
    const logsObject = await fetch(
      source,
      startTs,
      endTs,
      cookie,
      txid,
      filter
    );
    let filteredLogs = [];
    const noiseFilter = nf == null ? getDefaultNoiseFilter() : nf;
    if (Array.isArray(logsObject.result)) {
      filteredLogs = logsObject.result.filter(
        (el) =>
          !noiseFilter.includes(
            (el.payload as LogEventPayloadSkeleton).logger
          ) &&
          !noiseFilter.includes(el.type) &&
          (levels[0] === 'ALL' || levels.includes(resolvePayloadLevel(el)))
      );
    }

    filteredLogs.forEach((e) => {
      const log = JSON.stringify(e, null, 2);
      if (ffString) {
        if (log.includes(ffString)) {
          printMessage(log, 'data');
        }
      } else {
        printMessage(log, 'data');
      }
    });
    if (logsObject.pagedResultsCookie != null) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await fetchLogs(
        source,
        startTs,
        endTs,
        levels,
        txid,
        filter,
        ffString,
        logsObject.pagedResultsCookie,
        nf
      );
    }
  } catch (error) {
    printError(error);
  }
}
