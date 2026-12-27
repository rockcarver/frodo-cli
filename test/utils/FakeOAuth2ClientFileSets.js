/**
 * Stand-ins for the library's functions of the OAuth2 clients (`readOAuth2ClientPages`, `pullOAuth2ClientsConfig` and
 * `pushOAuth2ClientsConfig`), for the tests that fake the library. They do what the command relies on (the paths of the
 * files, pages, a finding for what cannot be read, the reader that a push is given, an outcome for each file) and leave
 * the reading and writing of the clients to the functions of the test, so that a test sees which clients were read and
 * written. The rules of the library (the plain shape, variables, secrets, ids, request order) are tested with the real
 * library against a fake tenant, for example in test/unit/ConfigManagerAgentsSplitFakeTenant.test.js.
 */

const folderOf = (realm) =>
  realm === '/' ? 'root' : realm.split('/').filter(Boolean).join('/');

const textOf = (object) => `${JSON.stringify(object, null, 2)}\n`;

/** `readOAuth2ClientPages()`: one page with what `list()` answers. */
export function fakeClientPages(list) {
  return async function* () {
    yield await list();
  };
}

/**
 * `pullOAuth2ClientsConfig(realm, select, overrides)`: one page. `list(realm)` gives the ids of the realm when there is
 * no selection, `read(realm, id)` a client (it throws for one that cannot be read). The overrides of an entry are merged
 * into its file as they are.
 */
export function fakePullClients({ list, read }) {
  return async function* (realm, select, overrides) {
    const ids = select
      ? (select[realm] ?? [])
      : [...(await list(realm))].sort();
    const files = [];
    const findings = [];
    for (const id of ids) {
      try {
        const client = await read(realm, id);
        const own = overrides?.[realm]?.find((entry) => entry.id === id);
        files.push({
          path: `realms/${folderOf(realm)}/realm-config/agents/OAuth2Client/${id}.json`,
          content: textOf({ ...client, ...own?.overrides }),
        });
      } catch (error) {
        findings.push({
          kind: 'unreadable',
          id: `${folderOf(realm)}/${id}`,
          message: error.message,
        });
      }
    }
    yield {
      fileSet: { files, ownedFolders: [] },
      findings,
      completedFolders: [],
    };
  };
}

/**
 * `pushOAuth2ClientsConfig(reader)`: for every realm folder that the reader lists, each client file that it lists is
 * read and its content given to `write(realm, client)`. The outcome of a file that cannot be used (it holds no `_id`, for
 * one) is named by its path, every other one by its realm folder and its id, with the error of a write that threw.
 * `skips(realm)` says which realms are not visited.
 */
export function fakePushClients({ write, skips = () => false }) {
  return async (reader) => {
    const outcomes = [];
    for (const entry of (await reader.listDirectory('realms')) ?? []) {
      const realm = entry.name === 'root' ? '/' : entry.name;
      if (!entry.isDirectory || skips(realm)) continue;
      const folder = `realms/${entry.name}/realm-config/agents/OAuth2Client`;
      for (const { name } of (await reader.listDirectory(folder)) ?? []) {
        if (!name.endsWith('.json')) continue;
        const file = `${folder}/${name}`;
        let client;
        try {
          client = JSON.parse(await reader.readFile(file));
          if (typeof client._id !== 'string' || client._id === '') {
            throw new Error(`The file ${file} holds no _id.`);
          }
        } catch (error) {
          outcomes.push({ id: file, error });
          continue;
        }
        const id = `${entry.name}/${client._id}`;
        try {
          await write(realm, client);
          outcomes.push({ id });
        } catch (error) {
          outcomes.push({ id, error });
        }
      }
    }
    return outcomes;
  };
}
