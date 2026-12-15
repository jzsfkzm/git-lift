import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import { renderUi } from '../test/render-ui.js';
import { waitFor } from '../test/wait-for.js';
import { Working } from './working.js';

afterEach(() => {
  cleanup();
  jest.restoreAllMocks();
});

describe('Working', () => {
  it('counts elapsed time, rolls over minutes, and resets for a new operation', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(100000);
    const ui = renderUi(<Working />);
    await waitFor(() => expect(ui.screen()).toBe('Working... 0:00'));

    now.mockReturnValue(109000);
    await waitFor(() => expect(ui.screen()).toBe('Working... 0:09'));

    now.mockReturnValue(161000);
    await waitFor(() => expect(ui.screen()).toBe('Working... 1:01'));

    ui.rerender(<Working key="next" />);
    await waitFor(() => expect(ui.screen()).toBe('Working... 0:00'));
  });
});
