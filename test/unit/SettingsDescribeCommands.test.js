import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { getAliasKind } from '../../src/cli/FrodoCommand.ts';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { fullName, loadCommandTree } from '../utils/CommandExamples.js';

/**
 * The commands that print a local setting are `describe`, as on the other
 * commands. Their former name `show` keeps working as a transition alias
 * (decision records 0048 and 0049): the help names it, and typing it prints one
 * notice on stderr.
 */
const RENAMED = ['airgap', 'theme', 'update-check'];

const binaryPath = ensureFrodoArtifact();

let directory;
let leaves;

beforeAll(async () => {
  ({ leaves } = await loadCommandTree());
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-describe-cli-'));
});

afterAll(() => {
  fs.rmSync(directory, { recursive: true, force: true });
});

/** Runs the built CLI with an empty home. */
function run(...args) {
  const env = {
    ...process.env,
    HOME: directory,
    USERPROFILE: directory,
    FRODO_CONFIG_PATH: path.join(directory, '.frodo'),
    FRODO_NO_PROMPT: '1',
    NO_COLOR: '1',
  };
  delete env.FRODO_AIRGAPPED;
  return spawnSync(binaryPath, args, { env, encoding: 'utf8', input: '' });
}

const noticeOf = (result) =>
  result.stderr.includes("'show' is now called 'describe'");

describe.each(RENAMED)('settings %s describe', (group) => {
  const command = () =>
    leaves.find(
      (leaf) => fullName(leaf) === `frodo settings ${group} describe`
    );

  it('keeps show as the transition alias of describe', () => {
    expect(command()).toBeDefined();
    expect(command().aliases()).toEqual(['show']);
    expect(getAliasKind(command(), 'show')).toBe('transition');
    expect(leaves.map(fullName)).not.toContain(`frodo settings ${group} show`);
  });

  it('does the same under both names, and says once that show is the old one', () => {
    const described = run('settings', group, 'describe');
    const shown = run('settings', group, 'show');
    expect(described.status).toBe(0);
    expect(shown.status).toBe(0);
    expect(described.stdout).not.toBe('');
    expect(shown.stdout).toBe(described.stdout);
    expect(noticeOf(shown)).toBe(true);
    expect(noticeOf(described)).toBe(false);
  });

  it('names the old name at the end of its description', () => {
    const help = run('settings', group, 'show', '--help').stdout;
    expect(help).toContain(`Usage: frodo settings ${group} describe`);
    expect(help.replace(/\s+/g, ' ')).toContain('(formerly: show)');
  });
});
