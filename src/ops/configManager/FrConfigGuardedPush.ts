import {
  frodo,
  type FileSetReader,
  type PushOutcome,
} from '@rockcarver/frodo-lib';
import type { ReplacedConfig } from '../../utils/operation/ReplacedConfig';
import { printMessage } from '../../utils/terminal/Console';
import { pushFromFolder } from '../FileSetRuns';
import { guardOfConfigFile } from '../IdmReplacementGuard';
import type { ReplacementGuard } from '../ReplacementGuard';

/**
 * The pushes of one file that replaces a configuration holding a list: the security questions, the terms and conditions and
 * the connector servers.
 */

/** The file of the security questions in the file set of the library. */
export const KBA_FILE = 'kba/selfservice.kba.json';

/** The file of the connector servers in the file set of the library. */
export const CONNECTOR_SERVERS_FILE =
  'sync/rcs/provisioner.openicf.connectorinfoprovider.json';

/**
 * A push of one file that replaces a configuration, run through `pushFromFolder`. With `guard` it asks before it deletes
 * anything of the tenant (`guardOfConfigFile`); without it, as in a step of `push all-static`, whose run asks before its first
 * step writes, it is the push of the library.
 * @param {object} push what is pushed
 * @param {ReplacedConfig} push.config the configuration that the file replaces
 * @param {string} push.path the path of the file in the file set
 * @param {string} push.what the type, as a message names it
 * @param {(reader: FileSetReader) => Promise<PushOutcome[]>} push.send the push of the library
 * @param {(reader: FileSetReader) => Promise<void>} push.check optional: refuses a file before anything is asked
 * @param {ReplacementGuard} push.guard optional: what the command line said (`-y`, `-d`)
 * @returns {Promise<boolean>} true if the push, or the dry run, succeeded
 */
export async function pushFileThatReplaces({
  config,
  path,
  what,
  send,
  check,
  guard,
}: {
  config: ReplacedConfig;
  path: string;
  what: string;
  send: (reader: FileSetReader) => Promise<PushOutcome[]>;
  check?: (reader: FileSetReader) => Promise<void>;
  guard?: ReplacementGuard;
}): Promise<boolean> {
  const asked: { outcome: 'go' | 'preview' | 'refused' } = { outcome: 'go' };
  const succeeded = await pushFromFolder(async (reader) => {
    await check?.(reader);
    if (guard) {
      asked.outcome = await guardOfConfigFile(reader, path, config, guard);
    }
    return asked.outcome === 'go' ? send(reader) : [];
  }, what);
  if (asked.outcome === 'preview') {
    printMessage('Dry run: nothing was sent.', 'info');
  }
  return succeeded && asked.outcome !== 'refused';
}

/**
 * Import the security questions from fr-config-manager format: the file `kba/selfservice.kba.json`, which replaces the
 * configuration of the tenant, and so deletes the questions that the file lacks.
 * @param {ReplacementGuard} guard optional: what the command line said (`-y`, `-d`). Default: nothing is asked
 * @returns {Promise<boolean>} true if the push, or the dry run, succeeded
 */
export function configManagerImportKba(
  guard?: ReplacementGuard
): Promise<boolean> {
  return pushFileThatReplaces({
    config: 'kba',
    path: KBA_FILE,
    what: 'KBA',
    send: (reader) => frodo.idm.config.pushKbaConfig(reader),
    guard,
  });
}

/**
 * Import the connector servers from fr-config-manager format: the file of `sync/rcs`, which replaces the configuration of the
 * tenant, and so deletes the connector servers, clients and groups that the file lacks.
 * @param {ReplacementGuard} guard optional: what the command line said (`-y`, `-d`). Default: nothing is asked
 * @returns {Promise<boolean>} true if the push, or the dry run, succeeded
 */
export function configManagerImportConnectorServers(
  guard?: ReplacementGuard
): Promise<boolean> {
  return pushFileThatReplaces({
    config: 'connectorServers',
    path: CONNECTOR_SERVERS_FILE,
    what: 'connector servers',
    send: (reader) => frodo.idm.config.pushConnectorServersConfig(reader),
    guard,
  });
}
