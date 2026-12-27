import {
  BUILT_IN_PRESETS,
  PRESET_KIND,
  PRESET_OBJECT_TYPES,
  PRESET_SCHEMA,
  PRESET_SETTINGS_TYPES,
  PRESET_TYPE_NAMES,
  PRESET_VALUE_TYPES,
} from './ConfigDeletePreset';
import { PRESET_MATCHED_BY } from './ConfigDeletePresetObjects';

/**
 * The JSON Schema of a preset file, for editors to complete one. It is built from the same type tables that the check
 * of a preset reads, and the file `schemas/config-preset.schema.json` holds it: a test fails when they differ. The
 * schema helps to write a file; the check of `frodo config preset check` and of a run is the one that decides.
 */

/** Where the schema file is published, for the `$schema` member of a preset. */
export const PRESET_SCHEMA_URL =
  'https://github.com/rockcarver/frodo-cli/raw/main/schemas/config-preset.schema.json';

const names = {
  type: 'array',
  items: { type: 'string', minLength: 1 },
};

/** A list of the names of the objects of each of the types. */
const objectsOf = (types: readonly string[]) =>
  Object.fromEntries(
    types.map((type) => [
      type,
      {
        ...names,
        description: `Names or patterns of ${type}, matched by ${PRESET_MATCHED_BY[type]}. * is the only wildcard.`,
      },
    ])
  );

const valuesOf = (types: readonly string[]) =>
  Object.fromEntries(
    types.map((type) => [
      type,
      {
        ...names,
        description: `Key paths of ${type} whose value of the tenant a reset keeps (dot separated, \\. for a dot in a key).${type === 'cors' ? ' Only urlPatterns and initParams.<name>.' : ''}`,
      },
    ])
  );

const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  additionalProperties: false,
  properties,
});

/**
 * The JSON Schema of a preset file.
 * @returns {object} the schema
 */
export function presetJsonSchema(): Record<string, unknown> {
  const objectTypes = [
    ...PRESET_OBJECT_TYPES.realm,
    ...PRESET_OBJECT_TYPES.tenant,
  ];
  const realmValueTypes = PRESET_VALUE_TYPES.filter((type) =>
    PRESET_SETTINGS_TYPES.realm.includes(type)
  );
  const byRealm = (properties: Record<string, unknown>) => ({
    type: 'object',
    additionalProperties: object(properties),
    description: 'By realm name: added to the entries of every realm.',
  });
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: PRESET_SCHEMA_URL,
    title: 'Preset of frodo config delete and config reset',
    ...object({
      $schema: { type: 'string' },
      kind: { const: PRESET_KIND },
      schema: { const: PRESET_SCHEMA },
      title: { type: 'string' },
      extends: {
        enum: [...BUILT_IN_PRESETS],
        description:
          'The built-in preset that this one is put on. Default: standard.',
      },
      include: {
        type: 'array',
        items: {
          enum: PRESET_TYPE_NAMES.filter((type) => type !== 'secrets'),
        },
        description: 'Types that the run includes, as --include does.',
      },
      exclude: {
        type: 'array',
        items: { enum: [...PRESET_TYPE_NAMES] },
        description: 'Types that the run leaves alone.',
      },
      keep: object({
        objects: object(objectsOf(objectTypes)),
        values: object(valuesOf(PRESET_VALUE_TYPES)),
        realms: byRealm({
          objects: object(objectsOf(PRESET_OBJECT_TYPES.realm)),
          values: object(valuesOf(realmValueTypes)),
        }),
      }),
      require: object({
        ...objectsOf(objectTypes),
        realms: byRealm(objectsOf(PRESET_OBJECT_TYPES.realm)),
      }),
    }),
    required: ['kind', 'schema'],
  };
}
