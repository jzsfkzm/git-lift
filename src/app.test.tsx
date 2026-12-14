import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import type { Repository } from './git/repository.js';
import { renderApp } from './test/render-app.js';
import { keys } from './test/render-ui.js';
import { createTempRepo, type TempRepo } from './test/temp-repo.js';
import { waitFor } from './test/wait-for.js';

describe('App', () => {
  let repo: TempRepo;

  afterEach(async () => {
    cleanup();
    await repo.remove();
  });

  async function createRepo() {
    repo = await createTempRepo();
    await repo.write('file.txt', 'one\n');
    await repo.commitAll('first commit');
  }

  const firstLine = (screen: string) => screen.split('\n')[0];
  const lastLine = (screen: string) => screen.split('\n').at(-1);

  it('shows the views as tabs, and the repository with its branch', async () => {
    await createRepo();

    const ui = await renderApp(repo);

    await waitFor(() => {
      const header = firstLine(ui.screen());
      expect(header).toContain(' 1 Branches  2 Staging  3 Stashes ');
      expect(header).toMatch(/ git-cli-test-\w+ on main$/);
    });
  });

  it('opens on the branches view and switches with the number keys', async () => {
    await createRepo();
    const ui = await renderApp(repo);
    await waitFor(() => {
      expect(ui.screen()).toContain('Branches (1)');
    });

    await ui.press('2');
    await waitFor(() => {
      expect(ui.screen()).toContain('Unstaged (0)');
      expect(ui.screen()).not.toContain('Branches (1)');
    });

    await ui.press('3');
    await waitFor(() => {
      expect(ui.screen()).toContain('Stashes (0)');
    });

    await ui.press('1');
    await waitFor(() => {
      expect(ui.screen()).toContain('Branches (1)');
    });
  });

  it('restores the staged file and diff offset after visiting branches', async () => {
    await createRepo();
    await repo.write('b.txt', 'short\n');
    await repo.write(
      'c.txt',
      Array.from({ length: 50 }, (_, i) => 'line ' + i).join('\n'),
    );
    await repo.git('add', 'b.txt', 'c.txt');
    await repo.write('pending.txt', 'pending\n');
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => expect(ui.screen()).toContain('Staged (2)'));
    await ui.press(keys.tab, keys.down);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+line 0'));
    await ui.press(keys.pageDown);
    await waitFor(() => expect(ui.pane('Diff')[0]).toMatch(/^\+line /));
    const patch = ui.pane('Diff');
    await ui.press('1');
    await waitFor(() => expect(ui.screen()).toContain('Branches (1)'));
    await repo.write('a.txt', 'earlier\n');
    await repo.git('add', 'a.txt');
    await ui.press('r');
    await waitFor(() =>
      expect(ui.screen()).toContain('Uncommitted changes (4)'),
    );
    await ui.press('2');
    await waitFor(() => {
      expect(ui.pane('Staged').at(-1)).toMatch(/^❯ .*c.txt$/);
      expect(ui.pane('Diff')).toEqual(patch);
    });
  });

  it('returns from staging to the same commit, focused pane and diff offset', async () => {
    await createRepo();
    await repo.write(
      'file.txt',
      Array.from({ length: 50 }, (_, i) => 'line ' + i).join('\n'),
    );
    await repo.commitAll('long patch');
    await repo.write('new.txt', 'pending\n');
    const ui = await renderApp(repo);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+pending'));
    await ui.press(keys.right, keys.down);
    await waitFor(() => expect(ui.pane('Diff')).toContain('+line 0'));
    await ui.press(keys.right, keys.pageDown);
    await waitFor(() => expect(ui.pane('Diff')[0]).toMatch(/^\+line /));
    const patch = ui.pane('Diff');
    await ui.press('2');
    await waitFor(() => expect(ui.screen()).toContain('Unstaged (1)'));
    await ui.press(keys.space);
    await waitFor(() => expect(ui.screen()).toContain('Staged (1)'));
    await ui.press('1');
    await waitFor(() => expect(ui.pane('Diff')).toEqual(patch));
    await ui.press(keys.down);
    await waitFor(() => expect(ui.pane('Diff')[0]).toEqual(patch[1]));
  });

  it('shows the keys of the view that is open, and the ones that always work', async () => {
    await createRepo();
    const ui = await renderApp(repo);
    expect(lastLine(ui.screen())).toMatch(
      /^ ←\/→ pane · enter checkout · .*J\/K scroll · r reload · q quit$/,
    );

    await ui.press('3');

    await waitFor(() => {
      expect(lastLine(ui.screen())).toMatch(
        /^ s stash · .* d drop\s+J\/K scroll/,
      );
    });
  });

  it('fills the terminal, whatever its height', async () => {
    await createRepo();

    for (const rows of [12, 30]) {
      const ui = await renderApp(repo, 'staging', { rows });

      await waitFor(() => {
        const lines = ui.screen().split('\n');
        expect(lines).toHaveLength(rows);
        expect(lines.every((line) => line.length <= 100)).toBe(true);
      });
      ui.unmount();
    }
  });

  it('says so in the header when there are no commits yet', async () => {
    repo = await createTempRepo();

    const ui = await renderApp(repo);

    await waitFor(() => {
      expect(firstLine(ui.screen())).toContain('on main (no commits yet)');
    });
  });

  it('picks up changes made elsewhere with r', async () => {
    await createRepo();
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => {
      expect(ui.screen()).toContain('Unstaged (0)');
    });
    await repo.write('later.txt', '');
    await repo.git('switch', '--quiet', '--create', 'elsewhere');

    await ui.press('r');

    await waitFor(() => {
      expect(ui.pane('Unstaged')).toEqual(['❯ ? later.txt']);
      expect(firstLine(ui.screen())).toContain('on elsewhere');
    });
  });

  it('shows why the status could not be read', async () => {
    await createRepo();

    const ui = await renderApp(repo, 'staging', {
      overrides: {
        getStatus: () => Promise.reject(new Error('index file corrupt')),
      },
    });

    await waitFor(() => {
      expect(ui.screen()).toContain('index file corrupt');
    });
  });

  it('keeps a long failure to its first lines', async () => {
    await createRepo();
    await repo.write('file.txt', 'two\n');
    const stage = jest
      .fn<Repository['stage']>()
      .mockRejectedValue(
        new Error('line one\n\tline two\n\nline three\nline four\nline five'),
      );
    const ui = await renderApp(repo, 'staging', { overrides: { stage } });
    await waitFor(() => {
      expect(ui.pane('Unstaged')).toEqual(['❯ M file.txt']);
    });

    await ui.press(' ');

    await waitFor(() => {
      expect(ui.screen().split('\n').slice(-4, -1)).toEqual([
        ' line one',
        '   line two',
        ' line three …',
      ]);
    });
    expect(ui.screen().split('\n')).toHaveLength(30);
  });

  it('clears the outcome of an operation on the next reload', async () => {
    await createRepo();
    await repo.write('file.txt', 'two\n');
    const ui = await renderApp(repo, 'staging');
    await waitFor(() => {
      expect(ui.pane('Unstaged')).toEqual(['❯ M file.txt']);
    });
    await ui.press('c');
    await waitFor(() => {
      expect(ui.screen()).toContain('Nothing is staged to commit');
    });

    await ui.press('r');

    await waitFor(() => {
      expect(ui.screen()).not.toContain('Nothing is staged to commit');
    });
  });

  describe('asking the remotes which branches they still have', () => {
    it('happens once, and again with r', async () => {
      await createRepo();
      await repo.write('file.txt', 'two\n');
      const getStaleBranches = jest
        .fn<Repository['getStaleBranches']>()
        .mockResolvedValue({ stale: [], failed: [] });
      const ui = await renderApp(repo, 'staging', {
        overrides: { getStaleBranches },
      });
      await waitFor(() => {
        expect(ui.pane('Unstaged')).toEqual(['❯ M file.txt']);
      });

      // Neither an operation nor another view is a reason to ask again.
      await ui.press(' ');
      await waitFor(() => {
        expect(ui.pane('Staged')).toEqual(['❯ M file.txt']);
      });
      await ui.press('1');
      await waitFor(() => {
        expect(ui.screen()).toContain('Branches (1)');
      });
      expect(getStaleBranches).toHaveBeenCalledTimes(1);

      await ui.press('r');

      expect(getStaleBranches).toHaveBeenCalledTimes(2);
    });

    it('stops when the app goes away', async () => {
      await createRepo();
      let signal: AbortSignal | undefined;
      const ui = await renderApp(repo, 'branches', {
        overrides: {
          getStaleBranches: (options) => {
            signal = options?.signal;
            // A remote that never answers.
            return new Promise(() => {});
          },
        },
      });
      await waitFor(() => {
        expect(signal?.aborted).toBe(false);
      });

      ui.unmount();

      expect(signal?.aborted).toBe(true);
    });

    it('says what went wrong when it fails altogether', async () => {
      await createRepo();

      const ui = await renderApp(repo, 'branches', {
        overrides: {
          getStaleBranches: () => Promise.reject(new Error('index is locked')),
        },
      });

      await waitFor(() => {
        expect(ui.screen()).toContain('index is locked');
      });
    });
  });
});
