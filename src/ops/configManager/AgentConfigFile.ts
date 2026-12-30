import { printable, shownIdInSingleQuotes } from '../../utils/PlainName';
import {
  skippedForOtherFamily,
  type AgentFamilySelection,
} from '../AgentFamilies';
import { skippedForDedicatedKind } from '../DedicatedAgentKinds';

/**
 * The config file of the pulls of agents and OAuth2 clients, which says what to pull and how to override it: for each realm,
 * for each agent type, the objects (`id`, and the `overrides`).
 */

/** The entries of a config file, or of the one object that a name stands for. */
export type AgentEntries = Record<
  string,
  Record<string, { id: string; overrides?: Record<string, unknown> }[]>
>;

/** What a JSON value is, in the words of a message. */
function describeJsonValue(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'a list';
  if (typeof value === 'object') return 'an object';
  if (typeof value === 'string') return 'a string';
  if (typeof value === 'number') return 'a number';
  return 'a boolean';
}

/**
 * Check that a config file has the shape that a pull reads: `{ "<realm>": { "<agent type>": [ { "id": "<id>", "overrides": { ... } } ] } }`.
 * The entries of an agent type that another command pulls are not looked at, because this command only names them.
 * @param {unknown} content what the file holds
 * @param {string} file the path of the file, for the message (written out, so that no control character of the name reaches the terminal)
 * @param {AgentFamilySelection} family the family that the command pulls
 * @returns {string | undefined} undefined when the file has the shape, otherwise the message that names the file, the realm and the agent type (a realm, an agent type and an id are written out, so that no control character of the file reaches the terminal)
 */
export function configFileProblem(
  content: unknown,
  file: string,
  family: AgentFamilySelection
): string | undefined {
  const expected =
    'Expected: { "<realm>": { "<agent type>": [ { "id": "<id>", "overrides": { ... } } ] } }';
  const wrong = (reason: string) =>
    `The config file ${printable(file)} ${reason}. ${expected}`;
  if (
    typeof content !== 'object' ||
    content === null ||
    Array.isArray(content)
  ) {
    return wrong(`is ${describeJsonValue(content)}, not a JSON object`);
  }
  for (const [realm, types] of Object.entries(content)) {
    if (typeof types !== 'object' || types === null || Array.isArray(types)) {
      return wrong(
        `holds ${describeJsonValue(types)} for the realm ${shownIdInSingleQuotes(realm)}, not an object of agent types`
      );
    }
    for (const [agentType, entries] of Object.entries(types)) {
      if (
        skippedForDedicatedKind(agentType) ||
        skippedForOtherFamily(family, agentType)
      ) {
        continue;
      }
      if (!Array.isArray(entries)) {
        return wrong(
          `holds ${describeJsonValue(entries)} for the agent type ${shownIdInSingleQuotes(agentType)} of the realm ${shownIdInSingleQuotes(realm)}, not a list`
        );
      }
      for (const entry of entries) {
        if (
          typeof entry !== 'object' ||
          entry === null ||
          Array.isArray(entry) ||
          typeof entry.id !== 'string'
        ) {
          return wrong(
            `has an entry of the agent type ${shownIdInSingleQuotes(agentType)} in the realm ${shownIdInSingleQuotes(realm)} without an id`
          );
        }
        if (
          entry.overrides !== undefined &&
          (typeof entry.overrides !== 'object' ||
            entry.overrides === null ||
            Array.isArray(entry.overrides))
        ) {
          return wrong(
            `has an entry ${shownIdInSingleQuotes(entry.id)} of the agent type ${shownIdInSingleQuotes(agentType)} in the realm ${shownIdInSingleQuotes(realm)} whose overrides are not an object`
          );
        }
      }
    }
  }
  return undefined;
}
