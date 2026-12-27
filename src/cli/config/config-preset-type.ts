import { FrodoStubCommand } from '../FrodoCommand';
import ListCmd from './config-preset-type-list.js';

export default function setup() {
  const program = new FrodoStubCommand('type').description(
    'List the types that a preset names.'
  );
  program.addCommand(ListCmd().name('list'));
  return program;
}
