import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './idm-locale-delete.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm locale');

  program.description('Manage IDM UI locales.');

  program.addCommand(DeleteCmd().name('delete'));

  return program;
}
