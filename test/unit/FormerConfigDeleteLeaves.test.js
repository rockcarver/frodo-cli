import {
  FORMER_CONFIG_DELETE_LEAVES,
  formerConfigDeleteReplacement,
} from '../../src/utils/domain/FormerConfigDeleteLeaves.ts';
import { REMOVED_DELETE_COMMANDS } from '../utils/ConfigDeleteReplacements.js';

/**
 * The words of the removed per-type `config delete` commands that the whole
 * configuration delete refuses in the place of the host. The table of the
 * removal (test/utils/ConfigDeleteReplacements.js) is what the words are
 * compared with, so a command that is removed and not refused fails here.
 */
describe('the words of the removed commands', () => {
  test('are the 23 commands of the removal, with their aliases and their replacements', () => {
    expect(FORMER_CONFIG_DELETE_LEAVES).toHaveLength(23);
    expect(
      FORMER_CONFIG_DELETE_LEAVES.map(({ word, aliases, instead }) => ({
        removed: word,
        aliases,
        instead,
      }))
    ).toEqual(REMOVED_DELETE_COMMANDS);
  });

  test.each(
    REMOVED_DELETE_COMMANDS.flatMap((row) =>
      [row.removed, ...row.aliases].map((word) => [word, row.instead])
    )
  )('%s is refused and names the command that replaces it', (word, instead) => {
    expect(formerConfigDeleteReplacement(word)).toEqual(
      instead.map((words) => `frodo ${words.join(' ')}`)
    );
  });

  test('tenant-config names both delete commands that replace it', () => {
    expect(formerConfigDeleteReplacement('tenant-config')).toEqual([
      'frodo esv secret delete',
      'frodo esv variable delete',
    ]);
  });

  test.each([
    ['matrix'],
    ['https://openam-matrix.example.com/am'],
    ['Journeys'],
    ['journey'],
    [''],
    [undefined],
  ])('%j is a host and is not refused', (word) => {
    expect(formerConfigDeleteReplacement(word)).toBeUndefined();
  });
});
