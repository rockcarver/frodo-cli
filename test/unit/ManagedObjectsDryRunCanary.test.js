import fs from 'fs';
import os from 'os';
import path from 'path';
import { frodo } from '@rockcarver/frodo-lib';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The canary of `config push managed-objects --dry-run` (and of the `managed-objects` step of `push all-static --dry-run`).
 *
 * The dry run is not a function of the library: it is the real replacement of the configuration `managed`
 * (`frodo.idm.managed.schema.pushManagedObjectsConfig(reader, true)`) with one folder more in the listing of
 * `managed-objects`, a folder that the reader does not hold, so that the library refuses the replacement and sends nothing
 * (see `replacementThatSendsNothing` in src/ops/configManager/ReplacementGuard.ts). That "nothing is sent" rests on three
 * behaviours of the installed frodo-lib that nothing else in the CLI states:
 *
 * 1. the library lists the types through `reader.listDirectory('managed-objects')`, so a folder added to that listing is one
 *    of the folders that it reads;
 * 2. a listed folder that holds no `<name>.json` is an error of its own (it is not skipped);
 * 3. the replacement is all or nothing, the files of the schema of the custom relationships included: nothing is written
 *    unless every folder can be used.
 *
 * This test calls the library itself, against the fake tenant, with a reader of the same shape as the one of the dry run. If a
 * later library changes one of the three, the dry run would become a real replacement of the managed configuration: this
 * test fails first.
 */

const TIMEOUT = 60000;
const FOLDER = 'managed-objects';
const ADDED = 'frodo-dry-run';
const SCHEMA_FILE = `${FOLDER}/zion/schema/zion.schema.owner.json`;

const type = (name) => JSON.stringify({ name, schema: { properties: {} } });

/** A reader over made-up files (a map from the path to the text), whose listing of `managed-objects` may hold more entries. */
function readerOf(files, added = []) {
  return {
    readFile: async (file) => files[file],
    listDirectory: async (listed) => {
      const below = Object.keys(files)
        .filter((file) => file.startsWith(`${listed}/`))
        .map((file) => file.slice(listed.length + 1).split('/'));
      const entries = [
        ...new Map(
          below.map(([name, ...rest]) => [
            name,
            { name, isDirectory: rest.length > 0 },
          ])
        ).values(),
      ];
      if (listed === FOLDER) {
        entries.push(...added.map((name) => ({ name, isDirectory: true })));
      }
      return entries.length > 0 ? entries : undefined;
    },
  };
}

/** The message of an error and of every error below it (the library wraps the reason of a refusal). */
function textOf(error) {
  if (!error) return '';
  return [error.message, ...(error.originalErrors ?? []).map(textOf)].join(' ');
}

describe('the library behaviours that the dry run of push managed-objects rests on', () => {
  let home;
  let record;
  let fakeAm;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mo-canary-'));
    record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      idmEntities: {
        managed: { _id: 'managed', objects: [{ name: 'existing' }] },
      },
      idmSchemaProperties: {},
    });
    frodo.state.setHost(`http://127.0.0.1:${fakeAm.port}/am`);
    frodo.state.setDeploymentType('cloud');
    frodo.state.setUseBearerTokenForAmApis(true);
    frodo.state.setBearerTokenMeta({
      access_token: 'canary-token',
      scope: 'fr:idm:*',
      expires_at: new Date(Date.now() + 3600000).toISOString(),
      expires_in: 3600,
      token_type: 'Bearer',
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
  });

  const writes = () =>
    readRequests(record)
      .filter((request) => request.method !== 'GET')
      .filter((request) => request.url.includes('/openidm/'));

  const files = {
    [`${FOLDER}/zion/zion.json`]: type('zion'),
    [`${FOLDER}/matrix/matrix.json`]: type('matrix'),
    [SCHEMA_FILE]: JSON.stringify({ type: 'relationship' }),
  };

  it(
    'replaces the configuration and writes the file of the schema when every listed folder can be used (the control: without it the other test proves nothing)',
    async () => {
      const outcomes =
        await frodo.idm.managed.schema.pushManagedObjectsConfig(
          readerOf(files),
          true
        );

      expect(outcomes.filter((outcome) => outcome.error)).toEqual([]);
      expect(writes().map((request) => request.method)).toEqual(['PUT', 'PUT']);
    },
    TIMEOUT
  );

  it(
    'refuses the replacement and sends nothing when one more folder is listed that the reader does not hold: the folder is read (1), it is an error of its own (2), and nothing is sent (3)',
    async () => {
      const outcomes =
        await frodo.idm.managed.schema.pushManagedObjectsConfig(
          readerOf(files, [ADDED]),
          true
        );

      // 3: no write at all, although two folders can be used
      expect(writes()).toEqual([]);
      // 1 and 2: the added folder fails by itself, and the others say that they were not sent or not attempted
      const added = outcomes.filter((outcome) =>
        String(outcome.id).includes(`${FOLDER}/${ADDED}/`)
      );
      expect(added).toHaveLength(1);
      expect(added[0].error).toBeDefined();
      const others = outcomes.filter((outcome) => !added.includes(outcome));
      expect(others).toHaveLength(3);
      for (const outcome of others) {
        expect(textOf(outcome.error)).toMatch(/Nothing was sent|Not attempted/);
      }
    },
    TIMEOUT
  );

  it(
    'refuses the replacement by an empty list, so a folder of files only is an error of the library too',
    async () => {
      const reader = {
        readFile: async () => undefined,
        listDirectory: async () => [],
      };

      await expect(
        frodo.idm.managed.schema.pushManagedObjectsConfig(reader, true)
      ).rejects.toThrow();
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );
});
