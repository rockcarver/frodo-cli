import { frodo, type IdObjectSkeletonInterface } from '@rockcarver/frodo-lib';
import { printable } from '../utils/PlainName';
import { printMessage } from '../utils/terminal/Console';

/**
 * What a delete of all takes of a list of IDM configuration entities. The library says which are built in
 * (`frodo.idm.config.isBuiltInConfigEntity`): the endpoints that the product provides and, where the tenant has
 * Identity Governance or that is not known, its endpoints, schedules and email templates. Those are left, and each
 * is named in a line, so that nobody wonders. A delete by name does not come here: the one that is named is deleted.
 * @param {T[]} entities the entities as they were listed
 * @param {string} noun what one of them is called in a line, for example `schedule`
 * @param {string} prefix the start of their ids, which a line leaves out, for example `schedule/`
 * @returns {T[]} the entities that a delete of all takes, in their order
 */
export function withoutBuiltIns<T extends IdObjectSkeletonInterface>(
  entities: T[],
  noun: string,
  prefix: string
): T[] {
  return entities.filter((entity) => {
    // the library is asked when the delete runs: many tests replace it by a stub
    if (!frodo.idm.config.isBuiltInConfigEntity(entity)) return true;
    printMessage(
      `Keeping built-in ${noun}: ${printable(String(entity._id).slice(prefix.length))}`
    );
    return false;
  });
}
