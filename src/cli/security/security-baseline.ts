import { FrodoStubCommand } from '../FrodoCommand';
import AcceptCmd from './security-baseline-accept.js';
import CreateCmd from './security-baseline-create.js';
import DiffCmd from './security-baseline-diff.js';
import UpdateCmd from './security-baseline-update.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'Create, compare, update, and accept security baselines.';

export default function setup() {
  const program = new FrodoStubCommand('baseline')
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'baseline'));
  program.addCommand(CreateCmd().name('create'));
  program.addCommand(UpdateCmd().name('update'));
  program.addCommand(DiffCmd().name('diff'));
  program.addCommand(AcceptCmd().name('accept'));
  return program;
}
