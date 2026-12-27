import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { Command } from 'commander';

/**
 * A dry run of `frodo iga event delete` deletes nothing, all the way down to the
 * library: the command, the operations and the bulk delete guard are the real
 * ones, and only the library facade, the login, the console and the terminal
 * are stubs, so the test can count the calls that would reach the tenant. (The
 * command alone is covered by IgaEventDeleteCommand.test.js and the operations
 * alone by IgaEventOps.test.js: a gap between the two, which is where
 * `-a -d` once deleted every event, is closed here.) The rule is the one of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md
 * (a command that can delete more than the one object it names asks first, and
 * a dry run shows what would be deleted).
 */

class FrodoError extends Error {
  constructor(message, originalErrors) {
    super(message);
    this.originalErrors = originalErrors;
  }
}
const eventApi = {
  importEvents: jest.fn(),
  readEvent: jest.fn(),
  readEventByName: jest.fn(),
  readEvents: jest.fn(),
  exportEvent: jest.fn(),
  exportEventByName: jest.fn(),
  exportEvents: jest.fn(),
  deleteEvent: jest.fn(),
  deleteEventByName: jest.fn(),
  deleteEvents: jest.fn(),
};
const utils = {
  getTypedFilename: jest.fn((name, type) => `${name}.${type}.json`),
  saveJsonToFile: jest.fn(),
  getFilePath: jest.fn((file) => file),
  getWorkingDirectory: jest.fn(),
  readJsonFile: jest.fn(),
  constants: { CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud' },
};
jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { utils, cloud: { iga: { event: eventApi } } },
  FrodoError,
  state: {
    getIsIGA: () => true,
    getHost: () => 'https://openam-matrix.example.com/am',
    getRealm: () => 'alpha',
  },
}));

const printMessage = jest.fn();
const makeTable = () => ({ push() {}, toString: () => '' });
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  buildConditionFilterTreeOutput: jest.fn(),
  createKeyValueTable: jest.fn(makeTable),
  createProgressIndicator: jest.fn(() => 'indicator'),
  createTable: jest.fn(makeTable),
  getTableRowsFromArray: jest.fn(),
  printError: jest.fn(),
  printMessage,
  stopProgressIndicator: jest.fn(),
  updateProgressIndicator: jest.fn(),
  verboseMessage: jest.fn(),
}));
jest.unstable_mockModule('../../src/utils/terminal/ColorTheme', () => ({
  default: new Proxy({}, { get: () => (text) => text }),
}));
jest.unstable_mockModule('../../src/ops/EmailTemplateOps', () => ({
  getOneLineDescription: () => '',
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({
  getTokens: jest.fn(async () => true),
}));
jest.unstable_mockModule('../../src/utils/interactive/PromptGateState', () => ({
  canPrompt: () => false,
}));
jest.unstable_mockModule('@inquirer/confirm', () => ({ default: jest.fn() }));
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(...args) {
      super(args[0]);
      this.argument('[host]')
        .argument('[realm]')
        .argument('[username]')
        .argument('[password]');
    }

    handleDefaultArgsAndOpts() {}
    requireOneOf() {
      return this;
    }
    multiOp() {
      return this.option('--allow-failures');
    }
  },
}));

const { default: setup } =
  await import('../../src/cli/iga/event/iga-event-delete');

const ONE = { id: 'e1', name: 'Zion Onboarding' };
const TWO = { id: 'e2', name: 'Zion Offboarding' };

async function run(args) {
  const program = setup();
  program.exitOverride();
  program.configureOutput({ writeErr: () => {}, writeOut: () => {} });
  await program.parseAsync([...args, 'matrix'], { from: 'user' });
}
const messages = () => printMessage.mock.calls.map(([text]) => String(text));
/** Every library function that deletes something in the tenant. */
const deletions = () => [
  ...eventApi.deleteEvents.mock.calls,
  ...eventApi.deleteEvent.mock.calls,
  ...eventApi.deleteEventByName.mock.calls,
];

beforeEach(() => {
  jest.clearAllMocks();
  process.exitCode = 0;
  eventApi.readEvents.mockResolvedValue([ONE, TWO]);
  eventApi.readEvent.mockResolvedValue(ONE);
  eventApi.readEventByName.mockResolvedValue(ONE);
  eventApi.deleteEvents.mockImplementation(async (callback) => {
    callback?.(undefined, ONE);
    callback?.(undefined, TWO);
    return [ONE, TWO];
  });
  eventApi.deleteEvent.mockResolvedValue(ONE);
  eventApi.deleteEventByName.mockResolvedValue(ONE);
});
afterEach(() => {
  process.exitCode = 0;
});

describe('frodo iga event delete, down to the library', () => {
  test.each([[['-a', '-d']], [['-a', '-d', '-y']]])(
    '%j deletes nothing, shows every event that would go, and exits 0',
    async (args) => {
      await run(args);

      expect(deletions()).toEqual([]);
      expect(eventApi.readEvents).toHaveBeenCalledTimes(1);
      expect(messages()).toEqual([
        'The following events would be deleted:',
        `  ${ONE.id}  ${ONE.name}`,
        `  ${TWO.id}  ${TWO.name}`,
      ]);
      expect(process.exitCode).toBe(0);
    }
  );

  test('-a -y deletes every event, through the library, once', async () => {
    await run(['-a', '-y']);

    expect(eventApi.deleteEvents).toHaveBeenCalledTimes(1);
    expect(eventApi.deleteEvent).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  test('-a alone, without a terminal, is refused and deletes nothing', async () => {
    await run(['-a']);

    expect(deletions()).toEqual([]);
    expect(messages().join('\n')).toContain('Refusing to delete all events');
    expect(process.exitCode).toBe(1);
  });

  test.each([
    [['-i', 'e1', '-d'], 'readEvent', ['e1']],
    [['-n', 'Zion Onboarding', '-d'], 'readEventByName', ['Zion Onboarding']],
  ])(
    '%j reads the event, shows it, and deletes nothing',
    async (args, reader, expected) => {
      await run(args);

      expect(deletions()).toEqual([]);
      expect(eventApi[reader]).toHaveBeenCalledWith(...expected);
      expect(messages()).toEqual([
        'The following event would be deleted:',
        `  ${ONE.id}  ${ONE.name}`,
      ]);
      expect(process.exitCode).toBe(0);
    }
  );

  test('-i without -d deletes that one event only', async () => {
    await run(['-i', 'e1']);

    expect(eventApi.deleteEvent).toHaveBeenCalledWith('e1');
    expect(eventApi.deleteEvents).not.toHaveBeenCalled();
    expect(eventApi.deleteEventByName).not.toHaveBeenCalled();
  });
});
