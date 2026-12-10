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
 * the object. Each folder is one outcome.
 * @param {string} folder the folder of the type in the file set (`endpoints`)
 * @param {object[]} pushed where the objects that the push read are told to
 * @returns {(reader: { listDirectory: Function, readFile: Function }) => Promise<{ id: string }[]>} the push
 */
export function listingPush(folder, pushed) {
  return async (reader) => {
    const entries = (await reader.listDirectory(folder)) ?? [];
    const outcomes = [];
    for (const entry of entries.filter((one) => one.isDirectory)) {
      const text = await reader.readFile(
        `${folder}/${entry.name}/${entry.name}.json`
      );
      const object = JSON.parse(text);
      pushed.push(object);
      outcomes.push({ id: object._id });
    }
    return outcomes;
  };
}
