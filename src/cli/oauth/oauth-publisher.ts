import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './oauth-publisher-delete.js';
import ExportCmd from './oauth-publisher-export.js';
import ImportCmd from './oauth-publisher-import.js';
import ListCmd from './oauth-publisher-list.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo oauth publisher');

  program.description('Manage OAuth2 software publishers.');

  program.addCommand(DeleteCmd().name('delete'));

  program.addCommand(ExportCmd().name('export'));

  program.addCommand(ImportCmd().name('import'));

  program.addCommand(ListCmd().name('list'));

  return program;
}
