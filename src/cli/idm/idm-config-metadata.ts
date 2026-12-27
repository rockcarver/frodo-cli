import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './idm-config-metadata-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm config-metadata');

  program.description('Manage the configuration metadata.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
