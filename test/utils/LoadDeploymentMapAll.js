import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configOfStub } from './SupportedConfigTypes.js';

const sourceFile = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/ops/configManager/FrConfigAllOps.ts'
);

/**
 * Loads `deploymentMapAll` (the types that `config pull all` pulls, per
 * deployment type) without a library: every module that the file imports is
 * replaced by spies, because the real ones pull in all of frodo-lib, whose
 * bundled ESM cannot load under jest's ESM runtime. What a test reads is the
 * table, not what the steps do.
 * @param {object} jest the `jest` object of the calling test file
 * @returns {Promise<Record<string, { name: string }[]>>} the table
 */
export async function loadDeploymentMapAll(jest) {
  jest.unstable_mockModule('@rockcarver/frodo-lib', () => ({
    frodo: {
      config: configOfStub,
      utils: {
        getWorkingDirectory: () => '/work',
        constants: {
          CLASSIC_DEPLOYMENT_TYPE_KEY: 'classic',
          CLOUD_DEPLOYMENT_TYPE_KEY: 'cloud',
          FORGEOPS_DEPLOYMENT_TYPE_KEY: 'forgeops',
        },
      },
    },
    state: { getDeploymentType: () => 'cloud' },
  }));
  const imports = [
    ...fs
      .readFileSync(sourceFile, 'utf8')
      .matchAll(/import \{([^}]+)\} from '(\.[^']+)';/g),
  ];
  for (const [, names, from] of imports) {
    // the run tracker is real
    if (from.endsWith('/utils/OperationRun')) continue;
    const exports = {};
    for (const name of names.split(',').map((n) => n.trim())) {
      exports[name] = jest.fn(async () => true);
    }
    if (from.endsWith('/utils/terminal/Console')) {
      exports.printMessage = jest.fn();
      // the reset phase of the runner writes the class of a failed writer to the debug output
      exports.debugMessage = jest.fn();
    }
    jest.unstable_mockModule(
      path.resolve(path.dirname(sourceFile), from),
      () => exports
    );
  }
  return (await import('../../src/ops/configManager/FrConfigAllOps.ts'))
    .deploymentMapAll;
}
