export type ScrollWindow = {
  /** Index of the first visible row. */
  start: number;
  /** Index just past the last visible row. */
  end: number;
};

/**
 * Picks which `size` of `total` rows to show so that the `selected` row is
 * visible, keeping it near the middle while there is room to scroll.
 */
export function scrollWindow(
  total: number,
  selected: number,
  size: number,
): ScrollWindow {
  const visible = Math.max(1, Math.min(size, total));
  const lastStart = Math.max(0, total - visible);
  const centered = selected - Math.floor(visible / 2);
  const start = Math.max(0, Math.min(centered, lastStart));

  return { start, end: Math.min(total, start + visible) };
}
