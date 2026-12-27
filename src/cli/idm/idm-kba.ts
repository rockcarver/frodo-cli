import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './idm-kba-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm kba');

  program.description('Manage the knowledge-based authentication settings.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
