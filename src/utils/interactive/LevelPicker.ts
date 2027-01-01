/**
 * The picker of a mitigation level, for `frodo security mitigate` without `--level` on a finding that has several.
 * Nothing is preselected: a level is a choice of the person, so Enter does nothing until one is chosen.
 */
import { escapableSelect, ESCAPE, RIGHT } from './EscapableSelectPrompt';
import { EXIT_ALL } from './ExitAll';

/** One level as the picker shows it. */
export interface LevelChoice<Value> {
  value: Value;
  /** The row of the list. */
  name: string;
  /** What the level does, shown above the list. */
  summary: string;
}

/**
 * Asks for one level.
 * @param message the question, which names the finding
 * @param levels the levels, in the order of the finding
 * @returns the value of the level, or undefined when the person chose none (Escape)
 */
export async function pickLevel<Value>(
  message: string,
  levels: LevelChoice<Value>[]
): Promise<Value | undefined> {
  const answer = await escapableSelect<Value>({
    message,
    intro: levels.map((level) => ({ text: level.summary })),
    choices: levels.map(({ value, name }) => ({ value, name })),
    preselect: false,
    enterLabel: (highlighted) => (highlighted === undefined ? '' : 'select'),
    escapeLabel: 'cancel',
  });
  if (answer === ESCAPE || answer === RIGHT || answer === EXIT_ALL)
    return undefined;
  return answer as Value;
}
