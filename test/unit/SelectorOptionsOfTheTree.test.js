import { beforeAll, describe, expect, it } from '@jest/globals';
import { leafCommands, loadCommandTree } from '../utils/CommandExamples.js';

const { FrodoStubCommand } = await import('../../src/cli/FrodoCommand.ts');
const {
  OPTIONS_THAT_NAME_AN_OBJECT,
  OPTIONS_THAT_NAME_NO_OBJECT,
  refuseInvalidSelectors,
  SELECTORS_GIVEN_ONCE_FOR_EACH_OBJECT,
  SELECTORS_THAT_HOLD_A_SLASH,
} = await import('../../src/cli/SelectorOption.ts');

/**
 * Every option of every command of the real tree that takes a value, and the answer that refuseInvalidSelectors
 * (src/cli/SelectorOption.ts) gives for it. The function recognises a selector by the letters of its option, because
 * most declarations are a plain `new Option(...)` and a check in each would be a check that a new declaration forgets
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0067-an-id-selector-is-a-plain-name-in-every-command.md,
 * an id selector is a plain name in every command). The record
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md
 * (an entity named by -i or -n gets its picker from the framework) rejected matching by the letters for a picker,
 * where a false match is silent. Here a false match is a refusal, and this test is the decider that the record on
 * an id selector in every command named. It pins
 *
 * - every distinct selector option that has the letters, outside the commands left to the record on a selector that is an id or a name, never a path (SIGNATURES), so
 *   that a new option with the letters of a selector fails here until somebody has looked at it, and says whether it
 *   is an id or a name;
 * - every option that names an object and has no such letters (PINNED_OBJECT_ROWS: a managed object type, a property,
 *   the type of a secret store, the version of a secret ...), the third table of the function;
 * - every other option that takes a value, one by one: it is a closed set (argChoices), or it is in the third table,
 *   or it is on the list of the options that name no object (NOT_AN_OBJECT), each with the reason. A new option of
 *   any spelling that is none of the three fails the test, so that an option that names an object and has other
 *   letters (`-o`, `-t`, `--property`) is looked at when it is added;
 * - the tables, as a copy that a change to them must repeat on purpose (PINNED_SLASH_ROWS, PINNED_NO_OBJECT_ROWS,
 *   PINNED_OBJECT_ROWS);
 * - the behaviour of the function on every option of the tree, with a value that it must refuse and one that it must
 *   let pass, for the class that the pins give the option.
 *
 * The commands under `frodo config pull|push|promote|migrate` are left out of the check on purpose
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0059-a-selector-is-an-id-or-a-name-never-a-path.md,
 * a selector is an id or a name, never a path). The tree is built as src/app.ts builds it, under one root called
 * `frodo`, so that the path of a command is the one that the tables use.
 */

const HOW_TO_FIX_A_NEW_OPTION =
  'A new option has the letters of a selector (-i, --id, --<x>-id, -n, --name, --<x>-name) and takes a value, so ' +
  'refuseInvalidSelectors checks it. Decide what it is. A selector that is an id or a name: add its signature to ' +
  'SIGNATURES in this file. An option that names no object (a filter, a credential, a client id of a token request): ' +
  'add a row to OPTIONS_THAT_NAME_NO_OBJECT in src/cli/SelectorOption.ts with the reason, and to ' +
  'PINNED_NO_OBJECT_ROWS here. An id that holds a slash on purpose: a row in SELECTORS_THAT_HOLD_A_SLASH, with ' +
  'its evidence, and in PINNED_SLASH_ROWS here.';

const HOW_TO_CLASSIFY_A_NEW_VALUE_OPTION =
  'A new option takes a value and has none of the letters of a selector. Decide what it is. An option that names an ' +
  'object (an id that is put into a path, a name that is looked up, a realm): add a row to ' +
  'OPTIONS_THAT_NAME_AN_OBJECT in src/cli/SelectorOption.ts, with the legal values in its comment, and to ' +
  'PINNED_OBJECT_ROWS here. An option that names no object (a file, a number, a credential, a URL, a filter, free ' +
  'text): add its flags and the reason to NOT_AN_OBJECT here. A closed set of values is declared with `choices`, and ' +
  'needs nothing.';

/** The reviewed set of selector options outside `frodo config pull|push|promote|migrate`: `<id or name> <flags> -> <attribute>`. */
const SIGNATURES = [
  'id --client-id -> clientId',
  'id --login-client-id -> loginClientId',
  'id --registered-client-id -> registeredClientId',
  'id --run-id -> runId',
  'id --sa-id -> saId',
  'id --script-id -> scriptId',
  'id --set-id -> setId',
  'id -c, --connector-id -> connectorId',
  'id -i, --agent-id -> agentId',
  'id -i, --app-id -> appId',
  'id -i, --check-id -> checkId',
  'id -i, --client-id -> clientId',
  'id -i, --connector-id -> connectorId',
  'id -i, --cors-id -> corsId',
  'id -i, --cot-id -> cotId',
  'id -i, --endpoint-id -> endpointId',
  'id -i, --entity-id -> entityId',
  'id -i, --event-id -> eventId',
  'id -i, --exporter-id -> exporterId',
  'id -i, --feature-id -> featureId',
  'id -i, --finding-id -> findingId',
  'id -i, --idp-id -> idpId',
  'id -i, --issuer-id -> issuerId',
  'id -i, --journey-id -> journeyId',
  'id -i, --key-id -> keyId',
  'id -i, --locale-id -> localeId',
  'id -i, --mapping-id -> mappingId',
  'id -i, --node-id -> nodeId',
  'id -i, --policy-id -> policyId',
  'id -i, --preset-id -> presetId',
  'id -i, --profile-id -> profileId',
  'id -i, --proxy-id -> proxyId',
  'id -i, --realm-id -> realmId',
  'id -i, --role-id -> roleId',
  'id -i, --schedule-id -> scheduleId',
  'id -i, --scope-id -> scopeId',
  'id -i, --script-id -> scriptId',
  'id -i, --secret-id -> secretId',
  'id -i, --secretstore-id -> secretstoreId',
  'id -i, --server-id -> serverId',
  'id -i, --service-id -> serviceId',
  'id -i, --set-id -> setId',
  'id -i, --setting-id -> settingId',
  'id -i, --software-publisher-id -> softwarePublisherId',
  'id -i, --sub-id -> subId',
  'id -i, --template-id -> templateId',
  'id -i, --theme-id -> themeId',
  'id -i, --type-id -> typeId',
  'id -i, --variable-id -> variableId',
  'id -i, --version-id -> versionId',
  'id -i, --workflow-id -> workflowId',
  'id -s, --secret-id -> secretId',
  'id -t, --transaction-id -> transactionId',
  'id -u, --user-id -> userId',
  'name --basic-user-name -> basicUserName',
  'name --reverse-property-name -> reversePropertyName',
  'name --script-name -> scriptName',
  'name --service-account-name -> serviceAccountName',
  'name -n, --app-name -> appName',
  'name -n, --event-name -> eventName',
  'name -n, --name -> name',
  'name -n, --node-name -> nodeName',
  'name -n, --realm-name -> realmName',
  'name -n, --role-name -> roleName',
  'name -n, --scope-name -> scopeName',
  'name -n, --script-name -> scriptName',
  'name -n, --template-name -> templateName',
  'name -n, --theme-name -> themeName',
  'name -n, --type-name -> typeName',
];

/**
 * The options that take a value, have no letters of a selector, are not a closed set and name no object, each with
 * the reason, keyed by their flags. An option of the tree that is none of these, a closed set or a row of
 * PINNED_OBJECT_ROWS fails the test, so that an option that names an object and has other letters is looked at.
 */
const NOT_AN_OBJECT = {
  '--alias <name>': 'the alias of a connection profile in the local file',
  '--allowed-hosts <host...>':
    'host header values of the server that is started, a setting of that server',
  '--as-of <date>': 'the day of a preview of the security findings',
  '--authentication-header-overrides <headers>':
    'a JSON map of headers of a connection profile',
  '--authentication-service <service>':
    'the name of the authentication service or tree to log in with, kept in the local profile',
  '--backup-dir <dir>': 'a folder',
  '--basic-password [secret]': 'a credential',
  '--bind-host <host>': 'a host of the server that is started',
  '--catalogue <file...>': 'local customer catalogue layer files',
  '--checks <id...>': 'a filter that limits the security checks to run',
  '--claims-config <file>': 'a file',
  '--clear <command-path>':
    'a command path that names saved defaults in the local file',
  '--client-secret [secret]': 'a credential',
  '--configuration-header-overrides <headers>':
    'a JSON map of headers of a connection profile',
  '--context <context>':
    'a filter on the scripts that are listed or exported, matched in memory against what the tenant lists',
  '--default <value>':
    'a default value, parsed as JSON and written into a body',
  '--derive-fields <csv>': 'a list of fields, written into a body',
  '--derive-from-relationship <name>':
    'a property of the schema, a key of a JSON object written into a body',
  '--description <description>': 'free text',
  '--description <text>': 'free text',
  '--domain <domain>':
    'a filter on the domains of the capabilities that the server lists',
  '--enum <csv>': 'a list of values, written into a body',
  '--enum-titles <csv>': 'a list of labels, written into a body',
  '--env-file <file>': 'a file',
  '--evaluator-version <version>':
    'a filter on the scripts that are listed or exported, matched in memory',
  '--exclude-domains <domain...>':
    'a filter on the capability domains of the server that is started',
  '--expires <date>': 'an acknowledgement expiry date',
  '--external-idp-audience <audience>':
    'a claim that tokens are validated against',
  '--external-idp-issuer <url>': 'a URL of a third-party provider',
  '--families <name...>': 'a filter that limits the security check families to run',
  '--icon <icon>': 'free text, written into a body',
  '--idm-host <idm-host>': 'a URL',
  '--include <type>':
    'a name from a short list of what a whole-configuration delete or reset adds to its default (the ESV secrets, a guarded settings type), checked against that list before the login, never an object that is looked up',
  '--include-domains <domain...>':
    'a filter on the capability domains of the server that is started',
  '--instance-url <url>': 'a URL',
  '--iss <issuer>': 'a claim of a token that is generated, typically a URL',
  '--jwk-file <file>': 'a file',
  '--label <text>': 'free text, written into a body',
  '--limit <n>': 'a number',
  '--llt-scope <scope>':
    'the scopes that a token is requested with, sent in the body of the token request',
  '--llt-ttl <ttl>': 'a number of seconds',
  '--log-api-key <key>': 'a credential',
  '--log-api-secret [secret]': 'a credential',
  '--login-redirect-uri <redirect-uri>': 'a URL',
  '--login-scope <scope>':
    'the scopes of the OAuth2 login, sent in the body of the request',
  '--max-body-size <bytes>': 'a number',
  '--max-concurrent-requests <n>': 'a number',
  '--mcp-auth-token <secret>': 'a credential',
  '--oauth-forward-resource [uri]': 'a URI that the server forwards',
  '--oauth-scope <scope...>': 'scopes that the server advertises',
  '--object-type <type>': 'a filter on the capabilities that the server lists',
  '--on-retrieve-script <file>': 'a file',
  '--on-store-script <file>': 'a file',
  '--owner <who>': 'the free-text owner of a baseline acknowledgement',
  '--param <assignment>':
    'a parameter of a mitigation as <check>.<name>=<value>: it is checked against the loaded checks and put into no request',
  '--passphrase <passphrase>': 'a credential',
  '--password [password]': 'a credential',
  '--policy <file>': 'a local security policy override file',
  '--port <port>': 'a number',
  '--preset <built-in|file>':
    'the name of a built-in preset or the file of one, read and checked before the login; never an object of the tenant',
  '--private-key <file>': 'a file',
  '--profile <name|file>':
    'the id of a bundled or local security profile, or a local profile file: nothing of it is put into a request',
  '--public-url <url>': 'a URL',
  '--query-fields <csv>': 'a list of fields, written into a body',
  '--query-filter <filter>':
    'a query filter that is written into the schema of a relationship, never put into a path',
  '--reason <text>': 'the free-text reason for a baseline acknowledgement',
  '--reverse-description <text>': 'free text',
  '--reverse-query-fields <csv>': 'a list of fields, written into a body',
  '--reverse-title <text>': 'free text',
  '--sa-jwk-file <file>': 'a file',
  '--scope <scope>': 'a scope claim of a token that is generated',
  '--scope <scopes>': 'scopes of the proxy authentication, written into a body',
  '--sort-keys <csv>': 'the keys of a JSON object',
  '--source <host url>': 'a URL',
  '--sub <subject>': 'the subject claim of a token that is generated',
  '--target <host url>': 'a URL',
  '--templates <file>': 'a file',
  '--timeout <seconds>': 'a number of seconds',
  '--title <text>': 'free text',
  '--token-endpoint <url>': 'a URL',
  '--username <username>': 'a credential',
  '--value <value>': 'the value of a secret or a variable, written into a body',
  '--variable-type <variable-type>':
    'the type of a variable, written into a body',
  '-D, --directory <directory>': 'a folder',
  '-E, --env <key=value>': 'an environment value, not an object',
  '-O, --output-file <file>': 'a file',
  '-T, --timeout <seconds>': 'a number of seconds',
  '-b, --baseline <file>': 'a local security baseline file',
  '-b, --begin-timestamp <beginTs>': 'a time',
  '-c, --sources <sources>':
    'a filter on the log sources, sent as a query parameter of the log request',
  '-e, --end-timestamp <endTs>': 'a time',
  '-e, --entities-file <entities-file>': 'a file',
  '-f, --file <file...>': 'local layer files to validate',
  '-f, --file <file>': 'a file',
  '-f, --file [file]': 'a file',
  '-f, --query-filter <filter exp>': 'a query expression for the log request',
  '-l, --level <level>': 'a log level filter',
  '-o, --override-version <version>':
    'a version of the deployment that overrides the detected one',
  '-p, --prefix <prefix>':
    'a filter on the names of the scripts that are listed, matched in memory',
  '-s, --client-secret [secret]': 'a credential',
  '-s, --search-string <ss>': 'a filter for the log request',
  '-t, --managed-object-type <managed-object-type>':
    'a filter on the mappings, matched in memory against what the tenant lists',
};

/**
 * The options that name an object and have no letters of a selector, as the third table must have them, with what
 * each is: an `id` (a plain name), a `name` (text that is not blank and has no control character) or a `realm`. The
 * legal values of each are in the comment of OPTIONS_THAT_NAME_AN_OBJECT.
 */
const PINNED_OBJECT_ROWS = {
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

/** The ids that hold a slash by design, as the table must have them. */
const PINNED_SLASH_ROWS = {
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

/** The options that name no object, as the table must have them, with the option that makes one a filter. */
const PINNED_NO_OBJECT_ROWS = {
  '*::loginClientId': undefined,
  '*::saId': undefined,
  'frodo admin execute-rfc7523-authz-grant-flow::clientId': undefined,
  'frodo admin get-access-token::clientId': undefined,
  'frodo admin remove-static-user-mapping::subId': undefined,
  'frodo conn service-account add::serviceAccountName': undefined,
  'frodo conn service-account describe::serviceAccountName': undefined,
  'frodo conn service-account remove::serviceAccountName': undefined,
  'frodo debug journey::journeyId': undefined,
  'frodo debug journey::userId': undefined,
  'frodo idm remote-proxy create::basicUserName': undefined,
  'frodo idm remote-proxy create::clientId': undefined,
  'frodo idm remote-proxy setup::clientId': undefined,
  'frodo idm remote-proxy update::basicUserName': undefined,
  'frodo idm remote-proxy update::clientId': undefined,
  'frodo idm schema relationship create::reversePropertyName': undefined,
  'frodo idm schema relationship update::reversePropertyName': undefined,
  'frodo log fetch::transactionId': undefined,
  'frodo log tail::transactionId': undefined,
  'frodo mapping delete::connectorId': undefined,
  'frodo mapping export::connectorId': undefined,
  'frodo mcp server start::registeredClientId': undefined,
};

const CONFIG_COMMANDS = ['pull', 'push', 'promote', 'migrate'];

/** The letters of a selector, written again here so that the test does not trust the function it tests. */
function formOf(option) {
  if (option.negate || !(option.required || option.optional)) return undefined;
  const long = option.long ?? '';
  if (option.short === '-i' || /^--(?:.+-)?id$/.test(long)) return 'id';
  if (option.short === '-n' || /^--(?:.+-)?name$/.test(long)) return 'name';
  return undefined;
}

const signatureOf = (option) =>
  `${formOf(option)} ${option.short ? `${option.short}, ` : ''}${option.long} -> ${option.attributeName()}`;

const pathOf = (command) => {
  const names = [];
  for (let c = command; c; c = c.parent) names.unshift(c.name());
  return names.join(' ');
};

const isConfigCommand = (path) =>
  new RegExp(`^frodo config (${CONFIG_COMMANDS.join('|')})( |$)`).test(path);

let leaves = [];
/** Every option with the letters of a selector: { leaf, path, option, key, config } */
let selectors = [];
/** Every option that takes a value, has no letters of a selector and is no negation, outside config pull|push|promote|migrate. */
let otherValueOptions = [];

beforeAll(async () => {
  const { groups } = await loadCommandTree();
  const root = new FrodoStubCommand('frodo');
  for (const group of groups) root.addCommand(group);
  leaves = leafCommands(root);
  otherValueOptions = leaves.flatMap((leaf) =>
    leaf.options
      .filter(
        (option) =>
          !formOf(option) &&
          !option.negate &&
          (option.required || option.optional) &&
          !isConfigCommand(pathOf(leaf))
      )
      .map((option) => {
        const path = pathOf(leaf);
        return {
          leaf,
          path,
          option,
          form: PINNED_OBJECT_ROWS[`${path}::${option.attributeName()}`],
          key: `${path}::${option.attributeName()}`,
          config: false,
        };
      })
  );
  selectors = leaves.flatMap((leaf) =>
    leaf.options
      .filter((option) => formOf(option))
      .map((option) => {
        const path = pathOf(leaf);
        return {
          leaf,
          path,
          option,
          form: formOf(option),
          key: `${path}::${option.attributeName()}`,
          config: isConfigCommand(path),
        };
      })
  );
});

/** What the pins say that an option is. */
function classOf({ key, option, form, config }) {
  if (config) return 'config';
  const attribute = option.attributeName();
  const noObject = [key, `*::${attribute}`].find(
    (k) => k in PINNED_NO_OBJECT_ROWS
  );
  if (noObject !== undefined) {
    return 'no object';
  }
  if (key in PINNED_OBJECT_ROWS) return `object ${PINNED_OBJECT_ROWS[key]}`;
  if (key in PINNED_SLASH_ROWS) {
    return PINNED_SLASH_ROWS[key] === 'url'
      ? 'url'
      : `${PINNED_SLASH_ROWS[key]} names`;
  }
  return form;
}

/** Runs the function on the leaf with the option set to the value, and answers whether it refused. */
function refuses(selector, value, others = {}) {
  const { leaf, option } = selector;
  const attribute = option.attributeName();
  const restore = [attribute, ...Object.keys(others)].map((name) => [
    name,
    leaf.getOptionValue(name),
    leaf.getOptionValueSource(name),
  ]);
  leaf.exitOverride();
  leaf.configureOutput({ writeOut: () => {}, writeErr: () => {} });
  leaf.setOptionValueWithSource(attribute, value, 'cli');
  for (const [name, other] of Object.entries(others)) {
    leaf.setOptionValueWithSource(name, other, 'cli');
  }
  try {
    refuseInvalidSelectors(leaf);
    return false;
  } catch (error) {
    if (error.code !== 'commander.invalidArgument' || error.exitCode !== 1)
      throw error;
    return true;
  } finally {
    for (const [name, previous, source] of restore) {
      leaf.setOptionValueWithSource(name, previous, source);
    }
  }
}

describe('the selector options of the command tree', () => {
  it('finds the commands and the options of the tree, the commands under config pull, push, promote and migrate among them', () => {
    expect(leaves.length).toBeGreaterThan(400);
    expect(selectors.length).toBeGreaterThan(900);
    expect(selectors.filter((s) => s.config).length).toBeGreaterThan(200);
    expect(selectors.filter((s) => !s.config).length).toBeGreaterThan(700);
    expect(
      selectors.filter((s) => !s.config && s.form === 'name').length
    ).toBeGreaterThan(30);
    expect(new Set(selectors.map((s) => s.path)).size).toBeGreaterThan(300);
  });

  it('has exactly the reviewed selector options outside config pull, push, promote and migrate', () => {
    const found = [
      ...new Set(
        selectors.filter((s) => !s.config).map((s) => signatureOf(s.option))
      ),
    ].sort();
    const added = found.filter((signature) => !SIGNATURES.includes(signature));
    const gone = SIGNATURES.filter((signature) => !found.includes(signature));
    if (added.length > 0 || gone.length > 0) {
      throw new Error(
        `${added.length > 0 ? `Not reviewed yet:\n  ${added.join('\n  ')}\n\n${HOW_TO_FIX_A_NEW_OPTION}\n` : ''}` +
          `${gone.length > 0 ? `No longer in the tree, remove from SIGNATURES:\n  ${gone.join('\n  ')}\n` : ''}`
      );
    }
    expect(found).toEqual(SIGNATURES);
  });

  // a selector that collects a list and is not in the table refuses every value that is typed
  it('lists every selector that is given once for each object, whose value is a list, and no other', () => {
    // an option with a closed set of values takes one of them, and refuses the dummy value
    const collects = ({ option }) =>
      !option.argChoices &&
      (option.parseArg
        ? Array.isArray(option.parseArg('a', undefined))
        : option.variadic);
    expect(
      selectors
        .filter((selector) => !selector.config && collects(selector))
        .map((selector) => selector.key)
        .sort()
    ).toEqual([...SELECTORS_GIVEN_ONCE_FOR_EACH_OBJECT].sort());
  });

  it('keeps SIGNATURES sorted, without a duplicate', () => {
    expect(SIGNATURES).toEqual([...SIGNATURES].sort());
    expect(new Set(SIGNATURES).size).toBe(SIGNATURES.length);
  });

  it('has every other option that takes a value in the third table, among the closed sets or on the list of the options that name no object', () => {
    const unclassified = otherValueOptions
      .filter(
        (o) =>
          !(o.key in PINNED_OBJECT_ROWS) &&
          !(o.option.argChoices?.length > 0) &&
          !(o.option.flags in NOT_AN_OBJECT)
      )
      .map((o) => `${o.key}   (${o.option.flags})`);
    if (unclassified.length > 0) {
      throw new Error(
        `Not classified yet:\n  ${[...new Set(unclassified)].sort().join('\n  ')}\n\n${HOW_TO_CLASSIFY_A_NEW_VALUE_OPTION}\n`
      );
    }
    expect(unclassified).toEqual([]);
  });

  it('puts an option in one place only: the third table, a closed set or the list of the options that name no object', () => {
    for (const o of otherValueOptions) {
      const places = [
        o.key in PINNED_OBJECT_ROWS,
        o.option.argChoices?.length > 0,
        o.option.flags in NOT_AN_OBJECT,
      ].filter(Boolean).length;
      expect([o.key, places]).toEqual([o.key, 1]);
    }
  });

  it('has no stale entry on the list of the options that name no object, and keeps it sorted', () => {
    const present = new Set(otherValueOptions.map((o) => o.option.flags));
    for (const flags of Object.keys(NOT_AN_OBJECT)) {
      expect([flags, present.has(flags)]).toEqual([flags, true]);
      expect([flags, NOT_AN_OBJECT[flags].length > 3]).toEqual([flags, true]);
    }
    expect(Object.keys(NOT_AN_OBJECT)).toEqual(
      [...Object.keys(NOT_AN_OBJECT)].sort()
    );
  });

  it('counts the options of the tree that are in each place, so that a branch of the test above is not dead', () => {
    const inTable = otherValueOptions.filter(
      (o) => o.key in PINNED_OBJECT_ROWS
    );
    const closed = otherValueOptions.filter(
      (o) => o.option.argChoices?.length > 0
    );
    const named = otherValueOptions.filter(
      (o) => o.option.flags in NOT_AN_OBJECT
    );
    expect(inTable.length).toBe(Object.keys(PINNED_OBJECT_ROWS).length);
    expect(closed.length).toBeGreaterThan(300);
    expect(named.length).toBeGreaterThan(500);
    expect(new Set(inTable.map((o) => o.option.flags)).size).toBe(22);
    expect(new Set(named.map((o) => o.option.flags)).size).toBe(
      Object.keys(NOT_AN_OBJECT).length
    );
  });
});

describe('the tables', () => {
  it('are the pinned ones: a row is added or taken away on purpose, in both places', () => {
    expect(SELECTORS_THAT_HOLD_A_SLASH).toEqual(PINNED_SLASH_ROWS);
    expect(OPTIONS_THAT_NAME_AN_OBJECT).toEqual(PINNED_OBJECT_ROWS);
    expect(Object.keys(OPTIONS_THAT_NAME_NO_OBJECT).sort()).toEqual(
      Object.keys(PINNED_NO_OBJECT_ROWS).sort()
    );
  });

  it('have no stale row: every row is an option that a command of the tree has, outside config', () => {
    const outside = selectors.filter((s) => !s.config);
    for (const key of [
      ...Object.keys(PINNED_SLASH_ROWS),
      ...Object.keys(PINNED_NO_OBJECT_ROWS),
    ]) {
      const hits = key.startsWith('*::')
        ? outside.filter((s) => s.option.attributeName() === key.slice(3))
        : outside.filter((s) => s.key === key);
      expect([key, hits.length > 0]).toEqual([key, true]);
    }
    for (const key of Object.keys(PINNED_OBJECT_ROWS)) {
      expect([key, otherValueOptions.some((o) => o.key === key)]).toEqual([
        key,
        true,
      ]);
    }
  });

  it('give the third table only to an option that has no letters of a selector, is no closed set and is on no other table', () => {
    for (const key of Object.keys(PINNED_OBJECT_ROWS)) {
      expect([key, selectors.some((s) => s.key === key)]).toEqual([key, false]);
      expect([key, key in PINNED_SLASH_ROWS]).toEqual([key, false]);
      const option = otherValueOptions.find((o) => o.key === key).option;
      expect([key, option.argChoices?.length > 0]).toEqual([key, false]);
      expect([key, option.flags in NOT_AN_OBJECT]).toEqual([key, false]);
      expect(['id', 'name', 'realm']).toContain(PINNED_OBJECT_ROWS[key]);
    }
  });

  it('give a slash only to an id', () => {
    for (const key of Object.keys(PINNED_SLASH_ROWS)) {
      expect([key, selectors.find((s) => s.key === key).form]).toEqual([
        key,
        'id',
      ]);
    }
  });

  it('cover every option that leaves its empty value to the check: a selector that is made with selectorOption is an id, a name, an id with a slash or a row of the third table', () => {
    // FrodoCommand.addOption gives such an option a parser that lets an empty value through on a command that is
    // checked (see emptySelectorParserOf); an option of that kind that no table or letters make a selector would
    // let an empty variable through
    const left = [...selectors, ...otherValueOptions].filter(
      (s) =>
        !s.config && s.option.parseArg?.name === 'emptyValueIsLeftToTheCheck'
    );
    expect(left.length).toBeGreaterThan(20);
    for (const s of left) {
      const klass = classOf(s);
      expect([s.key, klass === 'no object' || klass === 'config']).toEqual([
        s.key,
        false,
      ]);
      expect([s.key, refuses(s, ' ')]).toEqual([s.key, true]);
    }
  });

  it('keep the options of a command that is a filter on one command and an id on another apart', () => {
    // --client-id: a credential of the proxy and the client of a token request are left alone, the client that a
    // command creates or changes is an id that is put into a path
    const classOfOptionOf = (path, flags) =>
      classOf(
        selectors.find(
          (s) => s.path === path && s.option.flags.startsWith(flags)
        )
      );
    expect(
      classOfOptionOf('frodo admin get-access-token', '-i, --client-id')
    ).toBe('no object');
    expect(
      classOfOptionOf(
        'frodo admin grant-oauth2-client-admin-privileges',
        '-i, --client-id'
      )
    ).toBe('id');
    expect(
      classOfOptionOf(
        'frodo admin create-oauth2-client-with-admin-privileges',
        '--client-id'
      )
    ).toBe('id');
    expect(
      classOfOptionOf('frodo idm remote-proxy create', '--client-id')
    ).toBe('no object');
  });
});

describe('the answer of refuseInvalidSelectors for every option of the tree', () => {
  it('is what the pins say, for an id, an id with a slash, a URL, a name, a filter and a command left to the record on a selector that is an id or a name, never a path', () => {
    const classes = new Map();
    for (const selector of [
      ...selectors,
      ...otherValueOptions.filter((o) => o.key in PINNED_OBJECT_ROWS),
    ]) {
      const klass = classOf(selector);
      classes.set(klass, (classes.get(klass) ?? 0) + 1);
      const at = (verdict) => [selector.key, klass, verdict];
      const outcome = (value, others) => refuses(selector, value, others);
      const names = (n) => Array.from({ length: n }, () => 'n').join('/');

      switch (klass) {
        case 'config':
        case 'no object':
          expect(
            at([outcome('a?b/c#d;e'), outcome(' '), outcome(true)])
          ).toEqual(at([false, false, false]));
          break;
        case 'url':
          expect(
            at([
              outcome('https://a/b?c#d;e'),
              outcome(names(6)),
              outcome(' '),
              outcome(true),
              outcome(''),
            ])
          ).toEqual(at([false, false, true, true, true]));
          break;
        case 'id':
        case 'object id':
          expect(
            at([
              outcome('plain-id'),
              outcome('a?b'),
              outcome('a#b'),
              outcome('a;b'),
              outcome('a/b'),
              outcome('a\\b'),
              outcome('..'),
              outcome(' a'),
              outcome(' '),
              outcome(true),
            ])
          ).toEqual(
            at([false, true, true, true, true, true, true, true, true, true])
          );
          break;
        case 'name':
        case 'object name':
          expect(
            at([
              outcome('a name? with/odd #chars;'),
              outcome('/'),
              outcome(' '),
              outcome('a\nb'),
              outcome('a\u2028b'),
              outcome('\u200b\u2060'),
              outcome(true),
            ])
          ).toEqual(at([false, false, true, true, true, true, true]));
          break;
        case 'object realm':
          expect(
            at([
              outcome('alpha'),
              outcome('/'),
              outcome('/alpha/beta'),
              outcome('..'),
              outcome('/alpha/../root'),
              outcome('a\\b'),
              outcome('a?b'),
              outcome('a\nb'),
              outcome(' '),
              outcome(''),
              outcome(true),
            ])
          ).toEqual(
            at([
              false,
              false,
              false,
              true,
              true,
              true,
              true,
              true,
              true,
              true,
              true,
            ])
          );
          break;
        default: {
          // `<n> names`
          const n = Number(klass.split(' ')[0]);
          expect(
            at([
              outcome(names(1)),
              outcome(names(n)),
              outcome(names(n + 1)),
              outcome('a/b?c'),
              outcome('a/..'),
              outcome(' '),
              outcome(true),
            ])
          ).toEqual(at([false, false, true, true, true, true, true]));
        }
      }
    }
    // every class is met on the real tree, so that none of the branches above is dead
    expect([...classes.keys()].sort()).toEqual([
      '2 names',
      '4 names',
      'config',
      'id',
      'name',
      'no object',
      'object id',
      'object name',
      'object realm',
      'url',
    ]);
  });

  it('knows by name a few options of the real commands, as an anchor', () => {
    const classOfKey = (key) =>
      classOf([...selectors, ...otherValueOptions].find((s) => s.key === key));
    expect(classOfKey('frodo journey delete::journeyId')).toBe('id');
    expect(classOfKey('frodo secretstore mapping delete::secretId')).toBe('id');
    expect(classOfKey('frodo esv secret create::secretId')).toBe('id');
    expect(classOfKey('frodo script delete::scriptName')).toBe('name');
    expect(classOfKey('frodo realm export::realmName')).toBe('name');
    expect(classOfKey('frodo log key create::name')).toBe('name');
    expect(classOfKey('frodo idm export::entityId')).toBe('2 names');
    expect(classOfKey('frodo feature describe::featureId')).toBe('4 names');
    expect(classOfKey('frodo saml describe::entityId')).toBe('url');
    expect(classOfKey('frodo log fetch::transactionId')).toBe('no object');
    expect(classOfKey('frodo admin remove-static-user-mapping::subId')).toBe(
      'no object'
    );
    expect(classOfKey('frodo idm schema property list::managedObject')).toBe(
      'object id'
    );
    expect(
      classOfKey('frodo idm schema relationship create::targetObject')
    ).toBe('object id');
    expect(classOfKey('frodo idm schema property describe::subProperty')).toBe(
      'object id'
    );
    expect(classOfKey('frodo secretstore describe::secretstoreType')).toBe(
      'object id'
    );
    expect(classOfKey('frodo esv secret version delete::version')).toBe(
      'object id'
    );
    expect(classOfKey('frodo feature validate::authService')).toBe('object id');
    expect(classOfKey('frodo realm add-custom-domain::domain')).toBe(
      'object name'
    );
    expect(classOfKey('frodo idm remote-proxy setup::targetRealm')).toBe(
      'object realm'
    );
    expect(classOfKey('frodo config pull journeys::journeyId')).toBe('config');
    expect(classOfKey('frodo config push csp::policyName')).toBe('config');
    expect(classOfKey('frodo config promote unlock::id')).toBe('config');
  });

  it('checks what the commands that are not under config pull, push, promote and migrate have, and nothing under them', () => {
    const under = selectors.filter((s) => s.path.startsWith('frodo config '));
    expect(under.filter((s) => s.config).length).toBeGreaterThan(200);
    // `config delete`, `config export`, `config import`, `config preset` and `config reset` are not left out
    expect(
      under
        .filter((s) => !s.config)
        .every((s) =>
          /^frodo config (delete|export|import|preset|reset)/.test(s.path)
        )
    ).toBe(true);
  });
});

describe('the negation of an option that takes a value, `--no-<name>`', () => {
  // commander sets the attribute of the option to false when the negation is typed (`--llt --no-llt-esv`: output the
  // token instead of storing it). That is no value that was typed, so the function lets it pass; a false anywhere else
  // is a value that is not text and is refused. The function finds the negation among the options of the command that
  // runs, so a new negation needs no row: this test finds every one in the tree and says that each is handled.
  const REVIEWED_NEGATIONS_OF_OPTIONS_WITH_A_VALUE = [
    'frodo admin create-oauth2-client-with-admin-privileges::lltEsv',
  ];

  const negationOf = (leaf, option) =>
    leaf.options.some(
      (other) =>
        other.negate && other.attributeName() === option.attributeName()
    );

  const checked = () =>
    [
      ...selectors,
      ...otherValueOptions.filter((o) => o.key in PINNED_OBJECT_ROWS),
    ].filter((s) => !s.config && classOf(s) !== 'no object');

  it('has exactly the reviewed options that take a value and have a negation, in the whole tree', () => {
    const found = leaves
      .flatMap((leaf) =>
        leaf.options
          .filter(
            (option) =>
              !option.negate &&
              (option.required || option.optional) &&
              negationOf(leaf, option)
          )
          .map((option) => `${pathOf(leaf)}::${option.attributeName()}`)
      )
      .sort();

    if (
      found.join('\n') !== REVIEWED_NEGATIONS_OF_OPTIONS_WITH_A_VALUE.join('\n')
    ) {
      throw new Error(
        `The options of the tree that take a value and have a --no-<name> are not the reviewed ones.\nFound:\n  ${found.join('\n  ')}\nThe function lets false pass for such an option on its own (hasNegation in src/cli/SelectorOption.ts); decide that a new one is right and add it to the list in this test.\n`
      );
    }
    expect(found).toEqual(REVIEWED_NEGATIONS_OF_OPTIONS_WITH_A_VALUE);
  });

  it('lets false pass for every checked option that has a negation, and refuses what was typed and what is not text', () => {
    const withNegation = checked().filter((s) => negationOf(s.leaf, s.option));
    expect(withNegation.map((s) => s.key)).toEqual(
      REVIEWED_NEGATIONS_OF_OPTIONS_WITH_A_VALUE
    );
    for (const s of withNegation) {
      expect([s.key, refuses(s, false)]).toEqual([s.key, false]);
      expect([s.key, refuses(s, 'esv-admin-token')]).toEqual([s.key, false]);
      expect([s.key, refuses(s, 'a?b')]).toEqual([s.key, true]);
      expect([s.key, refuses(s, ' ')]).toEqual([s.key, true]);
      expect([s.key, refuses(s, true)]).toEqual([s.key, true]);
    }
  });

  it('refuses false for every checked option that has no negation', () => {
    const without = checked().filter((s) => !negationOf(s.leaf, s.option));
    expect(without.length).toBeGreaterThan(250);
    const lets = without
      .filter((s) => !refuses(s, false))
      .map((s) => `${s.key} (${classOf(s)})`);
    expect(lets).toEqual([]);
  });
});
