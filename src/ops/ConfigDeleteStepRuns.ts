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
import type { SelfIdentity } from './ConfigDeleteSelf';
import { configManagerDeleteConnectorDefinitions } from './configManager/FrConfigConnectorDefinitionsOps';
import { showMappingDeletePlan } from './configManager/FrConfigConnectorMappingOps';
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
  /** For a step that deletes ESVs: why one is kept, or nothing. Absent when what uses the ESVs was not looked up, and then none is deleted. */
  spare?: (candidate: { id: string }) => Spared | undefined;
};

/** Why an ESV is kept. */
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

/** The secret store of the Cloud tenant that holds the mappings of the ESVs. */
const ESV_SECRET_STORE_ID = 'ESV';
const ESV_SECRET_STORE_TYPE = 'GoogleSecretManagerSecretStoreProvider';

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
  apps: ({ realm, dryRun, allowFailures }) =>
    configManagerDeleteApplications(undefined, realm, dryRun, allowFailures),
  'authz-policies': ({ realm, dryRun, allowFailures }) =>
    deleteAuthzOfRealm({ realm: realm as string, dryRun, allowFailures }),
  'oauth-clients': ({ realm, dryRun, allowFailures, self }) =>
    deleteOAuth2ClientsOfRealm({
      realm: realm as string,
      dryRun,
      allowFailures,
      self,
    }),
  agents: ({ realm, dryRun, allowFailures, self }) =>
    deleteAgentsOfRealm({
      realm: realm as string,
      dryRun,
      allowFailures,
      self,
    }),
  saml: ({ realm, dryRun, allowFailures, force }) =>
    deleteSamlProvidersOfRealm({
      realm: realm as string,
      dryRun,
      allowFailures,
      force,
    }),
  'oauth-cimd-profiles': ({ dryRun, allowFailures }) =>
    deleteCIMDProfiles(allowFailures, dryRun),
  'oauth-issuers': ({ dryRun, allowFailures }) =>
    deleteOAuth2TrustedJwtIssuers(allowFailures, dryRun),
  'oauth-software-publishers': ({ dryRun, allowFailures }) =>
    deleteSoftwarePublishers(undefined, dryRun, allowFailures),
  themes: ({ dryRun, allowFailures }) =>
    dryRun ? previewThemeDelete() : deleteThemes(allowFailures),
  services: ({ dryRun, allowFailures }) =>
    dryRun
      ? previewServiceDelete(undefined, false)
      : deleteRealmServices(undefined, allowFailures),
  journeys: ({
    realm,
    dryRun,
    allowFailures,
    force,
    before,
    stillThere,
    self,
  }) =>
    deleteJourneysOfRealm({
      realm: realm as string,
      dryRun,
      allowFailures,
      force,
      before,
      stillThere,
      self,
    }),
  scripts: ({ dryRun, allowFailures }) =>
    dryRun
      ? printScriptDeletePlan({}, [])
      : deleteAllScripts({}, allowFailures, []),
  'secretstore-mappings': ({ dryRun, allowFailures }) =>
    dryRun
      ? printSecretStoreMappingDeletePlan(
          ESV_SECRET_STORE_ID,
          ESV_SECRET_STORE_TYPE,
          false
        )
      : deleteSecretStoreMappings(
          ESV_SECRET_STORE_ID,
          ESV_SECRET_STORE_TYPE,
          false,
          allowFailures
        ),
  'iga-workflows': ({ dryRun, allowFailures }) =>
    deleteIgaWorkflows({ dryRun, allowFailures }),
  schedules: ({ dryRun, allowFailures }) =>
    deleteSchedules(undefined, dryRun, allowFailures),
  'connector-mappings': ({ dryRun, allowFailures }) =>
    dryRun
      ? showMappingDeletePlan(undefined, undefined)
      : deleteMappings(undefined, undefined, allowFailures),
  connectors: ({ dryRun, allowFailures }) =>
    configManagerDeleteConnectorDefinitions(undefined, dryRun, allowFailures, {
      force: false,
      deep: false,
    }),
  'connector-servers': ({ dryRun, allowFailures }) =>
    configManagerDeleteRemoteServers(undefined, dryRun, allowFailures),
  'remote-proxies': ({ dryRun, allowFailures }) =>
    deleteRemoteProxiesOfTenant({ dryRun, allowFailures }),
  nodes: ({ dryRun, allowFailures }) =>
    dryRun ? printCustomNodesDeletePlan() : deleteCustomNodes(allowFailures),
  'email-templates': ({ dryRun, allowFailures }) =>
    dryRun
      ? previewEmailTemplateDelete()
      : deleteEmailTemplates(undefined, allowFailures),
  endpoints: ({ dryRun, allowFailures }) =>
    deleteEndpoints(undefined, dryRun, allowFailures),
  locales: ({ dryRun, allowFailures }) =>
    deleteLocales(undefined, dryRun, allowFailures),
  'terms-and-conditions': ({ dryRun, allowFailures }) =>
    deleteTermsAndConditions(undefined, dryRun, allowFailures),
  cors: ({ dryRun, allowFailures, deep }) =>
    deleteCors(undefined, dryRun, allowFailures, { deep: deep === true }),
  telemetry: ({ dryRun, allowFailures }) =>
    deleteLogExporters(undefined, undefined, dryRun, allowFailures),
  // the regular `role delete -a`: it keeps the internal system roles and says so; a role whose id is not a plain name is refused
  // before any request (the last argument), in the plan as in the run, which `role delete` does not do
  'internal-roles': ({ dryRun, allowFailures }) =>
    deleteRoles({ all: true }, dryRun, allowFailures, true),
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
