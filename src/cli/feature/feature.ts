import { frodo } from '@rockcarver/frodo-lib';
import { FrodoStubCommand } from '../FrodoCommand';
import DescribeCmd from './feature-describe';
import InstallCmd from './feature-install';
import ListCmd from './feature-list';
import UninstallCmd from './feature-uninstall';
import ValidateCmd from './feature-validate';

export default function setup() {
  const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

  const program = new FrodoStubCommand('feature', [CLOUD_DEPLOYMENT_TYPE_KEY]);

  program.description(
    'Manage features of IDM and of the environment (e.g. groups, aiagent, remote-mcp).'
  );

  program.addCommand(ListCmd().name('list'));

  program.addCommand(DescribeCmd().name('describe'));

  program.addCommand(ValidateCmd().name('validate'));

  program.addCommand(InstallCmd().name('install'));

  program.addCommand(UninstallCmd().name('uninstall'));

  return program;
}
