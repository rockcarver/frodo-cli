import { InvalidArgumentError, Option, type Command } from 'commander';
import { realmFolderOf } from '../utils/ConfigTreePath.js';
import {
  holdsControlCharacter,
  isBlankText,
  isPlainName,
  PLAIN_NAME_RULE,
} from '../utils/PlainName.js';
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
 * value is refused before the command connects to anything and for every
 * spelling of the option (`-i ""`, `--journey-id=`, the alias `--name ""`),
 * and the exit code is 1. On the commands under `frodo config pull`, `push`,
 * `promote` and `migrate` the parser of the option refuses it while the command
 * line is parsed, and commander names the option in its message. On every other
 * command the parser lets the value through and the check of the selectors below
 * refuses it, with the one message that every empty or blank value has.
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
 * The check of the value of every selector, for every command, before the command runs (the record
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command, which extends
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
 * value. The record
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md
 * (an entity named by -i or -n gets its picker from the framework) rejected matching by the letters for a
 * picker, where a false match is silent. Here a false match is a refusal that a test names:
 * `test/unit/SelectorOptionsOfTheTree.test.js` pins the class of every option of the command tree, so a new
 * option that has the letters and names no object needs a row in {@link OPTIONS_THAT_NAME_NO_OBJECT}.
 *
 * A few options name an object and do not have the letters (`-o --managed-object`, `-t --secretstore-type`,
 * `-v --version` of a secret, `-p --property`): they are the rows of {@link OPTIONS_THAT_NAME_AN_OBJECT}, and the
 * same test pins every other option that takes a value, each with the reason that it names no object, so that
 * a new option is looked at and a selector that the letters miss does not slip by.
 *
 * - An ID selector must be a plain name (`isPlainName`, which the commands that delete a listed id use): no
 *   `/`, `\`, `?`, `#`, `%`, `;`, `..`, no blank at its start or end, no control character, lone surrogate, text
 *   direction control or invisible separator. The ids of a few routes hold a slash by design: they are listed in
 *   {@link SELECTORS_THAT_HOLD_A_SLASH}, each part is a plain name and there are at most as many parts as the
 *   route has names.
 * - A NAME selector is text that is not blank (a text of invisible characters is blank) and holds no control
 *   character (a line or paragraph separator is one), and nothing else: a name may hold a `?`, a `/` (the root
 *   realm is called `/`), and blanks. A selector that is a URL, which a command looks up or encodes into one
 *   segment and never puts into a path as it is, gets the same check.
 * - A REALM selector is a realm as the realm of the command is: `/`, a name or a path of names.
 * - The commands under `frodo config pull|push|promote|migrate` are not checked: the record
 *   https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md
 *   governs them (it found the file of a selector by its derived name), and it rejected refusing a selector there.
 *
 * It reads the value that the action will get, so it runs twice in the `preAction` hooks of `FrodoCommand`: for
 * what was typed (before anything prompts or logs in: a typed value that is refused never opens a picker) and
 * for what the resolution pass set (a picked or edited value). No option, flag or environment variable turns it
 * off.
 */

/** What a selector is: an id, a name, or a realm. */
type SelectorForm = 'id' | 'name' | 'realm';

/**
 * The selectors that are given once for each object (`-i <id> -i <id>`), whose value is therefore a list: each
 * value of the list is checked as the value of a selector is. A list is refused for every other selector.
 */
export const SELECTORS_GIVEN_ONCE_FOR_EACH_OBJECT: ReadonlySet<string> =
  new Set([
    'frodo security journal list::findingId',
    'frodo security mitigate::findingId',
    'frodo security revert::findingId',
  ]);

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
 *   `am/2fa/profiles` and `audit/activity/watchedFields/wildcard`; the route has no row in the library. A
 *   cloud feature id is one name, and the library refuses a slash in one. `uninstall` takes the ids of the
 *   same list, so that an IDM id reaches the refusal that says why it cannot be uninstalled.
 * - `saml` entity ids are URLs (`https://sts.windows.net/<uuid>/`): the library finds the provider by a query
 *   filter on its `entityId` and puts the base64 `_id` of the provider into the path, so the id typed is never a
 *   path segment, and a URL holds `?`, `#` and `;`.
 * - `oauth cimd` profile ids are URLs that the library encodes into one segment before it sends them, and it
 *   checks them as well, with a row of its request layer for the escaped slash.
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
  'frodo feature uninstall::featureId': 4,
  'frodo feature validate::featureId': 4,
  'frodo idm delete::entityId': 2,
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
  'frodo service delete::serviceId': 2,
  'frodo service export::serviceId': 2,
  'frodo service import::serviceId': 2,
};

/** Why an option that has the letters of a selector names no object, and until when. */
type NoObjectRow = {
  /** Why the value is not the id or the name of an object of the tenant. */
  why: string;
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
  'frodo admin remove-static-user-mapping::subId': {
    why: 'a subject that is compared with the static user mappings of the authentication configuration, never put into a path; a subject may be a URL or hold a slash',
  },
  'frodo conn service-account add::serviceAccountName': {
    why: 'the name of a service account profile in the local connection file, never sent to a tenant',
  },
  'frodo conn service-account describe::serviceAccountName': {
    why: 'the name of a service account profile in the local connection file, never sent to a tenant',
  },
  'frodo conn service-account remove::serviceAccountName': {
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

/**
 * The options that name an object and do not have the letters of a selector, so that the check applies to them
 * as to a selector. The key is `<command path>::<option attribute>`, as in the two other tables. The value says
 * what the option is: an `'id'` is put into the path of a request, so it is a plain name; a `'name'` is looked up
 * or written into a body, so it is text that is not blank and holds no control character; a `'realm'` is a
 * realm. An option that has the letters of a selector is checked without a row, and the ids of such an option
 * that hold a slash are in {@link SELECTORS_THAT_HOLD_A_SLASH}, which has no row for an option of this table: none
 * of the values below holds a slash.
 *
 * A row is added when what the command does with the value is read in its code and the legal values are known:
 *
 * - `-o --managed-object` of `idm count` and of the `idm schema object|property|relationship` commands: the
 *   managed object type is one name (`alpha_user`, `user`, `alpha_role`) that the library puts into
 *   `/openidm/managed/<type>` and `/openidm/schema/managed/<type>`, and it refuses a type that is not one name
 *   on its side as well; a type `managed/alpha_user` would address `/managed/managed/alpha_user`.
 * - `--target-object` of `idm schema relationship create|update`: the managed object type that a relationship
 *   points to, one name; the library writes it as `managed/<type>`, and reads the reverse property under it.
 * - `-p --property` and `--sub-property` of `idm schema property|relationship`, and `--reverse-property` of
 *   `relationship create`: a property of a managed object. The relationship commands put it into
 *   `/openidm/schema/managed/<type>/properties/<name>`; the flat property commands navigate the JSON of
 *   `config/managed` by that key, which the platform does not constrain, so a `%`, a `;` or a blank at the edge
 *   would be a legal key and is refused all the same: one option has one rule on every command, and no property
 *   name of the recordings is refused. A nested property is written `outer.inner`, which is a plain name.
 * - `-t --secretstore-type` of `secretstore`: the type of a secret store (`ESV`,
 *   `GoogleSecretManagerSecretStoreProvider`), a segment of `secrets/stores/<type>/<id>`.
 * - `-v --version` of `esv secret version activate|deactivate|delete`: the number of a version, a segment of
 *   `/environment/secrets/<id>/versions/<version>`.
 * - `-c --context` of `script type describe`: a scripting context (`SCRIPTED_DECISION_NODE`), the segment of
 *   `/contexts/<context>`.
 * - `-t --node-type` and `-v --node-type-version` of `node type describe`: the type and the version of a standard
 *   node (`PasswordCollectorNode`, `1.0`), segments of `nodes/<type>/<version>`.
 * - `--llt-esv` of `admin create-oauth2-client-with-admin-privileges`: the id of the secret that the token is
 *   stored in, a segment of `/environment/secrets/<id>`. Its negation `--no-llt-esv` sets the value to `false`,
 *   which is not a typed value (see {@link refuseInvalidSelectors}).
 * - `--auth-service` of `feature validate`: the name of an authentication tree (a journey, `Login`). The library
 *   reads it with `getTree({ id })`, so it is a segment of `.../authenticationtrees/trees/<id>`, and writes it as
 *   the password grant authentication service of the OAuth 2.0 provider that the repair creates.
 * - `-t --target` of `admin grant|revoke-oauth2-client-admin-privileges`: a hidden spelling of `-i --client-id`
 *   (`options.clientId || options.target` is the client the command acts on).
 * - `-a --alias` and `-a --aliases` of `secretstore mapping`, `-d --domain` of `realm add|remove-custom-domain`,
 *   `-s --script` of `script export|import` (the deprecated spelling of `-n --script-name`), `-v --template-version`
 *   of `app template describe` and `-u --server-url` of `server export|import`: names that the command writes
 *   into a body or looks up in what the tenant or the catalog lists, never a segment of a path.
 * - `--target-realm` of `idm remote-proxy setup`: the realm of the OAuth2 client on the receiving tenant.
 * - `--realm` of `security baseline accept`: the realm whose findings the command accepts (a baseline holds the findings of
 *   every realm).
 *
 * What the command does with the value of every option that is in no table is in
 * `test/unit/SelectorOptionsOfTheTree.test.js`, next to the reason that the option names no object.
 */
export const OPTIONS_THAT_NAME_AN_OBJECT: Readonly<
  Record<string, SelectorForm>
> = {
  'frodo admin create-oauth2-client-with-admin-privileges::lltEsv': 'id',
  'frodo admin grant-oauth2-client-admin-privileges::target': 'id',
  'frodo admin revoke-oauth2-client-admin-privileges::target': 'id',
  'frodo app template describe::templateVersion': 'name',
  'frodo esv secret version activate::version': 'id',
  'frodo esv secret version deactivate::version': 'id',
  'frodo esv secret version delete::version': 'id',
  'frodo feature validate::authService': 'id',
  'frodo idm count::managedObject': 'id',
  'frodo idm remote-proxy setup::targetRealm': 'realm',
  'frodo idm schema object create::managedObject': 'id',
  'frodo idm schema object delete::managedObject': 'id',
  'frodo idm schema object describe::managedObject': 'id',
  'frodo idm schema object export::managedObject': 'id',
  'frodo idm schema object update::managedObject': 'id',
  'frodo idm schema property create::managedObject': 'id',
  'frodo idm schema property create::property': 'id',
  'frodo idm schema property create::subProperty': 'id',
  'frodo idm schema property delete::managedObject': 'id',
  'frodo idm schema property delete::property': 'id',
  'frodo idm schema property delete::subProperty': 'id',
  'frodo idm schema property describe::managedObject': 'id',
  'frodo idm schema property describe::property': 'id',
  'frodo idm schema property describe::subProperty': 'id',
  'frodo idm schema property export::managedObject': 'id',
  'frodo idm schema property export::property': 'id',
  'frodo idm schema property import::managedObject': 'id',
  'frodo idm schema property import::property': 'id',
  'frodo idm schema property list::managedObject': 'id',
  'frodo idm schema property list::property': 'id',
  'frodo idm schema property list::subProperty': 'id',
  'frodo idm schema property update::managedObject': 'id',
  'frodo idm schema property update::property': 'id',
  'frodo idm schema property update::subProperty': 'id',
  'frodo idm schema relationship create::managedObject': 'id',
  'frodo idm schema relationship create::property': 'id',
  'frodo idm schema relationship create::reverseProperty': 'id',
  'frodo idm schema relationship create::targetObject': 'id',
  'frodo idm schema relationship delete::managedObject': 'id',
  'frodo idm schema relationship delete::property': 'id',
  'frodo idm schema relationship describe::managedObject': 'id',
  'frodo idm schema relationship describe::property': 'id',
  'frodo idm schema relationship export::managedObject': 'id',
  'frodo idm schema relationship export::property': 'id',
  'frodo idm schema relationship import::managedObject': 'id',
  'frodo idm schema relationship import::property': 'id',
  'frodo idm schema relationship list::managedObject': 'id',
  'frodo idm schema relationship update::managedObject': 'id',
  'frodo idm schema relationship update::property': 'id',
  'frodo idm schema relationship update::targetObject': 'id',
  'frodo node type describe::nodeType': 'id',
  'frodo node type describe::nodeTypeVersion': 'id',
  'frodo security baseline accept::check': 'id',
  'frodo security baseline accept::realm': 'realm',
  'frodo realm add-custom-domain::domain': 'name',
  'frodo realm remove-custom-domain::domain': 'name',
  'frodo script export::script': 'name',
  'frodo script import::script': 'name',
  'frodo script type describe::context': 'id',
  'frodo secretstore delete::secretstoreType': 'id',
  'frodo secretstore describe::secretstoreType': 'id',
  'frodo secretstore export::secretstoreType': 'id',
  'frodo secretstore import::secretstoreType': 'id',
  'frodo secretstore mapping alias activate::alias': 'name',
  'frodo secretstore mapping alias activate::secretstoreType': 'id',
  'frodo secretstore mapping alias create::alias': 'name',
  'frodo secretstore mapping alias create::secretstoreType': 'id',
  'frodo secretstore mapping alias delete::alias': 'name',
  'frodo secretstore mapping alias delete::secretstoreType': 'id',
  'frodo secretstore mapping alias list::secretstoreType': 'id',
  'frodo secretstore mapping create::aliases': 'name',
  'frodo secretstore mapping create::secretstoreType': 'id',
  'frodo secretstore mapping delete::secretstoreType': 'id',
  'frodo secretstore mapping list::secretstoreType': 'id',
  'frodo server export::serverUrl': 'name',
  'frodo server import::serverUrl': 'name',
};

/** The commands of `frodo config` that the check leaves alone, whose selectors the record on a selector that is an id or a name, never a path, governs. */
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

/**
 * Whether the command is one of `frodo config pull|push|promote|migrate`, whose selectors the record
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md
 * governs. A command that is built on its own is named with its whole path (`frodo config pull agents`), so the
 * path is read as one text.
 */
function isConfigManagerCommand(names: string[]): boolean {
  return new RegExp(
    `(?:^|\\s)config (?:${CONFIG_COMMANDS_OUT_OF_THE_CHECK.join('|')})(?:\\s|$)`
  ).test(names.join(' '));
}

/**
 * The parser that `FrodoCommand` gives an option declared with {@link selectorOption} (or with
 * {@link refuseEmptySelector} as its parser) when it registers it on a command. A command that the check of the
 * selectors covers leaves an empty value to that check, which refuses it before the command runs with the one
 * message that every refusal of an empty or blank value has, and names the flag that selects all objects where
 * the command has one; a parser cannot know that flag. The commands under `frodo config pull|push|promote|migrate`
 * are not checked, so their option keeps refusing an empty value while the command line is parsed. The function
 * that it returns is named, so that `test/unit/SelectorOptionsOfTheTree.test.js` finds every option that depends on
 * the check for an empty value and sees that the check covers it.
 * @param command The command that the option is registered on.
 * @returns The parser of the option.
 */
export function emptySelectorParserOf(
  command: Command
): (value: string) => string {
  return function emptyValueIsLeftToTheCheck(value) {
    return isConfigManagerCommand(namesOf(command))
      ? refuseEmptySelector(value)
      : value;
  };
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
  return typeof value === 'string' && !holdsControlCharacter(value);
}

/**
 * The flag that selects all objects on a command, when it has one: `-a` of `-a, --all`.
 * @param command The command that runs.
 * @returns The short flag of `--all` or, without one, its long flag; undefined when the command has no `--all`.
 */
function selectAllFlagOf(command: Command): string | undefined {
  const all = command.options.find(
    (option) => option.long === '--all' && !(option.required || option.optional)
  );
  return all ? (all.short ?? all.long) : undefined;
}

/**
 * What is wrong with the value of a selector.
 * @param form Whether the option is an id, a name or a realm.
 * @param value What the command will get.
 * @param row The row of the table of the ids that hold a slash, when the option has one.
 * @param selectAll The flag of the command that selects all objects, when it has one.
 * @returns The sentence that says the rule, or undefined when the value is fine.
 */
function problemOf(
  form: SelectorForm,
  value: unknown,
  row: number | 'url' | undefined,
  selectAll: string | undefined
): string | undefined {
  // an empty or blank value has a rule of its own, so that the message says plainly what is wrong: a script
  // that passes `-i "$ID"` with an empty variable must not turn the selection of one object into all. A text
  // of invisible characters shows nothing and is blank as well.
  if (typeof value === 'string' && isBlankText(value)) {
    return selectAll
      ? `The value must not be empty or blank: an empty value never selects all objects, so use ${selectAll} to select all.`
      : 'The value must not be empty or blank.';
  }
  if (form === 'name') {
    return isUsableText(value)
      ? undefined
      : 'A name is text that is not blank and holds no control character.';
  }
  if (form === 'realm') {
    return typeof value === 'string' && isRealm(value)
      ? undefined
      : "A realm is '/', a name or a path of names such as /parent/child, never a path of the file system.";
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

/** Whether a text is a realm as the realm of a command is: `/`, a name or a path of names. */
function isRealm(value: string): boolean {
  try {
    realmFolderOf(value);
    return !holdsControlCharacter(value);
  } catch {
    return false;
  }
}

/**
 * Whether the command has the negation `--no-<name>` of the option with this attribute. Commander gives the
 * attribute the value `false` when the negation is typed, and that is not a typed value: the command is asking
 * for the thing that the option sets to be left out (`--no-llt-esv`: output the token instead of storing it).
 * The partner is found in the options of the command that runs, so a new negation needs no row anywhere.
 * @param command The command that runs.
 * @param attribute The attribute of the option, as `attributeName()` gives it.
 * @returns True if the command has a negated option for the attribute.
 */
function hasNegation(command: Command, attribute: string): boolean {
  return command.options.some(
    (option) => option.negate && option.attributeName() === attribute
  );
}

/**
 * Refuses the command, with exit code 1, when the value of one of its selectors is not what the selector may
 * be (see the comment above for the rules). Nothing is sent, the command does not log in and does not
 * prompt for it. The message names the option and the rule and never holds the value: a value can hold a
 * control character, or be a secret that was typed in the wrong place. A value of `false` is refused like any
 * value that is not text, except where the command has the negation `--no-<name>` of the option: there commander
 * has set it, and it is no value that was typed.
 * @param actionCommand The concrete command that runs.
 */
export function refuseInvalidSelectors(actionCommand: Command): void {
  const names = namesOf(actionCommand);
  if (isConfigManagerCommand(names)) return;
  const path = names.join(' ');
  const selectAll = selectAllFlagOf(actionCommand);
  for (const option of actionCommand.options) {
    if (option.negate || !(option.required || option.optional)) continue;
    const attribute = option.attributeName();
    const key = `${path}::${attribute}`;
    const form = formOf(option) ?? OPTIONS_THAT_NAME_AN_OBJECT[key];
    if (!form) continue;
    const value = actionCommand.getOptionValue(attribute);
    if (value === undefined) continue;
    // `--no-<name>` sets the attribute to false: the negation of the option, not a value that was typed
    if (value === false && hasNegation(actionCommand, attribute)) continue;
    if (
      OPTIONS_THAT_NAME_NO_OBJECT[key] ??
      OPTIONS_THAT_NAME_NO_OBJECT[`*::${attribute}`]
    ) {
      continue;
    }
    // a selector that is given once for each object holds a list: each of its values is checked as one
    const values: unknown[] =
      SELECTORS_GIVEN_ONCE_FOR_EACH_OBJECT.has(key) && Array.isArray(value)
        ? value
        : [value];
    const problem = values
      .map((one) =>
        problemOf(form, one, SELECTORS_THAT_HOLD_A_SLASH[key], selectAll)
      )
      .find(Boolean);
    if (problem) {
      actionCommand.error(
        `error: option '${option.flags}' argument is invalid. ${problem}`,
        { exitCode: 1, code: 'commander.invalidArgument' }
      );
    }
  }
}
