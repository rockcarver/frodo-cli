import { describe, expect, it, jest } from '@jest/globals';
import { Command, Option } from 'commander';
import {
  OPTIONS_THAT_NAME_NO_OBJECT,
  refuseInvalidSelectors,
  SELECTORS_THAT_HOLD_A_SLASH,
} from '../../src/cli/SelectorOption.ts';
import { PLAIN_NAME_RULE } from '../../src/utils/PlainName.ts';

// The resolution pass of FrodoCommand is replaced by a function that sets an option the way the pass does (commitOption
// sets it with the source `cli`), so that the order of the two calls in the hooks can be seen: the real hooks of a real
// FrodoCommand run, the pass is the only thing that is not real.
const actualResolver =
  await import('../../src/cli/ResolveInteractiveInputs.ts');
const resolveInteractiveInputs = jest.fn();
jest.unstable_mockModule('../../src/cli/ResolveInteractiveInputs', () => ({
  ...actualResolver,
  resolveInteractiveInputs,
}));
const { FrodoCommand } = await import('../../src/cli/FrodoCommand.ts');

/**
 * The value of a selector is checked by one function before any command runs
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command, which extends
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md,
 * a selector is an id or a name, never a path). The library refuses a path that leaves its route in its request
 * layer, and leaves open what only a command line knows is an id: a `?` or a `;` in it, an empty one, a value that
 * is not text, a `/` on a route that has no row. Here the rule is pinned for an id, for an id that holds a slash by
 * design, for a name and for an option that names no object, with the exact text of every refusal. The same
 * function on every option of the real command tree is SelectorOptionsOfTheTree.test.js; the real CLI against a
 * fake tenant is SelectorValuesFakeTenant.test.js.
 *
 * A command here is a commander command inside a root called `frodo`, so that its path is the one that the
 * tables use (`frodo idm export`).
 */

/** A command at `path` (`idm export`) with the options given as flags, and the value of every option set. */
function commandAt(path, options) {
  const root = new Command('frodo');
  let parent = root;
  for (const name of path.split(' ')) {
    const child = new Command(name);
    parent.addCommand(child);
    parent = child;
  }
  for (const [flags, value] of options) {
    const option = new Option(flags);
    parent.addOption(option);
    if (value !== undefined)
      parent.setOptionValue(option.attributeName(), value);
  }
  return parent;
}

/** What the function does with the value of one option: undefined when it lets it pass, else what it said. */
function refusal(path, flags, value, others = []) {
  const command = commandAt(path, [[flags, value], ...others]);
  let written = '';
  command.exitOverride();
  command.configureOutput({
    writeOut: () => {},
    writeErr: (text) => {
      written += text;
    },
  });
  try {
    refuseInvalidSelectors(command);
  } catch (error) {
    return {
      code: error.code,
      exitCode: error.exitCode,
      message: error.message,
      written,
    };
  }
  return undefined;
}

const accepted = (path, flags, value, others) =>
  expect(refusal(path, flags, value, others)).toBeUndefined();
const refused = (path, flags, value, others) =>
  expect(refusal(path, flags, value, others)).toBeDefined();

// the whole text of the refusal of an id, written out so that a rewording shows in the diff of this file
const ID_REFUSAL =
  "error: option '-s, --secret-id <secret-id>' argument is invalid. An id is put into the path of a request as it is, so it must be a plain name: a plain name is not blank, does not start or end with a blank, is not just a dot, and has no /, \\, ?, #, %, ;, .., control character, lone surrogate, text direction control or invisible separator.";
const NAME_REFUSAL =
  "error: option '-n, --script-name <name>' argument is invalid. A name is text that is not blank and holds no control character.";
// an empty or blank value has a rule of its own, for every selector: it says plainly that the value must not be empty,
// and where the command has an option that selects all objects it names that option
const EMPTY_TEXT = 'The value must not be empty or blank.';
const emptyTextWith = (flag) =>
  `The value must not be empty or blank: an empty value never selects all objects, so use ${flag} to select all.`;
const emptyRefusal = (flags, flag) =>
  `error: option '${flags}' argument is invalid. ${flag ? emptyTextWith(flag) : EMPTY_TEXT}`;

describe('a selector that is given once for each object, whose value is a list', () => {
  const FLAGS = '-i, --finding-id <id>';
  const PATHS = ['security mitigate', 'security revert'];

  it.each(PATHS)('lets a list of plain names pass (%s)', (path) => {
    accepted(path, FLAGS, ['SEC-ATH-012ABCDE', 'SEC-JRN-012ABCDE']);
  });

  it.each([
    ['a value that is not a plain name, after one that is', ['ok', '../x']],
    ['a value that is not a plain name, before one that is', ['a/b', 'ok']],
    ['an empty value among others', ['ok', '']],
    ['a value that is no text', ['ok', 1]],
  ])('refuses %s', (_name, value) => {
    for (const path of PATHS) refused(path, FLAGS, value);
  });

  it('is refused as a list by a selector that is given once', () => {
    refused('security describe', FLAGS, ['ok']);
  });
});

describe('an id selector is a plain name', () => {
  const FLAGS = '-s, --secret-id <secret-id>';
  const PATH = 'secretstore mapping delete';

  it.each([
    ['am.zion.one', 'the id of a secret with dots'],
    ['esv-api-key', 'the id of an ESV'],
    ['Login with Email', 'a journey: a blank inside is part of a name'],
    ['a.b', 'a dot inside'],
    ['.hidden', 'a dot at the start'],
    ['name.', 'a dot at the end'],
    ['a+b', 'a plus'],
    ['a:b', 'a colon'],
    ['a@b', 'an at sign'],
    ['caf\u00e9', 'a letter with a mark'],
    ['\u{1F468}', 'an emoji, a pair of surrogates'],
    ['a\u200db', 'a joiner, which a name may hold'],
    ['a\u3164b', 'a Hangul filler inside a longer id'],
    ['0', 'a number written as text'],
  ])('lets %j pass (%s)', (value) => {
    accepted(PATH, FLAGS, value);
  });

  it.each([
    ['a?b', 'a question mark: the id a?b addresses a'],
    ['a?b=c', 'a query'],
    ['?', 'a question mark alone'],
    ['a#b', 'a fragment'],
    ['a;b', 'a path parameter'],
    ['a%2Fb', 'an escaped slash'],
    ['%2e%2e', 'an escaped double dot'],
    ['a/b', 'a slash'],
    ['/a', 'a leading slash'],
    ['a/', 'a trailing slash'],
    ['a\\b', 'a backslash'],
    ['..', 'a double dot'],
    ['.', 'a dot'],
    ['a..b', 'a double dot inside'],
    ['../ESV', 'a path up'],
    [' a', 'a blank at the start'],
    ['a ', 'a blank at the end'],
    ['a\u00a0', 'a no-break space at the end'],
    ['a\u0000b', 'NUL'],
    ['a\nb', 'a line feed'],
    ['a\u001bb', 'ESC'],
    ['a\u007fb', 'DEL'],
    ['a\u0085b', 'a control character of the second block'],
    ['a\ud800b', 'a lone high surrogate'],
    ['a\udc00', 'a lone low surrogate'],
    ['a\u202eb', 'a right-to-left override'],
    ['a\u2066b', 'a left-to-right isolate'],
    ['a\u200bb', 'a zero width space'],
    ['a\u2060b', 'a word joiner'],
    ['\ufeffa', 'a byte order mark at the start'],
    ['a\ufeffb', 'a byte order mark inside'],
  ])('refuses %j (%s)', (value) => {
    const said = refusal(PATH, FLAGS, value);

    expect(said.message).toBe(ID_REFUSAL);
    expect(said.code).toBe('commander.invalidArgument');
    expect(said.exitCode).toBe(1);
  });

  it.each([
    ['', 'nothing'],
    [' ', 'a blank'],
    ['   ', 'blanks'],
    ['\t', 'a tab'],
    ['\u00a0', 'a no-break space'],
    ['\n', 'a line feed'],
  ])('refuses %j (%s) and says that the value must not be empty', (value) => {
    const said = refusal(PATH, FLAGS, value);

    expect(said.message).toBe(emptyRefusal(FLAGS));
    expect(said.message).toContain('must not be empty');
    expect(said.code).toBe('commander.invalidArgument');
    expect(said.exitCode).toBe(1);
  });

  it.each([
    ['\u200b', 'a zero width space'],
    ['\u2060', 'a word joiner'],
    ['\ufeff', 'a byte order mark'],
    ['\u200b\u2060\ufeff', 'invisible characters only'],
    ['\u200d', 'a zero width joiner alone'],
    ['\u202e', 'a right-to-left override alone'],
    [' \u200b ', 'invisible characters and blanks'],
    ['\u2028', 'a line separator'],
    ['\u3164', 'a Hangul filler'],
    ['\uffa0', 'a halfwidth Hangul filler'],
    ['\u2800', 'a braille blank'],
    ['\u034f', 'a combining grapheme joiner'],
    ['\u115f\u1160', 'Hangul choseong and jungseong fillers'],
    ['\u17b4', 'a Khmer inherent vowel'],
    ['\ufe0f', 'a variation selector alone'],
    // a format character that the Unicode default-ignorable set does not hold: it shows nothing too
    ['\u0600', 'an Arabic number sign'],
    ['\u06dd\u070f', 'an Arabic end of ayah and a Syriac abbreviation mark'],
    ['\u3164\u2800 \u200b', 'characters that show nothing, of every kind'],
  ])(
    'refuses %j (%s) as an empty value: nothing of it can be seen',
    (value) => {
      expect(refusal(PATH, FLAGS, value).message).toBe(emptyRefusal(FLAGS));
    }
  );

  it.each([
    ['a\u2028b', 'a line separator'],
    ['a\u2029b', 'a paragraph separator'],
  ])('refuses %j (%s) as an id with a control character', (value) => {
    expect(refusal(PATH, FLAGS, value).message).toBe(ID_REFUSAL);
  });

  it.each([
    [true, 'a flag that was given without a value'],
    [7, 'a number'],
    [null, 'null'],
    [['a'], 'a list'],
    [{ toString: () => 'a' }, 'an object that writes itself as a plain name'],
    [false, 'false'],
  ])('refuses %j (%s): it is not text', (value) => {
    expect(refusal(PATH, FLAGS, value).message).toBe(ID_REFUSAL);
  });

  it('writes the refusal to the error output as well, as commander does for every refused argument', () => {
    expect(refusal(PATH, FLAGS, 'a?b').written).toBe(`${ID_REFUSAL}\n`);
  });

  it('says nothing for an option that was not given', () => {
    accepted(PATH, FLAGS, undefined);
  });

  it('knows an id by `-i`, by `--id` and by a long flag that ends in -id', () => {
    refused('journey delete', '-i, --journey-id <journey>', 'a?b');
    refused('journey delete', '-i, --thing <thing>', 'a?b');
    refused('idp delete', '--idp-id <id>', 'a?b');
    refused('service cors delete', '-x, --id <id>', 'a?b');
    refused('service cors delete', '--cors-id <id>', 'a?b');
  });

  it('does not take an option for an id because its name ends in the letters id', () => {
    accepted('journey delete', '--valid <valid>', 'a?b');
    accepted('journey delete', '--pid <pid>', 'a?b');
    accepted('journey delete', '--grid-ids <ids>', 'a?b');
    accepted('journey delete', '-I, --insensitive <x>', 'a?b');
  });

  it('does not take a flag that holds no value for a selector', () => {
    accepted('journey delete', '-i, --include-everything', true);
    accepted('journey delete', '-n, --dry', true);
    accepted('journey delete', '--no-id', true);
  });

  it('checks every selector of the command, and names the first one that is wrong', () => {
    const said = refusal(
      'secretstore mapping delete',
      '-i, --secretstore-id <secretstore-id>',
      'ESV',
      [[FLAGS, 'a?b']]
    );

    expect(said.message).toBe(ID_REFUSAL);
  });
});

describe('an id that holds a slash by design is a plain name or a few of them', () => {
  it.each([
    ['emailTemplate/welcome', 'a configuration entity'],
    ['provisioner.openicf/zion', 'a connector configuration'],
    ['sync/managedAlpha_user_systemAzureUser', 'a mapping'],
    ['managed', 'one name'],
    ['federation/common', 'a global service'],
  ])('lets %j pass where two names are allowed (%s)', (value) => {
    accepted('idm export', '-i, --entity-id <id>', value);
  });

  it.each([
    ['a/b/c', 'three names'],
    ['a/b/c/d', 'four names'],
    ['/a', 'an empty name first'],
    ['a/', 'an empty name last'],
    ['a//b', 'an empty name between'],
    ['/', 'two empty names'],
    ['a/..', 'a double dot as the second name'],
    ['../a', 'a double dot as the first name'],
    ['a/.', 'a dot as the second name'],
    ['a/b?c', 'a question mark in the second name'],
    ['a?b/c', 'a question mark in the first name'],
    ['a/b#c', 'a hash'],
    ['a/b;c', 'a semicolon'],
    ['a/b%2fc', 'an escaped slash'],
    ['a\\b', 'a backslash'],
    ['a/ b', 'a blank at the start of a name'],
    ['a /b', 'a blank at the end of a name'],
    ['a/\u0000', 'NUL'],
  ])('refuses %j where two names are allowed (%s)', (value) => {
    expect(refusal('idm export', '-i, --entity-id <id>', value).message).toBe(
      "error: option '-i, --entity-id <id>' argument is invalid. An id is put into the path of a request as it is, so it must be a plain name, or at most two plain names written name/name: " +
        PLAIN_NAME_RULE +
        '.'
    );
  });

  it.each([[''], [' '], ['\t']])(
    'refuses %j where two names are allowed, and says that the value must not be empty',
    (value) => {
      expect(refusal('idm export', '-i, --entity-id <id>', value).message).toBe(
        emptyRefusal('-i, --entity-id <id>')
      );
    }
  );

  it('allows up to four names for a feature, and says so', () => {
    accepted(
      'feature describe',
      '-i, --feature-id <id>',
      'audit/activity/watchedFields/wildcard'
    );
    accepted('feature describe', '-i, --feature-id <id>', 'am/2fa/profiles');
    accepted('feature describe', '-i, --feature-id <id>', 'groups');
    const said = refusal(
      'feature describe',
      '-i, --feature-id <id>',
      'a/b/c/d/e'
    );
    expect(said.message).toContain(
      'or at most four plain names written name/name'
    );
    refused('feature describe', '-i, --feature-id <id>', 'a/b/../d');
  });

  it('refuses a value that is not text', () => {
    refused('idm export', '-i, --entity-id <id>', true);
    refused('idm export', '-i, --entity-id <id>', ['a/b']);
    refused('idm export', '-i, --entity-id <id>', 5);
  });

  it('holds only the commands of the table to the slash: the same option on another command takes none', () => {
    accepted('idm export', '-i, --entity-id <id>', 'a/b');
    refused('idm count', '-i, --entity-id <id>', 'a/b');
    refused('journey export', '-i, --entity-id <id>', 'a/b');
  });

  it('keys the table by the command path and the attribute, so another attribute of the command takes none', () => {
    accepted('idm export', '-i, --entity-id <id>', 'a/b');
    refused('idm export', '-j, --thing-id <id>', 'a/b');
  });
});

describe('an id that is a URL gets the check of a name', () => {
  it.each([
    [
      'https://sts.windows.net/f8cdef31-a31e-4b4a-93e4-5f571e91255a/',
      'an entity id',
    ],
    ['https://idp.example.com/metadata?id=1#top', 'a query and a fragment'],
    ['urn:example:idp;v=1', 'a semicolon'],
    ['https://app.example.com/oauth/client-metadata.json', 'a profile id'],
    ['a b', 'a blank inside'],
    ['..', 'two dots: it is looked up, not put into a path'],
  ])('lets %j pass (%s)', (value) => {
    accepted('saml describe', '-i, --entity-id <entity-id>', value);
    accepted('oauth cimd describe', '-i, --profile-id <profile-id>', value);
  });

  it.each([[''], [' '], ['\t']])(
    'refuses %j and says that the value must not be empty',
    (value) => {
      expect(
        refusal('saml describe', '-i, --entity-id <entity-id>', value).message
      ).toBe(emptyRefusal('-i, --entity-id <entity-id>'));
      refused('oauth cimd describe', '-i, --profile-id <profile-id>', value);
    }
  );

  it.each([
    ['https://a/\u0000', 'NUL'],
    ['https://a/\nb', 'a line feed'],
    [true, 'a flag without a value'],
    [3, 'a number'],
  ])('refuses %j (%s)', (value) => {
    expect(
      refusal('saml describe', '-i, --entity-id <entity-id>', value).message
    ).toBe(
      "error: option '-i, --entity-id <entity-id>' argument is invalid. An id is text that is not blank and holds no control character."
    );
    refused('oauth cimd describe', '-i, --profile-id <profile-id>', value);
  });

  it('holds every saml command to it, and no other command', () => {
    for (const path of [
      'saml delete',
      'saml describe',
      'saml export',
      'saml import',
      'saml metadata export',
    ]) {
      accepted(path, '-i, --entity-id <entity-id>', 'https://a/b?c');
    }
    refused('saml cot export', '-i, --cot-id <cot-id>', 'https://a/b?c');
  });
});

describe('an option that has a negation, `--no-<name>`', () => {
  // commander sets the attribute of the option to false when the negation is typed: it is no value that was typed
  // (`admin create-oauth2-client-with-admin-privileges --llt --no-llt-esv` outputs the token instead of storing it)
  const PATH = 'admin create-oauth2-client-with-admin-privileges';
  const FLAGS = '--llt-esv <esv>';
  const NEGATION = ['--no-llt-esv', undefined];
  const REFUSAL = `error: option '${FLAGS}' argument is invalid. An id is put into the path of a request as it is, so it must be a plain name: a plain name is not blank, does not start or end with a blank, is not just a dot, and has no /, \\, ?, #, %, ;, .., control character, lone surrogate, text direction control or invisible separator.`;

  it('lets false pass where the command has the negation of the option', () => {
    accepted(PATH, FLAGS, false, [NEGATION]);
  });

  it.each([['esv-admin-token'], ['esv-x'], ['false']])(
    'still lets %j pass, a value that was typed',
    (value) => {
      accepted(PATH, FLAGS, value, [NEGATION]);
    }
  );

  it.each([['a?b'], ['a/b'], ['a;b'], ['..'], [' '], ['']])(
    'still refuses %j next to the negation',
    (value) => {
      refused(PATH, FLAGS, value, [NEGATION]);
    }
  );

  it.each([
    [true, 'a flag that was given without a value'],
    [7, 'a number'],
    [null, 'null'],
    [['a'], 'a list'],
  ])(
    'still refuses %j (%s) next to the negation: only false is the negation',
    (value) => {
      expect(refusal(PATH, FLAGS, value, [NEGATION]).message).toBe(REFUSAL);
    }
  );

  it('refuses false where the command has no negation of the option, because it is not text', () => {
    expect(refusal(PATH, FLAGS, false).message).toBe(REFUSAL);
  });

  it('refuses false for an option whose negation is the negation of another option', () => {
    // --no-llt-esv excuses the attribute lltEsv only, not every option of the command
    const said = refusal(PATH, FLAGS, 'esv-x', [
      NEGATION,
      ['-i, --client-id <id>', false],
    ]);

    expect(said.message).toContain("option '-i, --client-id <id>'");
  });

  it('finds the negation among the options of the command that runs, whatever its name', () => {
    accepted('a b', '--cache-name <name>', false, [
      ['--no-cache-name', undefined],
    ]);
    refused('a b', '--cache-name <name>', false, [['--no-cache', undefined]]);
  });
});

describe('a name selector is text that is not blank and holds no control character', () => {
  const FLAGS = '-n, --script-name <name>';
  const PATH = 'script describe';

  it.each([
    ['my script', 'a blank inside'],
    ['Is this a name?', 'a question mark'],
    ['/', 'the root realm'],
    ['a/b', 'a slash'],
    ['a#b', 'a hash'],
    ['a;b', 'a semicolon'],
    ['a%2Fb', 'a percent sign'],
    ['..', 'two dots: a name is looked up, never put into a path'],
    [' padded ', 'blanks at both ends'],
    ['a\\b', 'a backslash'],
    ['caf\u00e9', 'a letter with a mark'],
    ['a\u202eb', 'a text direction control: only an id must not hold one'],
    ['a\ud800b', 'a lone surrogate: only an id must not hold one'],
  ])('lets %j pass (%s)', (value) => {
    accepted(PATH, FLAGS, value);
  });

  it.each([
    ['', 'nothing'],
    [' ', 'a blank'],
    ['   ', 'blanks'],
    ['\t', 'a tab'],
    ['\u00a0', 'a no-break space'],
    ['\u3000', 'an ideographic space'],
  ])('refuses %j (%s) and says that the value must not be empty', (value) => {
    const said = refusal(PATH, FLAGS, value);

    expect(said.message).toBe(emptyRefusal(FLAGS));
    expect(said.message).toContain('must not be empty');
    expect(said.code).toBe('commander.invalidArgument');
    expect(said.exitCode).toBe(1);
  });

  it.each([
    ['a\u0000b', 'NUL'],
    ['a\nb', 'a line feed'],
    ['a\u001bb', 'ESC'],
    ['a\u007fb', 'DEL'],
    ['a\u0085b', 'a control character of the second block'],
    [true, 'a flag without a value'],
    [7, 'a number'],
    [null, 'null'],
    [['a'], 'a list'],
  ])('refuses %j (%s)', (value) => {
    const said = refusal(PATH, FLAGS, value);

    expect(said.message).toBe(NAME_REFUSAL);
    expect(said.code).toBe('commander.invalidArgument');
    expect(said.exitCode).toBe(1);
  });

  it.each([
    ['\u200b', 'a zero width space'],
    ['\u2060', 'a word joiner'],
    ['\ufeff', 'a byte order mark'],
    ['\u200b\u2060\ufeff', 'invisible characters only'],
    ['\u200c\u200d', 'joiners only'],
    ['\u2028', 'a line separator'],
    ['\u2029', 'a paragraph separator'],
    ['\u3164', 'a Hangul filler'],
    ['\uffa0', 'a halfwidth Hangul filler'],
    ['\u2800', 'a braille blank'],
    ['\u034f', 'a combining grapheme joiner'],
    // a format character that the Unicode default-ignorable set does not hold: it shows nothing too
    ['\u0600', 'an Arabic number sign'],
    ['\ufff9\ufffa\ufffb', 'interlinear annotation characters'],
    ['\u3164\u2800 \u200b', 'characters that show nothing, of every kind'],
  ])(
    'refuses %j (%s) as an empty value: nothing of it can be seen',
    (value) => {
      expect(refusal(PATH, FLAGS, value).message).toBe(emptyRefusal(FLAGS));
    }
  );

  it.each([
    ['a\u2028b', 'a line separator'],
    ['a\u2029b', 'a paragraph separator'],
  ])('refuses %j (%s) as a name with a control character', (value) => {
    expect(refusal(PATH, FLAGS, value).message).toBe(NAME_REFUSAL);
  });

  it.each([
    ['a\u200bb', 'a zero width space inside'],
    ['\u200ba', 'a zero width space at the start: a name that shows something'],
    ['\u{1F468}\u200D\u{1F469}', 'an emoji sequence with a joiner'],
    ['a\u3164b', 'a Hangul filler inside a longer name'],
    ['\ud55c\u3164\uad6d', 'a Hangul filler between two syllables'],
    ['a\u2800', 'a braille blank after a letter'],
  ])('lets %j pass (%s): a name that shows something', (value) => {
    accepted(PATH, FLAGS, value);
  });

  it('knows a name by `-n`, by `--name` and by a long flag that ends in -name', () => {
    refused('script describe', '-n, --thing <x>', ' ');
    refused('log key create', '--name <name>', ' ');
    refused('realm export', '--realm-name <name>', ' ');
    accepted('script describe', '-N, --nickname <x>', ' ');
    accepted('script describe', '--names <x>', ' ');
  });
});

describe('the message for an empty or blank value names the option that selects all objects, where the command has one', () => {
  const FLAGS = '-i, --journey-id <id>';
  const REFUSE = 'journey delete';

  it('names -a where the command has `-a, --all`', () => {
    expect(refusal(REFUSE, FLAGS, '', [['-a, --all', undefined]]).message).toBe(
      emptyRefusal(FLAGS, '-a')
    );
    expect(
      refusal(REFUSE, '-n, --journey-name <name>', ' ', [
        ['-a, --all', undefined],
      ]).message
    ).toBe(emptyRefusal('-n, --journey-name <name>', '-a'));
  });

  it('names --all where the command has `--all` without a short flag', () => {
    expect(refusal(REFUSE, FLAGS, ' ', [['--all', undefined]]).message).toBe(
      emptyRefusal(FLAGS, '--all')
    );
  });

  it('says only that the value must not be empty or blank where the command has no option that selects all', () => {
    expect(refusal(REFUSE, FLAGS, '').message).toBe(emptyRefusal(FLAGS));
    expect(refusal(REFUSE, FLAGS, '').message).not.toContain('select');
    // an option that is called --all and takes a value does not select all objects
    expect(
      refusal(REFUSE, FLAGS, '', [['--all <what>', undefined]]).message
    ).toBe(emptyRefusal(FLAGS));
    // `-A, --all-separate` is another option
    expect(
      refusal(REFUSE, FLAGS, '', [['-A, --all-separate', undefined]]).message
    ).toBe(emptyRefusal(FLAGS));
  });

  it('says the same for an id, a name, a URL, an id with a slash and an option of the third table', () => {
    const withAll = [['-a, --all', undefined]];
    for (const [path, flags] of [
      ['secretstore mapping delete', '-s, --secret-id <secret-id>'],
      ['script delete', '-n, --script-name <name>'],
      ['saml delete', '-i, --entity-id <entity-id>'],
      ['idm delete', '-i, --entity-id <entity-id>'],
      ['idm schema property delete', '-o, --managed-object <type>'],
      ['realm add-custom-domain', '-d, --domain <name>'],
    ]) {
      expect(refusal(path, flags, '', withAll).message).toBe(
        emptyRefusal(flags, '-a')
      );
      expect(refusal(path, flags, ' ').message).toBe(emptyRefusal(flags));
    }
  });
});

describe('an option that names an object and has no letters of a selector is checked as the third table says', () => {
  it.each([
    ['idm count', '-o, --managed-object <type>', 'alpha_user'],
    ['idm schema object describe', '-o, --managed-object <type>', 'user'],
    ['idm schema property list', '-o, --managed-object <type>', 'alpha_role'],
    ['idm schema property describe', '-p, --property <name>', 'crewMembers'],
    ['idm schema property describe', '-p, --property <name>', 'custom_cabin'],
    ['idm schema property describe', '--sub-property <path>', 'seatCount'],
    ['idm schema property describe', '--sub-property <path>', 'outer.inner'],
    ['idm schema relationship create', '--target-object <type>', 'alpha_user'],
    ['idm schema relationship create', '--reverse-property <name>', 'pilot'],
    [
      'secretstore describe',
      '-t, --secretstore-type <secretstore-type>',
      'GoogleSecretManagerSecretStoreProvider',
    ],
    [
      'secretstore describe',
      '-t, --secretstore-type <secretstore-type>',
      'ESV',
    ],
    ['esv secret version delete', '-v, --version <version>', '3'],
    [
      'script type describe',
      '-c, --context <context>',
      'SCRIPTED_DECISION_NODE',
    ],
    [
      'node type describe',
      '-t, --node-type <node-type>',
      'PasswordCollectorNode',
    ],
    [
      'node type describe',
      '-v, --node-type-version <node-type-version>',
      '1.0',
    ],
    [
      'admin create-oauth2-client-with-admin-privileges',
      '--llt-esv <esv>',
      'esv-admin-token',
    ],
    [
      'admin grant-oauth2-client-admin-privileges',
      '-t, --target <target name or id>',
      'my-client',
    ],
  ])('lets %s %s = %j pass as an id', (path, flags, value) => {
    accepted(path, flags, value);
  });

  it.each([
    ['idm count', '-o, --managed-object <type>'],
    ['idm schema property describe', '-p, --property <name>'],
    ['idm schema property describe', '--sub-property <path>'],
    ['idm schema relationship update', '--target-object <type>'],
    ['idm schema relationship create', '--reverse-property <name>'],
    ['secretstore describe', '-t, --secretstore-type <secretstore-type>'],
    ['esv secret version activate', '-v, --version <version>'],
    ['script type describe', '-c, --context <context>'],
    ['node type describe', '-t, --node-type <node-type>'],
    ['node type describe', '-v, --node-type-version <node-type-version>'],
    ['admin create-oauth2-client-with-admin-privileges', '--llt-esv <esv>'],
    [
      'admin revoke-oauth2-client-admin-privileges',
      '-t, --target <target name or id>',
    ],
  ])('refuses what is not a plain name on %s %s', (path, flags) => {
    for (const value of [
      'a/b',
      'managed/alpha_user',
      '../x',
      'a?b',
      'a#b',
      'a;b',
      'a\\b',
      'a%2Fb',
      ' a',
      'a\u0000b',
      'a\u2028b',
      true,
    ]) {
      expect([value, refusal(path, flags, value)?.message]).toEqual([
        value,
        expect.stringContaining(
          'An id is put into the path of a request as it is'
        ),
      ]);
    }
    for (const value of ['', ' ', '\u200b']) {
      expect(refusal(path, flags, value).message).toBe(emptyRefusal(flags));
    }
  });

  it.each([
    ['realm add-custom-domain', '-d, --domain <name>', 'login.example.com'],
    [
      'secretstore mapping alias create',
      '-a, --alias <alias>',
      'am.services.esv',
    ],
    ['secretstore mapping create', '-a, --aliases <aliases>', 'a,b'],
    ['script export', '-s, --script <script>', 'My Script / v2?'],
    ['app template describe', '-v, --template-version <version>', '3.1'],
    [
      'server export',
      '-u, --server-url <server-url>',
      'https://a.example.com/path?x=1',
    ],
  ])(
    'lets %s %s = %j pass as a name, which is looked up',
    (path, flags, value) => {
      accepted(path, flags, value);
    }
  );

  it.each([
    ['realm add-custom-domain', '-d, --domain <name>'],
    ['script export', '-s, --script <script>'],
    ['app template describe', '-v, --template-version <version>'],
    ['server export', '-u, --server-url <server-url>'],
  ])(
    'refuses what is blank or holds a control character on %s %s',
    (path, flags) => {
      for (const value of ['', ' ', '\t', '\u200b\u2060']) {
        expect(refusal(path, flags, value).message).toBe(emptyRefusal(flags));
      }
      for (const value of ['a\nb', 'a\u2028b', 'a\u0000b', true]) {
        expect(refusal(path, flags, value).message).toBe(
          `error: option '${flags}' argument is invalid. A name is text that is not blank and holds no control character.`
        );
      }
    }
  );

  it('checks a realm as the realm of the command is checked', () => {
    const flags = '--target-realm <realm>';
    for (const value of ['alpha', '/', '/alpha', '/alpha/beta', 'my realm']) {
      accepted('idm remote-proxy setup', flags, value);
    }
    for (const value of [
      '..',
      '/alpha/..',
      '.',
      'a\\b',
      'a?b',
      'a#b',
      'a%2e',
      'a\nb',
      'a\u2028b',
      true,
    ]) {
      expect([
        value,
        refusal('idm remote-proxy setup', flags, value)?.message,
      ]).toEqual([
        value,
        "error: option '--target-realm <realm>' argument is invalid. A realm is '/', a name or a path of names such as /parent/child, never a path of the file system.",
      ]);
    }
    expect(refusal('idm remote-proxy setup', flags, ' ').message).toBe(
      emptyRefusal(flags)
    );
  });

  it('leaves the same flags alone on a command that has no row for them: the row is for one command and one attribute', () => {
    accepted('journey list', '-o, --managed-object <type>', 'a/b');
    accepted('journey list', '-p, --property <name>', 'a/b');
    accepted('journey list', '-d, --domain <name>', ' ');
    accepted('mcp server capabilities', '--domain <domain>', 'a/b');
    accepted('script list', '--context <context>', 'a/b');
    accepted('mapping delete', '-t, --managed-object-type <type>', 'a/b');
  });

  it('leaves a closed set to its choices: the option with a choice has no row', () => {
    accepted('log exporter delete', '-c, --category <category>', 'otlp');
  });
});

describe('an option that names no object is left alone', () => {
  it('lets a transaction id of the log commands hold a slash, which a filter may', () => {
    accepted('log tail', '-t, --transaction-id <txid>', 'a0b1c2/0');
    accepted('log fetch', '-t, --transaction-id <txid>', 'a?b#c');
  });

  it('lets the OAuth client of the login and the service account of the login be anything on every command', () => {
    accepted(
      'journey delete',
      '--login-client-id <client-id>',
      'https://a/b?c'
    );
    accepted('journey delete', '--sa-id <sa-id>', 'a/b?c');
    accepted('anything at all', '--sa-id <sa-id>', 'a/b?c');
    accepted('conn service-account add', '--sa-id <id>', 'a/b?c');
  });

  it('holds the same flags to the rule on a command that has no row for them', () => {
    refused('journey delete', '-t, --transaction-id <txid>', 'a/b');
    refused('journey delete', '--registered-client-id <id>', 'a/b');
    refused('journey delete', '-c, --connector-id <id>', 'a/b');
  });

  it('lets an id be a client of a token request, and a filter, and a credential, as the table says', () => {
    accepted(
      'admin get-access-token',
      '-i, --client-id <id>',
      'https://app.example.com/client.json'
    );
    accepted(
      'admin execute-rfc7523-authz-grant-flow',
      '--client-id <id>',
      'https://app.example.com/client.json'
    );
    accepted(
      'mcp server start',
      '--registered-client-id <client-id>',
      'https://a/b'
    );
    accepted('mapping export', '-c, --connector-id <connector-id>', 'a/b?c');
    accepted('mapping delete', '-c, --connector-id <connector-id>', 'a/b?c');
    accepted('debug journey', '-i, --journey-id <journeyId>', 'a/b?c');
    accepted('debug journey', '-u, --user-id <userId>', 'a/b?c');
    accepted('idm remote-proxy create', '--client-id <client-id>', 'a/b');
    accepted('idm remote-proxy update', '--basic-user-name <user-name>', ' ');
    accepted(
      'idm schema relationship create',
      '--reverse-property-name <name>',
      ' '
    );
    accepted(
      'conn service-account add',
      '--service-account-name <name>',
      ' '
    );
  });

  it('holds an option to the rule that is checked on another command: the row is for one command and one attribute', () => {
    refused(
      'admin grant-oauth2-client-admin-privileges',
      '-i, --client-id <id>',
      'https://a/b'
    );
    refused(
      'admin create-oauth2-client-with-admin-privileges',
      '--client-id <id>',
      'a/b'
    );
    refused('admin get-access-token', '-i, --other-id <id>', 'a/b');
  });

  it('takes the key of a log key as an id, also beside -a', () => {
    const flags = '-i, --key-id <key-id>';
    refused('log key delete', flags, 'a?b');
    refused('log key delete', flags, '^a.*?(b|c)$', [['-a, --all', true]]);
    refused('log key describe', flags, 'a?b', [['-a, --all', true]]);
  });
});

describe('the commands under frodo config pull, push, promote and migrate are left to the record on a selector that is an id or a name, never a path', () => {
  it.each(['pull', 'push', 'promote', 'migrate'])(
    'lets %s take the selector that it takes today',
    (verb) => {
      accepted(`config ${verb} journeys`, '-i, --journey-id <id>', 'a?b/c');
      accepted(`config ${verb} journeys`, '-n, --journey-name <name>', ' ');
      accepted(
        `config ${verb} anything deep`,
        '-i, --journey-id <id>',
        'a?b/c'
      );
    }
  );

  it('answers to the old name of the group as well: the name of a command does not change with its alias', () => {
    const root = new Command('frodo');
    const group = new Command('config').alias('config-manager');
    const verb = new Command('pull');
    const leaf = new Command('journeys');
    root.addCommand(group);
    group.addCommand(verb);
    verb.addCommand(leaf);
    leaf.addOption(new Option('-i, --journey-id <id>'));
    leaf.setOptionValue('journeyId', 'a?b');

    expect(() => refuseInvalidSelectors(leaf)).not.toThrow();
  });

  it('holds the other commands of the group to the rule: delete, export and import, and a command called pull elsewhere', () => {
    refused('config delete', '-i, --journey-id <id>', 'a?b');
    refused('config export', '-i, --journey-id <id>', 'a?b');
    refused('config import', '-i, --journey-id <id>', 'a?b');
    refused('journey pull', '-i, --journey-id <id>', 'a?b');
    refused('pull config', '-i, --journey-id <id>', 'a?b');
  });
});

describe('the message names the option and the rule, and never the value', () => {
  const SECRET = 'S3cr3t?Password/with#stuff';

  it.each([
    ['secretstore mapping delete', '-s, --secret-id <secret-id>'],
    ['idm export', '-i, --entity-id <id>'],
    ['saml describe', '-i, --entity-id <entity-id>'],
    ['script describe', '-n, --script-name <name>'],
  ])(
    '%s %s does not echo the value, in the message or on the error output',
    (path, flags) => {
      const value = path === 'script describe' ? `${SECRET}\u0000` : SECRET;
      const said =
        refusal(path, flags, value) ?? refusal(path, flags, `${value}\u0000`);

      expect(said).toBeDefined();
      expect(said.message).not.toContain('S3cr3t');
      expect(said.written).not.toContain('S3cr3t');
      expect(said.message).toContain(`option '${flags}'`);
      expect(said.message).not.toContain('\u0000');
    }
  );

  it('writes a value that holds a control character without it: the message is fixed text', () => {
    const said = refusal(
      'journey delete',
      '-i, --journey-id <id>',
      '\u001b[31mred\u001b[0m'
    );

    expect(said.message).not.toContain('\u001b');
    expect(said.message).not.toContain('red');
  });
});

describe('the tables', () => {
  it('hold their keys as `<command path>::<attribute>`, sorted, without a duplicate', () => {
    for (const table of [
      SELECTORS_THAT_HOLD_A_SLASH,
      OPTIONS_THAT_NAME_NO_OBJECT,
    ]) {
      const keys = Object.keys(table);
      expect(keys).toEqual([...keys].sort());
      expect(new Set(keys).size).toBe(keys.length);
      for (const key of keys)
        expect(key).toMatch(
          /^(\*|frodo [a-z0-9-]+( [a-z0-9-]+)*)::[A-Za-z0-9]+$/
        );
    }
  });

  it('give every option that names no object a reason, and no option is in both tables', () => {
    for (const [key, row] of Object.entries(OPTIONS_THAT_NAME_NO_OBJECT)) {
      expect(row.why.length).toBeGreaterThan(20);
      expect(SELECTORS_THAT_HOLD_A_SLASH[key]).toBeUndefined();
    }
  });

  it('allow a slash only as a number of names from two to four, or as a URL', () => {
    for (const value of Object.values(SELECTORS_THAT_HOLD_A_SLASH)) {
      expect(value === 'url' || [2, 3, 4].includes(value)).toBe(true);
    }
  });
});

describe('the two calls in the hooks of FrodoCommand', () => {
  // a command of its own (no parent), so that the hooks that run are its own two: a command in the real tree has the
  // hooks of every command above it as well, which run once more after the pass
  function leaf(options = []) {
    const command = new FrodoCommand('frodo selector-test leaf');
    command.addOption(new Option('-i, --thing-id <id>'));
    command.addOption(new Option('--value <value>'));
    let ran = false;
    command.action(() => {
      ran = true;
    });
    command.exitOverride();
    command.configureOutput({ writeOut: () => {}, writeErr: () => {} });
    return { command, ran: () => ran };
  }
  const parse = (command, args) =>
    command.parseAsync(args, { from: 'user' }).then(
      () => undefined,
      (error) => error
    );

  it('refuse a typed value before the pass, which is never run: a typed value opens no picker and no question', async () => {
    resolveInteractiveInputs.mockReset();
    const { command, ran } = leaf();

    const error = await parse(command, ['-i', 'a?b']);

    expect(error.code).toBe('commander.invalidArgument');
    expect(error.exitCode).toBe(1);
    expect(error.message).toContain(
      "option '-i, --thing-id <id>' argument is invalid"
    );
    expect(resolveInteractiveInputs).not.toHaveBeenCalled();
    expect(ran()).toBe(false);
  });

  it('refuse a value that the pass set, after the pass, and the command does not run', async () => {
    resolveInteractiveInputs.mockReset().mockImplementation(async (command) => {
      command.setOptionValueWithSource('thingId', 'a/b', 'cli');
    });
    const { command, ran } = leaf();

    const error = await parse(command, ['--value', 'x']);

    expect(resolveInteractiveInputs).toHaveBeenCalledTimes(1);
    expect(error.code).toBe('commander.invalidArgument');
    expect(error.exitCode).toBe(1);
    expect(error.message).toContain(
      "option '-i, --thing-id <id>' argument is invalid"
    );
    expect(ran()).toBe(false);
  });

  it('let a plain name through, typed or set by the pass, and the command runs', async () => {
    resolveInteractiveInputs.mockReset().mockImplementation(async (command) => {
      if (command.getOptionValue('thingId') === undefined) {
        command.setOptionValueWithSource('thingId', 'zion-login', 'cli');
      }
    });
    const typed = leaf();
    const picked = leaf();

    expect(await parse(typed.command, ['-i', 'zion login'])).toBeUndefined();
    expect(await parse(picked.command, ['--value', 'x'])).toBeUndefined();
    expect(typed.ran()).toBe(true);
    expect(picked.ran()).toBe(true);
    expect(picked.command.getOptionValue('thingId')).toBe('zion-login');
  });
});
