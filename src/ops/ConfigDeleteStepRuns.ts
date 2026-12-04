import { configManagerDeleteConnectorDefinitions } from '../configManagerOps/FrConfigConnectorDefinitionsOps';
import { showMappingDeletePlan } from '../configManagerOps/FrConfigConnectorMappingOps';
import { configManagerDeleteRemoteServers } from '../configManagerOps/FrConfigRemoteServersOps';
import { configManagerDeleteApplications } from './ApplicationConfigDeleteOps';
import { deleteCIMDProfiles } from './CIMDProfileOps';
import { deleteSecrets, previewSecretDelete } from './cloud/SecretsOps';
import { deleteVariables, previewVariableDelete } from './cloud/VariablesOps';
import { deleteJourneysOfRealm } from './ConfigDeleteJourneys';
import { deleteCors } from './CorsOps';
import {
  deleteEmailTemplates,
  previewEmailTemplateDelete,
} from './EmailTemplateOps';
import { deleteEndpoints } from './EndpointOps';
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
  /** Delete what an object outside the run still names, after clearing it. */
  force: boolean;
  /** The steps this run runs before this one: what they delete no longer names anything. */
  before: ReadonlySet<string>;
};

/**
 * What a step answers: whether it went well, and, for a step that keeps an
 * object on purpose, what it kept. A kept object is a refusal and never
 * forgiven.
 */
export type StepResult = boolean | { ok: boolean; kept: string[] };

export type StepRun = (context: StepContext) => Promise<StepResult>;

/** The secret store of the Cloud tenant that holds the mappings of the ESVs. */
const ESV_SECRET_STORE_ID = 'ESV';
const ESV_SECRET_STORE_TYPE = 'GoogleSecretManagerSecretStoreProvider';

export const STEP_RUNS: Record<string, StepRun> = {
  apps: ({ realm, dryRun, allowFailures }) =>
    configManagerDeleteApplications(undefined, realm, dryRun, allowFailures),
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
  journeys: ({ realm, dryRun, allowFailures, force, before }) =>
    deleteJourneysOfRealm({
      realm: realm as string,
      dryRun,
      allowFailures,
      force,
      before,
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
  cors: ({ dryRun, allowFailures }) =>
    deleteCors(undefined, dryRun, allowFailures, {}),
  telemetry: ({ dryRun, allowFailures }) =>
    deleteLogExporters(undefined, undefined, dryRun, allowFailures),
  variables: ({ dryRun, allowFailures }) =>
    dryRun ? previewVariableDelete() : deleteVariables(allowFailures),
  secrets: ({ dryRun, allowFailures }) =>
    dryRun ? previewSecretDelete() : deleteSecrets(allowFailures),
};
