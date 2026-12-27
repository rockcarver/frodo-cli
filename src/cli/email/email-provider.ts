import { FrodoStubCommand } from '../FrodoCommand';
import ResetCmd from './email-provider-reset.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo email provider');

  program.description('Manage the email provider configuration.');

  program.addCommand(ResetCmd().name('reset'));

  return program;
}
