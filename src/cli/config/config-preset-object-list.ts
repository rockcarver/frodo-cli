import { frodo } from '@rockcarver/frodo-lib';
import { Option } from 'commander';
import * as s from '../../help/SampleData';
import { getTokens } from '../../ops/AuthenticateOps';
import { PRESET_OBJECT_TYPES } from '../../ops/ConfigDeletePreset';
import { listPresetObjects } from '../../ops/ConfigPresetOps';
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
    'frodo config preset object list',
    [],
    deploymentTypes
  );
  program
    .description(
      'List the objects of one type that a preset can keep, by the names that its keep.objects and require match.'
    )
    .withStability('experimental')
    .addOption(
      new Option(
        '--object-type <object-type>',
        'The type, as config delete and frodo config preset type list name it.'
      )
        .choices([...PRESET_OBJECT_TYPES.realm, ...PRESET_OBJECT_TYPES.tenant])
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
        `  List the journeys that a preset can keep, of every realm:\n` +
        c.command(
          `  $ frodo config preset object list --object-type journeys ${s.connId}\n`
        ) +
        `  Print them as a keep block for one realm:\n` +
        c.command(
          `  $ frodo config preset object list --object-type scripts --json ${s.connId} alpha\n`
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
      const outcome = await listPresetObjects(options.objectType, {
        realm: named,
        asJson: options.json,
      });
      if (!outcome) process.exitCode = 1;
    });
  return program;
}
