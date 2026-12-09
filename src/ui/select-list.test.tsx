import { afterEach, describe, expect, it } from '@jest/globals';
import { Box } from 'ink';
import { cleanup } from 'ink-testing-library';
import { renderUi } from '../test/render-ui.js';
import { SelectList } from './select-list.js';

afterEach(cleanup);

function list(
  items: string[],
  props: { selected?: number; height?: number; showCursor?: boolean } = {},
) {
  const { selected = 0, height = 10, showCursor = true } = props;

  return renderUi(
    <Box flexDirection="column" width={20}>
      <SelectList
        items={items}
        selected={selected}
        height={height}
        showCursor={showCursor}
        getKey={(item) => item}
        renderItem={(item) => item.toUpperCase()}
        emptyText="nothing here"
      />
    </Box>,
  ).screen();
}

describe('SelectList', () => {
  it('renders one row per item with a cursor on the selected one', () => {
    expect(list(['a', 'b', 'c'], { selected: 1 })).toBe('  A\n❯ B\n  C');
  });

  it('hides the cursor of a list that is not in use', () => {
    expect(list(['a', 'b'], { showCursor: false })).toBe('  A\n  B');
  });

  it('scrolls to keep the selected item in view', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

    expect(list(items, { selected: 0, height: 3 })).toBe('❯ A\n  B\n  C');
    expect(list(items, { selected: 4, height: 3 })).toBe('  D\n❯ E\n  F');
    expect(list(items, { selected: 6, height: 3 })).toBe('  E\n  F\n❯ G');
  });

  it('cuts an item that is too long instead of wrapping it', () => {
    expect(list(['a very long item that does not fit'])).toBe(
      '❯ A VERY LONG ITEM …',
    );
  });

  it('says so when there is nothing to list', () => {
    expect(list([])).toBe('nothing here');
  });
});
