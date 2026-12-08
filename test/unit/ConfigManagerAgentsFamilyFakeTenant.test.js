import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The agents family of the config-manager commands, driven as the real CLI of this checkout against a fake AM
 * (test/utils/FakeAm.mjs, in a separate process) through the real library: `config pull|push` of `oauth-cimd-profiles`,
 * `oauth-issuers`, `oauth-software-publishers` and `agents`, and the deprecated `oauth2-agents` that handles the agents
 * and the OAuth2 clients together. Every scenario is one run of one command. What a run did is pinned as a snapshot in two
 * parts: the exit code, the requests that reached the tenant (login left out, in order, with the body of a write) and the
 * files below the working directory; and, apart, what the command printed. The first part is the proof that a move of a
 * type onto the library's file-set functions changes nothing the tenant or the tree can see: a row of it that changes in
 * a commit is a change of behaviour and the commit says why. The second part moves where the library says a thing in
 * its own words.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of the agents family
 * were used (the base commit of the pull request that added this file), with the library 5.0.0-68. No tenant, no secret
 * (the key material below is made up), no master key, no terminal; a temporary HOME and working directory keep it away
 * from real profiles and files. The library 5.0.0-69 moved the AI agents out of its agent functions: the rows that look
 * an agent up by its id (-i) no longer send the request that lists the AI agents, and nothing else of them changed
 * (the exit code, the files and the text printed are the ones of 5.0.0-68).
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

/** The key of the service account of a Cloud tenant: made up for this process, the fake accepts any. */
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** The requests that are the login and not the command. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/oauth2\/authorize|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

const type = (id) => ({ _id: id, name: id, collection: true });

const cimd = (id, extra = {}) => ({
  _id: id,
  _type: type('CIMDProfile'),
  cimdConfig: {
    cimdClientIdUrlPatterns: [`https://${id}.example.com/*`],
    cimdSsrfProtectionEnabled: true,
  },
  ...extra,
});

const issuer = (id, extra = {}) => ({
  _id: id,
  _type: type('TrustedJwtIssuer'),
  issuer: `https://${id}.example.com`,
  allowedSubjects: [`${id}-subject`],
  ...extra,
});

const publisher = (id, extra = {}) => ({
  _id: id,
  _type: type('SoftwarePublisher'),
  issuer: `https://${id}.example.com`,
  ...extra,
});

const agent = (id, agentType, extra = {}) => ({
  _id: id,
  _type: type(agentType),
  description: `the object ${id}`,
  ...extra,
});

/** A key set with private material, made up. */
const PRIVATE_KEY_SET = JSON.stringify({
  keys: [{ kty: 'RSA', kid: 'zion-key', n: 'zion-n', e: 'AQAB', d: 'zion-d' }],
});

/** The tenant: for each realm the objects of each agent type. */
const world = () => ({
  alpha: {
    CIMDProfile: [cimd('zion-agents'), cimd('Zion-Tools')],
    TrustedJwtIssuer: [issuer('zion-issuer'), issuer('matrix-issuer')],
    SoftwarePublisher: [publisher('zion-publisher')],
    WebAgent: [agent('web-a', 'WebAgent')],
    IdentityGatewayAgent: [agent('gateway-a', 'IdentityGatewayAgent')],
    RemoteConsentAgent: [
      agent('consent-a', 'RemoteConsentAgent', {
        jwkSet: PRIVATE_KEY_SET,
      }),
    ],
    AIAgent: [agent('ai-a', 'AIAgent')],
    OAuth2Client: [agent('zion-client', 'OAuth2Client')],
  },
  bravo: {
    CIMDProfile: [cimd('bravo-profile')],
    TrustedJwtIssuer: [issuer('bravo-issuer')],
    SoftwarePublisher: [],
    SharedAgent: [agent('shared-b', 'SharedAgent')],
    '2.2_Agent': [agent('policy-b', '2.2_Agent')],
    OAuth2Client: [agent('bravo-client', 'OAuth2Client')],
  },
});

/** The same world without the types a deployment before PingAM 9.0 does not have. */
const oldWorld = () => {
  const w = world();
  for (const realm of Object.keys(w)) {
    delete w[realm].CIMDProfile;
    delete w[realm].SoftwarePublisher;
  }
  return w;
};

/** The same world without the AI agents. */
const worldWithoutAiAgents = () => {
  const w = world();
  for (const realm of Object.keys(w)) delete w[realm].AIAgent;
  return w;
};

const dir = (realm, agentType) =>
  `realms/${realm}/realm-config/agents/${agentType}`;

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The files of a tree of a push: `[path, object]` pairs. */
const tree = (...entries) =>
  Object.fromEntries(entries.map(([file, value]) => [file, json(value)]));

/** The objects as a pull writes them (the `_type` stays, the `_rev` does not). */
const plain = ({ _rev, ...rest }) => rest;

const OVERRIDES_FOR = {
  'oauth-cimd-profiles': {
    alpha: [
      {
        id: 'zion-agents',
        overrides: { cimdConfig: { cimdSsrfProtectionEnabled: false } },
      },
      { id: 'nobody', overrides: { description: 'nothing matches this' } },
    ],
  },
  'oauth-issuers': {
    alpha: [
      {
        id: 'zion-issuer',
        overrides: { issuer: '${ZION_ISSUER_URL}' },
      },
      { id: 'nobody', overrides: { issuer: 'x' } },
    ],
  },
  'oauth-software-publishers': {
    alpha: [
      {
        id: 'zion-publisher',
        overrides: { issuer: '${ZION_PUBLISHER_URL}' },
      },
      { id: 'nobody', overrides: { issuer: 'x' } },
    ],
  },
  aiagents: {
    alpha: [
      {
        id: 'ai-a',
        overrides: { description: '${AI_A_DESCRIPTION}' },
      },
      { id: 'nobody', overrides: { description: 'x' } },
    ],
  },
};

/** The commands of the family that have an agent type of their own: command word, agent type, the objects of alpha that the world holds, a made-up new one. */
const SPECS = [
  {
    word: 'oauth-cimd-profiles',
    agentType: 'CIMDProfile',
    ids: ['zion-agents', 'Zion-Tools'],
    other: 'bravo-profile',
    make: cimd,
    foreign: issuer('zion-foreign'),
    // the world without the type
    absent: oldWorld,
  },
  {
    word: 'oauth-issuers',
    agentType: 'TrustedJwtIssuer',
    ids: ['matrix-issuer', 'zion-issuer'],
    other: 'bravo-issuer',
    make: issuer,
    foreign: cimd('zion-foreign'),
    absent: null,
  },
  {
    word: 'oauth-software-publishers',
    agentType: 'SoftwarePublisher',
    ids: ['zion-publisher'],
    other: undefined,
    make: publisher,
    foreign: issuer('zion-foreign'),
    absent: oldWorld,
  },
  // new with the command that is named here: there is nothing of it on main to compare with
  {
    word: 'aiagents',
    agentType: 'AIAgent',
    ids: ['ai-a'],
    other: undefined,
    make: (id, extra) => agent(id, 'AIAgent', extra),
    foreign: issuer('zion-foreign'),
    absent: worldWithoutAiAgents,
  },
];

/**
 * The scenarios. Each is `{ id, args, files?, world?, fake?, cloud?, env? }`: `args` follow `frodo config`, the host is
 * added, and with a realm the host comes first. `files` is a tree that exists in the working directory before the run.
 */
const SCENARIOS = [];

for (const spec of SPECS) {
  const k = spec.word;
  const folder = (realm) => dir(realm, spec.agentType);
  const mine = (realm, id, extra) => [
    `${folder(realm)}/${id}.json`,
    plain(spec.make(id, extra)),
  ];
  // the pull
  SCENARIOS.push(
    { id: `${k} pull: every realm`, args: ['pull', k] },
    { id: `${k} pull: one realm`, args: ['pull', k], realm: 'alpha' },
    {
      id: `${k} pull: one object of one realm (-i)`,
      args: ['pull', k, '-i', spec.ids[spec.ids.length - 1]],
      realm: 'alpha',
    },
    {
      id: `${k} pull: one object (-n, the old name of -i), written in a folder that has a stray file`,
      args: ['pull', k, '-n', spec.ids[spec.ids.length - 1]],
      realm: 'alpha',
      files: { [`${folder('alpha')}/stray.json`]: '{ "stray": true }\n' },
    },
    {
      id: `${k} pull: an object that does not exist (-i)`,
      args: ['pull', k, '-i', 'no-such-object'],
      realm: 'alpha',
    },
    {
      id: `${k} pull: an id of another case is found by -i`,
      args: ['pull', k, '-i', spec.ids[0].toUpperCase()],
      realm: 'alpha',
    },
    {
      id: `${k} pull: -i without a realm needs a single one`,
      args: ['pull', k, '-i', spec.ids[0]],
    },
    {
      id: `${k} pull: the overrides file (one entry matches, one matches nothing)`,
      args: ['pull', k, '--config-file', 'overrides.json'],
      files: { 'overrides.json': json(OVERRIDES_FOR[k]) },
    },
    {
      id: `${k} pull: an overrides file that is not JSON`,
      args: ['pull', k, '--config-file', 'overrides.json'],
      files: { 'overrides.json': 'not json' },
    },
    {
      id: `${k} pull: an overrides file of the wrong shape`,
      args: ['pull', k, '--config-file', 'overrides.json'],
      files: { 'overrides.json': json({ alpha: 'zion' }) },
    },
    {
      id: `${k} pull: the realm list cannot be read`,
      args: ['pull', k],
      fake: {
        failRequests: [{ method: 'GET', path: '/json/global-config/realms' }],
      },
    },
    {
      id: `${k} pull: one object cannot be read`,
      args: ['pull', k],
      fake: {
        failRequests: [
          { method: 'GET', path: `/${spec.agentType}/${spec.ids[0]}` },
          { method: 'GET', path: `/${spec.agentType}?_queryFilter` },
        ],
      },
    },
    {
      id: `${k} pull: the root realm of a Cloud tenant has none`,
      args: ['pull', k],
      realm: '/',
      cloud: true,
    },
    {
      id: `${k} pull: every realm of a Cloud tenant`,
      args: ['pull', k],
      cloud: true,
    },
    {
      id: `${k} pull: an empty realm says so`,
      args: ['pull', k],
      realm: 'bravo',
      world: () => {
        const w = world();
        w.bravo[spec.agentType] = [];
        return w;
      },
    }
  );
  SCENARIOS.push({
    id: `${k} pull: ids that are not plain file names (a slash, a very long id, two that differ in case, a space)`,
    args: ['pull', k],
    realm: 'alpha',
    world: () => {
      const w = world();
      w.alpha[spec.agentType] = [
        'a/b',
        'x'.repeat(260),
        'Collide',
        'collide',
        'with space',
      ].map((id) => spec.make(id));
      return w;
    },
  });
  if (spec.absent) {
    SCENARIOS.push(
      {
        id: `${k} pull: a deployment that does not have the type`,
        args: ['pull', k],
        world: spec.absent,
      },
      {
        id: `${k} pull: a deployment that does not have the type, one object (-i)`,
        args: ['pull', k, '-i', spec.ids[0]],
        realm: 'alpha',
        world: spec.absent,
      }
    );
  }
  // the push
  const existing = mine('alpha', spec.ids[spec.ids.length - 1]);
  const fresh = mine('alpha', 'fresh-one', {
    description: 'a new one',
  });
  SCENARIOS.push(
    {
      id: `${k} push: one existing and one new object`,
      args: ['push', k],
      realm: 'alpha',
      files: tree(existing, fresh),
    },
    {
      id: `${k} push: two new objects and a second realm`,
      args: ['push', k],
      files: tree(
        mine('alpha', 'fresh-one'),
        mine('alpha', 'fresh-two'),
        [`${folder('bravo')}/fresh-three.json`, plain(spec.make('fresh-three'))]
      ),
    },
    {
      id: `${k} push: one file (-i) of a folder that holds two`,
      args: ['push', k, '-i', 'fresh-two'],
      realm: 'alpha',
      files: tree(mine('alpha', 'fresh-one'), mine('alpha', 'fresh-two')),
    },
    {
      id: `${k} push: a file that is not there (-i)`,
      args: ['push', k, '-i', 'fresh-nine'],
      realm: 'alpha',
      files: tree(mine('alpha', 'fresh-one')),
    },
    {
      id: `${k} push: -i without a realm needs a single one`,
      args: ['push', k, '-i', 'fresh-one'],
      files: tree(mine('alpha', 'fresh-one'), [
        `${folder('bravo')}/fresh-three.json`,
        plain(spec.make('fresh-three')),
      ]),
    },
    {
      id: `${k} push: there is no realms folder`,
      args: ['push', k],
      realm: 'alpha',
    },
    {
      id: `${k} push: the realm has no folder of the type`,
      args: ['push', k],
      realm: 'alpha',
      files: { 'realms/alpha/realm-config/agents/.keep': '' },
    },
    {
      id: `${k} push: a file of another _type is refused, the others are pushed`,
      args: ['push', k],
      realm: 'alpha',
      files: {
        ...tree(mine('alpha', 'fresh-one')),
        [`${folder('alpha')}/foreign.json`]: json(plain(spec.foreign)),
      },
    },
    {
      id: `${k} push: a file without an _id and a file that is not JSON`,
      args: ['push', k],
      realm: 'alpha',
      files: {
        ...tree(mine('alpha', 'fresh-one')),
        [`${folder('alpha')}/no-id.json`]: json({ description: 'no id' }),
        [`${folder('alpha')}/broken.json`]: '{ broken',
      },
    },
    {
      id: `${k} push: two files for ids that differ in case`,
      args: ['push', k],
      realm: 'alpha',
      files: {
        [`${folder('alpha')}/a-one.json`]: json(
          plain(spec.make('Fresh-Case'))
        ),
        [`${folder('alpha')}/b-two.json`]: json(
          plain(spec.make('fresh-case'))
        ),
      },
    },
    {
      id: `${k} push: a file whose _id is not one name`,
      args: ['push', k],
      realm: 'alpha',
      files: {
        ...tree(mine('alpha', 'fresh-one')),
        [`${folder('alpha')}/escape.json`]: json({
          ...plain(spec.make('x')),
          _id: '../escape',
        }),
      },
    },
    {
      id: `${k} push: a file without a _type is accepted`,
      args: ['push', k],
      realm: 'alpha',
      files: {
        [`${folder('alpha')}/fresh-one.json`]: json(
          (({ _type, ...rest }) => rest)(plain(spec.make('fresh-one')))
        ),
      },
    },
    {
      id: `${k} push: an id with a space, a bracket or a pipe`,
      args: ['push', k],
      realm: 'alpha',
      files: tree(mine('alpha', 'with space [and] a|pipe')),
    },
    {
      id: `${k} push: a placeholder is filled from -E`,
      args: ['push', k, '-E', 'ZION_NAME=filled'],
      realm: 'alpha',
      files: tree(
        mine('alpha', 'fresh-one', { description: '${ZION_NAME}' })
      ),
    },
    {
      id: `${k} push: a placeholder without a value`,
      args: ['push', k],
      realm: 'alpha',
      files: tree(
        mine('alpha', 'fresh-one', { description: '${ZION_MISSING}' })
      ),
    },
    {
      id: `${k} push: a write is refused by the tenant`,
      args: ['push', k],
      realm: 'alpha',
      files: tree(mine('alpha', 'fresh-one'), mine('alpha', 'fresh-two')),
      fake: {
        failRequests: [
          {
            method: 'PUT',
            path: `/${spec.agentType}/fresh-one`,
          },
        ],
      },
    },
    {
      id: `${k} push: a write is refused by the tenant and failures are allowed`,
      args: ['push', k, '--allow-failures'],
      realm: 'alpha',
      files: tree(mine('alpha', 'fresh-one'), mine('alpha', 'fresh-two')),
      fake: {
        failRequests: [
          {
            method: 'PUT',
            path: `/${spec.agentType}/fresh-one`,
          },
        ],
      },
    },
    {
      id: `${k} push: the root realm of a Cloud tenant has none`,
      args: ['push', k],
      realm: '/',
      cloud: true,
    }
  );
  if (spec.absent) {
    SCENARIOS.push(
      {
        id: `${k} push: a deployment that does not have the type`,
        args: ['push', k],
        realm: 'alpha',
        files: tree(mine('alpha', 'fresh-one')),
        world: spec.absent,
      },
      {
        id: `${k} push: a deployment that does not have the type, one file (-i)`,
        args: ['push', k, '-i', 'fresh-one'],
        realm: 'alpha',
        files: tree(mine('alpha', 'fresh-one')),
        world: spec.absent,
      }
    );
  }
}

// the publishers and the key set of a remote consent agent: a private member is never written
SCENARIOS.push(
  {
    id: 'oauth-software-publishers pull: a key set with a private member is a variable',
    args: ['pull', 'oauth-software-publishers'],
    realm: 'alpha',
    world: () => {
      const w = world();
      w.alpha.SoftwarePublisher = [
        publisher('zion-publisher', { jwkSet: PRIVATE_KEY_SET }),
      ];
      return w;
    },
  },
  {
    id: 'oauth-issuers pull: a key set with a private member is a variable',
    args: ['pull', 'oauth-issuers'],
    realm: 'alpha',
    world: () => {
      const w = world();
      w.alpha.TrustedJwtIssuer = [
        issuer('zion-issuer', { jwkSet: PRIVATE_KEY_SET }),
      ];
      return w;
    },
  },
  {
    id: 'oauth-issuers push: a variable that stands for a key set is filled with it',
    args: ['push', 'oauth-issuers', '-E', `ZION_ISSUER_JWKSET=${PRIVATE_KEY_SET}`],
    realm: 'alpha',
    files: tree([
      `${dir('alpha', 'TrustedJwtIssuer')}/zion-issuer.json`,
      plain(issuer('zion-issuer', { jwkSet: '${ZION_ISSUER_JWKSET}' })),
    ]),
  }
);

// the agents
const AGENTS_FILE = {
  alpha: {
    WebAgent: [
      { id: 'web-a', overrides: { description: '${WEB_DESCRIPTION}' } },
    ],
    RemoteConsentAgent: [{ id: 'consent-a' }],
    // types that have a command of their own: skipped with a warning
    CIMDProfile: [{ id: 'zion-agents' }],
    SoftwarePublisher: [{ id: 'zion-publisher' }],
    // the other family
    OAuth2Client: [{ id: 'zion-client' }],
  },
  bravo: {
    SharedAgent: [{ id: 'shared-b' }],
    '2.2_Agent': [{ id: 'nobody-here' }],
  },
  '/': {},
};

const AGENT_TREE = tree(
  [
    `${dir('alpha', 'WebAgent')}/web-a.json`,
    plain(agent('web-a', 'WebAgent', { description: 'a new description' })),
  ],
  [
    `${dir('alpha', 'WebAgent')}/web-new.json`,
    plain(agent('web-new', 'WebAgent')),
  ],
  [
    `${dir('alpha', 'IdentityGatewayAgent')}/gateway-a.json`,
    plain(agent('gateway-a', 'IdentityGatewayAgent')),
  ],
  [
    `${dir('bravo', 'SharedAgent')}/shared-b.json`,
    plain(agent('shared-b', 'SharedAgent')),
  ],
  // owned by other commands: skipped with a warning
  [
    `${dir('alpha', 'CIMDProfile')}/zion-agents.json`,
    plain(cimd('zion-agents')),
  ],
  [`${dir('alpha', 'AIAgent')}/ai-a.json`, plain(agent('ai-a', 'AIAgent'))],
  [
    `${dir('alpha', 'OAuth2Client')}/zion-client.json`,
    plain(agent('zion-client', 'OAuth2Client')),
  ]
);

for (const word of ['agents', 'oauth2-agents']) {
  SCENARIOS.push(
    { id: `${word} pull: every agent of every realm`, args: ['pull', word] },
    {
      id: `${word} pull: one realm`,
      args: ['pull', word],
      realm: 'alpha',
    },
    {
      id: `${word} pull: one agent (-i)`,
      args: ['pull', word, ...(word === 'agents' ? ['-i', 'web-a'] : [])],
      realm: 'alpha',
      skip: word === 'oauth2-agents',
    },
    {
      id: `${word} pull: an agent that no type holds (-i)`,
      args: ['pull', word, '-i', 'no-such-agent'],
      realm: 'alpha',
      skip: word === 'oauth2-agents',
    },
    {
      id: `${word} pull: -i without a realm needs a single one`,
      args: ['pull', word, '-i', 'web-a'],
      skip: word === 'oauth2-agents',
    },
    {
      id: `${word} pull: a config file names types and ids, with overrides`,
      args: ['pull', word, '--config-file', 'agents.json'],
      files: { 'agents.json': json(AGENTS_FILE) },
    },
    {
      id: `${word} pull: a config file of the wrong shape, in a folder named with a control character`,
      args: ['pull', word, '--config-file', 'd\u001b[31md/agents.json'],
      files: { 'd\u001b[31md/agents.json': json(['zion']) },
    },
    {
      id: `${word} pull: a config file that is not JSON`,
      args: ['pull', word, '--config-file', 'agents.json'],
      files: { 'agents.json': 'not json' },
    },
    ...[
      ['a type holds a string', { alpha: { WebAgent: 'web-a' } }],
      ['a realm holds a string', { alpha: 'zion' }],
      ['a realm holds a list', { alpha: ['zion'] }],
      ['the file is a list', ['zion']],
      ['a realm is named with a control character', { 'al\u001b[31mpha': 'zion' }],

      ['an entry has no id', { alpha: { WebAgent: [{ overrides: {} }] } }],
      [
        'the overrides of an entry are a list',
        { alpha: { WebAgent: [{ id: 'web-a', overrides: ['x'] }] } },
      ],
    ].map(([what, content]) => ({
      id: `${word} pull: a config file of the wrong shape (${what})`,
      args: ['pull', word, '--config-file', 'agents.json'],
      files: { 'agents.json': json(content) },
    })),
    {
      id: `${word} pull: a config file in which the type of another command holds a string is not looked at`,
      args: ['pull', word, '--config-file', 'agents.json'],
      files: {
        'agents.json': json({ alpha: { TrustedJwtIssuer: 'zion-issuer' } }),
      },
    },
    {
      id: `${word} pull: a config file in which the type OAuth2Client holds a string`,
      args: ['pull', word, '--config-file', 'agents.json'],
      files: {
        'agents.json': json({ alpha: { OAuth2Client: 'zion-client' } }),
      },
    },
    // an empty id is not a wrong shape: it is an id that is not one name, which is refused as any such id is
    ...['WebAgent', 'OAuth2Client'].map((agentType) => ({
      id: `${word} pull: a config file entry of the type ${agentType} with an empty id`,
      args: ['pull', word, '--config-file', 'agents.json'],
      files: { 'agents.json': json({ alpha: { [agentType]: [{ id: '' }] } }) },
    })),
    {
      id: `${word} pull: an agent cannot be read and failures are allowed`,
      args: ['pull', word, '--allow-failures'],
      fake: {
        failRequests: [{ method: 'GET', path: '/WebAgent/web-a' }],
      },
    },
    {
      id: `${word} pull: a Cloud tenant`,
      args: ['pull', word],
      cloud: true,
    },
    {
      id: `${word} push: the tree of agents`,
      args: ['push', word],
      files: AGENT_TREE,
    },
    {
      id: `${word} push: the tree of agents, one realm`,
      args: ['push', word],
      realm: 'alpha',
      files: AGENT_TREE,
    },
    {
      id: `${word} push: a file whose _type is another type, and one without an _id`,
      args: ['push', word],
      realm: 'alpha',
      files: {
        ...tree([
          `${dir('alpha', 'WebAgent')}/web-a.json`,
          plain(agent('web-a', 'WebAgent')),
        ]),
        [`${dir('alpha', 'WebAgent')}/wrong-type.json`]: json(
          plain(agent('wrong-type', 'SharedAgent'))
        ),
        [`${dir('alpha', 'WebAgent')}/no-id.json`]: json({
          description: 'no id',
        }),
      },
    },
    {
      id: `${word} push: there is no realms folder`,
      args: ['push', word],
    },
    {
      id: `${word} push: a write is refused and failures are allowed`,
      args: ['push', word, '--allow-failures'],
      files: AGENT_TREE,
      fake: {
        failRequests: [{ method: 'PUT', path: '/WebAgent/web-new' }],
      },
    }
  );
}

// what the files of the agents do on their way in and out: the names of the ids, the placeholders, the key sets, the files that are
// not agents (before the move the command did all of it itself, after it the library does)
const ODD_IDS = ['a/b', 'x'.repeat(260), 'Collide', 'collide', 'with space'];
for (const word of ['agents', 'oauth2-agents']) {
  SCENARIOS.push(
    {
      id: `${word} pull: ids that are not plain file names (a slash, a very long id, two that differ in case, a space)`,
      args: ['pull', word],
      realm: 'alpha',
      world: () => {
        const w = world();
        w.alpha.WebAgent = ODD_IDS.map((id) => agent(id, 'WebAgent'));
        return w;
      },
    },
    {
      id: `${word} pull: the root realm of a Cloud tenant has none`,
      args: ['pull', word],
      realm: '/',
      cloud: true,
    },
    {
      id: `${word} push: a placeholder is filled from the environment, and one without a value fails that file`,
      args: ['push', word, '-E', 'WEB_FILL=filled from the environment'],
      realm: 'alpha',
      files: tree(
        [
          `${dir('alpha', 'WebAgent')}/web-filled.json`,
          plain(
            agent('web-filled', 'WebAgent', { description: '${WEB_FILL}' })
          ),
        ],
        [
          `${dir('alpha', 'WebAgent')}/web-missing.json`,
          plain(
            agent('web-missing', 'WebAgent', {
              description: '${WEB_NOT_SET_ANYWHERE}',
            })
          ),
        ],
        [
          `${dir('alpha', 'IdentityGatewayAgent')}/gateway-a.json`,
          plain(agent('gateway-a', 'IdentityGatewayAgent')),
        ]
      ),
    },
    {
      id: `${word} push: the variable that a pull put in the place of a key set is filled with the key set as it is`,
      args: ['push', word, '-E', `CONSENT_A_JWKSET=${PRIVATE_KEY_SET}`],
      realm: 'alpha',
      files: tree([
        `${dir('alpha', 'RemoteConsentAgent')}/consent-a.json`,
        plain(
          agent('consent-a', 'RemoteConsentAgent', {
            jwkSet: '${CONSENT_A_JWKSET}',
          })
        ),
      ]),
    },
    {
      id: `${word} push: files that are not agents (a text file, a folder in a type folder, a file in the agents folder)`,
      args: ['push', word],
      realm: 'alpha',
      files: {
        ...tree([
          `${dir('alpha', 'WebAgent')}/web-a.json`,
          plain(agent('web-a', 'WebAgent')),
        ]),
        [`${dir('alpha', 'WebAgent')}/notes.txt`]: 'not an agent\n',
        [`${dir('alpha', 'WebAgent')}/sub/inner.json`]: json(
          plain(agent('inner', 'WebAgent'))
        ),
        'realms/alpha/realm-config/agents/stray.json': json(
          plain(agent('stray', 'WebAgent'))
        ),
      },
    },
    {
      id: `${word} push: a file whose _id is not a plain name, one without a _type, and one with another _id than its name`,
      args: ['push', word],
      realm: 'alpha',
      files: {
        [`${dir('alpha', 'WebAgent')}/odd-id.json`]: json(
          plain(agent('a/b', 'WebAgent'))
        ),
        [`${dir('alpha', 'WebAgent')}/no-type.json`]: json({
          _id: 'no-type',
          description: 'no type',
        }),
        [`${dir('alpha', 'WebAgent')}/other-name.json`]: json(
          plain(agent('named-inside', 'WebAgent'))
        ),
      },
    }
  );
}

// links in the tree of a push of the agents, and files that claim one id. A link that cannot be followed is a failed folder or file
// that the run names, as for the types that have a command of their own; a link that leads to something inside the tree is followed.
// A scenario names the files that lie outside the working directory (`outside`) and the links (`links`: where the link is, what it
// points to, with `<outside>` and `<work>` for the two folders).
const WEB_A = (id) => json(plain(agent(id, 'WebAgent')));
for (const word of ['agents', 'oauth2-agents']) {
  const folder = dir('alpha', 'WebAgent');
  SCENARIOS.push(
    {
      id: `${word} push: a type folder that is a link to a folder outside the tree`,
      args: ['push', word],
      realm: 'alpha',
      outside: { 'dir/zion-out.json': WEB_A('zion-out') },
      links: { [folder]: '<outside>/dir' },
    },
    {
      id: `${word} push: a type folder that is a link to a folder that is not there`,
      args: ['push', word],
      realm: 'alpha',
      links: { [folder]: '<outside>/none' },
    },
    {
      id: `${word} push: a type folder that is a link to a folder inside the tree`,
      args: ['push', word],
      realm: 'alpha',
      files: { 'stock/zion-in.json': WEB_A('zion-in') },
      links: { [folder]: '<work>/stock' },
    },
    {
      id: `${word} push: a file that is a link to a file outside the tree`,
      args: ['push', word],
      realm: 'alpha',
      files: { [`${folder}/zion-ok.json`]: WEB_A('zion-ok') },
      outside: { 'zion-out.json': WEB_A('zion-out') },
      links: { [`${folder}/zion-link.json`]: '<outside>/zion-out.json' },
    },
    {
      id: `${word} push: a file that is a link to a file inside the tree`,
      args: ['push', word],
      realm: 'alpha',
      files: {
        [`${folder}/zion-ok.json`]: WEB_A('zion-ok'),
        'stock/zion-in.json': WEB_A('zion-in'),
      },
      links: { [`${folder}/zion-link.json`]: '<work>/stock/zion-in.json' },
    },
    {
      id: `${word} push: two files of one type folder that hold the same _id`,
      args: ['push', word],
      realm: 'alpha',
      files: {
        [`${folder}/a-first.json`]: WEB_A('zion-dup'),
        [`${folder}/b-second.json`]: WEB_A('zion-dup'),
      },
    },
    {
      id: `${word} push: a link to a file of the same folder holds the same _id`,
      args: ['push', word],
      realm: 'alpha',
      files: { [`${folder}/real.json`]: WEB_A('zion-real') },
      links: { [`${folder}/zion-link.json`]: 'real.json' },
    },
    // an entry of the agents folder itself that is a link: the library reads every entry of that folder as the folder of an agent
    // type, so one that cannot be followed is named as a failed folder (as on `main`, which failed on it too), and a link to a
    // file inside the tree is a file and is left alone
    {
      id: `${word} push: an entry of the agents folder that is a link to a file that is not there`,
      args: ['push', word],
      realm: 'alpha',
      files: { [`${folder}/zion-ok.json`]: WEB_A('zion-ok') },
      links: { 'realms/alpha/realm-config/agents/notes.json': '<outside>/none.json' },
    },
    {
      id: `${word} push: an entry of the agents folder that is a link to a file outside the tree`,
      args: ['push', word],
      realm: 'alpha',
      files: { [`${folder}/zion-ok.json`]: WEB_A('zion-ok') },
      outside: { 'notes.json': '{}\n' },
      links: { 'realms/alpha/realm-config/agents/notes.json': '<outside>/notes.json' },
    },
    {
      id: `${word} push: an entry of the agents folder that is a link to a file inside the tree`,
      args: ['push', word],
      realm: 'alpha',
      files: {
        [`${folder}/zion-ok.json`]: WEB_A('zion-ok'),
        'stock/notes.json': '{}\n',
      },
      links: { 'realms/alpha/realm-config/agents/notes.json': '<work>/stock/notes.json' },
    }
  );
}

// the OAuth2 clients are the CLI's own: a link that resolves is followed, outside the tree too, as before; a folder of the clients that is a
// link to nowhere or round in a loop fails the command (as `main` did: listing it fails), where a folder that is not there is nothing to push
const CLIENT = (id) => json(plain(agent(id, 'OAuth2Client')));
for (const word of ['oauth-clients', 'oauth2-agents']) {
  const folder = dir('alpha', 'OAuth2Client');
  SCENARIOS.push(
    {
      id: `${word} push: the OAuth2Client folder is a link to a folder that is not there`,
      args: ['push', word],
      realm: 'alpha',
      files: { 'realms/alpha/stray.txt': 'stray' },
      links: { [folder]: '<outside>/none' },
    },
    {
      id: `${word} push: the OAuth2Client folder is a link to itself`,
      args: ['push', word],
      realm: 'alpha',
      files: { 'realms/alpha/stray.txt': 'stray' },
      links: { [folder]: 'OAuth2Client' },
    },
    {
      id: `${word} push: the OAuth2Client folder is a link to a folder outside the tree`,
      args: ['push', word],
      realm: 'alpha',
      outside: { 'dir/zion-out.json': CLIENT('zion-out') },
      links: { [folder]: '<outside>/dir' },
    },
    {
      id: `${word} push: there is no OAuth2Client folder`,
      args: ['push', word],
      realm: 'alpha',
      files: { 'realms/alpha/stray.txt': 'stray' },
    },
    // a realm without the folder does not end the run: the clients of the realms after it are pushed
    {
      id: `${word} push: a realm without an OAuth2Client folder, then a realm with one`,
      args: ['push', word],
      files: {
        'realms/alpha/stray.txt': 'stray',
        [`${dir('bravo', 'OAuth2Client')}/zion-bravo.json`]:
          CLIENT('zion-bravo'),
      },
    },
    // the folder is looked for with `lstat`: when what lies above it cannot be looked at, it is not there (a file where a folder
    // should be: ENOTDIR). The clients half asks nothing more than that, so nothing is pushed and the command ends with 0, as on `main`
    {
      id: `${word} push: realm-config is a file, not a folder`,
      args: ['push', word],
      realm: 'alpha',
      files: { 'realms/alpha/realm-config': 'not a folder' },
    }
  );
}

// the agents folder that is a link to nowhere or round in a loop: for the clients half it is a folder that is not there (nothing is
// pushed and the command ends with 0, as on `main`), where the agents of the library name the link and fail
for (const [what, target] of [
  ['to nowhere', '<outside>/none'],
  ['to itself', 'agents'],
]) {
  SCENARIOS.push(
    {
      id: `oauth-clients push: the agents folder is a link ${what}`,
      args: ['push', 'oauth-clients'],
      realm: 'alpha',
      files: { 'realms/alpha/stray.txt': 'stray' },
      links: { 'realms/alpha/realm-config/agents': target },
    },
    {
      id: `oauth2-agents push: the agents folder is a link ${what}`,
      args: ['push', 'oauth2-agents'],
      realm: 'alpha',
      files: { 'realms/alpha/stray.txt': 'stray' },
      links: { 'realms/alpha/realm-config/agents': target },
    }
  );
}

// the working directory of a push (-D) is the folder that the files and the links are looked at in
for (const word of ['agents', 'oauth2-agents']) {
  const folder = `deep/${dir('alpha', 'WebAgent')}`;
  SCENARIOS.push(
    {
      id: `${word} push: a type folder that is a link to a folder outside the working directory (-D)`,
      args: ['push', word, '-D', 'deep'],
      realm: 'alpha',
      outside: { 'dir/zion-out.json': WEB_A('zion-out') },
      links: { [folder]: '<outside>/dir' },
    },
    {
      id: `${word} push: a type folder that is a link to a folder inside the working directory (-D)`,
      args: ['push', word, '-D', 'deep'],
      realm: 'alpha',
      files: { 'deep/stock/zion-in.json': WEB_A('zion-in') },
      links: { [folder]: '<work>/deep/stock' },
    }
  );
}

// the AI agents have a command of their own: what the commands of the agent supertype (`agents`, `oauth2-agents`) do with the type (before, they pulled and pushed it)
const AI_AGENT_ENTRY = {
  alpha: { AIAgent: [{ id: 'ai-a', overrides: { description: '${AI_A_TEXT}' } }] },
};
for (const word of ['agents', 'oauth2-agents']) {
  SCENARIOS.push(
    {
      id: `${word} pull: a config file entry of the type AIAgent`,
      args: ['pull', word, '--config-file', 'agents.json'],
      files: { 'agents.json': json(AI_AGENT_ENTRY) },
    },
    {
      id: `${word} push: a folder that holds only AI agent files`,
      args: ['push', word],
      realm: 'alpha',
      files: tree([
        `${dir('alpha', 'AIAgent')}/ai-a.json`,
        plain(agent('ai-a', 'AIAgent')),
      ]),
    }
  );
}
SCENARIOS.push(
  {
    id: 'agents pull: one AI agent by its id (-i) is not found, and no request asks for the AI agents',
    args: ['pull', 'agents', '-i', 'ai-a'],
    realm: 'alpha',
    absent: ['/realm-config/agents/AIAgent'],
  },
  {
    id: 'oauth-clients push: the tree of agents with an AI agent folder and a client',
    args: ['push', 'oauth-clients'],
    realm: 'alpha',
    files: tree(
      [
        `${dir('alpha', 'AIAgent')}/ai-a.json`,
        plain(agent('ai-a', 'AIAgent')),
      ],
      [
        `${dir('alpha', 'OAuth2Client')}/zion-client.json`,
        plain(agent('zion-client', 'OAuth2Client')),
      ]
    ),
  }
);

// the OAuth2 clients are not part of this move: pinned so that the composition leaves them as they are
SCENARIOS.push(
  { id: 'oauth-clients pull: every realm', args: ['pull', 'oauth-clients'] },
  // the shape of the config file is checked for this command too: a realm that is not an object of agent types, and a file
  // that is not an object, were taken for empty before
  ...[
    ['a realm holds a string', { alpha: 'zion' }],
    ['the file is a list', ['zion']],
  ].map(([what, content]) => ({
    id: `oauth-clients pull: a config file of the wrong shape (${what})`,
    args: ['pull', 'oauth-clients', '--config-file', 'agents.json'],
    files: { 'agents.json': json(content) },
  })),
  {
    id: 'oauth-clients push: one client',
    args: ['push', 'oauth-clients'],
    realm: 'alpha',
    files: tree([
      `${dir('alpha', 'OAuth2Client')}/zion-client.json`,
      plain(agent('zion-client', 'OAuth2Client')),
    ]),
  }
);

/** Every file under a folder, relative to it, with its content. */
function treeOf(root) {
  const result = {};
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) result[path.relative(root, full)] = '<link>';
      else if (entry.isDirectory()) walk(full);
      else result[path.relative(root, full)] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(root);
  return Object.fromEntries(Object.entries(result).sort());
}

/** Every folder under a folder that has nothing in it, relative to it. */
function emptyFoldersOf(root) {
  const result = [];
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    if (entries.length === 0 && current !== root) {
      result.push(path.relative(root, current));
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.join(current, entry.name));
    }
  };
  walk(root);
  return result.sort();
}

suite('the agents family of config-manager against a fake tenant', () => {
  let home;
  let work;
  let outside;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-family-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-family-work-'));
    // a folder beside the working directory, for the files that a link leads out to
    outside = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-family-outside-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  /** Runs one scenario and answers what it did, in a form that does not depend on the machine. */
  async function run(scenario) {
    const record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      journey: scenario.cloud ? 'service-account' : 'password',
      recordPath: record,
      recordHeaders: ['content-type'],
      realms: ['alpha', 'bravo'],
      agents: (scenario.world ?? world)(),
      ...scenario.fake,
    });
    for (const [file, text] of Object.entries(scenario.files ?? {})) {
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.writeFileSync(path.join(work, file), text);
    }
    for (const [file, text] of Object.entries(scenario.outside ?? {})) {
      fs.mkdirSync(path.dirname(path.join(outside, file)), { recursive: true });
      fs.writeFileSync(path.join(outside, file), text);
    }
    for (const [link, target] of Object.entries(scenario.links ?? {})) {
      fs.mkdirSync(path.dirname(path.join(work, link)), { recursive: true });
      fs.symlinkSync(
        target.replace('<outside>', outside).replace('<work>', work),
        path.join(work, link)
      );
    }
    const before = treeOf(work);
    const foldersBefore = emptyFoldersOf(work);
    const host = `http://127.0.0.1:${fakeAm.port}/am`;
    const args = [
      'config',
      scenario.args[0],
      scenario.args[1],
      host,
      ...(scenario.realm ? [scenario.realm] : []),
      ...scenario.args.slice(2),
      ...(scenario.cloud
        ? ['--type', 'cloud']
        : ['-m', 'classic']),
    ];
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, args, {
        cwd: work,
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          FRODO_USERNAME: 'someone',
          FRODO_PASSWORD: 'secret',
          FRODO_TEST: '1',
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          NODE_OPTIONS: '',
          NO_COLOR: '1',
          ...(scenario.cloud
            ? { FRODO_SA_ID: 'test-account', FRODO_SA_JWK: serviceAccountJwk }
            : {}),
          ...scenario.env,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, stdout, stderr }));
    });
    const requests = readRequests(record)
      .filter(({ url }) => !LOGIN.test(url))
      .map(
        ({ method, url, body }) =>
          `${method} ${decodeURIComponent(url).replace(/^.*\/json\//, '/json/')}${body ? ` ${body}` : ''}`
      );
    const after = treeOf(work);
    const emptyFolders = emptyFoldersOf(work).filter(
      (folder) => !foldersBefore.includes(folder)
    );
    // what the run wrote or changed, not what the scenario put there
    const files = Object.fromEntries(
      Object.entries(after).filter(([file, text]) => before[file] !== text)
    );
    const scrub = (text) =>
      text
        .split(work)
        .join('<work>')
        .split(outside)
        .join('<outside>')
        .split(String(fakeAm.port))
        .join('<port>')
        .split(os.tmpdir())
        .join('<tmp>');
    return {
      code: result.code,
      requests,
      files,
      emptyFolders,
      untouched: Object.keys(before).filter((file) => after[file] === before[file]),
      output: scrub(`${result.stdout}${result.stderr}`)
        .split('\n')
        .filter(
          (line) =>
            !/^$|ExperimentalWarning|trace-warnings|^Connected to|^Running frodo|^Logging in|^Warning:.*API version/.test(
              line
            )
        )
        .join('\n'),
    };
  }

  const scenarios = SCENARIOS.filter(({ skip }) => !skip);

  it('has one scenario per title', () => {
    const titles = scenarios.map(({ id }) => id);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it.each(scenarios.map((scenario) => [scenario.id, scenario]))(
    '%s',
    async (_title, scenario) => {
      const done = await run(scenario);
      // a request that the scenario says the library must not send
      for (const part of scenario.absent ?? []) {
        expect(
          done.requests.filter((request) => request.includes(part))
        ).toEqual([]);
      }
      expect({
        code: done.code,
        requests: done.requests,
        written: done.files,
        emptyFolders: done.emptyFolders,
        untouched: done.untouched,
      }).toMatchSnapshot('what the tenant and the tree saw');
      expect(done.output).toMatchSnapshot('what the command printed');
    },
    TIMEOUT
  );
});
