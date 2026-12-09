import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import {
  createTempDir,
  createTempRepo,
  type TempRepo,
} from '../test/temp-repo.js';
import { openRepository } from './repository.js';
import { GitError } from './run-git.js';

describe('openRepository', () => {
  let repo: TempRepo;

  beforeEach(async () => {
    repo = await createTempRepo();
  });

  afterEach(async () => {
    await repo.remove();
  });

  it('finds the repository root from a subdirectory', async () => {
    await repo.write('packages/app/index.ts', '');

    const repository = await openRepository(
      path.join(repo.dir, 'packages/app'),
    );

    expect(repository.root).toBe(repo.dir);
  });

  it('rejects outside a repository', async () => {
    const dir = await createTempDir();

    try {
      const failure = openRepository(dir);

      await expect(failure).rejects.toBeInstanceOf(GitError);
      await expect(failure).rejects.toThrow(/^not a git repository/);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  describe('getStatus', () => {
    it('describes a repository without commits', async () => {
      const repository = await openRepository(repo.dir);

      await expect(repository.getStatus()).resolves.toEqual({
        branch: {
          head: 'main',
          oid: undefined,
          upstream: undefined,
          ahead: 0,
          behind: 0,
        },
        files: [],
      });
    });

    it('lists changes relative to the root, wherever it was opened', async () => {
      await repo.write('packages/app/index.ts', 'one\n');
      await repo.commitAll('add app');
      await repo.write('packages/app/index.ts', 'two\n');
      await repo.write('notes.txt', '');

      const repository = await openRepository(
        path.join(repo.dir, 'packages/app'),
      );
      const { branch, files } = await repository.getStatus();

      expect(branch.oid).toMatch(/^[0-9a-f]{40}$/);
      expect(files).toEqual([
        {
          path: 'packages/app/index.ts',
          index: '.',
          worktree: 'M',
          conflicted: false,
        },
        { path: 'notes.txt', index: '?', worktree: '?', conflicted: false },
      ]);
    });

    it('reports a staged rename with both paths', async () => {
      await repo.write('old.txt', 'content\n');
      await repo.commitAll('add file');
      await repo.git('mv', 'old.txt', 'new.txt');

      const repository = await openRepository(repo.dir);

      expect((await repository.getStatus()).files).toEqual([
        {
          path: 'new.txt',
          origPath: 'old.txt',
          index: 'R',
          worktree: '.',
          conflicted: false,
        },
      ]);
    });
  });

  describe('stage / unstage', () => {
    it('stages and unstages a new file before the first commit', async () => {
      await repo.write('first.txt', 'hello\n');
      const repository = await openRepository(repo.dir);

      await repository.stage(['first.txt']);
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'first.txt', index: 'A', worktree: '.' },
      ]);

      await repository.unstage(['first.txt']);
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'first.txt', index: '?', worktree: '?' },
      ]);
    });

    it('stages and unstages a modification and a deletion', async () => {
      await repo.write('changed.txt', 'one\n');
      await repo.write('removed.txt', 'one\n');
      await repo.commitAll('add files');
      await repo.write('changed.txt', 'two\n');
      await rm(path.join(repo.dir, 'removed.txt'));
      const repository = await openRepository(repo.dir);

      await repository.stage(['changed.txt', 'removed.txt']);
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'changed.txt', index: 'M', worktree: '.' },
        { path: 'removed.txt', index: 'D', worktree: '.' },
      ]);

      await repository.unstage(['changed.txt', 'removed.txt']);
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'changed.txt', index: '.', worktree: 'M' },
        { path: 'removed.txt', index: '.', worktree: 'D' },
      ]);
    });

    it('unstages a rename when given both of its paths', async () => {
      await repo.write('old.txt', 'content\n');
      await repo.commitAll('add file');
      await repo.git('mv', 'old.txt', 'new.txt');
      const repository = await openRepository(repo.dir);

      await repository.unstage(['new.txt', 'old.txt']);

      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'old.txt', index: '.', worktree: 'D' },
        { path: 'new.txt', index: '?', worktree: '?' },
      ]);
    });

    it('treats paths literally, not as glob patterns', async () => {
      await repo.write('[a].txt', '');
      await repo.write('a.txt', '');
      const repository = await openRepository(repo.dir);

      await repository.stage(['[a].txt']);

      expect((await repository.getStatus()).files).toMatchObject([
        { path: '[a].txt', index: 'A' },
        { path: 'a.txt', index: '?' },
      ]);
    });

    it('rejects when git refuses the operation', async () => {
      const repository = await openRepository(repo.dir);

      await expect(repository.stage(['missing.txt'])).rejects.toThrow(
        "pathspec 'missing.txt' did not match any files",
      );
    });
  });
});
