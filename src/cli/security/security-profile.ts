import { FrodoStubCommand } from '../FrodoCommand';
import DescribeCmd from './security-profile-describe.js';
import ListCmd from './security-profile-list.js';
import { securityDescription } from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'List and describe security profiles.';

export default function setup() {
  const program = new FrodoStubCommand('profile')
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'profile'));
  program.addCommand(ListCmd().name('list'));
  program.addCommand(DescribeCmd().name('describe'));
  return program;
}
