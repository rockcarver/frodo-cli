/**
 * List commands from before the rule that a list command prints ids by default
 * and its table with `-l, --long`, which have no `-l, --long` yet. Used only by
 * CommandNames.test.js.
 *
 * This list only ever shrinks:
 * - NEVER add a command here. A new list command has `-l, --long` (see
 *   src/cli/_template/something-list.ts).
 * - When you give a command listed here the option, delete its line. The test
 *   fails until you do, so the list cannot go stale.
 *
 * Generated from the command tree on 2026-12-29; sorted, one command per line.
 */
export const LEGACY_LIST_COMMANDS_WITHOUT_LONG = [
  'admin federation list',
  'authz set list',
  'config preset list',
  'config preset object list',
  'config preset type list',
  'config preset value list',
  'conn service-account list',
  'esv secret version list',
  'idm list',
  'idp list',
  'log list',
  'mcp server capabilities',
  'mcp server policies',
  'mcp server profiles',
  'mcp server tools',
  'session list',
  'settings theme list',
];
