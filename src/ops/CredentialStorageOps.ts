import {
  frodo,
  state,
  type CredentialStoragePolicy,
  type StoredCredential,
} from '@rockcarver/frodo-lib';
import { confirmProceed } from '../utils/BulkDeleteGuard';
import { canPrompt } from '../utils/interactive/PromptGateState';
import { printMessage } from '../utils/terminal/Console';

/** The credentials that the rule names, in the words of the command line. */
const CREDENTIAL_NAMES: Record<StoredCredential, string> = {
  user: 'admin password',
  svcacct: 'service account private key',
  logApi: 'log API key and secret',
  amster: 'Amster private key',
};

/**
 * What to tell someone whose deployment is, or may be, no Cloud tenant.
 * @param {CredentialStoragePolicy} policy what the library's rule answered
 * @returns {string[]} the line to print, if any
 */
function otherDeploymentLine(policy: CredentialStoragePolicy): string[] {
  const type = state.getDeploymentType();
  if (!type) {
    return [
      'For a ForgeOps or self-managed deployment, name its type with -m forgeops or -m classic.',
    ];
  }
  if (
    type === frodo.utils.constants.CLOUD_DEPLOYMENT_TYPE_KEY ||
    policy.environment
  ) {
    return [];
  }
  return [
    `The type ${type} does not lift this by itself: after a sign-in, only a host that answers /environment/info with 404 (not found) is taken as not being a Cloud tenant, and a connection saved as a Cloud one stays one.`,
  ];
}

/**
 * Print why the credentials of a connection are not saved, and the safer ways.
 * @param {CredentialStoragePolicy} policy what the library's rule answered
 * @param {boolean} logApi true for a command that needs a log API key, which can also be given to it
 */
function printRefusal(policy: CredentialStoragePolicy, logApi: boolean): void {
  const names = policy.credentials.map(
    (credential) => CREDENTIAL_NAMES[credential]
  );
  const what = [names.slice(0, -1).join(', the '), names.at(-1)]
    .filter(Boolean)
    .join(' and the ');
  // the log API key and secret are two things, any other single credential is one
  const pronoun =
    names.length === 1 && policy.credentials[0] !== 'logApi' ? 'It' : 'They';
  const subject = policy.environment
    ? `the upper environment '${policy.environment}' (${policy.tenant}).`
    : `${policy.tenant}, whose environment could not be determined, so it is treated as an upper environment.`;
  printMessage(
    [
      `Refused to save the ${what} of ${subject} ${pronoun} would be encrypted with a master key stored on the same disk, which is not recommended. Use --allow-local-master-key to save the credentials anyway.`,
      'Safer ways:',
      '  - Keep the master key elsewhere. Store your current key in a secret manager and give it to frodo in FRODO_MASTER_KEY, or mount it as a file in a memory file system (Linux tmpfs) and name that file in FRODO_MASTER_KEY_PATH. Then delete every copy on this disk, including ~/.frodo/masterkey.key.',
      `  - Sign in with your browser, which saves no password or key: frodo login --browser --save ${policy.tenant}. Limited access: such a session reaches only AM, IDM, ESVs and monitoring, not for example IGA. With --device (no browser on this machine) it cannot reach AM either.`,
      ...(logApi
        ? [
            '  - Give the command a log API key that you hold. Pass it as the user name and password arguments, or in FRODO_LOG_KEY and FRODO_LOG_SECRET.',
          ]
        : []),
      ...otherDeploymentLine(policy),
      'Nothing was saved or created in the tenant.',
    ].join('\n'),
    'error'
  );
}

/**
 * Apply the rule about saving credentials before a command creates anything in
 * the tenant or saves anything: an upper environment does not store them next to
 * the master key that encrypts them. The library decides; this prints its
 * refusal, or asks for the tenant URL to be typed when the person gave
 * `--allow-local-master-key` at a terminal (without one the option is enough).
 * @param {string} host host URL, unique substring or alias of the connection
 * @param {object} options what the command is about to do
 * @param {StoredCredential[]} options.adding credentials that the command creates and saves
 * @param {boolean} options.allowLocalMasterKey the value of `--allow-local-master-key`
 * @param {boolean} options.logApi true for a command that needs a log API key
 * @returns {Promise<boolean>} true when the command may go on; otherwise the reason has been printed
 */
export async function allowCredentialStorage(
  host: string,
  {
    adding = [],
    allowLocalMasterKey = false,
    logApi = false,
  }: {
    adding?: StoredCredential[];
    allowLocalMasterKey?: boolean;
    logApi?: boolean;
  } = {}
): Promise<boolean> {
  const policy = await frodo.conn.readCredentialStoragePolicy(host, {
    adding,
    accepting: allowLocalMasterKey,
  });
  if (allowLocalMasterKey && policy.restricted && !policy.accepted) {
    const { tenant } = policy;
    const agreed = await confirmProceed({
      what: `save the credentials of ${tenant} on this computer`,
      // without a terminal, or with prompting turned off, the option alone is enough
      yes: !canPrompt(),
      warning: `The credentials of ${tenant} would be saved on this computer, together with the master key that encrypts them.`,
      typed: {
        phrase: tenant,
        message: `Type the tenant URL to save its credentials on this computer: ${tenant}`,
        hint: 'Type the URL exactly as it is shown, or press Escape to cancel.',
        refused: {
          aborted: 'Not saved',
          untouched: 'Nothing was saved or created in the tenant.',
        },
      },
    });
    if (!agreed) return false;
    state.setAllowLocalMasterKey(true);
    return true;
  }
  if (!policy.refused) return true;
  printRefusal(policy, logApi);
  return false;
}
