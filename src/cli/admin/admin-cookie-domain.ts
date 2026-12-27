import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './admin-cookie-domain-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo admin cookie-domain');

  program.description('Manage the cookie domains of the tenant.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
