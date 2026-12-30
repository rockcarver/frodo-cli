import { frodo, state } from '@rockcarver/frodo-lib';
import { printMessage } from '../utils/terminal/Console';

/**
 * Say in one line, after a sign-in to an upper environment, that its saved
 * connection holds credentials while the master key that encrypts them is on
 * this computer, and how to remove them. A warning never fails a sign-in.
 * @param {typeof frodo} instance the instance that signed in, the one of the command when not given
 * @param {string} host the host that it signed in to, the one of the state when not given
 */
export async function warnStoredCredentials(
  instance?: Pick<typeof frodo, 'conn'>,
  host?: string
): Promise<void> {
  try {
    const exposure = await (
      instance ?? frodo
    ).conn.readStoredCredentialExposure(host ?? state.getHost());
    if (!exposure) return;
    const { tenant, environment } = exposure;
    printMessage(
      `Warning: credentials of the upper environment ${tenant} (${environment ?? 'environment unknown'}) are saved on this computer, next to the master key that encrypts them. 'frodo conn delete ${tenant}' removes the saved connection with them.`,
      'warn'
    );
  } catch {
    // only a warning
  }
}
