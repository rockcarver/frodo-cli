import { FrodoStubCommand } from '../FrodoCommand';
import CountCmd from './idm-count.js';
import DeleteCmd from './idm-delete.js';
import EndpointCmd from './idm-endpoint.js';
import ExportCmd from './idm-export.js';
import ImportCmd from './idm-import.js';
import ListCmd from './idm-list.js';
import LocaleCmd from './idm-locale.js';
import RemoteProxy from './idm-remote-proxy.js';
import ScheduleCmd from './idm-schedule.js';
import Schema from './idm-schema.js';
import TermsAndConditionsCmd from './idm-terms-and-conditions.js';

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

  program.addCommand(DeleteCmd().name(`delete`));

  return program;
}
