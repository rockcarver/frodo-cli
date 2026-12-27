import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './idm-access-config-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm access-config');

  program.description('Manage the IDM REST access rules.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
