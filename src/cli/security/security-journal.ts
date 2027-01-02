import { FrodoStubCommand } from '../FrodoCommand';
import ListCmd from './security-journal-list.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'Inspect the journal of security changes.';

export default function setup() {
  const program = new FrodoStubCommand('journal')
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'journal'));
  program.addCommand(ListCmd().name('list'));
  return program;
}
