import { jest } from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';

// Expose which formatter each theme role chooses, independent of the NO_COLOR
// setting used by the broader test suite.
const hue = (name) => (text) => `<${name}>${text}</${name}>`;
jest.unstable_mockModule('tinyrainbow', () => ({
  default: new Proxy({}, { get: (_, name) => hue(String(name)) }),
}));

const c = (await import('../../src/utils/terminal/ColorTheme.ts')).default;
const previousTheme = state.getColorTheme();

afterEach(() => state.setColorTheme(previousTheme));

test('dark-mode realm headings stand out from ordinary section headings', () => {
  state.setColorTheme('dark');
  expect(c.realmHeading('Realm /alpha')).toBe(
    '<bold><cyanBright>Realm /alpha</cyanBright></bold>'
  );
  expect(c.heading('authn.lockout-disabled')).toBe(
    '<bold><blueBright>authn.lockout-disabled</blueBright></bold>'
  );
});

test('light-mode realm headings retain a distinct accessible color', () => {
  state.setColorTheme('light');
  expect(c.realmHeading('Realm /alpha')).toBe(
    '<bold><blue>Realm /alpha</blue></bold>'
  );
  expect(c.heading('authn.lockout-disabled')).toBe(
    '<bold><magentaBright>authn.lockout-disabled</magentaBright></bold>'
  );
});
