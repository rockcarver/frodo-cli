/**
 * Ends a command whose host holds user information (see `HostUserInfo.ts`).
 */
import type { Command } from 'commander';
import { hasUserInfo } from './HostUserInfo';
import { savedConnectionProfiles } from './SavedProfiles';

/**
 * Ends the command when a host holds user information. The message names where
 * the host was given and never the host itself: it holds a password. The alias
 * of a saved connection profile is a name and no host, also with an at sign in
 * it, so it is not refused.
 * @param {Command} command the command that is running
 * @param {string | undefined} host the host, if one was given
 * @param {string} where what holds it, for example `argument 'host'`
 */
export function refuseUserInfo(
  command: Command,
  host: string | undefined,
  where: string
): void {
  if (!hasUserInfo(host)) return;
  if (savedConnectionProfiles().some((profile) => profile.alias === host)) {
    return;
  }
  command.error(
    `error: the host in ${where} holds user information (https://user:password@host). Give the host without it, and log in with the username and password arguments or with a connection profile.`,
    { exitCode: 1, code: 'commander.invalidArgument' }
  );
}
