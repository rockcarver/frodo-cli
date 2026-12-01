import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './service-cors-delete.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo service cors');

  program.description(
    'Manage the CORS configurations of the global CORS service.'
  );

  program.addCommand(DeleteCmd().name('delete'));

  return program;
}
