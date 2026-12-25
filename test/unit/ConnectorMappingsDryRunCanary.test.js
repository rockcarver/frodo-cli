import fs from 'fs';
import os from 'os';
import path from 'path';
import { frodo } from '@rockcarver/frodo-lib';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * The canary of `config push connector-mappings --dry-run`.
 *
 * The dry run is not a function of the library: it is the real replacement of the `sync` configuration
 * (`frodo.idm.mapping.pushConnectorMappingsConfig(reader, true)`) with one folder more in the listing of `sync/mappings`, a
 * folder that the reader does not hold, so that the library refuses the replacement and sends nothing (see
 * `readerThatRefusesOneFolder` in src/ops/configManager/FrConfigConnectorMappingOps.ts). That "nothing is sent" rests on three
 * behaviours of the installed frodo-lib that nothing else in the CLI states:
 *
 * 1. the library lists the mappings through `reader.listDirectory('sync/mappings')`, so a folder added to that listing is one of
 *    the folders that it reads;
 * 2. a listed folder that holds no `<name>.json` is an error of its own for the mappings (it is not skipped);
 * 3. the replacement is all or nothing: the one `PUT config/sync` is sent only when every folder can be used.
 *
 * This test calls the library itself, against the fake tenant, with a reader of the same shape as the one of the dry run. If a
 * later library changes one of the three, the dry run would become a real replacement of the `sync` configuration: this test
 * fails first. The rows of the table of ConfigManagerConnectorSideFakeTenant.test.js pin what the command prints on top of it.
 */

const TIMEOUT = 60000;
const FOLDER = 'sync/mappings';
const ADDED = 'frodo-dry-run';

function mapping(name) {
  return JSON.stringify({
    name,
    source: 'managed/alpha_user',
    target: `system/${name}/account`,
  });
}

/** A reader over made-up files (a map from the path to the text), whose listing of `sync/mappings` may hold more entries. */
function readerOf(files, added = []) {
  const folders = [
    ...new Set(
      Object.keys(files)
        .filter((file) => file.startsWith(`${FOLDER}/`))
        .map((file) => file.split('/')[2])
    ),
  ];
  return {
    readFile: async (file) => files[file],
    listDirectory: async (listed) => {
      if (listed !== FOLDER) return undefined;
      return [...folders, ...added].map((name) => ({
        name,
        isDirectory: true,
      }));
    },
  };
}

/** The message of an error and of every error below it (the library wraps the reason of a refusal). */
function textOf(error) {
  if (!error) return '';
  return [error.message, ...(error.originalErrors ?? []).map(textOf)].join(' ');
}

describe('the library behaviours that the dry run of push connector-mappings rests on', () => {
  let home;
  let record;
  let fakeAm;

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-canary-'));
    record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      idmEntities: {
        sync: { _id: 'sync', mappings: [{ name: 'existing' }] },
      },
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
    [`${FOLDER}/zion/zion.json`]: mapping('zion'),
    [`${FOLDER}/matrix/matrix.json`]: mapping('matrix'),
  };

  it(
    'replaces the sync configuration in one PUT when every listed folder can be used (the control: without it the other test proves nothing)',
    async () => {
      const outcomes = await frodo.idm.mapping.pushConnectorMappingsConfig(
        readerOf(files),
        true
      );

      expect(outcomes.filter((outcome) => outcome.error)).toEqual([]);
      expect(writes().map((request) => request.method)).toEqual(['PUT']);
    },
    TIMEOUT
  );

  it(
    'refuses the replacement and sends nothing when one more folder is listed that the reader does not hold: the folder is read (1), it is an error of its own (2), and the good folders are not sent (3)',
    async () => {
      const outcomes = await frodo.idm.mapping.pushConnectorMappingsConfig(
        readerOf(files, [ADDED]),
        true
      );

      // 3: no write at all, although two folders can be used
      expect(writes()).toEqual([]);
      // 1 and 2: the added folder fails by itself, and every other folder says that it was not sent because of another
      const added = outcomes.filter((outcome) =>
        String(outcome.id).includes(`${FOLDER}/${ADDED}/`)
      );
      expect(added).toHaveLength(1);
      expect(added[0].error).toBeDefined();
      const others = outcomes.filter((outcome) => !added.includes(outcome));
      expect(others).toHaveLength(2);
      for (const outcome of others) {
        expect(textOf(outcome.error)).toContain('Nothing was sent');
      }
    },
    TIMEOUT
  );

  it(
    'refuses the replacement by an empty list before it reads anything, so a folder of files only is an error of the library too',
    async () => {
      const reader = {
        readFile: async () => undefined,
        listDirectory: async () => [],
      };

      await expect(
        frodo.idm.mapping.pushConnectorMappingsConfig(reader, true)
      ).rejects.toThrow();
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );
});
