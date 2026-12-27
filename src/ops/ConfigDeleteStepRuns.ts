import type { KeepRule } from '../utils/operation/KeptItems';
import { printMessage } from '../utils/terminal/Console';
import { configManagerDeleteApplications } from './ApplicationConfigDeleteOps';
import { deleteCIMDProfiles } from './CIMDProfileOps';
import { deleteSecrets, previewSecretDelete } from './cloud/SecretsOps';
import { deleteVariables, previewVariableDelete } from './cloud/VariablesOps';
import { deleteAuthzOfRealm } from './ConfigDeleteAuthz';
import {
  deleteIgaWorkflows,
  deleteRemoteProxiesOfTenant,
} from './ConfigDeleteGlobal';
import {
  deleteAgentsOfRealm,
  deleteOAuth2ClientsOfRealm,
  deleteSamlProvidersOfRealm,
} from './ConfigDeleteHolders';
import { deleteJourneysOfRealm } from './ConfigDeleteJourneys';
import { PRESET_OBJECT_LISTERS } from './ConfigDeletePresetObjects';
import type { PresetListers } from './ConfigDeletePresetResolve';
import { presetWarnings } from './ConfigDeletePresetWarnings';
import type { MissingPath } from './ConfigDeleteResetCore';
import type { SelfIdentity } from './ConfigDeleteSelf';
import { configManagerDeleteConnectorDefinitions } from './configManager/FrConfigConnectorDefinitionsOps';
import { showMappingDeletePlan } from './configManager/FrConfigConnectorMappingOps';
import { configManagerUnknownCorsKeeps } from './configManager/FrConfigCorsOps';
import { configManagerDeleteRemoteServers } from './configManager/FrConfigRemoteServersOps';
import { deleteCors } from './CorsOps';
import {
  deleteEmailTemplates,
  previewEmailTemplateDelete,
} from './EmailTemplateOps';
import { deleteEndpoints } from './EndpointOps';
import { deleteRoles } from './InternalRoleOps';
import { deleteLocales } from './LocaleOps';
import { deleteLogExporters } from './LogExporterOps';
import { deleteMappings } from './MappingOps';
import { deleteCustomNodes, printCustomNodesDeletePlan } from './NodeOps';
import { deleteOAuth2TrustedJwtIssuers } from './OAuth2TrustedJwtIssuerOps';
import { deleteSchedules } from './ScheduleOps';
import { deleteAllScripts, printScriptDeletePlan } from './ScriptOps';
import {
  deleteSecretStoreMappings,
  printSecretStoreMappingDeletePlan,
} from './SecretStoreOps';
import { deleteRealmServices, previewServiceDelete } from './ServiceOps';
import { deleteSoftwarePublishers } from './SoftwarePublisherOps';
import { deleteTermsAndConditions } from './TermsAndConditionsOps';
import { deleteThemes, previewThemeDelete } from './ThemeOps';

/**
 * How each step of `frodo config delete` deletes: the regular delete command of
 * the type, called as its `-a` calls it, once for a realm (the realm is the
 * active realm of the state when a realm step runs) or once for the tenant. A
 * dry run calls the preview that the regular command's `-d` calls, so what the
 * plan shows is what the delete does. Nothing is selected here: the regular
 * command knows what it never deletes.
 */

/** What a step is asked to do. */
export type StepContext = {
  /** The realm of a realm step; the state holds it as the active realm. */
  realm?: string;
  /** True for the plan: read, say what would be deleted, delete nothing. */
  dryRun: boolean;
  /** Forgive a failed delete (and nothing else), as the regular command does. */
  allowFailures: boolean;
  /** Delete what is kept because something still names it: a journey that an object outside the run names (after clearing it), and a circle of trust that lists a provider that was left. */
  force: boolean;
  /** The steps this run runs before this one: what they delete no longer names anything. */
  before: ReadonlySet<string>;
  /** What those steps left standing although they ran: `<step>:<id>` of an object that a step spared (the identity of the run), which still names what it names. */
  stillThere: ReadonlySet<string>;
  /** The identities that the run logs in as: a step that lists the objects that can be one leaves them alone. */
  self: SelfIdentity[];
  /** True when `--reset` is on and the step resets a settings type as well as it deletes (the step `cors` returns the IDM CORS filter to its default). */
  deep: boolean;
  /** The types that a preset leaves alone: their objects stay, and nothing of them is deleted as a part of another. */
  leftAlone: ReadonlySet<string>;
  /** For the step that resets the CORS filter: the key paths, as parts, whose values a preset keeps. */
  filterKeeps: string[][];
  /** The holders of a journey that a preset keeps by name, as `<step>:<id>`. */
  presetHeld?: ReadonlySet<string>;
  /** The `spare` of another type, in the realm of this step: for the objects that an application owns. */
  sparedIn?: (type: string) => StepContext['spare'];
  /** Why an object of this step is kept (its id, and its name where it has one), or nothing: what a preset keeps, what a default that the run writes names and, for a step that deletes ESVs, what uses them. A step that can keep asks it for each one. For a step that deletes ESVs it is absent when what uses them was not looked up, and then none is deleted. */
  spare?: (candidate: { id: string; name?: string }) => Spared | undefined;
};

/** Why an object is kept. */
export type Spared = {
  reason: string;
  /** True for one that is kept on doubt: the run could not check it, so the step fails. */
  refused: boolean;
};

/**
 * What a step answers: whether it went well, and, for a step that keeps an
 * object on purpose, what it kept. A kept object is a refusal and never
 * forgiven. `left` is how many objects the step found and could not delete
 * (forgiven or not; absent means none): such a step has not deleted what it
 * names, so what those objects name is still named. `spared` is the ids of the
 * objects that the step kept on purpose and that may name something (the
 * identity of the run): the step counts as having run, and only what those
 * objects name stays named. `stays` is the ids of objects that are still there
 * for another reason (a journey that something names, a circle of trust that
 * lists a provider): the look-up of the ESVs counts what they use in a plan.
 * `keptNameNothing` says that what the step kept names
 * no other object (a circle of trust): it is still a refusal and fails the run,
 * but it does not hold back what the step deleted, so the step counts as having
 * run.
 */
export type StepResult =
  | boolean
  | {
      ok: boolean;
      kept: string[];
      left?: number;
      spared?: string[];
      stays?: string[];
      keptNameNothing?: boolean;
    };

export type StepRun = (context: StepContext) => Promise<StepResult>;

/** The type that an object that an application owns belongs to, and why the application keeps it when a preset leaves that type alone. */
const OWNED_TYPES = {
  oauth2Client: ['oauth-clients', 'OAuth2 clients'],
  saml2Provider: ['saml', 'SAML providers'],
  mapping: ['connector-mappings', 'connector mappings'],
  connector: ['connectors', 'connectors'],
} as const;

const ownedKept =
  ({ leftAlone, sparedIn }: StepContext) =>
  ({
    kind,
    id,
  }: {
    kind: keyof typeof OWNED_TYPES;
    id: string;
  }): string | undefined => {
    const [type, label] = OWNED_TYPES[kind];
    return leftAlone?.has(type)
      ? `the preset leaves the ${label} alone`
      : sparedIn?.(type)?.({ id })?.reason;
  };

/** The secret store of the Cloud tenant that holds the mappings of the ESVs. */
const ESV_SECRET_STORE_ID = 'ESV';
const ESV_SECRET_STORE_TYPE = 'GoogleSecretManagerSecretStoreProvider';

/**
 * Why a step keeps an object, as the delete commands ask it: what `spare` says. None without a `spare`, so that the
 * delete commands are called as a run that keeps nothing calls them.
 */
function keepOf({ spare }: StepContext): KeepRule | undefined {
  return spare === undefined
    ? undefined
    : (id, name) => spare({ id, name })?.reason;
}

/**
 * A step that deletes ESVs: it deletes none that the look-up says is used, or may
 * be used where the configuration could not be read, and none at all without a
 * look-up. An ESV that is kept on doubt fails the step, which no option
 * forgives.
 */
async function deleteEsvs(
  nouns: string,
  { spare }: StepContext,
  run: (keep: KeepRule) => Promise<boolean>
): Promise<StepResult> {
  if (spare === undefined) {
    printMessage(
      `Not deleting the ${nouns}: what uses them was not looked up.`,
      'error'
    );
    return { ok: false, kept: [] };
  }
  const spared: string[] = [];
  let refused = false;
  const ok = await run((id) => {
    const why = spare({ id });
    if (why === undefined) return undefined;
    spared.push(id);
    refused ||= why.refused;
    return why.reason;
  });
  return {
    ok,
    kept: refused
      ? [`${nouns} that may be used where the configuration could not be read`]
      : [],
    spared,
  };
}

export const STEP_RUNS: Record<string, StepRun> = {
  apps: (context) =>
    configManagerDeleteApplications(
      undefined,
      context.realm,
      context.dryRun,
      context.allowFailures,
      undefined,
      {
        // an application is named by its name only
        application: (record) => context.spare?.({ id: record.name })?.reason,
        owned: ownedKept(context),
      }
    ),
  'authz-policies': (context) =>
    deleteAuthzOfRealm({
      realm: context.realm as string,
      dryRun: context.dryRun,
      allowFailures: context.allowFailures,
      keep: keepOf(context),
    }),
  'oauth-clients': (context) =>
    deleteOAuth2ClientsOfRealm({
      realm: context.realm as string,
      dryRun: context.dryRun,
      allowFailures: context.allowFailures,
      self: context.self,
      keep: keepOf(context),
    }),
  agents: (context) =>
    deleteAgentsOfRealm({
      realm: context.realm as string,
      dryRun: context.dryRun,
      allowFailures: context.allowFailures,
      self: context.self,
      keep: keepOf(context),
    }),
  saml: (context) =>
    deleteSamlProvidersOfRealm({
      realm: context.realm as string,
      dryRun: context.dryRun,
      allowFailures: context.allowFailures,
      force: context.force,
      keep: keepOf(context),
    }),
  'oauth-cimd-profiles': (context) =>
    deleteCIMDProfiles(context.allowFailures, context.dryRun, keepOf(context)),
  'oauth-issuers': (context) =>
    deleteOAuth2TrustedJwtIssuers(
      context.allowFailures,
      context.dryRun,
      keepOf(context)
    ),
  'oauth-software-publishers': (context) =>
    deleteSoftwarePublishers(
      undefined,
      context.dryRun,
      context.allowFailures,
      keepOf(context)
    ),
  themes: (context) =>
    context.dryRun
      ? previewThemeDelete(undefined, undefined, keepOf(context))
      : deleteThemes(context.allowFailures, keepOf(context)),
  services: (context) => {
    const keep = keepOf(context);
    return context.dryRun
      ? previewServiceDelete(undefined, false, false, keep)
      : deleteRealmServices(undefined, context.allowFailures, keep);
  },
  journeys: (context) =>
    deleteJourneysOfRealm({
      realm: context.realm as string,
      dryRun: context.dryRun,
      allowFailures: context.allowFailures,
      force: context.force,
      before: context.before,
      stillThere: context.stillThere,
      self: context.self,
      leftAlone: context.leftAlone,
      presetHeld: context.presetHeld,
      keep: keepOf(context),
    }),
  scripts: (context) =>
    context.dryRun
      ? printScriptDeletePlan({}, [], keepOf(context))
      : deleteAllScripts({}, context.allowFailures, [], keepOf(context)),
  'secretstore-mappings': (context) =>
    context.dryRun
      ? printSecretStoreMappingDeletePlan(
          ESV_SECRET_STORE_ID,
          ESV_SECRET_STORE_TYPE,
          false,
          undefined,
          keepOf(context)
        )
      : deleteSecretStoreMappings(
          ESV_SECRET_STORE_ID,
          ESV_SECRET_STORE_TYPE,
          false,
          context.allowFailures,
          keepOf(context)
        ),
  'iga-workflows': (context) =>
    deleteIgaWorkflows({
      dryRun: context.dryRun,
      allowFailures: context.allowFailures,
      keep: keepOf(context),
    }),
  schedules: (context) =>
    deleteSchedules(
      undefined,
      context.dryRun,
      context.allowFailures,
      keepOf(context)
    ),
  'connector-mappings': (context) =>
    context.dryRun
      ? showMappingDeletePlan(undefined, undefined, false, keepOf(context))
      : deleteMappings(
          undefined,
          undefined,
          context.allowFailures,
          keepOf(context)
        ),
  connectors: (context) =>
    configManagerDeleteConnectorDefinitions(
      undefined,
      context.dryRun,
      context.allowFailures,
      { force: false, deep: false, keep: keepOf(context) }
    ),
  'connector-servers': (context) =>
    configManagerDeleteRemoteServers(
      undefined,
      context.dryRun,
      context.allowFailures,
      { keep: keepOf(context) }
    ),
  'remote-proxies': (context) =>
    deleteRemoteProxiesOfTenant({
      dryRun: context.dryRun,
      allowFailures: context.allowFailures,
      keep: keepOf(context),
    }),
  nodes: (context) =>
    context.dryRun
      ? printCustomNodesDeletePlan(keepOf(context))
      : deleteCustomNodes(context.allowFailures, keepOf(context)),
  'email-templates': (context) =>
    context.dryRun
      ? previewEmailTemplateDelete(undefined, keepOf(context))
      : deleteEmailTemplates(undefined, context.allowFailures, keepOf(context)),
  endpoints: (context) =>
    deleteEndpoints(
      undefined,
      context.dryRun,
      context.allowFailures,
      keepOf(context)
    ),
  locales: (context) =>
    deleteLocales(
      undefined,
      context.dryRun,
      context.allowFailures,
      keepOf(context)
    ),
  'terms-and-conditions': (context) =>
    deleteTermsAndConditions(
      undefined,
      context.dryRun,
      context.allowFailures,
      keepOf(context)
    ),
  cors: (context) =>
    deleteCors(undefined, context.dryRun, context.allowFailures, {
      deep: context.deep === true,
      keep: context.filterKeeps,
      keepConfiguration: keepOf(context),
    }),
  telemetry: (context) =>
    deleteLogExporters(
      undefined,
      undefined,
      context.dryRun,
      context.allowFailures,
      keepOf(context)
    ),
  // the regular `role delete -a`: it keeps the internal system roles and says so; a role whose id is not a plain name is refused
  // before any request (the last argument), in the plan as in the run, which `role delete` does not do
  'internal-roles': (context) =>
    deleteRoles(
      { all: true },
      context.dryRun,
      context.allowFailures,
      true,
      ...((context.spare ? [keepOf(context)] : []) as [KeepRule?])
    ),
  variables: (context) =>
    deleteEsvs('environment variables', context, (keep) =>
      context.dryRun
        ? previewVariableDelete(undefined, keep)
        : deleteVariables(context.allowFailures, keep)
    ),
  secrets: (context) =>
    deleteEsvs('environment secrets', context, (keep) =>
      context.dryRun
        ? previewSecretDelete(undefined, keep)
        : deleteSecrets(context.allowFailures, keep)
    ),
};

/**
 * What the checks of a preset read before a run writes anything: the objects of each type, listed as
 * `ConfigDeletePresetObjects.ts` lists them, and the CORS filter of a reset.
 */
export const PRESET_CHECKS: {
  listers: PresetListers;
  unknownFilterKeeps: (keep: string[][]) => Promise<MissingPath[]>;
  warnings: typeof presetWarnings;
} = {
  listers: PRESET_OBJECT_LISTERS,
  unknownFilterKeeps: configManagerUnknownCorsKeeps,
  warnings: presetWarnings,
};
