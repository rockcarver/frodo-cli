import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './idm-ui-config-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm ui-config');

  program.description('Manage the configuration of the hosted UI.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
