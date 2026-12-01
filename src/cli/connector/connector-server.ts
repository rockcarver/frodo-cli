import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './connector-server-delete';

export default function setup() {
  const program = new FrodoStubCommand('frodo connector server');

  program.description('Manage IDM connector servers.');

  program.addCommand(DeleteCmd().name('delete'));

  return program;
}
