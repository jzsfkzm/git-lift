import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { chmod } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTempRepo, type TempRepo } from '../test/temp-repo.js';
import { openRepository, type Repository } from './repository.js';

describe('split commits', () => {
  let repo: TempRepo;
  let git: Repository;
  beforeEach(async () => {
    repo = await createTempRepo();
    git = await openRepository(repo.dir);
  });
  afterEach(async () => repo.remove());
  const plan = [
    { message: 'first', changes: [{ path: 'one' }] },
    { message: 'second', changes: [{ path: 'two' }] },
  ];

  it('keeps unrelated staged work and unstaged edits to a staged file', async () => {
    await repo.write('two', 'staged');
    await repo.write('other', 'unrelated');
    await repo.git('add', 'two', 'other');
    await repo.write('two', 'working');
    await repo.write('one', 'new');
    const review = await git.reviewPlan(plan);
    await git.commitPlan(review, jest.fn());
    expect(await repo.git('ls-tree', '--name-only', 'HEAD~')).toBe('one\n');
    expect(await repo.git('show', 'HEAD:two')).toBe('staged');
    expect(await repo.git('status', '--short')).toBe('A  other\n M two\n');
  });

  it('uses the original numbering when earlier insertions shift later hunks', async () => {
    const base = Array.from({ length: 24 }, (_, i) => i + '\n').join('');
    await repo.write('file', base);
    await repo.commitAll('base');
    await repo.write('file', 'start\n' + base + 'end\n');
    const review = await git.reviewPlan(
      [1, 2].map((hunk) => ({
        message: 'part ' + hunk,
        changes: [{ path: 'file', hunk }],
      })),
    );
    await git.commitPlan(review, jest.fn());
    expect(await repo.git('show', 'HEAD~:file')).toBe('start\n' + base);
    expect(await repo.git('status', '--short')).toBe('');
  });

  it('rejects overlaps and changed files before committing', async () => {
    await repo.write('one', 'new');
    await repo.write('two', 'another');
    await expect(git.reviewPlan([...plan, ...plan])).rejects.toThrow(
      'Overlapping',
    );
    const review = await git.reviewPlan(plan);
    await repo.write('one', 'edited');
    await expect(git.commitPlan(review, jest.fn())).rejects.toThrow('changed');
    expect((await git.getStatus()).branch.oid).toBeUndefined();
  });

  it('stops at a failed hook without staging the failed group', async () => {
    await repo.write('one', 'first');
    await repo.write('two', 'second');
    await repo.write(
      '.git/hooks/commit-msg',
      '#!/bin/sh\n! grep -q second "$1"\n',
    );
    await chmod(join(repo.dir, '.git/hooks/commit-msg'), 0o755);
    const progress = jest.fn();
    await expect(
      git.commitPlan(await git.reviewPlan(plan), progress),
    ).rejects.toThrow();
    expect(progress.mock.calls).toEqual([[1]]);
    expect(await repo.git('status', '--short')).toBe('?? two\n');
  });

  it('stops if a file changes between commits that select its hunks', async () => {
    const base = Array.from({ length: 24 }, (_, i) => i + '\n').join('');
    await repo.write('file', base);
    await repo.commitAll('base');
    await repo.write('file', 'start\n' + base + 'end\n');
    const review = await git.reviewPlan(
      [1, 2].map((hunk) => ({
        message: 'part ' + hunk,
        changes: [{ path: 'file', hunk }],
      })),
    );
    await expect(
      git.commitPlan(review, () => {
        writeFileSync(join(repo.dir, 'file'), 'changed during plan\n');
      }),
    ).rejects.toThrow('changed');
    expect(await repo.git('log', '-1', '--format=%s')).toBe('part 1\n');
  });
});
