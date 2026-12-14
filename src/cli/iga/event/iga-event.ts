import { FrodoStubCommand } from '../../FrodoCommand';
import DeleteCmd from './iga-event-delete.js';
import DescribeCmd from './iga-event-describe.js';
import ExportCmd from './iga-event-export.js';
import ImportCmd from './iga-event-import.js';
import ListCmd from './iga-event-list.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo iga event');

  program.description('Manage events.');

  program.addCommand(DeleteCmd().name('delete').description('Delete events.'));

  program.addCommand(
    DescribeCmd().name('describe').description('Describe an event.')
  );

  program.addCommand(ExportCmd().name('export').description('Export events.'));

  program.addCommand(ImportCmd().name('import').description('Import events.'));

  program.addCommand(ListCmd().name('list').description('List events.'));

  return program;
}
