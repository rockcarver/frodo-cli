import { InvalidArgumentError, Option, type Command } from 'commander';
import { isPlainName, PLAIN_NAME_RULE } from '../utils/PlainName.js';
import { withOptionAlias } from './OptionAlias.js';

/**
 * The option that selects one object of a configuration command: `-i,
 * --<type>-id <id>` by its identifier, `-n, --<type>-name <name>` by a name
 * that can change, with the permanent alias `-n, --name` where the command had
 * it (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md,
 * options of the configuration commands).
 *
 * An empty value never selects all objects: a script that passes `-i
 * "$ID"` with an empty variable must not pull, push or delete everything. The
 * value is refused while the command line is parsed, so before the command
 * connects to anything and for every spelling of the option (`-i ""`,
 * `--journey-id=`, the alias `--name ""`); commander names the option in its
 * message and the exit code is 1.
 */

/**
 * The parser of a selector: the value as it was typed, unless it is empty.
 * @param value The value of the option.
 * @returns The value.
 * @throws {InvalidArgumentError} when the value is empty
 */
export function refuseEmptySelector(value: string): string {
  if (value === '') {
    throw new InvalidArgumentError(
      'An empty value never selects all objects: leave the option out to select all.'
    );
  }
  return value;
}

/**
 * Creates the option of a selector, which refuses an empty value.
 * @param flags The flags, `-i, --journey-id <id>`.
 * @param description The description, without the note of the alias.
 * @param aliases Extra spellings that answer to the option, `['-n', '--name']`
 * on `-i`, `['--name']` on `-n`; none for a command that had no `--name`.
 * @returns The option; chain `.conflicts([...])` for the other selector.
 */
export function selectorOption(
  flags: string,
  description: string,
  aliases: string[] = []
): Option {
  const option = new Option(flags, description).argParser(refuseEmptySelector);
  return aliases.length > 0 ? withOptionAlias(option, aliases) : option;
}

/**
 * The check of the value of every selector, for every command, before the command runs (record
 * `an-id-selector-is-a-plain-name-in-every-command`, which extends
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md,
 * a selector is an id or a name, never a path).
 *
 * The library puts an id into the path of a request as it is, and since frodo-lib 5.0.0-66 it refuses a path
 * that leaves its route in one place, the request layer
 * (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0023-a-request-path-that-leaves-its-route-is-refused-in-one-place-before-it-is-sent.md).
 * That layer cannot tell that a value is an id, so it leaves open what is a legal path: a `?` or a `;` in an id
 * (the id `x?y` addresses `x`, so a delete of `x?y` deletes `x`), a `/` on a route that has no row in its table,
 * an empty id, and a value that is not text. The layer that knows that a value is an id is the command line, and
 * this is its check.
 *
 * It recognises a selector by the letters of its option, because most declarations of the commands outside
 * `frodo config` are a plain `new Option(...)` and a check in each would be a check that a new declaration
 * forgets: an option is an ID selector when its short flag is `-i` or its long flag is `--id` or ends in `-id`,
 * and a NAME selector when its short flag is `-n` or its long flag is `--name` or ends in `-name`, and it takes a
 * value. Record 0038 (an entity named by -i or -n gets its picker from the framework) rejected matching by the
 * letters for a picker, where a false match is silent. Here a false match is a refusal that a test names:
 * `test/unit/SelectorOptionsOfTheTree.test.js` pins the class of every option of the command tree, so a new
 * option that has the letters and names no object needs a row in {@link OPTIONS_THAT_NAME_NO_OBJECT}, and a
 * selector that the letters miss is listed there too.
 *
 * - An ID selector must be a plain name (`isPlainName`, which the commands that delete a listed id use): no
 *   `/`, `\`, `?`, `#`, `%`, `;`, `..`, no blank at its start or end, no control character, lone surrogate, text
 *   direction control or invisible separator. The ids of a few routes hold a slash by design: they are listed in
 *   {@link SELECTORS_THAT_HOLD_A_SLASH}, each part is a plain name and there are at most as many parts as the
 *   route has names.
 * - A NAME selector is text that is not blank and holds no control character, and nothing else: a name may
 *   hold a `?`, a `/` (the root realm is called `/`), and blanks. A selector that is a URL, which a command
 *   looks up or encodes into one segment and never puts into a path as it is, gets the same check.
 * - The commands under `frodo config pull|push|promote|migrate` are not checked: record 0059 governs them (it
 *   found the file of a selector by its derived name), and it rejected refusing a selector there.
 *
 * It reads the value that the action will get, so it runs twice in the `preAction` hooks of `FrodoCommand`: for
 * what was typed (before anything prompts or logs in: a typed value that is refused never opens a picker) and
 * for what the resolution pass set (a picked or edited value). No option, flag or environment variable turns it
 * off.
 */

/** Whether a selector is an id or a name. */
type SelectorForm = 'id' | 'name';

/**
 * The ids that hold a slash by design, each with how many names it may have (names joined by `/`), or `'url'`
 * for an id that is a URL, which is looked up or encoded, never put into a path as it is, so only the check of a
 * name applies to it. The key is `<command path>::<option attribute>`, for example `frodo idm export::entityId`.
 *
 * A row is added only with evidence that the platform accepts such an id (a recorded request, an id of a
 * recorded response). On 2026-12-04 the ids that hold a slash in the recorded responses of the test suite were
 * the ids of these routes and nothing else.
 *
 * - `idm` config entity ids, `mapping` ids and global `service` ids: one name, or two names joined by one slash.
 *   The IDM config entity ids are `emailTemplate/...`, `endpoint/...`, `provisioner.openicf/...`, `sync/...`,
 *   `mapping/...`, `ui/...`; the global services are `federation/common`, `federation/multi` and
 *   `federation/saml`. The request layer of the library has a row for the IDM config route with the same
 *   depth (`idm-config`: at most two names, with the evidence that its comment gives); the mapping ids are the
 *   `sync/<name>` and `mapping/<name>` ids of that route; the global service ids have no row, so this is the
 *   only layer that holds them to two names.
 * - `feature` ids: one to four names. The recorded list of the features holds `groups`, `request/access`,
 *   `am/2fa/profiles` and `audit/activity/watchedFields/wildcard`; the route has no row in the library.
 * - `saml` entity ids are URLs (`https://sts.windows.net/<uuid>/`): the library finds the provider by a query
 *   filter on its `entityId` and puts the base64 `_id` of the provider into the path, so the id typed is never a
 *   path segment, and a URL holds `?`, `#` and `;`.
 * - `oauth cimd` profile ids are URLs that the library encodes into one segment and checks itself
 *   (`checkCIMDProfileId`, and a row of its request layer for the escaped slash).
 *
 * No other command reaches a route that holds more names: `connector -i` is one name (the connector
 * configuration without its `provisioner.openicf/` prefix), and no selector of this command line addresses an
 * IDM system object (`system/<system>/<type>/<id>`).
 */
export const SELECTORS_THAT_HOLD_A_SLASH: Readonly<
  Record<string, number | 'url'>
> = {
  'frodo feature describe::featureId': 4,
  'frodo feature install::featureId': 4,
  'frodo feature validate::featureId': 4,
  'frodo idm delete::id': 2,
  'frodo idm export::entityId': 2,
  'frodo idm import::entityId': 2,
  'frodo mapping delete::mappingId': 2,
  'frodo mapping export::mappingId': 2,
  'frodo mapping import::mappingId': 2,
  'frodo mapping rename::mappingId': 2,
  'frodo oauth cimd delete::profileId': 'url',
  'frodo oauth cimd describe::profileId': 'url',
  'frodo oauth cimd export::profileId': 'url',
  'frodo oauth cimd import::profileId': 'url',
  'frodo saml delete::entityId': 'url',
  'frodo saml describe::entityId': 'url',
  'frodo saml export::entityId': 'url',
  'frodo saml import::entityId': 'url',
  'frodo saml metadata export::entityId': 'url',
  'frodo service delete::id': 2,
  'frodo service export::serviceId': 2,
  'frodo service import::serviceId': 2,
};

/** Why an option that has the letters of a selector names no object, and until when. */
type NoObjectRow = {
  /** Why the value is not the id or the name of an object of the tenant. */
  why: string;
  /** The attribute of another option that, once it has a value, makes this option a filter. */
  whenSet?: string;
};

/**
 * The options that have the letters of a selector and name no object, so that no check of an id or a name
 * applies. The key is `<command path>::<option attribute>`, or `*::<option attribute>` for an option that every
 * command has. A new option that has the letters of a selector and is not one gets a row here; the test that
 * walks the command tree fails until it has one.
 */
export const OPTIONS_THAT_NAME_NO_OBJECT: Readonly<
  Record<string, NoObjectRow>
> = {
  '*::loginClientId': {
    why: 'the OAuth client of the interactive login, not an object that the command acts on',
  },
  '*::saId': {
    why: 'the service account of the login (a UUID that is sent as a claim, not in a path); on `conn service-account add` it names the account in the local connection profile',
  },
  'frodo admin execute-rfc7523-authz-grant-flow::clientId': {
    why: 'the client id of a token request, sent in the body and never in a path; it may be a URL',
  },
  'frodo admin get-access-token::clientId': {
    why: 'the client id of a token request, sent in the body and never in a path; it may be a URL',
  },
  'frodo conn service-account add::name': {
    why: 'the name of a service account profile in the local connection file, never sent to a tenant',
  },
  'frodo conn service-account describe::name': {
    why: 'the name of a service account profile in the local connection file, never sent to a tenant',
  },
  'frodo conn service-account remove::name': {
    why: 'the name of a service account profile in the local connection file, never sent to a tenant',
  },
  'frodo debug journey::journeyId': {
    why: 'a case-insensitive substring that filters the log lines, not a journey',
  },
  'frodo debug journey::userId': {
    why: 'a case-insensitive substring that filters the log lines, not a user',
  },
  'frodo idm remote-proxy create::basicUserName': {
    why: 'the user name of the basic authentication that the proxy is given, a credential',
  },
  'frodo idm remote-proxy create::clientId': {
    why: 'the client id of the bearer authentication that the proxy is given, a credential',
  },
  'frodo idm remote-proxy setup::clientId': {
    why: 'the client id of the bearer authentication that the proxy is given, a credential',
  },
  'frodo idm remote-proxy update::basicUserName': {
    why: 'the user name of the basic authentication that the proxy is given, a credential',
  },
  'frodo idm remote-proxy update::clientId': {
    why: 'the client id of the bearer authentication that the proxy is given, a credential',
  },
  'frodo idm schema relationship create::reversePropertyName': {
    why: 'the name of a property in the schema, a key of a JSON object, not an object',
  },
  'frodo idm schema relationship update::reversePropertyName': {
    why: 'the name of a property in the schema, a key of a JSON object, not an object',
  },
  'frodo log fetch::transactionId': {
    why: 'a filter on the log lines; a transaction id holds a slash (`<id>/0`)',
  },
  'frodo log key delete::keyId': {
    why: 'a regular expression that selects the keys to delete, while -a is given',
    whenSet: 'all',
  },
  'frodo log tail::transactionId': {
    why: 'a filter on the log lines; a transaction id holds a slash (`<id>/0`)',
  },
  'frodo mapping delete::connectorId': {
    why: 'a filter that limits the mappings, not an object that the command acts on',
  },
  'frodo mapping export::connectorId': {
    why: 'a filter that limits the mappings, not an object that the command acts on',
  },
  'frodo mcp server start::registeredClientId': {
    why: 'the client id that the identity provider has registered for the server; it may be a URL',
  },
};

/** The commands of `frodo config` that the check leaves alone: record 0059 governs their selectors. */
const CONFIG_COMMANDS_OUT_OF_THE_CHECK = ['pull', 'push', 'promote', 'migrate'];

/** The names of a command and its ancestors, the root first. */
function namesOf(command: Command): string[] {
  const names: string[] = [];
  let current: Command | null = command;
  while (current) {
    if (current.name()) names.unshift(current.name());
    current = current.parent;
  }
  return names;
}

/** Whether the command is one of `frodo config pull|push|promote|migrate`, whose selectors record 0059 governs. */
function isConfigManagerCommand(names: string[]): boolean {
  return names.some(
    (name, index) =>
      name === 'config' &&
      CONFIG_COMMANDS_OUT_OF_THE_CHECK.includes(names[index + 1])
  );
}

/**
 * Whether an option is the selector of an id or of a name by its letters, and takes a value.
 * @param option The option of a command.
 * @returns `'id'` for `-i`, `--id` and `--<x>-id`, `'name'` for `-n`, `--name` and `--<x>-name`, otherwise undefined.
 */
function formOf(option: Option): SelectorForm | undefined {
  if (option.negate || !(option.required || option.optional)) return undefined;
  const long = option.long ?? '';
  if (option.short === '-i' || /^--(?:.+-)?id$/.test(long)) return 'id';
  if (option.short === '-n' || /^--(?:.+-)?name$/.test(long)) return 'name';
  return undefined;
}

/** The count of names as a word, for the message. */
const NUMBER_WORDS: Readonly<Record<number, string>> = {
  2: 'two',
  3: 'three',
  4: 'four',
};

/** Text that holds no control character; an empty or blank value has been refused before this is asked. */
function isUsableText(value: unknown): boolean {
  return typeof value === 'string' && !/\p{Cc}/u.test(value);
}

/**
 * What is wrong with the value of a selector.
 * @param form Whether the option is an id or a name.
 * @param value What the command will get.
 * @param row The row of the table of the ids that hold a slash, when the option has one.
 * @returns The sentence that says the rule, or undefined when the value is fine.
 */
function problemOf(
  form: SelectorForm,
  value: unknown,
  row: number | 'url' | undefined
): string | undefined {
  // an empty or blank value has a rule of its own, so that the message says plainly what is wrong: a script
  // that passes `-i "$ID"` with an empty variable must not turn the selection of one object into all
  if (typeof value === 'string' && value.trim() === '') {
    return 'The value must not be empty or blank: an empty value never selects all objects, so leave the option out to select all.';
  }
  if (form === 'name') {
    return isUsableText(value)
      ? undefined
      : 'A name is text that is not blank and holds no control character.';
  }
  if (row === 'url') {
    return isUsableText(value)
      ? undefined
      : 'An id is text that is not blank and holds no control character.';
  }
  const put = 'An id is put into the path of a request as it is, so it must be';
  if (row === undefined) {
    return typeof value === 'string' && isPlainName(value)
      ? undefined
      : `${put} a plain name: ${PLAIN_NAME_RULE}.`;
  }
  const parts = typeof value === 'string' ? value.split('/') : [];
  return parts.length > 0 && parts.length <= row && parts.every(isPlainName)
    ? undefined
    : `${put} a plain name, or at most ${NUMBER_WORDS[row] ?? row} plain names written name/name: ${PLAIN_NAME_RULE}.`;
}

/**
 * Refuses the command, with exit code 1, when the value of one of its selectors is not what the selector may
 * be (see the comment above for the rules). Nothing is sent, the command does not log in and does not
 * prompt for it. The message names the option and the rule and never holds the value: a value can hold a
 * control character, or be a secret that was typed in the wrong place.
 * @param actionCommand The concrete command that runs.
 */
export function refuseInvalidSelectors(actionCommand: Command): void {
  const names = namesOf(actionCommand);
  if (isConfigManagerCommand(names)) return;
  const path = names.join(' ');
  for (const option of actionCommand.options) {
    const form = formOf(option);
    if (!form) continue;
    const attribute = option.attributeName();
    const value = actionCommand.getOptionValue(attribute);
    if (value === undefined) continue;
    const key = `${path}::${attribute}`;
    const noObject =
      OPTIONS_THAT_NAME_NO_OBJECT[key] ??
      OPTIONS_THAT_NAME_NO_OBJECT[`*::${attribute}`];
    if (
      noObject &&
      (!noObject.whenSet || actionCommand.getOptionValue(noObject.whenSet))
    ) {
      continue;
    }
    const problem = problemOf(form, value, SELECTORS_THAT_HOLD_A_SLASH[key]);
    if (problem) {
      actionCommand.error(
        `error: option '${option.flags}' argument is invalid. ${problem}`,
        { exitCode: 1, code: 'commander.invalidArgument' }
      );
    }
  }
}
