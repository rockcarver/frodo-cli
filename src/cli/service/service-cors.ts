import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './service-cors-delete.js';
import ResetCmd from './service-cors-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo service cors');

  program.description(
    'Manage the CORS configurations of the global CORS service.'
  );

  program.addCommand(DeleteCmd().name('delete'));

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
