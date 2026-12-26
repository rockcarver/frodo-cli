import { jest } from '@jest/globals';
import { Command } from 'commander';

/**
 * `frodo settings theme describe` previews one swatch per colour intent. The intent
 * `realmHeading` colours the realm boundaries of `frodo security scan` and of
 * `frodo config-manager` reports, so a theme author must be able to see it.
 */
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    handleDefaultArgsAndOpts() {}
  },
}));

const setup = (await import('../../src/cli/settings/settings-theme-describe.ts'))
  .default;

let lines;
beforeEach(() => {
  lines = [];
  jest
    .spyOn(console, 'log')
    .mockImplementation((message) => lines.push(String(message)));
});
afterEach(() => jest.restoreAllMocks());

// eslint-disable-next-line no-control-regex
const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');

test('the preview table has a row for every colour intent that the theme defines, realmHeading included', async () => {
  const program = setup();
  await program._actionHandler.call(program, []);
  const table = lines.map(plain).find((text) => text.includes('Intent'));
  const intents = table
    .split('\n')
    .slice(1)
    .map((row) => row.split('│')[0].trim());
  expect(intents).toEqual([
    'error',
    'warning',
    'positive',
    'negative',
    'command',
    'emphasis',
    'heading',
    'realmHeading',
    'muted',
    'debug',
  ]);
  const realmRow = table
    .split('\n')
    .find((row) => row.startsWith('realmHeading'));
  expect(realmRow.split('│')[1].trim()).toBe('realmHeading');
});
