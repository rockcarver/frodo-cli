import { frodo, state } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import {
  esvNotesBeforeDelete,
  scanEsvUses,
} from '../../ops/ConfigDeleteEsvScan';
import { parseInclude } from '../../ops/ConfigDeleteInclude';
import { readKeptByDefaults } from '../../ops/ConfigDeleteKeptByDefaults';
import {
  confirmationOf,
  plannedSteps,
  preparePreset,
  rerunCommand,
  runConfigDelete,
} from '../../ops/ConfigDeleteOps';
import type { DeleteRequest } from '../../ops/ConfigDeleteOps';
import { BUILT_IN_PRESETS, loadPreset } from '../../ops/ConfigDeletePreset';
import type { ConfigDeletePreset } from '../../ops/ConfigDeletePreset';
import { presetName } from '../../ops/ConfigDeletePresetResolve';
import type { PresetResolution } from '../../ops/ConfigDeletePresetResolve';
import { deploymentMapReset } from '../../ops/ConfigDeleteReset';
import { resetOffered } from '../../ops/ConfigDeleteResetRun';
import {
  isRootRealm,
  realmsToVisit,
  scopeOf,
} from '../../ops/ConfigDeleteScope';
import { resolveSelf } from '../../ops/ConfigDeleteSelf';
import { PRESET_CHECKS, STEP_RUNS } from '../../ops/ConfigDeleteStepRuns';
import { baselineOf } from '../../ops/ConfigDeleteSteps';
import type { Deployment } from '../../ops/ConfigDeleteSteps';
import { PRESET_SCHEMA_URL } from '../../ops/ConfigPresetSchema';
import {
  checkBulkDelete,
  confirmBulkDelete,
} from '../../utils/BulkDeleteGuard';
import { realmList } from '../../utils/configtree/FrConfig';
import { formerConfigDeleteReplacement } from '../../utils/domain/FormerConfigDeleteLeaves';
import { markNeverSaved } from '../../utils/interactive/DefaultsStore';
import { hostNameOf } from '../../utils/operation/HostName';
import { planAfterHeading } from '../../utils/operation/PlanHeading';
import c from '../../utils/terminal/ColorTheme';
import {
  printError,
  printMessage,
  verboseMessage,
} from '../../utils/terminal/Console';
import { FrodoCommand } from '../FrodoCommand';

const {
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  DEFAULT_REALM_KEY,
} = frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
  CLASSIC_DEPLOYMENT_TYPE_KEY,
];

/**
 * The settings types of the table of the reset on Identity Cloud, as the help names them: the ones that `--reset` alone
 * returns to their default, the ones that need their name as well, and the ones that no default is verified for.
 */
const cloudTypes = deploymentMapReset[CLOUD_DEPLOYMENT_TYPE_KEY as 'cloud'];
const safeTypes = cloudTypes
  .filter((entry) => !entry.guarded && entry.source !== 'none')
  .map((entry) => entry.type)
  .join(', ');
const guardedTypes = cloudTypes
  .filter((entry) => entry.guarded && entry.source !== 'none')
  .map((entry) => entry.type)
  .join(', ');
const typesWithoutDefault = cloudTypes
  .filter((entry) => entry.source === 'none')
  .map((entry) => entry.type)
  .join(', ');

export default function setup() {
  const program = new FrodoCommand('frodo config delete', [], deploymentTypes);

  program
    .description(
      'Delete the whole configuration of a tenant: every realm except the root realm, and the configuration of the tenant itself (--all is required). The values of the ESV secrets are left in place unless --include secrets is given, and the log exporters unless --include telemetry is given. An ESV that something left in place still uses is kept. With --reset the settings types that have a verified default are returned to it.'
    )
    .withStability('experimental')
    .addOption(
      new Option(
        '--all',
        'Delete the configuration that the scope covers. Required.'
      )
    )
    .addOption(
      new Option(
        '--static',
        'Delete only static configuration: what an environment promotion carries (journeys, scripts, themes, services, remote proxies, IDM files and the like). With --dynamic it deletes both, which is also what happens without either.'
      )
    )
    .addOption(
      new Option(
        '--dynamic',
        'Delete only dynamic configuration: what an environment promotion does not carry (applications, policies, OAuth2 clients, agents, SAML providers and, after them, circles of trust, CIMD profiles, trusted issuers, software publishers, IGA workflows, log exporters (only with --include telemetry), internal roles, environment variables and, with --include secrets, environment secrets). With --static it deletes both, which is also what happens without either.'
      )
    )
    .addOption(
      new Option(
        '--realm-only',
        'Delete only in one realm, and leave the configuration of the tenant alone: the realm that is named after the host. If --global-only is also given, the tenant configuration is deleted as well. Without it the realm named after the host is refused: it would delete more than was asked for. The root realm is only visited when it is named, and never on Identity Cloud.'
      )
    )
    .addOption(
      new Option(
        '--global-only',
        'Delete only the configuration of the tenant, in no realm. If --realm-only is also given, the realm is visited as well.'
      )
    )
    // one value for each use of the option, and never swallowing what follows it
    // (a variadic option would take the host as another name); never saved as a
    // default, because a saved name would delete secret values on every later run
    .addOption(
      markNeverSaved(
        new Option(
          '--include <type>',
          `Also delete or reset what a run leaves out unless it is named: name it with this option, once for each thing. The names are secrets (the values of the ESV secrets), telemetry (the log exporters) and the guarded settings types that --reset returns to their default only when they are named (${guardedTypes}). The values of the secrets cannot be recovered, and a run without --include secrets leaves them in place; it makes no difference to the ESV variables. A run without --include telemetry keeps the log exporters, so that a tenant that is emptied to be used again stays connected to where its logs are kept. The secrets and the log exporters are in the plan only on Identity Cloud, and only when the scope does not leave out the dynamic configuration (--static) or the configuration of the tenant (--realm-only without --global-only): otherwise the plan and the run say that none is deleted, and the exit code stays 0. A settings type needs --reset as well, and a name that the run does not reach is said in one line and resets nothing. The name of a type that --reset alone returns (${safeTypes}) is refused with a line that says so. Any other value is refused before the login, and nothing is deleted. Never saved as a default.`
        )
          .argParser((value: string, previous: string[] = []) => [
            ...previous,
            value,
          ])
          // a list, so that the invocation editor collects the value as one
          // (it decides that from the default); the parser copies, it never
          // pushes into this array
          .default([])
      )
    )
    .addOption(
      // never saved as a default: a saved preset would change what every later run deletes
      markNeverSaved(
        new Option(
          '--preset <built-in|file>',
          `Use a preset, which says what the run leaves alone (types, named objects and, with --reset, values of the settings) and what it includes: the name of a built-in preset (${BUILT_IN_PRESETS.join(', ')}) or the file of one (a file called sandbox is ./sandbox). standard, which is also what a run without --preset does, changes nothing. sandbox empties the tenant and keeps its plumbing: it leaves the log exporters, CORS, the cookie domains and the email provider alone and keeps the baseurl service of every realm. A preset never widens the scope and is never saved as a default, and what it keeps is no error. What it names that the tenant does not have is listed as not found here and the run goes on; what its require names must be there. --include adds to what it includes, and is refused for a type that it leaves alone. The file is read before the login and checked against the tenant before the first write.`
        )
      )
    )
    .addOption(
      new Option(
        '-d, --dry-run',
        'Show what would be deleted, in the order it would be deleted, and delete nothing. The exit code is 1 for what the plan already shows as kept or refused (an id that is not a plain name is refused in a plan as in a run); it cannot know that a delete will fail (a delete that fails, an id that the library refuses, a name that IDM cannot address), so a real run can exit 1 where the plan exits 0.'
      )
    )
    .addOption(
      new Option(
        '-y, --yes',
        'Do not ask for confirmation. Without -y, a terminal is asked to type the host name of the tenant, and a run without a terminal is refused unless -d is given.'
      )
    )
    .addOption(
      new Option(
        '--force',
        'Delete what something still names, which is kept without it: a journey that an OAuth2 client, a SAML provider or an AI agent outside the run still names, after clearing it in them, as frodo journey delete --force does, and a circle of trust that still lists a provider that was not deleted, or one that is not SAML 2.0 and so cannot be looked up (the provider stays). It acts on journeys and circles of trust only, and never on the identity that the run logs in as: a journey that it names is kept also with --force. Without it such an object is kept and the command exits with code 1, and --allow-failures does not change that. A journey whose holders could not be read is kept also with --force (frodo journey delete --force deletes such a journey without that check), and so is every circle of trust of a realm whose SAML providers could not be read. It can be combined with --reset: it changes nothing about a reset.'
      )
    )
    .addOption(
      // never saved as a default: a saved --reset would overwrite settings objects on every later run
      markNeverSaved(
        new Option(
          '--reset',
          `Also return the settings types that have a verified default to it, after the other delete steps and before the environment variables and secrets; a settings type is never removed, and nothing that was deleted is recreated. --reset alone returns the safe types (${safeTypes}); the guarded types (${guardedTypes}) are returned only when they are named as well with --include <type>. The defaults ship with this version and are read from a new Identity Cloud tenant; a type that no default is verified for (${typesWithoutDefault}) is kept as it is, and a line for each type says what was done. A reset overwrites the whole object, so anything added to it is gone: run with -d first and export what you want to keep. A default that names a stock object (the sign-in journey of the authentication settings, the admin client of the UI configuration) is written only if that object is verified to exist, and the journey to be enabled; else the type is refused, nothing is written for it and the exit code is 1. What such a default names is kept by the delete steps of the same run: the sign-in journey with what its export lists (inner journeys, scripts and their libraries, custom nodes, email templates, themes, social identity providers, SAML providers and circles of trust), and the admin client by its id; the plan and the run say what is kept, which is no error, and a run that cannot read it deletes nothing. To return one type alone, use the reset command of its group (frodo idm kba reset). It never touches custom domains, admin federation, certificates, service accounts, log keys or the identity of the run. The settings types are static configuration (--dynamic alone resets none) and a realm type is reset once for each realm of the run. Identity Cloud only: on another deployment it is refused after the login, also with -d, and nothing is deleted. It can be combined with --force and with --allow-failures, which forgives a failed write of a reset. Never saved as a default.`
        )
      )
    )
    .requireOneOf({ options: ['all'], purpose: 'what to delete' })
    .multiOp()
    .realmPickerOnlyWith('realmOnly')
    .addHelpText(
      'after',
      `The order is holders before targets: what names an object is deleted before that object, every realm first, then the configuration of the tenant, and the environment variables last, followed by the environment secrets when --include secrets is given. A variable or secret that something left in place still uses is kept, because an ESV that is gone can stop AM from starting, and a line says what uses it: the command reads the tenant again after its deletes and resets and looks for the id (esv-a-b) and the placeholder name (esv.a.b) in every configuration, script and secret store mapping, and in the values of the variables that are kept. Where something cannot be read, the ESVs that could be used there are kept and the command exits with code 1, which --allow-failures does not change; the admin federation providers, which a service account may not read, are the exception: the run says before it deletes anything that it does not look at them, and keeps nothing for them. A name that a script builds at run time without a literal start cannot be seen. The log exporters are deleted only with --include telemetry, and a run without it says that it never touched them. Every step runs even after one failed, and one summary names what failed. A journey that an OAuth2 client, a SAML provider or an AI agent still names is kept, and that is an error: the exit code is 1, and --allow-failures does not change it (it forgives failed deletes only). That includes a journey named by an object whose delete failed: the object is still there, so the journey is kept. --force deletes such a journey after clearing it in its holders. A journey whose holders could not be read is kept in the same way, also with --force: nothing is deleted that could not be checked. So is a journey that the identity the run logs in as names (an OAuth2 client or an AI agent that the run spares): it is never cleared, so the journey stays, and the exit code is 1. Run the same command again to continue after a partial run.
` +
        `The command never deletes the root realm itself, a system object, an internal system role, a settings object, a managed object type or the identity it runs as. With --reset it also returns settings objects to their verified default (a reset overwrites what the object holds now, and nothing that was deleted is recreated), and it never touches custom domains, admin federation, certificates, service accounts or log keys. It does not visit the root realm unless it is named with --realm-only (on a ForgeOps or classic deployment; never on Identity Cloud), and then it deletes the configuration in that realm and not the realm. The circles of trust of a realm are deleted by frodo saml cot delete and by this command, which deletes them after the SAML providers and keeps the guard of frodo saml cot delete: a circle that still lists a provider that exists is kept, with exit code 1 that --allow-failures does not forgive (the command can only look up SAML 2.0 providers, so a listed provider that is not SAML 2.0 counts as one that exists, and a SAML 2.0 provider that this run deletes does not), unless --force deletes it anyway (the provider stays; the lines of a circle name the providers that it lists), and no circle is touched when the providers cannot be read, also with --force. The record that decides the whole-configuration delete, circles of trust included, is proposed: https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0077-one-object-or-type-is-deleted-by-its-own-group-the-configuration-group-deletes-the-whole-configuration-and-what-a-reset-tenant-needs-stays-unless-it-is-named.md. A kept object is not proof that it is unused, and a kept journey is not kept together with what it uses: the journeys inside it and its scripts are deleted by the same run. The objects that the platform ships cannot be told from yours yet, except the few that the regular delete commands spare (default scripts, DataStoreService, the endpoints that run a script file, and, where the tenant has Identity Governance, its endpoints, schedules and email templates): there is no baseline of platform defaults, so the rest is deleted together with yours, and the plan says that its list of what is spared is incomplete. Run it with -d first, and export what you want to keep.
` +
        `frodo config preset helps to write a preset file and checks it (type list, object list, value list, check), and ${PRESET_SCHEMA_URL} is the JSON Schema for an editor, named in a $schema member of the file. A preset file is JSON: {"kind": "preset", "schema": 1, "title": "Our sandbox", "extends": "sandbox", "include": ["authn"], "exclude": ["themes"], "keep": {"objects": {"services": ["validation"]}, "values": {"ui-config": ["configuration.platformSettings.loginUrl"]}, "realms": {"alpha": {"values": {"authn": ["general.externalLoginPageUrl"]}}}}, "require": {"services": ["oauth-oidc"]}}. Only kind and schema are needed. extends names a built-in preset (default: standard), whose lists are added to; include and exclude of the file win over it, name by name. include and exclude take the names of the types that --include and the config pull commands use (cors is both the CORS configurations and the IDM CORS filter, and secrets cannot be included in a file). exclude leaves a type alone: nothing of it is deleted or reset, also not as a part of an application. What the objects of a left-alone type own or name stays too: the OAuth2 clients, providers, mappings and connector of every application when apps is left alone, and the journeys that such objects name. keep.objects keeps named objects of a type, with * as the only wildcard: by id for OAuth2 clients, agents and AI agents, CIMD profiles, trusted issuers, software publishers, IGA workflows, CORS configurations, log exporters, services, secret store mappings, variables and secrets; by name for applications, journeys, schedules, endpoints, locales, connectors, connector mappings, connector servers, remote proxies and email templates; by either for scripts, themes, custom nodes and internal roles; SAML providers by entity id and circles of trust by name; policies and policy sets by name, resource types by name or id; terms and conditions by version. What a kept object holds or needs stays with it: the OAuth2 client, providers, mappings and connector of a kept application, the policy set and resource type of a kept policy, the circle of trust of a kept SAML provider and the journey that a kept client, provider or AI agent names, also with --force and also when the scope of the run leaves the type of the kept object out (--static, --dynamic, --global-only): it is then still looked up, and require is checked. What a kept object needs that the run deletes, for example a script or a journey, is listed as a warning before the first step, as far as it can be seen: a name that is built at run time cannot be seen. keep.values keeps the value that the tenant holds at a key path of a settings object on a reset (dot separated, \\. for a dot in a key; for cors: urlPatterns and initParams.<name>). require has the shape of keep.objects: what it names is kept and must be there. keep.realms.<realm> and require.realms.<realm> apply to that realm only. A preset may be used for more than one tenant: a named object, a realm, a value or a type that this tenant does not have is listed as not found here, with a hint for a near miss, before anything is deleted, and the run goes on. A mistake in the file (not JSON, an unknown member or type name, a path that is no key path) refuses the run before the login; what require names and the tenant lacks, or a check that cannot be read, refuses it before anything is deleted.
` +
        `A script written for one of the removed per-type commands, which put the word of a type where the host goes, is refused before the login: use the delete command of the type (frodo journey delete).

` +
        `Usage Examples:
` +
        `  Show what would be deleted from every realm and from the tenant, and delete nothing:
` +
        c.command(`  $ frodo config delete --all -d ${s.connId}
`) +
        `  Show what would be deleted of the static configuration only:
` +
        c.command(`  $ frodo config delete --all --static -d ${s.connId}
`) +
        `  Show what would be deleted in the bravo realm only:
` +
        c.command(
          `  $ frodo config delete --all --realm-only -d ${s.connId} bravo
`
        ) +
        `  Show what would be deleted when the values of the ESV secrets are included as well, and delete nothing:
` +
        c.command(
          `  $ frodo config delete --all --include secrets -d ${s.connId}
`
        ) +
        `  Show what would be deleted when the log exporters are included as well, and delete nothing:
` +
        c.command(
          `  $ frodo config delete --all --include telemetry -d ${s.connId}
`
        ) +
        `  Show what would be deleted and which settings types would be returned to their default, and change nothing:
` +
        c.command(`  $ frodo config delete --all --reset -d ${s.connId}
`) +
        `  Show what an emptied sandbox tenant keeps when the built-in preset sandbox is used, and change nothing:
` +
        c.command(
          `  $ frodo config delete --all --reset --preset sandbox -d ${s.connId}
`
        ) +
        `  Show the same with a preset of your own file:
` +
        c.command(
          `  $ frodo config delete --all --reset --preset ./sandbox.preset.json -d ${s.connId}
`
        ) +
        `  Show the same when the guarded type audit is returned as well:
` +
        c.command(
          `  $ frodo config delete --all --reset --include audit -d ${s.connId}
`
        ) +
        `  Delete the whole configuration except the values of the ESV secrets and the log exporters, without asking, which is required without a terminal (without -y a terminal is asked to type the host name first):
` +
        c.command(`  $ frodo config delete --all -y ${s.connId}
`)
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
        // a word of a removed per-type command is read as the host: refuse it
        // before anything else, naming the command that replaces it
        const replacement = formerConfigDeleteReplacement(host);
        if (replacement) {
          printMessage(
            `'${host}' is the name of a removed command, not a host: 'frodo config delete' now deletes the whole configuration. Delete one type with ${replacement.join(' or ')}. If it is a host, give its full URL.`,
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // the realm of the command line, if one was typed: the parser hands the
        // sentinel for "none" in its place
        const named =
          realm && realm !== DEFAULT_REALM_KEY ? (realm as string) : undefined;
        // `--realm-only` is the only thing that makes a realm limit the run: given
        // without it the realm would be ignored and more deleted than was typed
        // The root realm `/` is the default realm of a ForgeOps or classic
        // deployment, and a person types it to reach the user name and the
        // password that follow it. It limits nothing and deletes nothing more, so it
        // is accepted as that placeholder, and nothing is deleted in it.
        if (named !== undefined && !options.realmOnly && !isRootRealm(named)) {
          printMessage(
            `The realm '${named}' limits nothing without --realm-only: the whole configuration of every realm would be deleted. Add --realm-only to delete in that realm only, or leave the realm out.`,
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // the names that --include takes, checked before anything else is done,
        // and before the login: an unknown or empty name deletes nothing
        // (own property only: a polluted `Object.prototype` is not the option)
        const reset = Object.hasOwn(options, 'reset') && options.reset === true;
        const parsedInclude = parseInclude(
          Object.hasOwn(options, 'include') ? options.include : undefined,
          reset
        );
        if (Object.hasOwn(parsedInclude, 'refusal')) {
          printMessage(
            `${(parsedInclude as { refusal: string }).refusal} Nothing was deleted.`,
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
          const loaded = loadPreset(options.preset, {
            resolvePath: (path) => frodo.utils.getFilePath(path, false),
          });
          if (Object.hasOwn(loaded, 'refusal')) {
            printMessage(
              `${(loaded as { refusal: string }).refusal} Nothing was deleted.`,
              'error'
            );
            process.exitCode = 1;
            return;
          }
          preset = (loaded as { preset: ConfigDeletePreset }).preset;
          const left = [...include].filter((name) => preset.exclude.has(name));
          if (left.length > 0) {
            printMessage(
              `--include ${left.join(', ')} and the preset ${presetName(preset)}, which leaves ${left.length === 1 ? 'it' : 'them'} alone, contradict each other. Nothing was deleted.`,
              'error'
            );
            process.exitCode = 1;
            return;
          }
        }
        // nothing is asked of a person who cannot be asked, and the refusal comes
        // before the login, which a refused run does not need
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md)
        const guard = {
          what: 'the whole configuration of the tenant',
          yes: options.yes,
          dryRun: options.dryRun,
          dryRunOption: '-d/--dry-run',
        };
        if (!checkBulkDelete(guard)) {
          process.exitCode = 1;
          return;
        }
        if (!(await getTokens(false, true, deploymentTypes))) {
          process.exitCode = 1;
          return;
        }
        const deployment = state.getDeploymentType() as Deployment;
        if (!deploymentTypes.includes(deployment)) {
          printMessage(
            `The deployment type '${deployment}' is not supported by this command. Nothing was deleted.`,
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // a reset is offered where the table has settings types (Identity Cloud): the deployment is known only after
        // the login, so this is refused here, before anything is written and also in a plan
        if (reset && !resetOffered(deployment)) {
          printMessage(
            `--reset is offered on Identity Cloud only for now, and this is a ${deployment} deployment. Nothing was deleted.`,
            'error'
          );
          process.exitCode = 1;
          return;
        }
        // who the run is: never deleted, and resolved before the first write
        const self = resolveSelf();
        if (self.length === 0) {
          printMessage(
            'The identity this run logs in as could not be determined, so it cannot be spared. Nothing was deleted.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        const scope = scopeOf(options);
        // the realms of the tenant are read for every scope: they say which realms
        // there are to visit and whether a named realm exists. A list that cannot
        // be read, and a list that is empty, stop the run before it writes. The
        // root realm is in the list of every deployment type (Cloud, ForgeOps and
        // classic), so an empty one is not the list of the tenant, and a run that
        // took it for "no realm" would delete the tenant configuration alone and
        // leave every realm, with exit code 0: a step that the next ones cannot run
        // without ends the run
        // (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md)
        let available: string[];
        try {
          available = await realmList();
        } catch (error) {
          printError(error, 'Error reading the realms');
          printMessage('Nothing was deleted.', 'error');
          process.exitCode = 1;
          return;
        }
        if (available.length === 0) {
          printMessage(
            'The tenant answered with an empty list of realms, but every tenant has at least the root realm, so the answer cannot be trusted and the realms cannot be told. Nothing was deleted.',
            'error'
          );
          process.exitCode = 1;
          return;
        }
        const selection = realmsToVisit({
          available,
          cloud: deployment === CLOUD_DEPLOYMENT_TYPE_KEY,
          singleRealm: scope.singleRealm,
          named,
          active: state.getRealm(),
        });
        if (selection.refusal) {
          printMessage(`${selection.refusal} Nothing was deleted.`, 'error');
          process.exitCode = 1;
          return;
        }
        const hostName = hostNameOf(state.getHost());
        const request: DeleteRequest = {
          deployment,
          host: hostName,
          scope,
          realms: scope.includeRealms ? selection.realms : [],
          skippedRealms: selection.skipped,
          self,
          dryRun: options.dryRun === true,
          allowFailures: options.allowFailures === true,
          force: options.force === true,
          // only a known `false` says that there is no Identity Governance
          iga: state.getIsIGA() !== false,
          include,
          reset,
        };
        const deps = {
          runs: STEP_RUNS,
          setRealm: (name: string) => state.setRealm(name),
          getRealm: () => state.getRealm(),
          keptByDefaults: readKeptByDefaults,
          scanEsvUses,
          ...(preset === undefined ? {} : PRESET_CHECKS),
          esvNotesBeforeDelete,
        };
        // what the preset asks of the tenant is checked before anything is written, also with -y and -d
        if (preset !== undefined) {
          const prepared = await preparePreset(
            request,
            preset,
            available,
            deps
          );
          if (Object.hasOwn(prepared, 'refusal')) {
            printMessage(
              `${(prepared as { refusal: string }).refusal} Nothing was deleted.`,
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
        const { what, warning } = confirmationOf(
          request,
          plannedSteps(request),
          baselineOf(deployment)
        );
        if (
          !(await confirmBulkDelete({
            ...guard,
            what,
            warning,
            typed: {
              phrase: hostName,
              message: `Type the host name to delete the configuration in the plan above: ${hostName}`,
              hint: `This deletes the configuration in the plan above. Type the host name exactly as it is shown, or press Escape to cancel. -y answers the question without typing.`,
              // what is copied from the footer deletes what this run's plan shows
              preview: rerunCommand({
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
            },
            showPlan: planAfterHeading(async () => {
              const plan = await runConfigDelete(
                { ...request, dryRun: true },
                deps
              );
              // the plan shows what a run would do, also what it would refuse; a run that cannot tell what it has to
              // keep asks nothing
              return plan.refused !== true;
            }),
          }))
        ) {
          process.exitCode = 1;
          return;
        }
        verboseMessage(
          request.dryRun
            ? 'Showing what a delete of the whole configuration would remove.'
            : 'Deleting the whole configuration.'
        );
        const outcome = await runConfigDelete(request, deps);
        if (!outcome.ok) process.exitCode = 1;
      }
      // end command logic inside action handler
    );

  return program;
}
