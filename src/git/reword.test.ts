import { afterEach, describe, expect, it } from '@jest/globals';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createTempRepo,
  createTempDir,
  type TempRepo,
} from '../test/temp-repo.js';
import { rm } from 'node:fs/promises';
import { openRepository } from './repository.js';
import { createRewordOperations } from './reword.js';
import { runGit } from './run-git.js';

describe('editing commit messages', () => {
  let repo: TempRepo;
  let other: string | undefined;
  afterEach(async () => {
    await repo?.remove();
    if (other) await rm(other, { recursive: true, force: true });
    other = undefined;
  });

  it('rewrites shared descendants and merges while preserving trees, dirty files and remote refs', async () => {
    repo = await createTempRepo();
    await repo.write('file', 'base\n');
    await repo.commitAll('original');
    const root = (await repo.git('rev-parse', 'HEAD')).trim();
    await repo.git('branch', 'shared');
    await repo.git('branch', 'side');
    await repo.git('update-ref', 'refs/remotes/origin/main', root);
    await repo.write('main', 'main\n');
    await repo.commitAll('main work');
    await repo.git('switch', '--quiet', 'side');
    await repo.write('side', 'side\n');
    await repo.commitAll('side work');
    await repo.git('switch', '--quiet', 'main');
    await repo.git('merge', '--quiet', '--no-ff', 'side', '-m', 'merge side');
    await repo.git('branch', 'merge-copy');
    const tree = (await repo.git('rev-parse', 'HEAD^{tree}')).trim();
    await repo.write('file', 'dirty\n');
    await repo.write('new', 'untracked\n');
    const status = await repo.git('status', '--porcelain');
    const repository = await openRepository(repo.dir);
    expect(await repository.getCommitMessage(root)).toBe('original');
    await repository.rewordCommit(root, 'new subject\n\nbody');
    const rewrittenRoot = (await repo.git('rev-parse', 'shared')).trim();
    expect(rewrittenRoot).not.toBe(root);
    expect(await repo.git('show', '-s', '--format=%B', rewrittenRoot)).toBe(
      'new subject\n\nbody\n\n',
    );
    expect((await repo.git('rev-parse', 'origin/main')).trim()).toBe(root);
    expect((await repo.git('rev-parse', 'HEAD^{tree}')).trim()).toBe(tree);
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(
      (await repo.git('rev-parse', 'merge-copy')).trim(),
    );
    expect((await repo.git('rev-parse', 'main^2')).trim()).toBe(
      (await repo.git('rev-parse', 'side')).trim(),
    );
    expect((await repo.git('rev-parse', 'main^1^')).trim()).toBe(rewrittenRoot);
    expect((await repo.git('rev-parse', 'side^')).trim()).toBe(rewrittenRoot);
    expect(await repo.git('status', '--porcelain')).toBe(status);
    expect(await readFile(path.join(repo.dir, 'file'), 'utf8')).toBe('dirty\n');
  });

  it('refuses affected branches checked out in another worktree', async () => {
    repo = await createTempRepo();
    await repo.write('file', 'base');
    await repo.commitAll('original');
    const head = (await repo.git('rev-parse', 'HEAD')).trim();
    await repo.git('branch', 'other');
    other = await createTempDir();
    await repo.git('worktree', 'add', '--quiet', other, 'other');
    const repository = await openRepository(repo.dir);
    await expect(repository.rewordCommit(head, 'changed')).rejects.toThrow(
      'checked out in another worktree',
    );
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(head);
    expect((await repo.git('rev-parse', 'other')).trim()).toBe(head);
  });

  it('rejects concurrent branch changes before the transaction', async () => {
    repo = await createTempRepo();
    await repo.write('file', 'base');
    await repo.commitAll('original');
    const head = (await repo.git('rev-parse', 'HEAD')).trim();
    let lists = 0;
    const operations = createRewordOperations(repo.dir, async (...args) => {
      if (args[0] === 'for-each-ref' && args[1]?.startsWith('--format=')) {
        lists++;
        if (lists === 2) await repo.git('branch', 'concurrent');
      }
      return repo.git(...args);
    });
    await expect(operations.rewordCommit(head, 'changed')).rejects.toThrow(
      'Local branches changed',
    );
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(head);
  });
  it('does not overwrite a branch that moves after the final snapshot', async () => {
    repo = await createTempRepo();
    await repo.write('file', 'base');
    await repo.commitAll('original');
    const root = (await repo.git('rev-parse', 'HEAD')).trim();
    await repo.write('file', 'tip');
    await repo.commitAll('tip');
    const tip = (await repo.git('rev-parse', 'HEAD')).trim();
    await repo.git('branch', 'second');
    let lists = 0;
    const operations = createRewordOperations(repo.dir, async (...args) => {
      const output = await repo.git(...args);
      if (args[0] === 'for-each-ref' && args[1]?.startsWith('--format=')) {
        lists++;
        if (lists === 2)
          await repo.git('update-ref', 'refs/heads/second', root, tip);
      }
      return output;
    });
    await expect(operations.rewordCommit(root, 'changed')).rejects.toThrow();
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(tip);
    expect((await repo.git('rev-parse', 'second')).trim()).toBe(root);
  });
  it('refuses to invalidate commit signatures before moving any branch', async () => {
    repo = await createTempRepo();
    await repo.write('file', 'base');
    await repo.commitAll('original');
    const original = (await repo.git('rev-parse', 'HEAD')).trim();
    const object = await repo.git('cat-file', 'commit', original);
    const signed = object.replace(
      '\n\n',
      '\ngpgsig fake-signature\n fake-continuation\n\n',
    );
    const oid = (
      await runGit(['hash-object', '-t', 'commit', '-w', '--stdin'], {
        cwd: repo.dir,
        input: signed,
      })
    ).trim();
    await repo.git('update-ref', 'refs/heads/main', oid, original);
    await repo.git('branch', 'second');
    const repository = await openRepository(repo.dir);
    await expect(repository.rewordCommit(oid, 'changed')).rejects.toThrow(
      'signed commit',
    );
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(oid);
    expect((await repo.git('rev-parse', 'second')).trim()).toBe(oid);
  });
  it('refuses shallow history without moving the branch', async () => {
    repo = await createTempRepo();
    await repo.write('file', 'base');
    await repo.commitAll('original');
    const head = (await repo.git('rev-parse', 'HEAD')).trim();
    await writeFile(path.join(repo.dir, '.git', 'shallow'), head + '\n');
    const repository = await openRepository(repo.dir);
    await expect(repository.rewordCommit(head, 'changed')).rejects.toThrow(
      'shallow repository',
    );
    expect((await repo.git('rev-parse', 'main')).trim()).toBe(head);
  });
});
