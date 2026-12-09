import { wrapText } from '../../src/utils/TextLayout.ts';

test('wraps prose at word boundaries', () => {
  expect(wrapText('The configuration grants access to other realms', 20)).toEqual(
    ['The configuration', 'grants access to', 'other realms']
  );
});

test('breaks an overlong token without discarding characters', () => {
  const parts = wrapText('abcdefghijkl', 4);
  expect(parts).toEqual(['abcd', 'efgh', 'ijkl']);
  expect(parts.every((part) => part.length <= 4)).toBe(true);
  expect(parts.join('')).toBe('abcdefghijkl');
});
