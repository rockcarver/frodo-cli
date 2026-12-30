import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './idm-org-privilege-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm org-privilege');

  program.description('Manage the organization privileges of a realm.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
