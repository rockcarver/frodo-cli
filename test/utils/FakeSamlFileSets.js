/**
 * Stand-ins for the library's file-set functions of the SAML providers and the circles of trust, for the
 * tests that fake the library. They do what the command relies on (the paths of the files, a finding for what
 * cannot be read, the reader that a push is given, an outcome for each file) and leave the reading and writing
 * of the objects to the functions of the test, so that a test sees which objects were read and written. The
 * rules of the library (names, ids, checks, request order) are tested with the real library in
 * test/unit/ConfigManagerSamlFakeTenant.test.js.
 */

const folderOf = (realm) =>
  realm === '/' ? 'root' : realm.split('/').filter(Boolean).join('/');

/** The ids that are asked of each realm: those of the selection, or (undefined) all that the realm lists. */
const asked = (realm, select) =>
  select ? Object.entries(select) : [[realm, undefined]];

async function pull({ realm, select, list, read, file, notFound, refuses }) {
  const files = [];
  const findings = [];
  for (const [of, ids] of asked(realm, select)) {
    const finding = (id, message, kind = 'unreadable') =>
      findings.push({ kind, id: `${folderOf(of)}/${id}`, message });
    let wanted = ids;
    try {
      wanted ??= await list(of);
    } catch (error) {
      findings.push({
        kind: 'unreadable',
        id: folderOf(of),
        message: `the realm could not be read: ${error.message}`,
      });
      continue;
    }
    for (const id of wanted) {
      if (refuses?.(id)) {
        finding(id, 'its id is not an id of this type', 'refused');
        continue;
      }
      try {
        const object = await read(of, id);
        if (object === undefined) finding(id, notFound);
        else files.push(file(folderOf(of), id, object));
      } catch (error) {
        finding(id, error.message);
      }
    }
  }
  return { fileSet: { files, ownedFolders: [] }, findings };
}

const textOf = (object) => `${JSON.stringify(object, null, 2)}\n`;

/**
 * `pullSaml2ProvidersConfig(realm, select)`. `read(realm, entityId)` gives `{ location, config, metadata }`,
 * or undefined for a provider that the realm does not hold; `name(entityId)` names its file.
 */
export function fakePullProviders({
  list,
  read,
  name = (entityId) => entityId.replace(/[/\\:*?"<>|]/g, '_'),
}) {
  return (realm, select) =>
    pull({
      realm,
      select,
      list,
      read,
      notFound: 'the realm has no object with this id',
      file: (folder, entityId, { location, config, metadata }) => ({
        path: `realms/${folder}/realm-config/saml/${location}/${name(entityId)}.json`,
        content: textOf({ config, metadata }),
      }),
    });
}

/**
 * `pullCirclesOfTrustConfig(realm, select)`. `read(realm, id)` gives the circle of trust, or undefined for
 * one that the realm does not hold. An id that the library refuses (not one name) is a finding.
 */
export function fakePullCircles({
  list,
  read,
  refuses = (id) => id === '.' || id === '..' || /[/\\\p{Cc}]/u.test(id),
}) {
  return (realm, select) =>
    pull({
      realm,
      select,
      list,
      read,
      refuses,
      notFound: 'it could not be read from the tenant (HTTP 404)',
      file: (folder, id, circle) => ({
        path: `realms/${folder}/realm-config/saml/COT/${id}.json`,
        content: textOf(circle),
      }),
    });
}

/**
 * One outcome for each `.json` file of a folder that the reader lists, in the order of the listing. The id of
 * an outcome is the path of a file that cannot be used, else the folder of the realm and the id of the object.
 */
async function pushFolder(reader, folder, realm, idOf, write) {
  const outcomes = [];
  for (const entry of (await reader.listDirectory(folder)) ?? []) {
    if (entry.isDirectory || !entry.name.endsWith('.json')) continue;
    const path = `${folder}/${entry.name}`;
    let id = path;
    try {
      const file = JSON.parse(await reader.readFile(path));
      id = `${folderOf(realm)}/${idOf(file)}`;
      await write(file);
      outcomes.push({ id });
    } catch (error) {
      outcomes.push({ id, error });
    }
  }
  return outcomes;
}

/** `pushSaml2ProvidersConfig(reader, realm)`: `write({ location, entityId, file })` for each provider. */
export function fakePushProviders(write) {
  return async (reader, realm) => {
    const outcomes = [];
    for (const location of ['hosted', 'remote']) {
      outcomes.push(
        ...(await pushFolder(
          reader,
          `realms/${folderOf(realm)}/realm-config/saml/${location}`,
          realm,
          (file) => file.config.entityId,
          (file) => write({ location, entityId: file.config.entityId, file })
        ))
      );
    }
    return outcomes;
  };
}

/** `pushCirclesOfTrustConfig(reader, realm)`: `write(circle)` for each circle of trust. */
export function fakePushCircles(write) {
  return (reader, realm) =>
    pushFolder(
      reader,
      `realms/${folderOf(realm)}/realm-config/saml/COT`,
      realm,
      (circle) => circle._id,
      write
    );
}
