import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup } from 'ink-testing-library';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { openRepository, type Repository } from '../git/repository.js';
import {
  createFakeRepository,
  fileStatus,
  type FakeStatus,
} from '../test/fake-repository.js';
import { keys, renderUi } from '../test/render-ui.js';
import { createTempRepo, type TempRepo } from '../test/temp-repo.js';
import { waitFor } from '../test/wait-for.js';
import { StatusView } from './status-view.js';

afterEach(cleanup);

function renderView(
  repository: Repository,
  options: { interactive?: boolean; rows?: number } = {},
) {
  const { interactive = true, rows } = options;
  return renderUi(
    <StatusView repository={repository} interactive={interactive} />,
    { rows },
  );
}

/** Renders a fixed status and waits until it is on screen. */
async function renderStatus(
  status: FakeStatus,
  options?: Parameters<typeof renderView>[1],
) {
  const repository = createFakeRepository(status);
  const ui = renderView(repository, options);
  await waitFor(() => {
    expect(ui.lastFrame()).toContain('demo on ');
  });
  return { ...ui, repository };
}

/**
 * The rows of the file list, without the cursor column. The list is the block
 * between the two blank lines that separate it from the header and footer.
 */
function fileRows(frame: string | undefined): string[] {
  const lines = (frame ?? '').split('\n');
  const start = lines.indexOf('') + 1;
  const end = lines.indexOf('', start);

  return lines
    .slice(start, end === -1 ? undefined : end)
    .map((line) => line.slice(2));
}

describe('StatusView', () => {
  describe('rendering', () => {
    it('shows the repository, the branch and how far it has diverged', async () => {
      const { lastFrame } = await renderStatus({
        branch: { head: 'feature/login', ahead: 2, behind: 1 },
      });

      expect(lastFrame()).toContain('demo on feature/login ↑2 ↓1');
    });

    it('hides the divergence when the branch is in sync', async () => {
      const { lastFrame } = await renderStatus({ branch: { head: 'main' } });

      expect(lastFrame()).not.toMatch(/[↑↓]\d/);
    });

    it('labels a detached HEAD with its commit', async () => {
      const { lastFrame } = await renderStatus({
        branch: { head: undefined, oid: 'a1b2c3d4e5f60718293a4b5c6d7e8f90' },
      });

      expect(lastFrame()).toContain('demo on detached HEAD at a1b2c3d');
    });

    it('says so when there are no commits yet', async () => {
      const { lastFrame } = await renderStatus({
        branch: { head: 'main', oid: undefined },
      });

      expect(lastFrame()).toContain('demo on main (no commits yet)');
    });

    it('says so when there is nothing to commit', async () => {
      const { lastFrame } = await renderStatus({ files: [] });

      expect(lastFrame()).toContain('Nothing to commit, working tree clean');
    });

    it('lists files by path with their staged and unstaged state', async () => {
      const { lastFrame } = await renderStatus({
        files: [
          fileStatus('.M', 'src/b.ts'),
          fileStatus('MM', 'src/a.ts'),
          fileStatus('R.', 'new.ts', 'old.ts'),
          fileStatus('UU', 'conflict.ts'),
          fileStatus('??', 'notes.txt'),
        ],
      });

      expect(fileRows(lastFrame())).toEqual([
        'UU conflict.ts',
        'R  old.ts → new.ts',
        '?? notes.txt',
        'MM src/a.ts',
        ' M src/b.ts',
      ]);
    });

    it('shows why the status could not be loaded', async () => {
      const repository = createFakeRepository();
      repository.getStatus.mockRejectedValue(new Error('index file corrupt'));

      const { lastFrame } = renderView(repository);

      await waitFor(() => {
        expect(lastFrame()).toBe('index file corrupt');
      });
    });

    it('is a plain listing when key presses are not available', async () => {
      const { lastFrame } = await renderStatus(
        { files: [fileStatus('.M', 'a.ts')] },
        { interactive: false },
      );

      expect(lastFrame()).toContain('   M a.ts');
      expect(lastFrame()).not.toContain('❯');
      expect(lastFrame()).not.toContain('quit');
    });
  });

  describe('navigation', () => {
    const files = ['a', 'b', 'c'].map((name) => fileStatus('.M', name));

    it('starts on the first file and moves with the arrow keys or j/k', async () => {
      const { lastFrame, press } = await renderStatus({ files });
      expect(lastFrame()).toContain('❯  M a');

      await press(keys.down);
      await waitFor(() => {
        expect(lastFrame()).toContain('❯  M b');
      });

      await press('j');
      await waitFor(() => {
        expect(lastFrame()).toContain('❯  M c');
      });

      await press(keys.up);
      await waitFor(() => {
        expect(lastFrame()).toContain('❯  M b');
      });

      await press('k');
      await waitFor(() => {
        expect(lastFrame()).toContain('❯  M a');
      });
    });

    it('stops at both ends of the list', async () => {
      const { lastFrame, press } = await renderStatus({ files });

      await press(keys.up);
      expect(lastFrame()).toContain('❯  M a');

      await press(keys.down, keys.down, keys.down, keys.down);
      await waitFor(() => {
        expect(lastFrame()).toContain('❯  M c');
      });
    });

    it('scrolls a list that is taller than the terminal', async () => {
      const many = Array.from({ length: 30 }, (_, index) =>
        fileStatus('.M', `file-${String(index).padStart(2, '0')}`),
      );
      const { lastFrame, press } = await renderStatus(
        { files: many },
        { rows: 13 },
      );

      await waitFor(() => {
        expect(fileRows(lastFrame())).toEqual([
          ' M file-00',
          ' M file-01',
          ' M file-02',
          ' M file-03',
          ' M file-04',
          '↓ 25 more',
        ]);
      });

      await press(...Array.from({ length: 10 }, () => keys.down));

      await waitFor(() => {
        expect(fileRows(lastFrame())).toEqual([
          '↑ 8 more',
          ' M file-08',
          ' M file-09',
          ' M file-10',
          ' M file-11',
          ' M file-12',
          '↓ 17 more',
        ]);
        expect(lastFrame()).toContain('❯  M file-10');
      });
    });
  });

  describe('staging', () => {
    let repo: TempRepo;

    afterEach(async () => {
      await repo.remove();
    });

    /** A repository with one committed file that has since been modified. */
    async function renderChangedRepo() {
      repo = await createTempRepo();
      await repo.write('committed.txt', 'one\n');
      await repo.commitAll('add file');
      await repo.write('committed.txt', 'two\n');
      await repo.write('new.txt', 'new\n');

      const ui = renderView(await openRepository(repo.dir));
      await waitFor(() => {
        expect(fileRows(ui.lastFrame())).toEqual([
          ' M committed.txt',
          '?? new.txt',
        ]);
      });
      return ui;
    }

    it('stages the selected file with space, and unstages it again', async () => {
      const { lastFrame, press } = await renderChangedRepo();

      await press(keys.space);
      await waitFor(() => {
        expect(fileRows(lastFrame())).toEqual([
          'M  committed.txt',
          '?? new.txt',
        ]);
      });
      expect(await repo.git('status', '--short')).toBe(
        'M  committed.txt\n?? new.txt\n',
      );

      await press(keys.space);
      await waitFor(() => {
        expect(fileRows(lastFrame())).toEqual([
          ' M committed.txt',
          '?? new.txt',
        ]);
      });
      expect(await repo.git('status', '--short')).toBe(
        ' M committed.txt\n?? new.txt\n',
      );
    });

    it('keeps the cursor on a new file when staging moves it in git', async () => {
      const { lastFrame, press } = await renderChangedRepo();

      await press(keys.down, keys.space);

      await waitFor(() => {
        expect(lastFrame()).toContain('❯ A  new.txt');
      });
    });

    it('stages the rest of a partially staged file', async () => {
      const { lastFrame, press } = await renderChangedRepo();
      await repo.git('add', 'committed.txt');
      await repo.write('committed.txt', 'three\n');
      await press('r');
      await waitFor(() => {
        expect(lastFrame()).toContain('❯ MM committed.txt');
      });

      await press(keys.space);

      await waitFor(() => {
        expect(lastFrame()).toContain('❯ M  committed.txt');
      });
    });

    it('picks up changes made elsewhere with r', async () => {
      const { lastFrame, press } = await renderChangedRepo();
      await repo.write('later.txt', '');

      await press('r');

      await waitFor(() => {
        expect(fileRows(lastFrame())).toEqual([
          ' M committed.txt',
          '?? later.txt',
          '?? new.txt',
        ]);
      });
    });

    it('reports a failed operation and shows the current state', async () => {
      const { lastFrame, press } = await renderChangedRepo();
      await rm(path.join(repo.dir, 'new.txt'));

      await press(keys.down, keys.space);

      await waitFor(() => {
        expect(lastFrame()).toContain(
          "pathspec 'new.txt' did not match any files",
        );
        expect(fileRows(lastFrame())).toEqual([' M committed.txt']);
      });
    });

    it('clears the error after the next successful operation', async () => {
      const { lastFrame, press } = await renderChangedRepo();
      await rm(path.join(repo.dir, 'new.txt'));
      await press(keys.down, keys.space);
      await waitFor(() => {
        expect(lastFrame()).toContain('did not match any files');
      });

      await press('r');

      await waitFor(() => {
        expect(lastFrame()).not.toContain('did not match any files');
      });
    });
  });

  it('unstages both paths of a staged rename', async () => {
    const { press, repository } = await renderStatus({
      files: [fileStatus('R.', 'new.ts', 'old.ts')],
    });

    await press(keys.space);

    await waitFor(() => {
      expect(repository.unstage).toHaveBeenCalledWith(['new.ts', 'old.ts']);
    });
    expect(repository.stage).not.toHaveBeenCalled();
  });

  it('ignores key presses while an operation is still running', async () => {
    let finish = () => {};
    const { press, repository } = await renderStatus({
      files: [fileStatus('.M', 'a.ts')],
    });
    repository.stage.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );

    await press(keys.space, keys.space, 'r');
    expect(repository.stage).toHaveBeenCalledTimes(1);
    expect(repository.getStatus).toHaveBeenCalledTimes(1);

    finish();
    await waitFor(() => {
      expect(repository.getStatus).toHaveBeenCalledTimes(2);
    });
  });
});
