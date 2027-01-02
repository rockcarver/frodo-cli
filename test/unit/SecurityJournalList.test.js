import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import { state } from '@rockcarver/frodo-lib';
import { listSecurityJournal } from '../../src/ops/SecurityJournalOps.ts';

/**
 * `frodo security journal list`: what it shows of a journal file, and what it never shows. A journal holds the values
 * that mitigations changed and can be edited by anyone who can write it: no value is printed, every other text is shown
 * as text, and a URL is shown without its user information. The command reads files only.
 */
const HOST = 'https://openam-matrix.example.com/am';
const OTHER = 'https://openam-zion.example.com/am';
const COOKIE = 'SEC-ATH-1727D3FE';
const PKCE = 'SEC-OAU-0A1B2C3D';
const RUN_ONE = '7f3a2c10-5b8e-4d6a-9c1f-2e4b8a9d0c35';
const RUN_TWO = '11111111-2222-4333-8444-555555555555';

const entry = (id, over = {}) => ({
  id,
  run: RUN_ONE,
  findingId: COOKIE,
  realm: '/alpha',
  check: 'authn.tree-cookie-not-httponly',
  subject: { type: 'authn-settings', id: 'alpha' },
  status: 'applied',
  timestamp: '2027-01-02T03:04:05.000Z',
  credential: 'admin@example.com',
  versions: { lib: '5.0.0', catalogue: '1' },
  changes: [{ path: 'trees.x', from: 'OLD-VALUE', to: 'NEW-VALUE' }],
  reversible: true,
  ...over,
});

const ENTRIES = [
  entry('e1'),
  entry('e2', {
    findingId: PKCE,
    realm: '/bravo',
    check: 'oauth2.pkce-not-enforced',
    status: 'pending',
  }),
  entry('e3', { run: RUN_TWO, timestamp: '2027-01-03T23:59:59.999Z' }),
];

let work;
let previous;
let out;
let err;
let spies;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'frodo-journal-list-'));
  previous = {
    host: state.getHost(),
    profiles: state.getConnectionProfilesPath(),
    directory: state.getDirectory(),
  };
  state.setConnectionProfilesPath(join(work, 'Connections.json'));
  state.setDirectory(work);
  state.setHost(HOST);
  out = [];
  err = [];
  spies = [
    jest.spyOn(console, 'log').mockImplementation((text) => out.push(text)),
    jest.spyOn(console, 'error').mockImplementation((text) => err.push(text)),
    jest.spyOn(process.stdout, 'write').mockImplementation((text) => {
      out.push(String(text));
      return true;
    }),
    jest.spyOn(process.stderr, 'write').mockImplementation((text) => {
      err.push(String(text));
      return true;
    }),
  ];
});

afterEach(() => {
  for (const spy of spies) spy.mockRestore();
  state.setHost(previous.host);
  state.setDirectory(previous.directory);
  state.setConnectionProfilesPath(previous.profiles);
  rmSync(work, { recursive: true, force: true });
});

// eslint-disable-next-line no-control-regex -- strips colour codes
const plain = (text) => String(text).replace(/\x1b\[[0-9;]*m/g, '');
const stdout = () => plain(out.join('\n'));
const stderr = () => plain(err.join('\n'));

/** Writes a journal file of the host; `name` is relative to the working directory of the run. */
function journal(name, entries = ENTRIES, host = HOST) {
  mkdirSync(join(work, '.frodo/security-scan'), { recursive: true });
  writeFileSync(
    join(work, name),
    JSON.stringify({
      schema: 1,
      host,
      deployment: 'cloud',
      journal: { schema: 1, entries },
    })
  );
  return name;
}

const DEFAULT = '.frodo/security-scan/openam-matrix.example.com-am.journal.json';

describe('what is printed', () => {
  test('the id of each finding once, one to a line, oldest first', async () => {
    journal(DEFAULT);
    await expect(listSecurityJournal({})).resolves.toBe(true);
    expect(stdout().trim().split('\n')).toEqual([COOKIE, PKCE]);
  });

  test('with -l a table of every change, its time in UTC and the run id in full', async () => {
    journal(DEFAULT);
    await expect(listSecurityJournal({ long: true })).resolves.toBe(true);
    const text = stdout();
    for (const heading of [
      'Changed (UTC)',
      'Finding',
      'Check',
      'Realm',
      'Status',
      'Run',
    ])
      expect(text).toContain(heading);
    const rows = text.split('\n').filter((line) => line.includes('SEC-'));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('2027-01-02 03:04:05');
    expect(rows[0]).toContain(RUN_ONE);
    expect(rows[1]).toContain('pending');
    expect(rows[2]).toContain('2027-01-03 23:59:59');
    expect(rows[2]).toContain(RUN_TWO);
    expect(text).not.toContain('admin@example.com');
  });

  test('with --json the subject and the credential too', async () => {
    journal(DEFAULT);
    await expect(listSecurityJournal({ json: true })).resolves.toBe(true);
    const result = JSON.parse(stdout());
    expect(result).toMatchObject({ host: HOST, deployment: 'cloud' });
    expect(result.entries).toHaveLength(3);
    expect(result.entries[0]).toEqual({
      timestamp: '2027-01-02T03:04:05.000Z',
      findingId: COOKIE,
      check: 'authn.tree-cookie-not-httponly',
      realm: '/alpha',
      status: 'applied',
      run: RUN_ONE,
      subject: { type: 'authn-settings', id: 'alpha' },
      credential: 'admin@example.com',
    });
  });

  test.each([[{}], [{ long: true }], [{ json: true }]])(
    'never a value of a change, with %p',
    async (options) => {
      journal(DEFAULT);
      await listSecurityJournal(options);
      expect(stdout() + stderr()).not.toContain('OLD-VALUE');
      expect(stdout() + stderr()).not.toContain('NEW-VALUE');
    }
  );

  test('text of the file as text, and a URL without its user information', async () => {
    const hostile = 'x\u001b]0;owned\u0007\u202e';
    journal(
      DEFAULT,
      [
        entry('e1', {
          check: `check${hostile}`,
          subject: {
            type: 'oauth2client',
            id: 'https://someone:s3cret@client.example.com/app',
          },
          credential: `https://admin:pa55@openam-matrix.example.com/am${hostile}`,
        }),
      ],
      'https://someone:s3cret@openam-zion.example.com/am'
    );
    for (const options of [{ long: true }, { json: true }, {}])
      await listSecurityJournal(options);
    const raw = out.join('\n') + err.join('\n');
    expect(raw).not.toContain('s3cret');
    expect(raw).not.toContain('pa55');
    expect(raw).not.toContain('\u001b]0;');
    expect(raw).not.toContain('\u0007');
    expect(raw).not.toContain('\u202e');
    expect(stdout()).toContain('check');
    expect(stdout()).toContain('https://client.example.com/app');
    expect(stderr()).toContain(`made for ${OTHER}`);
  });

  test('a journal of another environment, with the host that it was made for', async () => {
    journal('zion.journal.json', ENTRIES, OTHER);
    await expect(
      listSecurityJournal({ file: 'zion.journal.json' })
    ).resolves.toBe(true);
    expect(stderr()).toContain(`made for ${OTHER} (cloud)`);
    expect(stdout()).toContain(COOKIE);
  });
});

describe('what is listed', () => {
  test.each([
    [{ realm: 'bravo' }, [PKCE]],
    [{ realm: '/alpha' }, [COOKIE]],
    [{ realm: '__default__realm__' }, [COOKIE, PKCE]],
    [{ findingIds: [PKCE] }, [PKCE]],
    [{ findingIds: [PKCE, COOKIE] }, [COOKIE, PKCE]],
    [{ runId: RUN_TWO }, [COOKIE]],
    [{ runId: RUN_TWO, findingIds: [PKCE] }, []],
  ])('%p', async (options, ids) => {
    journal(DEFAULT);
    await expect(listSecurityJournal(options)).resolves.toBe(true);
    expect(stdout().split('\n').filter(Boolean)).toEqual(ids);
    if (!ids.length)
      expect(stderr()).toContain('No entry of the journal matches.');
  });
});

describe('which file is read', () => {
  const profiles = (content) =>
    writeFileSync(join(work, 'Connections.json'), JSON.stringify(content));

  test.each([
    ['the alias of a saved profile', 'matrix'],
    ['a part of its host', 'openam-matrix'],
    ['its host', HOST],
  ])('that of the alias, when the connection is %s', async (_what, given) => {
    profiles({ [HOST]: { tenant: HOST, alias: 'matrix' } });
    journal('.frodo/security-scan/matrix.journal.json');
    state.setHost(given);
    await expect(listSecurityJournal({})).resolves.toBe(true);
    expect(stdout()).toContain(COOKIE);
  });

  test.each([
    ['a trailing slash', `${HOST}/`],
    ['other cases', 'HTTPS://OpenAM-Matrix.example.com/am'],
  ])(
    'that of the alias, when the host is typed with %s, as mitigate names it',
    async (_what, given) => {
      profiles({ [HOST]: { tenant: HOST, alias: 'matrix' } });
      journal('.frodo/security-scan/matrix.journal.json');
      state.setHost(given);
      await expect(listSecurityJournal({})).resolves.toBe(true);
      expect(stdout()).toContain(COOKIE);
    }
  );

  test('that of the URL, when a login with its own credentials kept it and no profile has that host', async () => {
    profiles({ [HOST]: { tenant: HOST, alias: 'matrix' } });
    journal(
      '.frodo/security-scan/openam-matrix.example.com.journal.json',
      ENTRIES
    );
    state.setHost('https://openam-matrix.example.com');
    await expect(listSecurityJournal({})).resolves.toBe(true);
    expect(stdout()).toContain(COOKIE);
  });

  test('that of the profile of the same host, when the URL is also a part of another host', async () => {
    const longer = `${HOST}-two`;
    profiles({
      [HOST]: { tenant: HOST, alias: 'matrix' },
      [longer]: { tenant: longer, alias: 'zion' },
    });
    journal('.frodo/security-scan/matrix.journal.json');
    await expect(listSecurityJournal({})).resolves.toBe(true);
    expect(stdout()).toContain(COOKIE);
  });

  test('none, when the connection names several profiles', async () => {
    profiles({
      [HOST]: { tenant: HOST, alias: 'matrix' },
      [OTHER]: { tenant: OTHER, alias: 'zion' },
    });
    state.setHost('openam');
    await expect(listSecurityJournal({})).resolves.toBe(false);
    expect(stderr()).toContain('Several connection profiles match');
  });

  test('none, for a name that is no profile and no URL', async () => {
    state.setHost('matrx');
    await expect(listSecurityJournal({})).resolves.toBe(false);
    expect(stderr()).toContain("No connection profile matches 'matrx'");
  });

  test('none, without a connection and without -f', async () => {
    const environment = process.env.FRODO_HOST;
    delete process.env.FRODO_HOST;
    try {
      state.setHost('');
      await expect(listSecurityJournal({})).resolves.toBe(false);
      expect(stderr()).toContain('or the journal file with -f');
    } finally {
      if (environment !== undefined) process.env.FRODO_HOST = environment;
    }
  });

  test('a connection with no journal yet has no change recorded, which is no failure', async () => {
    await expect(listSecurityJournal({})).resolves.toBe(true);
    expect(stdout()).toBe('');
    expect(stderr()).toContain(`No journal at ${DEFAULT}`);
    await expect(listSecurityJournal({ json: true })).resolves.toBe(true);
    expect(JSON.parse(stdout())).toEqual({ file: DEFAULT, entries: [] });
  });

  test('a file that -f names has to be there, and has to be a journal', async () => {
    await expect(
      listSecurityJournal({ file: 'nope.journal.json' })
    ).resolves.toBe(false);
    expect(stderr()).toContain('No journal at nope.journal.json');
    writeFileSync(join(work, 'secret.txt'), 'hunter2');
    await expect(listSecurityJournal({ file: 'secret.txt' })).resolves.toBe(
      false
    );
    journal('broken.journal.json', [{}]);
    await expect(
      listSecurityJournal({ file: 'broken.journal.json' })
    ).resolves.toBe(false);
    expect(stderr()).toContain('cannot be used');
    expect(stdout() + stderr()).not.toContain('hunter2');
  });
});
