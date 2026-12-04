import { beforeAll, describe, expect, it } from '@jest/globals';
import { leafCommands, loadCommandTree } from '../utils/CommandExamples.js';

const { FrodoStubCommand } = await import('../../src/cli/FrodoCommand.ts');
const {
  OPTIONS_THAT_NAME_NO_OBJECT,
  refuseInvalidSelectors,
  SELECTORS_THAT_HOLD_A_SLASH,
} = await import('../../src/cli/SelectorOption.ts');

/**
 * Every option of every command of the real tree that has the letters of a selector, and the answer that
 * refuseInvalidSelectors (src/cli/SelectorOption.ts) gives for it. The function recognises a selector by the letters
 * of its option, because most declarations are a plain `new Option(...)` and a check in each would be a check that a
 * new declaration forgets (record an-id-selector-is-a-plain-name-in-every-command). Record 0038 rejected matching by
 * the letters for a picker, where a false match is silent. Here a false match is a refusal, and this test is the
 * decider the record named: it pins
 *
 * - every distinct selector option of the commands that are checked (SIGNATURES), so that a new option with the
 *   letters of a selector fails here until somebody has looked at it, and says whether it is an id or a name;
 * - every option that takes a value, has no such letters and looks like a selector (LOOKALIKES), so that a selector
 *   that the letters miss does not slip by;
 * - both tables, as a copy that a change to the tables must repeat on purpose (PINNED_SLASH_ROWS,
 *   PINNED_NO_OBJECT_ROWS);
 * - the behaviour of the function on every option of the tree, with a value that it must refuse and one that it must
 *   let pass, for the class that the pins give the option.
 *
 * The commands under `frodo config pull|push|promote|migrate` are left out of the check on purpose (record 0059).
 * The tree is built as src/app.ts builds it, under one root called `frodo`, so that the path of a command is the one
 * that the tables use.
 */

const HOW_TO_FIX_A_NEW_OPTION =
  'A new option has the letters of a selector (-i, --id, --<x>-id, -n, --name, --<x>-name) and takes a value, so ' +
  'refuseInvalidSelectors checks it. Decide what it is. A selector that is an id or a name: add its signature to ' +
  'SIGNATURES in this file. An option that names no object (a filter, a credential, a client id of a token request): ' +
  'add a row to OPTIONS_THAT_NAME_NO_OBJECT in src/cli/SelectorOption.ts with the reason, and to ' +
  'PINNED_NO_OBJECT_ROWS here. An id that holds a slash on purpose: a row in SELECTORS_THAT_HOLD_A_SLASH, with ' +
  'its evidence, and in PINNED_SLASH_ROWS here.';

/** The reviewed set of selector options outside `frodo config pull|push|promote|migrate`: `<id or name> <flags> -> <attribute>`. */
const SIGNATURES = [
  'id --client-id -> clientId',
  'id --login-client-id -> loginClientId',
  'id --registered-client-id -> registeredClientId',
  'id --sa-id -> saId',
  'id --script-id -> scriptId',
  'id --set-id -> setId',
  'id -c, --connector-id -> connectorId',
  'id -i, --agent-id -> agentId',
  'id -i, --app-id -> appId',
  'id -i, --client-id -> clientId',
  'id -i, --connector-id -> connectorId',
  'id -i, --cors-id -> corsId',
  'id -i, --cot-id -> cotId',
  'id -i, --endpoint-id -> endpointId',
  'id -i, --entity-id -> entityId',
  'id -i, --exporter-id -> exporterId',
  'id -i, --feature-id -> featureId',
  'id -i, --id -> id',
  'id -i, --idp-id -> idpId',
  'id -i, --issuer-id -> issuerId',
  'id -i, --journey-id -> journeyId',
  'id -i, --key-id -> keyId',
  'id -i, --locale-id -> localeId',
  'id -i, --mapping-id -> mappingId',
  'id -i, --node-id -> nodeId',
  'id -i, --policy-id -> policyId',
  'id -i, --profile-id -> profileId',
  'id -i, --proxy-id -> proxyId',
  'id -i, --realm-id -> realmId',
  'id -i, --role-id -> roleId',
  'id -i, --schedule-id -> scheduleId',
  'id -i, --script-id -> scriptId',
  'id -i, --secret-id -> secretId',
  'id -i, --secretstore-id -> secretstoreId',
  'id -i, --server-id -> serverId',
  'id -i, --service-id -> serviceId',
  'id -i, --set-id -> setId',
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
  'name --name -> name',
  'name --reverse-property-name -> reversePropertyName',
  'name --script-name -> scriptName',
  'name -n, --app-name -> appName',
  'name -n, --name -> name',
  'name -n, --node-name -> nodeName',
  'name -n, --realm-name -> realmName',
  'name -n, --role-name -> roleName',
  'name -n, --script-name -> scriptName',
  'name -n, --template-name -> templateName',
  'name -n, --theme-name -> themeName',
  'name -n, --type-name -> typeName',
];

/**
 * The options that take a value, have no letters of a selector and have the words of one in their flags or their
 * attribute, each reviewed as not a selector: what it is is said beside it. A selector that is added with other
 * letters (`--uuid`, `-k --key`) fails the test until it is read.
 */
const LOOKALIKES = {
  '--alias <name>': 'the alias of a connection profile in the local file',
  '--auth-service <name>':
    'the name of an authentication service that a diagnosis uses, not an object that is addressed',
  '--derive-from-relationship <name>':
    'a property of the schema, a key of a JSON object',
  '--log-api-key <key>': 'a credential',
  '--private-key <file>': 'a file',
  '--reverse-property <name>':
    'a property of the schema, a key of a JSON object',
  '--sort-keys <csv>': 'the keys of a JSON object',
  '-E, --env <key=value>': 'an environment value, not an object',
  '-P, --promoter <name>':
    'a promoter of a configuration promotion (frodo config promote: left to record 0059)',
  '-d, --domain <name>': 'a custom domain, sent in a body',
  '-p, --property <name>':
    'a property of a managed object, a key of a JSON object',
  '-t, --target <target name or id>':
    'the identity that a privilege is granted to, looked up by name or id',
};

/** The ids that hold a slash by design, as the table must have them. */
const PINNED_SLASH_ROWS = {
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

/** The options that name no object, as the table must have them, with the option that makes one a filter. */
const PINNED_NO_OBJECT_ROWS = {
  '*::loginClientId': undefined,
  '*::saId': undefined,
  'frodo admin execute-rfc7523-authz-grant-flow::clientId': undefined,
  'frodo admin get-access-token::clientId': undefined,
  'frodo conn service-account add::name': undefined,
  'frodo conn service-account describe::name': undefined,
  'frodo conn service-account remove::name': undefined,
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
  'frodo log key delete::keyId': 'all',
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

beforeAll(async () => {
  const { groups } = await loadCommandTree();
  const root = new FrodoStubCommand('frodo');
  for (const group of groups) root.addCommand(group);
  leaves = leafCommands(root);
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
    return PINNED_NO_OBJECT_ROWS[noObject]
      ? 'filter while another option is set'
      : 'no object';
  }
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

  it('keeps SIGNATURES sorted, without a duplicate', () => {
    expect(SIGNATURES).toEqual([...SIGNATURES].sort());
    expect(new Set(SIGNATURES).size).toBe(SIGNATURES.length);
  });

  it('has no option that takes a value, has no letters of a selector and looks like one, except the reviewed ones', () => {
    const looks = (option) =>
      /\b(id|ids|uuid|name|names|key|keys|user|users|email)\b/i.test(
        option.flags
      ) || /(Id|Ids|Uuid|Name|Names|Key|Keys)$/.test(option.attributeName());
    const found = new Set(
      leaves.flatMap((leaf) =>
        leaf.options
          .filter(
            (option) =>
              !formOf(option) &&
              (option.required || option.optional) &&
              !option.negate &&
              looks(option)
          )
          .map((option) => option.flags)
      )
    );
    expect([...found].sort()).toEqual(Object.keys(LOOKALIKES).sort());
  });
});

describe('the tables', () => {
  it('are the pinned ones: a row is added or taken away on purpose, in both places', () => {
    expect(SELECTORS_THAT_HOLD_A_SLASH).toEqual(PINNED_SLASH_ROWS);
    expect(
      Object.fromEntries(
        Object.entries(OPTIONS_THAT_NAME_NO_OBJECT).map(([key, row]) => [
          key,
          row.whenSet,
        ])
      )
    ).toEqual(PINNED_NO_OBJECT_ROWS);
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
  });

  it('give a slash only to an id, and name an option that a command has for the one that makes a filter', () => {
    for (const key of Object.keys(PINNED_SLASH_ROWS)) {
      expect([key, selectors.find((s) => s.key === key).form]).toEqual([
        key,
        'id',
      ]);
    }
    for (const [key, whenSet] of Object.entries(PINNED_NO_OBJECT_ROWS)) {
      if (!whenSet) continue;
      const leaf = selectors.find((s) => s.key === key).leaf;
      expect(
        leaf.options.some((option) => option.attributeName() === whenSet)
      ).toBe(true);
    }
  });

  it('keep the options of a command that is a filter on one command and an id on another apart', () => {
    // --client-id: a credential of the proxy and the client of a token request are left alone, the client that a
    // command creates or changes is an id that is put into a path
    const kind = (path, flags) =>
      classOf(
        selectors.find(
          (s) => s.path === path && s.option.flags.startsWith(flags)
        )
      );
    expect(kind('frodo admin get-access-token', '-i, --client-id')).toBe(
      'no object'
    );
    expect(
      kind(
        'frodo admin grant-oauth2-client-admin-privileges',
        '-i, --client-id'
      )
    ).toBe('id');
    expect(
      kind(
        'frodo admin create-oauth2-client-with-admin-privileges',
        '--client-id'
      )
    ).toBe('id');
    expect(kind('frodo idm remote-proxy create', '--client-id')).toBe(
      'no object'
    );
  });
});

describe('the answer of refuseInvalidSelectors for every option of the tree', () => {
  it('is what the pins say, for an id, an id with a slash, a URL, a name, a filter and a command left to record 0059', () => {
    const classes = new Map();
    for (const selector of selectors) {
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
        case 'filter while another option is set': {
          const [attribute] = [selector.key].map(
            (k) => PINNED_NO_OBJECT_ROWS[k]
          );
          expect(
            at([outcome('^a.*?$', { [attribute]: true }), outcome('^a.*?$')])
          ).toEqual(at([false, true]));
          break;
        }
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
          expect(
            at([
              outcome('a name? with/odd #chars;'),
              outcome('/'),
              outcome(' '),
              outcome('a\nb'),
              outcome(true),
            ])
          ).toEqual(at([false, false, true, true, true]));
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
      'filter while another option is set',
      'id',
      'name',
      'no object',
      'url',
    ]);
  });

  it('knows by name a few options of the real commands, as an anchor', () => {
    const kind = (key) => classOf(selectors.find((s) => s.key === key));
    expect(kind('frodo journey delete::journeyId')).toBe('id');
    expect(kind('frodo secretstore mapping delete::secretId')).toBe('id');
    expect(kind('frodo esv secret create::secretId')).toBe('id');
    expect(kind('frodo script delete::scriptName')).toBe('name');
    expect(kind('frodo realm export::realmName')).toBe('name');
    expect(kind('frodo log key create::name')).toBe('name');
    expect(kind('frodo idm export::entityId')).toBe('2 names');
    expect(kind('frodo feature describe::featureId')).toBe('4 names');
    expect(kind('frodo saml describe::entityId')).toBe('url');
    expect(kind('frodo log fetch::transactionId')).toBe('no object');
    expect(kind('frodo log key delete::keyId')).toBe(
      'filter while another option is set'
    );
    expect(kind('frodo config pull journeys::journeyId')).toBe('config');
    expect(kind('frodo config push csp::name')).toBe('config');
    expect(kind('frodo config promote unlock::id')).toBe('config');
  });

  it('checks what the commands that are not under config pull, push, promote and migrate have, and nothing under them', () => {
    const under = selectors.filter((s) => s.path.startsWith('frodo config '));
    expect(under.filter((s) => s.config).length).toBeGreaterThan(200);
    // `config delete`, `config export` and `config import` are not left out
    expect(
      under
        .filter((s) => !s.config)
        .every((s) => /^frodo config (delete|export|import)/.test(s.path))
    ).toBe(true);
  });
});
