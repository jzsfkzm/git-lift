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

  it('splits nearby edits within one ordinary hunk into separate commits', async () => {
    await repo.write('file', 'one\ntwo\nthree\nfour\nfive\n');
    await repo.commitAll('base');
    await repo.write('file', 'ONE\ntwo\nthree\nFOUR\nfive\n');
    const review = await git.reviewPlan([
      { message: 'first', changes: [{ path: 'file', block: 1 }] },
      { message: 'second', changes: [{ path: 'file', block: 2 }] },
    ]);
    await git.commitPlan(review, jest.fn());
    expect(await repo.git('show', 'HEAD~:file')).toBe(
      'ONE\ntwo\nthree\nfour\nfive\n',
    );
    expect(await repo.git('show', 'HEAD:file')).toBe(
      'ONE\ntwo\nthree\nFOUR\nfive\n',
    );
    expect(await repo.git('status', '--short')).toBe('');
  });

  it('splits adjacent additions in one change block across commits', async () => {
    await repo.write('file', 'begin\nend\n');
    await repo.commitAll('base');
    await repo.write('file', 'begin\nalpha\nbeta\nend\n');
    const diff = (
      await git.getDiff((await git.getStatus()).files[0]!, { staged: false })
    ).split('\n');
    const alpha = diff.indexOf('+alpha') + 1;
    const beta = diff.indexOf('+beta') + 1;
    const review = await git.reviewPlan([
      {
        message: 'alpha',
        changes: [{ path: 'file', ranges: [[alpha, alpha]] }],
      },
      { message: 'beta', changes: [{ path: 'file', ranges: [[beta, beta]] }] },
    ]);
    await git.commitPlan(review, jest.fn());
    expect(await repo.git('show', 'HEAD~:file')).toBe('begin\nalpha\nend\n');
    expect(await repo.git('show', 'HEAD:file')).toBe(
      'begin\nalpha\nbeta\nend\n',
    );
    expect(await repo.git('status', '--short')).toBe('');
  });

  it('keeps adjacent replacements in order in intermediate commits', async () => {
    await repo.write('file', 'one\ntwo\nend\n');
    await repo.commitAll('base');
    await repo.write('file', 'ONE\nTWO\nend\n');
    const diff = (
      await git.getDiff((await git.getStatus()).files[0]!, { staged: false })
    ).split('\n');
    const line = (value: string) => diff.indexOf(value) + 1;
    const review = await git.reviewPlan([
      {
        message: 'one',
        changes: [
          {
            path: 'file',
            ranges: [
              [line('-one'), line('-one')],
              [line('+ONE'), line('+ONE')],
            ],
          },
        ],
      },
      {
        message: 'two',
        changes: [
          {
            path: 'file',
            ranges: [
              [line('-two'), line('-two')],
              [line('+TWO'), line('+TWO')],
            ],
          },
        ],
      },
    ]);
    await git.commitPlan(review, jest.fn());
    expect(await repo.git('show', 'HEAD~:file')).toBe('ONE\ntwo\nend\n');
    expect(await repo.git('show', 'HEAD:file')).toBe('ONE\nTWO\nend\n');
    expect(await repo.git('status', '--short')).toBe('');
  });

  it('rejects duplicate changed lines and ranges without changes', async () => {
    await repo.write('file', 'begin\nend\n');
    await repo.commitAll('base');
    await repo.write('file', 'begin\nalpha\nbeta\nend\n');
    const diff = (
      await git.getDiff((await git.getStatus()).files[0]!, { staged: false })
    ).split('\n');
    const alpha = diff.indexOf('+alpha') + 1;
    await expect(
      git.reviewPlan([
        {
          message: 'one',
          changes: [{ path: 'file', ranges: [[alpha, alpha]] }],
        },
        {
          message: 'two',
          changes: [{ path: 'file', ranges: [[alpha, alpha]] }],
        },
      ]),
    ).rejects.toThrow('Overlapping');
    await expect(
      git.reviewPlan([
        { message: 'bad', changes: [{ path: 'file', ranges: [[1, 1]] }] },
      ]),
    ).rejects.toThrow('No changed lines');
  });

  it('rejects mixing blocks and hunks for the same file', async () => {
    await repo.write('file', 'one\ntwo\nthree\nfour\n');
    await repo.commitAll('base');
    await repo.write('file', 'ONE\ntwo\nthree\nFOUR\n');
    await expect(
      git.reviewPlan([
        { message: 'one', changes: [{ path: 'file', block: 1 }] },
        { message: 'two', changes: [{ path: 'file', hunk: 1 }] },
      ]),
    ).rejects.toThrow('Overlapping');
  });

  it('checks later partial patches before creating the first commit', async () => {
    await repo.write('file', 'one\ntwo\nthree\nfour\nfive\n');
    await repo.commitAll('base');
    await repo.write('file', 'ONE\ntwo\nthree\nFOUR\nfive\n');
    const review = await git.reviewPlan([
      { message: 'first', changes: [{ path: 'file', block: 1 }] },
      { message: 'second', changes: [{ path: 'file', block: 2 }] },
    ]);
    review.groups[1]!.changes[0]!.patch =
      review.groups[1]!.changes[0]!.patch.replace('-four', '-wrong');
    await expect(git.commitPlan(review, jest.fn())).rejects.toThrow();
    expect(await repo.git('log', '-1', '--format=%s')).toBe('base\n');
    expect(await repo.git('status', '--short')).toBe(' M file\n');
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
