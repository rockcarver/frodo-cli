import { FrodoStubCommand } from '../FrodoCommand';
import DeleteCmd from './log-exporter-delete.js';

export default function setup() {
  const program = new FrodoStubCommand('frodo log exporter');

  program.description(
    'Manage the telemetry exporters (OTLP and Splunk) of the tenant.'
  );

  program.addCommand(DeleteCmd().name('delete'));

  return program;
}
