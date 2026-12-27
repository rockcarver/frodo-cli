import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './admin-csp-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo admin csp');

  program.description('Manage the content security policies.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
