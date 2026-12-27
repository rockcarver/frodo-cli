import { FrodoStubCommand } from '../FrodoCommand';
import AccessConfigCmd from './idm-access-config.js';
import AuditCmd from './idm-audit.js';
import AuthenticationCmd from './idm-authentication.js';
import ConfigMetadataCmd from './idm-config-metadata.js';
import CountCmd from './idm-count.js';
import DeleteCmd from './idm-delete.js';
import EndpointCmd from './idm-endpoint.js';
import ExportCmd from './idm-export.js';
import ImportCmd from './idm-import.js';
import KbaCmd from './idm-kba.js';
import ListCmd from './idm-list.js';
import LocaleCmd from './idm-locale.js';
import OrgPrivilegeCmd from './idm-org-privilege.js';
import PasswordPolicyCmd from './idm-password-policy.js';
import RemoteProxy from './idm-remote-proxy.js';
import ScheduleCmd from './idm-schedule.js';
import Schema from './idm-schema.js';
import TermsAndConditionsCmd from './idm-terms-and-conditions.js';
import UiConfigCmd from './idm-ui-config.js';

export default function setup() {
  const program = new FrodoStubCommand('idm').description(
    'Manage IDM configuration.'
  );

  program.addCommand(ListCmd().name('list'));

  program.addCommand(ExportCmd().name('export'));

  program.addCommand(ImportCmd().name('import'));

  program.addCommand(CountCmd().name('count'));

  program.addCommand(Schema().name('schema'));

  program.addCommand(RemoteProxy().name('remote-proxy'));

  program.addCommand(LocaleCmd().name('locale'));

  program.addCommand(ScheduleCmd().name('schedule'));

  program.addCommand(EndpointCmd().name('endpoint'));

  program.addCommand(TermsAndConditionsCmd().name('terms-and-conditions'));

  // the settings types that IDM holds once, which are reset and never deleted
  program.addCommand(AccessConfigCmd().name('access-config'));

  program.addCommand(AuditCmd().name('audit'));

  program.addCommand(AuthenticationCmd().name('authentication'));

  program.addCommand(ConfigMetadataCmd().name('config-metadata'));

  program.addCommand(KbaCmd().name('kba'));

  program.addCommand(OrgPrivilegeCmd().name('org-privilege'));

  program.addCommand(PasswordPolicyCmd().name('password-policy'));

  program.addCommand(UiConfigCmd().name('ui-config'));

  program.addCommand(DeleteCmd().name(`delete`));

  return program;
}
