import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull themes` and `config push themes`, driven as the real CLI of this checkout against a fake tenant (the table runner is
 * `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). The themes of a tenant
 * are one configuration entity, `ui/themerealm`, which holds the themes of every realm: a pull reads it once for each realm, and a
 * push of a realm reads it and writes the whole of it back.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of this type were used (the base
 * commit of the pull request that added this file), with the library 5.0.0-73. The commit that moves the type onto the library
 * re-records the rows that change, and says in its message why each changes; the difference between the snapshot of that commit
 * and the one before it is the differential of the move.
 *
 * In the code before the move, the order in which a push writes more than one theme that the tenant does not hold, which of
 * several default themes is the last one, and the order of the realms of a push of every realm are the order in which the file
 * system lists a folder (`readdirSync`), which no file system promises. The rows that depend on it ('the files hold two default
 * themes', 'the names of the folders are not the order of the ids', 'the themes of the files are new to the tenant', and the
 * rows that push every realm) were recorded on macOS, which lists names in order. The library takes the folders in the order of
 * their names, so the rows of the code after the move do not depend on the file system.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const b64 = (text) => Buffer.from(text).toString('base64');

/** The realms of the tenant. */
const REALMS = ['alpha', 'bravo'];

/** The members of a theme that hold a page, and whether the tenant keeps the page as base64. */
const PAGE_MEMBERS = [
  ['accountFooter', false],
  ['journeyFooter', false],
  ['journeyHeader', false],
  ['journeyJustifiedContent', false],
  ['journeyFooterScriptTag', true],
  ['accountFooterScriptTag', true],
];

/** A theme as the tenant holds it. */
const theme = (id, name, extra = {}) => ({
  _id: id,
  name,
  isDefault: false,
  linkedTrees: [],
  primaryColor: '#324054',
  backgroundColor: '#fff',
  ...extra,
});

/** The themes of the realm alpha: three, one of them the default one, with pages in every shape. */
const alphaThemes = () => [
  theme('zion-id', 'Zion', {
    isDefault: true,
    linkedTrees: ['Login'],
    accountFooter: '<p>Zion account footer</p>',
    // a page with and without a final newline, per locale
    journeyFooter: { en: '<p>Zion footer</p>\n', fr: '<p>Pied de page</p>' },
    // an empty page is no page
    journeyHeader: '',
    journeyJustifiedContent: { en: '<p>Zion justified</p>' },
    // the script tags are base64 in the tenant: one that is, one per locale with one that is not
    journeyFooterScriptTag: b64('<script>zion()</script>'),
    accountFooterScriptTag: {
      en: b64('<script>zionAccount()</script>\n'),
      fr: 'not base64!',
    },
  }),
  theme('matrix-id', 'Matrix', {
    primaryColor: '#00ff00',
    journeyHeader: '<h1>Matrix</h1>',
  }),
  theme('oracle-id', 'Oracle', { backgroundColor: '#000' }),
];

/** The themes of the realm bravo. */
const bravoThemes = () => [
  theme('neo-id', 'Neo', { isDefault: true, journeyFooter: '<p>Neo</p>' }),
];

/** What the tenant holds, as `{ <realm>: [theme] }`. */
const defaultWorld = () => ({ alpha: alphaThemes(), bravo: bravoThemes() });

/**
 * The files of a theme as a pull writes them: its JSON, in which each page is a reference to a file, and one file for each page.
 * @param {string} realm the folder of the realm
 * @param {object} themeData the theme as the tenant holds it
 * @param {{ folder?: string, newline?: boolean }} [options] `folder` the name of the folder of the theme; `newline` false leaves the final newline out of the pages
 * @returns {Record<string, string>} the files, by path
 */
function themeFiles(
  realm,
  themeData,
  { folder = themeData.name, newline = true } = {}
) {
  const base = `realms/${realm}/themes/${folder}`;
  const files = {};
  const jsonOfTheme = { ...themeData };
  const text = (page, encoded) =>
    `${encoded && /^[A-Za-z0-9+/]+=*$/.test(page) ? Buffer.from(page, 'base64').toString('utf8') : page}${newline ? '\n' : ''}`;
  for (const [member, encoded] of PAGE_MEMBERS) {
    const value = themeData[member];
    if (!value) continue;
    if (typeof value === 'string') {
      files[`${base}/${member}.html`] = text(value, encoded);
      jsonOfTheme[member] = { file: `${member}.html` };
    } else {
      jsonOfTheme[member] = {};
      for (const [locale, page] of Object.entries(value)) {
        files[`${base}/${member}/${locale}.html`] = text(page, encoded);
        jsonOfTheme[member][locale] = { file: `${member}/${locale}.html` };
      }
    }
  }
  files[`${base}/${folder}.json`] = json(jsonOfTheme);
  return files;
}

/** The files of several themes of one realm. */
const treeOf = (realm, themes, options) =>
  Object.assign({}, ...themes.map((t) => themeFiles(realm, t, options)));

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

const alpha = alphaThemes();
const [zion, matrix, oracle] = alpha;
const [neo] = bravoThemes();
const everything = {
  ...treeOf('alpha', alpha),
  ...treeOf('bravo', [neo]),
};

// ---------------------------------------------------------------------------------------------------------------------------
// pull: realms/<realm>/themes/<theme name>/<theme name>.json and the files of the pages
// ---------------------------------------------------------------------------------------------------------------------------
add(
  { id: 'themes pull: every realm', args: ['pull', 'themes'] },
  { id: 'themes pull: one realm', args: ['pull', 'themes', 'alpha'] },
  {
    id: 'themes pull: one realm, the folder of a theme exists already with a file that is not the theme',
    args: ['pull', 'themes', 'alpha'],
    files: { 'realms/alpha/themes/Zion/notes.txt': 'keep\n' },
  },
  {
    id: 'themes pull: the files of a pull of an earlier day are replaced',
    args: ['pull', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/Zion/accountFooter.html': 'old\n',
      'realms/alpha/themes/Zion/Zion.json': '{"old":true}\n',
    },
  },
  {
    id: 'themes pull: a theme by its id',
    args: ['pull', 'themes', 'alpha', '-i', 'matrix-id'],
  },
  {
    id: 'themes pull: a theme by its id that cannot be pulled',
    args: ['pull', 'themes', 'alpha', '-i', 'dots-id'],
    world: { alpha: [theme('dots-id', '..'), theme('ok-id', 'Ok')] },
  },
  {
    id: 'themes pull: a theme by its name',
    args: ['pull', 'themes', 'alpha', '-n', 'Oracle'],
  },
  {
    id: 'themes pull: a theme by its name, the option of the long form',
    args: ['pull', 'themes', 'alpha', '--theme-name', 'Zion'],
  },
  {
    id: 'themes pull: a theme by its id without a realm',
    args: ['pull', 'themes', '-i', 'matrix-id'],
  },
  {
    id: 'themes pull: a theme by its name without a realm',
    args: ['pull', 'themes', '-n', 'Neo'],
  },
  {
    id: 'themes pull: a theme by its id that the realm does not have',
    args: ['pull', 'themes', 'alpha', '-i', 'neo-id'],
  },
  {
    id: 'themes pull: a theme by its name that the realm does not have',
    args: ['pull', 'themes', 'alpha', '-n', 'Neo'],
  },
  {
    id: 'themes pull: a theme by its name that the realm does not have, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-n', 'Neo', '--allow-failures'],
  },
  {
    id: 'themes pull: a theme is named, another theme of the realm has a number for an id',
    args: ['pull', 'themes', 'alpha', '-n', 'Zion'],
    world: { alpha: [theme('zion-id', 'Zion'), { _id: 5, name: 'Bad' }] },
  },
  {
    id: 'themes pull: the root realm of a Cloud tenant is named',
    args: ['pull', 'themes', '/'],
  },
  {
    id: 'themes pull: a theme is named in the root realm of a Cloud tenant',
    args: ['pull', 'themes', '/', '-n', 'Zion'],
  },
  {
    id: 'themes pull: a theme is named by its id in the root realm of a Cloud tenant',
    args: ['pull', 'themes', '/', '-i', 'zion-id'],
  },
  {
    id: 'themes pull: a realm that has no themes',
    args: ['pull', 'themes', 'alpha'],
    world: { alpha: [], bravo: bravoThemes() },
  },
  {
    id: 'themes pull: every realm, one of them has no themes',
    args: ['pull', 'themes'],
    world: { alpha: [], bravo: bravoThemes() },
  },
  {
    id: 'themes pull: a tenant that holds no themes at all',
    args: ['pull', 'themes'],
    world: {},
  },
  {
    id: 'themes pull: a realm that the tenant does not list',
    args: ['pull', 'themes', 'charlie'],
  },
  {
    id: 'themes pull: the configuration of the themes cannot be read, one realm',
    args: ['pull', 'themes', 'alpha'],
    fake: { failRequests: [{ method: 'GET', path: 'ui/themerealm' }] },
  },
  {
    id: 'themes pull: the configuration of the themes cannot be read, every realm',
    args: ['pull', 'themes'],
    fake: { failRequests: [{ method: 'GET', path: 'ui/themerealm' }] },
  },
  {
    id: 'themes pull: the configuration of the themes cannot be read for the first realm only',
    args: ['pull', 'themes'],
    fake: { failRequests: [{ method: 'GET', path: 'ui/themerealm', nth: 1 }] },
  },
  {
    id: 'themes pull: the configuration of the themes cannot be read for the first realm only, with --allow-failures',
    args: ['pull', 'themes', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: 'ui/themerealm', nth: 1 }] },
  },
  {
    id: 'themes pull: the list of realms cannot be read',
    args: ['pull', 'themes'],
    fake: { failRequests: [{ method: 'GET', path: '/realms' }] },
  },
  {
    id: 'themes pull: the configuration of the themes cannot be read, a theme is named',
    args: ['pull', 'themes', 'alpha', '-n', 'Zion'],
    fake: { failRequests: [{ method: 'GET', path: 'ui/themerealm' }] },
  },
  {
    id: 'themes pull: the configuration of the themes cannot be read, a theme is named, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-n', 'Zion', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: 'ui/themerealm' }] },
  },
  {
    id: 'themes pull: the configuration of the themes cannot be read, a theme is named by its id, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-i', 'zion-id', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: 'ui/themerealm' }] },
  },
  {
    id: 'themes pull: a tenant that does not serve the configuration of the themes',
    args: ['pull', 'themes', 'alpha'],
    fake: { idmEntities: {} },
  },
  {
    id: 'themes pull: the ForgeOps root realm',
    args: ['pull', 'themes'],
    deploy: 'forgeops',
    world: {
      '/': [theme('root-id', 'Root', { isDefault: true })],
      ...defaultWorld(),
    },
  },
  {
    id: 'themes pull: the ForgeOps root realm, named',
    args: ['pull', 'themes', '/'],
    deploy: 'forgeops',
    world: {
      '/': [theme('root-id', 'Root', { isDefault: true })],
      ...defaultWorld(),
    },
  },
  {
    id: 'themes pull: the ForgeOps root realm, a theme named',
    args: ['pull', 'themes', '/', '-i', 'root-id'],
    deploy: 'forgeops',
    world: {
      '/': [theme('root-id', 'Root', { isDefault: true })],
      ...defaultWorld(),
    },
  }
);

// what a pull makes of a theme
add(
  {
    id: 'themes pull: a theme that holds a placeholder in its JSON and in a page',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('ph-id', 'Placeholder', {
          logo: 'https://${HOST}/logo.png',
          journeyFooter: '<p>${HOST}</p>',
        }),
      ],
    },
  },
  {
    id: 'themes pull: a theme that holds an ESV placeholder in its JSON',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [theme('esv-id', 'Esv', { logo: '&{esv.theme.logo}' })],
    },
  },
  {
    id: 'themes pull: a theme without an id',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [{ name: 'NoId', isDefault: false }, theme('ok-id', 'Ok')],
    },
  },
  {
    id: 'themes pull: a theme with a number for an id',
    args: ['pull', 'themes', 'alpha'],
    world: { alpha: [{ _id: 5, name: 'Number' }] },
  },
  {
    id: 'themes pull: a theme without a name',
    args: ['pull', 'themes', 'alpha'],
    world: { alpha: [{ _id: 'no-name-id' }, theme('ok-id', 'Ok')] },
  },
  {
    id: 'themes pull: a theme named like a path',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('slash-id', 'a/b'),
        theme('dots-id', '..'),
        theme('ok-id', 'Ok'),
      ],
    },
  },
  {
    id: 'themes pull: a theme whose name is long',
    args: ['pull', 'themes', 'alpha'],
    world: { alpha: [theme('long-id', 'L'.repeat(300))] },
  },
  {
    id: 'themes pull: two themes with one name',
    args: ['pull', 'themes', 'alpha'],
    world: { alpha: [theme('one-id', 'Same'), theme('two-id', 'Same')] },
  },
  {
    id: 'themes pull: two themes whose names differ only in case',
    args: ['pull', 'themes', 'alpha'],
    world: { alpha: [theme('one-id', 'same'), theme('two-id', 'SAME')] },
  },
  {
    id: 'themes pull: a locale that is named like a path',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('loc-id', 'Locale', {
          journeyFooter: {
            'en/US': '<p>a</p>',
            '..': '<p>b</p>',
            fr: '<p>c</p>',
          },
        }),
      ],
    },
  },
  {
    id: 'themes pull: a page that is not text',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('bad-id', 'Bad', { journeyFooter: 5 }),
        theme('ok-id', 'Ok'),
      ],
    },
  },
  {
    id: 'themes pull: a page of one locale that is not text',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('bad-id', 'Bad', { journeyFooter: { en: 5 } }),
        theme('ok-id', 'Ok'),
      ],
    },
  },
  {
    id: 'themes pull: the pages are base64 text that is not UTF-8 text',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('b64-id', 'Base', {
          journeyFooterScriptTag: b64('é€\n'),
          accountFooterScriptTag: 'QUJD',
        }),
      ],
    },
  },
  {
    id: 'themes pull: the members of a theme are in the order of the tenant, a page member after the others',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        {
          journeyFooter: '<p>f</p>',
          name: 'Order',
          zeta: 1,
          _id: 'order-id',
          alpha: 2,
          _rev: '7',
          isDefault: false,
        },
      ],
    },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: realms/<realm>/themes/<theme name>/<theme name>.json and the files of the pages
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'themes push: every realm',
    args: ['push', 'themes'],
    files: everything,
  },
  {
    id: 'themes push: one realm',
    args: ['push', 'themes', 'alpha'],
    files: everything,
  },
  {
    id: 'themes push: one realm, the files hold no final newline',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', alpha, { newline: false }),
  },
  {
    id: 'themes push: a theme by its id',
    args: ['push', 'themes', 'alpha', '-i', 'matrix-id'],
    files: everything,
  },
  {
    id: 'themes push: a theme by its name',
    args: ['push', 'themes', 'alpha', '-n', 'Oracle'],
    files: everything,
  },
  {
    id: 'themes push: a theme by its id, the realm is not named',
    args: ['push', 'themes', '-i', 'matrix-id'],
    files: everything,
  },
  {
    id: 'themes push: a theme by its name, the realm is not named',
    args: ['push', 'themes', '-n', 'Neo'],
    files: treeOf('bravo', [neo]),
  },
  {
    id: 'themes push: a theme by its id that no file holds',
    args: ['push', 'themes', 'alpha', '-i', 'neo-id'],
    files: everything,
  },
  {
    id: 'themes push: a theme by its name that no file holds',
    args: ['push', 'themes', 'alpha', '-n', 'Neo'],
    files: everything,
  },
  {
    id: 'themes push: a theme by its name that no file holds, with --allow-failures',
    args: ['push', 'themes', 'alpha', '-n', 'Neo', '--allow-failures'],
    files: everything,
  },
  {
    id: 'themes push: a theme by its id, a file next to it cannot be read',
    args: ['push', 'themes', 'alpha', '-i', 'matrix-id'],
    files: {
      ...everything,
      'realms/alpha/themes/Broken/Broken.json': '{ not json',
    },
  },
  {
    id: 'themes push: a theme by its name that no file holds, a file cannot be read',
    args: ['push', 'themes', 'alpha', '-n', 'Neo'],
    files: {
      ...everything,
      'realms/alpha/themes/Broken/Broken.json': '{ not json',
    },
  },
  {
    id: 'themes push: a theme is named, a folder next to it cannot be read and its name holds a control character',
    args: ['push', 'themes', 'alpha', '-n', 'Zion'],
    files: {
      ...treeOf('alpha', [zion]),
      'realms/alpha/themes/Bro\u001b[31mken/Bro\u001b[31mken.json':
        '{ not json',
    },
  },
  {
    id: 'themes push: the root realm of a Cloud tenant is named',
    args: ['push', 'themes', '/'],
    files: { ...everything, ...treeOf('root', [theme('root-id', 'Root')]) },
  },
  {
    id: 'themes push: the root realm of a Cloud tenant is named, and has no folder',
    args: ['push', 'themes', '/'],
    files: treeOf('alpha', alpha),
  },
  {
    id: 'themes push: a theme is named in the root realm of a Cloud tenant',
    args: ['push', 'themes', '/', '-n', 'Zion'],
    files: { ...everything, ...treeOf('root', [theme('root-id', 'Root')]) },
  },
  {
    id: 'themes push: the ForgeOps root realm is named, and has no folder',
    args: ['push', 'themes', '/'],
    deploy: 'forgeops',
    files: treeOf('alpha', alpha),
  },
  {
    id: 'themes push: a folder of the root realm among the realms of a Cloud tenant',
    args: ['push', 'themes'],
    files: { ...everything, ...treeOf('root', [theme('root-id', 'Root')]) },
  },
  {
    id: 'themes push: no folder of realms',
    args: ['push', 'themes'],
  },
  {
    id: 'themes push: no folder of realms, a realm is named',
    args: ['push', 'themes', 'alpha'],
  },
  {
    id: 'themes push: no folder of realms, a theme is named',
    args: ['push', 'themes', 'alpha', '-n', 'Zion'],
  },
  {
    id: 'themes push: a realm that is named has no folder of themes',
    args: ['push', 'themes', 'bravo'],
    files: treeOf('alpha', alpha),
  },
  {
    id: 'themes push: a realm that is not named has no folder of themes',
    args: ['push', 'themes'],
    files: treeOf('alpha', alpha),
    dirs: ['realms/bravo'],
  },
  {
    id: 'themes push: a realm that is not named has no folder of themes, with --allow-failures',
    args: ['push', 'themes', '--allow-failures'],
    files: treeOf('alpha', alpha),
    dirs: ['realms/bravo'],
  },
  {
    id: 'themes push: a folder of themes that is empty',
    args: ['push', 'themes', 'alpha'],
    dirs: ['realms/alpha/themes'],
  },
  {
    id: 'themes push: a realm that the tenant does not have',
    args: ['push', 'themes'],
    files: {
      ...everything,
      ...treeOf('charlie', [theme('charlie-id', 'Charlie')]),
    },
  },
  {
    id: 'themes push: the themes of the files are new to the tenant',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [
      theme('new-id', 'New'),
      theme('newer-id', 'Newer'),
    ]),
  },
  {
    id: 'themes push: the tenant holds no themes',
    args: ['push', 'themes'],
    files: everything,
    world: {},
  },
  {
    id: 'themes push: the files hold two default themes, the last one wins',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [
      theme('a-id', 'A', { isDefault: true }),
      theme('b-id', 'B', { isDefault: true }),
      theme('c-id', 'C', { isDefault: false }),
    ]),
  },
  {
    id: 'themes push: the names of the folders are not the order of the ids',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [
      theme('z-id', 'A', { isDefault: true }),
      theme('a-id', 'Z', { isDefault: true }),
      theme('7', 'M'),
      theme('1', 'N'),
    ]),
  },
  {
    id: 'themes push: a theme of the tenant that has a file replaces the one of the tenant, the others stay',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [
      theme('matrix-id', 'Matrix', { primaryColor: '#123456' }),
    ]),
  },
  {
    id: 'themes push: the pages are put into the theme, the script tags are encoded again',
    args: ['push', 'themes', 'alpha', '-n', 'Zion'],
    files: treeOf('alpha', [zion]),
  },
  {
    id: 'themes push: a page whose file holds a placeholder',
    args: ['push', 'themes', 'alpha'],
    files: {
      ...treeOf('alpha', [
        theme('ph-id', 'Placeholder', { journeyFooter: '<p>${HOST}</p>' }),
      ]),
    },
    env: { HOST: 'zion.example.com' },
  },
  {
    id: 'themes push: the JSON of a theme holds a placeholder that a value fills',
    args: ['push', 'themes', 'alpha', '-E', 'HOST=zion.example.com'],
    files: treeOf('alpha', [
      theme('ph-id', 'Placeholder', { logo: 'https://${HOST}/logo.png' }),
    ]),
  },
  {
    id: 'themes push: the JSON of a theme holds a placeholder that no value fills',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [
      theme('ph-id', 'Placeholder', { logo: 'https://${HOST}/logo.png' }),
    ]),
  },
  {
    id: 'themes push: the JSON of a theme holds an escaped placeholder',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/Esc/Esc.json': json({
        _id: 'esc-id',
        name: 'Esc',
        logo: 'https://\\\\${HOST}/logo.png',
      }),
    },
  },
  {
    id: 'themes push: the JSON of a theme holds an ESV placeholder that the tenant does not have',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [
      theme('esv-id', 'Esv', { logo: '&{esv.theme.logo}' }),
    ]),
  },
  {
    id: 'themes push: a page holds an ESV placeholder that the tenant does not have',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [
      theme('esv-id', 'Esv', { journeyFooter: '<p>&{esv.theme.page}</p>' }),
    ]),
  },
  {
    id: 'themes push: a page that a file does not hold',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/Gone/Gone.json': json({
        _id: 'gone-id',
        name: 'Gone',
        journeyFooter: { file: 'journeyFooter.html' },
      }),
      ...treeOf('alpha', [oracle]),
    },
  },
  {
    id: 'themes push: a page whose reference is a path that leaves the folder of the theme',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/Out/Out.json': json({
        _id: 'out-id',
        name: 'Out',
        journeyFooter: { file: '../../../../../etc/hostname' },
      }),
      ...treeOf('alpha', [oracle]),
    },
  },
  {
    id: 'themes push: a file that is not JSON',
    args: ['push', 'themes', 'alpha'],
    files: {
      ...treeOf('alpha', [oracle]),
      'realms/alpha/themes/Broken/Broken.json': '{ not json',
    },
  },
  {
    id: 'themes push: a folder of a theme without its JSON',
    args: ['push', 'themes', 'alpha'],
    files: {
      ...treeOf('alpha', [oracle]),
      'realms/alpha/themes/Empty/notes.txt': 'nothing\n',
    },
  },
  {
    id: 'themes push: a file that is not a folder next to the folders of the themes',
    args: ['push', 'themes', 'alpha'],
    files: {
      ...treeOf('alpha', [oracle]),
      'realms/alpha/themes/readme.txt': 'x\n',
    },
  },
  {
    id: 'themes push: a theme without an id',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/NoId/NoId.json': json({
        name: 'NoId',
        isDefault: false,
      }),
      ...treeOf('alpha', [oracle]),
    },
  },
  {
    id: 'themes push: a theme with a number for an id',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/Number/Number.json': json({
        _id: 5,
        name: 'Number',
      }),
      ...treeOf('alpha', [oracle]),
    },
  },
  {
    id: 'themes push: a theme without a name',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/NoName/NoName.json': json({ _id: 'no-name-id' }),
      ...treeOf('alpha', [oracle]),
    },
  },
  {
    id: 'themes push: two folders that hold one id',
    args: ['push', 'themes', 'alpha'],
    files: {
      ...treeOf('alpha', [theme('same-id', 'One'), theme('same-id', 'Two')]),
      ...treeOf('alpha', [oracle]),
    },
  },
  {
    id: 'themes push: two folders that hold one id, the id is named',
    args: ['push', 'themes', 'alpha', '-i', 'same-id'],
    files: treeOf('alpha', [theme('same-id', 'One'), theme('same-id', 'Two')]),
  },
  {
    id: 'themes push: two folders that hold one name',
    args: ['push', 'themes', 'alpha'],
    files: {
      ...treeOf('alpha', [theme('one-id', 'Same')]),
      ...treeOf('alpha', [theme('two-id', 'Same')], { folder: 'Same-copy' }),
    },
  },
  {
    id: 'themes push: the folder of a theme is not named like the theme',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [oracle], { folder: 'whatever' }),
  },
  {
    id: 'themes push: the folder of a theme is not named like the theme, the theme is named',
    args: ['push', 'themes', 'alpha', '-n', 'Oracle'],
    files: treeOf('alpha', [oracle], { folder: 'whatever' }),
  },
  {
    id: 'themes push: a theme that holds a nested object in a member that holds pages',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/Odd/Odd.json': json({
        _id: 'odd-id',
        name: 'Odd',
        journeyFooter: ['<p>a list</p>'],
      }),
    },
  },
  {
    id: 'themes push: a page that is a text in the JSON',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/Text/Text.json': json({
        _id: 'text-id',
        name: 'Text',
        journeyFooter: '<p>kept as it is</p>',
        journeyFooterScriptTag: 'bm90IGEgZmlsZQ==',
      }),
    },
  },
  {
    id: 'themes push: the write of a realm is refused by the tenant',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', alpha),
    fake: { failRequests: [{ method: 'PUT', path: 'ui/themerealm' }] },
  },
  {
    id: 'themes push: the write of the first realm is refused by the tenant, the other realm is written',
    args: ['push', 'themes'],
    files: everything,
    fake: { failRequests: [{ method: 'PUT', path: 'ui/themerealm', nth: 1 }] },
  },
  {
    id: 'themes push: the write of the first realm is refused by the tenant, with --allow-failures',
    args: ['push', 'themes', '--allow-failures'],
    files: everything,
    fake: { failRequests: [{ method: 'PUT', path: 'ui/themerealm', nth: 1 }] },
  },
  {
    id: 'themes push: the read of the themes of a realm is refused by the tenant',
    args: ['push', 'themes'],
    files: everything,
    fake: { failRequests: [{ method: 'GET', path: 'ui/themerealm', nth: 1 }] },
  },
  {
    id: 'themes push: a tenant that does not serve the configuration of the themes',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', alpha),
    fake: { idmEntities: {} },
  },
  {
    id: 'themes push: the ForgeOps root realm',
    args: ['push', 'themes'],
    deploy: 'forgeops',
    files: {
      ...everything,
      ...treeOf('root', [theme('root-id', 'Root', { isDefault: true })]),
    },
    world: { '/': [], ...defaultWorld() },
  },
  {
    id: 'themes push: the ForgeOps root realm, named',
    args: ['push', 'themes', '/'],
    deploy: 'forgeops',
    files: {
      ...everything,
      ...treeOf('root', [theme('root-id', 'Root', { isDefault: true })]),
    },
    world: { '/': [], ...defaultWorld() },
  },
  {
    id: 'themes push: the ForgeOps root realm, a theme named',
    args: ['push', 'themes', '/', '-i', 'root-id'],
    deploy: 'forgeops',
    files: {
      ...everything,
      ...treeOf('root', [theme('root-id', 'Root', { isDefault: true })]),
    },
    world: { '/': [], ...defaultWorld() },
  },
  {
    id: 'themes push: a link in the folder of a realm leads out of the tree',
    args: ['push', 'themes'],
    files: treeOf('alpha', [oracle]),
    outside: {
      'outside-themes/Out/Out.json': json({ _id: 'out-id', name: 'Out' }),
    },
    links: { 'realms/bravo': 'outside-themes' },
  },
  {
    id: 'themes push: a link in the folder of the themes of a realm leads out of the tree',
    args: ['push', 'themes', 'alpha'],
    outside: {
      'outside-themes/Out/Out.json': json({ _id: 'out-id', name: 'Out' }),
    },
    links: { 'realms/alpha/themes': 'outside-themes' },
  },
  {
    id: 'themes push: a link in the folder of a theme leads out of the tree',
    args: ['push', 'themes', 'alpha'],
    files: treeOf('alpha', [oracle]),
    outside: {
      'outside-themes/Out.json': json({ _id: 'out-id', name: 'Out' }),
    },
    links: { 'realms/alpha/themes/Out': 'outside-themes' },
  },
  {
    id: 'themes push: the file of a page is a link that leads out of the tree',
    args: ['push', 'themes', 'alpha'],
    files: {
      'realms/alpha/themes/Out/Out.json': json({
        _id: 'out-id',
        name: 'Out',
        journeyFooter: { file: 'journeyFooter.html' },
      }),
    },
    outside: { 'outside-page.html': '<p>outside</p>\n' },
    links: {
      'realms/alpha/themes/Out/journeyFooter.html': 'outside-page.html',
    },
  }
);

// a pull and a push of the same tree: what a pull wrote is what a push reads
add({
  id: 'themes push: the pages that a pull wrote',
  args: ['push', 'themes', 'alpha'],
  files: treeOf('alpha', [
    theme('rt-id', 'RoundTrip', {
      accountFooter: '<p>a</p>',
      journeyFooter: { en: '<p>en</p>', fr: '<p>fr</p>' },
      journeyFooterScriptTag: b64('<script>1</script>'),
    }),
  ]),
});

// ---------------------------------------------------------------------------------------------------------------------------
// names of every shape (the rows that follow have no old-code recording: the mock tests that held them went with the code that
// they tested)
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'themes pull: names that are device names, end with a dot or a blank, or start with dots',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('con-id', 'CON'),
        theme('dot-id', 'a.'),
        theme('blank-id', 'a '),
        theme('dots-id', '..foo'),
        theme('hidden-id', '.hidden'),
      ],
    },
  },
  {
    id: 'themes pull: names that hold a backslash, a newline, a NUL or a drive letter',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('back-id', 'a\\b'),
        theme('line-id', 'a\nb'),
        theme('nul-id', 'a\u0000b'),
        theme('drive-id', 'C:x'),
        theme('ok-id', 'Ok'),
      ],
    },
  },
  {
    id: 'themes pull: names that are one dot, empty, or dots that are percent-encoded',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('dot-id', '.'),
        theme('empty-id', ''),
        theme('pct-id', '%2e%2e'),
        theme('ok-id', 'Ok'),
      ],
    },
  },
  {
    id: 'themes pull: two names that differ only in Unicode form',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [theme('nfc-id', '\u00e9'), theme('nfd-id', 'e\u0301')],
    },
  },
  {
    id: 'themes pull: locales that are device names, dots, empty or the same in another case',
    args: ['pull', 'themes', 'alpha'],
    world: {
      alpha: [
        theme('loc-id', 'Locale', {
          journeyFooter: {
            CON: '<p>a</p>',
            '.': '<p>b</p>',
            '': '<p>c</p>',
            en: '<p>d</p>',
            EN: '<p>e</p>',
          },
        }),
      ],
    },
  },
  {
    id: 'themes pull: realms whose names are paths',
    args: ['pull', 'themes'],
    fake: { realms: ['alpha', '..', 'a/b', 'CON'] },
    world: { alpha: alphaThemes() },
  },
  {
    id: 'themes push: the realm that is named is not a name',
    args: ['push', 'themes', '..'],
    files: treeOf('alpha', alphaThemes()),
  },
  {
    id: 'themes push: a file among the realms',
    args: ['push', 'themes'],
    files: {
      'realms/notes.txt': 'keep\n',
      ...treeOf('alpha', alphaThemes()),
    },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// named pulls and pushes next to what cannot be used (recorded before the pull and the push use the selector of the library)
// ---------------------------------------------------------------------------------------------------------------------------

/** Two themes of one realm whose names give one folder name: the theme whose id sorts first keeps it. */
const clashingThemes = () => ({
  alpha: [theme('a-id', 'same'), theme('b-id', 'SAME')],
});

/** A realm with two plain themes, and the files of them. */
const fewThemes = () => ({
  alpha: [theme('oracle-id', 'Oracle'), theme('matrix-id', 'Matrix')],
});
const few = treeOf('alpha', fewThemes().alpha);

/** A tenant with one theme whose name is no name of a folder, and a good one. */
const unusableThemes = () => ({
  alpha: [theme('dots-id', '..'), theme('ok-id', 'Ok')],
});

add(
  {
    id: 'themes pull: a theme by its id that cannot be pulled, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-i', 'dots-id', '--allow-failures'],
    world: unusableThemes(),
  },
  {
    id: 'themes pull: a theme by its name that cannot be pulled',
    args: ['pull', 'themes', 'alpha', '-n', '..'],
    world: unusableThemes(),
  },
  {
    id: 'themes pull: a theme by its name that cannot be pulled, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-n', '..', '--allow-failures'],
    world: unusableThemes(),
  },
  {
    id: 'themes pull: a theme by its id that the realm does not have, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-i', 'neo-id', '--allow-failures'],
    world: fewThemes(),
  },
  {
    id: 'themes pull: a theme by its name that another theme keeps the folder of',
    args: ['pull', 'themes', 'alpha', '-n', 'SAME'],
    world: clashingThemes(),
  },
  {
    id: 'themes pull: a theme by its name that another theme keeps the folder of, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-n', 'SAME', '--allow-failures'],
    world: clashingThemes(),
  },
  {
    id: 'themes pull: a theme by its id that another theme keeps the folder of, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-i', 'b-id', '--allow-failures'],
    world: clashingThemes(),
  },
  {
    id: 'themes pull: a theme by its name that keeps the folder of another theme',
    args: ['pull', 'themes', 'alpha', '-n', 'same'],
    world: clashingThemes(),
  },
  {
    id: 'themes pull: a theme by its id that keeps the folder of another theme',
    args: ['pull', 'themes', 'alpha', '-i', 'a-id'],
    world: clashingThemes(),
  },
  {
    id: 'themes pull: two themes with one name, the name is named',
    args: ['pull', 'themes', 'alpha', '-n', 'Same'],
    world: { alpha: [theme('one-id', 'Same'), theme('two-id', 'Same')] },
  },
  {
    id: 'themes pull: two themes with one id, the id is named',
    args: ['pull', 'themes', 'alpha', '-i', 'one-id'],
    world: { alpha: [theme('one-id', 'First'), theme('one-id', 'Second')] },
  },
  {
    id: 'themes pull: themes named like members of an object, one of them is named',
    args: ['pull', 'themes', 'alpha', '-n', '__proto__'],
    world: {
      alpha: [theme('proto-id', '__proto__'), theme('ctor-id', 'constructor')],
    },
  },
  {
    id: 'themes pull: a theme is named by its id, another theme of the realm has no id',
    args: ['pull', 'themes', 'alpha', '-i', 'zion-id'],
    world: {
      alpha: [theme('zion-id', 'Zion'), { name: 'NoId', isDefault: false }],
    },
  },
  {
    id: 'themes pull: a theme is named, a page of another theme is not text',
    args: ['pull', 'themes', 'alpha', '-n', 'Ok'],
    world: {
      alpha: [
        theme('bad-id', 'Bad', { journeyFooter: 5 }),
        theme('ok-id', 'Ok'),
      ],
    },
  },
  {
    id: 'themes pull: a theme is named whose page is not text, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-n', 'Bad', '--allow-failures'],
    world: {
      alpha: [
        theme('bad-id', 'Bad', { journeyFooter: 5 }),
        theme('ok-id', 'Ok'),
      ],
    },
  },
  {
    id: 'themes pull: a theme is named and its file cannot be written, with --allow-failures',
    exit: 1,
    args: ['pull', 'themes', 'alpha', '-n', 'Oracle', '--allow-failures'],
    world: fewThemes(),
    dirs: ['realms/alpha/themes/Oracle/Oracle.json'],
  },
  {
    id: 'themes push: a theme by its name, a folder next to it has no JSON',
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Oracle'],
    files: few,
    dirs: ['realms/alpha/themes/Empty'],
  },
  {
    id: 'themes push: a theme by its name that no file holds, a folder has no JSON, with --allow-failures',
    exit: 1,
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Neo', '--allow-failures'],
    files: few,
    dirs: ['realms/alpha/themes/Empty'],
  },
  {
    id: 'themes push: a theme by its name, a folder next to it holds a theme without an id',
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Oracle'],
    files: {
      ...few,
      'realms/alpha/themes/NoId/NoId.json': json({ name: 'NoId' }),
    },
  },
  {
    id: 'themes push: a theme by its name that no file holds, a folder holds a theme without an id, with --allow-failures',
    exit: 1,
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Neo', '--allow-failures'],
    files: {
      ...few,
      'realms/alpha/themes/NoId/NoId.json': json({ name: 'NoId' }),
    },
  },
  {
    id: 'themes push: a theme by its name that no file holds, a file cannot be read, with --allow-failures',
    exit: 1,
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Neo', '--allow-failures'],
    files: {
      ...few,
      'realms/alpha/themes/Broken/Broken.json': '{ not json',
    },
  },
  {
    id: 'themes push: a theme by its name whose page is not there, with --allow-failures',
    exit: 1,
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Out', '--allow-failures'],
    files: {
      ...few,
      'realms/alpha/themes/Out/Out.json': json({
        _id: 'out-id',
        name: 'Out',
        journeyFooter: { file: 'journeyFooter.html' },
      }),
    },
  },
  {
    id: 'themes push: a theme by its name whose page leaves the folder, with --allow-failures',
    exit: 1,
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Out', '--allow-failures'],
    files: {
      ...few,
      'realms/alpha/themes/Out/Out.json': json({
        _id: 'out-id',
        name: 'Out',
        journeyFooter: { file: '../Matrix/Matrix.json' },
      }),
    },
  },
  {
    id: 'themes push: a theme by its name, a page of another theme leaves its folder',
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Oracle'],
    files: {
      ...few,
      'realms/alpha/themes/Out/Out.json': json({
        _id: 'out-id',
        name: 'Out',
        journeyFooter: { file: '../../../../outside.html' },
      }),
    },
  },
  {
    id: 'themes push: a theme by its name, its id is held by another folder too',
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Oracle'],
    files: {
      ...few,
      'realms/alpha/themes/Copy/Copy.json': json(
        theme('oracle-id', 'OracleCopy')
      ),
    },
  },
  {
    id: 'themes push: a theme by its name, two other folders hold one id',
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Oracle'],
    files: {
      ...few,
      'realms/alpha/themes/Copy/Copy.json': json(theme('matrix-id', 'Copy')),
    },
  },
  {
    id: 'themes push: a theme by its name that two folders hold, one of them shares its id with a third',
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Twin'],
    files: {
      'realms/alpha/themes/One/One.json': json(theme('one-id', 'Twin')),
      'realms/alpha/themes/Two/Two.json': json(theme('two-id', 'Twin')),
      'realms/alpha/themes/Three/Three.json': json(theme('one-id', 'Three')),
    },
  },
  {
    id: 'themes push: themes named like members of an object, one of them is named',
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', '__proto__'],
    files: {
      'realms/alpha/themes/One/One.json': json(theme('proto-id', '__proto__')),
      'realms/alpha/themes/Two/Two.json': json(theme('ctor-id', 'constructor')),
    },
  },
  {
    id: 'themes push: a theme by its name, the write is refused by the tenant, with --allow-failures',
    exit: 1,
    world: fewThemes(),
    args: ['push', 'themes', 'alpha', '-n', 'Oracle', '--allow-failures'],
    files: few,
    fake: { failRequests: [{ method: 'PUT', path: 'ui/themerealm' }] },
  },
  {
    id: 'themes push: every realm, a realm without themes after a realm whose write is refused',
    world: fewThemes(),
    args: ['push', 'themes'],
    files: {
      ...treeOf('alpha', [oracle]),
      'realms/bravo/notes.txt': 'keep\n',
    },
    fake: { failRequests: [{ method: 'PUT', path: 'ui/themerealm' }] },
  },
  {
    id: 'themes push: every realm, the folders of the realms in the order of their names with the root realm',
    world: fewThemes(),
    args: ['push', 'themes'],
    deploy: 'forgeops',
    files: {
      ...treeOf('zulu', [oracle]),
      ...treeOf('alpha', [matrix]),
      ...treeOf('root', [theme('root-id', 'Root')]),
    },
    fake: { failRequests: [{ method: 'PUT', path: 'ui/themerealm' }] },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// a sub-realm (frodo-cli#1812)
// ---------------------------------------------------------------------------------------------------------------------------
const subWorld = () => ({ 'alpha/sub': fewThemes().alpha });
const subTree = treeOf('alpha/sub', [oracle, matrix]);
add(
  {
    id: 'themes pull: a sub-realm',
    exit: 1,
    args: ['pull', 'themes', 'alpha/sub'],
    deploy: 'forgeops',
    world: subWorld(),
  },
  // the library handles no theme of a sub-realm: the themes are kept under the name of a realm, which another one can have too
  {
    id: 'themes push: a sub-realm',
    exit: 1,
    args: ['push', 'themes', 'alpha/sub'],
    deploy: 'forgeops',
    world: subWorld(),
    files: subTree,
  },
  {
    id: 'themes push: a theme by its name in a sub-realm',
    exit: 1,
    args: ['push', 'themes', 'alpha/sub', '-n', 'Oracle'],
    deploy: 'forgeops',
    world: subWorld(),
    files: subTree,
  }
);

defineTypeTable(
  'config pull and push of themes against a fake tenant',
  SCENARIOS,
  (scenario, forgeops) => {
    const world = scenario.world ?? defaultWorld();
    const named = Object.keys(world).filter(
      (realm) => realm !== '/' && realm.includes('/')
    );
    const realms = [...(forgeops ? ['/'] : []), ...REALMS, ...named];
    return {
      realms,
      idmEntities: {
        'ui/themerealm': { _id: 'ui/themerealm', realm: world },
      },
    };
  }
);
