/**
 * How the MCP server reads the capability inventory of the library when it replaces a result that is larger than
 * its inline limit: only for a result that has a capability id, once per process, and never in a way that turns a
 * result that was produced into an error.
 *
 * The inventory is read the first time a result is replaced and kept for the life of the process, so these tests
 * depend on their order: each one starts from what the one before it left. The first one runs before any result of
 * a capability was replaced.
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
const { buildSuccessResult, replyToTool } =
  await import('../../src/ops/McpServerOps.ts');

const INLINE_LIMIT_BYTES = 256 * 1024;
const HINTED_CAPABILITY = 'idm.config.readConfigEntity';
const NOTE_START = 'Result exceeded the inline response limit. ';

const read = jest.spyOn(frodo.mcp, 'buildCapabilityInventory');

const largeResult = (extra) => ({
  toolName: 'frodo_dispatch_read_only',
  data: 'x'.repeat(INLINE_LIMIT_BYTES),
  ...extra,
});
const stubOf = (result) =>
  JSON.parse(buildSuccessResult(result).content[0].text);

beforeEach(() => {
  read.mockClear();
});

afterAll(() => {
  read.mockRestore();
});

describe('the capability inventory, read to word a replaced result', () => {
  test('is not read for a result that has no capability id, as the result of frodo_discover has none', () => {
    const discovery = stubOf(
      largeResult({ toolName: 'frodo_discover', metadata: {} })
    );

    expect(discovery.truncated).toBe(true);
    expect(discovery.warning).toMatch(
      /holds none of the result\. Narrow the request\.$/
    );
    expect(read).not.toHaveBeenCalled();
  });

  test('never turns a result that was produced into an error when it cannot be read, and the stub then names nothing', async () => {
    read.mockImplementationOnce(() => {
      throw new Error('the inventory cannot be built');
    });

    const answered = await replyToTool(async () =>
      largeResult({ descriptorId: HINTED_CAPABILITY })
    );

    expect(read).toHaveBeenCalledTimes(1);
    expect(answered.isError).not.toBe(true);
    const stub = JSON.parse(answered.content[0].text);
    expect(stub).toMatchObject({
      truncated: true,
      returned: 0,
      data: {
        _truncated: true,
        message: `${NOTE_START}Narrow the request.`,
      },
    });
    expect(stub.warning).toMatch(
      /holds none of the result\. Narrow the request\.$/
    );
    expect(stub.metadata.result.warning).toBe(
      `${NOTE_START}Narrow the request.`
    );
    expect(JSON.stringify(stub)).not.toContain('the inventory cannot be built');
  });

  test('is read again by the next result after a failure, which then gets the hint of its capability', () => {
    const stub = stubOf(largeResult({ descriptorId: HINTED_CAPABILITY }));

    expect(read).toHaveBeenCalledTimes(1);
    expect(stub.warning).toContain('`idm.config.readSubConfigEntity`');
    expect(stub.metadata.result.warning).toContain(
      '`idm.config.readSubConfigEntity`'
    );
  });

  test('is not read again for any of the results that follow, whether the capability is listed or not, or has no id', () => {
    for (const descriptorId of [
      HINTED_CAPABILITY,
      'agent.readAIAgent',
      'authn.journey.readJourneys',
      'zz.not.a.capability',
    ]) {
      stubOf(largeResult({ descriptorId }));
    }
    stubOf(largeResult({ toolName: 'frodo_discover' }));
    stubOf(largeResult({ descriptorId: 42 }));

    expect(read).not.toHaveBeenCalled();
  });
});
