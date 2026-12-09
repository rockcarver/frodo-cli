import { FrodoStubCommand } from '../FrodoCommand';
import BaselineCmd from './security-baseline.js';
import ChecksCmd from './security-checks.js';
import DescribeCmd from './security-describe.js';
import ScanCmd from './security-scan.js';

export default function setup() {
  const program = new FrodoStubCommand('security')
    .description('Inspect security posture.')
    .withStability('experimental');
  program.addCommand(ScanCmd().name('scan'));
  program.addCommand(DescribeCmd().name('describe'));
  program.addCommand(BaselineCmd().name('baseline'));
  program.addCommand(ChecksCmd().name('checks'));
  return program;
}
