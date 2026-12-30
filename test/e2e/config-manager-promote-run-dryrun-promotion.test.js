/** See test/e2e/README.md for how to write and record e2e tests. */

/*
 * The "--wait" and "--wait --timeout 6" recordings were recorded with the CLI on a promotion pair (the host of the
 * commands is the upper environment), one command at a time. The two environments were locked once (frodo
 * config-manager promote lock-tenants) for the whole recording session, every command ran under that lock, and the
 * lock was released at the end by the recording of the unlock test; a "--timeout 6" run
 * times out in the CLI while the promotion goes on, and its recording ends there. Record with FRODO_NO_UPDATE_CHECK=1
 * and, for a tenant that is not a frodo development host, FRODO_MOCK_HOSTS=<origin of the host>. Only repeated
 * identical status polls of the "--wait" recordings were trimmed: the first poll of every state and the last poll
 * stay, in their recorded order (https://github.com/rockcarver/frodo-lib/blob/main/decisions/0014-a-recording-of-a-wait-may-be-trimmed-of-its-repeated-polls.md).
 * The recording name uses the flag names, not their values, so "--timeout 6" and any other value share one recording.
 */

/*
 * The "--full" recording was recorded with the CLI on a promotion pair (the host of the command is the upper
 * environment), both environments unlocked at its start. Only repeated identical status polls were trimmed, as above.
 */

/*
// Cloud
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-matrix.example.com/am FRODO_TEST_NAME=0 frodo config-manager promote run-dryrun-promotion -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-matrix.example.com/am FRODO_TEST_NAME=0_p_uid_t frodo config-manager promote run-dryrun-promotion -P provisional-report -uI --description 'provisional report' -t ticket -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-matrix.example.com/am FRODO_TEST_NAME=0_wait frodo config-manager promote run-dryrun-promotion --wait -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-matrix.example.com/am FRODO_TEST_NAME=0_wait_timeout frodo config-manager promote run-dryrun-promotion --wait --timeout 6 -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-matrix.example.com/am FRODO_TEST_NAME=0_full_y frodo config promote dry-run --full -y
*/

import { getEnv, testSuccess, testFail } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';

process.env['FRODO_MOCK'] ||= '1';
// Each FRODO_TEST_NAME below pins the recording identity of its command (the args id it was recorded under, or a fixed label); test/unit/E2eRecordingIdentity.test.js checks every pin.
const cloudEnv = getEnv(c);

describe('frodo config-manager promote run-dryrun-promotion', () => {
    test(`"frodo config-manager promote run-dryrun-promotion": Will run promotion"`, async () => {
        const CMD = `frodo config-manager promote run-dryrun-promotion -y`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0' } });
    });
    test(`"frodo config-manager promote run-dryrun-promotion -p provisional-report -uid 'provisional report' -t ticket": Will run dry-run promotion with promoter, description, ignoring encrpted secrets, unlocking after, and Zendesk ticket"`, async () => {
        const CMD = `frodo config-manager promote run-dryrun-promotion -P provisional-report -uI --description 'provisional report' -t ticket -y`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_p_uid_t' } });
    });
    test(`"frodo config-manager promote run-dryrun-promotion --wait": Should wait for dry-run promotion to complete`, async () => {
        const CMD = `frodo config-manager promote run-dryrun-promotion --wait -y`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_wait' } });
    });
    test(`"frodo config-manager promote run-dryrun-promotion --wait --timeout 6": Should time out waiting for dry-run promotion`, async () => {
        const CMD = `frodo config-manager promote run-dryrun-promotion --wait --timeout 6 -y`;
        await testFail(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_wait_timeout' } });
    });
    test(`"frodo config promote dry-run --full": Should lock both environments, run the dry-run promotion and unlock them`, async () => {
        const CMD = `frodo config promote dry-run --full -y`;
        await testSuccess(CMD, { ...cloudEnv, env: { ...cloudEnv.env, FRODO_TEST_NAME: '0_full_y' } });
    }, 240000);
});