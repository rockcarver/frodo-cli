import { FrodoStubCommand } from '../FrodoCommand';
import DescribeCmd from './security-check-describe.js';
import ListCmd from './security-check-list.js';
import StatusCmd from './security-check-status.js';
import ValidateCmd from './security-check-validate.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'Inspect and validate security catalogue definitions.';

export default function setup() {
  const program = new FrodoStubCommand('check')
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'check'));
  program.addCommand(ListCmd().name('list'));
  program.addCommand(DescribeCmd().name('describe'));
  program.addCommand(ValidateCmd().name('validate'));
  program.addCommand(StatusCmd().name('status'));
  return program;
}
