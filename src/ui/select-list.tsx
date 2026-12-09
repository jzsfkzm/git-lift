import { Text } from 'ink';
import type { ReactNode } from 'react';
import { scrollWindow } from './scroll-window.js';

export type SelectListProps<T> = {
  items: readonly T[];
  /** Index of the selected item. */
  selected: number;
  /** Rows available; a longer list scrolls to keep the selection visible. */
  height: number;
  /** Whether to mark the selected item. Off for lists that are not in use. */
  showCursor: boolean;
  getKey: (item: T) => string;
  renderItem: (item: T) => ReactNode;
  /** Shown in place of an empty list. */
  emptyText: string;
};

/** A vertical list with one row per item and a cursor on the selected one. */
export function SelectList<T>({
  items,
  selected,
  height,
  showCursor,
  getKey,
  renderItem,
  emptyText,
}: SelectListProps<T>) {
  if (items.length === 0) {
    return (
      <Text dimColor wrap="truncate-end">
        {emptyText}
      </Text>
    );
  }

  const { start, end } = scrollWindow(items.length, selected, height);

  return items.slice(start, end).map((item, offset) => {
    const isSelected = showCursor && start + offset === selected;

    return (
      // One row per item, whatever its length: the scrolling counts rows.
      <Text key={getKey(item)} wrap="truncate-end" bold={isSelected}>
        <Text color="cyan">{isSelected ? '❯ ' : '  '}</Text>
        {renderItem(item)}
      </Text>
    );
  });
}
