import { jest } from '@jest/globals';
import { Argument, Command } from 'commander';

const getTokens = jest.fn();
const scanSecurity = jest.fn();
const color = (strings, ...values) =>
  typeof strings === 'string' ? strings : String.raw(strings, ...values);

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
  frodo: { utils: { constants: { DEFAULT_REALM_KEY: '__default__realm__' } } },
}));
jest.unstable_mockModule('../../src/cli/FrodoCommand', () => ({
  FrodoCommand: class extends Command {
    constructor(...args) {
      super(...args);
      this.argument('[host]')
        .addArgument(new Argument('[realm]').default('__default__realm__'))
        .argument('[username]')
        .argument('[password]');
    }
    handleDefaultArgsAndOpts() {}
    multiOp() {
      return this;
    }
  },
}));
jest.unstable_mockModule('../../src/ops/AuthenticateOps', () => ({ getTokens }));
jest.unstable_mockModule('../../src/ops/SecurityOps', () => ({ scanSecurity }));
jest.unstable_mockModule('../../src/utils/ColorTheme', () => ({
  default: { command: color },
}));

const setup = (await import('../../src/cli/security/security-scan.ts')).default;
const previousRealm = process.env.FRODO_REALM;

beforeEach(() => {
  getTokens.mockResolvedValue(true);
  scanSecurity.mockResolvedValue(0);
  process.exitCode = 0;
});

afterEach(() => {
  if (previousRealm === undefined) delete process.env.FRODO_REALM;
  else process.env.FRODO_REALM = previousRealm;
  jest.clearAllMocks();
});

async function invoke(realm) {
  const program = setup();
  const action = program._actionHandler;
  await action.call(program, ['fake-connection', realm, undefined, undefined]);
  return scanSecurity.mock.calls[0][0].realm;
}

test('the shared default-realm marker means discover all realms', async () => {
  delete process.env.FRODO_REALM;
  await expect(invoke('__default__realm__')).resolves.toBeUndefined();
});

test('an explicit realm narrows the scan', async () => {
  delete process.env.FRODO_REALM;
  await expect(invoke('alpha')).resolves.toBe('alpha');
});

test('an explicit realm environment variable narrows the scan', async () => {
  process.env.FRODO_REALM = 'bravo';
  await expect(invoke('__default__realm__')).resolves.toBe('bravo');
});
