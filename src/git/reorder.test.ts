import { afterEach, describe, expect, it } from '@jest/globals';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  createTempDir,
  createTempRepo,
  type TempRepo,
} from '../test/temp-repo.js';
import { openRepository } from './repository.js';
import { createRewordOperations } from './reword.js';

describe('reordering and squashing commits', () => {
  let repo: TempRepo;
  let other: string | undefined;
  afterEach(async () => {
    await repo?.remove();
    if (other) await rm(other, { recursive: true, force: true });
    other = undefined;
  });
  async function history() {
    repo = await createTempRepo();
    await repo.write('base', 'base\n');
    await repo.commitAll('base');
    await repo.write('first', 'first\n');
    await repo.commitAll('first');
    const first = (await repo.git('rev-parse', 'HEAD')).trim();
    await repo.write('second', 'second\n');
    await repo.commitAll('second');
    const second = (await repo.git('rev-parse', 'HEAD')).trim();
    await repo.write('third', 'third\n');
    await repo.commitAll('third');
    return { first, second, tip: (await repo.git('rev-parse', 'HEAD')).trim() };
  }
  it.each(['up', 'down'] as const)(
    'moves a commit %s while preserving trees, dirty files and shared branches',
    async (direction) => {
      const { first, second, tip } = await history();
      await repo.git('branch', 'shared');
      await repo.git('update-ref', 'refs/remotes/origin/main', tip);
      await repo.write('base', 'staged\n');
      await repo.git('add', 'base');
      await repo.write('base', 'unstaged\n');
      const status = await repo.git('status', '--porcelain');
      const tree = (await repo.git('rev-parse', 'HEAD^{tree}')).trim();
      const patch = await repo.git('diff', 'HEAD~3', 'HEAD');
      const repository = await openRepository(repo.dir);
      const selected = await repository.moveCommit(
        direction === 'up' ? first : second,
        direction,
      );
      expect(
        (await repo.git('log', '--format=%s', 'main')).trim().split('\n'),
      ).toEqual(['third', 'first', 'second', 'base']);
      expect(
        (await repo.git('show', '-s', '--format=%s', selected)).trim(),
      ).toBe(direction === 'up' ? 'first' : 'second');
      expect((await repo.git('rev-parse', 'HEAD^{tree}')).trim()).toBe(tree);
      expect((await repo.git('rev-parse', 'shared')).trim()).toBe(
        (await repo.git('rev-parse', 'main')).trim(),
      );
      expect((await repo.git('rev-parse', 'origin/main')).trim()).toBe(tip);
      expect(await repo.git('status', '--porcelain')).toBe(status);
      expect(await repo.git('diff', 'HEAD~3', 'HEAD')).toBe(patch);
      expect(await readFile(path.join(repo.dir, 'base'), 'utf8')).toBe(
        'unstaged\n',
      );
      expect(await repo.git('show', 'HEAD~2:second')).toBe('second\n');
    },
  );
  it('squashes a commit into its parent and preserves descendants and staged changes', async () => {
    const { second, tip } = await history();
    await repo.git('branch', 'shared');
    await repo.write('base', 'staged\n');
    await repo.git('add', 'base');
    const status = await repo.git('status', '--porcelain');
    const tree = (await repo.git('rev-parse', 'HEAD^{tree}')).trim();
    const patch = await repo.git('diff', 'HEAD~3', 'HEAD');
    const repository = await openRepository(repo.dir);
    const combined = await repository.squashCommit(second, 'combined\n\nbody');
    expect(
      (await repo.git('log', '--format=%s', 'main')).trim().split('\n'),
    ).toEqual(['third', 'combined', 'base']);
    expect((await repo.git('show', '-s', '--format=%B', combined)).trim()).toBe(
      'combined\n\nbody',
    );
    expect((await repo.git('rev-parse', 'HEAD^{tree}')).trim()).toBe(tree);
    expect((await repo.git('rev-parse', 'shared')).trim()).toBe(
      (await repo.git('rev-parse', 'main')).trim(),
    );
    expect((await repo.git('rev-parse', 'main')).trim()).not.toBe(tip);
    expect(await repo.git('status', '--porcelain')).toBe(status);
    expect(await repo.git('diff', 'HEAD~2', 'HEAD')).toBe(patch);
  });
  it('rejects conflicting changes without moving refs', async () => {
    repo = await createTempRepo();
    await repo.write('file', 'base\n');
    await repo.commitAll('base');
    await repo.write('file', 'first\n');
    await repo.commitAll('first');
    await repo.write('file', 'second\n');
    await repo.commitAll('second');
    const tip = (await repo.git('rev-parse', 'HEAD')).trim();
    await expect(
      (await openRepository(repo.dir)).moveCommit(tip, 'down'),
    ).rejects.toThrow('conflict');
    expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(tip);
  });
  it('rejects forks and local branches at the intermediate commit', async () => {
    const { first, second, tip } = await history();
    const repository = await openRepository(repo.dir);
    await repo.git('branch', 'old', first);
    await expect(repository.squashCommit(second, 'combined')).rejects.toThrow(
      'branch tip',
    );
    await repo.git('branch', '-D', 'old');
    await repo.git('switch', '-qc', 'fork', first);
    await repo.write('fork', 'fork');
    await repo.commitAll('fork');
    await repo.git('switch', '-q', 'main');
    await expect(repository.moveCommit(second, 'down')).rejects.toThrow('fork');
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(tip);
  });
  it('rejects affected branches checked out in another worktree', async () => {
    const { second, tip } = await history();
    await repo.git('branch', 'other');
    other = await createTempDir();
    await repo.git('worktree', 'add', '--quiet', other, 'other');
    const repository = await openRepository(repo.dir);
    await expect(repository.squashCommit(second, 'combined')).rejects.toThrow(
      'another worktree',
    );
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(tip);
  });
  it('rejects concurrent branch updates', async () => {
    const { first, second, tip } = await history();
    await repo.git('branch', 'shared');
    let lists = 0;
    const operations = createRewordOperations(repo.dir, async (...args) => {
      const output = await repo.git(...args);
      if (args[0] === 'for-each-ref' && args[1]?.startsWith('--format=')) {
        lists++;
        if (lists === 2)
          await repo.git('update-ref', 'refs/heads/shared', first, tip);
      }
      return output;
    });
    await expect(operations.squashCommit(second, 'combined')).rejects.toThrow();
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(tip);
    expect((await repo.git('rev-parse', 'shared')).trim()).toBe(first);
  });
  it('rejects root commits and merge commits without changing refs', async () => {
    const { first } = await history();
    const repository = await openRepository(repo.dir);
    const root = (await repo.git('rev-parse', 'HEAD~3')).trim();
    await expect(repository.moveCommit(root, 'down')).rejects.toThrow('root');
    await expect(repository.squashCommit(root, 'combined')).rejects.toThrow(
      'root',
    );
    await repo.git('switch', '-qc', 'side', first);
    await repo.write('side', 'side');
    await repo.commitAll('side');
    await repo.git('switch', '-q', 'main');
    await repo.git('merge', '--no-ff', '--quiet', 'side', '-m', 'merge');
    const merge = (await repo.git('rev-parse', 'HEAD')).trim();
    await expect(repository.squashCommit(merge, 'combined')).rejects.toThrow(
      'merge',
    );
    await expect(repository.moveCommit(merge, 'down')).rejects.toThrow('merge');
    expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(merge);
  });
});
