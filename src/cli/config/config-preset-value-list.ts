import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { PRESET_VALUE_TYPES } from '../../ops/ConfigDeletePreset';
import { listPresetValues } from '../../ops/ConfigPresetOps';
import c from '../../utils/terminal/ColorTheme';
import { FrodoCommand } from '../FrodoCommand';

const {
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
  CLASSIC_DEPLOYMENT_TYPE_KEY,
  DEFAULT_REALM_KEY,
} = frodo.utils.constants;

const deploymentTypes = [
  CLOUD_DEPLOYMENT_TYPE_KEY,
  FORGEOPS_DEPLOYMENT_TYPE_KEY,
  CLASSIC_DEPLOYMENT_TYPE_KEY,
];

export default function setup() {
  const program = new FrodoCommand(
    'frodo config preset value list',
    [],
    deploymentTypes
  );
  program
    .description(
      'List the key paths of one settings type that a preset can keep on a reset, with what the tenant holds there (secrets masked).'
    )
    .withStability('experimental')
    .addOption(
      new Option(
        '--setting <setting>',
        'The settings type, as config delete and frodo config preset type list name it.'
      )
        .choices([...PRESET_VALUE_TYPES])
        .makeOptionMandatory()
    )
    .addOption(
      new Option(
        '--json',
        'Output in JSON format: the keep block to paste into a preset.'
      )
    )
    .addHelpText(
      'after',
      `Without a realm every realm of the tenant but the root realm is listed; a type of the tenant takes no realm. The names come from the reads that a delete matches with.\n\n` +
        `Usage Examples:\n` +
        `  List the key paths of the UI configuration with their values:\n` +
        c.command(
          `  $ frodo config preset value list --setting ui-config ${s.connId}\n`
        ) +
        `  Print those of the authentication settings of one realm as a keep block:\n` +
        c.command(
          `  $ frodo config preset value list --setting authn --json ${s.connId} alpha\n`
        )
    )
    .action(async (host, realm, user, password, options, command) => {
      command.handleDefaultArgsAndOpts(
        host,
        realm,
        user,
        password,
        options,
        command
      );
      if (!(await getTokens(false, true, deploymentTypes))) {
        process.exitCode = 1;
        return;
      }
      const named =
        realm && realm !== DEFAULT_REALM_KEY ? (realm as string) : undefined;
      const outcome = await listPresetValues(options.setting, {
        realm: named,
        asJson: options.json,
      });
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
