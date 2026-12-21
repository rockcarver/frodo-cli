/**
 * The owned paging hook: the page of rows that the list prompts draw.
 *
 * This file is a COPY of `usePagination` from the package `@inquirer/core`,
 * version 12.1.2 (the file `dist/lib/pagination/use-pagination.js`), which
 * version 13 of the package no longer exports. It is kept here so that the
 * three list prompts (`EscapableSelectPrompt`, `EscapableMultiSelectPrompt`
 * and `JourneyDebugPrompt`) page their rows exactly as they did before the
 * package moved to version 13. The code is converted to TypeScript and its
 * two helpers (the width of the terminal and the wrapping of long rows) are
 * written out below, where the package keeps them to itself; the paging rule,
 * line by line, is the package's. A change to it is a change of how every
 * picker scrolls: the terminal tests in `test/unit/PickerScroll.pty.test.js`
 * pin it.
 *
 * Source: https://github.com/SBoudrias/Inquirer.js (package `@inquirer/core`)
 * Licence: MIT. The notice that the licence asks to be kept with a copy:
 *
 * Copyright (c) 2025 Simon Boudrias
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to
 * deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
 * sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 */
import { useRef } from '@inquirer/core';
import { wrapAnsi } from 'fast-wrap-ansi';

/**
 * The width that rows are wrapped at, as the package works it out: the columns
 * of the terminal, else the number in the environment variable `CLI_WIDTH`,
 * else 80.
 * @return {number} the width in columns
 */
function pageWidth(): number {
  if (process.stdout.columns) {
    return process.stdout.columns;
  }
  if (process.env.CLI_WIDTH) {
    const width = parseInt(process.env.CLI_WIDTH, 10);
    if (!isNaN(width) && width !== 0) {
      return width;
    }
  }
  return 80;
}

/**
 * Breaks a text into the lines that it takes at this width. Escape codes do
 * not count towards the width, words are cut where the width ends, and the
 * space at the end of a line is dropped.
 * @param {string} content the text, with line breaks
 * @param {number} width the width in columns
 * @return {string[]} the lines
 */
function breakLines(content: string, width: number): string[] {
  return content
    .split('\n')
    .flatMap((line) =>
      wrapAnsi(line, width, { trim: false, wordWrap: false }).split('\n')
    )
    .map((line) => line.trimEnd());
}

/**
 * Where the pointer (the row of the page that the active item starts on) is
 * for this render, and remembered for the next one.
 * @return {number} the row of the page, counted from the top
 */
function usePointerPosition({
  active,
  renderedItems,
  pageSize,
  loop,
}: {
  active: number;
  renderedItems: string[][];
  pageSize: number;
  loop: boolean;
}): number {
  const state = useRef<{ lastPointer: number; lastActive: number | undefined }>(
    {
      lastPointer: active,
      lastActive: undefined,
    }
  );
  const { lastPointer, lastActive } = state.current;
  const middle = Math.floor(pageSize / 2);
  const renderedLength = renderedItems.reduce(
    (acc, item) => acc + item.length,
    0
  );
  const defaultPointerPosition = renderedItems
    .slice(0, active)
    .reduce((acc, item) => acc + item.length, 0);
  let pointer = defaultPointerPosition;
  if (renderedLength > pageSize) {
    if (loop) {
      /**
       * Creates the next position for the pointer considering an infinitely
       * looping list of items to be rendered on the page.
       *
       * The goal is to progressively move the cursor to the middle position as the user move down, and then keep
       * the cursor there. When the user move up, maintain the cursor position.
       */

      // By default, keep the cursor position as-is.
      pointer = lastPointer;

      if (
        // First render, skip this logic.
        lastActive != null &&
        // Only move the pointer down when the user moves down.
        lastActive < active &&
        // Check user didn't move up across page boundary.
        active - lastActive < pageSize
      ) {
        pointer = Math.min(
          // Furthest allowed position for the pointer is the middle of the list
          middle,
          Math.abs(active - lastActive) === 1
            ? Math.min(
                // Move the pointer at most the height of the last active item.
                lastPointer + (renderedItems[lastActive]?.length ?? 0),
                // If the user moved by one item, move the pointer to the natural position of the active item as
                // long as it doesn't move the cursor up.
                Math.max(defaultPointerPosition, lastPointer)
              )
            : // Otherwise, move the pointer down by the difference between the active and last active item.
              lastPointer + active - lastActive
        );
      }
    } else {
      /**
       * Creates the next position for the pointer considering a finite list of
       * items to be rendered on a page.
       *
       * The goal is to keep the pointer in the middle of the page whenever possible, until
       * we reach the bounds of the list (top or bottom). In which case, the cursor moves progressively
       * to the bottom or top of the list.
       */
      const spaceUnderActive = renderedItems
        .slice(active)
        .reduce((acc, item) => acc + item.length, 0);
      pointer =
        spaceUnderActive < pageSize - middle
          ? // If the active item is near the end of the list, progressively move the cursor towards the end.
            pageSize - spaceUnderActive
          : // Otherwise, progressively move the pointer to the middle of the list.
            Math.min(defaultPointerPosition, middle);
    }
  }

  // Save state for the next render
  state.current.lastPointer = pointer;
  state.current.lastActive = active;
  return pointer;
}

/**
 * The page of a list: `pageSize` rows of the rows of the items, with the
 * active item in view and the pointer where the rule above puts it. A prompt
 * calls it from its view on every render, like any hook.
 * @param {object} options what to page
 * @param {ReadonlyArray<T>} options.items the items of the whole list
 * @param {number} options.active the index of the active item
 * @param {Function} options.renderItem draws one item as text (it may have line breaks)
 * @param {number} options.pageSize the number of rows of the page
 * @param {boolean} [options.loop=true] whether the list wraps around at its ends
 * @return {string} the rows of the page, joined by line breaks
 */
export function usePagination<T>({
  items,
  active,
  renderItem,
  pageSize,
  loop = true,
}: {
  items: ReadonlyArray<T>;
  /** The index of the active item. */
  active: number;
  /** Renders an item as part of a page. */
  renderItem: (layout: { item: T; index: number; isActive: boolean }) => string;
  /** The size of the page. */
  pageSize: number;
  /** Allows creating an infinitely looping list. `true` if unspecified. */
  loop?: boolean;
}): string {
  const width = pageWidth();
  const bound = (num: number) =>
    ((num % items.length) + items.length) % items.length;
  const renderedItems = items.map((item, index) => {
    if (item == null) return [];
    return breakLines(
      renderItem({ item, index, isActive: index === active }),
      width
    );
  });
  const renderedLength = renderedItems.reduce(
    (acc, item) => acc + item.length,
    0
  );
  const renderItemAtIndex = (index: number) => renderedItems[index] ?? [];

  const pointer = usePointerPosition({ active, renderedItems, pageSize, loop });

  // Render the active item to decide the position.
  // If the active item fits under the pointer, we render it there.
  // Otherwise, we need to render it to fit at the bottom of the page; moving the pointer up.
  const activeItem = renderItemAtIndex(active).slice(0, pageSize);
  const activeItemPosition =
    pointer + activeItem.length <= pageSize
      ? pointer
      : pageSize - activeItem.length;

  // Create an array of lines for the page, and add the lines of the active item into the page
  const pageBuffer: Array<string | undefined> = Array.from({
    length: pageSize,
  });
  pageBuffer.splice(activeItemPosition, activeItem.length, ...activeItem);

  // Store to prevent rendering the same item twice
  const itemVisited = new Set([active]);

  // Fill the page under the active item
  let bufferPointer = activeItemPosition + activeItem.length;
  let itemPointer = bound(active + 1);
  while (
    bufferPointer < pageSize &&
    !itemVisited.has(itemPointer) &&
    (loop && renderedLength > pageSize
      ? itemPointer !== active
      : itemPointer > active)
  ) {
    const lines = renderItemAtIndex(itemPointer);
    const linesToAdd = lines.slice(0, pageSize - bufferPointer);
    pageBuffer.splice(bufferPointer, linesToAdd.length, ...linesToAdd);

    // Move pointers for next iteration
    itemVisited.add(itemPointer);
    bufferPointer += linesToAdd.length;
    itemPointer = bound(itemPointer + 1);
  }

  // Fill the page over the active item
  bufferPointer = activeItemPosition - 1;
  itemPointer = bound(active - 1);
  while (
    bufferPointer >= 0 &&
    !itemVisited.has(itemPointer) &&
    (loop && renderedLength > pageSize
      ? itemPointer !== active
      : itemPointer < active)
  ) {
    const lines = renderItemAtIndex(itemPointer);
    const linesToAdd = lines.slice(
      Math.max(0, lines.length - bufferPointer - 1)
    );
    pageBuffer.splice(
      bufferPointer - linesToAdd.length + 1,
      linesToAdd.length,
      ...linesToAdd
    );

    // Move pointers for next iteration
    itemVisited.add(itemPointer);
    bufferPointer -= linesToAdd.length;
    itemPointer = bound(itemPointer - 1);
  }

  return pageBuffer.filter((line) => typeof line === 'string').join('\n');
}
