import { FrodoStubCommand } from '../FrodoCommand';
import ListCmd from './config-preset-value-list.js';

export default function setup() {
  const program = new FrodoStubCommand('value').description(
    'List the values of settings that a preset can keep on a reset.'
  );
  program.addCommand(ListCmd().name('list'));
  return program;
}
