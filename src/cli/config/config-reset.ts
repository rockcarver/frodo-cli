import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  parseResetInclude,
  RESET_INCLUDE_NAMES,
} from '../../ops/ConfigDeleteInclude';
import { preparePreset, rerunCommand } from '../../ops/ConfigDeleteOps';
import type { DeleteRequest } from '../../ops/ConfigDeleteOps';
import {
  BUILT_IN_PRESETS,
  commandPreset,
  type ConfigDeletePreset,
} from '../../ops/ConfigDeletePreset';
import type { PresetResolution } from '../../ops/ConfigDeletePresetResolve';
import { deploymentMapReset } from '../../ops/ConfigDeleteReset';
import {
  isRootRealm,
  realmsToVisit,
  scopeOf,
} from '../../ops/ConfigDeleteScope';
import { PRESET_CHECKS } from '../../ops/ConfigDeleteStepRuns';
import type { Deployment } from '../../ops/ConfigDeleteSteps';
import { resetConfirmationOf, runConfigReset } from '../../ops/ConfigResetOps';
import { checkProceed, confirmProceed } from '../../utils/BulkDeleteGuard';
import { realmList } from '../../utils/configtree/FrConfig';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import { hostNameOf } from '../../utils/operation/HostName';
import {
  DRY_RUN_CHANGE_HELP,
  PLAN_CHANGE_HEADING,
  planAfterHeading,
} from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import {
  printError,
  printMessage,
  verboseMessage,
} from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const { CLOUD_DEPLOYMENT_TYPE_KEY, DEFAULT_REALM_KEY } = frodo.utils.constants;

const deploymentTypes = [CLOUD_DEPLOYMENT_TYPE_KEY];

/**
 * The settings types of the table of the reset on Identity Cloud, as the help names them: the ones that `--all` alone
 * returns to their default, the ones that need their name as well, and the ones that no default is verified for.
 */
const cloudTypes = deploymentMapReset[CLOUD_DEPLOYMENT_TYPE_KEY as 'cloud'];
const safeTypes = cloudTypes
  .filter((entry) => !entry.guarded && entry.source !== 'none')
  .map((entry) => entry.type)
  .join(', ');
const typesWithoutDefault = cloudTypes
  .filter((entry) => entry.source === 'none')
  .map((entry) => entry.type)
  .join(', ');

export default function setup() {
  const program = new FrodoCommand('frodo config reset', [], deploymentTypes);

  program
    .description(
      'Return the settings types of a tenant to their verified default, in every realm except the root realm and for the tenant itself, and delete nothing (--all is required). Only the safe settings types are reset unless --include names a guarded one.'
    )
    .withStability('experimental')
    .addOption(
      new Option(
        '-a, --all',
        'Reset every settings type that the scope covers and that has a verified default. Required.'
      )
    )
    .addOption(
      new Option(
        '--realm-only',
        'Reset only in one realm, and leave the settings of the tenant alone: the realm that is named after the host, or the default realm. If --global-only is also given, the settings of the tenant are reset as well. Without it a realm after the host is refused: it would limit nothing.'
      )
    )
    .addOption(
      new Option(
        '--global-only',
        'Reset only the settings of the tenant, in no realm. If --realm-only is also given, the realm is visited as well.'
      )
    )
    // one value for each use of the option, never saved as a default: a saved name would overwrite a guarded object on
    // every later run
    .addOption(
      markNeverSaved(
        new Option(
          '--include <type>',
          `Also reset a guarded settings type, which a run leaves out unless it is named: name it with this option, once for each type. The names are ${RESET_INCLUDE_NAMES.join(', ')}. A name that the run does not reach is said in one line and resets nothing. A type that --all alone resets (${safeTypes}) is refused with a line that says so, and so is any other value, before the login, and nothing is changed. Never saved as a default.`
        )
          .argParser((value: string, previous: string[] = []) => [
            ...previous,
            value,
          ])
          // a list, so that the invocation editor collects the value as one (it decides that from the default); the
          // parser copies, it never pushes into this array
          .default([])
      )
    )
    // never saved as a default: a saved preset would change what every later run keeps
    .addOption(
      markNeverSaved(
        new Option(
          '--preset <built-in|file>',
          `Use a preset, as frodo config delete --preset takes it: a settings type that it leaves alone is not reset, the values that it keeps stay as the tenant holds them, and a guarded type that it includes is reset. What it says about keeping named objects has no effect, as nothing is deleted. The built-in presets are ${BUILT_IN_PRESETS.join(', ')} (a file called sandbox is ./sandbox). A preset that cannot be used refuses the run before the login, and what its require names and the tenant lacks refuses it before anything is written. Never saved as a default.`
        )
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show which keys would change, by path and never with a value, and change nothing. The exit code is the one of the run it previews: 1 for a settings object that cannot be read or a default that names a stock object that is missing or disabled. It cannot know that a write will fail, so a real run can exit 1 where the plan exits 0.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation. Without -y, a terminal is asked to type the host name of the tenant, and a run without a terminal is refused unless -d is given.'
      )
    )
    .requireOneOf({ options: ['all'], purpose: 'what to reset' })
    .multiOp()
    .realmPickerOnlyWith('realmOnly')
    .addHelpText('after', DRY_RUN_CHANGE_HELP)
    .addHelpText(
      'after',
      `It is the reset of frodo config delete --all --reset without the delete: the same settings types, the same defaults (they ship with this version and are read from a new Identity Cloud tenant) and the same lines. --all alone resets the safe types (${safeTypes}); the other types are guarded, because a reset of one can change who may sign in or can leave the tenant less protected, and are reset only when --include names them. A type that no default is verified for (${typesWithoutDefault}) is kept as it is. A reset overwrites the whole object, so anything added to it is gone: run with -d first and export what you want to keep. It writes only if something differs, reads back what it wrote, and never makes an object that the tenant does not have. A default that names a stock object (the sign-in journey of the authentication settings, the admin client of the UI configuration) is written only if that object is verified to exist, and the journey to be enabled; else the type is refused, nothing is written for it and the exit code is 1, which --allow-failures does not forgive. It never touches custom domains, admin federation, certificates, service accounts or log keys. Every type is tried even after one failed, and one summary names what failed. A realm type is reset once for each realm of the run.\n` +
        `To return one type alone, use the reset command of its group (frodo idm kba reset). frodo config preset helps to write a preset.\n` +
        `Exit code 0: every settings object of the run is at its default (reset, or already there; with -d, would be), or was left alone on purpose. Exit code 1: one is not: it cannot be read or written, or a stock object that its default names is missing or disabled.\n\n` +
        `Usage Examples:\n` +
        `  Show what would change in every realm and for the tenant, and change nothing:\n` +
        c.command(`  $ frodo config reset --all -d ${s.connId}\n`) +
        `  Show what would change in the bravo realm only:\n` +
        c.command(
          `  $ frodo config reset --all --realm-only --include authn -d ${s.connId} bravo\n`
        ) +
        `  Show what would change for the tenant only:\n` +
        c.command(
          `  $ frodo config reset --all --global-only -d ${s.connId}\n`
        ) +
        `  Show what would change with the built-in preset sandbox, which leaves what ties a tenant to its surroundings:\n` +
        c.command(
          `  $ frodo config reset --all --preset sandbox -d ${s.connId}\n`
        ) +
        `  Show what would change when the guarded type audit is reset as well:\n` +
        c.command(
          `  $ frodo config reset --all --include audit -d ${s.connId}\n`
        ) +
        `  Reset the safe settings types without asking, which is required without a terminal (without -y a terminal is asked to type the host name first):\n` +
        c.command(`  $ frodo config reset --all -y ${s.connId}\n`)
    )
    .action(
      // implement command logic inside action handler
      async (host, realm, user, password, options, command) => {
        command.handleDefaultArgsAndOpts(
          host,
          realm,
          user,
          password,
          options,
          command
        );
        // the realm of the command line, if one was typed: the parser hands the
        // sentinel for "none" in its place
        const named =
          realm && realm !== DEFAULT_REALM_KEY ? (realm as string) : undefined;
        // `--realm-only` is the only thing that makes a realm limit the run: given
        // without it the realm would be ignored and more reset than was typed. The
        // root realm `/` is accepted as the placeholder that it is on other
        // deployments, and nothing is reset in it.
        if (named !== undefined && !options.realmOnly && !isRootRealm(named)) {
          printMessage(
            `The realm '${named}' limits nothing without --realm-only: the settings of every realm would be reset. Add --realm-only to reset in that realm only, or leave the realm out.`,
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // the names that --include takes, checked before the login: an unknown or
        // empty name changes nothing (own property only: a polluted
        // `Object.prototype` is not the option)
        const parsedInclude = parseResetInclude(
          Object.hasOwn(options, 'include') ? options.include : undefined
        );
        if (Object.hasOwn(parsedInclude, 'refusal')) {
          printMessage(
            `${(parsedInclude as { refusal: string }).refusal} Nothing was changed.`,
            'error'
          );
          process.exitCode = 1;
          return;
        }
        const include = (parsedInclude as { include: ReadonlySet<string> })
          .include;
        // the preset is read and checked once, before the login; nothing falls back to another one
        let preset: ConfigDeletePreset | undefined;
        if (Object.hasOwn(options, 'preset') && options.preset !== undefined) {
          const loaded = commandPreset(options.preset, include, (path) =>
            frodo.utils.getFilePath(path, false)
          );
          if (Object.hasOwn(loaded, 'refusal')) {
            printMessage(
              `${(loaded as { refusal: string }).refusal} Nothing was changed.`,
              'error'
            );
            process.exitCode = 1;
            return;
          }
          preset = (loaded as { preset: ConfigDeletePreset }).preset;
        }
        // nothing is asked of a person who cannot be asked, and the refusal comes
        // before the login, which a refused run does not need
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const guard = {
          what: 'reset the settings of the tenant',
          yes: options.yes,
          dryRun: options.dryRun,
        };
        if (!checkProceed(guard)) {
          process.exitCode = 1;
          return;
        }
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        const deployment = state.getDeploymentType() as Deployment;
        const scope = scopeOf(options);
        // the realms of the tenant are read for every scope: they say which realms
        // there are to visit and whether a named realm exists. A list that cannot
        // be read, and a list that is empty (every tenant has the root realm),
        // stop the run before it writes
        let available: string[];
        try {
          available = await realmList();
        } catch (error) {
          printError(error, 'Error reading the realms');
          printMessage('Nothing was changed.', 'error');
          process.exitCode = 1;
          return;
        }
        if (available.length === 0) {
          printMessage(
            'The tenant answered with an empty list of realms, but every tenant has at least the root realm, so the answer cannot be trusted and the realms cannot be told. Nothing was changed.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        const selection = realmsToVisit({
          available,
          cloud: true,
          singleRealm: scope.singleRealm,
          named,
          active: state.getRealm(),
          verb: 'reset',
        });
        if (selection.refusal) {
          printMessage(`${selection.refusal} Nothing was changed.`, 'error');
          process.exitCode = 1;
          return;
        }
        const hostName = hostNameOf(state.getHost());
        // the request of the delete with its reset on and no step of its own, so
        // that both commands decide in one place what a reset reaches
        const request: DeleteRequest = {
          deployment,
          host: hostName,
          scope,
          realms: scope.includeRealms ? selection.realms : [],
          skippedRealms: selection.skipped,
          self: [],
          dryRun: options.dryRun === true,
          allowFailures: options.allowFailures === true,
          force: false,
          include,
          reset: true,
        };
        const deps = {
          setRealm: (name: string) => state.setRealm(name),
          getRealm: () => state.getRealm(),
        };
        // what the preset asks of the tenant is checked before anything is written, also with -y and -d
        if (preset !== undefined) {
          const prepared = await preparePreset(
            request,
            preset,
            available,
            {
              ...deps,
              listers: PRESET_CHECKS.listers,
              unknownFilterKeeps: PRESET_CHECKS.unknownFilterKeeps,
            },
            { deletes: false }
          );
          if (Object.hasOwn(prepared, 'refusal')) {
            printMessage(
              `${(prepared as { refusal: string }).refusal} Nothing was changed.`,
              'error'
            );
            process.exitCode = 1;
            return;
          }
          request.preset = {
            preset,
            resolution: (prepared as { resolution: PresetResolution })
              .resolution,
          };
        }
        const { what, warning } = resetConfirmationOf(request);
        if (
          !(await confirmProceed({
            ...guard,
            warning,
            declined: 'Reset aborted. Nothing was changed.',
            typed: {
              phrase: hostName,
              message: `Type the host name to reset ${what} as in the plan above: ${hostName}`,
              hint: `This overwrites the settings in the plan above. Type the host name exactly as it is shown, or press Escape to cancel. -y answers the question without typing.`,
              // what is copied from the footer resets what this run's plan shows
              preview: rerunCommand({
                command: 'reset',
                host: host ?? hostName,
                realm: named,
                ...options,
                // a file of a working directory is named by its whole path, so that the copy reads the same file
                ...(preset !== undefined &&
                !preset.builtIn &&
                state.getDirectory()
                  ? {
                      preset: frodo.utils.getFilePath(preset.argument, false),
                    }
                  : {}),
              }),
              refused: {
                aborted: 'Reset aborted',
                untouched: 'Nothing was changed.',
              },
            },
            showPlan: planAfterHeading(async () => {
              const plan = await runConfigReset(
                { ...request, dryRun: true },
                deps
              );
              // nothing is asked over a plan with a failure, also with --allow-failures
              // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0069-a-dry-run-gives-the-exit-code-of-the-run-it-previews-and-a-plan-never-asks-over-a-list-it-could-not-complete.md)
              if (plan.ok && plan.complete) return true;
              printMessage(
                'The plan has a failure, so nothing is asked and nothing was changed.',
                'error'
              );
              return false;
            }, PLAN_CHANGE_HEADING),
          }))
        ) {
          process.exitCode = 1;
          return;
        }
        verboseMessage(
          request.dryRun
            ? 'Showing what a reset of the settings would change.'
            : 'Resetting the settings.'
        );
        const outcome = await runConfigReset(request, deps);
        if (!outcome.ok) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
