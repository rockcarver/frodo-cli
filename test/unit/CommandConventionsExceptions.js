/**
 * The data of test/unit/CommandConventions.test.js: the meaning of each short
 * letter and the commands that do not follow a rule of the command line
 * conventions yet, or never will. Every list only shrinks: the test fails when
 * an entry is no longer needed, so fix the command and delete its line. An
 * entry for a command that does not exist is ignored, so that a rename and a
 * change of this file can merge in either order.
 *
 * NEVER add an entry to make a run green. A new command follows the rules.
 */

/** The one meaning of a short letter: the long name, or the form of the long name of a selector. */
export const LETTER_MEANINGS = {
  '-a': '--all',
  '-A': '--all-separate',
  '-d': '--dry-run',
  '-D': '--directory',
  '-E': '--env',
  '-f': '--file',
  '-F': '--force-update',
  '-g': '--global',
  '-h': '--help',
  '-i': /^--(?:[a-z0-9]+-)+id$/,
  '-k': '--insecure',
  '-l': '--long',
  '-m': '--type',
  '-M': '--modified-properties',
  '-n': /^--(?:[a-z0-9]+-)+name$/,
  '-N': '--no-metadata',
  '-y': '--yes',
};

/**
 * The other meanings that commands had when the rules were written. A letter
 * that has no meaning above and more than one long name is listed here with
 * each of them.
 */
export const OTHER_LETTER_MEANINGS = {
  '-a': ['--active-only', '--alias', '--aliases'],
  '-b': ['--baseline', '--begin-timestamp'],
  '-c': [
    '--category',
    '--connector-id',
    '--context',
    '--only-custom',
    '--sources',
  ],
  '-d': ['--default', '--defaults', '--domain'],
  '-e': ['--end-timestamp', '--entities-file'],
  '-f': ['--query-filter'],
  '-g': ['--global-only'],
  '-i': ['--id'],
  '-l': ['--legacy', '--level', '--list'],
  '-M': ['--metadata'],
  '-n': ['--name'],
  '-o': ['--managed-object', '--override-version'],
  '-p': ['--prefix', '--property', '--published-only'],
  '-r': ['--current-realm', '--raw', '--realm-only', '--recursive', '--report'],
  '-s': [
    '--client-secret',
    '--script',
    '--script-friendly',
    '--search-string',
    '--secret-id',
    '--status',
  ],
  '-t': [
    '--managed-object-type',
    '--node-type',
    '--secretstore-type',
    '--target',
    '--ticket-reference',
    '--transaction-id',
  ],
  '-u': ['--server-url', '--unlock-after', '--usage', '--user-id'],
  '-v': ['--node-type-version', '--template-version', '--version'],
  '-w': ['--wait', '--watch'],
};

/**
 * A command that writes or deletes and gives `-d` or `-f` another meaning than
 * a dry run or a file. Both take a value, so a line typed with the common
 * meaning in mind fails.
 */
export const WRITE_COMMANDS_WITH_ANOTHER_D_OR_F = [
  'frodo realm add-custom-domain -d --domain',
  'frodo realm remove-custom-domain -d --domain',
];

/**
 * A command whose verb is `show`: the pair of `hide`, and until their rename
 * lands the three that print a local setting.
 */
export const SHOW_COMMANDS = [
  'frodo admin show-generic-extension-attributes',
  'frodo settings airgap show',
  'frodo settings theme show',
  'frodo settings update-check show',
];

/** An option that picks an object by a bare `--id` or `--name`. */
export const BARE_SELECTORS = [
  'frodo config promote unlock --id',
  'frodo log key create --name',
];

/** A command with `--all` that has no `-a` for it, with the reason. */
export const ALL_WITHOUT_A = {
  'frodo config delete': 'the whole configuration is not one letter away',
  'frodo secretstore mapping alias delete': '-a is --alias',
};

/**
 * Two options of a command that look like a pair that cannot be combined and
 * can: the first narrows or scopes the second.
 */
export const PAIRS_THAT_COMBINE = {
  'frodo journey validate --journey-id --all-separate':
    'validates the one journey of the files of the folder',
  'frodo secretstore mapping delete --secretstore-id --all':
    '-i names the secret store whose mappings -a deletes',
  'frodo secretstore mapping alias delete --secretstore-id --all':
    '-i names the secret store of the mapping whose aliases --all deletes',
};

/** A delete of many that runs no `--allow-failures`, because it is one write. */
export const BULK_DELETES_OF_ONE_WRITE = [
  'frodo secretstore mapping alias delete',
];

/** A `--clean` that changes local files only and so asks nothing. */
export const CLEANS_LOCAL_FILES_ONLY = ['frodo config pull journeys'];

/** The files that may set an exit code other than 0 or 1. */
export const FILES_WITH_OTHER_EXIT_CODES = [
  // 2: it could not check everything
  'src/cli/security/security-baseline-diff.ts',
  'src/cli/security/security-check-validate.ts',
  'src/cli/security/security-scan.ts',
  // passes on the code that the pass was given
  'src/cli/ResolveInteractiveInputs.ts',
];

/**
 * An option whose description ends with an example or a list of values, where a
 * period would be read as part of it.
 */
export const DESCRIPTIONS_THAT_END_IN_AN_EXAMPLE = [
  '--level',
  '--login-scope',
  '--metadata',
  '--script-friendly',
];

/** An option that was renamed and still answers to its old spelling. */
export const RENAMED_OPTIONS = [
  ['frodo config push csp', '--policy-name', '--name'],
  ['frodo config push scripts', '--filename-filter', '--filenameFilter'],
  ['frodo conn service-account add', '--service-account-name', '--name'],
  ['frodo conn service-account describe', '--service-account-name', '--name'],
  ['frodo conn service-account remove', '--service-account-name', '--name'],
  ['frodo idm delete', '--entity-id', '--id'],
  ['frodo info', '--script-friendly', '--scriptFriendly'],
  ['frodo service delete', '--service-id', '--id'],
];

/** The commands that have no `-h` snapshot test. */
export const COMMANDS_WITHOUT_A_HELP_SNAPSHOT = [
  'frodo admin execute-rfc7523-authz-grant-flow',
  'frodo admin federation export',
  'frodo admin federation import',
  'frodo admin federation list',
  'frodo admin generate-rfc7523-authz-grant-artefacts',
  'frodo authz set list',
  'frodo conn service-account add',
  'frodo conn service-account describe',
  'frodo conn service-account list',
  'frodo conn service-account remove',
  'frodo debug all',
  'frodo debug journey',
  'frodo debug oauth',
  'frodo debug saml',
  'frodo debug sync',
  'frodo idm schema property export',
  'frodo idm schema property import',
  'frodo idm schema relationship export',
  'frodo idm schema relationship import',
  'frodo log key create',
  'frodo log key delete',
  'frodo log key describe',
  'frodo log key list',
  'frodo mcp server capabilities',
  'frodo mcp server info',
  'frodo mcp server policies',
  'frodo mcp server profiles',
  'frodo mcp server start',
  'frodo mcp server stop',
  'frodo mcp server tools',
  'frodo script type list',
  'frodo settings defaults',
  'frodo settings guided',
];

/** The `list` and `describe` commands that have no `--json`. */
export const COMMANDS_WITHOUT_JSON = [
  'frodo admin federation list',
  'frodo agent ai list',
  'frodo agent gateway list',
  'frodo agent java list',
  'frodo agent list',
  'frodo agent web list',
  'frodo aiagent list',
  'frodo app list',
  'frodo app template list',
  'frodo authz policy list',
  'frodo authz set list',
  'frodo authz type list',
  'frodo conn describe',
  'frodo conn list',
  'frodo conn service-account describe',
  'frodo conn service-account list',
  'frodo connector list',
  'frodo email template list',
  'frodo esv secret list',
  'frodo esv secret version list',
  'frodo esv variable list',
  'frodo feature describe',
  'frodo feature list',
  'frodo idm list',
  'frodo idm remote-proxy list',
  'frodo idp list',
  'frodo iga event describe',
  'frodo iga event list',
  'frodo iga scope describe',
  'frodo iga scope list',
  'frodo iga workflow describe',
  'frodo iga workflow list',
  'frodo journey describe',
  'frodo journey list',
  'frodo log key list',
  'frodo log list',
  'frodo mapping list',
  'frodo node list',
  'frodo node type list',
  'frodo oauth cimd list',
  'frodo oauth client list',
  'frodo oauth issuer list',
  'frodo realm describe',
  'frodo realm list',
  'frodo role list',
  'frodo saml cot list',
  'frodo saml describe',
  'frodo saml list',
  'frodo script list',
  'frodo secretstore describe',
  'frodo secretstore list',
  'frodo secretstore mapping alias list',
  'frodo secretstore mapping list',
  'frodo server list',
  'frodo service list',
  'frodo session describe',
  'frodo session list',
  'frodo settings airgap describe',
  'frodo settings theme describe',
  'frodo settings theme list',
  'frodo settings update-check describe',
  'frodo theme list',
];
