/**
 * Run tests
 *
 *        npm run test:only McpVocabulary
 *
 * Guards the vocabulary of the MCP server of the CLI. A capability is an entry of the library's catalog, named by a dotted
 * capabilityId, and it is run through a tool; a skill is only an agent skill, a folder with a SKILL.md. The words are fixed by
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0031-a-capability-is-an-entry-of-the-library-catalog-a-tool-is-an-mcp-tool-and-a-skill-is-a-folder-with-a-skill-md.md
 * (a capability is an entry of the catalog, a tool is an MCP tool, a skill is a folder with a SKILL.md).
 *
 * The scanner and its allow list are a copy of the guard of frodo-lib (src/test/utils/McpVocabulary.ts and
 * src/mcp/McpVocabulary.unit.test.ts in that repository): the two guards stay equal, so a phrase that is allowed in one is
 * allowed in the other, and a new phrase is added to both.
 *
 * The scanner finds the word "skill" in any text and lets the phrases of the allow list through. These tests run it over
 * everything that a client of the MCP server of the CLI can read: the instructions of the server, the five tools of the server
 * under every policy (their names, descriptions, annotations and every property of their input schemas), the help of
 * `frodo mcp` and of every command below it (with the usage examples), the source of the modules that build the server and of
 * the commands, comments included, and the two guides that name the server. The old names are refused, and no alias or hint
 * names them. Unit test: no tenant, no recordings; the server of the tests is the real one, over an in-memory transport.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { frodo } from '@rockcarver/frodo-lib';
import { buildMcpServer } from '../../src/ops/McpServerOps.ts';
import { MCP_SERVER_DISCOVERY_INSTRUCTIONS } from '../../src/ops/McpServerMetadata.ts';
import { renderFullHelp } from '../utils/CommandExamples.js';

/**
 * The phrases that may contain the letters "skill": an agent skill is a folder with a SKILL.md, and the protocol of skills over
 * MCP names its resources and methods in these words. A phrase counts only as a whole: "agent skillId" is not "agent skill".
 */
const SKILL_WORDING_ALLOW_LIST = [
  'SKILL.md',
  'skill://',
  'skills/list',
  'skills/get',
  'agent skill',
  'agent skills',
  'Skills over MCP',
];

const WORD = /[A-Za-z0-9_]/;

/** The allow list as one regular expression: a phrase must not continue into or start inside a longer word. */
const ALLOWED = new RegExp(
  SKILL_WORDING_ALLOW_LIST.map((phrase) => {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const before = WORD.test(phrase[0]) ? '(?<![A-Za-z0-9_])' : '';
    const after = WORD.test(phrase[phrase.length - 1])
      ? '(?![A-Za-z0-9_])'
      : '';
    return `${before}${escaped}${after}`;
  }).join('|'),
  'g'
);

/**
 * Finds the word "skill" in a text, in any case and as part of any identifier, once the allowed phrases are taken out.
 * Returns a few characters around each place that is left, in the order of the text; empty when the text is clean.
 */
function findSkillWording(text) {
  const rest = text.replace(ALLOWED, (phrase) => ' '.repeat(phrase.length));
  const found = [];
  for (const match of rest.matchAll(/skill/gi)) {
    const at = match.index ?? 0;
    found.push(
      text
        .slice(Math.max(0, at - 24), at + 32)
        .replace(/\s+/g, ' ')
        .trim()
    );
  }
  return found;
}

/** Every key and every string of a value, nested as deep as it goes. */
function textsOf(value, seen = new Set()) {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object') return [];
  if (seen.has(value)) return [];
  seen.add(value);
  if (Array.isArray(value)) return value.flatMap((item) => textsOf(item, seen));
  return Object.entries(value).flatMap(([key, inner]) => [
    key,
    ...textsOf(inner, seen),
  ]);
}

/** The places of a value that carry the word, each with the label of the surface. */
function wordingIn(label, value) {
  return textsOf(value).flatMap((text) =>
    findSkillWording(text).map((place) => `${label}: ${place}`)
  );
}

/** The places of a source text, a line at a time, comments included. */
function wordingInSource(name, text) {
  return text
    .split('\n')
    .flatMap((line, index) =>
      findSkillWording(line).map((place) => `${name}:${index + 1}: ${place}`)
    );
}

/** The sentence that says what a capability is. The server instructions carry it word for word, as the library does in its tools. */
const DEFINITION =
  'A capability is one operation of the Frodo library, named by a dotted capabilityId such as authn.journey.readJourney; it is not one of the protocol capabilities that client and server exchange when they connect.';

const PRESETS = ['read-only', 'agentic', 'standard', 'admin'];

const TOOL_NAMES = [
  'frodo_describe_capability',
  'frodo_discover',
  'frodo_dispatch',
  'frodo_dispatch_read_only',
  'frodo_find_capabilities',
];

describe('the scanner', () => {
  test.each([
    'a folder with a SKILL.md',
    'the resource skill://frodo/overview',
    'the methods skills/list and skills/get',
    'an agent skill',
    'two agent skills',
    'Skills over MCP',
    'no such word here',
    '',
  ])('lets "%s" through', (text) => {
    expect(findSkillWording(text)).toEqual([]);
  });

  test.each([
    'skillId',
    'skillIdPrefix',
    'skills',
    'this skill',
    'Skill',
    'SKILLS',
    'frodo_find_skills',
    'frodo_describe_skill',
    'skillCounts',
    'agent skillId',
    'reagent skill',
    'skill.md',
    'skills/listing',
    'Skills over mcp',
  ])('finds the word in "%s"', (text) => {
    expect(findSkillWording(text)).not.toEqual([]);
  });

  test('finds the word beside an allowed phrase, and every place of it', () => {
    const found = findSkillWording(
      'an agent skill is not this skill, and a SKILL.md is not a skillId'
    );
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('this skill');
    expect(found[1]).toContain('skillId');
  });

  test('every phrase of the allow list is let through, and none of them hides the word next to it', () => {
    for (const phrase of SKILL_WORDING_ALLOW_LIST) {
      expect(findSkillWording(phrase)).toEqual([]);
      expect(findSkillWording(`${phrase} and a skill`)).toHaveLength(1);
    }
  });

  test('finds the word in a key, in a list, and in a comment line of a source', () => {
    expect(wordingIn('x', { skillId: 'a' })).toHaveLength(1);
    expect(wordingIn('x', { a: [{ b: ['this skill'] }] })).toHaveLength(1);
    expect(wordingIn('x', { a: [{ b: ['this capability'] }] })).toEqual([]);
    expect(
      wordingInSource('f.ts', 'const a = 1;\n// this skill is old\n')
    ).toEqual(['f.ts:2: // this skill is old']);
  });
});

describe('the instructions of the server', () => {
  test('say nothing about skills, carry the definition of a capability, and name the new tools', () => {
    expect(wordingIn('instructions', MCP_SERVER_DISCOVERY_INSTRUCTIONS)).toEqual(
      []
    );
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(DEFINITION);
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'Call frodo_find_capabilities once'
    );
    expect(MCP_SERVER_DISCOVERY_INSTRUCTIONS).toContain(
      'Describe the chosen capability only before mutating tools.'
    );
  });
});

describe.each(PRESETS)('the server under the %s policy', (preset) => {
  let client;
  let server;
  let tools;

  beforeAll(async () => {
    const service = frodo.mcp.createService({
      profileName: 'all',
      policyPreset: preset,
      runtimeOptions: { resolveFrodoForRequest: () => ({}) },
    });
    server = buildMcpServer(service);
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'vocabulary-guard', version: '1.0.0' }, {});
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    tools = (await client.listTools()).tools;
  });

  afterAll(async () => {
    await client.close();
    await server.close();
  });

  test('lists exactly the five tools, with the new names', () => {
    expect(tools.map((tool) => tool.name).sort()).toEqual(TOOL_NAMES);
  });

  test('say nothing about skills in a name, a description, an annotation or a property of an input schema', () => {
    expect(wordingIn(`${preset} tools`, tools)).toEqual([]);
  });

  test('take capabilityId and capabilityIdPrefix, and no argument of the old names', () => {
    const properties = (name) =>
      Object.keys(tools.find((tool) => tool.name === name).inputSchema.properties);
    expect(properties('frodo_describe_capability')).toEqual(['capabilityId']);
    expect(properties('frodo_find_capabilities')).toContain(
      'capabilityIdPrefix'
    );
    expect(properties('frodo_dispatch')).toContain('capabilityId');
    expect(properties('frodo_dispatch_read_only')).toContain('capabilityId');
    for (const tool of tools) {
      expect(Object.keys(tool.inputSchema.properties)).not.toContain('skillId');
      expect(Object.keys(tool.inputSchema.properties)).not.toContain(
        'skillIdPrefix'
      );
    }
  });

  test('carry the definition of a capability in the find tool and in the describe tool', () => {
    const description = (name) =>
      tools.find((tool) => tool.name === name).description;
    expect(description('frodo_find_capabilities')).toContain(DEFINITION);
    expect(description('frodo_describe_capability')).toContain(DEFINITION);
  });

  test('refuse the old tool names, and say nothing of the new ones as a way back', async () => {
    for (const name of ['frodo_find_skills', 'frodo_describe_skill']) {
      const error = await client
        .callTool({ name, arguments: {} })
        .then(
          () => undefined,
          (thrown) => thrown
        );
      expect(error).toBeDefined();
      expect(error.message).toBe(`Tool ${name} not found`);
    }
  });

  test('refuse a describe call that has only the old argument, and ignore the old prefix argument of a find call', async () => {
    const described = await client.callTool({
      name: 'frodo_describe_capability',
      arguments: { skillId: 'authn.journey.readJourney' },
    });
    expect(described.isError).toBe(true);
    expect(described.content[0].text).toContain('capabilityId');
    expect(described.content[0].text).toContain('expected string');

    const ids = async (args) => {
      const found = await client.callTool({
        name: 'frodo_find_capabilities',
        arguments: { query: 'journey', limit: 3, ...args },
      });
      return JSON.parse(found.content[0].text).data.capabilities.map(
        (entry) => entry.capabilityId
      );
    };
    const unfiltered = await ids({});
    // the new argument filters, the old one is not read: the answer is that of a call without it
    const filtered = await ids({ capabilityIdPrefix: 'authn.node' });
    expect(filtered.length).toBeGreaterThan(0);
    for (const id of filtered) expect(id.startsWith('authn.node')).toBe(true);
    expect(await ids({ skillIdPrefix: 'authn.node' })).toEqual(unfiltered);
  });
});

describe('the help of frodo mcp', () => {
  const originalArgv = process.argv;
  let texts;

  /** The help of a command and of every command below it, with the usage examples. */
  const helpOfTree = (command) => [
    { name: command.name(), text: renderFullHelp(command) },
    ...command.commands
      .filter((child) => child.name() !== 'help')
      .flatMap(helpOfTree),
  ];

  beforeAll(async () => {
    // the usage examples are only built for -hhh (see FrodoCommand.addHelpText)
    process.argv = [...originalArgv, '--help-all'];
    const group = (await import('../../src/cli/mcp/mcp.ts')).default();
    texts = helpOfTree(group);
  });

  afterAll(() => {
    process.argv = originalArgv;
  });

  test('covers the group and every command of the server', () => {
    const names = texts.map((entry) => entry.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'mcp',
        'server',
        'capabilities',
        'info',
        'policies',
        'profiles',
        'start',
        'stop',
        'tools',
      ])
    );
    expect(names).not.toContain('skills');
  });

  test('says nothing about skills, in any command, in its options or in its examples', () => {
    expect(
      texts.flatMap((entry) => wordingIn(`help of ${entry.name}`, entry.text))
    ).toEqual([]);
  });

  test('names the command that lists the capabilities, and says that they are not the capabilities of the handshake', () => {
    const text = texts.find((entry) => entry.name === 'capabilities').text;
    expect(text).toContain('frodo mcp server capabilities');
    expect(text.replace(/\s+/g, ' ')).toContain(
      'Not the protocol capabilities of the handshake.'
    );
  });
});

describe('the source of the modules', () => {
  const sources = (folder, keep) =>
    readdirSync(folder, { recursive: true })
      .filter((name) => name.endsWith('.ts') && keep(name))
      .sort()
      .map((name) => join(folder, name));

  const files = [
    ...sources('src/ops', (name) => /^Mcp[^/]*\.ts$/.test(name)),
    ...sources('src/cli/mcp', () => true),
  ];

  test('there are sources to read', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'src/ops/McpServerOps.ts',
        'src/ops/McpServerMetadata.ts',
        'src/ops/McpLogger.ts',
        'src/cli/mcp/server/server-capabilities.ts',
        'src/cli/mcp/server/server-start.ts',
      ])
    );
  });

  test.each(files)('%s says nothing about skills, in code or in comments', (file) => {
    expect(wordingInSource(file, readFileSync(file, 'utf8'))).toEqual([]);
  });
});

describe('the guides that name the server', () => {
  /**
   * The one place in the README that names the old names on purpose: the paragraph under "Breaking changes" that says what was
   * renamed. MIGRATION.md is not scanned at all, since its entries map the old names to the new ones.
   */
  const RENAME_NOTICE = /^\*\*5\.0\.0 renames the MCP catalog entries[^\n]*\n(?:[^\n]+\n)*/m;

  test('the README has the one notice that names the old names, under Breaking changes', () => {
    const readme = readFileSync('.github/README.md', 'utf8');
    const notice = readme.match(RENAME_NOTICE)?.[0] ?? '';
    expect(notice).toContain('`frodo_find_skills`');
    expect(notice).toContain('`frodo mcp server skills`');
    expect(readme.indexOf(notice)).toBeGreaterThan(
      readme.indexOf('### Breaking changes')
    );
    expect(readme.indexOf(notice)).toBeLessThan(
      readme.indexOf('### New in 4.x')
    );
  });

  test.each(['.github/README.md', 'docs/MCP_CLIENT_SETUP.md'])(
    '%s says nothing about skills outside the phrases that mean an agent skill',
    (file) => {
      const text = readFileSync(file, 'utf8').replace(RENAME_NOTICE, '');
      expect(wordingInSource(file, text)).toEqual([]);
    }
  );
});
