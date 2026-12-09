import { render } from 'ink-testing-library';
import type { ReactElement } from 'react';

export type RenderedUi = ReturnType<typeof render> & {
  /** Sends key presses one at a time, as a terminal would. */
  press: (...keys: string[]) => Promise<void>;
};

export const keys = {
  up: '\u001B[A',
  down: '\u001B[B',
  space: ' ',
} as const;

/**
 * Renders an Ink element into a fake terminal of a fixed height, so layout
 * does not depend on the terminal the tests happen to run in.
 */
export function renderUi(tree: ReactElement, { rows = 40 } = {}): RenderedUi {
  const ui = render(tree);
  Object.assign(ui.stdout, { rows });
  ui.stdout.emit('resize');

  return {
    ...ui,
    async press(...sequence) {
      for (const key of sequence) {
        ui.stdin.write(key);
        // Let Ink handle the key and re-render before the next one arrives.
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
}
