import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import { App } from './app.js';
import { createFakeRepository, fileStatus } from './test/fake-repository.js';
import { renderUi } from './test/render-ui.js';
import { waitFor } from './test/wait-for.js';

afterEach(cleanup);

describe('App', () => {
  it('shows the status of the repository', async () => {
    const repository = createFakeRepository({
      files: [fileStatus('.M', 'src/app.tsx')],
    });

    const { lastFrame } = renderUi(<App repository={repository} />);

    await waitFor(() => {
      expect(lastFrame()).toContain('demo on main');
      expect(lastFrame()).toContain('src/app.tsx');
      expect(lastFrame()).toContain('q quit');
    });
  });
});
