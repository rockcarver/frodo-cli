/**
 * The per-type `frodo config delete <type>` commands that were removed, and
 * what deletes each type now. `frodo config delete` is the delete of the whole
 * configuration and its first operand is the host, so a script written for a
 * removed command (the old command line with the word of a type, then `-y`
 * and the connection profile) would read the type word as the host. The command refuses such a word before the login and names
 * the command to use instead.
 *
 * `word` is the last word of the removed command, `aliases` the other
 * spellings it answered to, `instead` the commands that replace it, as the
 * words after `frodo`. Only `tenant-config` has two: it deleted the secrets and
 * the variables of the tenant in one run.
 */
export type FormerConfigDeleteLeaf = {
  word: string;
  aliases: string[];
  instead: string[][];
};

export const FORMER_CONFIG_DELETE_LEAVES: readonly FormerConfigDeleteLeaf[] = [
  { word: 'apps', aliases: ['applications'], instead: [['app', 'delete']] },
  {
    word: 'connectors',
    aliases: ['connector-definitions'],
    instead: [['connector', 'delete']],
  },
  { word: 'connector-mappings', aliases: [], instead: [['mapping', 'delete']] },
  {
    word: 'connector-servers',
    aliases: ['remote-servers'],
    instead: [['connector', 'server', 'delete']],
  },
  { word: 'cors', aliases: [], instead: [['service', 'cors', 'delete']] },
  { word: 'nodes', aliases: ['custom-nodes'], instead: [['node', 'delete']] },
  {
    word: 'email-templates',
    aliases: [],
    instead: [['email', 'template', 'delete']],
  },
  { word: 'endpoints', aliases: [], instead: [['idm', 'endpoint', 'delete']] },
  { word: 'locales', aliases: [], instead: [['idm', 'locale', 'delete']] },
  { word: 'schedules', aliases: [], instead: [['idm', 'schedule', 'delete']] },
  {
    word: 'terms-and-conditions',
    aliases: [],
    instead: [['idm', 'terms-and-conditions', 'delete']],
  },
  { word: 'journeys', aliases: [], instead: [['journey', 'delete']] },
  {
    word: 'oauth-cimd-profiles',
    aliases: [],
    instead: [['oauth', 'cimd', 'delete']],
  },
  {
    word: 'oauth-issuers',
    aliases: [],
    instead: [['oauth', 'issuer', 'delete']],
  },
  {
    word: 'oauth-software-publishers',
    aliases: [],
    instead: [['oauth', 'publisher', 'delete']],
  },
  { word: 'scripts', aliases: [], instead: [['script', 'delete']] },
  {
    word: 'secretstore-mappings',
    aliases: ['secret-mappings'],
    instead: [['secretstore', 'mapping', 'delete']],
  },
  { word: 'secrets', aliases: [], instead: [['esv', 'secret', 'delete']] },
  { word: 'variables', aliases: [], instead: [['esv', 'variable', 'delete']] },
  { word: 'services', aliases: [], instead: [['service', 'delete']] },
  { word: 'telemetry', aliases: [], instead: [['log', 'exporter', 'delete']] },
  { word: 'themes', aliases: [], instead: [['theme', 'delete']] },
  {
    word: 'tenant-config',
    aliases: [],
    instead: [
      ['esv', 'secret', 'delete'],
      ['esv', 'variable', 'delete'],
    ],
  },
];

/**
 * The commands that replace a removed `config delete` command, if the word is
 * the name or an alias of one.
 * @param {string | undefined} word the first operand of the command line
 * @returns {string[] | undefined} the replacing commands as they are typed (`frodo journey delete`), or undefined if the word names none of the removed commands
 */
export function formerConfigDeleteReplacement(
  word: string | undefined
): string[] | undefined {
  if (word === undefined) return undefined;
  const leaf = FORMER_CONFIG_DELETE_LEAVES.find(
    (candidate) => candidate.word === word || candidate.aliases.includes(word)
  );
  return leaf?.instead.map((words) => `frodo ${words.join(' ')}`);
}
