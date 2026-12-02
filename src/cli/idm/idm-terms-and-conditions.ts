import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './idm-terms-and-conditions-delete.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm terms-and-conditions');

  program.description('Manage the versions of the IDM terms and conditions.');

  program.addCommand(DeleteCmd().name('delete'));

  return program;
}
