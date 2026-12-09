import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup, render } from 'ink-testing-library';
import { App } from './app.js';

afterEach(cleanup);

describe('App', () => {
  it('renders the app name and the quit hint', () => {
    const { lastFrame } = render(<App />);

    expect(lastFrame()).toContain('git-cli');
    expect(lastFrame()).toContain('q quit');
  });
});
