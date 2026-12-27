/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_HOST=https://openam-mtc-feb16-stg.forgeblocks.com/am frodo dcc session abort
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_MOCK_HOSTS="https://openam-mtc-feb16-stg.forgeblocks.com" FRODO_HOST=https://openam-mtc-feb16-stg.forgeblocks.com/am frodo dcc session init
FRODO_HOST=https://openam-mtc-feb16-stg.forgeblocks.com/am frodo dcc session abort
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_MOCK_HOSTS="https://openam-mtc-feb16-stg.forgeblocks.com" FRODO_HOST=https://openam-mtc-feb16-stg.forgeblocks.com/am frodo dcc session init --json
*/
/*
The check of whether Direct Configuration Changes (DCC) applies, which runs before the session call. These cases are
skipped until they are recorded (then remove `.skip`). DEV is the origin of a development tenant, which takes direct changes.
Record the DEV case of dcc-session-state.e2e.test.js first: it only reads, and shows that DEV takes direct changes.
Record with a saved connection profile whose service account holds fr:idc:feature:read (or fr:idc:feature:*):
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_MOCK_HOSTS="$DEV" FRODO_HOST="$DEV/am" FRODO_TEST_NAME=directChanges frodo dcc session init
*/
import { getEnv, normalizeSnapshotText, exec } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';


process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);

describe('frodo dcc session init', () => {
    test('"frodo dcc session init": should initialize a new direct configuration session', async () => {
        const CMD = `frodo dcc session init`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot();
    });

    test('"frodo dcc session init --json": should initialize a new direct configuration session in JSON format', async () => {
        const CMD = `frodo dcc session init --json`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot();
    });
});

describe('frodo dcc session init where DCC does not apply', () => {
    test.skip('"frodo dcc session init": should send nothing to the session and exit 1 on a tenant that takes direct changes', async () => {
        const CMD = `frodo dcc session init`;
        const error = await exec(CMD, {
            env: { ...env.env, FRODO_TEST_NAME: 'directChanges' },
        }).catch((e) => e);
        expect(error.code).toBe(1);
        expect(error.stderr).toContain('takes direct changes');
    });
});
