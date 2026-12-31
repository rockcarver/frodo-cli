import MigrateCmd from '../config-manager/config-manager-migrate/config-manager-migrate';
import PromoteCMD from '../config-manager/config-manager-promote/config-manager-promote';
import PullCmd from '../config-manager/config-manager-pull/config-manager-pull';
import PushCmd from '../config-manager/config-manager-push/config-manager-push';
import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './config-delete.js';
import ExportCmd from './config-export.js';
import ImportCmd from './config-import.js';
import PresetCmd from './config-preset.js';
import ResetCmd from './config-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('config')
    .withAlias('config-manager', 'transition')
    .description(
      'Manage configuration: export and import it as JSON, pull, push, migrate and promote it as one file per object for CI/CD pipelines (format compatible with fr-config-manager), delete it, or reset the settings to their default.'
    );

  program.addCommand(DeleteCmd().name('delete'));
  program.addCommand(ExportCmd().name('export'));
  program.addCommand(ImportCmd().name('import'));
  // presets help to write what `config delete` leaves alone, and are not
  // announced yet
  program.addCommand(PresetCmd().name('preset'), { hidden: true });

  program.addCommand(PullCmd().name('pull'));
  program.addCommand(PushCmd().name('push'));
  program.addCommand(MigrateCmd().name('migrate'));
  program.addCommand(PromoteCMD().name('promote'));
  program.addCommand(ResetCmd().name('reset'));

  return program;
}
