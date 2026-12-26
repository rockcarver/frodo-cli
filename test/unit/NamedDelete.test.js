import { describe, expect, it, beforeAll } from '@jest/globals';
import { refuseForgivenessOfNamedDelete } from '../../src/utils/operation/NamedDelete.ts';
import { fullName, loadLeafCommands } from '../utils/CommandExamples.js';

/**
 * A delete that names one object is not done when the object is not deleted,
 * whatever `--allow-failures` says (record 0074). The rule is applied in one
 * place to every command of the tree, so it is checked against every delete,
 * prune and teardown that accepts the option: a new one is covered as soon as
 * it is registered. What the commands do against a tenant is in
 * ExitCodeRuleFakeTenant.test.js.
 */

let deletes;

beforeAll(async () => {
  const leaves = await loadLeafCommands();
  deletes = leaves.filter(
    (leaf) =>
      /(delete|prune|teardown)$/.test(fullName(leaf)) &&
      leaf.options.some((option) => option.long === '--allow-failures')
  );
}, 60000);

/** The options that name the one object of a command. */
const selectors = (leaf) =>
  leaf.options.filter(
    (option) => option.short === '-i' || option.short === '-n'
  );

/** Runs the rule over these option values and says what is left of the option. */
function after(leaf, values) {
  const before = { ...leaf.opts() };
  for (const [name, value] of Object.entries(values)) {
    leaf.setOptionValue(name, value);
  }
  refuseForgivenessOfNamedDelete(leaf);
  const forgiven = leaf.getOptionValue('allowFailures');
  for (const name of Object.keys(values)) {
    leaf.setOptionValue(name, before[name]);
  }
  return forgiven;
}

describe('--allow-failures of a delete', () => {
  it('finds the delete commands', () => {
    // a scan that finds nothing would pass for the wrong reason
    expect(deletes.length).toBeGreaterThan(30);
  });

  it('is off when one object is named', () => {
    const forgiven = deletes.flatMap((leaf) =>
      selectors(leaf)
        .filter(
          (option) =>
            after(leaf, {
              [option.attributeName()]: 'zzz',
              allowFailures: true,
            }) !== false
        )
        .map((option) => `${fullName(leaf)} ${option.flags}`)
    );
    expect(forgiven).toEqual([]);
  });

  it('stays for a delete of many', () => {
    const lost = deletes
      .filter((leaf) => leaf.options.some((option) => option.long === '--all'))
      .filter(
        (leaf) => after(leaf, { all: true, allowFailures: true }) !== true
      )
      .map(fullName);
    expect(lost).toEqual([]);
  });

  it('stays for a delete of many that names what to go through', () => {
    // `secretstore mapping delete -i <store> -a` deletes every mapping of one store
    const leaf = deletes.find(
      (command) =>
        fullName(command) === 'frodo secretstore mapping delete'
    );
    expect(
      after(leaf, { secretstoreId: 'zzz', all: true, allowFailures: true })
    ).toBe(true);
  });
});
