/**
 * The token of the MCP server over HTTP when the person who starts it gives
 * none: made once, kept in a file that only its owner can read, and used again
 * by every later start. All token texts here are made up.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { jest } from '@jest/globals';
import {
  getMcpServerTokenPath,
  readOrCreateMcpServerToken,
} from '../../src/ops/McpServerToken.ts';

const onPosix = process.platform === 'win32' ? test.skip : test;

describe('the token that the MCP server makes for itself', () => {
  const before = process.env.FRODO_CONFIG_PATH;
  let root;
  let config;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-token-'));
    config = path.join(root, 'config');
    process.env.FRODO_CONFIG_PATH = config;
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    if (before === undefined) delete process.env.FRODO_CONFIG_PATH;
    else process.env.FRODO_CONFIG_PATH = before;
  });

  const file = () => path.join(config, 'McpServerToken');
  const mode = (name) => fs.statSync(name).mode & 0o777;

  test('lives in the config directory', () => {
    expect(getMcpServerTokenPath()).toBe(file());
  });

  test('is made once, long and random, and given again by later starts', () => {
    const first = readOrCreateMcpServerToken();
    const second = readOrCreateMcpServerToken();

    expect(first).toEqual({
      path: file(),
      token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
    });
    expect(second).toEqual(first);
    expect(fs.readFileSync(file(), 'utf8')).toBe(`${first.token}\n`);
    // no temporary file is left behind
    expect(fs.readdirSync(config)).toEqual(['McpServerToken']);
  });

  test('is another one in another config directory', () => {
    const first = readOrCreateMcpServerToken().token;
    process.env.FRODO_CONFIG_PATH = path.join(root, 'other');

    expect(readOrCreateMcpServerToken().token).not.toBe(first);
  });

  onPosix('is readable by its owner only', () => {
    readOrCreateMcpServerToken();

    expect(mode(file())).toBe(0o600);
    expect(mode(config)).toBe(0o700);
  });

  onPosix('is tightened when others could read it', () => {
    const { token } = readOrCreateMcpServerToken();
    fs.chmodSync(file(), 0o644);

    expect(readOrCreateMcpServerToken().token).toBe(token);
    expect(mode(file())).toBe(0o600);
  });

  test('that somebody put there is used as it is', () => {
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(file(), '  made-up-token-of-the-user-0001  \n');

    expect(readOrCreateMcpServerToken().token).toBe(
      'made-up-token-of-the-user-0001'
    );
  });

  test.each([
    ['nothing', ''],
    ['a text that is too short', 'short\n'],
    ['two words', 'made-up-token made-up-token\n'],
  ])('is refused when the file holds %s, and left alone', (_name, content) => {
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(file(), content);

    expect(() => readOrCreateMcpServerToken()).toThrow(
      `${file()} does not hold a token`
    );
    expect(fs.readFileSync(file(), 'utf8')).toBe(content);
  });

  onPosix('is refused when the file belongs to another user', () => {
    const { token } = readOrCreateMcpServerToken();
    const owner = process.getuid();
    const asOther = jest.spyOn(process, 'getuid').mockReturnValue(owner + 1);
    try {
      expect(() => readOrCreateMcpServerToken()).toThrow(
        `${file()} belongs to another user`
      );
    } finally {
      asOther.mockRestore();
    }
    expect(fs.readFileSync(file(), 'utf8').trim()).toBe(token);
  });

  test('is refused when its place holds a directory', () => {
    fs.mkdirSync(file(), { recursive: true });

    expect(() => readOrCreateMcpServerToken()).toThrow(
      `${file()} is not a file`
    );
  });
});
