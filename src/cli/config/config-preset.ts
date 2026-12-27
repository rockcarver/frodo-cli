import { FrodoStubCommand } from '../FrodoCommand';
import CheckCmd from './config-preset-check.js';
import DescribeCmd from './config-preset-describe.js';
import ListCmd from './config-preset-list.js';
import ObjectCmd from './config-preset-object.js';
import TypeCmd from './config-preset-type.js';
import ValueCmd from './config-preset-value.js';

export default function setup() {
  const program = new FrodoStubCommand('preset').description(
    'Help to write a preset of config delete and config reset: list and describe presets, list the types, objects and values that one can name, and check a preset file.'
  );
  program.addCommand(ListCmd().name('list'));
  program.addCommand(DescribeCmd().name('describe'));
  program.addCommand(TypeCmd().name('type'));
  program.addCommand(ObjectCmd().name('object'));
  program.addCommand(ValueCmd().name('value'));
  program.addCommand(CheckCmd().name('check'));
  return program;
}
