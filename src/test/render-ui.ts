import { render } from 'ink-testing-library';
import { stripVTControlCharacters } from 'node:util';
import type { ReactElement } from 'react';

export type RenderedUi = ReturnType<typeof render> & {
  /** Sends key presses one at a time, as a terminal would. */
  press: (...keys: string[]) => Promise<void>;
  /** Types text, one character per key press. */
  type: (text: string) => Promise<void>;
  /** What is on screen right now, without colors. */
  screen: () => string;
  /**
   * The rows inside the pane whose title starts with `title`, without the
   * empty ones at the bottom. Throws if there is no such pane on screen.
   */
  pane: (title: string) => string[];
};

export const keys = {
  up: '\u001B[A',
  down: '\u001B[B',
  right: '\u001B[C',
  left: '\u001B[D',
  pageUp: '\u001B[5~',
  pageDown: '\u001B[6~',
  home: '\u001B[H',
  end: '\u001B[F',
  enter: '\r',
  escape: '\u001B',
  tab: '\t',
  backspace: '\u007F',
  space: ' ',
  ctrlA: '\u0001',
  ctrlE: '\u0005',
  ctrlU: '\u0015',
} as const;

/**
 * Renders an Ink element into a fake terminal 100 columns wide and of a
 * fixed height, so layout does not depend on the terminal the tests run in.
 */
export function renderUi(
  tree: ReactElement,
  { rows = 30, columns = 100 } = {},
): RenderedUi {
  const ui = render(tree);
  Object.assign(ui.stdout, { rows });
  Object.defineProperty(ui.stdout, 'columns', {
    value: columns,
    configurable: true,
  });
  ui.stdout.emit('resize');

  const press = async (...sequence: string[]) => {
    for (const key of sequence) {
      ui.stdin.write(key);
      // Let Ink handle the key and re-render before the next one arrives.
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const screen = () => stripVTControlCharacters(ui.lastFrame() ?? '');

  return {
    ...ui,
    press,
    type: (text) => press(...text),
    screen,
    pane: (title) => readPane(screen(), title),
  };
}

function readPane(screen: string, title: string): string[] {
  const lines = screen.split('\n');

  for (const [row, line] of lines.entries()) {
    // Panes sit side by side, so one is found by the column of its border.
    const left = line.indexOf(`╭─ ${title}`);
    if (left === -1) {
      continue;
    }

    const right = line.indexOf('╮', left + 1);
    const content: string[] = [];
    for (const next of lines.slice(row + 1)) {
      if (next[left] !== '│') {
        break;
      }

      content.push(next.slice(left + 2, right - 1).trimEnd());
    }

    while (content.at(-1) === '') {
      content.pop();
    }

    return content;
  }

  throw new Error(`No pane titled "${title}" on screen:\n${screen}`);
}
