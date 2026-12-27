import { frodo } from '@rockcarver/frodo-lib';
import { ESV_PLACEHOLDER_RECOVERY_DOC } from '../../utils/advice/EsvPlaceholderHint';
import { FrodoStubCommand } from '../FrodoCommand';
import ApplyCmd from './esv-apply.js';
import SecretCmd from './esv-secret.js';
import VariableCmd from './esv-variable.js';

export default function setup() {
  const { CLOUD_DEPLOYMENT_TYPE_KEY } = frodo.utils.constants;

  const program = new FrodoStubCommand('esv', [CLOUD_DEPLOYMENT_TYPE_KEY])
    .summary('Manage environment secrets and variables (ESVs).')
    .description(
      `Manage environment secrets and variables (ESVs).\n\nA script that names an ESV placeholder (\`&{esv.<name>}\`) of an ESV that does not exist can stop AM from starting: see ${ESV_PLACEHOLDER_RECOVERY_DOC}`
    );

  program.addCommand(ApplyCmd().name('apply'));

  program.addCommand(SecretCmd().name('secret'));

  program.addCommand(VariableCmd().name('variable'));

  return program;
}
