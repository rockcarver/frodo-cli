import { FrodoStubCommand, isFullHelpRequested } from '../FrodoCommand';
import BaselineCmd from './security-baseline.js';
import CheckCmd from './security-check.js';
import DescribeCmd from './security-describe.js';
import JournalCmd from './security-journal.js';
import MitigateCmd from './security-mitigate.js';
import ProfileCmd from './security-profile.js';
import RevertCmd from './security-revert.js';
import ScanCmd from './security-scan.js';
import {
  SECURITY_WORKFLOW_HELP,
  securityDescription,
} from './SecurityWorkflowHelp.js';

const DESCRIPTION = 'Inspect security posture.';

/**
 * The five steps, at every level. A group's help ends without a line break, so two are needed to leave a blank
 * line; at `-hhh` the environment variables end in a blank line already, and none is needed.
 */
function workflowHelp(): string {
  return `${isFullHelpRequested() ? '' : '\n\n'}${SECURITY_WORKFLOW_HELP}`;
}

export default function setup() {
  const program = new FrodoStubCommand('security')
    .summary(DESCRIPTION)
    .description(securityDescription(DESCRIPTION, 'security'))
    .withStability('experimental')
    .addHelpText('after', workflowHelp);
  program.addCommand(ScanCmd().name('scan'));
  program.addCommand(DescribeCmd().name('describe'));
  program.addCommand(MitigateCmd().name('mitigate'));
  program.addCommand(RevertCmd().name('revert'));
  program.addCommand(JournalCmd().name('journal'));
  program.addCommand(BaselineCmd().name('baseline'));
  program.addCommand(CheckCmd().name('check'));
  program.addCommand(ProfileCmd().name('profile'));
  return program;
}
