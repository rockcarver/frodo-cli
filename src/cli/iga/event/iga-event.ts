import { FrodoStubCommand } from '../../FrodoCommand';
import DeleteCmd from './iga-event-delete.js';
import DescribeCmd from './iga-event-describe.js';
import ExportCmd from './iga-event-export.js';
import ImportCmd from './iga-event-import.js';
import ListCmd from './iga-event-list.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo iga event');

  program.description('Manage events.');

  program.addCommand(DeleteCmd().name('delete').description('Delete event.'));

  program.addCommand(
    DescribeCmd().name('describe').description('Describe event.')
  );

  program.addCommand(ExportCmd().name('export').description('Export event.'));

  program.addCommand(ImportCmd().name('import').description('Import event.'));

  program.addCommand(ListCmd().name('list').description('List event.'));

  return program;
}
