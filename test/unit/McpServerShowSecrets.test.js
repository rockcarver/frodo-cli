/**
 * `frodo mcp server start --show-secrets`: the person who starts the server lets the results of its tools show secrets.
 * The switch is in the state of the library before the service is made, is off without the option, and is never a saved
 * default. The command runs in this process with `--dry-run` and no host, so nothing is called and nothing listens.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  afterAll,
  afterEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';
import { frodo, state } from '@rockcarver/frodo-lib';
import {
  applicableCommandDefaults,
  saveCommandDefaults,
  setDefaultsBaseDirForTests,
} from '../../src/utils/interactive/DefaultsStore.ts';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-show-secrets-'));
jest.spyOn(os, 'homedir').mockReturnValue(home);
setDefaultsBaseDirForTests(home);

const createService = frodo.mcp.createService;
/** What the state said when the service was made. */
let atCreate;
jest.spyOn(frodo.mcp, 'createService').mockImplementation((options) => {
  atCreate = state.getShowSecretsInToolResults();
  return createService(options);
});

const { default: serverStart } =
  await import('../../src/cli/mcp/server/server-start.ts');

/** Runs the command and gives what it printed. */
async function start(args) {
  const printed = [];
  const spies = ['stdout', 'stderr'].map((stream) =>
    jest.spyOn(process[stream], 'write').mockImplementation((chunk) => {
      printed.push(String(chunk));
      return true;
    })
  );
  // data goes to console.log, the messages about the run to console.error
  for (const method of ['log', 'error']) {
    spies.push(
      jest
        .spyOn(console, method)
        .mockImplementation((line) => printed.push(`${String(line)}\n`))
    );
  }
  try {
    await serverStart()
      .exitOverride()
      .parseAsync(args, { from: 'user' });
  } finally {
    spies.forEach((spy) => spy.mockRestore());
  }
  return printed.join('');
}

const summaryOf = (output) =>
  JSON.parse(
    output.slice(output.indexOf('{\n'), output.lastIndexOf('\n}') + 2)
  );

describe('frodo mcp server start --show-secrets', () => {
  afterEach(() => {
    state.setShowSecretsInToolResults(false);
    atCreate = undefined;
  });

  afterAll(() => {
    setDefaultsBaseDirForTests(undefined);
    jest.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('is off without the option', async () => {
    const summary = summaryOf(await start(['--dry-run', '--json']));

    expect(atCreate).toBe(false);
    expect(state.getShowSecretsInToolResults()).toBe(false);
    expect('showSecrets' in summary).toBe(false);
  });

  test('switches the library on before the service is made', async () => {
    const summary = summaryOf(
      await start(['--dry-run', '--json', '--show-secrets'])
    );

    expect(atCreate).toBe(true);
    expect(summary.showSecrets).toBe(true);
  });

  test('is said by the startup summary', async () => {
    const output = await start(['--dry-run', '--show-secrets']);

    expect(output).toContain(
      'Secrets in tool results: SHOWN (--show-secrets)'
    );
  });

  test('is never saved as a default, and never applied from one', () => {
    const command = serverStart();

    expect(saveCommandDefaults(command, { showSecrets: true })).toEqual([]);
    fs.writeFileSync(
      path.join(home, 'Defaults.json'),
      JSON.stringify({ 'frodo mcp server start': { showSecrets: true } })
    );
    expect(applicableCommandDefaults(command)).toEqual({});
  });
});
