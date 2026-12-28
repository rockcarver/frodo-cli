import { FrodoStubCommand } from '../../FrodoCommand';
import AccessConfig from './config-manager-pull-access-config';
import Agents from './config-manager-pull-agents';
import AiAgents from './config-manager-pull-aiagents';
import All from './config-manager-pull-all';
import AllStatic from './config-manager-pull-all-static';
import Applications from './config-manager-pull-applications';
import Audit from './config-manager-pull-audit';
import Authentication from './config-manager-pull-authentication';
import AuthzPolicies from './config-manager-pull-authz-policies';
import Metadata from './config-manager-pull-config-metadata';
import ConnectorDefinitions from './config-manager-pull-connector-definitions';
import ConnectorMappings from './config-manager-pull-connector-mappings';
import CookieDomains from './config-manager-pull-cookie-domains';
import CORS from './config-manager-pull-cors';
import CSP from './config-manager-pull-csp';
import CustomNodes from './config-manager-pull-custom-nodes';
import EmailProvider from './config-manager-pull-email-provider';
import EmailTemplates from './config-manager-pull-email-templates';
import Endpoints from './config-manager-pull-endpoints';
import IdmAuthentication from './config-manager-pull-idm-authentication';
import IgaWorkflows from './config-manager-pull-iga-workflows';
import InternalRoles from './config-manager-pull-internal-roles';
import Journeys from './config-manager-pull-journeys';
import Kba from './config-manager-pull-kba';
import Locales from './config-manager-pull-locales';
import ManagedObjects from './config-manager-pull-managed-objects';
import OauthCimdProfiles from './config-manager-pull-oauth-cimd-profiles';
import OauthClients from './config-manager-pull-oauth-clients';
import OauthIssuers from './config-manager-pull-oauth-issuers';
import OauthSoftwarePublishers from './config-manager-pull-oauth-software-publishers';
import Oauth2Agents from './config-manager-pull-oauth2-agents';
import OrgPrivileges from './config-manager-pull-org-privileges';
import PasswordPolicy from './config-manager-pull-password-policy';
import Raw from './config-manager-pull-raw';
import RemoteProxies from './config-manager-pull-remote-proxies';
import RemoteServers from './config-manager-pull-remote-servers';
import Saml from './config-manager-pull-saml';
import Schedules from './config-manager-pull-schedules';
import Scripts from './config-manager-pull-scripts';
import SecretMappings from './config-manager-pull-secret-mappings';
import Secrets from './config-manager-pull-secrets';
import ServiceObjects from './config-manager-pull-service-objects';
import Services from './config-manager-pull-services';
import Telemetry from './config-manager-pull-telemetry';
import Terms from './config-manager-pull-terms-and-conditions';
import Themes from './config-manager-pull-themes';
import UiConfig from './config-manager-pull-ui-config';
import Variables from './config-manager-pull-variables';

export default function setup() {
  const program = new FrodoStubCommand('frodo config pull')
    .withStability('experimental')
    .summary(
      'Export configuration optimized for CI/CD pipelines (format compatible with fr-config-manager).'
    )
    .description(
      'Export configuration optimized for CI/CD pipelines (format compatible with fr-config-manager).\n\nWhere an object holds a secret that the tenant answers in the clear, its file holds a variable, ${TYPE_REALM_OBJECT_MEMBER}, in its place and a warning names it; a push fills it from the variable of that name. The variable of the client secret of an OAuth2 client is ${APP_<REALM>_<CLIENT ID>_CLIENT_SECRET}, that of its key set ${APP_<REALM>_<CLIENT ID>_JWKSET}. `pull raw` does the same, with variables ${RAW_...}.'
    );

  program.addCommand(All().name('all'));
  program.addCommand(AllStatic().name('all-static'));
  program.addCommand(AccessConfig().name('access-config'));
  program.addCommand(Agents().name('agents'));
  program.addCommand(AiAgents().name('aiagents'));
  program.addCommand(
    Applications().name('apps').withAlias('applications', 'transition')
  );
  program.addCommand(Audit().name('audit'));
  program.addCommand(
    Authentication().name('authn').withAlias('authentication', 'transition')
  );
  program.addCommand(AuthzPolicies().name('authz-policies'));
  program.addCommand(OauthCimdProfiles().name('oauth-cimd-profiles'));
  program.addCommand(OauthClients().name('oauth-clients'));
  program.addCommand(
    ConnectorDefinitions()
      .name('connectors')
      .withAlias('connector-definitions', 'transition')
  );
  program.addCommand(ConnectorMappings().name('connector-mappings'));
  program.addCommand(CookieDomains().name('cookie-domains'));
  program.addCommand(CORS().name('cors'));
  program.addCommand(CSP().name('csp'));
  program.addCommand(
    CustomNodes().name('nodes').withAlias('custom-nodes', 'transition')
  );
  program.addCommand(EmailProvider().name('email-provider'));
  program.addCommand(EmailTemplates().name('email-templates'));
  program.addCommand(Endpoints().name('endpoints'));
  program.addCommand(IdmAuthentication().name('idm-authentication'));
  program.addCommand(InternalRoles().name('internal-roles'));
  program.addCommand(Journeys().name('journeys'));
  program.addCommand(Kba().name('kba'));
  program.addCommand(Locales().name('locales'));
  program.addCommand(ManagedObjects().name('managed-objects'));
  program.addCommand(Metadata().name('config-metadata'));
  program.addCommand(Oauth2Agents().name('oauth2-agents'));
  program.addCommand(OrgPrivileges().name('org-privileges'));
  program.addCommand(PasswordPolicy().name('password-policy'));
  program.addCommand(Raw().name('raw'));
  program.addCommand(RemoteProxies().name('remote-proxies'));
  program.addCommand(
    RemoteServers()
      .name('connector-servers')
      .withAlias('remote-servers', 'transition')
  );
  program.addCommand(Schedules().name('schedules'));
  program.addCommand(Saml().name('saml'));
  program.addCommand(Scripts().name('scripts'));
  program.addCommand(Secrets().name('secrets'));
  program.addCommand(
    SecretMappings()
      .name('secretstore-mappings')
      .withAlias('secret-mappings', 'transition')
  );
  program.addCommand(ServiceObjects().name('service-objects'));
  program.addCommand(Services().name('services'));
  program.addCommand(Themes().name('themes'));
  program.addCommand(Telemetry().name('telemetry'));
  program.addCommand(Terms().name('terms-and-conditions'));
  program.addCommand(OauthIssuers().name('oauth-issuers'));
  program.addCommand(
    OauthSoftwarePublishers().name('oauth-software-publishers')
  );
  program.addCommand(UiConfig().name('ui-config'));
  program.addCommand(Variables().name('variables'));
  program.addCommand(IgaWorkflows().name('iga-workflows'));

  return program;
}
