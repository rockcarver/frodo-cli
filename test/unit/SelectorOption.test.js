import { describe, expect, it } from '@jest/globals';
import { Command, Option } from 'commander';
import { FrodoCommand } from '../../src/cli/FrodoCommand.ts';
import { getOptionAliases } from '../../src/cli/OptionAlias.ts';
import {
  emptySelectorParserOf,
  refuseEmptySelector,
  selectorOption,
} from '../../src/cli/SelectorOption.ts';

/**
 * The option of a selector (`-i, --<type>-id`, `-n, --<type>-name`) refuses an
 * empty value while the command line is parsed, so that a variable that
 * expands to nothing (`-i "$ID"`) can never turn the selection of one object
 * into all objects, whatever the command does with the value:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md
 * (options of the configuration commands). The rows of the real commands are
 * checked in ConfigManagerSelectors.test.js.
 */

const strict = (command) =>
  command
    .exitOverride()
    .configureOutput({ writeErr: () => {}, writeOut: () => {} });

/** A command with the identifier selector and the alias `-n, --name`. */
function commandWith(Base = Command, name = 'frodo test pull journeys') {
  const command = strict(new Base(name));
  command.addOption(
    selectorOption('-i, --journey-id <id>', 'Journey id.', ['-n', '--name'])
  );
  command.action(() => {});
  return command;
}

const parse = (command, args) => {
  command.parse(args, { from: 'user' });
  return command.opts();
};

describe('refuseEmptySelector', () => {
  it('returns a value as it was typed', () => {
    expect(refuseEmptySelector('x')).toBe('x');
    expect(refuseEmptySelector(' ')).toBe(' ');
    expect(refuseEmptySelector('0')).toBe('0');
  });

  it('refuses an empty value, and says that an empty value never selects all', () => {
    expect(() => refuseEmptySelector('')).toThrow(
      /An empty value never selects all objects/
    );
  });
});

describe('emptySelectorParserOf', () => {
  it('refuses an empty value for a command under config pull, push, promote and migrate, and lets any value through for another command', () => {
    const configCommand = new Command('frodo config pull journeys');
    const other = new Command('frodo journey delete');

    expect(() => emptySelectorParserOf(configCommand)('')).toThrow(
      /An empty value never selects all objects/
    );
    expect(emptySelectorParserOf(configCommand)('x')).toBe('x');
    expect(emptySelectorParserOf(other)('')).toBe('');
    expect(emptySelectorParserOf(other)(' ')).toBe(' ');
    expect(emptySelectorParserOf(other)('x')).toBe('x');
  });
});

describe('selectorOption', () => {
  it('creates an option with the flags and the description, and no alias by default', () => {
    const option = selectorOption('-i, --journey-id <id>', 'Journey id.');

    expect(option.flags).toBe('-i, --journey-id <id>');
    expect(option.description).toBe('Journey id.');
    expect(getOptionAliases(option)).toEqual([]);
  });

  it('gives the alias, and the note at the end of the description', () => {
    const option = selectorOption('-i, --journey-id <id>', 'Journey id.', [
      '-n',
      '--name',
    ]);

    expect(getOptionAliases(option)).toEqual(['-n', '--name']);
    expect(option.description).toBe('Journey id. (alias: -n, --name)');
  });

  it.each([
    ['-i', ''],
    ['--journey-id', ''],
    ['-n', ''],
    ['--name', ''],
  ])(
    'refuses %s with an empty value, naming the option, before any action runs',
    (flag, value) => {
      const command = commandWith();
      let ran = false;
      command.action(() => {
        ran = true;
      });

      let error;
      try {
        command.parse([flag, value], { from: 'user' });
      } catch (caught) {
        error = caught;
      }

      expect(error?.code).toBe('commander.invalidArgument');
      expect(error.exitCode).toBe(1);
      expect(error.message).toContain("option '-i, --journey-id <id>'");
      expect(error.message).toContain(
        'An empty value never selects all objects'
      );
      expect(ran).toBe(false);
    }
  );

  it.each([['--journey-id='], ['--name=']])(
    'refuses %s, an empty value with an equals sign',
    (flag) => {
      expect(() => parse(commandWith(), [flag])).toThrow(
        /An empty value never selects all objects/
      );
    }
  );

  it('refuses it through FrodoCommand, which clones every option, at once for a command under config pull', () => {
    expect(() =>
      parse(commandWith(FrodoCommand, 'frodo config pull journeys'), ['-n', ''])
    ).toThrow(/An empty value never selects all objects: leave the option out/);
  });

  it('leaves an empty value to the check of the selectors on a FrodoCommand that is not under config pull, push, promote or migrate, which says the one message', () => {
    // the value is parsed as it was typed; refuseInvalidSelectors refuses it in the hook, before the action
    for (const verb of ['pull', 'push', 'promote', 'migrate']) {
      expect(() =>
        parse(commandWith(FrodoCommand, `frodo config ${verb} journeys`), [
          '-i',
          '',
        ])
      ).toThrow(
        /An empty value never selects all objects: leave the option out/
      );
    }
    for (const name of [
      'frodo journey delete',
      'frodo journey import',
      'frodo config export journeys',
      'frodo test pull journeys',
    ]) {
      const command = commandWith(FrodoCommand, name);
      command.addOption(new Option('-a, --all', 'All.'));
      expect(() => parse(command, ['-i', ''])).toThrow(
        "error: option '-i, --journey-id <id>' argument is invalid. The value must not be empty or blank: an empty value never selects all objects, so use -a to select all."
      );
      expect(() =>
        parse(commandWith(FrodoCommand, name), ['--name', ' '])
      ).toThrow(
        "error: option '-i, --journey-id <id>' argument is invalid. The value must not be empty or blank."
      );
    }
  });

  describe('with the path of the command made of its parents', () => {
    // the option is added to the leaf before the leaf is added to its parents, as src/app.ts builds the tree, so the
    // parser has to read the path of the command when it runs
    const chain = (names) => {
      let child = strict(new FrodoCommand(names[names.length - 1]));
      child.addOption(selectorOption('-i, --journey-id <id>', 'Journey id.'));
      child.action(() => {});
      const leaf = child;
      for (const name of names.slice(0, -1).reverse()) {
        const parent = strict(new Command(name));
        parent.addCommand(child);
        child = parent;
      }
      return { root: child, leaf };
    };

    it.each(['pull', 'push', 'promote', 'migrate'])(
      'refuses an empty value under config %s, with the older text of the parser',
      (verb) => {
        const { root } = chain(['frodo', 'config', verb, 'journeys']);

        expect(() =>
          root.parse(['config', verb, 'journeys', '-i', ''], { from: 'user' })
        ).toThrow(
          /An empty value never selects all objects: leave the option out/
        );
      }
    );

    it.each([
      ['frodo journey delete', ['frodo', 'journey', 'delete']],
      [
        'frodo config export journeys',
        ['frodo', 'config', 'export', 'journeys'],
      ],
      ['frodo test pull journeys', ['frodo', 'test', 'pull', 'journeys']],
    ])(
      'passes an empty value under %s on to the check of the selectors, which says the one message',
      (label, names) => {
        const { root } = chain(names);

        expect(() =>
          root.parse([...names.slice(1), '-i', ''], { from: 'user' })
        ).toThrow(
          "error: option '-i, --journey-id <id>' argument is invalid. The value must not be empty or blank."
        );
      }
    );
  });

  it('takes a value that is not empty, in every spelling', () => {
    for (const args of [
      ['-i', 'x'],
      ['--name', 'x'],
      ['-n', ' '],
    ]) {
      expect(parse(commandWith(), args).journeyId).toBe(args[1]);
    }
  });

  it('is what the option of a plain commander Option does not do: an empty value passes without it', () => {
    const command = strict(new Command('x'));
    command.addOption(new Option('-i, --journey-id <id>', 'Journey id.'));
    command.action(() => {});

    expect(parse(command, ['-i', '']).journeyId).toBe('');
  });
});
