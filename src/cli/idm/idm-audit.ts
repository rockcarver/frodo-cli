import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './idm-audit-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm audit');

  program.description('Manage the IDM audit configuration.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
