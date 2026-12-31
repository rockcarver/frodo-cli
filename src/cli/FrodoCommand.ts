import fs from 'fs';
import {
  frodo,
  FrodoError,
  state,
  type RetryStrategy,
} from '@rockcarver/frodo-lib';
import {
  AddHelpTextContext,
  Argument,
  Command,
  Help,
  Option,
  type ErrorOptions,
} from 'commander';
import propertiesReader from 'properties-reader';
import {
  setCredentialOverride,
  setForceLoginAsUser,
  setOpenBrowser,
  setUseDeviceFlow,
} from '../ops/AuthenticateOps.js';
import { REQUIRE_PQC_FLAG, requirePqc } from '../ops/PqcOps.js';
import { accessFootnote } from '../utils/AccessCommandAreas.js';
import { realmFolderOf, trimRealmSlashes } from '../utils/ConfigTreePath.js';
import { refuseUserInfo } from '../utils/connection/RefuseHostUserInfo.js';
import { flushAuthoringPrint } from '../utils/interactive/AuthoringPrintState.js';
// Type-only: the credential vocabulary lives in the interactive layer
// (see docs/INTERACTIVE-COMMANDS.md, layering).
import type { CredentialOverrideType } from '../utils/interactive/ConnectionProfilePickers';
import { markNeverSaved } from '../utils/interactive/DefaultsStore.js';
import { getEntityPicks } from '../utils/interactive/EntityPickers.js';
import { registerEntityPickFamilies } from '../utils/interactive/EntityPickFamilies.js';
import {
  escapableSelect,
  ESCAPE,
  RIGHT,
} from '../utils/interactive/EscapableSelectPrompt.js';
import { EXIT_ALL, EXIT_ALL_SIGNAL } from '../utils/interactive/ExitAll.js';
import { isLoneNegated } from '../utils/interactive/OptionConflicts.js';
import { passStateApplied } from '../utils/interactive/PassLogin.js';
import {
  positionalIndex,
  positionalValue,
  replacePositionalValue,
} from '../utils/interactive/PositionalArgs.js';
import { canPrompt } from '../utils/interactive/PromptGate.js';
import {
  promptingOptedOut,
  setNoPromptOption,
} from '../utils/interactive/PromptOptOut';
import {
  declareRealmPickerOnlyWith,
  declareRealmUse,
  realmUseOf,
} from '../utils/interactive/RealmUse.js';
import {
  markSecret,
  SECRET_OPTION_HELP,
} from '../utils/interactive/SecretOptions.js';
import { reportNamesTakenFromEnvironment } from '../utils/operation/EnvironmentNames.js';
import { refuseForgivenessOfNamedDelete } from '../utils/operation/NamedDelete.js';
import {
  ALLOW_UNRESOLVED_ESV_ATTRIBUTE,
  allowFailuresHelpWithEsv,
  esvPlaceholderTexts,
  unresolvedEsvOption,
} from '../utils/operation/UnresolvedEsvOption.js';
import {
  ALLOW_FAILURES_HELP,
  ALLOW_FAILURES_OPTION,
} from '../utils/OperationRun.js';
import { isTruthyOptInValue } from '../utils/settings/EnvFlags.js';
import {
  cleanupProgressIndicators,
  createProgressIndicator,
  curlirizeMessage,
  debugMessage,
  printError,
  printMessage,
  stopProgressIndicator,
  updateProgressIndicator,
  verboseMessage,
} from '../utils/terminal/Console.js';
import { setMachineOutput } from '../utils/terminal/MachineOutput.js';
import { assertAliasesFree, copyOptionAliases } from './OptionAlias.js';
import {
  deferMissingMandatoryOption,
  deferOneOfGroups,
  deferSkipConnectionPrompts,
  getOneOfGroups,
  resolveInteractiveInputs,
  setActiveActionCommand,
  type OptionRequirementSpec,
} from './ResolveInteractiveInputs.js';
import {
  emptySelectorParserOf,
  refuseEmptySelector,
  refuseInvalidSelectors,
} from './SelectorOption.js';

// The command families that have a registered entity picker (record 0038)
registerEntityPickFamilies();

/**
 * The path of a command without the program name, for example `iga workflow list`.
 * @param command A command of the tree.
 * @returns The names from the command up to the program, in order.
 */
function commandPathOf(command: Command): string {
  const names: string[] = [];
  for (let c: Command | null = command; c; c = c.parent) {
    names.unshift(c.name());
  }
  if (names[0] === 'frodo') names.shift();
  return names.join(' ');
}

// Frodo constants
const constants = frodo.utils.constants;
const {
  DEFAULT_REALM_KEY,
  DEPLOYMENT_TYPES,
  RETRY_STRATEGIES,
  RETRY_NOTHING_KEY,
} = constants;
const { convertPrivateKeyToPem } = frodo.utils.crypto;

// Default heading for grouped subcommands.
const COMMANDS_HEADING = 'Commands:';
// Heading for command-specific options that do not declare a group.
const COMMAND_OPTIONS_HEADING = 'Options:';
// Group for connection and deployment endpoint settings.
const CONNECTION_OPTIONS_HEADING = 'Connection Options:';
// Group for login and credential-related settings.
export const AUTHENTICATION_OPTIONS_HEADING = 'Authentication Options:';
// Group for runtime behavior controls.
const RUNTIME_OPTIONS_HEADING = 'Runtime Options:';
// Group for output and diagnostics controls.
const OUTPUT_OPTIONS_HEADING = 'Output Options:';
// Help flags intentionally use the same visible label as command options to keep a single
// "Options:" section in help output while still preserving a separate semantic bucket.
const HELP_OPTIONS_HEADING = 'Options:';
// Top-level env var section for host/realm/endpoint values.
const CONNECTION_ENVIRONMENT_VARIABLES_HEADING = 'Connection:';
// Top-level env var section for auth and credentials.
const AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING = 'Authentication:';
// Top-level env var section for runtime behavior.
const RUNTIME_ENVIRONMENT_VARIABLES_HEADING = 'Runtime:';
// Top-level env var section for output and debug toggles.
const OUTPUT_ENVIRONMENT_VARIABLES_HEADING = 'Output:';

/**
 * Stable identity for what kind of option this is, independent of which
 * heading it renders under. Headings are purely cosmetic (renamed or
 * reorganized freely for display); category is the semantic identity that
 * drives bulk-omission decisions (e.g. `{ local: true }` dropping every
 * Authentication/Connection option from a command that never calls
 * getTokens()), so that reorganizing display headings can never silently
 * change which options a command gets.
 */
export enum OptionCategory {
  Command = 'command',
  Connection = 'connection',
  Authentication = 'authentication',
  Runtime = 'runtime',
  Output = 'output',
}
// Short flag alias for --help-more; triggers level-2 help showing all option groups.
const HELP_MORE_SHORT_FLAG = '-hh';
// Level-2 help flag: shows all option groups (Connection, Authentication, Runtime, Output)
// that are hidden from basic -h output, including stability badges. Does not include env vars.
const HELP_MORE_FLAG = '--help-more';
// Short flag alias for --help-all; triggers level-3 help showing everything.
const HELP_ALL_SHORT_FLAG = '-hhh';
// Level-3 help flag: shows all option groups plus environment variable sections.
// Superset of --help-more output. Stability badges appear at all levels.
const HELP_ALL_FLAG = '--help-all';
// Fallback help text width used when the terminal width cannot be determined.
const DEFAULT_HELP_WIDTH = 100;
// Absolute minimum help text width; applied at all help levels regardless of terminal width.
const MINIMUM_HELP_WIDTH = 60;
// Padding between option flags and their descriptions in help output.
const ENVIRONMENT_VARIABLE_NAME_INDENT = 4;
// Padding between environment variable descriptions and their group headings in help output.
const ENVIRONMENT_VARIABLE_DESCRIPTION_PADDING = 2;
// Property key used to attach stability metadata to Commander objects (commands, options,
// arguments). The double-underscore prefix avoids collision with Commander's own property
// namespace. Typed `as const` so TypeScript treats it as a literal type for type-safe
// indexed access via the `StabilityAnnotated` interface.
const STABILITY_METADATA_KEY = '__frodoStabilityMetadata' as const;
const SUPPRESS_STABILITY_WARNING_KEY =
  '__frodoSuppressStabilityWarning' as const;

export type StabilityIndicator =
  'stable' | 'preview' | 'experimental' | 'deprecated';

export type StabilityGateMode = 'option-or-env' | 'option-only' | 'env-only';

export type StabilityGateConfig = {
  requiredOptIn?: boolean;
  optionName?: string;
  envVarName?: string;
  helpText?: string;
  mode?: StabilityGateMode;
};

type StabilityMetadata = {
  level: StabilityIndicator;
  gate?: StabilityGateConfig;
  /**
   * Replaces the generic sentence of the notice a run prints ("This command is
   * deprecated and may be removed in a future release."). A deprecated command
   * uses it to name its replacement.
   */
  message?: string;
};

const stabilityLevelPriority: Record<StabilityIndicator, number> = {
  stable: 0,
  preview: 1,
  experimental: 2,
  deprecated: 3,
};

type StabilityAnnotated = {
  [STABILITY_METADATA_KEY]?: StabilityMetadata;
  [SUPPRESS_STABILITY_WARNING_KEY]?: boolean;
};

/**
 * Logical scope used for deployment-constrained help sub-sections.
 *
 * Keep this in sync with deployment type constants and with
 * `getScopeForDeploymentType()` / `getDeploymentTypeForScope()`.
 */
type DeploymentScope = 'classic-only' | 'cloud-only' | 'forgeops-only';

/**
 * Optional per-command variants for a single environment variable.
 *
 * Use this when a variable has different override rules depending on the
 * command (for example `frodo conn save` versus `frodo log`).
 */
type VariantDescriptor = {
  description: string;
  appliesTo?: string;
  commandNames?: string[];
  include?: (command: FrodoCommand) => boolean;
};

/**
 * Metadata for environment variable help generation.
 *
 * How to add a new env var entry:
 * 1) Add an object to `environmentVariables` with `name`, `description`, and `group`.
 * 2) Add `include` when the variable should only appear if a default arg/option exists.
 * 3) Add `appliesToTypes` and/or `scope` when deployment visibility is constrained.
 * 4) Add `variants` when the override description differs by command.
 */
type EnvironmentVariableDescriptor = {
  name: string;
  description: string;
  group: string;
  appliesToTypes?: string[];
  scope?: DeploymentScope;
  commandNames?: string[];
  include?: (command: FrodoCommand) => boolean;
  variants?: VariantDescriptor[];
};

/**
 * Order of top-level environment variable groups.
 *
 * Add new headings here if you introduce new env var categories and want
 * deterministic output ordering in full help (`-hhh`).
 */
const environmentVariableGroupOrder = [
  CONNECTION_ENVIRONMENT_VARIABLES_HEADING,
  AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
  RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  OUTPUT_ENVIRONMENT_VARIABLES_HEADING,
];

/**
 * Rendering order for scoped deployment sub-sections.
 *
 * This controls the order of inline labels such as `(Classic-only):`
 * in options, env vars, and command lists.
 */
const environmentVariableScopeOrder: DeploymentScope[] = [
  'classic-only',
  'cloud-only',
  'forgeops-only',
];

// Property key used to attach category metadata to Option objects, mirroring
// STABILITY_METADATA_KEY's double-underscore-prefixed convention to avoid
// collision with Commander's own property namespace.
const OPTION_CATEGORY_KEY = '__frodoOptionCategory' as const;

type CategoryAnnotated = {
  [OPTION_CATEGORY_KEY]?: OptionCategory;
};

function setOptionCategory(option: Option, category: OptionCategory): void {
  (option as unknown as CategoryAnnotated)[OPTION_CATEGORY_KEY] = category;
}

/**
 * Reads an option's category, as assigned via `withHelpGroup(...)`.
 * @param option Annotated option.
 * @returns The option's category, or undefined for options that never went
 * through `withHelpGroup(...)` (e.g. help flags added directly).
 */
function getOptionCategory(option: Option): OptionCategory | undefined {
  return (option as unknown as CategoryAnnotated)[OPTION_CATEGORY_KEY];
}

function withHelpGroup(
  option: Option,
  group: string,
  category: OptionCategory
): Option {
  option.helpGroup(group);
  setOptionCategory(option, category);
  return option;
}

/**
 * Annotates an option with stability metadata for help rendering.
 * @param option Option to annotate.
 * @param level Stability level to apply.
 * @returns Same option for chaining.
 */
export function withOptionStability(
  option: Option,
  level: StabilityIndicator,
  gate?: StabilityGateConfig
): Option {
  const metadata = getStabilityMetadata(option);
  setStabilityMetadata(option, {
    ...metadata,
    level,
    gate: gate || metadata.gate,
  });
  return option;
}

/**
 * Annotates an argument with stability metadata for help rendering.
 * @param argument Argument to annotate.
 * @param level Stability level to apply.
 * @returns Same argument for chaining.
 */
export function withArgumentStability(
  argument: Argument,
  level: StabilityIndicator,
  gate?: StabilityGateConfig
): Argument {
  const metadata = getStabilityMetadata(argument);
  setStabilityMetadata(argument, {
    ...metadata,
    level,
    gate: gate || metadata.gate,
  });
  return argument;
}

/**
 * Stores stability metadata on Commander objects.
 * @param target Annotated command, option, or argument.
 * @param metadata Stability metadata to persist.
 */
function setStabilityMetadata(
  target: Command | Option | Argument,
  metadata: StabilityMetadata
) {
  (target as unknown as StabilityAnnotated)[STABILITY_METADATA_KEY] = metadata;
}

/**
 * Why an alias exists. A convenience alias is a second spelling that stays
 * (`frodo conn save` and `frodo conn add`); a transition alias is the OLD name
 * of a renamed command, kept so existing command lines keep running until a
 * major release removes it (record 0048).
 */
export type AliasKind = 'convenience' | 'transition';

/** The kind of each alias, recorded by `withAlias` on the command that owns it. */
const aliasKinds = new WeakMap<Command, Map<string, AliasKind>>();

/**
 * The kind `withAlias` recorded for an alias of a command. Undefined for an
 * alias that was added with plain `.alias()` (lint rejects that in src/cli);
 * the help renders such an alias as a convenience alias.
 * @param command Command that owns the alias.
 * @param alias The alias.
 * @returns The recorded kind, if any.
 */
export function getAliasKind(
  command: Command,
  alias: string
): AliasKind | undefined {
  return aliasKinds.get(command)?.get(alias);
}

/**
 * The fixed trailing note that names the aliases of a command in its
 * description: `(alias: add)`, `(aliases: a, b)`, and `(formerly: old)` for
 * the old name of a renamed command. Empty when the command has no alias.
 * Parseable with /\((alias(es)?|formerly): [^)]+\)$/ (a command with both kinds
 * has both notes, the transition note last).
 * @param command Command to describe.
 * @returns The note, or an empty string.
 */
function aliasNote(command: Command): string {
  const aliases = command.aliases();
  const former = aliases.filter(
    (alias) => getAliasKind(command, alias) === 'transition'
  );
  const kept = aliases.filter(
    (alias) => getAliasKind(command, alias) !== 'transition'
  );
  const notes: string[] = [];
  if (kept.length > 0) {
    notes.push(
      `(${kept.length > 1 ? 'aliases' : 'alias'}: ${kept.join(', ')})`
    );
  }
  if (former.length > 0) {
    notes.push(`(formerly: ${former.join(', ')})`);
  }
  return notes.join(' ');
}

/**
 * Appends the alias note of a command to its description.
 * @param description Description, possibly decorated with badges.
 * @param command Command that owns the description.
 * @returns The description followed by the alias note, if the command has aliases.
 */
function withAliasNote(description: string, command: Command): string {
  const note = aliasNote(command);
  if (!note) return description;
  return description ? `${description} ${note}` : note;
}

/**
 * Reads raw stability metadata as explicitly configured on the target.
 * @param target Annotated command, option, or argument.
 * @returns Explicit metadata if present, otherwise undefined.
 */
function getRawStabilityMetadata(
  target: Command | Option | Argument
): StabilityMetadata | undefined {
  return (target as unknown as StabilityAnnotated)[STABILITY_METADATA_KEY];
}

/**
 * Reads stability metadata from Commander objects.
 * @param target Annotated command, option, or argument.
 * @returns Stability metadata, defaulting to stable.
 */
function getStabilityMetadata(
  target: Command | Option | Argument
): StabilityMetadata {
  const metadata = getRawStabilityMetadata(target);
  return metadata || { level: 'stable' };
}

/**
 * Resolves effective stability for a command by walking up parent commands.
 *
 * Behavior:
 * - level: strongest level found in the command ancestry
 * - gate: nearest required opt-in gate found in the ancestry
 * - message: the nearest message declared at that level
 *
 * This allows declaring stability once at a stub command (command tree root)
 * and having it apply to all descendants.
 * @param command Command to evaluate.
 * @returns Effective stability metadata for runtime and help rendering.
 */
function getEffectiveCommandStabilityMetadata(
  command: Command
): StabilityMetadata {
  let level: StabilityIndicator = 'stable';
  let gate: StabilityGateConfig | undefined;
  let message: string | undefined;

  let current: Command | null = command;
  while (current) {
    const metadata = getRawStabilityMetadata(current);
    if (metadata) {
      if (
        stabilityLevelPriority[metadata.level] > stabilityLevelPriority[level]
      ) {
        level = metadata.level;
        message = metadata.message;
      } else if (metadata.level === level && !message) {
        message = metadata.message;
      }

      if (!gate && metadata.gate?.requiredOptIn) {
        gate = metadata.gate;
      }
    }
    current = current.parent || null;
  }

  return {
    level,
    ...(gate ? { gate } : {}),
    ...(message ? { message } : {}),
  };
}

/**
 * Formats stability level labels for display in help text and warnings.
 * @param level Stability level.
 * @returns Human-readable label.
 */
function formatStabilityLevel(level: StabilityIndicator): string {
  switch (level) {
    case 'preview':
      return 'Preview';
    case 'experimental':
      return 'Experimental';
    case 'deprecated':
      return 'Deprecated';
    default:
      return 'Stable';
  }
}

/**
 * Determines whether colored stability badges should be emitted.
 * @returns True when color output is supported and not explicitly disabled.
 */
function shouldUseStabilityColors(): boolean {
  return !!process.stdout.isTTY && !process.env.NO_COLOR;
}

/**
 * Applies ANSI color to stability and opt-in badges.
 * @param text Badge text to colorize.
 * @param level Stability level used for color selection.
 * @param isOptInBadge True for opt-in badge coloring.
 * @returns Colored or plain badge text.
 */
function colorizeStabilityBadge(
  text: string,
  level: StabilityIndicator,
  isOptInBadge = false
): string {
  if (!shouldUseStabilityColors()) {
    return text;
  }

  const reset = '\x1b[0m';
  if (isOptInBadge) {
    return `\x1b[36m${text}${reset}`;
  }

  switch (level) {
    case 'preview':
      return `\x1b[1;93m${text}${reset}`;
    case 'experimental':
      return `\x1b[1;31m${text}${reset}`;
    case 'deprecated':
      return `\x1b[1;90m${text}${reset}`;
    default:
      return `\x1b[32m${text}${reset}`;
  }
}

/**
 * Appends stability and optional opt-in badges to a description.
 * @param description Existing description text.
 * @param target Annotated command, option, or argument.
 * @returns Decorated description.
 */
/**
 * ANSI color for deployment-scope badges ([Cloud-only] etc.). Magenta is the
 * one free hue that clears normal-text AA (4.5:1) on both dark and light
 * terminal backgrounds without bolding, and it reads as an informational
 * qualifier rather than a status: the stability palette already claims
 * yellow (preview), red (experimental), gray (deprecated), green (stable),
 * and cyan (opt-in).
 */
const DEPLOYMENT_BADGE_COLOR = '\x1b[35m';

/**
 * Returns the deployment badge text for a command, or undefined when the
 * command supports more than one deployment type (or none are declared).
 * Mirrors getSingleTypeScopeForCommand but keeps the display label instead
 * of the scope token.
 */
function getDeploymentBadge(command: Command): string | undefined {
  const typedCommand = command as CommandWithTypes;
  if (!typedCommand.types || typedCommand.types.length !== 1) {
    return undefined;
  }
  return `[${toDeploymentOnlyLabel(typedCommand.types[0])}]`;
}

/**
 * Colorizes a deployment badge. Same TTY/NO_COLOR gating as the stability
 * badges.
 */
function colorizeDeploymentBadge(text: string): string {
  if (!shouldUseStabilityColors()) {
    return text;
  }
  return `${DEPLOYMENT_BADGE_COLOR}${text}\x1b[0m`;
}

function decorateDescriptionWithStability(
  description: string,
  target: Command | Option | Argument
): string {
  const metadata =
    target instanceof Command
      ? getEffectiveCommandStabilityMetadata(target)
      : getStabilityMetadata(target);

  const badges: string[] = [];

  // Stability badges first — a property of the command itself — then the
  // deployment badge, a property of the environment the command runs
  // against.
  if (metadata.level !== 'stable') {
    badges.push(
      colorizeStabilityBadge(
        `[${formatStabilityLevel(metadata.level)}]`,
        metadata.level
      )
    );
    if (metadata.gate?.requiredOptIn) {
      badges.push(
        colorizeStabilityBadge('[Opt-in required]', metadata.level, true)
      );
    }
  }

  // Deployment badge: commands only (options/arguments never carry types),
  // and only when the command is single-deployment-type. The direct lookup
  // on the target (not the parent chain) is correct here: the Help overrides
  // call this for the exact command being listed, and getEffectiveCommand-
  // StabilityMetadata has already resolved inherited stability above.
  if (target instanceof Command) {
    const deploymentBadge = getDeploymentBadge(target);
    if (deploymentBadge) {
      badges.push(colorizeDeploymentBadge(deploymentBadge));
    }
  }

  if (badges.length === 0) {
    return description;
  }

  return description ? `${badges.join(' ')} ${description}` : badges.join(' ');
}

/**
 * Creates a detached copy of an option so command-level mutations do not
 * affect shared defaults.
 * @param option Source option definition.
 * @returns Cloned option instance.
 */
function cloneOption(option: Option): Option {
  const cloned = Object.assign(new Option(option.flags, option.description), {
    ...option,
    // @ts-expect-error: CommanderJS Typings needs an update for node_modules to recognize conflictsWith
    conflictsWith: option.conflictsWith
      ? // @ts-expect-error: Linter will do this and ts-expect-error cant be multi line.
        [...option.conflictsWith]
      : // @ts-expect-error: Linter will do this and ts-expect-error cant be multi line.
        option.conflictsWith,
    argChoices: option.argChoices ? [...option.argChoices] : option.argChoices,
  });

  setStabilityMetadata(cloned, getStabilityMetadata(option));
  const category = getOptionCategory(option);
  if (category) setOptionCategory(cloned, category);
  // the extra spellings of an option (the permanent alias of the selectors,
  // https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0057-options-of-the-configuration-commands.md)
  // are own properties that the spread above does not copy
  copyOptionAliases(option, cloned);
  return cloned;
}

/**
 * Creates a detached copy of an argument so command-level mutations do not
 * affect shared defaults.
 * @param argument Source argument definition.
 * @returns Cloned argument instance.
 */
function cloneArgument(argument: Argument): Argument {
  const bracketOpen = argument.required ? '<' : '[';
  const bracketClose = argument.required ? '>' : ']';
  const spec = `${bracketOpen}${argument.name()}${argument.variadic ? '...' : ''}${bracketClose}`;

  const cloned = Object.assign(new Argument(spec, argument.description), {
    defaultValue: argument.defaultValue,
    defaultValueDescription: argument.defaultValueDescription,
    parseArg: argument.parseArg,
    argChoices: argument.argChoices
      ? [...argument.argChoices]
      : argument.argChoices,
  });

  setStabilityMetadata(cloned, getStabilityMetadata(argument));
  return cloned;
}

/**
 * Option that collects repeated values into an array.
 */
export class ListOption extends Option {
  constructor(flags: string, description?: string) {
    super(flags, description);
    this.argParser((value: string, previous: string[] = []) => {
      previous.push(value);
      return previous;
    }).default([]);
  }
}

/**
 * Option whose value is a secret and that may be given without one: bare, it
 * is asked for with the input hidden, or read from stdin when input is piped.
 * Declare it with an optional value (`--password [password]`). See
 * src/utils/interactive/SecretOptions.ts for what the marker does.
 */
export class SecretOption extends Option {
  constructor(flags: string, description?: string) {
    super(
      flags,
      description ? `${description} ${SECRET_OPTION_HELP}` : SECRET_OPTION_HELP
    );
    if (!/\[[^\]]+\]/.test(flags)) {
      throw new Error(
        `SecretOption ${flags} needs an optional value ([value]): a bare flag is how the user asks to be prompted.`
      );
    }
    markSecret(this);
  }
}

/**
 * Option that collects repeated values into an object using dot notation
 */
export class ObjectOption extends Option {
  constructor(flags: string, description?: string) {
    super(flags, description);
    this.expandArguments();
    this.argParser((input: string, previous: Record<string, any> = {}) => {
      const equalsIdx = input.indexOf('=');
      if (equalsIdx === -1) {
        this.setPath(previous, input, true);
      } else {
        this.setPath(
          previous,
          input.slice(0, equalsIdx),
          input.slice(equalsIdx + 1)
        );
      }
      return previous;
    });
  }

  /**
   * Helper that sets an object value at a specific path for an ObjectOption
   * @param obj The object to set
   * @param path The path to set in the object
   * @param value The value to set in the object
   */
  setPath(obj: Record<string, any>, path: string, value: string | true): void {
    const keys = path.split('.');
    let current = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      const key = keys[i];
      if (typeof current[key] !== 'object' || current[key] === null)
        current[key] = {};
      current = current[key];
    }
    const lastKey = keys[keys.length - 1];
    if (!current[lastKey]) {
      current[lastKey] = value;
      return;
    }
    if (!Array.isArray(current[lastKey])) {
      current[lastKey] = [current[lastKey]];
    }
    current[lastKey].push(value);
  }

  /**
   * Helper that "expands" arguments from dot notation into <key>=<value> notation that the option argParser can then use to easily parse the object
   */
  expandArguments(): void {
    // This pattern ends up looking something like this to match the flags: `^(-M|--metadata)\\.(.+)$`
    const pattern = new RegExp(
      `^(${[this.short, this.long]
        .filter((o) => o)
        // This escapes characters in the flags for the regex
        .map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('|')})\\.(.+)$`
    );
    const expandedArgv: string[] = [];
    for (let i = 0; i < process.argv.length; i++) {
      const token = process.argv[i];
      const match = token.match(pattern);
      if (!match) {
        expandedArgv.push(token);
        continue;
      }
      const [, baseFlag, path] = match;
      const equalsIdx = path.indexOf('=');
      if (equalsIdx !== -1) {
        expandedArgv.push(baseFlag, path);
      } else if (
        process.argv[i + 1] !== undefined &&
        // Check that the next argument is not a flag
        !/^-{1,2}.*/.test(process.argv[i + 1])
      ) {
        expandedArgv.push(baseFlag, `${path}=${process.argv[++i]}`);
      } else {
        expandedArgv.push(baseFlag, path);
      }
    }
    process.argv = expandedArgv;
  }
}

export const hostArgument = new Argument(
  '[host]',
  'AM base URL, e.g.: https://cdk.iam.example.com/am. To use a connection profile, just specify a unique substring or alias.'
);

// FRODO_REALM is read in two places: as the default of the realm argument, and by the library for a command that sets no
// realm (`state.getRealm()`). Its slashes come off here, before either one reads it.
if (process.env.FRODO_REALM) {
  process.env.FRODO_REALM = trimRealmSlashes(process.env.FRODO_REALM);
}

const realmArgument = new Argument(
  '[realm]',
  "Realm. Specify realm as '/' for the root realm or 'realm' or '/parent/child' otherwise."
).default(
  // must check for FRODO_REALM env variable here because otherwise cli will overwrite realm with default value
  process.env.FRODO_REALM || DEFAULT_REALM_KEY,
  '"alpha" for Identity Cloud tenants, "/" otherwise.'
);

const usernameArgument = new Argument(
  '[username]',
  "Username to login with. Must be an admin user with appropriate rights to manage authentication journeys/trees. If given without a password, and it matches the username already stored in the connection profile for the target host, frodo uses that profile's stored password instead of requiring it on the command line."
);

const passwordArgument = new Argument('[password]', 'Password.');

const idmHostOption = withHelpGroup(
  new Option(
    '--idm-host <idm-host>',
    'IDM base URL, e.g.: https://cdk.idm.example.com/myidm. Use only if your IDM installation resides in a different domain and/or if the base path differs from the default "/openidm".'
  ),
  CONNECTION_OPTIONS_HEADING,
  OptionCategory.Connection
);

const loginClientId = withHelpGroup(
  new Option(
    '--login-client-id <client-id>',
    'Specify a custom OAuth2 client id. Mandatory with --browser and deployment types "forgeops" and "classic", optional for cloud.'
  ),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

const loginRedirectUri = withHelpGroup(
  new Option(
    '--login-redirect-uri <redirect-uri>',
    'Specify a redirect URI for your custom OAuth2 client. When used with --browser, its port binds the local loopback listener, and the URI itself is sent to your OAuth2 provider verbatim.'
  ),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

// Experimental: the device-flow bug tracked in the browser-login plan doc
// is still open, and cloud defaults to piggy-backing on Ping's own
// AICMCPClient/AICMCPExchangeClient rather than a Frodo-owned OAuth2
// client — see that plan's item 19 for the full rationale. Help-text badge
// only (via withOptionStability()); no runtime warning is wired up yet,
// since --browser/--device are global options usable on any command, and
// where a runtime signal should live is still an open design question.
const browserLoginOption = withOptionStability(
  withHelpGroup(
    new Option(
      '--browser',
      'Authenticate via an interactive browser login instead of providing a username/password on the command line.'
    ),
    AUTHENTICATION_OPTIONS_HEADING,
    OptionCategory.Authentication
  ),
  'experimental'
);

const deviceFlowOption = withOptionStability(
  withHelpGroup(
    new Option(
      '--device',
      'Use the OAuth2 Device Authorization Grant. Useful for headless/SSH sessions with no local browser to launch.'
    ),
    AUTHENTICATION_OPTIONS_HEADING,
    OptionCategory.Authentication
  ),
  'experimental'
);

const noOpenOption = withHelpGroup(
  new Option(
    '--no-open',
    'Print the browser-login URL instead of launching a local browser. Ignored without --browser.'
  ),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

// A connection profile can hold more than one configured credential at once
// (e.g. both a service account and a plain username/password, or a cached
// browser-login session alongside either) — without this, an implicit
// command's credential resolution always follows a fixed priority order
// (cached browser session if nothing else is requested, then service
// account, then plain user, then Amster) with no way to override it for
// one invocation. An absolute override: wins even over a saved
// --preferred-credential preference. 'browser' means "use my cached
// browser-login session, and fail clearly rather than fall back to
// something else if none is valid" — it never launches a fresh interactive
// login itself; that's what --browser/--device are for.
const credentialOption = withHelpGroup(
  new Option(
    '--credential <type>',
    "Force this one invocation to use a specific configured credential, overriding ambient browser-session reuse and any saved --preferred-credential preference. 'browser' reuses a cached browser-login session (fails clearly if none is valid; never starts a fresh interactive login)."
  ).choices(['user', 'svcacct', 'amster', 'browser']),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

// Explicit, persisted preference for which credential type later implicit
// commands against this profile should use — replaces the old
// --default-credential entirely (it couldn't express "prefer browser",
// since browser-login persistence was a separate, ambient-state-derived
// mechanism — see AuthenticateOps.ts's/ConnectionProfileOps.ts's
// preferredCredential remarks for the full history). Unlike --credential
// above (a one-shot per-invocation override), this is durable: it applies
// to every future implicit command against this host, not just one
// invocation. Only added explicitly by the commands that persist a
// profile (conn-save.ts, login.ts) — not part of defaultOpts, since it's
// meaningless without --save.
export const preferredCredentialOption = withHelpGroup(
  new Option(
    '--preferred-credential <type>',
    "Explicit, persisted preference for which credential type later implicit commands against this host should use — 'browser' means always launch/reuse an interactive browser login; the other three narrow a profile with more than one non-interactive credential configured. Unlike --credential, applies to every future implicit command against this host, not just one invocation."
  ).choices(['user', 'svcacct', 'amster', 'browser']),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

// Only on the commands that can save a credential. It turns off a safeguard, so
// it is never saved as a default (TENANT_EFFECT_ATTRIBUTES).
export const allowLocalMasterKeyOption = withHelpGroup(
  new Option(
    '--allow-local-master-key',
    'Save the credentials of an upper environment (any but development and other, such as a sandbox or demo environment) on this computer although the master key that encrypts them is a file on its disk. At a terminal the tenant URL has to be typed. The connection profile records it, so later saves do not ask.'
  ),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

// Deprecated in favor of the more general --credential above (equivalent to
// --credential user) — kept working for backward compatibility, planned for
// removal at the next major release.
const forceLoginAsUserOption = withOptionStability(
  withHelpGroup(
    new Option(
      '--force-login-as-user',
      'Force a plain username/password login even if the resolved connection profile also has a service account or Amster credential configured. Deprecated: use --credential user instead.'
    ),
    AUTHENTICATION_OPTIONS_HEADING,
    OptionCategory.Authentication
  ),
  'deprecated'
);

const serviceAccountIdOption = withHelpGroup(
  new Option('--sa-id <sa-id>', 'Service account id.'),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

const serviceAccountJwkFileOption = withHelpGroup(
  new Option(
    '--sa-jwk-file <file>',
    'File containing the JSON Web Key (JWK) associated with the the service account.'
  ),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

const amsterPrivateKeyPassphraseOption = markSecret(
  withHelpGroup(
    new Option(
      '--passphrase <passphrase>',
      'The passphrase for the Amster private key if it is encrypted.'
    ),
    AUTHENTICATION_OPTIONS_HEADING,
    OptionCategory.Authentication
  )
);

const amsterPrivateKeyFileOption = withHelpGroup(
  new Option(
    '--private-key <file>',
    'File containing the private key for authenticating with Amster. Supported formats include PEM (both PKCS#1 and PKCS#8 variants), OpenSSH, DNSSEC, and JWK.'
  ),
  AUTHENTICATION_OPTIONS_HEADING,
  OptionCategory.Authentication
);

const deploymentOption = withHelpGroup(
  new Option(
    '-m, --type <type>',
    'Override auto-detected deployment type. Valid values for type: \n\
classic:  A classic Access Management-only deployment with custom layout and configuration. \n\
cloud:    A ForgeRock Identity Cloud environment. \n\
forgeops: A ForgeOps CDK or CDM deployment. \n\
The detected or provided deployment type controls certain behavior like obtaining an Identity \
Management admin token or not and whether to export/import referenced email templates or how \
to walk through the tenant admin login flow of Identity Cloud and handle MFA.'
  ).choices(DEPLOYMENT_TYPES),
  CONNECTION_OPTIONS_HEADING,
  OptionCategory.Connection
);

const directoryOption = withHelpGroup(
  new Option(
    '-D, --directory <directory>',
    'Set the working directory.'
  ).default(undefined, 'undefined'),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Runtime
);

const envOption = withHelpGroup(
  new ListOption(
    '-E, --env <key=value>',
    'Set an environment variable for placeholder resolution. May be specified multiple times. Overrides values from --env-file.'
  ),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Runtime
);

const envFileOption = withHelpGroup(
  new ListOption(
    '--env-file <file>',
    'Read environment variables from a file for placeholder resolution. May be specified multiple times; later files override earlier ones.'
  ),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Runtime
);

const forceUpdateOption = withHelpGroup(
  new Option(
    '-F, --force-update',
    'When used, will force imports/updates to occur even if there are no changes made. Supported commands: authz, esv, script, config for configurations of the previous commands, and the config push equivalents of previous commands.'
  ).default(false),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Runtime
);

// The prompting switch (see docs/INTERACTIVE-COMMANDS.md):
// commander's dual negation pair -- TWO options sharing the `prompt`
// attribute: --prompt sets it true (and, per the resolver, marks the
// session explicitly interactive: the flow runs even when nothing is
// missing, opening the options editor), --no-prompt sets it false (the
// opt-out: fail with the classic errors instead of prompting, even on a
// TTY). Unset (undefined) = prompting allowed when input is missing, as
// since the interactive layer landed. FRODO_NO_PROMPT is honored process-wide alongside (see
// PromptGate).
// Do NOT chain .default(false) here -- that would read as "prompting
// disabled by default" and disable the whole feature (caught in review
// of the first cut).
const promptOption = withHelpGroup(
  new Option(
    '--prompt',
    'Run the interactive flow even when nothing is missing: open the options editor for this invocation (unset options keep their defaults).'
  ),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Runtime
);
const noPromptOption = withHelpGroup(
  new Option(
    '--no-prompt',
    'Never prompt for missing input; fail with the usual errors instead (same as setting FRODO_NO_PROMPT). A service account that lacks a permission is then not followed by a login with the user name and password, which may ask for a code.'
  ),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Runtime
);

// Persistent per-command defaults (docs/INTERACTIVE-COMMANDS.md):
// pairs with --prompt -- after the options editor commits values, they
// are saved to ~/.frodo/Defaults.json under this command's path and
// become the starting values for FUTURE runs (precedence: an explicit
// flag or env var on a later invocation still wins). A no-op without
// the editor (--prompt or guided mode) -- there is nothing to save.
const saveDefaultsOption = withHelpGroup(
  new Option(
    '--save-defaults',
    "With --prompt: save the options you commit in the editor as this command's defaults for future runs (~/.frodo/Defaults.json)."
  ).default(false),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Runtime
);

// --edit RETIRED: the invocation editor now triggers on
// an explicit --prompt (or the persisted guided-mode toggle,
// `frodo settings guided`) instead of its own flag. commander rejects
// --edit as an unknown option on its own; the 'edit' entries in the
// editor/serializer machinery lists (EditableOptions, CommandPreview)
// stay as defense-in-depth.

const insecureOption = withHelpGroup(
  new Option(
    '-k, --insecure',
    'Allow insecure connections when using SSL/TLS, including expired certificates.'
  ).default(false, "Don't allow insecure connections"),
  CONNECTION_OPTIONS_HEADING,
  OptionCategory.Connection
);

export const requirePqcOption = withHelpGroup(
  new Option(
    REQUIRE_PQC_FLAG,
    'Require post-quantum TLS: only TLS 1.3 with the key exchange group X25519MLKEM768, and plain HTTP to this computer only. An insecure connection (-k) is refused. Same as the environment variable FRODO_REQUIRE_PQC.'
  ),
  CONNECTION_OPTIONS_HEADING,
  OptionCategory.Connection
);

// Said on the command line of each run: a write with the header takes effect in
// whatever session the tenant has open, so it is never saved as a default
// (TENANT_EFFECT_ATTRIBUTES), never read from the environment and never found
// out by looking for a session.
const dccOption = withHelpGroup(
  new Option(
    '--dcc',
    "Work in an open Direct Configuration Control session: send the header 'X-Configuration-Type: mutable' with every request to static configuration, reads and writes: a read then shows the configuration of the session, and without it what the environment serves. PingOne Advanced Identity Cloud only. Open the session first with 'frodo dcc session init'. Never saved as a default."
  ),
  CONNECTION_OPTIONS_HEADING,
  OptionCategory.Connection
);

const verboseOption = withHelpGroup(
  new Option(
    '--verbose',
    'Verbose output during command execution. If specified, may or may not produce additional output.'
  ),
  OUTPUT_OPTIONS_HEADING,
  OptionCategory.Output
);

const debugOption = withHelpGroup(
  new Option(
    '--debug',
    'Debug output during command execution. If specified, may or may not produce additional output helpful for troubleshooting.'
  ),
  OUTPUT_OPTIONS_HEADING,
  OptionCategory.Output
);

const curlirizeOption = withHelpGroup(
  new Option(
    '--curlirize',
    'Output all network calls in curl format. The values of credentials (Authorization and Cookie headers, API keys, header overrides, and passwords, tokens and secrets in request bodies) are replaced with <redacted> and the header names stay; add --curlirize-secrets to see the values.'
  ),
  OUTPUT_OPTIONS_HEADING,
  OptionCategory.Output
);

// Opt-in to real credentials in the curl output. Never saved as a default
// (markNeverSaved), not part of a connection profile, and not offered to the
// MCP server: it is a decision for one run.
const curlirizeSecretsOption = markNeverSaved(
  withHelpGroup(
    new Option(
      '--curlirize-secrets',
      'With --curlirize, print the real values of credentials in the curl commands, so that a command can be copied and run. The output then contains valid credentials: do not share it. Never saved as a default. Can also be switched on with the environment variable FRODO_CURLIRIZE_SECRETS.'
    ),
    OUTPUT_OPTIONS_HEADING,
    OptionCategory.Output
  )
);

// Categorized as Authentication (not Runtime, despite rendering under
// "Runtime Options:") since it only means anything relative to a token
// cache — `{ local: true }` commands that never call getTokens() have
// nothing to flush/disable, so this should be omitted alongside the rest of
// Authentication, not kept just because its heading differs.
const noCacheOption = withHelpGroup(
  new Option('--no-cache', 'Disable token cache for this operation.'),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Authentication
);

const useRealmPrefixOnManagedObjects = withHelpGroup(
  new Option(
    '--use-realm-prefix-on-managed-objects',
    'Set to true if you want to use the realm name as a prefix on managed object configuration, e.g. managed/alpha_user,\
  managed/alpha_application or managed/bravo_organization. When false, the default behaviour of using managed/user \
  etc. is retained. \
  This option is ignored when the deployment type is "cloud".'
  ),
  CONNECTION_OPTIONS_HEADING,
  OptionCategory.Connection
);

// See noCacheOption's comment above — same reasoning applies here.
const flushCacheOption = withHelpGroup(
  new Option('--flush-cache', 'Flush token cache.'),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Authentication
);

const retryOption = withHelpGroup(
  new Option(
    '--retry <strategy>',
    `Retry failed operations. Valid values for strategy: \n\
everything: Retry all failed operations. \n\
network:    Retry only network-related failed operations. \n\
nothing:    Do not retry failed operations. \n\
The selected retry strategy controls how the CLI handles failures.`
  )
    .choices(RETRY_STRATEGIES)
    .default(`${RETRY_NOTHING_KEY}`, `Do not retry failed operations.`),
  RUNTIME_OPTIONS_HEADING,
  OptionCategory.Runtime
);

/**
 * Default positional arguments added to every `FrodoCommand` unless omitted.
 *
 * To add a new global/default argument:
 * 1) Define it near other `Argument` declarations.
 * 2) Add it to this array.
 * 3) Add state behavior in `stateMap` if needed.
 * 4) Add env var metadata in `environmentVariables` if there is an override.
 */
const defaultArgs = [
  hostArgument,
  realmArgument,
  usernameArgument,
  passwordArgument,
];

/**
 * Default options added to every `FrodoCommand` unless explicitly omitted.
 *
 * To add a new global/default option:
 * 1) Define the `Option` above and assign a help group and category via
 *    `withHelpGroup(option, heading, category)`. The category decides
 *    whether `{ local: true }` commands (see FrodoCommand's constructor)
 *    get it or not — pick Authentication/Connection deliberately, not just
 *    whichever heading looks right for display.
 * 2) Add it to this array.
 * 3) Add its behavior to `stateMap` if it should update shared runtime state.
 * 4) Add corresponding env var metadata in `environmentVariables` if applicable.
 * 5) If deployment-specific, add mapping in `getOptionAppliesToTypes(...)`.
 */
const defaultOpts = [
  idmHostOption,
  loginClientId,
  loginRedirectUri,
  browserLoginOption,
  deviceFlowOption,
  noOpenOption,
  credentialOption,
  forceLoginAsUserOption,
  serviceAccountIdOption,
  serviceAccountJwkFileOption,
  amsterPrivateKeyPassphraseOption,
  amsterPrivateKeyFileOption,
  deploymentOption,
  directoryOption,
  insecureOption,
  requirePqcOption,
  dccOption,
  verboseOption,
  debugOption,
  curlirizeOption,
  curlirizeSecretsOption,
  noCacheOption,
  flushCacheOption,
  retryOption,
  useRealmPrefixOnManagedObjects,
  envOption,
  envFileOption,
  forceUpdateOption,
  promptOption,
  noPromptOption,
  saveDefaultsOption,
];

/**
 * Maps default argument/option names to state mutators.
 *
 * This is the central place to wire runtime side effects for default CLI
 * arguments and options. When introducing a new default argument/option,
 * add an entry here if it needs to mutate shared state.
 */
const stateMap = {
  [hostArgument.name()]: (host: string) => state.setHost(host),
  [realmArgument.name()]: (realm: string) => state.setRealm(realm),
  [usernameArgument.name()]: (username: string) => state.setUsername(username),
  [passwordArgument.name()]: (password: string) => state.setPassword(password),
  [idmHostOption.attributeName()]: (idmHost: string) =>
    state.setIdmHost(idmHost),
  [loginClientId.attributeName()]: (clientId: string) =>
    state.setAdminClientId(clientId),
  [loginRedirectUri.attributeName()]: (redirectUri: string) =>
    state.setAdminClientRedirectUri(redirectUri),
  [browserLoginOption.attributeName()]: (useBrowser: boolean) => {
    if (useBrowser) state.setAuthMode('interactive');
  },
  [deviceFlowOption.attributeName()]: (useDevice: boolean) => {
    if (useDevice) {
      state.setAuthMode('interactive');
      setUseDeviceFlow(true);
    }
  },
  [noOpenOption.attributeName()]: (open: boolean) => {
    if (!open) setOpenBrowser(false);
  },
  [forceLoginAsUserOption.attributeName()]: (force: boolean) => {
    if (force) setForceLoginAsUser(true);
  },
  [credentialOption.attributeName()]: (type: CredentialOverrideType) =>
    setCredentialOverride(type),
  [serviceAccountIdOption.attributeName()]: (saId: string) =>
    state.setServiceAccountId(saId),
  [serviceAccountJwkFileOption.attributeName()]: (file: string) => {
    try {
      const data = fs.readFileSync(file);
      const jwk = JSON.parse(data.toString());
      state.setServiceAccountJwk(jwk);
    } catch (error) {
      printMessage(
        `Error parsing JWK from file ${file}: ${error.message}`,
        'error'
      );
    }
  },
  [amsterPrivateKeyPassphraseOption.attributeName()]: (passphrase: string) => {
    // This is needed in the case the passphrase is an option, but the private key is an environment variable.
    process.env.FRODO_AMSTER_PASSPHRASE = passphrase;
  },
  [amsterPrivateKeyFileOption.attributeName()]: (
    file: string,
    options: Record<string, string | boolean>
  ) => {
    const passphrase =
      (options[amsterPrivateKeyPassphraseOption.attributeName()] as string) ||
      process.env.FRODO_AMSTER_PASSPHRASE;
    try {
      // Store as PEM format (PKCS#8 variant specifically) since Jose supports PEM and since PKCS#8 supports more algorithms than PKCS#1
      state.setAmsterPrivateKey(
        convertPrivateKeyToPem(
          fs.readFileSync(file, 'utf8'),
          passphrase,
          file
            .replaceAll('\\', '/')
            .substring(file.replaceAll('\\', '/').lastIndexOf('/') + 1)
        )
      );
    } catch (error) {
      printMessage(
        `Error parsing private key from file ${file}: ${error.message}`,
        'error'
      );
    }
  },
  [deploymentOption.attributeName()]: (type: string) =>
    state.setDeploymentType(type),
  [directoryOption.attributeName()]: (directory: string) =>
    state.setDirectory(directory.replaceAll('\\', '/').replaceAll('C:', '')),
  [insecureOption.attributeName()]: (insecure: boolean) =>
    state.setAllowInsecureConnection(insecure),
  [requirePqcOption.attributeName()]: (required: boolean) => {
    if (required) requirePqc();
  },
  [dccOption.attributeName()]: (dcc: boolean) =>
    state.setDirectConfigurationControl(dcc),
  [verboseOption.attributeName()]: (verbose: boolean) =>
    state.setVerbose(verbose),
  [debugOption.attributeName()]: (debug: boolean) => state.setDebug(debug),
  [curlirizeOption.attributeName()]: (curlirize: boolean) =>
    state.setCurlirize(curlirize),
  [curlirizeSecretsOption.attributeName()]: (curlirizeSecrets: boolean) =>
    state.setCurlirizeSecrets(curlirizeSecrets),
  [noCacheOption.attributeName()]: (cache: boolean) =>
    state.setUseTokenCache(cache),
  [useRealmPrefixOnManagedObjects.attributeName()]: () =>
    state.setUseRealmPrefixOnManagedObjects(true),
  [flushCacheOption.attributeName()]: (flush: boolean) => {
    if (flush) frodo.cache.flush();
  },
  [retryOption.attributeName()]: (strategy: RetryStrategy) => {
    state.setAxiosRetryStrategy(strategy);
  },
  [envFileOption.attributeName()]: (files: string[]) => {
    for (const filePath of files) {
      try {
        propertiesReader({ sourceFile: filePath }).each(
          (key: string, value: number | boolean | string) => {
            // env-file values are strings by definition; coerce the reader's
            // numeric/boolean guesses back (properties-reader v3 widened the
            // .each callback's value type to `Value`).
            state.setEnv(key, String(value));
          }
        );
      } catch (error) {
        throw new FrodoError(`Error parsing env file ${filePath}`, error);
      }
    }
  },
  [envOption.attributeName()]: (envs: string[]) => {
    for (const env of envs) {
      const separatorIndex = env.indexOf('=');
      if (separatorIndex < 0) {
        throw new FrodoError(
          `Invalid env format; expected "key=value" but got "${env}"`
        );
      }
      state.setEnv(
        env.substring(0, separatorIndex),
        env.substring(separatorIndex + 1)
      );
    }
  },
  [forceUpdateOption.attributeName()]: (forceUpdate: boolean) =>
    state.setForceUpdate(forceUpdate),
};

/**
 * Re-applies the stateMap handlers for the options the invocation
 * editor committed AFTER the action body's own
 * handleDefaultArgsAndOpts copy ran -- the editor can open from inside
 * getTokens (a picker's -> key), which is after that copy, so options
 * like --curlirize/--debug/--verbose committed there reached the
 * command object but never frodo-lib's state (user report 2026-10-13:
 * --curlirize selected in the editor produced no curl output). Called
 * from the resolution pass (lazy import -- the cycle resolver ->
 * FrodoCommand is otherwise static). Only options carrying a
 * user-authored value (source 'cli') replay; the host/realm/user/
 * password entries are SKIPPED -- the resolver owns connection state
 * and re-feeding those would clobber a resolved connection.
 */
export function replayEditorOptionStates(command: Command): void {
  const skip = new Set(['host', 'realm', 'username', 'password']);
  for (const option of command.options) {
    const name = option.attributeName();
    if (skip.has(name)) continue;
    if (Object.keys(stateMap).includes(name)) {
      const value = command.getOptionValue(name);
      // false is the value of a flag that is written for a negated option (--no-cache), and is no value
      // for any other
      if (
        value === undefined ||
        (value === false && !isLoneNegated(command, option)) ||
        value === ''
      )
        continue;
      if (command.getOptionValueSource(name) !== 'cli') continue;
      const handler: any = stateMap[name];
      handler(value, command.opts());
    }
  }
}

/**
 * Whether a command writes or reads export files, whose secrets are encrypted: the export and import commands, and the
 * commands that search an export file. Of the ESV commands only those with a search (`-u, --usage`) are among them:
 * the values of ESV secrets are encrypted with the keys of the tenant.
 * @param command Command whose help is rendered.
 * @returns True if the key of export files means something to the command.
 */
function usesExportFiles(command: Command): boolean {
  const path = getCommandPath(command);
  if (path.startsWith('frodo esv '))
    return command.options.some((option) => option.long === '--usage');
  return (
    / (export|import)$/.test(path) ||
    path === 'frodo script list' ||
    path === 'frodo script describe'
  );
}

/**
 * Registry of environment variables shown in `-hhh` help.
 *
 * This list drives display only; runtime behavior is still controlled by
 * command handlers and `stateMap`. Keep descriptions in sync with the
 * corresponding option/argument override semantics.
 */
const environmentVariables: EnvironmentVariableDescriptor[] = [
  {
    name: 'FRODO_HOST',
    description: "AM base URL. Overridden by 'host' argument.",
    group: CONNECTION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) => command.hasDefaultArgument('host'),
  },
  {
    name: 'FRODO_IDM_HOST',
    description: "IDM base URL. Overridden by '--idm-host' option.",
    group: CONNECTION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) =>
      command.hasDefaultOption(idmHostOption.attributeName()),
  },
  {
    name: 'FRODO_REALM',
    description: "Realm. Overridden by 'realm' argument.",
    group: CONNECTION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) => command.hasDefaultArgument('realm'),
  },
  {
    name: 'FRODO_USERNAME',
    description: "Username. Overridden by 'username' argument.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) => command.hasDefaultArgument('username'),
  },
  {
    name: 'FRODO_PASSWORD',
    description: "Password. Overridden by 'password' argument.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) => command.hasDefaultArgument('password'),
  },
  {
    name: 'FRODO_LOGIN_CLIENT_ID',
    description:
      "OAuth2 client id for IDM API calls, and (mandatory on forgeops/classic) for --browser login. Overridden by '--login-client-id' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    appliesToTypes: [
      constants.CLOUD_DEPLOYMENT_TYPE_KEY,
      constants.FORGEOPS_DEPLOYMENT_TYPE_KEY,
    ],
    include: (command) =>
      command.hasDefaultOption(loginClientId.attributeName()),
  },
  {
    name: 'FRODO_LOGIN_REDIRECT_URI',
    description:
      "Redirect URI for your custom OAuth2 client, shared by the synthetic IDM-scoped login flow (default: '<host>/platform/appAuthHelperRedirect.html') and --browser login (default: an OS-assigned ephemeral port). Overridden by '--login-redirect-uri' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    appliesToTypes: [
      constants.CLOUD_DEPLOYMENT_TYPE_KEY,
      constants.FORGEOPS_DEPLOYMENT_TYPE_KEY,
    ],
    include: (command) =>
      command.hasDefaultOption(loginRedirectUri.attributeName()),
  },
  {
    name: 'FRODO_BROWSER_LOGIN',
    description:
      "Authenticate via an interactive browser login instead of a username/password. Overridden by '--browser' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) =>
      command.hasDefaultOption(browserLoginOption.attributeName()),
  },
  {
    name: 'FRODO_LOGIN_DEVICE_FLOW',
    description:
      "Use the OAuth2 Device Authorization Grant for browser login. Overridden by '--device' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) =>
      command.hasDefaultOption(deviceFlowOption.attributeName()),
  },
  {
    name: 'FRODO_BROWSER_LOGIN_NO_OPEN',
    description:
      "Print the link instead of launching a local browser: the browser-login URL, or the sign-in link of 'frodo shell --web'. Has the same effect as the '--no-open' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) =>
      command.hasDefaultOption(noOpenOption.attributeName()),
  },
  {
    name: 'FRODO_CREDENTIAL',
    description:
      "Force this one invocation to use a specific configured credential ('user', 'svcacct', 'amster', or 'browser'). Overridden by '--credential' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) =>
      command.hasDefaultOption(credentialOption.attributeName()),
  },
  {
    name: 'FRODO_FORCE_LOGIN_AS_USER',
    description:
      "Deprecated: use FRODO_CREDENTIAL=user instead. Force a plain username/password login even if the resolved connection profile also has a service account or Amster credential configured. Overridden by '--force-login-as-user' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) =>
      command.hasDefaultOption(forceLoginAsUserOption.attributeName()),
  },
  {
    name: 'FRODO_SA_ID',
    description: "Service account uuid. Overridden by '--sa-id' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    scope: 'cloud-only',
    include: (command) =>
      command.hasDefaultOption(serviceAccountIdOption.attributeName()),
  },
  {
    name: 'FRODO_SA_JWK',
    description:
      "Service account JWK. Overridden by '--sa-jwk-file' option but takes the actual JWK as a value, not a file name.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    scope: 'cloud-only',
    include: (command) =>
      command.hasDefaultOption(serviceAccountJwkFileOption.attributeName()),
  },
  {
    name: 'FRODO_AMSTER_PASSPHRASE',
    description:
      "Passphrase for the Amster private key if it is encrypted. Overridden by '--passphrase' option.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    scope: 'classic-only',
    include: (command) =>
      command.hasDefaultOption(
        amsterPrivateKeyPassphraseOption.attributeName()
      ),
  },
  {
    name: 'FRODO_AMSTER_PRIVATE_KEY',
    description:
      "Amster private key. Overridden by '--private-key' option but takes the actual private key as a value (i.e. the file contents), not a file name. Supported formats include PEM (both PKCS#1 and PKCS#8 variants), OpenSSH, DNSSEC, and JWK.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    scope: 'classic-only',
    include: (command) =>
      command.hasDefaultOption(amsterPrivateKeyFileOption.attributeName()),
  },
  {
    name: 'FRODO_NO_CACHE',
    description: "Disable token cache. Same as '--no-cache' option.",
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) =>
      command.hasDefaultOption(noCacheOption.attributeName()),
  },
  {
    name: 'FRODO_AIRGAPPED',
    description:
      'Set to 1, true, yes, or on (case-insensitive) to switch on air-gapped mode: frodo makes no request to a host you did not name. The tenant and the hosts and URLs you give stay allowed; the update check and the application template catalog are not made. This also disables the update check. Persist this preference with frodo settings airgap enable.',
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_NO_RELEASE_NOTES',
    description:
      "Set to 1, true, yes, or on (case-insensitive) to stop frodo telling you what a new release brought: the notice after an update and the highlights under 'frodo -v'. 'frodo --release-notes' still prints them.",
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_NO_UPDATE_CHECK',
    description:
      'Set to 1, true, yes, or on (case-insensitive) to disable update checks, the only outbound call frodo makes on its own. Skips the version cache and update notices. Persist this preference with frodo settings update-check disable; either control disables the check.',
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_TOKEN_CACHE_PATH',
    description:
      "Use this token cache location instead of '~/.frodo/TokenCache.json'. The entries are kept in the directory with the same name without its extension.",
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_CONNECTION_PROFILES_PATH',
    description:
      "Use this connection profiles file instead of '~/.frodo/Connections.json'.",
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_AUTHENTICATION_SERVICE',
    description:
      "Name of a login journey to use. When using an Amster private key, specifies which journey to use for Amster authentication as opposed to the default 'amsterService' journey.",
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_AUTHENTICATION_HEADER_OVERRIDES',
    description:
      'Map of headers: \'{"host":"am.example.com:8081"}\'. These headers are sent with all requests and can be used to override default behavior, for example to set a custom host header for Proxy Connect-protected PingOne Advanced Identity Cloud environments. The variable is never saved into a connection profile: save headers with \'frodo conn set --authentication-header-overrides\'.',
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_CONFIGURATION_HEADER_OVERRIDES',
    description:
      'Map of headers: \'{"X-Configuration-Type":"mutable"}\'. These headers are sent with all configuration requests and can be used to override default behavior, for example to set a custom configuration header for mutable PingOne Advanced Identity Cloud environments. The variable is never saved into a connection profile: save headers with \'frodo conn set --configuration-header-overrides\'.',
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_DEBUG',
    description: "Set to any value to enable debug output. Same as '--debug'.",
    group: OUTPUT_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) => command.hasDefaultOption(debugOption.attributeName()),
  },
  {
    name: 'FRODO_CURLIRIZE_SECRETS',
    description:
      "Set to 1, true, yes, or on (case-insensitive) to print the real values of credentials in the '--curlirize' output. Same as '--curlirize-secrets'. The output then contains valid credentials.",
    group: OUTPUT_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) =>
      command.hasDefaultOption(curlirizeSecretsOption.attributeName()),
  },
  {
    name: 'FRODO_IGA',
    description:
      'Set to "true" to enable IGA (Identity Governance) endpoints for cloud deployments, or "false" to disable them, overriding auto-detected value.',
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
    scope: 'cloud-only' as DeploymentScope,
  },
  {
    name: 'FRODO_MASTER_KEY_PATH',
    description:
      "Use this master key file instead of '~/.frodo/masterkey.key' file.",
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_MASTER_KEY',
    description:
      "Use this master key instead of what's in '~/.frodo/masterkey.key'. Takes precedence over FRODO_MASTER_KEY_PATH.",
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_EXPORT_KEY',
    description:
      'Key for the secrets of export files, used instead of the master key: an export encrypts them with it, and an import opens them with it. Set the same value on every machine that has to read the files. Saved connection profiles keep using the master key.',
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
    include: (command) => usesExportFiles(command),
  },
  {
    name: 'FRODO_REQUIRE_PQC',
    description:
      "Set to require post-quantum TLS for every connection: only TLS 1.3 with the key exchange group X25519MLKEM768, and plain HTTP to this computer only. The values 0, false, no, off and the empty value leave it off. Same as '--require-pqc'.",
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_NO_PROMPT',
    description:
      "Never prompt for missing input; fail with the usual errors instead (same as '--no-prompt'). A service account that lacks a permission is then not followed by a login with the user name and password, which may ask for a code.",
    group: RUNTIME_ENVIRONMENT_VARIABLES_HEADING,
  },
  {
    name: 'FRODO_LOG_KEY',
    description: 'Log API key.',
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    scope: 'cloud-only',
    variants: [
      {
        description: "Overridden by '--log-api-key' option.",
        appliesTo: '`frodo conn save`',
        commandNames: ['frodo conn save'],
      },
      {
        description: "Overridden by 'username' argument.",
        appliesTo: '`frodo log` commands',
        include: (command) => getCommandPath(command).startsWith('frodo log '),
      },
    ],
  },
  {
    name: 'FRODO_LOG_SECRET',
    description: 'Log API secret.',
    group: AUTHENTICATION_ENVIRONMENT_VARIABLES_HEADING,
    scope: 'cloud-only',
    variants: [
      {
        description: "Overridden by '--log-api-secret' option.",
        appliesTo: '`frodo conn save`',
        commandNames: ['frodo conn save'],
      },
      {
        description: "Overridden by 'password' argument.",
        appliesTo: '`frodo log` commands',
        include: (command) => getCommandPath(command).startsWith('frodo log '),
      },
    ],
  },
];

const longestEnvironmentVariableNameLength = Math.max(
  ...environmentVariables.map(({ name }) => name.length)
);
const environmentVariableDescriptionColumn =
  ENVIRONMENT_VARIABLE_NAME_INDENT +
  longestEnvironmentVariableNameLength +
  ENVIRONMENT_VARIABLE_DESCRIPTION_PADDING;

/**
 * Checks whether a variant line applies to the current command.
 * @param variant Variant metadata under an env var descriptor.
 * @param command Command being rendered.
 * @returns True when variant should be included.
 */
function matchesEnvironmentVariableVariant(
  variant: VariantDescriptor,
  command: FrodoCommand
) {
  // by path (`frodo conn save`), as the descriptors are written: the name of a
  // command (`save`) is only its last word
  if (
    variant.commandNames &&
    !variant.commandNames.includes(getCommandPath(command))
  ) {
    return false;
  }

  if (variant.include) {
    return variant.include(command);
  }

  return true;
}

/**
 * Checks whether an environment variable descriptor applies to the current
 * command.
 * @param entry Environment variable descriptor.
 * @param command Command being rendered.
 * @returns True when descriptor should be included.
 */
function matchesEnvironmentVariableEntry(
  entry: EnvironmentVariableDescriptor,
  command: FrodoCommand
) {
  if (
    entry.commandNames &&
    !entry.commandNames.includes(getCommandPath(command))
  ) {
    return false;
  }

  if (entry.include) {
    return entry.include(command);
  }

  return true;
}

/**
 * Computes effective wrapping width for help output.
 * @returns Terminal-aware text width with sane minimum fallback.
 */
function getHelpTextWidth() {
  const envWidth = Number.parseInt(process.env.COLUMNS || '', 10);
  const terminalWidth = Number.isNaN(envWidth)
    ? process.stdout.columns
    : envWidth;

  return Math.max(terminalWidth || DEFAULT_HELP_WIDTH, MINIMUM_HELP_WIDTH);
}

/**
 * Wraps a help description preserving hanging indentation.
 * @param prefix Prefix for first line and width anchor for continuation lines.
 * @param text Description text to wrap.
 * @returns Wrapped lines ready to join with newlines.
 */
function wrapHelpText(prefix: string, text: string) {
  if (!text) {
    return [prefix.trimEnd()];
  }

  const continuationPrefix = ' '.repeat(prefix.length);
  const availableWidth = Math.max(20, getHelpTextWidth() - prefix.length);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    const candidate = currentLine ? `${currentLine} ${word}` : word;

    if (currentLine && candidate.length > availableWidth) {
      lines.push(currentLine);
      currentLine = word;
      continue;
    }

    currentLine = candidate;
  }

  if (currentLine) {
    lines.push(currentLine);
  }

  return lines.map(
    (line, index) => `${index === 0 ? prefix : continuationPrefix}${line}`
  );
}

/**
 * Builds aligned prefix for environment variable name column.
 * @param name Environment variable name.
 * @param extraIndent Additional left indentation.
 * @returns Formatted prefix including spacing before description column.
 */
function formatEnvironmentVariablePrefix(name: string, extraIndent = 0) {
  const nameIndent = ENVIRONMENT_VARIABLE_NAME_INDENT + extraIndent;
  const trailingPadding = Math.max(
    1,
    environmentVariableDescriptionColumn - nameIndent - name.length
  );

  return `${' '.repeat(nameIndent)}${name}${' '.repeat(trailingPadding)}`;
}

/**
 * Builds prefix for env var variant bullet lines.
 * @param extraIndent Additional left indentation.
 * @returns Prefix aligned with env var description column.
 */
function formatEnvironmentVariableVariantPrefix(extraIndent = 0) {
  return `${' '.repeat(formatEnvironmentVariablePrefix('', extraIndent).length)}- `;
}

/**
 * Formats one env var entry and optional variant lines into wrapped output.
 * @param entry Env var descriptor.
 * @param variants Variant rows to render.
 * @param extraIndent Additional left indentation.
 * @returns Rendered text lines.
 */
function formatEnvironmentVariableEntry(
  entry: EnvironmentVariableDescriptor,
  variants: VariantDescriptor[],
  extraIndent = 0
) {
  if (!variants.length) {
    return wrapHelpText(
      formatEnvironmentVariablePrefix(entry.name, extraIndent),
      entry.description
    );
  }

  const variantLines = variants.map((variant) => {
    const appliesToPrefix = variant.appliesTo ? `(${variant.appliesTo}) ` : '';
    return wrapHelpText(
      formatEnvironmentVariableVariantPrefix(extraIndent),
      `${appliesToPrefix}${variant.description}`
    );
  });

  return [
    ...wrapHelpText(
      formatEnvironmentVariablePrefix(entry.name, extraIndent),
      entry.description
    ),
    ...variantLines.flat(),
  ];
}

type GroupData = {
  unscoped: string[];
  scoped: Map<string, string[]>;
};

type OptionGroupData = {
  unscoped: Option[];
  scoped: Map<DeploymentScope, Option[]>;
};
type CommandWithTypes = Command & { types?: string[] };

/**
 * Converts a rendering scope (e.g. `cloud-only`) back to canonical
 * deployment type key (e.g. `cloud`).
 * @param scope Scoped token used by help renderer.
 * @returns Canonical deployment type key.
 */
function getDeploymentTypeForScope(scope: DeploymentScope): string {
  switch (scope) {
    case 'classic-only':
      return constants.CLASSIC_DEPLOYMENT_TYPE_KEY;
    case 'cloud-only':
      return constants.CLOUD_DEPLOYMENT_TYPE_KEY;
    case 'forgeops-only':
      return constants.FORGEOPS_DEPLOYMENT_TYPE_KEY;
  }
}

/**
 * Returns whether a scoped env var/section should be rendered for the
 * current command's supported deployment types.
 * @param scope Deployment scope being evaluated.
 * @param supportedTypes Command-supported deployment types.
 * @returns True when scope is compatible.
 */
function isScopeSupported(
  scope: DeploymentScope,
  supportedTypes?: string[]
): boolean {
  if (!supportedTypes || supportedTypes.length === 0) {
    return true;
  }
  return supportedTypes.includes(getDeploymentTypeForScope(scope));
}

/**
 * Returns whether an env var entry is generally compatible with command
 * deployment types based on `appliesToTypes` metadata.
 * @param entry Env var descriptor.
 * @param supportedTypes Command-supported deployment types.
 * @returns True when entry should be considered for rendering.
 */
function isEntrySupportedByTypes(
  entry: EnvironmentVariableDescriptor,
  supportedTypes?: string[]
): boolean {
  if (!supportedTypes || supportedTypes.length === 0) {
    return true;
  }

  if (!entry.appliesToTypes || entry.appliesToTypes.length === 0) {
    return true;
  }

  return entry.appliesToTypes.some((type) => supportedTypes.includes(type));
}

/**
 * Helper used to switch between flat output (single deployment type) and
 * scoped sub-sections (mixed deployment types).
 * @param types Deployment type list.
 * @returns True when exactly one deployment type is supported.
 */
function isSingleDeploymentType(types?: string[]): boolean {
  return !!types && types.length === 1;
}

/**
 * Collects env var lines grouped by top-level section and optional
 * deployment scope.
 *
 * Extension guidance:
 * - Prefer adding metadata to `environmentVariables` instead of custom logic.
 * - Only add conditional code here when metadata cannot express the behavior.
 * @param command Command context for include predicates.
 * @param includeAll When true, bypass command include filters.
 * @param supportedTypes Deployment types for stub/global rendering.
 * @returns Grouped env var lines by top-level group and deployment scope.
 */
function collectEnvironmentVariableGroups(
  command?: FrodoCommand,
  includeAll = false,
  supportedTypes?: string[]
) {
  const groupedEntries = new Map<string, GroupData>();
  const effectiveTypes = command?.types || supportedTypes;

  function getOrCreate(group: string): GroupData {
    let data = groupedEntries.get(group);
    if (!data) {
      data = { unscoped: [], scoped: new Map() };
      groupedEntries.set(group, data);
    }
    return data;
  }

  for (const entry of environmentVariables) {
    if (!isEntrySupportedByTypes(entry, effectiveTypes)) {
      continue;
    }

    if (entry.scope && !isScopeSupported(entry.scope, effectiveTypes)) {
      continue;
    }

    // Scoped entries are rendered as top-level deployment-prefixed groups,
    // so no extra indentation is needed.
    const extraIndent = 0;

    if (entry.variants) {
      const matchingVariants =
        includeAll || !command
          ? entry.variants
          : entry.variants.filter((variant) =>
              matchesEnvironmentVariableVariant(variant, command)
            );

      if (!matchingVariants.length) {
        continue;
      }

      const groupData = getOrCreate(entry.group);
      const formatted = formatEnvironmentVariableEntry(
        entry,
        matchingVariants,
        extraIndent
      );

      if (entry.scope) {
        const scopeEntries = groupData.scoped.get(entry.scope) || [];
        scopeEntries.push(...formatted);
        groupData.scoped.set(entry.scope, scopeEntries);
      } else {
        groupData.unscoped.push(...formatted);
      }
      continue;
    }

    if (
      command &&
      !includeAll &&
      !matchesEnvironmentVariableEntry(entry, command)
    ) {
      continue;
    }

    const groupData = getOrCreate(entry.group);
    const formatted = formatEnvironmentVariableEntry(entry, [], extraIndent);

    if (entry.scope) {
      const scopeEntries = groupData.scoped.get(entry.scope) || [];
      scopeEntries.push(...formatted);
      groupData.scoped.set(entry.scope, scopeEntries);
    } else {
      groupData.unscoped.push(...formatted);
    }
  }

  return groupedEntries;
}

/**
 * Renders environment variable help with:
 * - deterministic top-level group ordering
 * - inline deployment labels for mixed deployment commands
 * - flat output for single deployment commands
 * @param groupedEntries Output of `collectEnvironmentVariableGroups`.
 * @param command Command context used for type resolution.
 * @param supportedTypes Deployment types used for stub/global rendering.
 * @returns Fully rendered environment variable section (or empty string).
 */
function renderEnvironmentVariableGroups(
  groupedEntries: Map<string, GroupData>,
  command?: FrodoCommand,
  supportedTypes?: string[]
) {
  const effectiveTypes = command?.types || supportedTypes;
  const isSingleType = isSingleDeploymentType(effectiveTypes);

  const sections = environmentVariableGroupOrder.flatMap((group) => {
    const groupData = groupedEntries.get(group);
    if (!groupData) {
      return [];
    }

    const baseLines: string[] = [...groupData.unscoped];
    if (isSingleType) {
      for (const scope of environmentVariableScopeOrder) {
        const scopeEntries = groupData.scoped.get(scope);
        if (!scopeEntries || scopeEntries.length === 0) {
          continue;
        }
        baseLines.push(...scopeEntries);
      }
    } else {
      for (const scope of environmentVariableScopeOrder) {
        const scopeEntries = groupData.scoped.get(scope);
        if (!scopeEntries || scopeEntries.length === 0) {
          continue;
        }

        const deploymentType = getDeploymentTypeForScope(scope);
        baseLines.push('');
        baseLines.push(`    (${toDeploymentOnlyLabel(deploymentType)}):`);
        baseLines.push(...scopeEntries);
      }
    }

    if (!baseLines.length) {
      return [];
    }

    return ['', `  ${group}`, ...baseLines];
  });

  if (!sections.length) {
    return '';
  }

  while (sections[0] === '') {
    sections.shift();
  }

  return `\nEnvironment Variables:\n\n${sections.join('\n')}\n`;
}

/**
 * Generates a deployment type label for single-deployment-type commands.
 * @param command The command to check.
 * @returns Label like `Cloud-only` for single-type commands, otherwise empty.
 */
function getDeploymentTypeLabel(command?: CommandWithTypes): string {
  if (!command || !command.types || command.types.length === 0) {
    return '';
  }

  if (command.types.length === 1) {
    return toDeploymentOnlyLabel(command.types[0]);
  }

  return '';
}

/**
 * Converts deployment keys to display labels.
 *
 * Use this to preserve canonical casing for known values (e.g. `ForgeOps`)
 * while still producing reasonable labels for future camelCase values.
 * @param type Canonical deployment type key.
 * @returns Human-friendly deployment display label.
 */
function getDeploymentTypeDisplayLabel(type: string): string {
  switch (type) {
    case constants.CLASSIC_DEPLOYMENT_TYPE_KEY:
      return 'Classic';
    case constants.CLOUD_DEPLOYMENT_TYPE_KEY:
      return 'Cloud';
    case constants.FORGEOPS_DEPLOYMENT_TYPE_KEY:
      return 'ForgeOps';
    default:
      // Preserve existing camelCase/PascalCase beyond the first character.
      return `${type.charAt(0).toUpperCase()}${type.slice(1)}`;
  }
}

/**
 * Produces standardized deployment labels used in help output such as
 * `Cloud-only`, `Classic-only`, or `ForgeOps-only`.
 * @param type Canonical deployment type key.
 * @returns `Type-only` label for help rendering.
 */
function toDeploymentOnlyLabel(type: string): string {
  return `${getDeploymentTypeDisplayLabel(type)}-only`;
}

/**
 * Maps deployment type keys to the corresponding scoped section token.
 * @param type Canonical deployment type key.
 * @returns Matching scope token or undefined when unsupported.
 */
function getScopeForDeploymentType(type: string): DeploymentScope | undefined {
  switch (type) {
    case constants.CLASSIC_DEPLOYMENT_TYPE_KEY:
      return 'classic-only';
    case constants.CLOUD_DEPLOYMENT_TYPE_KEY:
      return 'cloud-only';
    case constants.FORGEOPS_DEPLOYMENT_TYPE_KEY:
      return 'forgeops-only';
    default:
      return undefined;
  }
}

/**
 * Determines whether an option should be rendered in a deployment-scoped
 * sub-section when a command supports multiple deployment types.
 * @param option Option to classify.
 * @param commandTypes Deployment types supported by the command.
 * @returns Scope token when option is single-type constrained.
 */
function getSingleTypeScopeForOption(
  option: Option,
  commandTypes?: string[]
): DeploymentScope | undefined {
  if (!commandTypes || commandTypes.length <= 1) {
    return undefined;
  }

  const appliesToTypes = getOptionAppliesToTypes(option);
  if (!appliesToTypes || appliesToTypes.length !== 1) {
    return undefined;
  }

  const onlyType = appliesToTypes[0];
  if (!commandTypes.includes(onlyType)) {
    return undefined;
  }

  return getScopeForDeploymentType(onlyType);
}

/**
 * Splits option list into unscoped and scoped subsets for inline help
 * rendering in `formatHelp`.
 * @param options Option list for one heading.
 * @param commandTypes Deployment types supported by the command.
 * @returns Option groups partitioned by scope.
 */
function collectOptionGroupsByScope(
  options: Option[],
  commandTypes?: string[]
): OptionGroupData {
  const grouped: OptionGroupData = {
    unscoped: [],
    scoped: new Map<DeploymentScope, Option[]>(),
  };

  for (const option of options) {
    const scope = getSingleTypeScopeForOption(option, commandTypes);
    if (!scope) {
      grouped.unscoped.push(option);
      continue;
    }

    const entries = grouped.scoped.get(scope) || [];
    entries.push(option);
    grouped.scoped.set(scope, entries);
  }

  return grouped;
}

/**
 * Determines whether a subcommand belongs to a single deployment-only
 * section in stub command help.
 * @param command Subcommand to classify.
 * @returns Scope token when subcommand is single-type constrained.
 */

/**
 * Declares which deployment types each default option applies to.
 *
 * Update this when adding deployment-constrained default options so mixed
 * deployment help can render scoped sub-labels correctly.
 * @param option Default/global option.
 * @returns Deployment types for the option, or undefined when unscoped.
 */
function getOptionAppliesToTypes(option: Option): string[] | undefined {
  // Keep this mapping aligned with option semantics. It is used only for help
  // rendering to decide when options should appear under scoped sub-labels.
  switch (option.name()) {
    case loginClientId.name():
    case loginRedirectUri.name():
      return [
        constants.CLOUD_DEPLOYMENT_TYPE_KEY,
        constants.FORGEOPS_DEPLOYMENT_TYPE_KEY,
      ];
    case serviceAccountIdOption.name():
    case serviceAccountJwkFileOption.name():
      return [constants.CLOUD_DEPLOYMENT_TYPE_KEY];
    case amsterPrivateKeyPassphraseOption.name():
    case amsterPrivateKeyFileOption.name():
      return [constants.CLASSIC_DEPLOYMENT_TYPE_KEY];
    default:
      return undefined;
  }
}

/**
 * Generates command-scoped environment variable help for leaf commands.
 * @param command Command being rendered.
 * @param includeAll When true, bypass command include filters.
 * @returns Rendered environment variable section.
 */
function formatEnvironmentVariables(command: FrodoCommand, includeAll = false) {
  const groupedEntries = collectEnvironmentVariableGroups(
    command,
    includeAll,
    command.types
  );

  return renderEnvironmentVariableGroups(
    groupedEntries,
    command,
    command.types
  );
}

/**
 * Generates environment variable help for stub commands that aggregate
 * deployment support from their children.
 * @param supportedTypes Deployment types supported by child commands.
 * @returns Rendered environment variable section.
 */
export function formatGlobalEnvironmentVariables(supportedTypes?: string[]) {
  // Global help always shows scope headings (no specific command context)
  return renderEnvironmentVariableGroups(
    collectEnvironmentVariableGroups(undefined, false, supportedTypes),
    undefined,
    supportedTypes
  );
}

function getHelpLevel(argv: string[] = process.argv): 1 | 2 | 3 {
  if (argv.includes(HELP_ALL_SHORT_FLAG) || argv.includes(HELP_ALL_FLAG))
    return 3;
  if (argv.includes(HELP_MORE_SHORT_FLAG) || argv.includes(HELP_MORE_FLAG))
    return 2;
  return 1;
}

export function isExpandedHelpRequested(argv: string[] = process.argv) {
  return getHelpLevel(argv) >= 2;
}

export function isFullHelpRequested(argv: string[] = process.argv) {
  return getHelpLevel(argv) >= 3;
}

export function normalizeExpandedHelpArgv(argv: string[] = process.argv) {
  const normalizedArgv: string[] = [];

  for (const token of argv) {
    if (token === HELP_ALL_SHORT_FLAG) {
      normalizedArgv.push(HELP_ALL_FLAG, '--help');
    } else if (token === HELP_MORE_SHORT_FLAG) {
      normalizedArgv.push(HELP_MORE_FLAG, '--help');
    } else {
      normalizedArgv.push(token);
    }
  }

  return normalizedArgv;
}

const warnedStabilityCommands = new Set<string>();
// Leaf commands whose interactive input resolution already ran (or is
// running) this process. The preAction hook is registered on every
// FrodoCommand in the ancestry and all receive the same actionCommand, so
// without this the resolution would run once per ancestor. Also guards
// against a re-entrant double-run if a hook ever fires twice for the same
// command instance.
const resolvedActionCommands = new WeakSet<Command>();
const warnedStabilityOptions = new Set<string>();

/**
 * Builds a user-facing command path for warnings/errors.
 * @param command Command instance.
 * @returns Command path, e.g. `frodo shell`.
 */
function getCommandPath(command: Command): string {
  const names: string[] = [];
  let current: Command | null = command;
  while (current) {
    if (current.name()) {
      names.unshift(current.name());
    }
    current = current.parent || null;
  }
  return names.join(' ');
}

/**
 * Returns a user-facing identifier for an option.
 * @param option Option metadata.
 * @returns Preferred long flag or raw flags string.
 */
function getOptionLabel(option: Option): string {
  return option.long || option.flags;
}

/**
 * Converts option name (`enable-preview`) into Commander attribute name.
 * @param optionName Dashed option name.
 * @returns CamelCase attribute key.
 */
function toOptionAttributeName(optionName: string): string {
  return optionName.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());
}

/**
 * Checks whether an opt-in gate has been satisfied.
 * @param command Command being executed.
 * @param gate Gate configuration.
 * @returns True when execution is allowed.
 */
function isStabilityGateSatisfied(
  command: Command,
  gate: StabilityGateConfig
): boolean {
  const mode = gate.mode || 'option-or-env';
  const optionName = gate.optionName || 'enable-preview';
  const envVarName = gate.envVarName || 'FRODO_ENABLE_PREVIEW';

  const options = command.optsWithGlobals<Record<string, unknown>>();
  const optionKey = toOptionAttributeName(optionName);
  const optionEnabled = isTruthyOptInValue(options?.[optionKey]);
  const envEnabled = isTruthyOptInValue(process.env[envVarName]);

  switch (mode) {
    case 'option-only':
      return optionEnabled;
    case 'env-only':
      return envEnabled;
    default:
      return optionEnabled || envEnabled;
  }
}

/**
 * Returns whether an option was explicitly supplied or otherwise set from a
 * non-default source.
 * @param command Command being executed.
 * @param option Option to inspect.
 * @returns True when option value source is non-default.
 */
function isOptionUsed(command: Command, option: Option): boolean {
  const source = command.getOptionValueSourceWithGlobals(
    option.attributeName()
  );
  return !!source && source !== 'default';
}

/**
 * Enforces stability gate and prints warnings for non-stable options that were
 * actually used.
 * @param actionCommand Concrete command being executed.
 */
function enforceOptionStabilityAndWarn(actionCommand: Command): void {
  for (const option of actionCommand.options) {
    const metadata = getStabilityMetadata(option);
    if (metadata.level === 'stable' || !isOptionUsed(actionCommand, option)) {
      continue;
    }

    const commandPath = getCommandPath(actionCommand);
    const optionLabel = getOptionLabel(option);
    const warningKey = `${commandPath}::${optionLabel}`;

    if (metadata.gate?.requiredOptIn) {
      const gate = metadata.gate;
      if (!isStabilityGateSatisfied(actionCommand, gate)) {
        const optionName = gate.optionName || 'enable-preview';
        const envVarName = gate.envVarName || 'FRODO_ENABLE_PREVIEW';
        const mode = gate.mode || 'option-or-env';
        const guidance =
          mode === 'option-only'
            ? `Use '--${optionName}'.`
            : mode === 'env-only'
              ? `Set '${envVarName}=true'.`
              : `Use '--${optionName}' or set '${envVarName}=true'.`;
        throw new FrodoError(
          `${formatStabilityLevel(metadata.level)} option '${optionLabel}' on command '${commandPath}' requires explicit opt-in. ${guidance}`
        );
      }
    }

    if (!warnedStabilityOptions.has(warningKey)) {
      const suffix = metadata.gate?.requiredOptIn
        ? metadata.level === 'deprecated'
          ? ' This option is opt-in, deprecated, and may be removed in a future release.'
          : ' This option is opt-in and may change without notice.'
        : metadata.level === 'deprecated'
          ? ' This option is deprecated and may be removed in a future release.'
          : ' This option may change without notice.';
      printMessage(
        `${formatStabilityLevel(metadata.level)} option in use: '${optionLabel}' on command '${commandPath}'.${suffix}`,
        'warn'
      );
      warnedStabilityOptions.add(warningKey);
    }
  }
}

/**
 * Refuses a realm that is not '/', a name or a path of names, for a command that declared
 * `usesRealm()`: the realm becomes a folder of the config tree, so `..` and the like never get that
 * far. It is the first thing a command does, before anything prompts or logs in, and it reads the
 * value that the action will get, which is the default (FRODO_REALM) when none was typed: commander
 * does not parse a default, so a parser on the argument would miss it. The exit code is 1, as for an
 * empty selector (see SelectorOption.ts). The message names no value: a word in the place of the realm
 * is often a password.
 * @param actionCommand Concrete command being executed.
 */
function refuseInvalidRealm(actionCommand: Command): void {
  if (!realmUseOf(actionCommand)) return;
  const realm = positionalValue(actionCommand, 'realm');
  if (realm === undefined) return;
  try {
    realmFolderOf(trimRealmSlashes(realm));
  } catch {
    const typed = actionCommand.args[positionalIndex(actionCommand, 'realm')];
    const value = typed ? 'command-argument value' : 'the value of FRODO_REALM';
    actionCommand.error(
      `error: ${value} is invalid for argument 'realm'. A realm is '/', a name or a path of names such as /parent/child, never a path of the file system.`,
      { exitCode: 1, code: 'commander.invalidArgument' }
    );
  }
}

/**
 * Refuses a host that holds a user name or a password, wherever it is given:
 * the host argument, an option that takes a host and the environment variables
 * that stand in for them. It runs before anything reads the host, so that no
 * message and no log line can name it.
 * @param actionCommand Concrete command being executed.
 */
function refuseHostUserInfo(actionCommand: Command): void {
  if (positionalIndex(actionCommand, 'host') !== -1) {
    const host = positionalValue(actionCommand, 'host');
    refuseUserInfo(
      actionCommand,
      host ?? process.env.FRODO_HOST,
      host === undefined ? 'FRODO_HOST' : "argument 'host'"
    );
  }
  for (const option of actionCommand.options) {
    const isIdmHost = option.attributeName() === idmHostOption.attributeName();
    if (!isIdmHost && !option.flags.includes('<host url>')) continue;
    const value: string | undefined = actionCommand.getOptionValue(
      option.attributeName()
    );
    const fromEnvironment = isIdmHost && value === undefined;
    refuseUserInfo(
      actionCommand,
      fromEnvironment ? process.env.FRODO_IDM_HOST : value,
      fromEnvironment ? 'FRODO_IDM_HOST' : `option '${option.flags}'`
    );
  }
}

/**
 * Takes the slashes off the realm argument, once and before anything reads it: `/alpha` is the realm `alpha` for the action,
 * the pickers and frodo-lib's state alike. A realm that is typed and one that is the default are treated the same.
 * @param actionCommand Concrete command being executed.
 */
function trimRealmArgument(actionCommand: Command): void {
  const realm = positionalValue(actionCommand, 'realm');
  if (realm === undefined) return;
  const trimmed = trimRealmSlashes(realm);
  if (trimmed !== realm) {
    replacePositionalValue(actionCommand, 'realm', trimmed);
  }
}

/**
 * Enforces stability gate and prints warnings for non-stable commands.
 * @param actionCommand Concrete command being executed.
 */
function enforceStabilityAndWarn(actionCommand: Command): void {
  const metadata = getEffectiveCommandStabilityMetadata(actionCommand);
  if (metadata.level === 'stable') {
    return;
  }

  const commandPath = getCommandPath(actionCommand);

  if (metadata.gate?.requiredOptIn) {
    const gate = metadata.gate;
    if (!isStabilityGateSatisfied(actionCommand, gate)) {
      const optionName = gate.optionName || 'enable-preview';
      const envVarName = gate.envVarName || 'FRODO_ENABLE_PREVIEW';
      const mode = gate.mode || 'option-or-env';
      const guidance =
        mode === 'option-only'
          ? `Use '--${optionName}'.`
          : mode === 'env-only'
            ? `Set '${envVarName}=true'.`
            : `Use '--${optionName}' or set '${envVarName}=true'.`;
      throw new FrodoError(
        `${formatStabilityLevel(metadata.level)} command '${commandPath}' requires explicit opt-in. ${guidance}`
      );
    }
  }

  if (!warnedStabilityCommands.has(commandPath)) {
    const gateSuffix = metadata.message
      ? ` ${metadata.message}`
      : metadata.gate?.requiredOptIn
        ? metadata.level === 'deprecated'
          ? ' This command is opt-in, deprecated, and may be removed in a future release.'
          : ' This feature is opt-in and may change without notice.'
        : metadata.level === 'deprecated'
          ? ' This command is deprecated and may be removed in a future release.'
          : ' This feature may change without notice.';
    if (
      !(actionCommand as Command & StabilityAnnotated)[
        SUPPRESS_STABILITY_WARNING_KEY
      ]
    ) {
      printMessage(
        `${formatStabilityLevel(metadata.level)} feature in use: '${commandPath}'.${gateSuffix}`,
        'warn'
      );
    }
    warnedStabilityCommands.add(commandPath);
  }

  enforceOptionStabilityAndWarn(actionCommand);
}

/**
 * Command with default options
 */
/**
 * Commander internals this file relies on: public at runtime (verified
 * against commander's lib/command.js -- note visibility is `_hidden`,
 * set via addCommand's `hidden` option, not a `hidden` property), absent
 * from its typings. One declaration instead of scattered inline casts.
 */
interface CommandInternal extends Command {
  _actionHandler: ((...args: unknown[]) => unknown) | null;
  _getHelpCommand: () => Command | undefined;
  _parseCommand: (operands: string[], unknown: string[]) => unknown;
  _findCommand: (name: string) => Command | undefined;
  _dispatchSubcommand: (
    commandName: string,
    operands: string[],
    unknown: string[]
  ) => unknown;
  _hidden: boolean;
}

/**
 * Splits the raw `_parseCommand(operands, unknown)` argument lists into
 * the leading positional words ("this command's arguments in intent") and
 * everything else. The parent's parseOptions cannot classify command
 * words -- `frodo journey` reaches the root with everything in `unknown`
 * -- so the bare-invocation check re-classifies here: words before the
 * first option-looking token (`-x`, `--long`, `--long=value`, or a lone
 * `--` separator) are positional; that first token and the rest are
 * options/option-values/sub-command options and stay out of the count.
 */
function splitPositionalArgs(
  operands: string[],
  unknown: string[]
): { positional: string[] } {
  const positional = [...operands];
  for (const arg of unknown) {
    if (arg === '--' || /^-{1,2}[^-]/.test(arg)) break;
    positional.push(arg);
  }
  return { positional };
}

/**
 * Options the bare-stub sub-command picker must not swallow -- when one
 * of these is present the interception falls through to commander's own
 * parse:
 *
 * - the help family and version make commander act and EXIT where they
 *   appear, and the picker replaces parseOptions wholesale, so
 *   intercepting around them would never fire them (`frodo -v` and
 *   `frodo -h` on a TTY would show the picker instead of their own
 *   output);
 * - `--no-prompt` is the explicit prompting opt-out -- showing a prompt
 *   against it would defeat its meaning (its value is only read during
 *   parseOptions, which the picker bypasses, and in a stub's bare
 *   invocation no preAction runs to set the gate).
 *
 * Other pass-down options (--verbose, --debug, ...) keep the picker and
 * re-parse in the picked sub-command's context as designed.
 */
const BARE_PICKER_BLOCKING_OPTION_TOKENS = new Set([
  '-h',
  '--help',
  HELP_MORE_FLAG,
  HELP_MORE_SHORT_FLAG,
  HELP_ALL_FLAG,
  HELP_ALL_SHORT_FLAG,
  '-v',
  '--version',
  '--no-prompt',
]);

function isBarePickerBlockingOptionToken(token: string): boolean {
  return BARE_PICKER_BLOCKING_OPTION_TOKENS.has(token);
}

/**
 * commander's own _parseCommand implementation, captured from the
 * Command.prototype ONCE at module load -- before any subclass shadows
 * it. Reaching it via prototype walking is wrong: a 2-level walk lands
 * on FrodoStubCommand.prototype (this override itself) for FrodoCommand
 * (leaf) instances -- FrodoCommand extends FrodoStubCommand extends
 * Command -- causing infinite recursion (observed live as "Maximum call
 * stack size exceeded" when a picked sub-command dispatched).
 */
const commanderParseCommand = (Command.prototype as unknown as CommandInternal)
  ._parseCommand as (
  this: Command,
  operands: string[],
  unknown: string[]
) => unknown;

/**
 * commander's own _dispatchSubcommand, captured from Command.prototype once at
 * module load for the same reason as commanderParseCommand.
 */
const commanderDispatchSubcommand = (
  Command.prototype as unknown as CommandInternal
)._dispatchSubcommand as (
  this: Command,
  commandName: string,
  operands: string[],
  unknown: string[]
) => unknown;

/** Transition aliases already announced in this process, by the command path typed. */
const warnedTransitionAliases = new Set<string>();

/**
 * Thrown by a nested sub-command picker when its user pressed ESC (see
 * pickAndDispatchSubCommand's tree-climb loop): the PARENT's picker
 * catches it and re-opens, so ESC climbs one command-tree level instead
 * of leaving the session. Escapes commander's dispatch (which awaits
 * _parseCommand results) as a plain exception; every catch site
 * re-throws anything that is not this symbol.
 */
const STEP_BACK = Symbol('interactive:stepBack');

/**
 * Thrown by an ACTION-BEARING stub's bare action (conn, settings) when
 * its own interactive mode was DECLINED (ESC / gate-blocked / esc×2):
 * the framework's picker machinery catches it and re-opens the stub's
 * sub-command picker (the Run row) -- bare-invocation interactive modes
 * are one level of the navigable command tree, not session endpoints.
 * Exported so command files can throw it from their actions; catching
 * lives exclusively in pickAndDispatchSubCommand.
 */
export const STEP_BACK_FROM_ACTION = STEP_BACK;

/**
 * The sub-command picker's synthetic "run this stub's own action" row
 * (action-bearing stubs only, first row): distinct from any real
 * sub-command name so it can't collide with one.
 */
const RUN_ROW_VALUE = Symbol('interactive:runOwnAction');

/**
 * The stub prompting pair (user decision 2026-10-12 -- stubs list ONLY
 * these, never the live commands' full option set), registered LAZILY
 * on ACTION-BEARING stubs only (conn, settings; plus the root's own
 * picker machinery): --prompt shows the sub-command picker instead of
 * the action (browse mode); --no-prompt makes the bare action
 * gate-respecting (declines). Pure containers never carry the pair --
 * registering it there would let an ANCESTOR consume a flag a
 * descendant leaf also declares (commander's parse assigns the value to
 * the first command in the chain that declares it, verified live: with
 * --prompt on both, `frodo esv secret list --prompt` landed on the ESV
 * stub and left the leaf's getOptionValue('prompt') undefined, so the
 * resolver skipped the editor). FrodoCommand leaves get the pair from
 * defaultOpts with live semantics; the defaultOpts loop's replace
 * branch exists for the same reason and now never fires (stubs no
 * longer pre-register), but is kept as a safety net.
 */
function stubPromptPair(): Option[] {
  return [
    withHelpGroup(
      new Option(
        '--prompt',
        'Show the interactive sub-command selector instead of running this command.'
      ),
      RUNTIME_OPTIONS_HEADING,
      OptionCategory.Runtime
    ),
    withHelpGroup(
      new Option(
        '--no-prompt',
        'Never prompt interactively (same as setting FRODO_NO_PROMPT).'
      ),
      RUNTIME_OPTIONS_HEADING,
      OptionCategory.Runtime
    ),
  ];
}

/**
 * The stub pair has one cost: a flag typed after a SUB-COMMAND of an
 * action-bearing stub is consumed by the stub, because commander gives a
 * flag to the first command in the chain that declares it. `frodo conn set
 * --alias a --no-prompt` stores `prompt=false` on `conn` and leaves `set`
 * with `undefined` (cli#990), and everything downstream reads the command
 * that runs: the gate hook below, and the resolution pass for `--prompt`.
 * So the command that runs takes the value (and its source) from the
 * nearest ancestor that has one, unless it has a value of its own.
 *
 * Nothing changes for the stub's own action (`frodo conn --no-prompt`): it
 * is the command that runs and holds its own value. Pure containers never
 * declare the pair, so they never hold a value to hand down.
 */
function adoptPromptingFromActionStub(actionCommand: Command): void {
  const attribute = promptOption.attributeName();
  if (actionCommand.getOptionValue(attribute) !== undefined) return;
  for (
    let ancestor = actionCommand.parent;
    ancestor;
    ancestor = ancestor.parent
  ) {
    const value = ancestor.getOptionValue(attribute);
    if (value === undefined) continue;
    actionCommand.setOptionValueWithSource(
      attribute,
      value,
      ancestor.getOptionValueSource(attribute)!
    );
    return;
  }
}

export class FrodoStubCommand extends Command {
  /**
   * Command stability metadata. Defaults to stable.
   */
  [STABILITY_METADATA_KEY]?: StabilityMetadata;

  types?: string[];

  /**
   * Creates a new FrodoCommand instance
   * @param name Name of the command
   * @param types Deployment types this command supports. When omitted, the
   *   command starts untyped and inherits types from its sub-commands via
   *   addCommand's type-merge — but an untyped or multi-type parent drops out
   *   of the scoped (Cloud-only etc.) help grouping, so single-type families
   *   should declare their type here explicitly.
   */
  constructor(name: string, types?: string[]) {
    super(name);

    if (types && types.length > 0) {
      this.types = [...new Set(types)];
    }

    if (!process.listenerCount('unhandledRejection')) {
      process.on('unhandledRejection', (error: any) => {
        printError(
          new FrodoError(
            `Please report this unhandled error here: https://github.com/rockcarver/frodo-cli/issues`,
            error
          )
        );
        process.exitCode = 1;
      });
    }

    // other default settings
    this.helpOption('-h, --help', 'Help');
    this.addOption(
      withHelpGroup(
        new Option(HELP_MORE_FLAG, 'Help with all options.'),
        HELP_OPTIONS_HEADING,
        OptionCategory.Command
      )
    );
    this.addOption(
      withHelpGroup(
        new Option(
          HELP_ALL_FLAG,
          'Help with all options, environment variables, and usage examples.'
        ),
        HELP_OPTIONS_HEADING,
        OptionCategory.Command
      )
    );
    this.showHelpAfterError();
    this.configureHelp({
      sortSubcommands: true,
      sortOptions: true,
    });
    // The stub prompting pair (user decision 2026-10-12 -- stubs list
    // ONLY these, never the live commands' full option set), registered
    // LAZILY by the help/pick machinery (see registerPromptingPair)
    // rather than here: registering in the CONSTRUCTOR would put the
    // pair on EVERY stub, and commander's parse lets an ANCESTOR
    // consume a flag the leaf also declares (verified live: with --prompt
    // on both, `frodo esv secret list --prompt` assigned the value to
    // the ESV stub and left the leaf's getOptionValue('prompt')
    // undefined -- the resolver then saw prompt!==true and skipped the
    // editor). Pure containers must NOT carry the pair at all; only
    // action-bearing stubs (conn, settings) and the root do.
    this.options
      .find((option) => option.name() === 'help')
      ?.helpGroup(HELP_OPTIONS_HEADING);
    this.addHelpText('after', () => {
      if (!isFullHelpRequested()) {
        return '';
      }

      // FrodoCommand appends its own scoped env reference.
      if (this instanceof FrodoCommand) {
        return '';
      }

      // Root help wiring in app.ts already handles its own expanded env section.
      if (this.name() === 'frodo') {
        return '';
      }

      return formatGlobalEnvironmentVariables(this.types);
    });

    // register default handlers
    state.setPrintHandler(printMessage);
    state.setVerboseHandler(verboseMessage);
    state.setDebugHandler(debugMessage);
    state.setCurlirizeHandler(curlirizeMessage);
    state.setCreateProgressHandler(createProgressIndicator);
    state.setUpdateProgressHandler(updateProgressIndicator);
    state.setStopProgressHandler(stopProgressIndicator);

    // shutdown handlers

    this.hook('postAction', (thisCommand, actionCommand) => {
      debugMessage(
        `FrodoCommand: running postAction hook: this command: ${thisCommand.name()}, action command: ${actionCommand.name()}`
      );
      cleanupProgressIndicators();
      // what the run took from the environment of the process, by name
      reportNamesTakenFromEnvironment();
      // The deferred authoring print: the only point where
      // nothing can change the command anymore -- resolution pass, realm
      // pick, entity picks, and the action's output have all concluded.
      // Flushed LAST so the printed command is the final line of the run,
      // adjacent to the next shell prompt. Flows that never reach the
      // action (cancelled pickers, missing-input throws) skip this hook:
      // an abandoned authoring session leaves nothing behind. No-op when
      // the session never armed (no prompts, not explicitly interactive).
      flushAuthoringPrint();
    });

    // Async preAction hook: commander's hook chain awaits returned
    // promises (_chainOrCall), so the action handler below only starts
    // after interactive input resolution finished. The hook is registered
    // on every FrodoCommand in the ancestry and all receive the same
    // actionCommand, so dedupe on the executing command.
    this.hook('preAction', (_thisCommand, actionCommand) => {
      refuseHostUserInfo(actionCommand);
      refuseInvalidRealm(actionCommand);
      trimRealmArgument(actionCommand);
      refuseInvalidSelectors(actionCommand);
      enforceStabilityAndWarn(actionCommand);
      adoptPromptingFromActionStub(actionCommand);
      // `--json` and `--script-friendly` mean a program reads the output: the
      // notes that are meant for a person (what a new login can do) stay silent.
      if (
        actionCommand.getOptionValue('json') === true ||
        actionCommand.getOptionValue('scriptFriendly') === true
      ) {
        setMachineOutput(true);
      }
      // The prompting switch is a dual option pair sharing the `prompt`
      // attribute (undefined = prompting allowed when input is missing);
      // --no-prompt sets it false. Set once per process, before the
      // resolution hook below (hook order = registration order).
      if (
        actionCommand.getOptionValue(promptOption.attributeName()) === false
      ) {
        setNoPromptOption();
      }
    });

    this.hook('preAction', async (_thisCommand, actionCommand) => {
      // Only leaf FrodoCommands get the resolution pass. Stub commands'
      // own bare actions (conn, settings, login -- all already
      // interactive by design) must not run it, or they would
      // double-prompt.
      if (!(actionCommand instanceof FrodoCommand)) return;
      if (resolvedActionCommands.has(actionCommand)) return;
      resolvedActionCommands.add(actionCommand);
      setActiveActionCommand(actionCommand);
      await resolveInteractiveInputs(actionCommand);
      // what the pass picked or edited is a selector as well; what was typed was checked above, before
      // anything prompted
      refuseInvalidSelectors(actionCommand);
      // after the pass: a picked object is a named one
      refuseForgivenessOfNamedDelete(actionCommand);
    });
  }

  /**
   * Commander calls this during parsing, BEFORE the preAction hook chain,
   * when a `makeOptionMandatory()` option is missing. Reimplemented here
   * (verbatim from commander's own implementation, whose typings omit the
   * method -- so an override below cannot `super` into it) as the shared
   * declaration point both subclasses control: stub commands keep this
   * verbatim throw (today's behavior, unchanged), and FrodoCommand
   * replaces it with deferral (see ResolveInteractiveInputs) so the
   * preAction resolution pass can prompt for the value on an interactive
   * session, or re-throw this exact error on a non-interactive one. That
   * is what makes all existing `makeOptionMandatory()` call sites
   * prompt-capable with zero syntax change.
   * @param option The mandatory option that is missing.
   */
  missingMandatoryOptionValue(option: Option): void {
    this.error(`error: required option '${option.flags}' not specified`, {
      code: 'commander.missingMandatoryOptionValue',
    });
  }

  /**
   * Adds an alias and records why it exists. Use this instead of
   * `.alias()`, which lint rejects in src/cli. The help names the preferred
   * name only and ends the description with the alias: `(alias: add)` for a
   * convenience alias, `(formerly: old)` for a transition alias.
   * @param name The alias.
   * @param kind `'convenience'` (the default) for a second spelling that
   *   stays; `'transition'` for the old name of a renamed command.
   * @returns This command for chaining.
   */
  withAlias(name: string, kind: AliasKind = 'convenience'): this {
    // eslint-disable-next-line no-restricted-syntax -- the one place that adds an alias, so that its kind is recorded
    this.alias(name);
    const kinds = aliasKinds.get(this) ?? new Map<string, AliasKind>();
    kinds.set(name, kind);
    aliasKinds.set(this, kinds);
    return this;
  }

  /**
   * commander's _dispatchSubcommand, entered with the word the user typed: the
   * only place that still knows whether it was the name or an alias (by the
   * time an action runs, the command knows only its preferred name). When the
   * word is a transition alias, prints one notice on stderr, once per process
   * and alias: stdout and the exit code do not change. The interactive picker
   * dispatches by the preferred name, so it never prints the notice.
   * Not marked `override`: commander's typings omit the method (as for
   * `_parseCommand`); verified against commander 15.0.0 lib/command.js.
   * @param commandName The word typed after this command.
   * @param operands Operands that follow it.
   * @param unknown Unclassified arguments that follow it.
   * @returns What commander returns: the action's result, possibly a promise.
   */
  _dispatchSubcommand(
    commandName: string,
    operands: string[],
    unknown: string[]
  ): unknown {
    const sub = (this as unknown as CommandInternal)._findCommand(commandName);
    if (
      sub &&
      sub.name() !== commandName &&
      getAliasKind(sub, commandName) === 'transition'
    ) {
      const names: string[] = [this.name(), commandName];
      for (let c = this.parent; c; c = c.parent) names.unshift(c.name());
      const typed = names.join(' ');
      if (!warnedTransitionAliases.has(typed)) {
        warnedTransitionAliases.add(typed);
        printMessage(
          `'${commandName}' is now called '${sub.name()}'. The old name still works and will be removed in a future major release.`,
          'warn'
        );
      }
    }
    return commanderDispatchSubcommand.call(
      this,
      commandName,
      operands,
      unknown
    );
  }

  /**
   * Marks a command stability level and optionally requires explicit opt-in.
   * Stable is the default and requires no call sites.
   * @param level Stability indicator.
   * @param gate Optional gate configuration for high-risk features.
   * @param message Optional sentence that replaces the generic one in the
   *   notice a run prints. A deprecated command names its replacement with it.
   * @returns This command for chaining.
   */
  withStability(
    level: StabilityIndicator,
    gate?: StabilityGateConfig,
    message?: string
  ): this {
    const normalizedGate = gate?.requiredOptIn
      ? {
          requiredOptIn: true,
          optionName: gate.optionName || 'enable-preview',
          envVarName: gate.envVarName || 'FRODO_ENABLE_PREVIEW',
          helpText: gate.helpText,
          mode: gate.mode || 'option-or-env',
        }
      : gate;

    setStabilityMetadata(this, {
      level,
      gate: normalizedGate,
      ...(message ? { message } : {}),
    });

    if (normalizedGate?.requiredOptIn) {
      const optionName = normalizedGate.optionName || 'enable-preview';
      const optionExists = this.options.some(
        (option) =>
          option.name() === optionName || option.attributeName() === optionName
      );

      if (!optionExists) {
        const envVarName = normalizedGate.envVarName || 'FRODO_ENABLE_PREVIEW';
        const helpText =
          normalizedGate.helpText ||
          `Opt in to ${level} feature execution. You can also set ${envVarName}=true.`;
        this.addOption(
          withHelpGroup(
            new Option(`--${optionName}`, helpText),
            HELP_OPTIONS_HEADING,
            OptionCategory.Command
          )
        );
      }
    }

    return this;
  }

  /**
   * Suppresses the process-level stability warning for commands that report
   * the same notice through their own protocol-aware output channel.
   */
  suppressStabilityWarning(): this {
    this[SUPPRESS_STABILITY_WARNING_KEY] = true;
    return this;
  }

  /**
   * Declares that this command needs AT LEAST ONE of the named options --
   * the declarative replacement for the `Unrecognized combination of
   * options or no options...` dead-ends that 113 command action bodies
   * enforce only AFTER authenticating. Evaluated in the preAction
   * resolution pass (ResolveInteractiveInputs): on an interactive session
   * the user is prompted for a member and its value; otherwise commander's
   * own error+help+exit-1 fires with code `frodo.oneOfUnsatisfied`.
   *
   * Unlike makeOptionMandatory (which commander checks during parsing),
   * this runs later -- after connection-arg gap-fill -- so a command
   * whose one-of members need tenant context first still prompts
   * sensibly. Option names are long names without dashes (`agentId`,
   * `all`), matching commander's attributeName.
   *
   * @param groups One or more group specs.
   * @returns This command for chaining.
   */
  requireOneOf(
    ...groups: [OptionRequirementSpec, ...OptionRequirementSpec[]]
  ): this {
    deferOneOfGroups(
      this,
      groups.map((group) => ({ ...group, all: false }))
    );
    return this;
  }

  /**
   * Declares that this command needs ALL of the named options together --
   * the pairwise-required shape (e.g. esv secret version activate needs
   * `-i` AND `-v`; either alone dead-ended with `Unrecognized
   * combination`). Same evaluation, prompting, and error semantics as
   * requireOneOf (see that method), with the all-members check and an
   * "all of ... are required" error message.
   *
   * @param groups One or more group specs.
   * @returns This command for chaining.
   */
  requireAllOf(
    ...groups: [OptionRequirementSpec, ...OptionRequirementSpec[]]
  ): this {
    deferOneOfGroups(
      this,
      groups.map((group) => ({ ...group, all: true }))
    );
    return this;
  }

  /**
   * Declares that this command needs no connection for some invocations,
   * for example a bare `frodo conn set`, which only prints a list. When
   * the predicate returns true the preAction resolution pass skips the
   * connection step: no profile picker and no Connection page. The
   * action still runs, and still decides for itself whether to log in.
   * The predicate runs after persisted defaults are applied and receives
   * the executing command, so it reads the same options the action will.
   *
   * @param predicate True when this invocation needs no connection.
   * @returns This command for chaining.
   */
  skipConnectionPromptsWhen(predicate: (command: Command) => boolean): this {
    deferSkipConnectionPrompts(this, predicate);
    return this;
  }

  /**
   * An unknown option is named without what came with it: `--pasword=...` and
   * `-p...` hold the value that was typed, and commander's own message prints
   * the whole word. A word that does not look like the name of an option (it may
   * be a password that starts with a dash) is not printed at all.
   * @param flag The word that no option matches.
   */
  unknownOption(flag: string): void {
    const name =
      /^(--[a-z]+(-[a-z]+)*)(=|$)/.exec(flag)?.[1] ??
      /^-[a-zA-Z]/.exec(flag)?.[0];
    if (name === undefined) {
      this.error('error: unknown option', { code: 'commander.unknownOption' });
    }
    // commander's own message, with its suggestion, for the name alone
    (
      Command.prototype as unknown as {
        unknownOption(this: Command, flag: string): void;
      }
    ).unknownOption.call(this, name);
  }

  /**
   * A value that the parser of an option or an argument refuses (a number of
   * seconds that is none, a value that is not one of the choices) is not printed:
   * commander's message holds it, and it may be a password typed in the place of
   * another value. The words of the parser stay, which say what is wanted. An
   * empty value is shown as empty, it holds nothing.
   * @param target The option or argument whose parser runs.
   * @param value The value that was given.
   * @param previous The value that the parser has made so far.
   * @param invalidArgumentMessage commander's words for a refused value.
   * @returns What the parser makes of the value.
   */
  _callParseArg(
    target: Option | Argument,
    value: string,
    previous: unknown,
    invalidArgumentMessage: string
  ): unknown {
    return (
      Command.prototype as unknown as {
        _callParseArg(
          this: Command,
          target: Option | Argument,
          value: string,
          previous: unknown,
          invalidArgumentMessage: string
        ): unknown;
      }
    )._callParseArg.call(
      this,
      target,
      value,
      previous,
      value === ''
        ? invalidArgumentMessage
        : invalidArgumentMessage.replace(` '${value}'`, '')
    );
  }

  /**
   * The refusals that would repeat what was typed. An unknown command is named
   * by the group that does not know it, never by the word: a line without its
   * command word puts the host or a password where the word is expected. The
   * suggestion that commander adds stays, it holds only names of commands. An
   * extra argument is refused without naming any value: the line that has one
   * too many is usually one that holds a password (a realm typed on a command
   * that takes none), and commander's own message lists every argument that was
   * given.
   */
  override error(message: string, errorOptions?: ErrorOptions): never {
    if (errorOptions?.code === 'commander.unknownCommand') {
      const suggestion =
        /'(\n\(Did you mean [^\n']*\?\))$/.exec(message)?.[1] ?? '';
      const group = ['frodo', commandPathOf(this)].filter(Boolean).join(' ');
      return super.error(
        `error: unknown command for '${group}'.${suggestion}`,
        errorOptions
      );
    }
    if (errorOptions?.code !== 'commander.excessArguments') {
      return super.error(message, errorOptions);
    }
    const expected = this.registeredArguments.length;
    const where = this.parent ? ` for '${this.name()}'` : '';
    return super.error(
      `error: too many arguments${where}. Expected ${expected} argument${expected === 1 ? '' : 's'} but got ${this.args.length}.`,
      errorOptions
    );
  }

  override addCommand(
    command: Command,
    opts?: Parameters<Command['addCommand']>[1]
  ) {
    const typedCommand = command as CommandWithTypes;
    if (typedCommand.types && typedCommand.types.length > 0) {
      const currentTypes = this.types || [];
      this.types = [...new Set([...currentTypes, ...typedCommand.types])];
    }

    if (!command.helpGroup()) {
      command.helpGroup(COMMANDS_HEADING);
    }

    return super.addCommand(command, opts);
  }

  override addHelpText(
    position: 'beforeAll' | 'before' | 'after' | 'afterAll',
    text: string | ((context: AddHelpTextContext) => string)
  ): this {
    if (position === 'after' && typeof text === 'string') {
      return super.addHelpText(position, () =>
        isFullHelpRequested() ? text : ''
      );
    }
    if (typeof text === 'string') {
      return super.addHelpText(position, text);
    }
    return super.addHelpText(position, text);
  }

  createHelp() {
    return Object.assign(new FrodoStubHelp(), this.configureHelp());
  }

  /**
   * When a stub command with
   * sub-commands is invoked BARE (no sub-command word, no operands) on an
   * interactive session, offer the sub-commands in a picker and dispatch
   * to the picked one -- e.g. `frodo journey <enter>` proposes all journey
   * sub-commands. A stub with a single child auto-descends to it
   * (announced under --verbose), mirroring the single-saved-profile skip
   * in the resolver.
   *
   * Backing out of the picker (Escape, or prompting disallowed) falls
   * through to commander's own bare-stub behavior (`help({ error: true })`
   * inside _parseCommand), so every existing path is byte-identical
   * off-interactive.
   *
   * Implemented as an override rather than any hook because there is no
   * hook at this point: commander calls `_parseCommand` directly on the
   * stub and help-exits before any hook or action runs. Stubs that
   * already have their own bare action (conn, settings, login, shell)
   * never reach the interception -- their `_actionHandler` short-circuits
   * the fallthrough in commander's _parseCommand, exactly as before. Per
   * plan decision there is NO skip list beyond that: mcp, log, and every
   * other stub get the picker ("the guided path through complex commands
   * is the feature's purpose").
   *
   * `super._parseCommand` is re-entered with the picked name as the only
   * operand, so commander dispatches normally: options in `unknown`
   * (--no-prompt, --verbose, ...) re-parse in the sub-command's context
   * exactly as if the user had typed them. Returning the promise is safe:
   * the parent's dispatch wraps `_parseCommand` in `_chainOrCall`, which
   * awaits results.
   *
   * Entry contract (verified against commander 15.0.0 lib/command.js and
   * a live harness): `_parseCommand(operands, unknown)` receives raw
   * split argv -- operand words the PARENT didn't consume arrive in
   * `unknown` (the parent's parseOptions can't classify them; e.g.
   * `frodo journey` calls the root's _parseCommand with operands=[] and
   * unknown=['journey']). This override therefore classifies the leading
   * words itself: everything before the first option-looking token is
   * this command's positional operands; the bare-invocation case is
   * "no operands AND nothing that classifies as a sub-command word".
   *
   * commander's typings omit `_parseCommand` entirely, so this is NOT
   * marked `override` (TS4113 -- the modifier requires a declared base
   * member) and the base implementation is reached through the prototype
   * (baseParseCommand below) rather than `super` (TS2339 for the same
   * reason). Runtime commander version: 15.0.0, verified against
   * lib/command.js.
   */
  _parseCommand(
    operands: string[],
    unknown: string[]
  ): Promise<unknown> | undefined {
    const self = this as unknown as CommandInternal;
    const { positional } = splitPositionalArgs(operands, unknown);
    // Action-bearing stubs own the prompting pair (see
    // registerPromptingPair): ensure it exists before any parse of this
    // command so --prompt/--no-prompt parse onto it.
    this.registerPromptingPair();
    // An action-bearing stub (conn, settings) intercepted with --prompt
    // routes to the sub-command picker INSTEAD of running its action:
    // --prompt means "show me the tree" on these, while bare (no --prompt)
    // keeps the command's own interactive mode. The action stub's picker
    // carries a Run row to re-enter it (see pickAndDispatchSubCommand).
    const promptAsBrowse =
      self._actionHandler !== null &&
      unknown.some(
        (token) =>
          token === '--prompt' ||
          token === `${promptOption.attributeName()}=true`
      );
    if (
      (self._actionHandler === null || promptAsBrowse) &&
      positional.length === 0 &&
      this.commands.length > 0 &&
      // Root-exiting options (help family, version) must reach
      // commander's own parse: the picker replaces parseOptions
      // wholesale, so intercepting around them would turn `frodo -v` and
      // `frodo -h` into the sub-command picker instead of their own
      // output. Pass-down options (--verbose, --no-prompt, ...) don't
      // exit and re-parse in the picked sub-command's context, so they
      // keep the picker.
      !unknown.some(isBarePickerBlockingOptionToken)
    ) {
      return this.pickAndDispatchSubCommand(unknown);
    }
    // PURE stub + --no-prompt: the user's legacy escape hatch (user
    // decision 2026-10-12). The option is deliberately NOT registered on
    // pure containers (an ancestor registration would consume the token
    // a descendant leaf also declares, silently defeating the leaf's
    // own --no-prompt), so commander would reject it as unknown --
    // handle it HERE as the legacy bare-stub behavior instead: print
    // this command's help (no picker, no action). Nothing was done, so
    // it ends as the same line without a terminal does: exit code 1
    // (record 0074), as commander ends a group with no sub-command.
    if (
      self._actionHandler === null &&
      positional.length === 0 &&
      unknown.some((token) => token === '--no-prompt')
    ) {
      this.help({ error: true });
    }
    // Action path (bare invocation of an action-bearing stub): the
    // action may throw STEP_BACK (its interactive mode was DECLINED) --
    // route that into the sub-command picker, exactly like ESC out of a
    // nested picker. Everything else propagates (errors, exits). The
    // result may be a promise (async actions) -- chain the STEP_BACK
    // recovery onto it rather than awaiting (this method is sync, like
    // commander's own _parseCommand).
    try {
      const result = this.baseParseCommand(operands, unknown);
      if (result instanceof Promise) {
        return result.catch((error) => {
          if (error === STEP_BACK) {
            return this.pickAndDispatchSubCommand(unknown);
          }
          throw error;
        });
      }
      return result;
    } catch (error) {
      if (error === STEP_BACK) return this.pickAndDispatchSubCommand(unknown);
      throw error;
    }
  }

  /**
   * Registers the stub prompting pair (--prompt/--no-prompt) on this
   * command when it is an ACTION-BEARING STUB (has its own action, is
   * not a live FrodoCommand -- leaves get the pair from defaultOpts
   * with live semantics). Idempotent; called from _parseCommand (before
   * any parse of this command) and from the help renderer (so the
   * stub's -h lists the pair even when parse never ran, e.g.
   * `frodo conn -h`). Never called for pure containers: an ancestor
   * registration would consume the flag a descendant leaf also
   * declares (see stubPromptPair's doc).
   */
  registerPromptingPair(): void {
    const self = this as unknown as CommandInternal;
    if (self._actionHandler === null) return; // pure container
    if (this instanceof FrodoCommand) return; // live leaf: defaultOpts
    for (const opt of stubPromptPair()) {
      if (!this.options.some((option) => option.name() === opt.name())) {
        this.addOption(opt);
      }
    }
  }

  /**
   * commander's _parseCommand, reached through the prototype chain (see
   * the _parseCommand override above for why not `super`).
   */
  private baseParseCommand(
    operands: string[],
    unknown: string[]
  ): Promise<unknown> | undefined {
    return commanderParseCommand.call(this, operands, unknown) as
      Promise<unknown> | undefined;
  }
  /**
   * Offers this command's sub-commands (skipping the synthetic help
   * command) in the escape-as-back picker and re-enters the parser for
   * the pick. Resolves to the super result -- a promise when the picked
   * sub-command's action is async.
   */
  private async pickAndDispatchSubCommand(unknown: string[]): Promise<unknown> {
    const self = this as unknown as CommandInternal;
    // Alphabetical, like the help of the same command (sortSubcommands in
    // the constructor): the picker used to list them in the order the group
    // registered them, which is not an order a person can predict.
    const candidates = this.commands
      .filter(
        (command) =>
          command !== self._getHelpCommand() &&
          !(command as unknown as CommandInternal)._hidden
      )
      .sort((left, right) => left.name().localeCompare(right.name()));
    if (candidates.length === 0) {
      // Nothing pickable: fall through with the ORIGINAL arguments --
      // unknown may still carry --help/-h or options commander must see
      // (discarding them would turn `frodo x --help` into a bare help
      // dump with exit 1 instead of a clean help exit).
      return this.baseParseCommand([], unknown);
    }

    if (candidates.length === 1) {
      // Single child: no menu -- mirror the single-saved-profile
      // convention (announced only under --verbose, this runs inside an
      // otherwise-quiet command). Prompting disallowed (FRODO_TEST,
      // --no-prompt, non-TTY): fall through to commander's own bare-stub
      // help-exit -- auto-descend is an interactive affordance, and
      // snapshot/help tests assert the command's OWN help text here.
      if (!canPrompt()) {
        return this.baseParseCommand([], unknown);
      }
      verboseMessage(
        `No sub-command given; using the only one available: ${candidates[0].name()}`
      );
      return this.baseParseCommand([candidates[0].name()], unknown);
    }

    if (!canPrompt()) {
      return this.baseParseCommand([], unknown);
    }

    // Tree-climb loop (user feedback 2026-10-12: ESC in a nested
    // picker exited the session instead of stepping back one command
    // level -- "frodo" > config-manager > push > ESC should re-offer
    // config-manager's picker, not leave frodo): ESC from a CHILD
    // picker surfaces here as STEP_BACK, this picker re-opens, and the
    // user picks another branch. Only the ROOT picker's ESC leaves the
    // session (nothing above it).
    //
    // The Run row (user decision 2026-10-12): a stub with its OWN
    // action (conn, settings) lists that action FIRST -- "Run 'conn'
    // (its own description)" -- so bare `frodo conn --prompt` shows the
    // tree AND the action stays reachable, and ESC from the action
    // climbs here (navigation restored; the pre-Run-row behavior
    // exited the session). The row is synthetic: it dispatches by
    // re-entering the parser with NO sub-command operand, which falls
    // through to the stub's own action.
    const runRow = self._actionHandler
      ? [
          {
            value: RUN_ROW_VALUE as unknown as string,
            name: `Run '${this.name()}'${this.description() ? ` -- ${this.description().split('\n')[0]}` : ''}`,
          },
        ]
      : [];
    for (;;) {
      const choice = await escapableSelect<string>({
        message: `Choose a sub-command for '${this.name()}':`,
        choices: [
          ...runRow,
          ...candidates.map((command) => ({
            value: command.name(),
            name: command.summary()
              ? `${command.name()} -- ${command.summary()}`
              : command.name(),
          })),
        ],
      });
      if (choice === RIGHT) {
        // Unreachable (no hint), kept for the widened type.
        return this.baseParseCommand([], unknown);
      }
      if (choice === EXIT_ALL) {
        // From any depth: THROW the exit-all signal (docs/
        // INTERACTIVE-COMMANDS.md: "lands straight back at the shell")
        // -- app.ts's top-level handler ends the session cleanly.
        throw EXIT_ALL_SIGNAL;
      }
      if (choice === ESCAPE) {
        if (this.parent) {
          // One level up: re-open the PARENT's sub-command picker.
          throw STEP_BACK;
        }
        // Root picker: ESC exits as it always has.
        return this.baseParseCommand([], unknown);
      }
      if (choice === (RUN_ROW_VALUE as unknown as string)) {
        // Re-enter the parser with NO sub-command operand: the stub's
        // own action runs. The action may throw STEP_BACK (it DECLINED
        // its interactive mode -- ESC / --no-prompt / esc×2): catch and
        // LOOP, re-offering this picker (Run row first), so the bare
        // mode is one level of the navigable tree, not a dead end.
        try {
          return await this.baseParseCommand([], unknown);
        } catch (error) {
          if (error === STEP_BACK) continue;
          throw error;
        }
      }
      // Descend: the child's own dispatch may throw STEP_BACK (its
      // picker's ESC) -- catch it and LOOP, re-offering this level's
      // picker. Everything else propagates.
      try {
        return await this.baseParseCommand([choice], unknown);
      } catch (error) {
        if (error === STEP_BACK) continue;
        throw error;
      }
    }
  }
}

class FrodoStubHelp extends Help {
  private readonly helpOptionOrder: Record<string, number> = {
    help: 0,
    'help-more': 1,
    'help-all': 2,
  };

  /**
   * The command currently being rendered (set by formatHelp). The entity
   * pick annotation in optionDescription reads the pick registry off it.
   */
  private renderedCommand?: Command;

  /**
   * Custom help renderer that extends Commander output with deployment-aware
   * inline sub-sections for options and subcommands.
   *
   * If you add new default option groups or deployment scopes, update helper
   * functions (`collectOptionGroupsByScope`, `environmentVariableScopeOrder`,
   * and related mappings) rather than editing rendering loops directly.
   * @param cmd Command being rendered.
   * @param helper Commander help helper instance.
   * @returns Fully rendered help text for the command.
   */
  override formatHelp(cmd: Command, helper: Help): string {
    // optionDescription is called from inside formatHelp with no command
    // context of its own -- remember which command is being rendered so
    // the entity-pick annotation can consult that command's registry.
    this.renderedCommand = cmd;
    // Action-bearing stubs list the prompting pair even when parse never
    // ran (`frodo conn -h` help-exits without parsing options) -- see
    // registerPromptingPair's doc. Idempotent.
    if (cmd instanceof FrodoStubCommand) {
      (cmd as FrodoStubCommand).registerPromptingPair();
    }
    const termWidth = helper.padWidth(cmd, helper);
    const helpWidth = helper.helpWidth ?? 80;

    function callFormatItem(term: string, description: string) {
      return helper.formatItem(term, termWidth, description, helper);
    }

    let output = [
      `${helper.styleTitle('Usage:')} ${helper.styleUsage(helper.commandUsage(cmd))}`,
      '',
    ];

    const commandDescription = helper.commandDescription(cmd);
    if (commandDescription.length > 0) {
      output = output.concat([
        helper.boxWrap(
          helper.styleCommandDescription(commandDescription),
          helpWidth
        ),
        '',
      ]);
    }

    const argumentList = helper.visibleArguments(cmd).map((argument) => {
      return callFormatItem(
        helper.styleArgumentTerm(helper.argumentTerm(argument)),
        helper.styleArgumentDescription(helper.argumentDescription(argument))
      );
    });
    output = output.concat(
      this.formatItemList('Arguments:', argumentList, helper)
    );

    // Add deployment type indicator after Usage/Description/Arguments for single-type commands.
    const typedCmd = cmd as CommandWithTypes;
    const typeLabel = getDeploymentTypeLabel(typedCmd);
    if (typeLabel) {
      output.push(`Deployment: ${typeLabel}`, '');
    }

    // --prompt/--no-prompt per class (user decision 2026-10-12):
    // - PURE container stub: --no-prompt only (legacy help-exit;
    //   --prompt is a no-op there and is hidden). The option is NOT
    //   registered (an ancestor registration would consume the token a
    //   descendant leaf also declares), so formatHelp renders it
    //   VIRTUALLY from the shared stub wording.
    // - Action-bearing stub: both, registered (registerPromptingPair).
    //   Both are ALSO rendered virtually: at help level 1 visibleOptions()
    //   filters out everything under Runtime Options: (stub pair included),
    //   so the registered pair would vanish from -h -- the very surface
    //   that must advertise it (caught by the user on `frodo conn -h`).
    // - Live commands: both via defaultOpts, live wording; at level 1 the
    //   runtime groups stay hidden (deliberate - machinery, not contract).
    //   A stub's pair IS its contract (bare invocation behavior), hence
    //   the virtual render there and only there.
    // FrodoCommand EXTENDS FrodoStubCommand, so instanceof alone also
    // matches live leaves -- a leaf's pair comes from defaultOpts and stays
    // under the level-1 runtime filter (machinery, not contract). Only the
    // two STUB classes take the virtual render.
    const isStub =
      cmd instanceof FrodoStubCommand && !(cmd instanceof FrodoCommand);
    const isActionStub =
      isStub && (cmd as unknown as CommandInternal)._actionHandler !== null;
    const isPureStub = isStub && !isActionStub;
    const virtualOptions = isPureStub
      ? [
          // Pure stub: --no-prompt only (as before). Wording must stay in
          // sync with stubPromptPair.
          withHelpGroup(
            new Option(
              '--no-prompt',
              'Never prompt interactively (same as setting FRODO_NO_PROMPT).'
            ),
            RUNTIME_OPTIONS_HEADING,
            OptionCategory.Runtime
          ),
        ]
      : isActionStub
        ? [
            // Action stub: the pair, registered AND virtually rendered
            // (identical instances would double-list through groupItems'
            // all+visible split, so render from fresh copies; the wording
            // must stay in sync with stubPromptPair).
            ...stubPromptPair(),
          ]
        : [];
    const visibleOptions = helper.visibleOptions(cmd).filter(
      (option) =>
        !(isPureStub && option.name() === 'prompt') &&
        // The action stub's registered pair renders virtually (level-1
        // runtime filter would drop it) -- dedupe against the copies.
        !(
          isActionStub &&
          (option.name() === 'prompt' || option.name() === 'no-prompt')
        )
    );
    const optionGroups = this.groupItems(
      [...cmd.options, ...virtualOptions],
      [...visibleOptions, ...virtualOptions],
      (option) => option.helpGroupHeading ?? 'Options:'
    );
    const orderedOptionGroups = [...optionGroups.entries()].sort(
      ([leftGroup], [rightGroup]) => {
        if (leftGroup === COMMAND_OPTIONS_HEADING) {
          return -1;
        }

        if (rightGroup === COMMAND_OPTIONS_HEADING) {
          return 1;
        }

        return leftGroup.localeCompare(rightGroup, undefined, {
          sensitivity: 'base',
        });
      }
    );

    orderedOptionGroups.forEach(([group, options]) => {
      const scopedGroups = collectOptionGroupsByScope(options, typedCmd.types);
      const optionLines = scopedGroups.unscoped.map((option) => {
        return callFormatItem(
          helper.styleOptionTerm(helper.optionTerm(option)),
          helper.styleOptionDescription(helper.optionDescription(option))
        );
      });

      for (const scope of environmentVariableScopeOrder) {
        const scopedOptions = scopedGroups.scoped.get(scope);
        if (!scopedOptions || scopedOptions.length === 0) {
          continue;
        }

        const deploymentType = getDeploymentTypeForScope(scope);
        optionLines.push('');
        optionLines.push(`  (${toDeploymentOnlyLabel(deploymentType)}):`);
        optionLines.push(
          ...scopedOptions.map((option) =>
            callFormatItem(
              helper.styleOptionTerm(helper.optionTerm(option)),
              helper.styleOptionDescription(helper.optionDescription(option))
            )
          )
        );
      }

      output = output.concat(this.formatItemList(group, optionLines, helper));
    });

    if (helper.showGlobalOptions) {
      const globalOptionList = helper
        .visibleGlobalOptions(cmd)
        .map((option) => {
          return callFormatItem(
            helper.styleOptionTerm(helper.optionTerm(option)),
            helper.styleOptionDescription(helper.optionDescription(option))
          );
        });
      output = output.concat(
        this.formatItemList('Global Options:', globalOptionList, helper)
      );
    }

    // Option-requiredness rules (requireOneOf/requireAllOf) declared on
    // this command, rendered after the option lists: the declarative
    // replacement for the old "Unrecognized combination" dead-ends, so
    // help now says the rule the action body used to reveal only after
    // authenticating.
    for (const group of getOneOfGroups(cmd)) {
      const members = group.options
        .map((name) => {
          const option = cmd.options.find(
            (candidate) => candidate.attributeName() === name
          );
          return option ? option.flags : `--${name}`;
        })
        .join(group.all ? ' + ' : ' | ');
      const ruleText = group.all
        ? `all of ${members} are required together`
        : `one of ${members} is required`;
      output = output.concat(
        this.formatItemList(
          'Rule:',
          [ruleText + (group.purpose ? ` -- choose ${group.purpose}` : '')]
            .map((line) => `  ${line}`)
            .concat(''),
          helper
        )
      );
    }

    const commandGroups = this.groupItems(
      [...cmd.commands],
      [...helper.visibleCommands(cmd)],
      (sub) =>
        sub.helpGroup() ||
        // Commander's implicit help command is created lazily, too late for
        // an explicit helpGroup assignment at registration — route it to
        // Utilities here, matching the README's placement.
        (sub.name() === 'help' ? 'Utilities:' : 'Commands:')
    );
    commandGroups.forEach((commands, group) => {
      // Single-deployment-type commands stay inline with their group, marked
      // by a [Cloud-only]-style badge in their description (see
      // decorateDescriptionWithStability). The former (<Type>-only):
      // sub-sections are gone — they broke alphabetical order and mixed
      // grouping concepts.
      const commandList = commands.map((sub) => {
        return callFormatItem(
          helper.styleSubcommandTerm(helper.subcommandTerm(sub)),
          helper.styleSubcommandDescription(helper.subcommandDescription(sub))
        );
      });

      output = output.concat(this.formatItemList(group, commandList, helper));
    });

    // The bare-invocation marker (user decision 2026-10-12): PURE
    // containers (stubs without their own action) get the framework's
    // standard line -- bare invocation enters the sub-command picker.
    // Action-bearing stubs (conn, settings) are full commands of their
    // own and declare the bare behavior in their DESCRIPTION instead
    // (their -h shows no marker line).
    const isActionBearingStub =
      (cmd as unknown as CommandInternal)._actionHandler !== null &&
      !(cmd instanceof FrodoCommand);
    if (
      cmd instanceof FrodoStubCommand &&
      !(cmd instanceof FrodoCommand) &&
      !isActionBearingStub &&
      helper.visibleCommands(cmd).length > 0
    ) {
      output = output.concat([
        '',
        'Run without a sub-command to enter interactive mode.',
      ]);
    }

    return output.join('\n');
  }

  /**
   * Decorates command description with stability badges.
   * @param cmd Command being rendered.
   * @returns Possibly decorated description.
   */
  override commandDescription(cmd: Command): string {
    return withAliasNote(
      decorateDescriptionWithStability(super.commandDescription(cmd), cmd),
      cmd
    );
  }

  /**
   * Decorates subcommand description with stability badges.
   * @param cmd Subcommand being rendered.
   * @returns Possibly decorated description.
   */
  override subcommandDescription(cmd: Command): string {
    return withAliasNote(
      decorateDescriptionWithStability(super.subcommandDescription(cmd), cmd),
      cmd
    );
  }

  /**
   * Decorates argument description with stability badges.
   * @param argument Argument being rendered.
   * @returns Possibly decorated description.
   */
  override argumentDescription(argument: Argument): string {
    return decorateDescriptionWithStability(
      super.argumentDescription(argument),
      argument
    );
  }

  /**
   * Decorates option description with stability badges.
   * @param option Option being rendered.
   * @returns Possibly decorated description.
   */
  override optionDescription(option: Option): string {
    // "(prompts if missing)": option mandatory-ness deferred to the
    // resolution pass means the CLI prompts for it on an interactive
    // session -- worth saying in help, where today mandatory-ness shows
    // only as an error after the fact. Plain makeOptionMandatory has the
    // same prompt behavior (FrodoCommand defers it too), so the
    // annotation keys on the flag itself.
    const description = decorateDescriptionWithStability(
      super.optionDescription(option),
      option
    );
    // "(pick from <kind>)": the option has an entity picker registered by
    // its command family (EntityPickFamilies.ts), so an interactive session
    // offers a dropdown of the live system's entities for it.
    const pick = (
      this.renderedCommand ? getEntityPicks(this.renderedCommand) : []
    ).find((candidate) => candidate.name === option.attributeName());
    const pickSuffix = pick ? ` (pick from ${pick.kind})` : '';
    const mandatorySuffix = option.mandatory ? ' (prompts if missing)' : '';
    return `${description}${pickSuffix}${mandatorySuffix}`;
  }

  /**
   * Reorders options so help flags are always shown at the end.
   * @param options Visible options for a help section.
   * @returns Reordered options.
   */
  private orderHelpOptions(options: Option[]): Option[] {
    const indexed = options.map((option, index) => ({ option, index }));

    indexed.sort((left, right) => {
      const leftPriority = this.helpOptionOrder[left.option.name()];
      const rightPriority = this.helpOptionOrder[right.option.name()];
      const leftIsHelp = leftPriority !== undefined;
      const rightIsHelp = rightPriority !== undefined;

      if (leftIsHelp && rightIsHelp) {
        return leftPriority - rightPriority;
      }

      if (leftIsHelp) {
        return 1;
      }

      if (rightIsHelp) {
        return -1;
      }

      return left.index - right.index;
    });

    return indexed.map(({ option }) => option);
  }

  /**
   * Renders compact aliases for custom help flags.
   * @param option Option being rendered.
   * @returns Display term for the option.
   */
  override optionTerm(option: Option) {
    if (option.long === HELP_MORE_FLAG) {
      return `${HELP_MORE_SHORT_FLAG}, ${HELP_MORE_FLAG}`;
    }

    if (option.long === HELP_ALL_FLAG) {
      return `${HELP_ALL_SHORT_FLAG}, ${HELP_ALL_FLAG}`;
    }

    return super.optionTerm(option);
  }

  /**
   * Filters and orders visible options by help level.
   * @param cmd Command being rendered.
   * @returns Visible options for current help level.
   */
  override visibleOptions(cmd: Command): Option[] {
    // Base help (`-h`) intentionally hides advanced default option groups,
    // while expanded help (`-hh` / `-hhh`) shows everything. A command can
    // opt specific options out of a heading entirely (folding them into the
    // always-visible "Options:" section instead) via
    // `FrodoCommand.mergeHeadingIntoOptions()` — see `login`, whose
    // authentication options aren't "advanced", they're the whole point of
    // the command. That changes an option's `helpGroupHeading` directly, so
    // it requires no special-casing here.
    const allVisible = super.visibleOptions(cmd);

    if (getHelpLevel() >= 2) {
      return this.orderHelpOptions(allVisible);
    }

    return this.orderHelpOptions(
      allVisible.filter(
        (opt) =>
          opt.helpGroupHeading !== CONNECTION_OPTIONS_HEADING &&
          opt.helpGroupHeading !== AUTHENTICATION_OPTIONS_HEADING &&
          opt.helpGroupHeading !== RUNTIME_OPTIONS_HEADING &&
          opt.helpGroupHeading !== OUTPUT_OPTIONS_HEADING
      )
    );
  }

  /**
   * Uses visible-item ordering to keep dynamic scoped sections stable.
   * @param _unsortedItems Commander-provided original list (unused intentionally).
   * @param visibleItems Visible list after filtering.
   * @param getGroup Grouping selector.
   * @returns Group map with stable visible ordering.
   */
  override groupItems<T extends Command | Option>(
    _unsortedItems: T[],
    visibleItems: T[],
    getGroup: (item: T) => string
  ): Map<string, T[]> {
    // Seed group order from visible items so filtered and transformed sections
    // keep stable ordering with custom help rendering.
    const grouped = super.groupItems(visibleItems, visibleItems, getGroup);

    // Root command groups render in the README's table order (the help
    // grouping mirrors the docs): Commands, then Utilities, then Continuous
    // integration — NOT first-member registration order, which would put
    // Utilities first (admin registers before agent).
    if (visibleItems.length > 0 && visibleItems[0] instanceof Command) {
      const preferred = ['Commands:', 'Utilities:', 'Continuous integration:'];
      for (const heading of preferred.reverse()) {
        if (!grouped.has(heading)) {
          continue;
        }
        const items = grouped.get(heading);
        grouped.delete(heading);
        if (items) {
          const rebuilt = new Map([[heading, items], ...grouped]);
          grouped.clear();
          for (const [k, v] of rebuilt) {
            grouped.set(k, v);
          }
        }
      }
    }

    return grouped;
  }

  /**
   * Renders the subcommand term: the preferred name only. The aliases are
   * named at the end of the description (see aliasNote), so the list teaches
   * the preferred name.
   * @param cmd Subcommand.
   * @returns Display label for command list row.
   */
  subcommandTerm(cmd: Command) {
    return cmd.name();
  }

  /**
   * Renders the usage line with the preferred name only (commander appends
   * the first alias as `name|alias`).
   * @param cmd Command being rendered.
   * @returns Usage line: ancestors, name and the command's own usage.
   */
  override commandUsage(cmd: Command): string {
    const names: string[] = [];
    for (let c: Command | null = cmd; c; c = c.parent) names.unshift(c.name());
    return `${names.join(' ')} ${cmd.usage()}`;
  }
}

/**
 * Command with default options
 */
export class FrodoCommand extends FrodoStubCommand {
  /**
   * Explicit deployment types for this concrete command instance.
   */
  types: string[];

  /**
   * The command runs without a connection (its host argument is a
   * convenience, not a requirement), so the resolution pass must not
   * prompt for one: set by `runsUnconnected()`, read by
   * ResolveInteractiveInputs.
   */
  connectionArgsOptional = false;

  /**
   * Declare that this command can run with no connection at all, so the
   * resolution pass never prompts for a host (or credentials): the
   * command handles an unconnected state itself.
   */
  runsUnconnected(): this {
    this.connectionArgsOptional = true;
    return this;
  }
  /**
   * Whether this command lets the `${NAME}` placeholders of the files it reads
   * fall back to the environment variables of the process (see
   * `fillsPlaceholdersFromProcessEnvironment`). Off for every command unless it
   * is turned on.
   */
  private placeholdersFromProcessEnvironment = false;

  /**
   * Whether this command writes text or files that can name an ESV
   * placeholder (see `writesEsvPlaceholders`). It decides which help text
   * `--allow-failures` has on the command, whichever of the two calls comes
   * first.
   */
  private writesEsvPlaceholdersFlag = false;

  /**
   * Whether the library also refuses the configuration files that this
   * command pushes, not only script text (the `files` argument of
   * `writesEsvPlaceholders`). It decides what the help of the option says.
   */
  private esvPlaceholdersInFiles = false;

  /**
   * The paragraph about the guard that was added to the description, so that
   * a later call (or `multiOp()` after it) can put the right one in its place.
   */
  private esvPlaceholderParagraph = '';

  /**
   * Deferred mandatory handling (see FrodoStubCommand's implementation
   * for the verbatim-commander default): record the violation instead of
   * throwing, so the preAction resolution pass can prompt for the value
   * on an interactive session, or re-throw this exact error on a
   * non-interactive one.
   * @param option The mandatory option that is missing.
   */
  missingMandatoryOptionValue(option: Option): void {
    deferMissingMandatoryOption(this, option.flags);
  }

  /**
   * Creates a new FrodoCommand instance
   * @param name Name of the command
   * @param omits Array of default argument names and default option names that should not be added to this command
   * @param types Array of deployment types this command supports
   * @param options.local Set for a command that never calls getTokens() (e.g. `conn list`, `session delete`) — omits every default option categorized as Authentication or Connection, in addition to whatever `omits` already lists. Default arguments (host/realm/username/password) are unaffected — categories only apply to options — so still list those explicitly in `omits` if this command has no use for them either.
   */
  constructor(
    name: string,
    omits: string[] = [],
    types: string[] = DEPLOYMENT_TYPES,
    options: { local?: boolean } = {}
  ) {
    super(name);

    this.types = types;
    const commandOmits = new Set(omits);
    const supportsCloud = types.includes(constants.CLOUD_DEPLOYMENT_TYPE_KEY);
    const supportsForgeops = types.includes(
      constants.FORGEOPS_DEPLOYMENT_TYPE_KEY
    );
    const supportsClassic = types.includes(
      constants.CLASSIC_DEPLOYMENT_TYPE_KEY
    );

    // A command that never calls getTokens() has no use for any
    // Authentication or Connection option, regardless of how many more get
    // added to those categories in the future — this reads category, not
    // heading, so reorganizing display headings can never silently change
    // what a `local` command gets.
    if (options.local) {
      for (const opt of defaultOpts) {
        const category = getOptionCategory(opt);
        if (
          category === OptionCategory.Authentication ||
          category === OptionCategory.Connection
        ) {
          commandOmits.add(opt.name());
        }
      }
    }

    // The option that shows the credentials in the curl output means nothing
    // on a command that has no curl output, and a command that does not take
    // part (the MCP server is run by a client that must not be able to see
    // them) never gets it.
    if (commandOmits.has(curlirizeOption.name())) {
      commandOmits.add(curlirizeSecretsOption.name());
    }

    // Direct Configuration Control exists on Cloud only.
    if (!supportsCloud) {
      commandOmits.add(dccOption.name());
    }

    // Cloud-only commands do not need Amster private key defaults.
    if (
      types.length === 1 &&
      types[0] === constants.CLOUD_DEPLOYMENT_TYPE_KEY
    ) {
      commandOmits.add(amsterPrivateKeyPassphraseOption.name());
      commandOmits.add(amsterPrivateKeyFileOption.name());
    }

    // Service account options are only applicable for cloud-supporting commands.
    if (!supportsCloud) {
      commandOmits.add(serviceAccountIdOption.name());
      commandOmits.add(serviceAccountJwkFileOption.name());
    }

    // Login client options are applicable only when cloud, forgeops, or classic is supported.
    if (!supportsCloud && !supportsForgeops && !supportsClassic) {
      commandOmits.add(loginClientId.name());
      commandOmits.add(loginRedirectUri.name());
    }

    // register default arguments
    // This is the primary extension point for adding CLI-wide arguments.
    for (const arg of defaultArgs) {
      if (!commandOmits.has(arg.name())) this.addArgument(arg);
    }

    // register default options
    // This is the primary extension point for adding CLI-wide options.
    // The --prompt/--no-prompt pair needs special care: the STUB base
    // class registered them first (stub wording), but a live command's
    // semantics differ (--prompt opens the options editor), so the
    // singleton is REPLACED in place rather than skipped (commander
    // throws on re-registration; direct array replacement keeps the
    // parse-time lookup working). Every other option: existence-guarded
    // skip (none overlap today, the guard is for future safety).
    for (const opt of defaultOpts) {
      const existingIndex = this.options.findIndex(
        (option) =>
          option.name() === opt.name() ||
          option.flags === opt.flags ||
          // BOTH defined before comparing: undefined === undefined would
          // match EVERY short-less option (verified live -- it made the
          // replace branch clobber the array's first option).
          (opt.short !== undefined &&
            opt.short !== null &&
            option.short === opt.short)
      );
      if (commandOmits.has(opt.name())) continue;
      if (existingIndex === -1) {
        this.addOption(opt);
      } else if (
        (opt === promptOption || opt === noPromptOption) &&
        this.options[existingIndex] !== opt
      ) {
        // commander's .options is readonly-TYPED but a plain array at
        // runtime (verified: direct splice keeps the parse-time lookup
        // working).
        (this.options as Option[]).splice(existingIndex, 1, opt);
      }
    }

    this.options
      .find((option) => option.name() === 'help')
      ?.helpGroup(HELP_OPTIONS_HEADING);

    // additional help
    this.addHelpText('after', () =>
      isFullHelpRequested() ? formatEnvironmentVariables(this) : ''
    );

    // A command that always needs an area that no browser or device login
    // reaches says so, at every help level (the table is in AccessCommandAreas).
    this.addHelpText('after', (context) => {
      const note = accessFootnote(commandPathOf(context.command));
      return note ? `\n${note}` : '';
    });
  }

  /**
   * Adds and normalizes an option before registration.
   * @param option Option to add.
   * @returns This command for chaining.
   */
  override addOption(option: Option) {
    // Clone to avoid mutating shared default option instances.
    const commandOption = cloneOption(option);
    // commander compares the flags of the new option, not its alias spellings
    assertAliasesFree(this, commandOption);

    if (!commandOption.helpGroupHeading) {
      commandOption.helpGroup(COMMAND_OPTIONS_HEADING);
    }

    // a selector that is declared to refuse an empty value while the command line is parsed leaves it to the
    // check of the selectors where that check covers the command, so that one message says it (see
    // `emptySelectorParserOf`)
    if (commandOption.parseArg === refuseEmptySelector) {
      commandOption.argParser(emptySelectorParserOf(this));
    }

    return super.addOption(commandOption);
  }

  /**
   * Moves every currently-registered option under the given heading(s) into
   * the plain "Options:" section instead, for this command instance only.
   * Every other command adding the same shared default option (e.g.
   * `--browser`, `--sa-id`) keeps it under its usual heading — this
   * mutates only this instance's own cloned copies (see `addOption()`
   * above). Use it when a heading distinction that makes sense globally is
   * redundant for one specific command (e.g. `login`, where every option
   * already IS an authentication option, so a separate "Authentication
   * Options:" section adds a heading without adding information). Call
   * after every `addOption()`/default-option registration is done, since it
   * only sees options already on the command.
   * @param headings Heading(s) whose options should be reassigned.
   * @returns This command for chaining.
   */
  mergeHeadingIntoOptions(...headings: string[]) {
    for (const option of this.options) {
      if (headings.includes(option.helpGroupHeading)) {
        option.helpGroup(COMMAND_OPTIONS_HEADING);
      }
    }
    return this;
  }

  /**
   * Words one shared default option (for example `--no-open`) for this command
   * and lists it in the plain "Options:" section of the short help, where the
   * command's own options are. The option keeps its parsing and its effect
   * (the shared `stateMap` entry still applies); only its description and its
   * heading change, on this instance's own clone (see `addOption()`).
   * @param flag Long flag of the option, for example `--no-open`.
   * @param description What the option does on this command.
   * @returns This command for chaining.
   */
  describeDefaultOption(flag: string, description: string) {
    const option = this.options.find((candidate) => candidate.long === flag);
    if (option) {
      option.description = description;
      option.helpGroup(COMMAND_OPTIONS_HEADING);
    }
    return this;
  }

  /**
   * Adds a cloned argument to avoid mutating shared definitions.
   * @param argument Argument to add.
   * @returns This command for chaining.
   */
  override addArgument(argument: Argument) {
    // Clone to avoid mutating shared default argument instances.
    return super.addArgument(cloneArgument(argument));
  }

  /**
   * Used by env var include predicates to detect whether a default argument
   * is currently present on this command.
   * @param argumentName Argument name to test.
   * @returns True when argument is present.
   */
  hasDefaultArgument(argumentName: string) {
    return this.registeredArguments.some(
      (argument) => argument.name() === argumentName
    );
  }

  /**
   * Used by env var include predicates to detect whether a default option
   * is currently present on this command.
   * @param optionName Option attribute/name to test.
   * @returns True when option is present.
   */
  hasDefaultOption(optionName: string) {
    return this.options.some(
      (option) =>
        option.attributeName() === optionName || option.name() === optionName
    );
  }

  /**
   * Marks the command as performing several operations (the items of a bulk,
   * the steps of an "all" command, a loop over the items of a kind) and adds
   * the shared `--allow-failures` option (decision record 0040). A command never
   * declares that option itself, so its flag and help text exist once.
   *
   * The action passes `options.allowFailures` to its ops function, which runs
   * its operations through `OperationRun` (src/utils/OperationRun.ts): that runs
   * them all, prints one summary and answers whether the command succeeded.
   * @returns This command for chaining.
   */
  multiOp(): this {
    if (!this.hasDefaultOption('allowFailures')) {
      this.addOption(new Option(ALLOW_FAILURES_OPTION, ALLOW_FAILURES_HELP));
      // a command that already writes ESV placeholders now has several items: its texts say so
      if (this.writesEsvPlaceholdersFlag) this.applyEsvPlaceholderTexts();
    }
    return this;
  }

  /**
   * Marks the command as one that can write text or files that name an ESV
   * placeholder (a script text: an AM script, a custom node script, or
   * anything that holds them; a configuration file that a push writes) and
   * adds the shared `--allow-unresolved-esv` option (core 0030). frodo-lib
   * refuses such a script text or file when it names an ESV placeholder for an
   * ESV that the tenant does not hold, because it can stop AM from starting;
   * the option lets a person write it anyway. It is not `--allow-failures`,
   * which only changes the exit code: on a command that has both, the help of
   * `--allow-failures` says so. A command never declares the option itself, so
   * its flag exists once, and `handleDefaultArgsAndOpts` is the one place that
   * sets the library's switch from it. A refused script or file is a failed
   * item of the run (record 0040), so a command that writes several of them is
   * also a `multiOp()` command; the order of the two calls does not matter.
   *
   * The help says what the library does on this command, and no more: a
   * command that reaches the guard of script text only says script text, and
   * a command that pushes a file set (`files: true`) says script text or
   * configuration file. A command that pushes one object has no
   * `--allow-failures`, so its help does not speak of other items (the texts
   * are `esvPlaceholderTexts` in `src/utils/operation/UnresolvedEsvOption.ts`).
   *
   * A command that reaches the guard on some of its paths only (`config push
   * all-static`, `config push oauth2-agents`) keeps the words of its class and
   * says which paths it does not check in a sentence of its own description,
   * before this paragraph.
   *
   * The paragraph about the guard is added once, as the last paragraph of the
   * description. The text the command had stays the one line of the list of
   * its group (`summary()` wins over the description there) and the first line
   * of the description, which the menus of a group show.
   *
   * `test/unit/UnresolvedEsvOption.test.js` lists every command that can
   * reach the guard and every `config push` command, and fails for one that
   * lacks this call and has no reason named there, and for one whose help says
   * more than the library does.
   * @param coverage `files: true` on a command that pushes the files of a file
   *   set, whose configuration objects the library also refuses; leave it out
   *   on a command whose library calls refuse script text only. Anything else
   *   (`null`, `{ files: 'yes' }`, `true`) is ignored and gives the words of
   *   script text only: a help that says less than the library does is never
   *   untrue.
   * @returns This command for chaining.
   */
  writesEsvPlaceholders(coverage: { files?: boolean } = {}): this {
    this.writesEsvPlaceholdersFlag = true;
    this.esvPlaceholdersInFiles = coverage?.files === true;
    if (!this.hasDefaultOption(ALLOW_UNRESOLVED_ESV_ATTRIBUTE)) {
      this.addOption(unresolvedEsvOption(this.esvPlaceholderCoverage()));
    }
    this.applyEsvPlaceholderTexts();
    return this;
  }

  /**
   * What the library guard covers on this command and whether it runs several
   * items, which decide the help of the override.
   * @returns the class of this command
   */
  private esvPlaceholderCoverage(): { files: boolean; items: boolean } {
    return {
      files: this.esvPlaceholdersInFiles,
      items: this.hasDefaultOption('allowFailures'),
    };
  }

  /**
   * Puts the help of the override, the sentence of `--allow-failures` and the
   * last paragraph of the description in agreement with the class of this
   * command. Called by `writesEsvPlaceholders` and by `multiOp`, so that the
   * order of the two does not matter.
   */
  private applyEsvPlaceholderTexts(): void {
    const coverage = this.esvPlaceholderCoverage();
    const texts = esvPlaceholderTexts(coverage);
    for (const option of this.options) {
      if (option.attributeName() === ALLOW_UNRESOLVED_ESV_ATTRIBUTE) {
        option.description = texts.optionHelp;
      } else if (option.attributeName() === 'allowFailures') {
        option.description = allowFailuresHelpWithEsv(coverage);
      }
    }
    let described = this.description();
    if (
      this.esvPlaceholderParagraph &&
      described.endsWith(this.esvPlaceholderParagraph)
    ) {
      described = described
        .slice(0, described.length - this.esvPlaceholderParagraph.length)
        .replace(/\n\n$/, '');
    }
    this.esvPlaceholderParagraph = texts.paragraph;
    if (described) {
      if (!this.summary()) this.summary(described);
      this.description(`${described}\n\n${texts.paragraph}`);
    } else {
      this.description(texts.paragraph);
    }
  }

  /**
   * Lets the `${NAME}` placeholders of the files this command pushes be filled
   * from the environment variables of the process when `-E/--env` and
   * `--env-file` hold no value for the name (frodo-lib#1109: the switch of the
   * library's state is off unless a command turns it on). Used for the
   * config push commands, where a pipeline hands its values over as
   * environment variables. No other command reads the process environment for a
   * placeholder: a file that names a variable copies the value of that variable
   * into whatever it is pushed to, so it is a decision per command family. The
   * export direction of the library never reads the process environment.
   * @returns This command for chaining.
   */
  fillsPlaceholdersFromProcessEnvironment(): this {
    this.placeholdersFromProcessEnvironment = true;
    return this;
  }

  /**
   * Whether this command fills placeholders from the process environment (see
   * `fillsPlaceholdersFromProcessEnvironment`).
   * @returns true if the command turns the library's switch on
   */
  readsProcessEnvironmentForPlaceholders(): boolean {
    return this.placeholdersFromProcessEnvironment;
  }

  /**
   * Declares that the command uses its realm positional and reads "no realm"
   * as "every realm" (the `config-manager` commands that loop over realms, and
   * the commands of `frodo security` that scan realms).
   * The post-auth realm picker then offers an `All realms` row first and makes
   * it the default, the command preview prints no realm token for the default,
   * and the command passes `realmOfRun(command, realm)` (not the stale `realm`
   * parameter) to its operation after login. A `config-manager` command that
   * does not declare it ignores the realm and gets no realm picker. The realm is
   * a name or a path of names, never a path of the file system: a command that
   * declares this refuses any other realm (`..`, `a\b`) with exit code 1, before
   * it prompts or logs in, also when the realm comes from FRODO_REALM.
   * See src/utils/interactive/RealmUse.ts.
   * @param use.tenantWide the command also covers configuration of the tenant that no realm limits (`pull all`); the picker says so. Default: false
   * @returns This command for chaining.
   */
  usesRealm(use: { tenantWide?: boolean } = {}): this {
    declareRealmUse(this, { tenantWide: use.tenantWide === true });
    return this;
  }

  /**
   * Declares that the command's realm matters only when an option is set (the
   * realm limits `frodo config export` with `-r`, `--realm-only`, and changes
   * nothing without it), so the post-auth realm picker may open only then. The
   * picker is the ordinary one and keeps every other condition (records 0001
   * and 0047): it opens for a command line that was incomplete, never for a
   * complete one. Call it after the option is added.
   * See src/utils/interactive/RealmUse.ts.
   * @param option The attribute name of the option, for example `realmOnly` for `-r, --realm-only`.
   * @returns This command for chaining.
   */
  realmPickerOnlyWith(option: string): this {
    if (!this.options.some((o) => o.attributeName() === option)) {
      throw new Error(
        `${this.name()}: realmPickerOnlyWith('${option}') names an option the command does not have (add the option first)`
      );
    }
    declareRealmPickerOnlyWith(this, option);
    return this;
  }

  /**
   * Applies shared default argument/option handlers to runtime state and then
   * invokes command-specific handler logic.
   * @param args Commander action arguments where trailing values are options and command.
   * @returns Promise from command action flow.
   */

  handleDefaultArgsAndOpts(...args: any) {
    const command = args.pop();
    const options = args.pop();
    // When the resolution pass wrote the connection into the state already (it
    // does so before it logs in for a picker, record 0044), the action must not
    // write it again: the login has replaced the alias of the host by the
    // tenant's URL and the sentinel realm by the deployment's realm, the
    // credentials of the profile are in the state, and putting the typed values
    // back would break the login the command is about to use. Only the options
    // are applied again, for the ones a later step of the pass committed.
    const writtenByPass = passStateApplied();

    // handle arguments first
    for (const [i, v] of writtenByPass ? [] : command.args.entries()) {
      // commander refuses an extra argument before anything runs
      if (!command._args[i]) break;
      const arg = command._args[i].name();
      // handle only default arguments
      if (Object.keys(stateMap).includes(arg)) {
        debugMessage(
          `FrodoCommand.handleDefaultArgsAndOpts: Handling default argument '${arg}'.`
        );

        const handler: any = stateMap[arg];
        handler(v);
      } else {
        debugMessage(
          `FrodoCommand.handleDefaultArgsAndOpts: Ignoring non-default argument '${arg}'.`
        );
      }
    }

    // handle options
    for (const [k, v] of Object.entries(options).sort(([k1], [k2]) => {
      if (k1 === envFileOption.attributeName()) return -1;
      if (k2 === envFileOption.attributeName()) return 1;
      if (k1 === envOption.attributeName()) return -1;
      if (k2 === envOption.attributeName()) return 1;
      return 0;
    })) {
      // `--flush-cache` empties the cache once; the pass did it already
      if (writtenByPass && k === flushCacheOption.attributeName()) continue;
      // handle only default options
      if (Object.keys(stateMap).includes(k)) {
        debugMessage(
          `FrodoCommand.handleDefaultArgsAndOpts: Handling default option '${k}'.`
        );

        const handler: any = stateMap[k];
        handler(v, options);
      } else {
        debugMessage(
          `FrodoCommand.handleDefaultArgsAndOpts: Ignoring non-default option '${k}'.`
        );
      }
    }

    // The library reads the environment variables of the process for a
    // placeholder only when its state says so: the config push commands
    // say so, no other command does. The answer is set on every call, so that a
    // command never inherits the switch of another one that ran before it in
    // the same process (tests do that).
    state.setUseProcessEnvironmentForPlaceholders(
      command.readsProcessEnvironmentForPlaceholders?.() === true
    );

    // Set on every call too: a run without --dcc never inherits it from one
    // that ran before it in the same process.
    state.setDirectConfigurationControl?.(
      options[dccOption.attributeName()] === true
    );

    // With prompting turned off nobody is to be asked, so a call that needs
    // more rights does not go on to a user login, which may ask for a code
    // (see keepToTheSignIn in AuthenticateOps for a library without the
    // switch). Set on every call, like the switch above.
    (
      state as unknown as {
        setAllowUserLoginEscalation?: (allow: boolean) => void;
      }
    ).setAllowUserLoginEscalation?.(!promptingOptedOut());

    // The library refuses a script text, and on the commands that push a file
    // set a configuration file, that names an ESV placeholder for an ESV that
    // the tenant does not hold (core 0030). `--allow-unresolved-esv` is the
    // only way to switch that off, here and for the MCP server (whose
    // request-scoped instances take it from this state). It is set on every
    // call, so that a command never inherits the switch of another one that ran
    // before it in the same process, and never from anything but the option:
    // not from the environment, a profile or a saved default.
    state.setAllowUnresolvedEsvPlaceholders(
      options?.[ALLOW_UNRESOLVED_ESV_ATTRIBUTE] === true
    );
    // `--allow-local-master-key` is for one command, which turns the switch on
    // after its question (allowCredentialStorage): never inherited from a
    // command that ran before in the same process.
    state.setAllowLocalMasterKey(false);

    // FRODO_CURLIRIZE_SECRETS does what --curlirize-secrets does, for the
    // commands that have the option. Only the library setting changes: nothing
    // is saved, and a value other than 1, true, yes or on leaves it off.
    if (
      command.hasDefaultOption?.(curlirizeSecretsOption.attributeName()) &&
      isTruthyOptInValue(process.env.FRODO_CURLIRIZE_SECRETS)
    ) {
      state.setCurlirizeSecrets(true);
    }

    // fail fast if an incompatible deployment type option (-m or --type) was
    // provided. After the pass wrote the connection (and logged in), the type is
    // known from the login, and getTokens() refuses a type the command does not
    // support with the library's own error.
    if (
      !writtenByPass &&
      state.getDeploymentType() &&
      !this.types.includes(state.getDeploymentType())
    ) {
      throw new FrodoError(
        `Command does not support deployment type '${state.getDeploymentType()}'`
      );
    }

    // Deliberately no fail-fast check here for --browser/--device without an
    // explicit --type: this runs synchronously, before any connection
    // profile can be consulted, so it can't tell "genuinely unknown" apart
    // from "resolvable from a saved profile for this host" — the exact case
    // a bare `frodo login <alias> --browser` needs to work without a
    // redundant --type. getTokensInteractive() (frodo-lib) resolves
    // deploymentType itself when one isn't already known: the saved profile
    // for the host (alias or URL), then the anonymous probe, and it throws
    // its own clear error if both come up empty.
  }
}
