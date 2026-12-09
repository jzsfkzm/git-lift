import type { Key } from 'ink';

/**
 * Translates a key press into the list row it moves the selection to:
 * `↑`/`k` and `↓`/`j` step, `g`/Home and `G`/End jump to the ends.
 * Returns `undefined` for keys that do not move the selection.
 */
export function moveSelection(
  input: string,
  key: Key,
  selected: number,
  count: number,
): number | undefined {
  const last = Math.max(0, count - 1);

  if (key.upArrow || input === 'k') {
    return Math.max(0, selected - 1);
  }

  if (key.downArrow || input === 'j') {
    return Math.min(last, selected + 1);
  }

  if (key.home || input === 'g') {
    return 0;
  }

  if (key.end || input === 'G') {
    return last;
  }

  return undefined;
}

/**
 * Translates a key press into the number of lines it scrolls a text pane by:
 * Page Up/Down a page, `K`/`J` a few lines. Returns `undefined` for other keys.
 */
export function scrollAmount(
  input: string,
  key: Key,
  pageSize: number,
): number | undefined {
  const page = Math.max(1, pageSize - 1);

  if (key.pageUp) {
    return -page;
  }

  if (key.pageDown) {
    return page;
  }

  if (input === 'K') {
    return -3;
  }

  if (input === 'J') {
    return 3;
  }

  return undefined;
}
