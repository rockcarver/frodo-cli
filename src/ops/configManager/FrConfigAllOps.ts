import path from 'path';
import { frodo, state, type ConfigTypeInfo } from '@rockcarver/frodo-lib';
import { configManagerImportMetadata } from '../../configManagerOps/FrConfigMetadataOps';
import { configManagerExportOAuth2Agents } from '../../configManagerOps/FrConfigOauth2AgentOps';
import { configManagerExportRaw } from '../../configManagerOps/FrConfigRawOps';
import {
  folderNamesOf,
  isThere,
  isThereOrBrokenLink,
} from '../../utils/configtree/TreeLinks';
import { realmFolderOf } from '../../utils/ConfigTreePath';
import { canPrompt } from '../../utils/interactive/PromptGateState';
import type { ReplacedConfig } from '../../utils/operation/ReplacedConfig';
import { OperationRun } from '../../utils/OperationRun';
import {
  decideApplicationLayout,
  type ApplicationLayoutDecision,
} from '../../utils/settings/TreeLayout';
import { printError, printMessage } from '../../utils/terminal/Console';
import { configManagerExportAiAgents } from '../AiAgentConfigOps';
import { configManagerExportApplications } from '../ApplicationConfigOps';
import { configManagerExportCIMDProfiles } from '../CIMDProfileConfigOps';
import { pullToFolder, pushFromFolder } from '../FileSetRuns';
import {
  guardPushOfConfigFile,
  previewPushOfConfigFile,
} from '../IdmReplacementGuard';
import { configManagerExportTrustedJwtIssuers } from '../OAuth2TrustedJwtIssuerConfigOps';
import {
  configManagerExportRemoteProxies,
  configManagerImportRemoteProxies,
} from '../RemoteProxyOps';
import { configManagerExportSoftwarePublishers } from '../SoftwarePublisherConfigOps';
import {
  configFileOf,
  configFileStep,
  configFolderProblem,
  existingConfigFile,
} from './ConfigFileStep';
import {
  configManagerExportAuthentication,
  configManagerImportAuthentication,
} from './FrConfigAuthenticationOps';
import { configManagerExportAuthzPolicySets } from './FrConfigAuthzPoliciesOps';
import {
  configManagerExportConnectorDefinitions,
  configManagerImportConnectors,
} from './FrConfigConnectorDefinitionsOps';
import {
  configManagerExportMappings,
  configManagerImportMappings,
  guardPushOfAllMappings,
  previewPushOfAllMappings,
} from './FrConfigConnectorMappingOps';
import {
  configManagerExportCors,
  configManagerImportCors,
} from './FrConfigCorsOps';
import {
  configManagerExportCsp,
  configManagerImportCsp,
} from './FrConfigCspOps';
import {
  configManagerExportCustomNodes,
  configManagerImportCustomNodes,
} from './FrConfigCustomNodesOps';
import {
  configManagerExportEmailTemplates,
  configManagerImportEmailTemplates,
} from './FrConfigEmailTemplatesOps';
import {
  configManagerExportEndpoints,
  configManagerImportEndpoints,
} from './FrConfigEndpointsOps';
import { configManagerExportInternalRoles } from './FrConfigInternalRolesOps';
import {
  configManagerExportJourneys,
  configManagerImportJourneys,
} from './FrConfigJourneysOps';
import {
  configManagerExportLocales,
  configManagerImportLocales,
} from './FrConfigLocalesOps';
import {
  configManagerExportManagedObjects,
  configManagerImportManagedObjects,
  guardPushOfAllManagedObjects,
  previewPushOfAllManagedObjects,
} from './FrConfigManagedObjectsOps';
import { configManagerExportOAuth2Clients } from './FrConfigOAuth2ClientOps';
import {
  configManagerExportOrgPrivileges,
  configManagerImportOrgPrivileges,
  guardPushOfAllOrgPrivileges,
  previewPushOfAllOrgPrivileges,
} from './FrConfigOrgPrivilegesOps';
import {
  configManagerExportPasswordPolicy,
  configManagerImportPasswordPolicy,
} from './FrConfigPasswordPolicyOps';
import { configManagerExportSaml } from './FrConfigSamlOps';
import {
  configManagerExportSchedules,
  configManagerImportSchedules,
} from './FrConfigSchedulesOps';
import {
  configManagerExportScripts,
  configManagerImportScripts,
} from './FrConfigScriptOps';
import {
  configManagerExportSecretMappings,
  configManagerImportSecretMappings,
} from './FrConfigSecretMappingsOps';
import { configManagerExportSecrets } from './FrConfigSecretOps';
import { configManagerExportServiceObjectsFromFile } from './FrConfigServiceObjectsOps';
import {
  configManagerExportServices,
  configManagerImportServices,
} from './FrConfigServiceOps';
import { configManagerImportTermsAndConditions } from './FrConfigTermsAndConditionsOps';
import {
  configManagerExportThemes,
  configManagerImportThemes,
} from './FrConfigThemeOps';
import { configManagerExportVariables } from './FrConfigVariableOps';

const {
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
} = frodo.utils.constants;

const { DEFAULT_REALM_KEY } = frodo.utils.constants;

const { getWorkingDirectory } = frodo.utils;

/** Which operation to run for a step. */
export type StepOperation = 'export' | 'import';

/** What one step does for an operation. */
export type StepRun = (
  options: ConfigManagerAllOptions
) => Promise<boolean | void>;

/**
 * One step of `config pull all`, `pull all-static` or `push all-static`.
 */
export interface AllStep {
  /**
   * The name of the `config-manager` command that does the same, as shown in the summary of failed
   * steps.
   */
  name: string;
  /**
   * What `pull all` and `pull all-static` run for the step. Answers false when the step failed (it
   * has printed its own error).
   */
  export?: StepRun;
  /**
   * What `push all-static` runs for the step. Answers false when the step failed (it has printed its
   * own error).
   */
  import?: StepRun;
  /**
   * Whether the step applies to this run at all. A step that does not apply is not planned: it does
   * not run, it is not counted in the summary and it says nothing. Without it the step always applies.
   */
  when?: (options: ConfigManagerAllOptions) => boolean;
  /**
   * What the import of the step reads from the tree: the paths, relative to the working directory,
   * that it needs. A `*` as a path segment stands for any folder of that level (`realms/*` is every
   * realm folder of the tree). The step is skipped with a warning when none of its paths is there:
   * what a command finds by convention may be absent, and that is neither a success nor a failure
   * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md,
   * the plain form of a command and what it finds by convention). A path that is there but cannot be
   * read or parsed is the failure of the step. Without it the step always runs.
   */
  reads?: (options: ConfigManagerAllOptions) => string[];
  /**
   * What `push all-static` asks before the first step writes, for a step that would do something the person running the command
   * must agree to (the managed objects step deletes the types that the folder lacks, the connector mappings step the mappings).
   * It runs once, after the tree has been checked and before any step of the run writes, and only when the step is to run (a
   * step that is skipped asks nothing). Answers false when the push must not start: it has printed why, nothing was sent and the
   * command fails. A refusal is not a failed step, so `allowFailures` does not turn it into a success.
   */
  preflight?: (options: ConfigManagerAllOptions) => Promise<boolean>;
  /**
   * What `push all-static --dry-run` shows for a step: its plan, sending nothing. A dry run runs this for the steps that have it and
   * no step itself; it says that it did not look at the others. Answers true when the plan was shown, false when the check of the
   * step failed (the words of the push were printed: the step counts as failed), a text when the step has nothing to show (the
   * reason, in one clause).
   */
  dryRun?: (options: ConfigManagerAllOptions) => Promise<boolean | string>;
}

/**
 * Makes a step. If a single function provided, it's assumed to be an export step,
 * otherwise the object specifies what the step does per operation
 */
const step = (name: string, run: StepRun | Omit<AllStep, 'name'>): AllStep =>
  typeof run === 'function' ? { name, export: run } : { name, ...run };

/**
 * The `reads` of an import that reads the same paths whatever the realm.
 * @param {string[]} paths the paths, relative to the working directory
 * @returns {(options: ConfigManagerAllOptions) => string[]} the `reads` of the step
 */
const readsPaths =
  (...paths: string[]) =>
  (): string[] =>
    paths;

/**
 * The `reads` of an import that reads a path inside the folder of a realm: the folder of the realm that
 * was named, or every realm folder of the tree when none was.
 * @param {string} inRealm the path inside `realms/<realm>/`
 * @returns {(options: ConfigManagerAllOptions) => string[]} the `reads` of the step
 */
const readsInRealm =
  (inRealm: string) =>
  (options: ConfigManagerAllOptions): string[] => {
    const named = !!options.realm && options.realm !== DEFAULT_REALM_KEY;
    const folder = named ? realmFolderOf(options.realm) : '*';
    return [`realms/${folder}/${inRealm}`];
  };

/**
 * The `when` of the `config-metadata` step: it writes the metadata of the tenant only when the run was given some
 * (at least one property). Without them the tenant keeps the metadata it has, and the step does not run.
 * @param {ConfigManagerAllOptions} options what the command was given
 * @returns {boolean} true if there is metadata to write
 */
const metadataWasGiven = (options: ConfigManagerAllOptions): boolean =>
  !!options.metadata && Object.keys(options.metadata).length > 0;

/**
 * The `preflight` of the `connector-mappings` step: a push of all the mappings replaces the `sync` configuration of the tenant and
 * so deletes the mappings that the folder lacks, so the run asks before the first step writes
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * a command that can delete more than the one object it names asks first). The refusal names `-y` and `--dry-run`.
 * @param {ConfigManagerAllOptions} options what the command was given
 * @returns {Promise<boolean>} false after the reason was printed when the push must not start
 */
const mappingsReplacementGuard = (
  options: ConfigManagerAllOptions
): Promise<boolean> => guardPushOfAllMappings({ yes: options.yes });

/**
 * The `preflight` of the `managed-objects` step: a push of all the types replaces the configuration `managed` of the tenant and
 * so deletes the types that the folder lacks, so the run asks before the first step writes, as for the connector mappings.
 * @param {ConfigManagerAllOptions} options what the command was given
 * @returns {Promise<boolean>} false after the reason was printed when the push must not start
 */
const managedReplacementGuard = (
  options: ConfigManagerAllOptions
): Promise<boolean> => guardPushOfAllManagedObjects({ yes: options.yes });

/**
 * The `preflight` and the `dryRun` of a step that pushes one file that replaces a configuration which holds a list (the
 * security questions, the terms and conditions, the connector servers): the run asks before the first step writes, as for the
 * managed objects.
 * @param {ReplacedConfig} config the configuration
 * @param {string} file the file that the step pushes
 * @returns {Pick<AllStep, 'preflight' | 'dryRun'>} the two functions of the step
 */
const replacingFile = (
  config: ReplacedConfig,
  file: string
): Pick<AllStep, 'preflight' | 'dryRun'> => ({
  preflight: (options) =>
    guardPushOfConfigFile(config, file, { yes: options.yes }),
  dryRun: () => previewPushOfConfigFile(config, file),
});

/**
 * A step that reads a file from the config folder, like {@link configFileStep}, and pulls everything
 * when the file is not there: the file selects what is pulled, and without it the exporter gets
 * `null`. The exporter also gets the options of the run: the realm that narrows a pull without a
 * file, and the layout decision of `pull all` (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0042-config-manager-keeps-everything-an-application-owns-in-one-folder.md,
 * everything an application owns in one folder), which the standalone commands that the decision
 * concerns use to leave out what an application owns.
 */
const everythingFileStep = (
  label: string,
  fileName: string,
  exporter: (
    filePath: string | null,
    options: ConfigManagerAllOptions
  ) => Promise<boolean>
): StepRun =>
  Object.assign(
    (options: ConfigManagerAllOptions) =>
      configFileStep(
        label,
        fileName,
        (filePath) => exporter(filePath, options),
        {
          absentMeansAll: true,
        }
      )(options),
    // what a step made by configFileStep says about itself, see withConfigFolderCheck
    { configFile: { fileName, optional: false, absentMeansAll: true } }
  );

/**
 * The step of the raw configurations: like a {@link configFileStep} of `raw.json`, which may be absent, with the realm of the
 * run, which limits the paths of the file that are pulled.
 */
const rawFileStep = (): StepRun =>
  Object.assign(
    (options: ConfigManagerAllOptions) =>
      configFileStep(
        'raw config',
        'raw.json',
        (file) =>
          configManagerExportRaw(
            file,
            false,
            undefined,
            false,
            undefined,
            options.realm
          ),
        { optional: true }
      )(options),
    // what a step made by configFileStep says about itself, see withConfigFolderCheck
    {
      configFile: {
        fileName: 'raw.json',
        optional: true,
        absentMeansAll: false,
      },
    }
  );

/** The config file of the pull of both families, which the steps of the two read when their own file is not there. */
const OLDER_AGENTS_FILE = 'oauth2-agents.json';

/**
 * A step of `pull all` for one of the two families of the agent files (the agents, the OAuth2 clients): it reads the config
 * file of the family from the config folder, or, when that is not there, `oauth2-agents.json`, whose entries of the other
 * family belong to the step of the other family. Without either it pulls everything of its family. When both files are
 * there, a warning says that the old one is not read for the family.
 * @param {string} label what the step pulls, in the plural
 * @param {string} fileName the config file of the family
 * @param exporter the pull, with the path of the file (null for everything), the options of the run and whether the file is
 * the older one
 * @returns {StepRun} the step
 */
const familyFileStep = (
  label: string,
  fileName: string,
  exporter: (
    filePath: string | null,
    options: ConfigManagerAllOptions,
    older: boolean
  ) => Promise<boolean>
): StepRun =>
  Object.assign(
    (options: ConfigManagerAllOptions) => {
      const own = existingConfigFile(options.configFolder, fileName);
      const older = existingConfigFile(options.configFolder, OLDER_AGENTS_FILE);
      if (own && older) {
        printMessage(
          `'${options.configFolder}' has ${fileName} and ${OLDER_AGENTS_FILE}: the ${label} of ${OLDER_AGENTS_FILE} are not read.`,
          'warn'
        );
      }
      const usesOlder = !own && !!older;
      return configFileStep(
        label,
        usesOlder ? OLDER_AGENTS_FILE : fileName,
        (filePath) => exporter(filePath, options, usesOlder),
        { absentMeansAll: true }
      )(options);
    },
    // what a step made by configFileStep says about itself, see withConfigFolderCheck
    { configFile: { fileName, optional: false, absentMeansAll: true } }
  );

/** A deployment type, as the library names it. */
type Deployment = ConfigTypeInfo['deployments'][number];

/** One of the two lists of steps: the list of `pull all`, or the list of `pull all-static` and `push all-static`. */
type StepList = 'all' | 'allStatic';

/** What the three commands run for one entry of the library's list. */
export interface TypeSteps {
  /** The step of `config pull all`. */
  all?: AllStep;
  /** The step of `config pull all-static` (its `export`) and of `config push all-static` (its `import`). */
  allStatic?: AllStep;
  /** `pull all` runs the step after all the others, wherever the library's order has the type. */
  last?: boolean;
}

/** The steps of a type for which `pull all`, `pull all-static` and `push all-static` are one step. */
const staticSteps = (name: string, runs: Omit<AllStep, 'name'>): TypeSteps => {
  const one = step(name, runs);
  return { all: one, allStatic: one };
};

/**
 * What the commands run for each configuration type of the library, by the key of the type. Which types there are,
 * which deployment types offer them and in which order they run is the answer of the library
 * (`frodo.config.getSupportedConfigTypes()`); what a step does is here. The name of a step is the name of the
 * `config pull` command that does the same.
 *
 * A type of the library has its entry here, or a reason in {@link NOT_IN_PULL_ALL}:
 * `test/unit/ConfigManagerAllStepTypes.test.js` fails otherwise.
 *
 * `pull all` also runs the types that the library does not call static: dynamic configuration, which a promotion does
 * not carry and `all-static` therefore leaves out. Several of them read an optional or a needed file from the config
 * folder.
 */
export const TYPE_STEPS: Record<string, TypeSteps> = {
  'access-config': staticSteps('access-config', {
    export: () =>
      pullToFolder(
        () => frodo.idm.config.pullAccessConfig(),
        'IDM access configuration'
      ),
    import: () =>
      pushFromFolder(
        (reader) => frodo.idm.config.pushAccessConfig(reader),
        'IDM access configuration'
      ),
    reads: readsPaths('access-config/access.json'),
  }),
  audit: staticSteps('audit', {
    export: () =>
      pullToFolder(
        () => frodo.idm.config.pullAuditConfig(),
        'IDM audit configuration'
      ),
    import: () =>
      pushFromFolder(
        (reader) => frodo.idm.config.pushAuditConfig(reader),
        'IDM audit configuration'
      ),
    reads: readsPaths('audit/audit.json'),
  }),
  authn: staticSteps('authn', {
    export: (options) => configManagerExportAuthentication(options.realm),
    import: (options) => configManagerImportAuthentication(options.realm),
    reads: readsInRealm('realm-config/authentication.json'),
  }),
  'authz-policies': {
    all: step(
      'authz-policies',
      everythingFileStep(
        'Authz Policy Sets',
        'authz-policies.json',
        (file, options) =>
          configManagerExportAuthzPolicySets(file, false, options.realm)
      )
    ),
  },
  'cookie-domains': staticSteps('cookie-domains', {
    export: () =>
      pullToFolder(
        () => frodo.cloud.env.pullCookieDomainsConfig(),
        'cookie domains'
      ),
    import: () =>
      pushFromFolder(
        (reader) => frodo.cloud.env.pushCookieDomainsConfig(reader),
        'cookie domains'
      ),
    reads: readsPaths('cookie-domains/cookie-domains.json'),
  }),
  cors: staticSteps('cors', {
    export: () => configManagerExportCors(),
    import: () => configManagerImportCors(),
    reads: readsPaths('cors/cors-config.json'),
  }),
  csp: {
    all: step('csp', (options) =>
      configManagerExportCsp(
        existingConfigFile(options.configFolder, 'csp-overrides.json')
      )
    ),
    allStatic: step('csp', {
      export: () => configManagerExportCsp(),
      // both policies, as `push csp` without a name does. Like every other step, it is not told about
      // `--allow-failures`: a policy that fails is the failure of this step, and the one summary of the run
      // names it (told, the step would count as a success and the summary would leave it out)
      import: () => configManagerImportCsp(),
      reads: readsPaths('csp/csp.json'),
    }),
  },
  'custom-nodes': staticSteps('nodes', {
    export: () => configManagerExportCustomNodes(),
    import: () => configManagerImportCustomNodes(),
    reads: readsPaths('custom-nodes/nodes'),
  }),
  'email-provider': staticSteps('email-provider', {
    export: () =>
      pullToFolder(
        () => frodo.idm.config.pullEmailProviderConfig(),
        'email provider configuration'
      ),
    import: () =>
      pushFromFolder(
        (reader) => frodo.idm.config.pushEmailProviderConfig(reader),
        'email provider configuration'
      ),
    reads: readsPaths('email-provider/external.email.json'),
  }),
  'email-templates': staticSteps('email-templates', {
    export: () => configManagerExportEmailTemplates(),
    import: () => configManagerImportEmailTemplates(),
    reads: readsPaths('email-templates'),
  }),
  endpoints: staticSteps('endpoints', {
    export: () => configManagerExportEndpoints(),
    import: () => configManagerImportEndpoints(),
    reads: readsPaths('endpoints'),
  }),
  'idm-authentication': staticSteps('idm-authentication', {
    export: () =>
      pullToFolder(
        () => frodo.idm.config.pullIdmAuthenticationConfig(),
        'IDM authentication configuration'
      ),
    import: () =>
      pushFromFolder(
        (reader) => frodo.idm.config.pushIdmAuthenticationConfig(reader),
        'IDM authentication configuration'
      ),
    reads: readsPaths('idm-authentication-config/authentication.json'),
  }),
  'internal-roles': {
    all: step('internal-roles', () => configManagerExportInternalRoles()),
  },
  journeys: staticSteps('journeys', {
    export: (options) =>
      configManagerExportJourneys(undefined, options.realm, false),
    import: (options) =>
      configManagerImportJourneys(undefined, options.realm, false),
    reads: readsInRealm('journeys'),
  }),
  kba: staticSteps('kba', {
    export: () => pullToFolder(() => frodo.idm.config.pullKbaConfig(), 'KBA'),
    import: () =>
      pushFromFolder((reader) => frodo.idm.config.pushKbaConfig(reader), 'KBA'),
    reads: readsPaths('kba/selfservice.kba.json'),
    ...replacingFile('kba', 'kba/selfservice.kba.json'),
  }),
  locales: staticSteps('locales', {
    export: () => configManagerExportLocales(),
    import: () => configManagerImportLocales(),
    reads: readsPaths('locales'),
  }),
  'managed-objects': staticSteps('managed-objects', {
    // the managed objects of a Cloud tenant are pulled with their custom relationships
    export: () =>
      state.getDeploymentType() === CLOUD_DEPLOYMENT_TYPE_KEY
        ? configManagerExportManagedObjects(undefined, true)
        : configManagerExportManagedObjects(),
    import: () => configManagerImportManagedObjects(),
    reads: readsPaths('managed-objects'),
    preflight: managedReplacementGuard,
    dryRun: previewPushOfAllManagedObjects,
  }),
  'org-privileges': staticSteps('org-privileges', {
    export: (options) =>
      configManagerExportOrgPrivileges(undefined, false, options.realm),
    import: (options) =>
      configManagerImportOrgPrivileges(
        undefined,
        false,
        undefined,
        options.realm
      ),
    reads: readsPaths('org-privileges'),
    preflight: (options) =>
      guardPushOfAllOrgPrivileges({ yes: options.yes }, options.realm),
    dryRun: (options) => previewPushOfAllOrgPrivileges(options.realm),
  }),
  'password-policy': staticSteps('password-policy', {
    export: (options) => configManagerExportPasswordPolicy(options.realm),
    import: (options) => configManagerImportPasswordPolicy(options.realm),
    reads: readsInRealm('password-policy'),
  }),
  'remote-proxies': staticSteps('remote-proxies', {
    // quiet: a tenant without remote proxies is not told so
    export: () => configManagerExportRemoteProxies(undefined, true),
    import: () => configManagerImportRemoteProxies(),
    reads: readsPaths('remote-proxies'),
  }),
  'connector-servers': staticSteps('connector-servers', {
    export: () =>
      pullToFolder(
        () => frodo.idm.config.pullConnectorServersConfig(),
        'connector servers'
      ),
    import: () =>
      pushFromFolder(
        (reader) => frodo.idm.config.pushConnectorServersConfig(reader),
        'connector servers'
      ),
    reads: readsPaths(
      'sync/rcs/provisioner.openicf.connectorinfoprovider.json'
    ),
    ...replacingFile(
      'connectorServers',
      'sync/rcs/provisioner.openicf.connectorinfoprovider.json'
    ),
  }),
  schedules: staticSteps('schedules', {
    export: () => configManagerExportSchedules(),
    import: () => configManagerImportSchedules(),
    reads: readsPaths('schedules'),
  }),
  scripts: staticSteps('scripts', {
    export: (options) => configManagerExportScripts(undefined, options.realm),
    import: (options) => configManagerImportScripts(options.realm),
    reads: readsInRealm('scripts/scripts-config'),
  }),
  secrets: { all: step('secrets', () => configManagerExportSecrets()) },
  'secret-mappings': staticSteps('secretstore-mappings', {
    export: (options) =>
      configManagerExportSecretMappings(undefined, options.realm),
    import: (options) =>
      configManagerImportSecretMappings(undefined, options.realm),
    reads: readsInRealm('secret-mappings'),
  }),
  'service-objects': {
    all: step(
      'service-objects',
      configFileStep(
        'service objects',
        'service-objects.json',
        configManagerExportServiceObjectsFromFile
      )
    ),
  },
  services: staticSteps('services', {
    export: (options) => configManagerExportServices(options.realm),
    import: (options) => configManagerImportServices(undefined, options.realm),
    reads: readsInRealm('services'),
  }),
  'terms-and-conditions': staticSteps('terms-and-conditions', {
    export: () =>
      pullToFolder(
        () => frodo.idm.config.pullTermsAndConditionsConfig(),
        'terms and conditions'
      ),
    import: () => configManagerImportTermsAndConditions(),
    reads: readsPaths('terms-conditions/terms-conditions.json'),
    ...replacingFile('terms', 'terms-conditions/terms-conditions.json'),
  }),
  themes: staticSteps('themes', {
    export: (options) => configManagerExportThemes(options.realm),
    import: (options) => configManagerImportThemes(options.realm),
    reads: readsInRealm('themes'),
  }),
  'ui-config': staticSteps('ui-config', {
    export: () =>
      pullToFolder(
        () => frodo.idm.config.pullUiConfig(),
        'IDM UI configuration'
      ),
    import: () =>
      pushFromFolder(
        (reader) => frodo.idm.config.pushUiConfig(reader),
        'IDM UI configuration'
      ),
    reads: readsPaths('ui/ui-configuration.json'),
  }),
  variables: { all: step('variables', () => configManagerExportVariables()) },
  // CIMD profiles are dynamic configuration for now. The step needs no input: it discovers the profiles of every realm
  // (or of the realm that was given) and says nothing where the deployment or the realm does not offer them.
  // `oauth-cimd-profiles.json` in the config folder is optional.
  'oauth-cimd-profiles': {
    all: step('oauth-cimd-profiles', (options) =>
      configManagerExportCIMDProfiles(
        undefined,
        options.realm,
        true,
        false,
        existingConfigFile(options.configFolder, 'oauth-cimd-profiles.json')
      )
    ),
  },
  // Trusted JWT issuers are dynamic configuration (Ping's promotion FAQ lists them as not promoted). No input is needed:
  // the step discovers the issuers of every realm (or of the realm that was given). `oauth-issuers.json` in the config
  // folder is optional.
  'oauth-issuers': {
    all: step('oauth-issuers', (options) =>
      configManagerExportTrustedJwtIssuers(
        undefined,
        options.realm,
        true,
        false,
        existingConfigFile(options.configFolder, 'oauth-issuers.json')
      )
    ),
  },
  // Software publishers are dynamic configuration too (Ping's promotion FAQ lists them as not promoted). No input is
  // needed: the step discovers the publishers of every realm (or of the realm that was given).
  // `oauth-software-publishers.json` in the config folder is optional.
  'oauth-software-publishers': {
    all: step('oauth-software-publishers', (options) =>
      configManagerExportSoftwarePublishers(
        undefined,
        options.realm,
        true,
        false,
        existingConfigFile(
          options.configFolder,
          'oauth-software-publishers.json'
        )
      )
    ),
  },
  // This type, `agents`, `connector-mappings` and `saml-providers` leave out what an application owns (decision record
  // 0042). The layout of the tree is decided before the first step runs (see runSteps), so their place does not matter
  // for that; the library's order has them late, before the applications, and the recorded replays of `pull all` hand
  // out their recordings in order.
  'connector-definitions': {
    all: step('connectors', (options) =>
      configManagerExportConnectorDefinitions(
        undefined,
        false,
        options.applicationLayout
      )
    ),
    allStatic: step('connectors', {
      export: () => configManagerExportConnectorDefinitions(),
      import: () => configManagerImportConnectors(),
      reads: readsPaths('sync/connectors'),
    }),
  },
  agents: {
    all: step(
      'agents',
      familyFileStep('agents', 'agents.json', (file, options, older) =>
        configManagerExportOAuth2Agents(
          file,
          false,
          options.applicationLayout,
          options.realm,
          undefined,
          'agents',
          older
        )
      )
    ),
  },
  // the clients are pulled after the agents, as `oauth2-agents` did
  'oauth-clients': {
    all: step(
      'oauth-clients',
      familyFileStep(
        'OAuth2 clients',
        'oauth-clients.json',
        (file, options, older) =>
          configManagerExportOAuth2Clients(
            file,
            false,
            options.applicationLayout,
            options.realm,
            undefined,
            older
          )
      )
    ),
  },
  'connector-mappings': {
    all: step('connector-mappings', (options) =>
      configManagerExportMappings(undefined, false, options.applicationLayout)
    ),
    allStatic: step('connector-mappings', {
      export: () => configManagerExportMappings(),
      import: () => configManagerImportMappings(),
      reads: readsPaths('sync/mappings'),
      preflight: mappingsReplacementGuard,
      dryRun: previewPushOfAllMappings,
    }),
  },
  // the step pulls the SAML providers and the circles of trust
  'saml-providers': {
    all: step(
      'saml',
      everythingFileStep('SAML', 'saml.json', (file, options) =>
        configManagerExportSaml(
          file,
          false,
          options.applicationLayout,
          options.realm
        )
      )
    ),
  },
  // The step of the applications writes the marker of a new tree, so it is the last one.
  applications: {
    all: step('apps', (options) =>
      configManagerExportApplications(
        undefined,
        options.realm,
        true,
        false,
        options.applicationLayout
      )
    ),
    last: true,
  },
  // AI agents are dynamic configuration too (they name users and applications of one tenant). No input is needed and no
  // file of the config folder is read: the step discovers the AI agents of every realm (or of the realm that was given)
  // and says nothing where the deployment or the realm does not offer them.
  aiagents: {
    all: step('aiagents', (options) =>
      configManagerExportAiAgents(undefined, options.realm, true, false)
    ),
  },
};

/** The types of the library for which `pull all` has no step of their own, each with the reason. */
export const NOT_IN_PULL_ALL: Record<string, string> = {
  'saml-circles-of-trust':
    'the `saml` step, of the type `saml-providers`, pulls the circles of trust too',
  telemetry: 'only `config pull telemetry` pulls it',
  'iga-workflows': 'only `config pull iga-workflows` pulls it',
};

/**
 * The steps that the library has no type for. Each one takes its place right after the type that `after` names, on the
 * deployment types in `deployments`.
 */
export const OWN_STEPS: (TypeSteps & {
  after: string;
  deployments: Deployment[];
})[] = [
  {
    after: 'audit',
    deployments: ['cloud', 'forgeops'],
    allStatic: step('config-metadata', {
      import: (options) => configManagerImportMetadata(options.metadata),
      when: metadataWasGiven,
    }),
  },
  {
    after: 'password-policy',
    deployments: ['cloud', 'forgeops', 'classic'],
    all: step('raw', rawFileStep()),
  },
];

/**
 * Makes one of the two lists of steps for a deployment type: the types of the library that the deployment type offers,
 * in the order of the library, and the steps of {@link OWN_STEPS}. `pull all` takes the types in the order of a pull
 * (`exportOrder`). The two `all-static` commands take the static types only, in the order of a push (`importOrder`):
 * scripts, for one, come before the steps that refer to them.
 * @param {StepList} list which list
 * @param {string} deploymentType the deployment type
 * @returns {AllStep[]} the steps, in the order in which they run
 * @throws {Error} if a type of the library has no step here and no reason to have none
 */
function stepsOf(list: StepList, deploymentType: Deployment): AllStep[] {
  const types = frodo.config.getSupportedConfigTypes();
  const order = list === 'all' ? 'exportOrder' : 'importOrder';
  const placed: { place: number; step: AllStep }[] = [];
  for (const type of types) {
    if (!type.deployments.includes(deploymentType)) continue;
    if (list === 'allStatic' && !type.isStatic) continue;
    if (list === 'all' && Object.hasOwn(NOT_IN_PULL_ALL, type.key)) continue;
    const steps = TYPE_STEPS[type.key];
    if (!steps?.[list]) {
      throw new Error(
        `There is no step for the configuration type ${type.key} of the library.`
      );
    }
    placed.push({
      place: list === 'all' && steps.last ? Infinity : type[order],
      step: steps[list],
    });
  }
  for (const own of OWN_STEPS) {
    if (!own[list] || !own.deployments.includes(deploymentType)) continue;
    const after = types.find((type) => type.key === own.after);
    placed.push({ place: after[order] + 0.5, step: own[list] });
  }
  return placed.sort((a, b) => a.place - b.place).map((entry) => entry.step);
}

/**
 * One list of steps for each deployment type, made from the types of the library when it is read.
 * @param {StepList} list which list
 * @returns {Record<string, AllStep[]>} the steps by deployment type
 */
const stepsByDeployment = (list: StepList): Record<string, AllStep[]> => ({
  get [CLOUD_DEPLOYMENT_TYPE_KEY]() {
    return stepsOf(list, 'cloud');
  },
  get [FORGEOPS_DEPLOYMENT_TYPE_KEY]() {
    return stepsOf(list, 'forgeops');
  },
  get [CLASSIC_DEPLOYMENT_TYPE_KEY]() {
    return stepsOf(list, 'classic');
  },
});

/** The steps of `config pull all`, by deployment type. */
export const deploymentMapAll = stepsByDeployment('all');

/**
 * The steps of `config pull all-static` (a step with an `export`) and of `config push all-static` (a step with an
 * `import`), by deployment type. Each type of the pull has its import: the two lists of step names are the same for a
 * deployment type, apart from `config-metadata`, which only a push writes and only when it is asked for (`when`). Every
 * import has the paths it reads (`reads`), so that a type whose folder is not in the tree is skipped. The order is the
 * library's order of a push; whether a tenant accepts `connector-mappings` before `managed-objects` (a mapping names
 * managed types) and `authn` before `journeys` was not tried against a tenant.
 */
export const deploymentMapAllStatic = stepsByDeployment('allStatic');

export interface ConfigManagerAllOptions {
  configFolder?: string;
  /**
   * Set by the runner, not by the caller: the config folder does not exist or is not a folder, and the
   * runner has said so once, so the steps that read a file from it skip quietly.
   */
  configFolderUnusable?: boolean;
  realm?: string;
  /**
   * The metadata of the tenant that a push writes to `custom-config.metadata`: the properties the run was given. The
   * `config-metadata` step runs only when there is at least one (see `when` of the step), so that a push without any
   * leaves the metadata of the tenant as it is. A classic deployment has no such step.
   */
  metadata?: object;
  /** Report failed steps but succeed anyway (`--allow-failures`, decision record 0040). */
  allowFailures?: boolean;
  /**
   * `-y, --yes` of a push: go ahead without asking before the managed objects step replaces the `managed` configuration of the
   * tenant and the connector mappings step its `sync` configuration, which deletes the types and the mappings that the folder
   * lacks. Without it the run asks first (see `preflight` of the steps), and refuses when nobody can be asked.
   */
  yes?: boolean;
  /**
   * `-d, --dry-run` of a push: no step sends anything, the run shows the plan of the steps that have one and says that it did not
   * look at the others, and it never asks (`yes` has no effect).
   */
  dryRun?: boolean;
  /**
   * What the tree is and which layout it uses, decided once before the first step runs (set by
   * the runner, not by the caller): the steps that write at the paths of a kind change the tree,
   * so a step that runs later could not tell a new tree from one that these steps made.
   */
  applicationLayout?: ApplicationLayoutDecision;
}

/**
 * Whether a path of the tree is there. A `*` segment stands for any folder of its level, so that
 * `realms/*` is there when the tree has a realm folder with the rest of the path in it. A link on the
 * way that cannot be followed is there: the step that reads the path runs, and fails on the link.
 * @param {string} base the folder to look in
 * @param {string[]} segments the segments of the path that are left
 * @returns {boolean} true if the path is there
 */
function pathIsThere(base: string, segments: string[]): boolean {
  if (segments.length === 0) return true;
  const [first, ...rest] = segments;
  if (first === '*') {
    try {
      return folderNamesOf(base).some((name) =>
        pathIsThere(path.join(base, name), rest)
      );
    } catch {
      // what is there is a file, not a folder (no folder of this level), or a link that cannot be followed
      return isThereOrBrokenLink(path.join(base, first));
    }
  }
  const next = path.join(base, first);
  return isThereOrBrokenLink(next) && pathIsThere(next, rest);
}

/**
 * Works out, before anything is written, what a push of the tree can do: the working directory has to be a
 * folder, a step whose `reads` are not in the tree is skipped with a warning (neither a success nor a
 * failure), and a tree that holds none of them is an error. The step that has no `reads` (the metadata,
 * which the run asked for) is not a reason to go on: it never makes an empty tree a tree.
 * @param {AllStep[]} planned the steps that apply to this run
 * @param {ConfigManagerAllOptions} options what the command was given
 * @returns {AllStep[] | undefined} the steps to run, or undefined after the error was printed
 */
function stepsToPush(
  planned: AllStep[],
  options: ConfigManagerAllOptions
): AllStep[] | undefined {
  const directory = getWorkingDirectory();
  try {
    isThere(directory);
  } catch (error) {
    printMessage(
      `${(error as Error).message} There is nothing to push.`,
      'error'
    );
    return undefined;
  }
  const problem = configFolderProblem(directory);
  if (problem) {
    printMessage(
      `The folder '${directory}' ${
        problem === 'missing' ? 'does not exist' : 'is not a folder'
      }, so there is nothing to push.`,
      'error'
    );
    return undefined;
  }
  const absent = new Map<AllStep, string[]>();
  for (const s of planned) {
    const paths = s.reads?.(options);
    if (paths && !paths.some((p) => pathIsThere(directory, p.split('/')))) {
      absent.set(s, paths);
    }
  }
  const looking = planned.filter((s) => s.reads);
  if (looking.length > 0 && absent.size === looking.length) {
    printMessage(
      `Nothing to push: none of the static configuration folders was found in '${directory}'.`,
      'error'
    );
    return undefined;
  }
  for (const [s, paths] of absent) {
    printMessage(
      `Skipping ${s.name}: '${paths.join("', '")}' not found in '${directory}'.`,
      'warn'
    );
  }
  return planned.filter((s) => !absent.has(s));
}

/**
 * The dry run of a push: no step runs. The steps that have a plan show it (the check of a step that fails counts as failed, as in
 * the push), and one closing block says what became of each of them, names the other steps that a push would run and says plainly
 * that the dry run did not look at those.
 * @param {AllStep[]} planned the steps that apply to this run
 * @param {AllStep[]} toRun the steps that the push would run
 * @param {ConfigManagerAllOptions} options what the command was given
 * @param {OperationRun} run the run of the command
 * @returns {Promise<boolean>} true if the dry run succeeded
 */
async function dryRunOfSteps(
  planned: AllStep[],
  toRun: AllStep[],
  options: ConfigManagerAllOptions,
  run: OperationRun
): Promise<boolean> {
  const looked: string[] = [];
  const said: string[] = [];
  for (const s of planned) {
    if (!s.dryRun) continue;
    const plan = s.dryRun;
    if (!toRun.includes(s)) {
      said.push(
        `The ${s.name} step is skipped (see the warning above): there is no plan to show.`
      );
      continue;
    }
    await run.run(s.name, async () => {
      const shown = await plan(options);
      if (typeof shown === 'string') {
        said.push(`Nothing to show for ${s.name}: ${shown}.`);
        return true;
      }
      looked.push(s.name);
      said.push(
        shown
          ? `Looked at (see above): ${s.name}.`
          : `The check of ${s.name} failed (see above).`
      );
      return shown;
    });
  }
  if (!planned.some((s) => s.dryRun)) {
    said.push('No step of this deployment has a plan to show.');
  }
  const others = toRun.map((s) => s.name).filter((n) => !looked.includes(n));
  printMessage(
    [
      '\nDry run: nothing was sent, by any step.',
      ...said.map((line) => `  ${line}`),
      others.length > 0
        ? `  Not looked at: ${others.join(', ')}. A push would run these steps, and the dry run says nothing about them.`
        : '  A push would run no other step.',
      '  Leave --dry-run out to push.',
    ].join('\n'),
    'info'
  );
  return run.finish();
}

/**
 * Runs every step even after one failed, prints one summary of the failed
 * steps and answers whether the command succeeded (decision record 0040).
 * A push checks the tree before it writes anything (see {@link stepsToPush}), and the steps it skips
 * are not run and not counted.
 * @param {AllStep[]} steps the steps of the deployment
 * @param {ConfigManagerAllOptions} options what the command was given
 * @param {StepOperation} operation the operation to run for the steps
 * @param {boolean} announceOutput say where the files are written (or read from, on import), before the first step
 * and again before the summary of failures (the config folder only says where config files are read from)
 * @returns {Promise<boolean>} true if the command succeeded
 */
async function runSteps(
  steps: AllStep[],
  options: ConfigManagerAllOptions,
  operation: StepOperation = 'export',
  announceOutput: boolean = false
): Promise<boolean> {
  const run = new OperationRun({
    unit: 'step',
    allowFailures: options.allowFailures,
  });
  const exporting = operation === 'export';
  const outputDirectory = announceOutput
    ? path.resolve(getWorkingDirectory())
    : undefined;
  const announce = (message: string) => {
    if (outputDirectory) printMessage(`${message} ${outputDirectory}`, 'info');
  };
  if (exporting) announce('Exporting to');
  // The config folder and the layout of the tree only matter to what a pull writes and reads.
  const stepOptions = exporting
    ? withConfigFolderCheck(steps, withApplicationLayout(steps, options))
    : options;
  // Filter out any steps where the operation is not defined or that do not apply to this run
  const planned = steps.filter(
    (s) => s[operation] && (s.when?.(stepOptions) ?? true)
  );
  let toRun = planned;
  if (!exporting) {
    toRun = stepsToPush(planned, stepOptions);
    if (!toRun) return false;
    announce(options.dryRun ? 'Dry run of the push from' : 'Importing from');
    if (options.dryRun) {
      return dryRunOfSteps(planned, toRun, stepOptions, run);
    }
    // before the first step writes: a refusal leaves the tenant as it was
    let refused = false;
    for (const s of toRun) {
      if (!s.preflight || (await s.preflight(stepOptions))) continue;
      refused = true;
      // a person who said no is not asked again; when nobody can be asked, each step says what it would delete, so that
      // nobody answers for one of them with -y without having seen the others
      if (canPrompt()) break;
    }
    if (refused) return false;
  }
  for (const s of toRun) {
    await run.run(s.name, () => s[operation](stepOptions));
  }
  announce(exporting ? 'Exported to' : 'Imported from');
  return run.finish();
}

/**
 * Say once that the config folder is not there, instead of once per step that reads a file from it. A
 * config folder that does not exist is almost always a mistyped path. The steps that cannot do without
 * their file still skip and still succeed (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md,
 * run them all, then fail if any failed), and the steps that pull everything when their file is not
 * there do so: the one warning names both. They just do not repeat the warning.
 * A folder that exists but lacks a file keeps one warning per missing file for the steps that skip.
 * Only an export reads files from the config folder, so only an export calls this.
 * @param {AllStep[]} steps the steps of the deployment
 * @param {ConfigManagerAllOptions} options what the command was given
 * @returns {ConfigManagerAllOptions} the options for the steps
 */
function withConfigFolderCheck(
  steps: AllStep[],
  options: ConfigManagerAllOptions
): ConfigManagerAllOptions {
  const problem = configFolderProblem(options.configFolder);
  if (!problem) return options;
  const reading = steps
    .flatMap(({ name, export: stepRun }) =>
      stepRun ? [{ name, file: configFileOf(stepRun) }] : []
    )
    .filter(({ file }) => file && !file.optional);
  const namesOf = (everything: boolean): string[] =>
    reading
      .filter(({ file }) => Boolean(file.absentMeansAll) === everything)
      .map(({ name }) => name)
      .sort();
  const skipped = namesOf(false);
  const inFull = namesOf(true);
  const said = [
    ...(skipped.length > 0
      ? [
          `the steps that need a file from it are skipped (${skipped.join(', ')})`,
        ]
      : []),
    ...(inFull.length > 0
      ? [
          `the steps that can pull everything without a file do so (${inFull.join(', ')})`,
        ]
      : []),
  ];
  if (said.length > 0) {
    printMessage(
      `The config folder '${options.configFolder}' ${
        problem === 'missing' ? 'does not exist' : 'is not a folder'
      }, so ${said.join(' and ')}.`,
      'warn'
    );
  }
  return { ...options, configFolderUnusable: true };
}

/**
 * Decide the layout of the tree before any step writes into it, for the steps
 * that need it (the `apps` step). A marker that cannot be read is left
 * for the step to report.
 */
function withApplicationLayout(
  steps: AllStep[],
  options: ConfigManagerAllOptions
): ConfigManagerAllOptions {
  if (!steps.some((s) => s.name === 'apps')) return options;
  try {
    return {
      ...options,
      applicationLayout: decideApplicationLayout(getWorkingDirectory()),
    };
  } catch {
    return options;
  }
}

export async function configManagerExportAllWithConfigFolder(
  options: ConfigManagerAllOptions = {}
): Promise<boolean> {
  try {
    return await runSteps(
      deploymentMapAll[state.getDeploymentType()],
      options,
      'export',
      true
    );
  } catch (error) {
    printError(error, 'Error exporting all in fr-config-manager format');
    return false;
  }
}

export async function configManagerExportAllStatic(
  options: ConfigManagerAllOptions = {}
): Promise<boolean> {
  try {
    return await runSteps(
      deploymentMapAllStatic[state.getDeploymentType()],
      options
    );
  } catch (error) {
    printError(error, 'Error exporting all-static in fr-config-manager format');
    return false;
  }
}

/**
 * Pushes the static configuration of the tree in the working directory to the tenant: the `import` of every step of
 * `deploymentMapAllStatic` for the connected deployment type, in the order of the list. Before the first write it
 * checks the tree (see {@link stepsToPush}): a working directory that is not a folder, or a tree that holds none of the
 * folders of the steps, ends the push with one error and nothing written; a step whose folder is not in the tree is
 * skipped with a warning. Every step that runs is run even after one failed, one summary names the failed ones
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md,
 * run them all, then fail if any failed), and `allowFailures` keeps the result true.
 * @param {ConfigManagerAllOptions} options what the command was given: the realm to push (every realm folder of the
 * tree without one), the metadata of the tenant to write and `allowFailures`
 * @returns {Promise<boolean>} true if the push succeeded: no step failed, or `allowFailures` was given
 */
export async function configManagerImportAllStatic(
  options: ConfigManagerAllOptions = {}
): Promise<boolean> {
  try {
    const steps = deploymentMapAllStatic[state.getDeploymentType()];
    // a deployment without the step has nowhere to write what was given: say so instead of dropping it unseen
    if (
      metadataWasGiven(options) &&
      !steps.some((s) => s.name === 'config-metadata')
    ) {
      printMessage(
        `The metadata that was given (-M, --metadata) is not written: a ${state.getDeploymentType()} deployment has no step that writes it.`,
        'warn'
      );
    }
    return await runSteps(steps, options, 'import', true);
  } catch (error) {
    printError(error, 'Error importing all-static in fr-config-manager format');
    return false;
  }
}
