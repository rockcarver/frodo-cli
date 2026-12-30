import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './idm-authentication-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm authentication');

  program.description('Manage the IDM authentication configuration.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
