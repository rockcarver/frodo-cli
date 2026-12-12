import { frodo } from '@rockcarver/frodo-lib';
import { FrodoStubCommand } from '../FrodoCommand';
import EventCmd from './event/iga-event';
import ScopeCmd from './scope/iga-scope';
import WorkflowCmd from './workflow/iga-workflow';

export default function setup() {
  const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

  const program = new FrodoStubCommand('iga', [
    CLOUD_DEPLOYMENT_TYPE_KEY,
  ]).description('Manage IGA configuration.');

  program.addCommand(EventCmd().name('event').showHelpAfterError());
  program.addCommand(ScopeCmd().name('scope').showHelpAfterError());
  program.addCommand(WorkflowCmd().name('workflow').showHelpAfterError());

  program.showHelpAfterError();
  return program;
}
