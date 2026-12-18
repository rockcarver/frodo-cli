import { jest } from '@jest/globals';

import { McpLogger } from '../../src/ops/McpLogger.ts';

describe('McpLogger', () => {
  // Suppress stderr output from dispatch() during tests that don't explicitly
  // test stderr behaviour; restored after each test via jest.restoreAllMocks().
  beforeEach(() => {
    jest.spyOn(process.stderr, 'write').mockReturnValue(true);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('applies the default info threshold', () => {
    const records = [];
    const logger = new McpLogger();

    logger.debug('hidden', 'debug message');
    logger.info('visible', 'info message');
    logger.attachSink((record) => records.push(record));

    expect(records).toEqual([
      { level: 'info', data: 'visible: info message' },
    ]);
  });

  test('off suppresses every level', () => {
    const records = [];
    const logger = new McpLogger('off');

    logger.error('error', 'message');
    logger.attachSink((record) => records.push(record));

    expect(records).toEqual([]);
  });

  test('maps warn to the MCP warning level', () => {
    const records = [];
    const logger = new McpLogger('warn');

    logger.warn('event', 'message');
    logger.attachSink((record) => records.push(record));

    expect(records).toEqual([{ level: 'warning', data: 'event: message' }]);
  });

  test('bounds the startup buffer and evicts debug records first', () => {
    const records = [];
    const logger = new McpLogger('debug', 2);

    logger.debug('debug', 'first');
    logger.info('info', 'second');
    logger.error('error', 'third');
    logger.attachSink((record) => records.push(record));

    expect(records).toEqual([
      { level: 'info', data: 'info: second' },
      { level: 'error', data: 'error: third' },
    ]);
  });

  test('drops startup records when buffering is disabled', () => {
    const records = [];
    const logger = new McpLogger('info', 0);

    logger.info('event', 'message');
    logger.attachSink((record) => records.push(record));

    expect(records).toEqual([]);
  });

  test('truncates messages to the configured bound', () => {
    const records = [];
    const logger = new McpLogger('info', 100, 12);

    logger.info('event', 'a long message');
    logger.attachSink((record) => records.push(record));

    expect(records).toEqual([{ level: 'info', data: 'event: a lon' }]);
  });

  test('flushes buffered records once and sends new records to the sink', () => {
    const firstSinkRecords = [];
    const secondSinkRecords = [];
    const logger = new McpLogger();

    logger.info('buffered', 'message');
    logger.attachSink((record) => firstSinkRecords.push(record));
    logger.attachSink((record) => secondSinkRecords.push(record));
    logger.info('live', 'message');

    expect(firstSinkRecords).toEqual([
      { level: 'info', data: 'buffered: message' },
    ]);
    expect(secondSinkRecords).toEqual([
      { level: 'info', data: 'live: message' },
    ]);
  });

  test('isolates synchronous and asynchronous sink failures', async () => {
    const logger = new McpLogger();

    logger.attachSink(() => {
      throw new Error('sync failure');
    });
    expect(() => logger.info('sync', 'message')).not.toThrow();

    logger.attachSink(() => Promise.reject(new Error('async failure')));
    logger.info('async', 'message');
    await new Promise((resolve) => setImmediate(resolve));
  });

  test('writes <timestamp> [frodo-mcp] <level>: <data> line to process.stderr for every dispatched record', () => {
    const captured = [];
    // Replace the suppressing spy set up by beforeEach with a capturing one.
    jest.spyOn(process.stderr, 'write').mockImplementation((s) => {
      captured.push(String(s));
      return true;
    });

    const logger = new McpLogger('info');
    logger.info('startup', 'hello world');

    expect(captured).toHaveLength(1);
    expect(captured[0]).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[frodo-mcp\] info: startup: hello world\n$/
    );
  });

  test('does not add a timestamp to the record sent to an attached MCP sink — only the stderr line gets one', () => {
    const records = [];
    const logger = new McpLogger('info');

    logger.info('event', 'message');
    logger.attachSink((record) => records.push(record));

    expect(records).toEqual([{ level: 'info', data: 'event: message' }]);
  });

  test('formats discovery summaries and ranked candidate details', () => {
    const records = [];
    const logger = new McpLogger();

    logger.trace(
      {
        event: 'tool.completed',
        toolName: 'frodo_find_capabilities',
        criteria: {
          query: 'journey',
          domain: 'authn',
          objectType: 'Journey Type',
          capabilityIdPrefix: 'authn.journey',
          operationTypes: [
            'read',
            'list',
            'count',
            'export',
            'import',
            'create',
          ],
          riskClasses: ['low', 'medium'],
          kind: 'generic',
          limit: 7,
        },
        candidateCount: 2,
        resultCount: 2,
        elapsedMs: 4,
        topCandidates: [
          { capabilityId: 'alpha', routingStatus: 'preferred' },
          { capabilityId: 'beta', routingStatus: 'compatible' },
        ],
      },
      (record) => records.push(record)
    );

    expect(records).toHaveLength(1);
    expect(records[0]).toEqual({
      level: 'info',
      data: 'tool.completed: tool=frodo_find_capabilities criteria=[query="journey" domain=authn objectType="Journey Type" capabilityIdPrefix=authn.journey operations=[read,list,count,export,import,+1] risks=[low,medium] kind=generic limit=7] candidates=2 results=2 topCandidates=[alpha(preferred), beta(compatible)] elapsedMs=4',
    });
  });

  test('names the capability that a tool call ran with the key capability, not skill', () => {
    const records = [];
    new McpLogger().trace(
      {
        event: 'tool.completed',
        toolName: 'frodo_dispatch_read_only',
        descriptorId: 'authn.journey.readJourney',
        elapsedMs: 3,
      },
      (record) => records.push(record)
    );

    expect(records).toEqual([
      {
        level: 'info',
        data: 'tool.completed: tool=frodo_dispatch_read_only capability=authn.journey.readJourney elapsedMs=3',
      },
    ]);
  });
});