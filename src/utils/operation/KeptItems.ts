import { shownName } from '../PlainName';
import { printMessage } from '../terminal/Console';

/** Why an item is kept, or nothing for one that may be deleted. `name` is the second thing that may name it. */
export type KeepRule = (id: string, name?: string) => string | undefined;

/** What names an item: its id and, where it has one, its name, which is the one that a line shows. */
export type NamedItem = { id: string; name?: string };

/** An item is named by its `_id`, unless a caller says otherwise. */
const byId = (item: unknown): NamedItem => ({
  id: (item as { _id?: string })._id as string,
});

/**
 * The items that a delete of all takes when some are to be kept: each kept one is named with the reason, in the order
 * of the list, before the delete starts.
 * @param {T[]} items the items as they were listed
 * @param {string} noun what one of them is called in a line, for example `variable`
 * @param {KeepRule} [keep] why an item is kept; without it every item is taken
 * @param {(item: T) => NamedItem} [named] what names an item. Default: its `_id`
 * @param {string} [where] what follows the name in a line, for example ` in realm 'alpha'`
 * @returns {T[]} the items to delete, in their order
 */
export function withoutKept<T>(
  items: T[],
  noun: string,
  keep?: KeepRule,
  named: (item: T) => NamedItem = byId,
  where: string = ''
): T[] {
  if (keep === undefined) return items;
  return items.filter((item) => {
    const { id, name } = named(item);
    const why = keep(id, name);
    if (why === undefined) return true;
    printMessage(
      `Keeping ${noun} '${shownName(String(name ?? id))}'${where}: ${why}.`,
      'info'
    );
    return false;
  });
}
