/** See test/e2e/README.md for how to write and record e2e tests. */

/*
// Cloud development tenant, realm alpha, with "HttpOnly" of the sign-in cookie turned off in the authentication
// settings of the realm (put the setting back afterwards). The three commands are one story, recorded in this order with
// one journal file: a preview, the fix, and its undo.
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_REALM=alpha FRODO_TEST_NAME=cookieDry frodo security mitigate -d -i SEC-ATH-1727D3FE -f securityCookieJournal.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_REALM=alpha FRODO_TEST_NAME=cookie frodo security mitigate -y -i SEC-ATH-1727D3FE -f securityCookieJournal.json
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am FRODO_REALM=alpha FRODO_TEST_NAME=cookieRevert frodo security revert -y -i SEC-ATH-1727D3FE -f securityCookieJournal.json
*/

import fs from 'fs';
import {
  assertNoPollyReplayError,
  exec,
  getEnv,
  normalizeSnapshotText,
} from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);
const journal = 'securityCookieJournal.json';

/**
 * Run one command of the story against its recording and compare what it says. The id of a run of mitigate and the time
 * of a change are new each time, so they are masked.
 * @param {string} command the command
 * @param {string} name the name that its recording was made under
 */
async function run(command, name) {
  const { stdout, stderr } = await exec(command, {
    ...env,
    env: { ...env.env, FRODO_REALM: 'alpha', FRODO_TEST_NAME: name },
  });
  assertNoPollyReplayError(stdout, command);
  assertNoPollyReplayError(stderr, command);
  const masked = (text) =>
    normalizeSnapshotText(text)
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
        '<id>'
      )
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<time>');
  expect(masked(stdout)).toMatchSnapshot();
  expect(masked(stderr)).toMatchSnapshot();
}

const journalEntry = () =>
  JSON.parse(fs.readFileSync(journal, 'utf8')).journal.entries[0];

// The tests run in this order and each needs what the one before it left in the journal file.
describe('frodo security mitigate and revert: the sign-in cookie of a realm', () => {
  beforeAll(() => fs.rmSync(journal, { force: true }));
  afterAll(() => fs.rmSync(journal, { force: true }));

  test(`"frodo security mitigate -d -i SEC-ATH-1727D3FE -f ${journal}": should show the change and write nothing`, async () => {
    await run(
      `frodo security mitigate -d -i SEC-ATH-1727D3FE -f ${journal}`,
      'cookieDry'
    );
    expect(fs.existsSync(journal)).toBe(false);
  });

  test(`"frodo security mitigate -y -i SEC-ATH-1727D3FE -f ${journal}": should make the sign-in cookie HttpOnly and journal it`, async () => {
    await run(
      `frodo security mitigate -y -i SEC-ATH-1727D3FE -f ${journal}`,
      'cookie'
    );
    expect(journalEntry()).toMatchObject({
      findingId: 'SEC-ATH-1727D3FE',
      realm: '/alpha',
      status: 'applied',
      changes: [
        {
          path: 'trees.authenticationTreeCookieHttpOnly',
          from: false,
          to: true,
        },
      ],
    });
  });

  test(`"frodo security revert -y -i SEC-ATH-1727D3FE -f ${journal}": should put the setting back`, async () => {
    await run(
      `frodo security revert -y -i SEC-ATH-1727D3FE -f ${journal}`,
      'cookieRevert'
    );
    expect(journalEntry()).toMatchObject({ status: 'reverted' });
  });
});
