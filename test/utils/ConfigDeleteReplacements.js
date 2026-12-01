/**
 * The per-type `frodo config delete` commands that were removed, and the
 * commands that delete each type now. The commands existed in prereleases of
 * 5.0.0 only. The test that reads this table is
 * test/unit/ConfigDeleteRemoved.test.js: it checks that every command of the
 * second column is in the command tree and has the options of a delete command,
 * and that MIGRATION.md has a row for each removed command.
 *
 * `removed` is the last word of the command (`frodo config delete <removed>`),
 * `aliases` the other spellings it answered to, `instead` the commands that
 * replace it, as the words after `frodo`. Only `tenant-config` has two: it
 * deleted the secrets and the variables of the tenant in one run.
 */
export const REMOVED_DELETE_COMMANDS = [
  { removed: 'apps', aliases: ['applications'], instead: [['app', 'delete']] },
  {
    removed: 'connectors',
    aliases: ['connector-definitions'],
    instead: [['connector', 'delete']],
  },
  {
    removed: 'connector-mappings',
    aliases: [],
    instead: [['mapping', 'delete']],
  },
  {
    removed: 'connector-servers',
    aliases: ['remote-servers'],
    instead: [['connector', 'server', 'delete']],
  },
  { removed: 'cors', aliases: [], instead: [['service', 'cors', 'delete']] },
  {
    removed: 'nodes',
    aliases: ['custom-nodes'],
    instead: [['node', 'delete']],
  },
  {
    removed: 'email-templates',
    aliases: [],
    instead: [['email', 'template', 'delete']],
  },
  {
    removed: 'endpoints',
    aliases: [],
    instead: [['idm', 'endpoint', 'delete']],
  },
  { removed: 'locales', aliases: [], instead: [['idm', 'locale', 'delete']] },
  {
    removed: 'schedules',
    aliases: [],
    instead: [['idm', 'schedule', 'delete']],
  },
  {
    removed: 'terms-and-conditions',
    aliases: [],
    instead: [['idm', 'terms-and-conditions', 'delete']],
  },
  { removed: 'journeys', aliases: [], instead: [['journey', 'delete']] },
  {
    removed: 'oauth-cimd-profiles',
    aliases: [],
    instead: [['oauth', 'cimd', 'delete']],
  },
  {
    removed: 'oauth-issuers',
    aliases: [],
    instead: [['oauth', 'issuer', 'delete']],
  },
  {
    removed: 'oauth-software-publishers',
    aliases: [],
    instead: [['oauth', 'publisher', 'delete']],
  },
  { removed: 'scripts', aliases: [], instead: [['script', 'delete']] },
  {
    removed: 'secretstore-mappings',
    aliases: ['secret-mappings'],
    instead: [['secretstore', 'mapping', 'delete']],
  },
  { removed: 'secrets', aliases: [], instead: [['esv', 'secret', 'delete']] },
  {
    removed: 'variables',
    aliases: [],
    instead: [['esv', 'variable', 'delete']],
  },
  { removed: 'services', aliases: [], instead: [['service', 'delete']] },
  {
    removed: 'telemetry',
    aliases: [],
    instead: [['log', 'exporter', 'delete']],
  },
  { removed: 'themes', aliases: [], instead: [['theme', 'delete']] },
  {
    removed: 'tenant-config',
    aliases: [],
    instead: [
      ['esv', 'secret', 'delete'],
      ['esv', 'variable', 'delete'],
    ],
  },
];
