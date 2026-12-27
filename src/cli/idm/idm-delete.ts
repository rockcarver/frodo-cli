import { getTokens } from '../../ops/AuthenticateOps';
import { deleteConfigEntityById } from '../../ops/IdmOps';
import { FrodoCommand } from '../FrodoCommand';
import { selectorOption } from '../SelectorOption';

export default function setup() {
  const program = new FrodoCommand('frodo idm delete');

  interface IdmDeleteOptions {
    entityId?: string;
    type?: string;
    insecure?: boolean;
    verbose?: boolean;
    debug?: boolean;
    curlirize?: boolean;
    all?: boolean;
    global?: boolean;
  }

  program
    .description('Delete an IDM configuration entity.')
    .addOption(
      selectorOption(
        '-i, --entity-id <entity-id>',
        'Id of the IDM configuration entity to delete.',
        ['--id']
      ).makeOptionMandatory()
    )
    .action(
      async (
        host: string,
        realm: string,
        user: string,
        password: string,
        options: IdmDeleteOptions,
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

        // const globalConfig = options.global ?? false;

        // An unspecified id is picked from the config entities of the live
        // system by the framework (the `idm` family of EntityPickFamilies.ts,
        // run by getTokens when prompting is allowed); declining the pick fails
        // getTokens like a failed login does.
        if (await getTokens()) {
          const outcome = await deleteConfigEntityById(options.entityId);
          if (!outcome) process.exitCode = 1;
        }
        // The only way no branch runs is getTokens() failing (keep the old
        // exit-1 semantics) or the user escaping the entity picker.
        else {
          process.exitCode = 1;
        }
      }
    );

  return program;
}
