import { FrodoStubCommand } from '../FrodoCommand';
import ProviderCmd from './email-provider';
import TemplateCmd from './email-template';

export default function setup() {
  const program = new FrodoStubCommand('email').description(
    'Manage email templates and configuration.'
  );

  program.addCommand(TemplateCmd().name('template').showHelpAfterError());

  program.addCommand(ProviderCmd().name('provider').showHelpAfterError());

  program.showHelpAfterError();
  return program;
}
