/**
 * The bearer token of `frodo mcp server start --transport http` when the person
 * who starts the server gives none. It is made once, kept in `McpServerToken`
 * in the frodo config directory, readable by its owner only, and used again by
 * every later start, so that a client is configured once. Deleting the file
 * makes the next start make a new one. The token is never printed: only the
 * path of the file is.
 *
 * Imports no frodo-lib, like McpServerLockfile.ts, for direct unit coverage.
 */

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** What a token in the file looks like: one word of at least 16 characters. */
const TOKEN = /^[\x21-\x7e]{16,}$/;

/**
 * The file of the token: `<config dir>/McpServerToken`, the config directory
 * being FRODO_CONFIG_PATH when set, else `~/.frodo`.
 * @returns {string} the path
 */
export function getMcpServerTokenPath(): string {
  return path.join(
    process.env.FRODO_CONFIG_PATH || `${os.homedir()}/.frodo`,
    'McpServerToken'
  );
}

/**
 * Write a new token, unless there is a file already. The token is written to a
 * file of its own and linked into place, so that no start ever reads half a
 * token and two starts at once keep one token.
 * @param {string} file the file of the token
 */
function createTokenFile(file: string): void {
  const content = `${randomBytes(32).toString('base64url')}\n`;
  const ownerOnly = { mode: 0o600, flag: 'wx' };
  const temporary = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(temporary, content, ownerOnly);
  try {
    fs.linkSync(temporary, file);
  } catch (error) {
    if (error.code !== 'EEXIST') {
      // a file system without hard links
      fs.writeFileSync(file, content, ownerOnly);
    }
  } finally {
    fs.unlinkSync(temporary);
  }
}

/**
 * The token of the file, which is refused when it is not the user's own file
 * that holds a token.
 * @param {string} file the file of the token
 * @returns {string} the token
 */
function readTokenFile(file: string): string {
  const stat = fs.statSync(file);
  if (!stat.isFile()) {
    throw new Error(
      `${file} is not a file: remove it, the next start makes a new one.`
    );
  }
  // there is no owner and no mode to check on Windows
  if (process.getuid) {
    if (stat.uid !== process.getuid()) {
      throw new Error(
        `${file} belongs to another user: remove it, the next start makes a new one.`
      );
    }
    if (stat.mode & 0o077) fs.chmodSync(file, 0o600);
  }
  const token = fs.readFileSync(file, 'utf8').trim();
  if (!TOKEN.test(token)) {
    throw new Error(
      `${file} does not hold a token: remove it, the next start makes a new one.`
    );
  }
  return token;
}

/**
 * The token of the file, made first when there is no file.
 * @returns {{ token: string; path: string }} the token and the file that holds it
 */
export function readOrCreateMcpServerToken(): { token: string; path: string } {
  const file = getMcpServerTokenPath();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    createTokenFile(file);
  }
  return { token: readTokenFile(file), path: file };
}
