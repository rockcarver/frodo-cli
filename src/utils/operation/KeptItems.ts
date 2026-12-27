import { shownName } from '../PlainName';
import { printMessage } from '../terminal/Console';

/** Why an item is kept, or nothing for one that may be deleted. */
export type KeepRule = (id: string) => string | undefined;

/**
 * The items that a delete of all takes when some are to be kept: each kept one is named with the reason, in the order
 * of the list, before the delete starts.
 * @param {T[]} items the items as they were listed
 * @param {string} noun what one of them is called in a line, for example `variable`
 * @param {KeepRule} [keep] why an id is kept; without it every item is taken
 * @returns {T[]} the items to delete, in their order
 */
export function withoutKept<T extends { _id?: string }>(
  items: T[],
  noun: string,
  keep?: KeepRule
): T[] {
  if (keep === undefined) return items;
  return items.filter((item) => {
    const why = keep(item._id as string);
    if (why === undefined) return true;
    printMessage(
      `Keeping ${noun} '${shownName(String(item._id))}': ${why}.`,
      'info'
    );
    return false;
  });
}
