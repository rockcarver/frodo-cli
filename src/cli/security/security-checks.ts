import { FrodoStubCommand } from '../FrodoCommand';
import DescribeCmd from './security-checks-describe.js';
import ListCmd from './security-checks-list.js';
import StatusCmd from './security-checks-status.js';
import ValidateCmd from './security-checks-validate.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'Inspect and validate security catalogue definitions.';

export default function setup() {
  const program = new FrodoStubCommand('checks')
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'checks'));
  program.addCommand(ListCmd().name('list'));
  program.addCommand(DescribeCmd().name('describe'));
  program.addCommand(ValidateCmd().name('validate'));
  program.addCommand(StatusCmd().name('status'));
  return program;
}
