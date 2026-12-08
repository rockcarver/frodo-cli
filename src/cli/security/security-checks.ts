import { FrodoStubCommand } from '../FrodoCommand';
import DescribeCmd from './security-checks-describe.js';
import ListCmd from './security-checks-list.js';
import StatusCmd from './security-checks-status.js';
import ValidateCmd from './security-checks-validate.js';

export default function setup() {
  const program = new FrodoStubCommand('checks').description(
    'Inspect and validate security catalogue definitions (EXPERIMENTAL).'
  );
  program.addCommand(ListCmd().name('list'));
  program.addCommand(DescribeCmd().name('describe'));
  program.addCommand(ValidateCmd().name('validate'));
  program.addCommand(StatusCmd().name('status'));
  return program;
}
