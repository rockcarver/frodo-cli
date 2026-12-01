import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './oauth-publisher-delete.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo oauth publisher');

  program.description('Manage OAuth2 software publishers.');

  program.addCommand(DeleteCmd().name('delete'));

  return program;
}
