import { useState } from 'react';

export type Scroll = {
  /** Index of the first visible line. */
  offset: number;
  /** Scrolls by a number of lines, stopping at either end. */
  scrollBy: (lines: number) => void;
};

/**
 * Tracks how far a text of `total` lines is scrolled inside `pageSize` rows.
 * The position starts over at the top whenever `resetKey` changes, i.e. when
 * the pane shows something else.
 */
export function useScroll(
  resetKey: string,
  total: number,
  pageSize: number,
): Scroll {
  const [state, setState] = useState({ key: resetKey, offset: 0 });
  const max = Math.max(0, total - pageSize);
  const offset = state.key === resetKey ? Math.min(state.offset, max) : 0;

  return {
    offset,
    scrollBy(lines) {
      setState({
        key: resetKey,
        offset: Math.max(0, Math.min(max, offset + lines)),
      });
    },
  };
}
