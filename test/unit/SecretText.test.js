/**
 * What the command line keeps or shows of a line that was typed or written by a process (the history of `frodo shell`, the
 * lines of the web console) holds no secret: the values of the options that are marked secret are taken out here, and the
 * rest is the library's mask (`frodo.utils.secrets.maskSecretText`, core record 0032).
 */
import { describe, expect, test } from '@jest/globals';
import {
  COMMAND_GROUPS,
  maskOutputText,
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

  // an option that requires a value takes the next word, whatever it begins with
  test.each([
    `x --value -${CANARY}`,
    `x --client-secret -${CANARY}`,
    `x --mcp-auth-token --${CANARY}`,
  ])('a value that begins with a hyphen is taken after a blank: %j', (line) => {
    expect(maskTypedText(line)).not.toContain(CANARY);
    expect(maskOutputText(line)).not.toContain(CANARY);
  });

  test.each([
    `x --password “${CANARY} with blanks”`,
    `x --password ‘${CANARY} with blanks’`,
    `x --password ab"${CANARY} with blanks"cd`,
  ])('a value in typographic or inner quotes is taken whole: %j', (line) => {
    const masked = maskTypedText(line);

    expect(masked).not.toContain(CANARY);
    expect(masked).not.toContain('blanks');
  });

  test('a map in a map is taken whole', () => {
    expect(
      maskTypedText(
        `x --authentication-header-overrides {"a": {"b": "${CANARY}"}, "c": "${CANARY}"}`
      )
    ).not.toContain(CANARY);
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

  test.each(SECRET_SHORT_FLAGS)(
    'the value that is attached to $flag of $command is taken, also in a cluster of letters',
    ({ command, flag }) => {
      for (const written of [`${flag}${CANARY}`, `-k${flag.slice(1)}${CANARY}`]) {
        const masked = maskTypedText(
          `frodo admin ${command} --client-id c ${written} --scope openid`
        );
        expect(masked).not.toContain(CANARY);
        expect(masked).toContain('--client-id c');
      }
    }
  );
});

describe('maskTypedText: the password that is an argument of a command', () => {
  const HOST = 'https://tenant.example.com/am';

  test.each([
    `frodo conn save ${HOST} someone@example.com ${CANARY}`,
    `conn save ${HOST} someone@example.com ${CANARY}`,
    `  $ frodo conn save ${HOST} someone@example.com '${CANARY} with blanks'`,
    `frodo conn save --alias dev ${HOST} someone@example.com ${CANARY}`,
    `frodo journey list ${HOST} alpha someone@example.com ${CANARY}`,
    `frodo info ${HOST} someone@example.com ${CANARY}`,
    `frodo login dev someone@example.com -${CANARY}`,
    `frodo conn save ${HOST} \\\n  someone@example.com \\\n  ${CANARY}`,
    `frodo conn save ${HOST} \\\r\n  someone@example.com ${CANARY}`,
    `x = 1\nfrodo conn save ${HOST} someone@example.com ${CANARY}\ny = 2`,
    `exec('frodo conn save dev someone ${CANARY}')`,
  ])('is not kept: %j', (line) => {
    const masked = maskTypedText(line);

    expect(masked).not.toContain(CANARY);
    expect(maskTypedText(masked)).toBe(masked);
  });

  test('keeps the command and the host', () => {
    expect(
      maskTypedText(`frodo conn save ${HOST} someone@example.com ${CANARY}`)
    ).toBe(`frodo conn save ${HOST} <redacted> <redacted>`);
  });

  test.each([
    'frodo conn list',
    'frodo conn describe dev',
    'await frodo.authn.journey.readJourneys()',
    "const frodo = require('x'); frodo || other && more || less",
    'return frodo instanceof Object && ready && set && go',
    'journey in journeys && other && more && less',
    'for (const node of nodes) { console.log(node, a, b, c) }',
    'role instanceof Role && a && b && c && d',
    'log(a, b, c, d, e)',
    'info = { a: 1, b: 2, c: 3, d: 4 }',
  ])('leaves %j as it is', (line) => {
    expect(maskTypedText(line)).toBe(line);
  });

  // the lines of a process are no commands that were typed: a message that begins with such a word is whole
  test.each([
    'session expired for this user',
    "Run frodo conn save first and then try again",
  ])('is no rule for what a process writes: %j', (line) => {
    expect(maskOutputText(line)).toBe(line);
  });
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

  test('name the groups of the command tree with their aliases', async () => {
    const { groups } = await loadCommandTree();
    const declared = groups
      .flatMap((group) => [group.name(), ...group.aliases()])
      .sort();

    expect([...COMMAND_GROUPS].sort()).toEqual(declared);
  });

  // the rule takes every word of a command line from the fourth on, counting the names of the command: a password
  // that is an argument of a command must stand there or later
  test('every password that is an argument of a command is the fourth word of its line or later', async () => {
    const { leaves } = await loadCommandTree();
    const places = leaves.flatMap((command) => {
      const at = command.registeredArguments.findIndex(
        (argument) => argument.name() === 'password'
      );
      const words = fullName(command).split(' ').length - 1;
      return at < 0 ? [] : [[fullName(command), words + at + 1]];
    });

    expect(places.length).toBeGreaterThan(300);
    expect(places.filter(([, place]) => place < 4)).toEqual([]);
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
