import {
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { frodo, FrodoError } from '@rockcarver/frodo-lib';

/**
 * The built-in internal roles of an old export (src/utils/OperationRun.ts, src/utils/operation/ImportItems.ts).
 *
 * frodo-lib keeps the seven roles that IDM defines when it first starts apart from the other
 * internal roles, and refuses to import one. An export made before that holds them, and the
 * library reports each as a failed item. The commands that import such a file do not count them as
 * failures: they print one note and go on with what is left.
 *
 * The first block provokes the real refusal of the installed library (it is raised before any
 * request is sent, so no tenant is needed). A release that words the refusal differently, or wraps
 * it differently, fails there, at the pin, and not in a customer's import.
 */

const printError = jest.fn();
const printMessage = jest.fn();
jest.unstable_mockModule('../../src/utils/terminal/Console', () => ({
  printError,
  printMessage,
}));

const { importItemsOfFile } = await import('../../src/utils/operation/ImportItems.ts');
const { OperationRun, printSkippedBuiltInRoles, withoutBuiltInRoleRefusals } =
  await import('../../src/utils/OperationRun.ts');

const BUILT_IN = [
  'openidm-admin',
  'openidm-authorized',
  'openidm-cert',
  'openidm-prometheus',
  'openidm-reg',
  'openidm-tasks-manager',
  'platform-provisioning',
];

/** The import file of an old export: the built-in roles, as an export that was made before the library kept them apart. */
function oldExport(ids) {
  return {
    internalRole: Object.fromEntries(
      ids.map((id) => [id, { _id: id, name: id, privileges: [] }])
    ),
  };
}

/** What the library reports for a built-in role: the item that names it, and the refusal inside. */
function refusedItem(id) {
  return new FrodoError(
    `Error updating internal role ${id}`,
    new Error(
      `Internal role '${id}' is an internal system role. Use the internal system role functions for this role.`
    )
  );
}

/** What the library reports for a role that failed for another reason. */
function failedItem(id) {
  return new FrodoError(
    `Error updating internal role ${id}`,
    new Error('Request failed with status code 502')
  );
}

/** The error that `importInternalRoles` throws when it tried every role and some failed. */
function combined(items) {
  return new FrodoError('Error importing internal roles', items);
}

/** The error that a full import of frodo-lib before 5.0.0-66 reports for the section of the internal roles. */
function section(items) {
  return new FrodoError('Error Importing Internal Roles', combined(items));
}

/** What a full import of frodo-lib 5.0.0-66 reports for ONE role: an item of its own, with the refusal or the failure inside. */
function ownItem(item, id) {
  return new FrodoError(`Error importing internal role ${id}`, item);
}

const printed = () => printMessage.mock.calls.map(([text]) => text).join('\n');

beforeEach(() => {
  printError.mockClear();
  printMessage.mockClear();
});

describe('the refusal of the installed frodo-lib, as it is raised', () => {
  it('is what a bulk import of built-in roles throws, and every refusal is recognised', async () => {
    const error = await frodo.role
      .importInternalRoles(oldExport(BUILT_IN))
      .then(
        () => undefined,
        (e) => e
      );
    expect(error).toBeInstanceOf(FrodoError);

    const { refused, remaining } = withoutBuiltInRoleRefusals(error);

    expect(refused).toEqual(BUILT_IN);
    expect(remaining).toBeUndefined();
  });

  it('names the role as the library lists it, whatever the case of the key in the file', async () => {
    const error = await frodo.role
      .importInternalRoles(oldExport(['OpenIDM-Admin']))
      .then(
        () => undefined,
        (e) => e
      );

    expect(withoutBuiltInRoleRefusals(error).refused).toEqual(['openidm-admin']);
  });

  it('is what a full import reports for the internal roles: one item for each refused role', async () => {
    frodo.state.setDeploymentType('cloud');
    const reported = [];
    await frodo.config.importFullConfiguration(
      { global: oldExport(BUILT_IN), realm: {} },
      {
        reUuidJourneys: false,
        reUuidCustomNodes: false,
        reUuidScripts: false,
        cleanServices: false,
        includeDefault: false,
        includeActiveValues: false,
        onlyCustom: false,
        includeStatic: true,
        includeDynamic: true,
        source: '',
      },
      (error) => {
        if (error) reported.push(error);
      }
    );

    // frodo-lib 5.0.0-66 calls the result callback once for each role, not once for the section
    expect(reported).toHaveLength(BUILT_IN.length);
    expect(reported.map((error) => error.message)).toEqual(
      BUILT_IN.map((id) => `Error importing internal role ${id}`)
    );
    // each one holds exactly one refusal, and nothing else
    reported.forEach((error, index) => {
      const { refused, remaining } = withoutBuiltInRoleRefusals(error);
      expect(refused).toEqual([BUILT_IN[index]]);
      expect(remaining).toBeUndefined();
    });
  });
});

describe('withoutBuiltInRoleRefusals', () => {
  it('leaves an error that holds no refusal as it is, the very same object', () => {
    const error = combined([failedItem('role-a'), failedItem('role-b')]);

    const { refused, remaining } = withoutBuiltInRoleRefusals(error);

    expect(refused).toEqual([]);
    expect(remaining).toBe(error);
  });

  it('takes the refusals out and keeps what really failed, in the order it came', () => {
    const error = section([
      refusedItem('openidm-admin'),
      failedItem('role-a'),
      refusedItem('platform-provisioning'),
      failedItem('role-b'),
    ]);

    const { refused, remaining } = withoutBuiltInRoleRefusals(error);

    expect(refused).toEqual(['openidm-admin', 'platform-provisioning']);
    const text = remaining.getCombinedMessage();
    expect(text).toContain('Error updating internal role role-a');
    expect(text).toContain('Error updating internal role role-b');
    expect(text).not.toContain('internal system role');
    expect(text).not.toContain('openidm-admin');
    // the wrappers are the library's own class, so the error prints and is told apart as before
    expect(remaining).toBeInstanceOf(FrodoError);
    expect(remaining.message).toBe('Error Importing Internal Roles');
    // the error that was given is not changed
    expect(error.getCombinedMessage()).toContain('openidm-admin');
  });

  it('does not report the reason of a refusal as the cause of what is left', () => {
    const { remaining } = withoutBuiltInRoleRefusals(
      combined([refusedItem('openidm-admin'), failedItem('role-a')])
    );

    // the first nested error of the pruned error is the real failure, so the summary names its cause
    expect(remaining.originalErrors).toHaveLength(1);
    expect(remaining.originalErrors[0].originalErrors[0].message).toBe(
      'Request failed with status code 502'
    );
  });

  it('keeps the error code of every wrapper that it rebuilds, and gives none to one that had none', () => {
    const withCode = new FrodoError(
      'Error Importing Internal Roles',
      new FrodoError(
        'Error importing internal roles',
        [refusedItem('openidm-admin'), failedItem('role-a')],
        'INSUFFICIENT_SCOPE'
      ),
      'INSUFFICIENT_SCOPE'
    );
    const withoutCode = section([refusedItem('openidm-cert'), failedItem('role-a')]);

    const kept = withoutBuiltInRoleRefusals(withCode).remaining;
    const none = withoutBuiltInRoleRefusals(withoutCode).remaining;

    expect(kept.code).toBe('INSUFFICIENT_SCOPE');
    expect(kept.originalErrors[0].code).toBe('INSUFFICIENT_SCOPE');
    expect(none.code).toBeUndefined();
    expect(none.originalErrors[0].code).toBeUndefined();
  });

  it('keeps what it does not touch: a failed item is the very same object', () => {
    const failed = failedItem('role-a');

    const { remaining } = withoutBuiltInRoleRefusals(
      combined([refusedItem('openidm-admin'), failed])
    );

    expect(remaining.originalErrors).toEqual([failed]);
    expect(remaining.originalErrors[0]).toBe(failed);
  });

  it('drops an error that wraps nothing but refusals, at every depth', () => {
    const { refused, remaining } = withoutBuiltInRoleRefusals(
      section([refusedItem('openidm-cert'), refusedItem('openidm-reg')])
    );

    expect(refused).toEqual(['openidm-cert', 'openidm-reg']);
    expect(remaining).toBeUndefined();
  });

  it('is not fooled by words that only look like the refusal', () => {
    const lookalikes = [
      new Error('The role is an internal system role'),
      new Error(
        "Internal role 'openidm-admin' is an internal system role. Use the internal system role functions for this role. And more."
      ),
      new Error(
        "Failed. Internal role 'openidm-admin' is an internal system role. Use the internal system role functions for this role."
      ),
      new Error('Internal role  is an internal system role.'),
    ];
    for (const lookalike of lookalikes) {
      const error = combined([
        new FrodoError('Error updating internal role x', lookalike),
      ]);
      const { refused, remaining } = withoutBuiltInRoleRefusals(error);
      expect(refused).toEqual([]);
      expect(remaining).toBe(error);
    }
  });

  it('does not take an error that wraps another one for the refusal, even if its own words are the same', () => {
    const wrapper = new FrodoError(
      "Internal role 'openidm-admin' is an internal system role. Use the internal system role functions for this role.",
      new Error('something else')
    );

    const { refused, remaining } = withoutBuiltInRoleRefusals(wrapper);

    expect(refused).toEqual([]);
    expect(remaining).toBe(wrapper);
  });

  it('copes with what is not an error', () => {
    for (const thing of [undefined, null, 'text', 7, {}]) {
      const { refused, remaining } = withoutBuiltInRoleRefusals(thing);
      expect(refused).toEqual([]);
      expect(remaining).toBe(thing);
    }
  });
});

describe('printSkippedBuiltInRoles', () => {
  it('prints nothing when nothing was skipped', () => {
    printSkippedBuiltInRoles([]);
    expect(printMessage).not.toHaveBeenCalled();
  });

  it('counts a role once, however often it was skipped, so that the count and the ids agree', () => {
    printSkippedBuiltInRoles([
      'openidm-admin',
      'openidm-reg',
      'openidm-admin',
      'openidm-admin',
    ]);

    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage).toHaveBeenCalledWith(
      'Skipped the built-in internal roles (2): they are not imported.\n  openidm-admin, openidm-reg',
      'warn'
    );
  });

  it('prints one plain note that counts the roles and names them', () => {
    printSkippedBuiltInRoles(['openidm-admin', 'openidm-reg']);

    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printMessage).toHaveBeenCalledWith(
      'Skipped the built-in internal roles (2): they are not imported.\n  openidm-admin, openidm-reg',
      'warn'
    );
  });
});

describe('importItemsOfFile with skipBuiltInRoles', () => {
  const settings = (importItems, extra = {}) => ({
    count: (data) => Object.keys(data.internalRole).length,
    importItems,
    fallbackName: 'roles.json',
    ...extra,
  });

  it('does not count the built-in roles of an old export as failures, and says which were skipped', async () => {
    const run = new OperationRun({ unit: 'internal role' });
    const data = oldExport([...BUILT_IN, 'role-a']);

    const skipped = await importItemsOfFile(
      run,
      data,
      settings(
        async () => {
          throw combined(BUILT_IN.map(refusedItem));
        },
        { skipBuiltInRoles: true }
      )
    );

    expect(skipped).toEqual(BUILT_IN);
    expect(run.hasFailures).toBe(false);
    expect(run.finish()).toBe(true);
    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).not.toHaveBeenCalled();
  });

  it('still fails for a role that really failed, names only that one, and says nothing of the others', async () => {
    const run = new OperationRun({ unit: 'internal role' });
    const data = oldExport([...BUILT_IN.slice(0, 3), 'role-a', 'role-b']);

    const skipped = await importItemsOfFile(
      run,
      data,
      settings(
        async () => {
          throw combined([
            ...BUILT_IN.slice(0, 3).map(refusedItem),
            failedItem('role-a'),
          ]);
        },
        { skipBuiltInRoles: true }
      )
    );

    expect(skipped).toEqual(BUILT_IN.slice(0, 3));
    expect(run.finish()).toBe(false);
    // the printed error and the one summary do not mention the refused roles; one of the five failed
    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0].getCombinedMessage()).not.toContain(
      'internal system role'
    );
    expect(printed()).toContain('1 of 2 internal roles failed:');
    expect(printed()).toContain('Request failed with status code 502');
    expect(printed()).not.toContain('internal system role');
  });

  it('reports a built-in role as a failure when the flag is not set (what every other import does)', async () => {
    const run = new OperationRun({ unit: 'item' });
    const data = oldExport(['openidm-admin', 'role-a']);

    const skipped = await importItemsOfFile(
      run,
      data,
      settings(async () => {
        throw combined([refusedItem('openidm-admin')]);
      })
    );

    expect(skipped).toEqual([]);
    expect(run.finish()).toBe(false);
    expect(printError).toHaveBeenCalledTimes(1);
    expect(printed()).toContain('1 of 2 items failed:');
  });

  it.each([true, false])(
    'counts a thrown value that is not an error as a failure, as it always was (skipBuiltInRoles: %s)',
    async (skipBuiltInRoles) => {
      const run = new OperationRun({ unit: 'item' });

      const skipped = await importItemsOfFile(
        run,
        oldExport(['role-a', 'role-b']),
        settings(
          async () => {
            throw undefined;
          },
          { skipBuiltInRoles }
        )
      );

      expect(skipped).toEqual([]);
      expect(run.hasFailures).toBe(true);
      expect(run.finish()).toBe(false);
    }
  );

  it('counts every role as imported when the file imports without an error', async () => {
    const run = new OperationRun({ unit: 'item' });

    const skipped = await importItemsOfFile(
      run,
      oldExport(['role-a', 'role-b']),
      settings(async () => undefined, { skipBuiltInRoles: true })
    );

    expect(skipped).toEqual([]);
    expect(run.finish()).toBe(true);
    expect(printMessage).not.toHaveBeenCalled();
  });

  it('fails for a file that is not an import file, as before', async () => {
    const run = new OperationRun({ unit: 'item' });

    const skipped = await importItemsOfFile(
      run,
      {},
      settings(async () => undefined, { skipBuiltInRoles: true })
    );

    expect(skipped).toEqual([]);
    expect(run.finish()).toBe(false);
    expect(printError).toHaveBeenCalledTimes(1);
  });
});

describe('OperationRun.resultCallbackSkippingBuiltInRoles', () => {
  it('counts the section as imported when the built-in roles were all that failed in it, and keeps their ids for the one note', () => {
    const run = new OperationRun({ unit: 'item' });
    const callback = run.resultCallbackSkippingBuiltInRoles();

    callback(undefined, { some: 'result' });
    callback(section(BUILT_IN.map(refusedItem)));

    expect(run.hasFailures).toBe(false);
    expect(run.finish()).toBe(true);
    expect(printError).not.toHaveBeenCalled();
    // the callback prints no note: the caller prints one when the import is over
    expect(printMessage).not.toHaveBeenCalled();
    expect(run.skippedBuiltInRoles).toEqual(BUILT_IN);
  });

  it('counts each role as imported when the library reports each as an item of its own (frodo-lib 5.0.0-66), and prints no note for any of them', () => {
    const run = new OperationRun({ unit: 'item' });
    const callback = run.resultCallbackSkippingBuiltInRoles();

    callback(undefined, { some: 'result' });
    for (const id of BUILT_IN) callback(ownItem(refusedItem(id), id));

    expect(run.hasFailures).toBe(false);
    expect(run.finish()).toBe(true);
    expect(printError).not.toHaveBeenCalled();
    expect(printMessage).not.toHaveBeenCalled();
    expect(run.skippedBuiltInRoles).toEqual(BUILT_IN);

    // the one note of the caller names every role, once
    printSkippedBuiltInRoles(run.skippedBuiltInRoles);
    expect(printMessage).toHaveBeenCalledTimes(1);
    expect(printed()).toContain(
      'Skipped the built-in internal roles (7): they are not imported.'
    );
    expect(printed()).toContain(BUILT_IN.join(', '));
  });

  it('has skipped nothing until a role is refused, and a copy of the list cannot change the run', () => {
    const run = new OperationRun({ unit: 'item' });
    const callback = run.resultCallbackSkippingBuiltInRoles();
    expect(run.skippedBuiltInRoles).toEqual([]);

    callback(ownItem(refusedItem('openidm-admin'), 'openidm-admin'));
    run.skippedBuiltInRoles.push('openidm-cert');
    expect(() => {
      run.skippedBuiltInRoles = [];
    }).toThrow(TypeError);

    expect(run.skippedBuiltInRoles).toEqual(['openidm-admin']);
  });

  it('fails for what really failed next to the built-in roles, without naming the built-in roles', () => {
    const run = new OperationRun({ unit: 'item' });
    const callback = run.resultCallbackSkippingBuiltInRoles();

    callback(
      section([refusedItem('openidm-admin'), failedItem('role-a')])
    );

    expect(run.finish()).toBe(false);
    expect(run.skippedBuiltInRoles).toEqual(['openidm-admin']);
    expect(printed()).not.toContain('Skipped');
    expect(printed()).toContain('1 of 1 item failed:');
    expect(printed()).toContain('Error Importing Internal Roles: Request failed with status code 502');
    expect(printError).toHaveBeenCalledTimes(1);
    expect(printError.mock.calls[0][0].getCombinedMessage()).not.toContain(
      'openidm-admin'
    );
  });

  it('fails for the role that really failed when each role is an item of its own, and skips the refused ones (frodo-lib 5.0.0-66)', () => {
    const run = new OperationRun({ unit: 'item' });
    const callback = run.resultCallbackSkippingBuiltInRoles();

    callback(ownItem(refusedItem('openidm-admin'), 'openidm-admin'));
    callback(ownItem(failedItem('role-a'), 'role-a'));
    callback(ownItem(refusedItem('openidm-cert'), 'openidm-cert'));

    expect(run.finish()).toBe(false);
    expect(run.skippedBuiltInRoles).toEqual(['openidm-admin', 'openidm-cert']);
    expect(printed()).toContain('1 of 3 items failed:');
    expect(printed()).toContain(
      'Error importing internal role role-a: Request failed with status code 502'
    );
    expect(printed()).not.toContain('internal system role');
    expect(printed()).not.toContain('openidm-admin');
    expect(printError).toHaveBeenCalledTimes(1);
  });

  it('records every other error exactly as the plain callback of the run does', () => {
    const run = new OperationRun({ unit: 'item' });
    const plain = new OperationRun({ unit: 'item' });
    const error = new FrodoError('Error Importing Scripts', failedItem('x'));

    run.resultCallbackSkippingBuiltInRoles()(error);
    plain.resultCallback()(error);

    expect(run.finish()).toBe(false);
    expect(plain.finish()).toBe(false);
    expect(printed()).not.toContain('Skipped');
    const [first, second] = printMessage.mock.calls.map(([text]) => text);
    expect(first).toBe(second);
  });

  it('forgives nothing that --allow-failures would not have forgiven, and nothing more', () => {
    const run = new OperationRun({ unit: 'item', allowFailures: true });
    const callback = run.resultCallbackSkippingBuiltInRoles();

    callback(section([refusedItem('openidm-cert'), failedItem('role-a')]));

    expect(run.finish()).toBe(true);
    expect(printed()).toContain('The exit code stays 0 because --allow-failures was given.');
  });
});
