/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo mapping delete -i sync/zz-rerec1-b
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo mapping delete --mapping-id mapping/managedBravo_user_managedBravo_user0
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo mapping delete -a -y
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo mapping delete --all -y
The entry that the first line names (zz-rerec1-...) is on no tenant until it is added. Before recording that line, put an inert entry with that name
(enableSync false, a source, a target, no properties and no policies) into the sync configuration of the recording tenant with `frodo idm import -i sync --raw -f <file>` (the file is the exported whole document plus the new entry),
and record that line alone: the other lines of this file delete or rename real objects.
*/
import { getEnv, normalizeSnapshotText, exec } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';


process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);

describe('frodo mapping delete', () => {

    test('"frodo mapping delete -i sync/zz-rerec1-b": should delete the mapping with id \'sync/zz-rerec1-b\'', async () => {
        const CMD = `frodo mapping delete -i sync/zz-rerec1-b`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot()
    });

    test('"frodo mapping delete --mapping-id mapping/managedBravo_user_managedBravo_user0": should delete the mapping with id \'mapping/managedBravo_user_managedBravo_user0\'', async () => {
        const CMD = `frodo mapping delete --mapping-id mapping/managedBravo_user_managedBravo_user0`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot()
    });

    test('"frodo mapping delete -a -y": should delete all mappings', async () => {
        const CMD = `frodo mapping delete -a -y`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot()
    });

    test('"frodo mapping delete --all -y": should do nothing when no mappings can be deleted', async () => {
        const CMD = `frodo mapping delete --all -y`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot()
    });

});
