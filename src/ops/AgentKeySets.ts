/**
 * The key sets in the agent files that `config-manager` writes itself (decision record
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0055-a-pull-never-writes-private-or-secret-key-material-into-an-agent-file.md,
 * which applies the rule that secrets are never exported in the clear, core record 0033, to key sets).
 *
 * A trusted JWT issuer, a software publisher, a remote consent agent and an OAuth2 client have a
 * `jwkSet`: the JSON Web Key Set of the other party, which AM uses to verify what that party signs.
 * It is meant to hold public keys. When it holds a private or a symmetric key, or cannot be read
 * and so may hold one, a pull must not write it into a file that goes into version control: the
 * file has the placeholder `${<ID>_JWKSET}` in its place, and a push fills it from the variable of
 * that name. What such a key set is and what stands in its place are the library's
 * (`frodo.utils.secrets.replaceKeySets`, core record 0032: what counts as a secret is said in one
 * library module); what the person is told is the command line's.
 *
 * No command calls it since the pull of the OAuth2 clients is the library's, which replaces the key sets itself and names
 * their variable after the realm and the id (proposed record 0078). It stays while the accepted record 0055 names this file,
 * and goes with the pull request that accepts record 0078.
 */
import { frodo } from '@rockcarver/frodo-lib';
import { printMessage } from '../utils/terminal/Console';

/**
 * An object as an agent file may hold it, with one warning for each key set that is not written.
 * The warning names the object, the property and the variable, and never a part of a key.
 * @param {Record<string, unknown>} config the object in the plain shape, after the overrides were merged; it is not changed
 * @param {string} label what one object is called, e.g. `OAuth2Client`
 * @param {string} id the id of the object, which names the variable
 * @param {string} realm the realm, as the state names it
 * @returns {Record<string, unknown>} a copy of the object with a placeholder in the place of every such key set
 */
export function writableKeySets(
  config: Record<string, unknown>,
  label: string,
  id: string,
  realm: string
): Record<string, unknown> {
  const { data, replaced } = frodo.utils.secrets.replaceKeySets({
    data: config,
    id,
  });
  const subject = `${label.charAt(0).toUpperCase()}${label.slice(1)} '${id}' of realm '${realm}'`;
  for (const { field, variable, reason } of replaced) {
    const why =
      reason === 'unreadable'
        ? `has a key set in ${field} that cannot be read, so it may hold a private key`
        : `holds private or secret key material in ${field}`;
    printMessage(
      `${subject} ${why}: it is not written. The file has \${${variable}} in its place; set that variable to the key set when you push.`,
      'warn'
    );
  }
  return data;
}
