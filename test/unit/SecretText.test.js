/**
 * What the command line keeps or shows of a line that was typed or written by a process (the history of `frodo shell`, the
 * lines of the web console) holds no secret: the values of the options that are marked secret are taken out here, and the
 * rest is the library's mask (`frodo.utils.secrets.maskSecretText`, core record 0032).
 */
import { describe, expect, test } from '@jest/globals';
import {
  maskTypedText,
  SECRET_FLAGS,
  SECRET_SHORT_FLAGS,
} from '../../src/utils/domain/SecretText.ts';
import { isSecretOption } from '../../src/utils/interactive/SecretOptions.ts';
import { fullName, loadCommandTree } from '../utils/CommandExamples.js';

const CANARY = 'CANARY-made-up-value';

describe('maskTypedText: the values of the secret options', () => {
  test.each(SECRET_FLAGS)(
    '%s: a value after a blank, after =, and in quotes is not kept',
    (flag) => {
      for (const written of [
        `${flag} ${CANARY}`,
        `${flag}=${CANARY}`,
        `${flag} '${CANARY} with blanks'`,
        `${flag} "${CANARY} with \\"quotes\\""`,
        `${flag}="${CANARY}"`,
      ]) {
        const masked = maskTypedText(`frodo x ${written} host`);
        expect(masked).not.toContain(CANARY);
        expect(masked).toContain(flag);
        expect(masked).toContain('<redacted>');
      }
    }
  );

  test('a JSON value without quotes is taken whole', () => {
    const masked = maskTypedText(
      `frodo conn set --authentication-header-overrides {"x-team": "${CANARY}", "b": "${CANARY}"}`
    );
    expect(masked).not.toContain(CANARY);
  });

  test('a flag without a value keeps the option that follows it', () => {
    expect(maskTypedText('frodo conn set --password --alias dev')).toBe(
      'frodo conn set --password --alias dev'
    );
  });

  test('a value that begins with a hyphen is taken after =', () => {
    expect(maskTypedText(`x --value=-${CANARY}`)).toBe('x --value=<redacted>');
  });

  test('a flag that only begins like a secret one is not one', () => {
    expect(maskTypedText('x --values a --value-type b')).toBe(
      'x --values a --value-type b'
    );
  });

  test.each(SECRET_SHORT_FLAGS)(
    'the short form $flag is taken on a line of $command only',
    ({ command, flag }) => {
      expect(
        maskTypedText(`frodo admin ${command} -i c ${flag} ${CANARY}`)
      ).not.toContain(CANARY);
      expect(maskTypedText(`sort ${flag} size`)).toBe(`sort ${flag} size`);
    }
  );
});

describe('maskTypedText: the rest is the mask of the library', () => {
  test.each([
    `frodo.login.login({ password: '${CANARY}' })`,
    `const password = '${CANARY}';`,
    `$.post('/x', {"client_secret":"${CANARY}"})`,
    `await $.get('https://someone:${CANARY}@tenant.example.com/am')`,
  ])('hides the value of %j', (line) => {
    expect(maskTypedText(line)).not.toContain(CANARY);
  });

  test.each([
    'await frodo.authn.journey.readJourneys()',
    'frodo journey import -f ./journey.json',
    'const x = { a: 1, b: "two" };\nx.a + 1',
  ])('keeps %j as it is', (line) => {
    expect(maskTypedText(line)).toBe(line);
  });

  test('masking again changes nothing', () => {
    const once = maskTypedText(
      `x --password ${CANARY} --value '${CANARY}' password: '${CANARY}'`
    );
    expect(maskTypedText(once)).toBe(once);
  });
});

describe('the lists of the secret options', () => {
  let rows;

  beforeAll(async () => {
    const { groups } = await loadCommandTree();
    const walk = (command) => [command, ...command.commands.flatMap(walk)];
    rows = groups.flatMap(walk).flatMap((command) =>
      command.options
        .filter(isSecretOption)
        .map((option) => ({ command: fullName(command), option }))
    );
  });

  test('hold the long flag of every option that is marked secret, and no other', () => {
    expect(rows.length).toBeGreaterThan(20);
    const declared = [...new Set(rows.map((r) => r.option.long))].sort();
    expect(declared).toEqual([...SECRET_FLAGS].sort());
  });

  test('hold the short flag of every secret option that has one, with its command', () => {
    const declared = [
      ...new Set(
        rows
          .filter((r) => r.option.short)
          .map((r) => `${r.command.split(' ').pop()} ${r.option.short}`)
      ),
    ].sort();
    expect(declared).toEqual(
      SECRET_SHORT_FLAGS.map(
        ({ command, flag }) => `${command} ${flag}`
      ).sort()
    );
  });
});
