import { frodo } from '@rockcarver/frodo-lib';
import { removeUserInfo } from '../../utils/connection/HostUserInfo';
import { printError, printMessage } from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

export default function setup() {
  const program = new FrodoCommand(
    'frodo conn delete',
    ['realm', 'username', 'password', 'curlirize'],
    undefined,
    { local: true }
  );

  program.description('Delete connection profiles.').action(
    // implement command logic inside action handler
    async (host, options, command) => {
      command.handleDefaultArgsAndOpts(host, options, command);
      try {
        const profile = await frodo.conn.getConnectionProfileByHost(host);
        frodo.conn.deleteConnectionProfile(host);
        printMessage(
          `Deleted connection profile ${removeUserInfo(profile.tenant)}`
        );
      } catch (error) {
        // a named profile that is not there is a failure, as for any object
        printError(error);
        process.exitCode = 1;
      }
    }
    // end command logic inside action handler
  );

  return program;
}
