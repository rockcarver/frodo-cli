import { jest } from '@jest/globals';

/**
 * A command says, by name and never by value, which variables of the
 * environment the library took values from (frodo-lib notes them on its
 * state), once for a run. A library that notes nothing has nothing to say.
 */

const printMessage = jest.fn();
let names = [];
const noting = {
  getNamesTakenFromProcessEnvironment: () => [...names],
  clearNamesTakenFromProcessEnvironment: () => {
    names = [];
  },
};
const state = { ...noting };

jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({ state }));
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage,
}));

const { reportNamesTakenFromEnvironment } =
  await import('../../src/utils/operation/EnvironmentNames.ts');

beforeEach(() => {
  jest.clearAllMocks();
  names = [];
  Object.assign(state, noting);
});

it('names the variables on one line, once', () => {
  names = ['EMAIL_PASSWORD', 'ZION_URL'];

  reportNamesTakenFromEnvironment();
  reportNamesTakenFromEnvironment();

  expect(printMessage.mock.calls).toEqual([
    [
      'Values were taken from these environment variables: EMAIL_PASSWORD, ZION_URL',
      'info',
    ],
  ]);
});

it('says nothing when none was taken', () => {
  reportNamesTakenFromEnvironment();

  expect(printMessage).not.toHaveBeenCalled();
});

it('says nothing for a library that does not note the names', () => {
  state.getNamesTakenFromProcessEnvironment = undefined;
  state.clearNamesTakenFromProcessEnvironment = undefined;

  reportNamesTakenFromEnvironment();

  expect(printMessage).not.toHaveBeenCalled();
});
