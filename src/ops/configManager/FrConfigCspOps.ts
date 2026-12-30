import { readFile } from 'fs/promises';
import { frodo } from '@rockcarver/frodo-lib';
import { printError } from '../../utils/terminal/Console';
import { pullToFolder, pushFromFolder } from '../FileSetRuns';

/**
 * The content security policies of a Cloud tenant: pull and push.
 *
 * Both are the library's file-set functions (`pullCspConfig`, `pushCspConfig`), run through `pullToFolder` and
 * `pushFromFolder` of `src/ops/FileSetRuns.ts`, as the other types are
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/core/0028-the-library-turns-configuration-into-file-sets-through-the-types-own-read-and-write.md,
 * the library turns configuration into file sets). The two functions stay as thin functions of this file, with the
 * names and the arguments that the two commands and the steps of `pull all`, `pull all-static` and `push all-static`
 * call, because two inputs are the command line's and not the library's: the file of overrides of a pull is read here
 * (the library takes the object that it holds), and the name of one policy of a push is checked here, before the login's
 * work is begun, with the words that the command has always used.
 */

/** What the two policies are called. */
const POLICIES = ['enforced', 'report-only'] as const;
type PolicyName = (typeof POLICIES)[number];

/**
 * Export the content security policy in fr-config manager format: the file `csp/csp.json` with the enforced and the
 * report-only policy.
 * @param {string} file optional JSON file of overrides, merged over the two policies by the library after it has escaped what the tenant answered
 * @returns {Promise<boolean>} true if successful, false otherwise: a policy that cannot be read, an override file that is not there, is not JSON or is not a JSON object, or a file that cannot be written. Nothing is requested when the override file cannot be used.
 */
export async function configManagerExportCsp(
  file: string = null
): Promise<boolean> {
  let overrides: Record<string, unknown> | undefined;
  if (file) {
    try {
      overrides = JSON.parse(await readFile(file, { encoding: 'utf8' }));
    } catch (error) {
      // nothing is asked of the tenant for a file that cannot be used
      printError(error);
      return false;
    }
  }
  return pullToFolder(
    () => frodo.cloud.env.pullCspConfig(overrides),
    'content security policy'
  );
}

/**
 * Import the content security policy in fr-config manager format.
 * The enforced and the report-only policy are two operations of one run: a policy that cannot be written is printed and
 * named in one summary, and the other policy is still written. A file that cannot be used and a name that is neither
 * policy end the command whatever `--allow-failures` says.
 * @param {string} name optional csp name to import
 * @param {boolean} allowFailures true to report a policy that could not be updated but still succeed. Default: false
 * @returns {Promise<boolean>} true if successful, false otherwise
 */
export async function configManagerImportCsp(
  name?: string,
  allowFailures: boolean = false
): Promise<boolean> {
  if (name && !POLICIES.includes(name as PolicyName)) {
    printError(
      new Error(
        `Invalid CSP name '${name}'. Valid values are 'enforced' or 'report-only'.`
      )
    );
    return false;
  }
  return pushFromFolder(
    async (reader) => {
      const outcomes = await frodo.cloud.env.pushCspConfig(
        reader,
        name as PolicyName
      );
      // an outcome that is not a policy is the file that could not be used (it is not there, it is not JSON, it does
      // not hold a JSON object): there is no policy to count then, and the command fails whatever `--allow-failures`
      // says, as a name that is neither policy does
      const unusable = outcomes.find(
        ({ id, error }) => error && !POLICIES.includes(id as PolicyName)
      );
      if (unusable) throw unusable.error;
      return outcomes;
    },
    'content security policy',
    { unit: 'policy', allowFailures: allowFailures && !name }
  );
}
