/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_HOST=https://openam-mtc-feb16-stg.forgeblocks.com/am frodo dcc session init
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_MOCK_HOSTS="https://openam-mtc-feb16-stg.forgeblocks.com" FRODO_HOST=https://openam-mtc-feb16-stg.forgeblocks.com/am frodo dcc session state
FRODO_HOST=https://openam-mtc-feb16-stg.forgeblocks.com/am frodo dcc session abort
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_MOCK_HOSTS="https://openam-mtc-feb16-stg.forgeblocks.com" FRODO_HOST=https://openam-mtc-feb16-stg.forgeblocks.com/am frodo dcc session state --json
*/
/*
The check of whether Direct Configuration Changes (DCC) applies, which runs before the session call. These cases are
skipped until they are recorded (then remove `.skip`). DEV is the origin of a development tenant, DCC that of a tenant with DCC enabled.
Record with a saved connection profile whose service account holds fr:idc:feature:read (or fr:idc:feature:*):
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_MOCK_HOSTS="$DEV" FRODO_HOST="$DEV/am" FRODO_TEST_NAME=directChanges frodo dcc session state
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_MOCK_HOSTS="$DCC" FRODO_HOST="$DCC/am" FRODO_TEST_NAME=dccInstalled frodo dcc session state
*/
import { getEnv, normalizeSnapshotText, exec } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';


process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);

describe('frodo dcc session state', () => {
    test('"frodo dcc session state": should return the current state of the direct configuration session', async () => {
        const CMD = `frodo dcc session state`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot();
    });

    test('"frodo dcc session state --json": should return the current state of the direct configuration session in JSON format', async () => {
        const CMD = `frodo dcc session state --json`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot();
    });
});

describe('frodo dcc session state and whether DCC applies', () => {
    test.skip('"frodo dcc session state": should say that DCC is not needed on a tenant that takes direct changes', async () => {
        const CMD = `frodo dcc session state`;
        const { stderr } = await exec(CMD, {
            env: { ...env.env, FRODO_TEST_NAME: 'directChanges' },
        });
        expect(stderr).toContain('takes direct changes');
    });

    test.skip('"frodo dcc session state": should read the session on a tenant that has DCC enabled', async () => {
        const CMD = `frodo dcc session state`;
        const { stderr } = await exec(CMD, {
            env: { ...env.env, FRODO_TEST_NAME: 'dccInstalled' },
        });
        expect(stderr).toMatch(/direct configuration session is/i);
    });
});
