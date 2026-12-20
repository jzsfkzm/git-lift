import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Repository } from '../git/repository.js';
import { renderApp, type RenderedApp } from '../test/render-app.js';
import { keys } from '../test/render-ui.js';
import { createTempRepo, type TempRepo } from '../test/temp-repo.js';
import { waitFor } from '../test/wait-for.js';

describe('StagingView', () => {
  let repo: TempRepo;

  afterEach(async () => {
    cleanup();
    await repo.remove();
  });

  /** A committed file that has been modified, a new file and a staged one. */
  async function createChanges() {
    repo = await createTempRepo();
    await repo.write('changed.txt', 'one\n');
    await repo.commitAll('first commit');
    await repo.write('changed.txt', 'two\n');
    await repo.write('new.txt', 'brand new\n');
    await repo.write('staged.txt', 'staged\n');
    await repo.git('add', 'staged.txt');
  }

  /** Opens the view and waits until the files are listed. */
  async function open(options?: Parameters<typeof renderApp>[2]) {
    const ui = await renderApp(repo, 'staging', options);
    await waitFor(() => {
      expect(ui.screen()).not.toContain('Loading…');
      expect(ui.screen()).toMatch(/Unstaged \(\d+\)/);
    });
    return ui;
  }

  const lists = (ui: RenderedApp) => ({
    unstaged: ui.pane('Unstaged'),
    staged: ui.pane('Staged'),
  });
  const gitStatus = () => repo.git('status', '--short');
  const read = (file: string) => readFile(path.join(repo.dir, file), 'utf8');

  describe('lists', () => {
    it('shows unstaged and staged files in panes of their own', async () => {
      await createChanges();

      const ui = await open();

      expect(ui.screen()).toContain('Unstaged (2)');
      expect(ui.screen()).toContain('Staged (1)');
      expect(lists(ui)).toEqual({
        unstaged: ['❯ M changed.txt', '  ? new.txt'],
        staged: ['  A staged.txt'],
      });
    });

    it('shows a partly staged file in both', async () => {
      await createChanges();
      await repo.git('add', 'changed.txt');
      await repo.write('changed.txt', 'three\n');

      const ui = await open();

      expect(lists(ui)).toEqual({
        unstaged: ['❯ M changed.txt', '  ? new.txt'],
        staged: ['  M changed.txt', '  A staged.txt'],
      });
    });

    it('shows a staged rename with where the file came from', async () => {
      repo = await createTempRepo();
      await repo.write('old.txt', 'content\n');
      await repo.commitAll('first commit');
      await repo.git('mv', 'old.txt', 'new.txt');

      const ui = await open();

      expect(lists(ui)).toEqual({
        unstaged: ['No unstaged changes'],
        staged: ['❯ R old.txt → new.txt'],
      });
    });

    it('says so when the working tree is clean', async () => {
      repo = await createTempRepo();
      await repo.write('file.txt', '');
      await repo.commitAll('first commit');

      const ui = await open();

      expect(lists(ui)).toEqual({
        unstaged: ['No unstaged changes'],
        staged: ['Nothing staged'],
      });
      expect(ui.pane('Diff')).toEqual([
        'Nothing to commit, working tree clean',
      ]);
    });

    it('moves the cursor with the arrow keys or j/k', async () => {
      await createChanges();
      const ui = await open();

      await ui.press(keys.down);
      await waitFor(() => {
        expect(ui.pane('Unstaged')).toEqual(['  M changed.txt', '❯ ? new.txt']);
      });

      await ui.press('k');
      await waitFor(() => {
        expect(ui.pane('Unstaged')).toEqual(['❯ M changed.txt', '  ? new.txt']);
      });
    });

    it('switches between the lists with tab', async () => {
      await createChanges();
      const ui = await open();

      await ui.press(keys.tab);
      await waitFor(() => {
        expect(lists(ui)).toEqual({
          unstaged: ['  M changed.txt', '  ? new.txt'],
          staged: ['❯ A staged.txt'],
        });
      });

      await ui.press(keys.tab);
      await waitFor(() => {
        expect(ui.pane('Unstaged')[0]).toBe('❯ M changed.txt');
      });
    });
  });

  describe('diff', () => {
    it('opens the unstaged diff directly, stages a line and unstages a hunk', async () => {
      await createChanges();
      await repo.write('changed.txt', 'one\ntwo\nthree\n');
      const ui = await open();
      await waitFor(() => expect(ui.pane('Diff')).toContain('+two'));
      await ui.press(keys.right);
      await waitFor(() => expect(ui.screen()).toContain('space stage hunk'));
      await ui.press(keys.down);
      await waitFor(() => expect(ui.screen()).toContain('space stage line'));
      await ui.press(keys.space);
      await waitFor(() => expect(ui.screen()).toContain('Staged (2)'));
      expect(ui.screen()).toContain('Line staged');
      expect(await repo.git('show', ':changed.txt')).toBe('one\ntwo\n');
      await ui.press(keys.right, keys.left);
      await waitFor(() => expect(ui.screen()).toContain('space unstage hunk'));
      await ui.press(keys.down, 'h');
      await waitFor(() => expect(ui.screen()).toContain('Staged (1)'));
      expect(await repo.git('show', ':changed.txt')).toBe('one\n');
      expect(await read('changed.txt')).toBe('one\ntwo\nthree\n');
    });

    it('dismisses the line staging message', async () => {
      await createChanges();
      await repo.write('changed.txt', 'one\ntwo\n');
      const ui = await open();
      await waitFor(() => expect(ui.pane('Diff')).toContain('+two'));
      await ui.press(keys.right, keys.down, keys.space);
      await waitFor(() => expect(ui.screen()).toContain('Line staged'));
      await waitFor(
        () => expect(ui.screen()).not.toContain('Line staged'),
        4000,
      );
    }, 10000);

    it('crosses the center diff from either list and remembers each selection', async () => {
      await createChanges();
      await repo.write('staged.txt', 'long line\n'.repeat(50));
      await repo.git('add', 'staged.txt');
      const ui = await open();
      expect(ui.screen()).toMatch(/Unstaged \(2\).*Diff.*Staged \(1\)/);
      await ui.press(keys.down, keys.right);
      await waitFor(() => {
        expect(ui.pane('Diff')).toContain('+brand new');
        expect(ui.screen()).toContain('← back');
      });
      await ui.press(keys.right);
      await waitFor(() => expect(ui.pane('Diff')).toContain('+long line'));
      const patch = ui.pane('Diff');
      await ui.press(keys.left, keys.down);
      await waitFor(() => expect(ui.pane('Diff')[0]).toBe(patch[1]));
      await ui.press(keys.right);
      await waitFor(() =>
        expect(ui.pane('Staged')).toEqual(['❯ A staged.txt']),
      );
      await ui.press('d');
      await waitFor(() => expect(ui.screen()).toContain('→ back'));
      await ui.press(keys.left);
      await waitFor(() => expect(ui.pane('Diff')).toContain('+brand new'));
    });

    it('shows the unstaged changes of the selected file', async () => {
      await createChanges();

      const ui = await open();

      await waitFor(() => {
        const lines = ui.pane('Diff · changed.txt');
        expect(lines[0]).toBe('diff --git a/changed.txt b/changed.txt');
        expect(lines[1]).toMatch(/^index /);
        expect(lines.slice(lines.indexOf('--- a/changed.txt'))).toEqual([
          '--- a/changed.txt',
          '+++ b/changed.txt',
          '@@ -1 +1 @@',
          '-one',
          '+two',
        ]);
      });
    });

    it('shows a new file as added lines', async () => {
      await createChanges();
      const ui = await open();

      await ui.press(keys.down);

      await waitFor(() => {
        expect(ui.pane('Diff · new.txt')).toContain('+brand new');
      });
    });

    it('shows what is staged for a file selected in the staged list', async () => {
      await createChanges();
      await repo.git('add', 'changed.txt');
      await repo.write('changed.txt', 'three\n');
      const ui = await open();
      await waitFor(() => {
        expect(ui.pane('Diff · changed.txt')).toContain('+three');
      });

      await ui.press(keys.tab);

      await waitFor(() => {
        const diff = ui.pane('Diff · changed.txt');
        expect(diff).toContain('-one');
        expect(diff).toContain('+two');
        expect(diff).not.toContain('+three');
      });
    });

    it('scrolls a long diff', async () => {
      repo = await createTempRepo();
      const lines = Array.from({ length: 60 }, (_, index) => `line ${index}`);
      await repo.write('long.txt', `${lines.join('\n')}\n`);
      const ui = await open({ rows: 16 });
      // 16 rows leave 11 for the diff, including wrapped header rows.
      await waitFor(() => {
        expect(ui.pane('Diff · long.txt').at(-1)).toBe('+line 3');
      });

      await ui.press(keys.pageDown);
      await waitFor(() => {
        expect(ui.pane('Diff · long.txt')[0]).toBe('+line 3');
      });

      await ui.press('J');
      await waitFor(() => {
        expect(ui.pane('Diff · long.txt')[0]).toBe('+line 6');
      });

      await ui.press('K', keys.pageUp);
      await waitFor(() => {
        expect(ui.pane('Diff · long.txt')[0]).toBe(
          'diff --git a/long.txt b/long.txt',
        );
      });
    });

    it('starts at the top of the diff of the next file', async () => {
      repo = await createTempRepo();
      const lines = Array.from({ length: 60 }, (_, index) => `line ${index}`);
      await repo.write('a.txt', `${lines.join('\n')}\n`);
      await repo.write('b.txt', `${lines.join('\n')}\n`);
      const ui = await open({ rows: 16 });
      await waitFor(() => {
        expect(ui.pane('Diff · a.txt')).toHaveLength(11);
      });
      await ui.press(keys.pageDown);
      await waitFor(() => {
        expect(ui.pane('Diff · a.txt')[0]).toBe('+line 3');
      });

      await ui.press(keys.down);

      await waitFor(() => {
        expect(ui.pane('Diff · b.txt')[0]).toBe('diff --git a/b.txt b/b.txt');
      });
    });
  });

  describe('staging', () => {
    it('stages the selected file with space', async () => {
      await createChanges();
      const ui = await open();

      await ui.press(keys.down, keys.space);

      await waitFor(() => {
        expect(lists(ui)).toEqual({
          unstaged: ['❯ M changed.txt'],
          staged: ['  A new.txt', '  A staged.txt'],
        });
      });
      expect(ui.screen()).toContain('File staged');
      expect(await gitStatus()).toBe(
        ' M changed.txt\nA  new.txt\nA  staged.txt\n',
      );
    });

    it('unstages the selected file of the staged list', async () => {
      await createChanges();
      const ui = await open();

      await ui.press(keys.tab, keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('File unstaged');
        expect(lists(ui)).toEqual({
          unstaged: ['❯ M changed.txt', '  ? new.txt', '  ? staged.txt'],
          staged: ['Nothing staged'],
        });
      });
    });

    it('dismisses staging feedback without dismissing a later error', async () => {
      await createChanges();
      const ui = await open();
      await ui.press(keys.space);
      await waitFor(() => expect(ui.screen()).toContain('File staged'));
      await waitFor(
        () => expect(ui.screen()).not.toContain('File staged'),
        4000,
      );
      await ui.press(keys.space);
      await waitFor(() => expect(ui.screen()).toContain('File staged'));
      await ui.press(keys.tab, 'X');
      await waitFor(() =>
        expect(ui.screen()).toContain('Unstage the file to discard it'),
      );
      await new Promise((resolve) => setTimeout(resolve, 2700));
      expect(ui.screen()).toContain('Unstage the file to discard it');
    }, 10000);

    it('stays in Unstaged when Staged fills again after being emptied', async () => {
      await createChanges();
      const ui = await open();
      await ui.press(keys.right, keys.right, keys.space);
      await waitFor(() => {
        expect(ui.pane('Staged')).toEqual(['Nothing staged']);
        expect(ui.pane('Unstaged')[0]).toBe('❯ M changed.txt');
      });

      await ui.press(keys.space);
      await waitFor(() => {
        expect(ui.pane('Staged')).toEqual(['  M changed.txt']);
        expect(ui.pane('Unstaged')[0]).toBe('❯ ? new.txt');
      });
    });

    it('unstages both sides of a staged rename', async () => {
      repo = await createTempRepo();
      await repo.write('old.txt', 'content\n');
      await repo.commitAll('first commit');
      await repo.git('mv', 'old.txt', 'new.txt');
      const ui = await open();

      await ui.press(keys.space);

      await waitFor(() => {
        expect(lists(ui)).toEqual({
          unstaged: ['❯ ? new.txt', '  D old.txt'],
          staged: ['Nothing staged'],
        });
      });
    });

    it('carries on in the other list when one runs empty', async () => {
      repo = await createTempRepo();
      await repo.write('only.txt', '');
      const ui = await open();

      await ui.press(keys.space);
      await waitFor(() => {
        expect(lists(ui)).toEqual({
          unstaged: ['No unstaged changes'],
          staged: ['❯ A only.txt'],
        });
      });

      await ui.press(keys.space);
      await waitFor(() => {
        expect(ui.pane('Unstaged')).toEqual(['❯ ? only.txt']);
      });
    });

    it('stages everything with a and unstages everything with u', async () => {
      await createChanges();
      const ui = await open();

      await ui.press('a');
      await waitFor(() => {
        expect(lists(ui)).toEqual({
          unstaged: ['No unstaged changes'],
          staged: ['❯ M changed.txt', '  A new.txt', '  A staged.txt'],
        });
      });

      await ui.press('u');
      await waitFor(() => {
        expect(lists(ui).staged).toEqual(['Nothing staged']);
      });
      expect(await gitStatus()).toBe(
        ' M changed.txt\n?? new.txt\n?? staged.txt\n',
      );
    });

    it('marks a conflicted file as resolved by staging it', async () => {
      repo = await createTempRepo();
      await repo.write('file.txt', 'base\n');
      await repo.commitAll('first commit');
      await repo.git('switch', '--quiet', '--create', 'topic');
      await repo.write('file.txt', 'topic\n');
      await repo.commitAll('change on topic');
      await repo.git('switch', '--quiet', 'main');
      await repo.write('file.txt', 'main\n');
      await repo.commitAll('change on main');
      await repo.git('merge', 'topic').catch(() => undefined);
      const ui = await open();
      expect(ui.pane('Unstaged')).toEqual(['❯ U file.txt']);

      await repo.write('file.txt', 'resolved\n');
      await ui.press(keys.space);

      await waitFor(() => {
        expect(lists(ui)).toEqual({
          unstaged: ['No unstaged changes'],
          staged: ['❯ M file.txt'],
        });
      });
    });

    it('reports why an operation failed and shows the current state', async () => {
      await createChanges();
      const ui = await open();
      await rm(path.join(repo.dir, 'new.txt'));

      await ui.press(keys.down, keys.space);

      await waitFor(() => {
        expect(ui.screen()).toContain(
          "pathspec 'new.txt' did not match any files",
        );
        expect(ui.pane('Unstaged')).toEqual(['❯ M changed.txt']);
      });
    });

    it('does not start an operation while another one is running', async () => {
      await createChanges();
      let finish = () => {};
      const stage = jest.fn<Repository['stage']>().mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const stageAll = jest.fn<Repository['stageAll']>();
      const ui = await open({ overrides: { stage, stageAll } });

      await ui.press(keys.space, keys.space, 'a');

      expect(stage).toHaveBeenCalledTimes(1);
      expect(stageAll).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(ui.screen()).toContain('Working...');
      });

      finish();
      await waitFor(() => {
        expect(ui.screen()).not.toContain('Working...');
      });
    });
  });

  describe('discarding', () => {
    it('restores the selected file after a confirmation', async () => {
      await createChanges();
      const ui = await open();

      await ui.press('X');
      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Discard the unstaged changes to changed.txt? This cannot be undone.',
        );
      });
      await expect(read('changed.txt')).resolves.toBe('two\n');

      await ui.press('y');

      await waitFor(() => {
        expect(ui.pane('Unstaged')).toEqual(['❯ ? new.txt']);
      });
      await expect(read('changed.txt')).resolves.toBe('one\n');
    });

    it('deletes a new file after a confirmation', async () => {
      await createChanges();
      const ui = await open();

      await ui.press(keys.down, 'X');
      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Delete the new file new.txt? This cannot be undone.',
        );
      });
      await ui.press('y');

      await waitFor(() => {
        expect(ui.pane('Unstaged')).toEqual(['❯ M changed.txt']);
      });
      await expect(read('new.txt')).rejects.toThrow('ENOENT');
    });

    it('keeps the file when the answer is no', async () => {
      await createChanges();
      const ui = await open();

      await ui.press('X');
      await waitFor(() => {
        expect(ui.screen()).toContain('Discard the unstaged changes');
      });
      await ui.press('n');

      await waitFor(() => {
        expect(ui.screen()).not.toContain('Discard the unstaged changes');
      });
      await expect(read('changed.txt')).resolves.toBe('two\n');
    });

    it('does not discard what is staged', async () => {
      await createChanges();
      const ui = await open();

      await ui.press(keys.tab, 'X');

      await waitFor(() => {
        expect(ui.screen()).toContain('Unstage the file to discard it');
      });
      expect(await gitStatus()).toContain('A  staged.txt');
    });
  });

  describe('committing', () => {
    const lastCommit = () =>
      repo.git('log', '--max-count=1', '--format=%s', '--name-only');

    it('commits what is staged under the message that is typed', async () => {
      await createChanges();
      const ui = await open();

      await ui.press('c');
      await waitFor(() => {
        expect(ui.screen()).toContain('Commit message:');
      });
      await ui.type('add the staged file');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Committed');
        expect(ui.pane('Staged')).toEqual(['Nothing staged']);
      });
      expect(await lastCommit()).toBe('add the staged file\n\nstaged.txt\n');
      expect(await gitStatus()).toBe(' M changed.txt\n?? new.txt\n');
    });

    it('takes every key as part of the message while it is typed', async () => {
      await createChanges();
      const ui = await open();

      // Outside the prompt these would quit, reload, switch views and stage.
      await ui.press('c');
      await ui.type('q r 1 3 a u x');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Committed');
      });
      expect(await lastCommit()).toBe('q r 1 3 a u x\n\nstaged.txt\n');
      expect(ui.screen()).toContain('Unstaged (2)');
    });

    it('does not commit when the message is abandoned', async () => {
      await createChanges();
      const ui = await open();

      await ui.press('c');
      await ui.type('never mind');
      await ui.press(keys.escape);

      await waitFor(() => {
        expect(ui.screen()).not.toContain('Commit message:');
      });
      expect(await lastCommit()).toBe('first commit\n\nchanged.txt\n');
    });

    it('says so when nothing is staged', async () => {
      await createChanges();
      await repo.git('reset', '--quiet');
      const ui = await open();

      await ui.press('c');

      await waitFor(() => {
        expect(ui.screen()).toContain('Nothing is staged to commit');
      });
      expect(ui.screen()).not.toContain('Commit message:');
    });

    it('adds what is staged to the last commit with A', async () => {
      await createChanges();
      const ui = await open();

      await ui.press('A');
      await waitFor(() => {
        expect(ui.screen()).toContain(
          'Add the staged changes to the last commit?',
        );
      });
      await ui.press('y');

      await waitFor(() => {
        expect(ui.screen()).toContain('Amended the last commit');
      });
      expect(await lastCommit()).toBe(
        'first commit\n\nchanged.txt\nstaged.txt\n',
      );
    });

    it('makes the first commit of a repository', async () => {
      repo = await createTempRepo();
      await repo.write('readme.md', '# hello\n');
      const ui = await open();
      expect(ui.screen()).toContain('(no commits yet)');

      await ui.press(keys.space);
      await waitFor(() => {
        expect(ui.pane('Staged')).toEqual(['❯ A readme.md']);
      });
      await ui.press('c');
      await ui.type('first commit');
      await ui.press(keys.enter);

      await waitFor(() => {
        expect(ui.screen()).toContain('Committed');
        expect(ui.screen()).not.toContain('(no commits yet)');
      });
      expect(await lastCommit()).toBe('first commit\n\nreadme.md\n');
    });
  });
});
