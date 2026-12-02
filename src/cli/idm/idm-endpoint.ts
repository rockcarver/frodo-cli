import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './idm-endpoint-delete.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm endpoint');

  program.description('Manage custom IDM endpoints.');

  program.addCommand(DeleteCmd().name('delete'));

  return program;
}
