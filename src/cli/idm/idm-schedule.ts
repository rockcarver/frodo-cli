import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './idm-schedule-delete.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo idm schedule');

  program.description('Manage IDM schedules.');

  program.addCommand(DeleteCmd().name('delete'));

  return program;
}
