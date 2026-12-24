/**
 * Whether a selection of the library names an object, by its `_id` or by its `displayName`.
 * @param {{ id?: string, name?: string }} select the selection
 * @param {{ _id?: string, displayName?: string }} object the object
 * @returns {boolean} true if it does
 */
export const isNamedBy = (select, object) =>
  select.id !== undefined
    ? object._id === select.id
    : object.displayName === select.name;

/**
 * What the library gives for a type whose objects each have a folder of their own (custom nodes, endpoints, schedules):
 * a file set with one folder for each object, `<folder of the type>/<name>/`, that holds the JSON of the object,
 * `<name>.json`, and the files next to it (a script). Heritage tests that stub the pull or the push of the library build
 * the answer here, so that the shape is written once. The real library is under test in
 * test/unit/ConfigManagerObjectFoldersFakeTenant.test.js, which runs the built command against a fake tenant.
 */

/**
 * The pull of a type with a folder for each object.
 * @param {string} folder the folder of the type in the file set (`endpoints`)
 * @param {{ name: string, json: object, files?: Record<string, string> }[]} objects the objects: the name of the folder, the JSON, and the files next to it by file name
 * @param {{ id?: string, message: string }[]} findings what the pull found and left out (each with its type of finding)
 * @returns {{ fileSet: { files: { path: string, content: string }[], ownedFolders: string[] }, findings: object[] }} what the pull of the library gives
 */
export function pulledObjectFolders(folder, objects, findings = []) {
  const files = [];
  for (const { name, json, files: next = {} } of objects) {
    files.push({
      path: `${folder}/${name}/${name}.json`,
      content: `${JSON.stringify(json, null, 2)}\n`,
    });
    for (const [file, content] of Object.entries(next)) {
      files.push({ path: `${folder}/${name}/${file}`, content });
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { fileSet: { files, ownedFolders: [folder] }, findings };
}

/**
 * A writer of file sets that touches no disk: each file of a set is told to `written` as `{ file, text }`.
 * @param {{ file: string, text: string }[]} written where the files are told to
 * @returns {{ write: (fileSet: { files: { path: string, content: string }[] }) => Promise<{ written: string[], failed: [], removed: [], cleaned: [] }> }} the writer
 */
export function recordingFileSetWriter(written) {
  return {
    write: async (fileSet) => {
      for (const file of fileSet.files) {
        written.push({ file: file.path, text: file.content });
      }
      return {
        written: fileSet.files.map((file) => file.path),
        failed: [],
        removed: [],
        cleaned: [],
      };
    },
  };
}

/**
 * The push of a type with a folder for each object, as far as the command can see it: it lists the folders of the type
 * through the reader that it is given (directories only, as the library does), reads the JSON of each, and tells `pushed`
 * the object. Each folder is one outcome. Given a selection, only the object that it names by its `_id` or its
 * `displayName` is pushed, and a selection that no folder holds is one outcome more with the error of the library.
 * @param {string} folder the folder of the type in the file set (`endpoints`)
 * @param {object[]} pushed where the objects that the push read are told to
 * @returns {(reader: { listDirectory: Function, readFile: Function }, select?: { id?: string, name?: string }) => Promise<{ id: string, error?: Error }[]>} the push
 */
export function listingPush(folder, pushed) {
  return async (reader, select) => {
    const entries = (await reader.listDirectory(folder)) ?? [];
    const outcomes = [];
    for (const entry of entries.filter((one) => one.isDirectory)) {
      const text = await reader.readFile(
        `${folder}/${entry.name}/${entry.name}.json`
      );
      const object = JSON.parse(text);
      if (select && !isNamedBy(select, object)) continue;
      pushed.push(object);
      outcomes.push({ id: object._id });
    }
    if (select && outcomes.length === 0) {
      outcomes.push({
        id: select.id ?? select.name,
        error: new Error(
          `No folder of the folder ${folder} holds the object that was selected.`
        ),
      });
    }
    return outcomes;
  };
}
