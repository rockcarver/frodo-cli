import { getEnv } from '../e2e/utils/TestUtils.js';

const original = process.env.FRODO_NO_UPDATE_CHECK;

afterEach(() => {
  if (original === undefined) delete process.env.FRODO_NO_UPDATE_CHECK;
  else process.env.FRODO_NO_UPDATE_CHECK = original;
});

test('Jest disables update checks in its workers', () => {
  expect(process.env.FRODO_NO_UPDATE_CHECK).toBe('1');
});

test('the e2e environment disables update checks when the variable is absent', () => {
  delete process.env.FRODO_NO_UPDATE_CHECK;
  expect(getEnv().env.FRODO_NO_UPDATE_CHECK).toBe('1');
});

test.each(['', '0', 'false'])(
  'the e2e environment preserves an explicit override %s',
  (value) => {
    process.env.FRODO_NO_UPDATE_CHECK = value;
    expect(getEnv().env.FRODO_NO_UPDATE_CHECK).toBe(value);
  }
);
