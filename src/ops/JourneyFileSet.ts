/**
 * Which journey a path of the file set of a journeys pull belongs to. The library writes one folder for each journey,
 * `realms/<realm folder>/journeys/<name>/`, which holds the tree of the journey, `<name>.json`, and a file for each of its nodes
 * (`nodes/<display name> - <id>.json`, and the inner nodes of a page node one folder deeper). The realm folder is a path of names
 * for a sub-realm (`realms/parent/child/journeys/<name>/`), so the journey is not found by looking for "the last `/journeys/`"
 * (a journey, a realm and a folder of the files of a journey can all be named `journeys` or `nodes`): it is found by its tree
 * file, which is the one file of a set that ends with `journeys/<name>/<name>.json`.
 *
 * Pure: no library, no file system, no output. It reads strings only, and keeps every name it reads in a `Map` or a `Set`, never
 * as a key of an object, so that a journey that is named `__proto__`, `constructor` or `toString` is a journey like any other.
 */

/** The folder of a journey that a pull wrote. */
export type JourneyFolder = {
  /** The path of the folder: `realms/<realm folder>/journeys/<name>`. */
  folder: string;
  /** The path of the tree file of the journey: `<folder>/<name>.json`. */
  treeFile: string;
  /** The folder of the realm below `realms`: a name, or a path of names for a sub-realm. */
  realmFolder: string;
  /** The name of the folder of the journey (its id, or the id cut down and given a checksum when it does not fit in a name). */
  name: string;
};

/** The folder of the files of the nodes of a journey, below the folder of the journey. */
const NODES = 'nodes';

/**
 * The journey of a path that is the tree file of a journey, from the path alone: the last three parts are
 * `journeys/<name>/<name>.json`, the first is `realms` and the realm folder (one part at least) lies between.
 * @param {string} path a path of the file set
 * @returns {JourneyFolder | undefined} the folder of the journey, or undefined when the path does not look like the tree file of a journey
 */
function journeyOfTreeFile(path: string): JourneyFolder | undefined {
  const parts = path.split('/');
  const count = parts.length;
  if (count < 5 || parts[0] !== 'realms' || parts[count - 3] !== 'journeys') {
    return undefined;
  }
  const name = parts[count - 2];
  if (name === '' || parts[count - 1] !== `${name}.json`) return undefined;
  const realmFolder = parts.slice(1, count - 3).join('/');
  return {
    folder: parts.slice(0, count - 1).join('/'),
    treeFile: path,
    realmFolder,
    name,
  };
}

/**
 * Whether a folder lies below the `nodes` folder of another journey: then its "tree file" is a node file whose id is `nodes` or
 * the name of the journey and not the tree of a journey (the library never writes one path for two things, so a path below the
 * nodes of a journey of the set is that journey's).
 * @param {string} folder the candidate folder of a journey
 * @param {ReadonlySet<string>} folders the folders of all candidates
 * @returns {boolean} true if the folder is below the nodes of another candidate
 */
function isBelowNodesOfAnother(
  folder: string,
  folders: ReadonlySet<string>
): boolean {
  const parts = folder.split('/');
  for (let at = 1; at < parts.length; at++) {
    if (parts[at] === NODES && folders.has(parts.slice(0, at).join('/'))) {
      return true;
    }
  }
  return false;
}

/**
 * The journeys that the files of a set hold, each by the folder of its tree file, in the order of the paths.
 * @param {readonly string[]} paths the paths of the files of the set (anything that is not a text is left out)
 * @returns {JourneyFolder[]} the journeys
 */
export function journeyFoldersOf(paths: readonly string[]): JourneyFolder[] {
  const candidates = paths
    .filter((path): path is string => typeof path === 'string')
    .map(journeyOfTreeFile)
    .filter((one): one is JourneyFolder => one !== undefined);
  const folders = new Set(candidates.map((one) => one.folder));
  const seen = new Set<string>();
  return candidates.filter((one) => {
    if (isBelowNodesOfAnother(one.folder, folders) || seen.has(one.folder)) {
      return false;
    }
    seen.add(one.folder);
    return true;
  });
}

/**
 * What a journey is called in a summary: its realm folder and the name of its folder, as the run of the old command named it.
 * @param {JourneyFolder} journey the journey
 * @returns {string} `<realm folder>/<name>`
 */
export function nameOfJourney(journey: JourneyFolder): string {
  return `${journey.realmFolder}/${journey.name}`;
}

/**
 * The rule that names the journey of a path of the file set of a pull (see `ObjectsOfPaths` in `FileSetRuns.ts`): the folder of a
 * journey is found by its tree file, and every path that starts with that folder (its node files, the folders of the nodes that a
 * clean owns) belongs to the journey whose folder is the longest of those that start it. A path that no journey starts (the files
 * of the scripts that a journey needs, the folder of the journeys of a realm that a clean owns) belongs to none.
 * @param {readonly string[]} paths the path of every file of the set
 * @returns {(path: string) => string | undefined} the name of the journey of a path, `<realm folder>/<name>`
 */
export function journeysOfPaths(
  paths: readonly string[]
): (path: string) => string | undefined {
  const journeys = new Map(
    journeyFoldersOf(paths).map((one) => [one.folder, nameOfJourney(one)])
  );
  return (path) => {
    if (typeof path !== 'string') return undefined;
    const parts = path.split('/');
    // the longest folder first: the path itself (a folder of a journey), then each folder that starts it
    for (let length = parts.length; length >= 1; length--) {
      const found = journeys.get(parts.slice(0, length).join('/'));
      if (found !== undefined) return found;
    }
    return undefined;
  };
}
