import { useState } from 'react';

export type Scroll = {
  /** Index of the first visible line. */
  offset: number;
  /** Scrolls by a number of lines, stopping at either end. */
  scrollBy: (lines: number) => void;
};

/**
 * Tracks how far a text of `total` lines is scrolled inside `pageSize` rows.
 * The position starts over whenever `resetKey` changes, i.e. when the pane
 * shows something else or should show another part of it. It starts over at
 * the top, or at `startAt` for content whose interesting part is further down.
 */
export function useScroll(
  resetKey: string,
  total: number,
  pageSize: number,
  startAt = 0,
): Scroll {
  const [state, setState] = useState({ key: resetKey, offset: startAt });
  const max = Math.max(0, total - pageSize);
  const offset = Math.max(
    0,
    Math.min(state.key === resetKey ? state.offset : startAt, max),
  );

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
