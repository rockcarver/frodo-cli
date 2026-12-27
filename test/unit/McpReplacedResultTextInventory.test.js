/**
 * What the MCP server says when it replaces a result that is larger than its inline limit, for every capability
 * of the library: the text names only what the capability has.
 *
 * This test reads the real capability inventory of the library (no mock of it), builds the result that the
 * library returns for each capability when it is large, and has `buildSuccessResult` replace it. A text that
 * names `scope`, `deps=false` or `pageSize` for a capability without that parameter, or names a capability or
 * a parameter that does not exist, fails the test with the capability and the word.
 *
 * What the library puts into such a result is copied from it: `metadata.pagination` for a list or search
 * (the library reports it for no other result) and, in `metadata.result.warning`, the hint of the descriptor
 * or else its generic text, which names `scope` and `deps=false`.
 */
import { jest } from '@jest/globals';

jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printMessage: () => {},
  printError: () => {},
  verboseMessage: () => {},
}));
jest.unstable_mockModule('../../src/utils/settings/Version', () => ({
  getCliBuildTimestamp: () => 'test-build',
}));

const { frodo } = await import('@rockcarver/frodo-lib');
const { buildSuccessResult } = await import('../../src/ops/McpServerOps.ts');

const INLINE_LIMIT_BYTES = 256 * 1024;
/** The generic text that the library writes into `metadata.result.warning` of a capability without a hint. */
const LIBRARY_GENERIC_WARNING =
  'Result is large for inline agent use; narrow the request using scope, deps=false, or paging controls.';
/** The names that a stub says in its own words, and that a capability must have for the stub to say them. */
const PAGING_ARGUMENTS = ['pageSize', 'pageOffset', 'pageToken'];
const WORDS_THAT_NAME_A_PARAMETER = [
  'scope',
  'deps',
  'paging',
  ...PAGING_ARGUMENTS,
];

const inventory = frodo.mcp.buildCapabilityInventory();
const capabilityById = new Map(
  inventory.map((capability) => [capability.id, capability])
);
const parametersOf = (capability) =>
  (capability.parameters ?? []).map((parameter) => parameter.name);

/**
 * The result that the library returns for a capability when it is large, as far as the stub reads it.
 * @param {object} capability a descriptor of the inventory
 * @returns {object} the result, larger than the inline limit
 */
function largeResultOf(capability) {
  const isListOrSearch = ['list', 'search'].includes(capability.operationType);
  return {
    toolName: 'frodo_dispatch_read_only',
    descriptorId: capability.id,
    data: 'x'.repeat(INLINE_LIMIT_BYTES),
    metadata: {
      ...(isListOrSearch && {
        pagination: { isPartial: false, returnedCount: 1 },
      }),
      result: {
        isLarge: true,
        warning: capability.largeResultHint ?? LIBRARY_GENERIC_WARNING,
      },
    },
  };
}

/**
 * The stub of a capability: its parsed result and the three places where it says what to do.
 * @param {object} capability a descriptor of the inventory
 * @returns {{ parsed: object, texts: string[] }} the replaced result and its texts
 */
function stubOf(capability) {
  const { content } = buildSuccessResult(largeResultOf(capability));
  const parsed = JSON.parse(content[0].text);
  expect(parsed.data._truncated).toBe(true);
  return {
    parsed,
    texts: [
      parsed.warning,
      parsed.data.message,
      parsed.metadata.result.warning,
    ],
  };
}

/**
 * The names that a stub text puts in front of the caller, and that the capability must have: every name in
 * backticks, and the words of the stub's own advice that name an argument. A word inside double quotes is a
 * value or the key of an option, not a parameter.
 * @param {string} text one text of the stub
 * @returns {{ backticked: string[], words: string[] }} the names
 */
function namesIn(text) {
  const backticked = [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  const plain = text.replace(/`[^`]*`/g, ' ').replace(/"[^"]*"/g, ' ');
  const words = [...plain.matchAll(/[A-Za-z]+/g)]
    .map((match) => match[0])
    .filter((word) => WORDS_THAT_NAME_A_PARAMETER.includes(word));
  return { backticked, words };
}

/**
 * Every name that a stub text uses and that its capability lacks. A capability that the text names in backticks
 * lends its parameters to the rest of the text (the convention of the hints: "Export one with `x.exportOne` and
 * its `oneId`"), and `pageSize`, `pageOffset` and `pageToken` are arguments of every capability that pages.
 * @param {object} capability a descriptor of the inventory
 * @returns {string[]} the names that the capability does not have, with the text that used them
 */
function namesThatTheCapabilityLacks(capability) {
  const problems = [];
  for (const text of stubOf(capability).texts) {
    const { backticked, words } = namesIn(text);
    const allowed = new Set([
      ...parametersOf(capability),
      ...(capability.supportsPaging ? PAGING_ARGUMENTS : []),
      ...backticked
        .filter((name) => capabilityById.has(name))
        .flatMap((name) => parametersOf(capabilityById.get(name))),
    ]);
    for (const name of backticked) {
      if (!capabilityById.has(name) && !allowed.has(name)) {
        problems.push(`${capability.id}: \`${name}\` in "${text}"`);
      }
    }
    for (const word of words) {
      if (!allowed.has(word)) {
        problems.push(`${capability.id}: ${word} in "${text}"`);
      }
    }
  }
  return problems;
}

describe('the text of a replaced result, for every capability of the library', () => {
  test('walks the whole inventory, and finds capabilities of every shape in it', () => {
    expect(inventory.length).toBeGreaterThan(700);
    expect(inventory.filter((c) => c.largeResultHint).length).toBeGreaterThan(
      15
    );
    expect(
      inventory.filter(
        (c) => ['list', 'search'].includes(c.operationType) && c.supportsPaging
      ).length
    ).toBeGreaterThan(50);
    // a search that the library lists and that does not page: the text may not ask for a smaller pageSize
    expect(
      inventory.filter(
        (c) => ['list', 'search'].includes(c.operationType) && !c.supportsPaging
      ).length
    ).toBeGreaterThan(0);
  });

  test('names no parameter, argument or capability that the capability lacks', () => {
    const problems = inventory.flatMap(namesThatTheCapabilityLacks);

    expect(problems).toEqual([]);
  });

  test('never passes on the generic text of the library, which names scope and deps=false', () => {
    const withText = inventory.filter(
      (capability) =>
        !parametersOf(capability).includes('scope') &&
        !parametersOf(capability).includes('deps')
    );

    for (const capability of withText) {
      for (const text of stubOf(capability).texts) {
        expect(text).not.toContain('scope, deps=false');
      }
    }
    expect(withText.length).toBeGreaterThan(700);
  });

  test('says the hint of the descriptor in metadata.result.warning, as the library wrote it, for every capability that has one', () => {
    const hinted = inventory.filter((capability) => capability.largeResultHint);

    for (const capability of hinted) {
      expect(stubOf(capability).parsed.metadata.result.warning).toBe(
        capability.largeResultHint
      );
    }
    expect(hinted.length).toBeGreaterThan(15);
  });

  test('tells the caller of an oversized idm.config.readConfigEntity to read one part of it with idm.config.readSubConfigEntity, and with which arguments', () => {
    const capability = capabilityById.get('idm.config.readConfigEntity');

    const { parsed } = stubOf(capability);

    expect(parsed.warning).toContain('`idm.config.readSubConfigEntity`');
    expect(parsed.warning).toContain('`entityId`');
    expect(parsed.warning).toContain('`name`');
    expect(
      parametersOf(capabilityById.get('idm.config.readSubConfigEntity'))
    ).toEqual(expect.arrayContaining(['entityId', 'name']));
  });

  test('asks for a smaller pageSize only of a list or search that pages', () => {
    for (const capability of inventory) {
      const { parsed } = stubOf(capability);
      const isListOrSearch = ['list', 'search'].includes(
        capability.operationType
      );

      expect(parsed.warning.includes('pageSize')).toBe(
        isListOrSearch && capability.supportsPaging
      );
    }
  });
});
