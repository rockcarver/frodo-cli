import { FrodoStubCommand } from '../FrodoCommand';
import ListCmd from './config-preset-object-list.js';

export default function setup() {
  const program = new FrodoStubCommand('object').description(
    'List the objects that a preset can keep.'
  );
  program.addCommand(ListCmd().name('list'));
  return program;
}
