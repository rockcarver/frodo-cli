/** See test/e2e/README.md for how to write and record e2e tests. */

/*
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo mapping rename -i sync/zz-rerec1-r2
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo mapping rename --legacy --mapping-id mapping/managedBravo_group_managedBravo_group
FRODO_MOCK=record FRODO_NO_CACHE=1 FRODO_HOST=https://openam-frodo-dev.forgeblocks.com/am frodo mapping rename -al
The entry that the first line names (zz-rerec1-...) is on no tenant until it is added. Before recording that line, put an inert entry with that name
(enableSync false, a source, a target, no properties and no policies) into the sync configuration of the recording tenant with `frodo idm import -i sync --raw -f <file>` (the file is the exported whole document plus the new entry),
and record that line alone: the other lines of this file delete or rename real objects.
*/
import { getEnv, normalizeSnapshotText, exec } from './utils/TestUtils';
import { connection as c } from './utils/TestConfig';


process.env['FRODO_MOCK'] ||= '1';
const env = getEnv(c);

describe('frodo mapping rename', () => {
    test(`"frodo mapping rename -i sync/zz-rerec1-r2": should rename the mapping with id sync/zz-rerec1-r2 to new"`, async () => {
        const CMD = `frodo mapping rename -i sync/zz-rerec1-r2`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot()
    });

    // skipped until recorded again: frodo-lib 5.0.0-96 writes the sync configuration without the derived `_id` and
    // `syncAfter` (rockcarver/frodo-lib#1485), so the recorded write does not answer; the command is in the header
    test.skip(`"frodo mapping rename --legacy --mapping-id mapping/managedBravo_group_managedBravo_group": should rename the mapping with id mapping/managedBravo_group_managedBravo_group to legacy"`, async () => {
        const CMD = `frodo mapping rename --legacy --mapping-id mapping/managedBravo_group_managedBravo_group`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot()
    });

    // skipped until recorded again: frodo-lib 5.0.0-96 writes the sync configuration without the derived `_id` and
    // `syncAfter` (rockcarver/frodo-lib#1485), so the recorded write does not answer; the command is in the header
    test.skip(`"frodo mapping rename -al": should rename all mappings to legacy"`, async () => {
        const CMD = `frodo mapping rename -al`;
        const { stdout } = await exec(CMD, env);
        expect(normalizeSnapshotText(stdout)).toMatchSnapshot()
    });
});
