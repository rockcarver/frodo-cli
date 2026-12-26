import { FrodoCommand, FrodoStubCommand } from '../../FrodoCommand';
import AccessConfig from './config-manager-push-access-config';
import Agents from './config-manager-push-agents';
import AiAgents from './config-manager-push-aiagents';
import AllStatic from './config-manager-push-all-static';
import Applications from './config-manager-push-applications';
import Audit from './config-manager-push-audit';
import Authentication from './config-manager-push-authentication';
import AuthzPolicies from './config-manager-push-authz-policies';
import Metadata from './config-manager-push-config-metadata';
import ConnectorDefinitions from './config-manager-push-connector-definitions';
import ConnectorMappings from './config-manager-push-connector-mappings';
import CookieDomains from './config-manager-push-cookie-domains';
import Cors from './config-manager-push-cors';
import CSP from './config-manager-push-csp';
import CustomNodes from './config-manager-push-custom-nodes';
import EmailProvider from './config-manager-push-email-provider';
import EmailTemplates from './config-manager-push-email-templates';
import Endpoints from './config-manager-push-endpoints';
import IdmAuthentication from './config-manager-push-idm-authentication';
import IgaWorkflows from './config-manager-push-iga-workflows';
import InternalRoles from './config-manager-push-internal-roles';
import Journeys from './config-manager-push-journeys';
import Kba from './config-manager-push-kba';
import Locales from './config-manager-push-locales';
import ManagedObjects from './config-manager-push-managed-objects';
import OauthCimdProfiles from './config-manager-push-oauth-cimd-profiles';
import OauthClients from './config-manager-push-oauth-clients';
import OauthIssuers from './config-manager-push-oauth-issuers';
import OauthSoftwarePublishers from './config-manager-push-oauth-software-publishers';
import OAuth2Agents from './config-manager-push-oauth2-agents';
import OrgPrivileges from './config-manager-push-org-privileges';
import PasswordPolicy from './config-manager-push-password-policy';
import Raw from './config-manager-push-raw';
import RemoteProxies from './config-manager-push-remote-proxies';
import RemoteServers from './config-manager-push-remote-servers';
import Restart from './config-manager-push-restart';
import Saml from './config-manager-push-saml';
import Schedules from './config-manager-push-schedules';
import Scripts from './config-manager-push-scripts';
import SecretMappings from './config-manager-push-secret-mappings';
import Secrets from './config-manager-push-secrets';
import ServiceObjects from './config-manager-push-service-objects';
import Services from './config-manager-push-services';
import Telemetry from './config-manager-push-telemetry';
import TermsAndConditions from './config-manager-push-terms-and-conditions';
import Themes from './config-manager-push-themes';
import UiConfig from './config-manager-push-ui-config';
import Variables from './config-manager-push-variables';

export default function setup() {
  const program = new FrodoStubCommand('push')
    .withStability('experimental')
    .summary(
      'Import configuration optimized for CI/CD pipelines (format compatible with fr-config-manager).'
    )
    .description(
      'Import configuration optimized for CI/CD pipelines (format compatible with fr-config-manager).\n\nA ${NAME} placeholder inside a string of a file is filled as the content of that string: a value that is escaped as JSON escapes it (`ab\\"cd`, `line1\\nline2`) is read as escaped, as the imports read it, and any other value is taken as it is. `config-metadata`, `oauth-clients`, `raw` and the OAuth2 client files of `oauth2-agents` put a value into the text of the file, where it has to be escaped.'
    );
  program.addCommand(Themes().name('themes'));
  program.addCommand(TermsAndConditions().name('terms-and-conditions'));
  program.addCommand(PasswordPolicy().name('password-policy'));
  program.addCommand(Locales().name('locales'));
  program.addCommand(EmailProvider().name('email-provider'));
  program.addCommand(Endpoints().name('endpoints'));
  program.addCommand(Kba().name('kba'));
  program.addCommand(InternalRoles().name('internal-roles'));
  program.addCommand(IgaWorkflows().name('iga-workflows'));
  program.addCommand(IdmAuthentication().name('idm-authentication'));
  program.addCommand(EmailTemplates().name('email-templates'));
  program.addCommand(Schedules().name('schedules'));
  program.addCommand(OrgPrivileges().name('org-privileges'));
  program.addCommand(OAuth2Agents().name('oauth2-agents'));
  program.addCommand(OauthClients().name('oauth-clients'));
  program.addCommand(Agents().name('agents'));
  program.addCommand(AiAgents().name('aiagents'));
  program.addCommand(ManagedObjects().name('managed-objects'));
  program.addCommand(AccessConfig().name('access-config'));
  program.addCommand(
    Applications().name('apps').withAlias('applications', 'transition')
  );
  program.addCommand(Audit().name('audit'));
  program.addCommand(Metadata().name('config-metadata'));
  program.addCommand(CookieDomains().name('cookie-domains'));
  program.addCommand(ServiceObjects().name('service-objects'));
  program.addCommand(Telemetry().name('telemetry'));
  program.addCommand(UiConfig().name('ui-config'));
  program.addCommand(
    Authentication().name('authn').withAlias('authentication', 'transition')
  );
  program.addCommand(
    ConnectorDefinitions()
      .name('connectors')
      .withAlias('connector-definitions', 'transition')
  );
  program.addCommand(ConnectorMappings().name('connector-mappings'));
  program.addCommand(Cors().name('cors'));
  program.addCommand(OauthCimdProfiles().name('oauth-cimd-profiles'));
  program.addCommand(OauthIssuers().name('oauth-issuers'));
  program.addCommand(
    OauthSoftwarePublishers().name('oauth-software-publishers')
  );
  program.addCommand(RemoteProxies().name('remote-proxies'));
  program.addCommand(
    RemoteServers()
      .name('connector-servers')
      .withAlias('remote-servers', 'transition')
  );
  program.addCommand(
    SecretMappings()
      .name('secretstore-mappings')
      .withAlias('secret-mappings', 'transition')
  );
  program.addCommand(
    CustomNodes().name('nodes').withAlias('custom-nodes', 'transition')
  );
  program.addCommand(CSP().name('csp'));
  program.addCommand(Restart().name('restart'));
  program.addCommand(Journeys().name('journeys'));
  program.addCommand(Variables().name('variables'));
  program.addCommand(Raw().name('raw'));
  program.addCommand(Secrets().name('secrets'));
  program.addCommand(Services().name('services'));
  program.addCommand(AuthzPolicies().name('authz-policies'));
  program.addCommand(Saml().name('saml'));
  program.addCommand(Scripts().name('scripts'));
  program.addCommand(AllStatic().name('all-static'));

  // A pipeline hands its values to a push as environment variables (the
  // convention of fr-config-manager): every push command lets a ${NAME}
  // placeholder of its files fall back to the process environment, after -E/--env
  // and --env-file (frodo-lib#1109). The pull commands and every other command
  // family keep it off.
  for (const command of program.commands) {
    if (command instanceof FrodoCommand) {
      command.fillsPlaceholdersFromProcessEnvironment();
    }
  }

  return program;
}
