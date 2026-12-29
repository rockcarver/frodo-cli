/**
 * No command of the tree can save a secret as a default (frodo-cli#1767).
 * `~/.frodo/Defaults.json` is plain text, so an option whose value is a secret
 * is marked (`markSecret`, or `SecretOption` for the ones that can be given
 * without a value): it is masked in the command preview, asked for without
 * echo, never saved and never applied.
 *
 * The test walks EVERY command of the tree. An option that takes a value and
 * whose flags or description read like a secret must be marked, or be listed
 * in NOT_A_SECRET with the reason why its value is none. So a new option with
 * a password, a token, a passphrase or a key cannot be added without one of
 * the two. The list is by spelling: the same spelling with a new description
 * is covered by the line of its spelling, and an option whose words do not
 * give its secret away is not seen.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  applicableCommandDefaults,
  commandStoreKey,
  isNeverSavedOption,
  isTenantEffectAttribute,
  saveCommandDefaults,
  setDefaultsBaseDirForTests,
  writeDefaultsStore,
} from '../../src/utils/interactive/DefaultsStore.ts';
import { isSecretOption } from '../../src/utils/interactive/SecretOptions.ts';
import { fullName, loadCommandTree } from '../utils/CommandExamples.js';

const SECRET_WORDS =
  /secret|token|passphrase|password|credential|\bkey\b|private key|api[- ]key/i;

/** What reads like a secret and takes a value that is none, by its flags. */
const NOT_A_SECRET = {
  '-m, --type <type>': 'the deployment type, its help names passwords',
  '--credential <type>': 'the kind of credential to use',
  '--preferred-credential <type>': 'the kind of credential to use',
  '--sa-jwk-file <file>': 'the path of a key file',
  '--private-key <file>': 'the path of a key file',
  '--jwk-file <file>': 'the path of a key file',
  '--sub <subject>': 'the id of a user',
  '-i, --secret-id <secret-id>': 'the id of an ESV secret',
  '-i, --secret-id <id>': 'the id of an ESV secret',
  '-s, --secret-id <secret-id>': 'the label of a secret mapping',
  '-i, --secret-mapping-id <id>': 'the id of a secret mapping',
  '-i, --secretstore-id <secretstore-id>': 'the id of a secret store',
  '-t, --secretstore-type <secretstore-type>': 'the type of a secret store',
  '-f, --file [file]': 'the path of a file',
  '--description <description>': 'the description of a secret',
  '--encoding <encoding>': 'how a secret is encoded',
  '-v, --version <version>': 'a version number',
  '--target <host url>': 'the host whose key encrypts',
  '--source <host url>': 'the host whose key encrypted',
  '--llt-esv <esv>': 'the name of the secret that holds a token',
  '--llt-ttl <ttl>': 'the lifetime of a token',
  '-i, --key-id <key-id>': 'the id of a log API key',
  '-n, --name <name>': 'the name of a log API key',
  '--service-account-name <name>': 'the name of an additional service account',
  '--log-api-key <key>': 'the id of a log API key, its secret is marked',
  '--token-endpoint <url>': 'a URL',
  '-t, --node-type <node-type>': 'the type of a node',
  '--timeout <seconds>': 'a time span',
  '--claims-config <file>': 'the path of a file',
  '--policy <file>': 'the path of a file, its help names the password section',
  '--external-idp-audience <audience>': 'the id of a client',
  '--registered-client-id <client-id>': 'the id of a public client',
  '--oauth-scope <scope...>': 'scopes',
  '--oauth-forward-resource [uri]': 'a resource identifier',
};

/** Every command of the tree: the groups, the stubs between them and the leaves. */
function allCommands(group) {
  return [group, ...group.commands.flatMap(allCommands)];
}

let rows;
let home;

beforeAll(async () => {
  const { groups } = await loadCommandTree();
  rows = groups.flatMap(allCommands).flatMap((command) =>
    command.options.map((option) => ({
      command,
      option,
      id: `${fullName(command)} ${option.flags}`,
    }))
  );
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-secret-defaults-'));
  setDefaultsBaseDirForTests(home);
});

afterEach(() => {
  setDefaultsBaseDirForTests(undefined);
  fs.rmSync(home, { recursive: true, force: true });
});

/**
 * The options that take a value, read like a secret and can be saved: one that
 * is never saved for another reason (`-E, --env`) is safe already.
 */
const readLikeSecrets = () =>
  rows.filter(
    ({ option }) =>
      (option.required || option.optional) &&
      !isNeverSavedOption(option) &&
      !isTenantEffectAttribute(option.attributeName()) &&
      (SECRET_WORDS.test(option.flags) ||
        SECRET_WORDS.test(option.description ?? ''))
  );

test('every option that reads like a secret is marked as one, or says why it is none', () => {
  const unexplained = readLikeSecrets()
    .filter(
      ({ option }) =>
        !isSecretOption(option) && !Object.hasOwn(NOT_A_SECRET, option.flags)
    )
    .map(({ id }) => id);
  expect(unexplained).toEqual([]);
});

test('no line of the list is stale', () => {
  const found = new Set(
    readLikeSecrets()
      .filter(({ option }) => !isSecretOption(option))
      .map(({ option }) => option.flags)
  );
  expect(
    Object.keys(NOT_A_SECRET).filter((flags) => !found.has(flags))
  ).toEqual([]);
});

test.each([
  ['--passphrase <passphrase>', 'passphrase', 290],
  ['--value <value>', 'value', 2],
  ['--mcp-auth-token <secret>', 'mcpAuthToken', 1],
])(
  '%s is neither saved as a default nor applied from one',
  (flags, attribute, atLeast) => {
    const marked = rows.filter(
      ({ option }) => option.flags === flags && isSecretOption(option)
    );
    expect(marked.length).toBeGreaterThanOrEqual(atLeast);
    for (const { command } of marked) {
      expect(
        saveCommandDefaults(command, { [attribute]: 'made-up-value' })
      ).toEqual([]);
      // one that an earlier version saved stays in the file and is not applied
      writeDefaultsStore({
        [commandStoreKey(command)]: { [attribute]: 'made-up-value' },
      });
      expect(applicableCommandDefaults(command)).toEqual({});
      writeDefaultsStore({});
    }
  }
);

test('the keys of the model training command, which is not registered, are secrets too', async () => {
  const { default: setup } =
    await import('../../src/cli/admin/admin-train-auto-access-model.ts');
  const marked = setup()
    .options.filter((option) => isSecretOption(option))
    .map((option) => option.long);
  expect(marked).toEqual(expect.arrayContaining(['--api-key', '--api-secret']));
});
