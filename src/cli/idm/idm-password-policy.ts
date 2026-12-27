import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './idm-password-policy-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm password-policy');

  program.description('Manage the password policy of a realm.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
