/**
 * The files that still call the three old property helpers of
 * `src/utils/terminal/Console.ts` (`createKeyValueTable`, `createObjectTable`,
 * `getTableRowsFromArray`). Used only by PropertyLayoutGuard.test.js.
 *
 * This list only ever shrinks:
 * - NEVER add a file here. A command that describes one thing prints it with
 *   `printDocument` (parts: `src/utils/terminal/PropertyLayout.ts`); see
 *   `.github/instructions/cli-commands.instructions.md`.
 * - When you move a file to `printDocument`, delete its line. The test fails
 *   until you do, so the list cannot go stale. The helpers themselves are
 *   deleted from `Console.ts` when the list is empty.
 *
 * Generated from `src` on 2026-12-18; sorted, one file per line.
 */
export const LEGACY_CALLERS_OF_THE_OLD_PROPERTY_HELPERS = [
  'src/cli/conn/conn-service-account-describe.ts',
  'src/cli/info/info.ts',
  'src/cli/settings/settings-theme-describe.ts',
  'src/ops/AdminOps.ts',
  'src/ops/AuthenticationSettingsOps.ts',
  'src/ops/ConnectionProfileOps.ts',
  'src/ops/IdmOps.ts',
  'src/ops/LogOps.ts',
  'src/ops/NodeOps.ts',
  'src/ops/PolicyOps.ts',
  'src/ops/PolicySetOps.ts',
  'src/ops/RealmOps.ts',
  'src/ops/ResourceTypeOps.ts',
  'src/ops/Saml2Ops.ts',
  'src/ops/ScriptOps.ts',
  'src/ops/SecretStoreOps.ts',
  'src/ops/SessionOps.ts',
  'src/ops/cloud/SecretsOps.ts',
  'src/ops/cloud/VariablesOps.ts',
  'src/ops/cloud/iga/IgaEventOps.ts',
  'src/ops/cloud/iga/IgaScopeOps.ts',
  'src/ops/cloud/iga/IgaWorkflowOps.ts',
];
