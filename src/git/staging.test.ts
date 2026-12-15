import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createTempRepo, type TempRepo } from '../test/temp-repo.js';
import { openRepository } from './repository.js';

describe('staging operations', () => {
  let repo: TempRepo;

  beforeEach(async () => {
    repo = await createTempRepo();
  });

  afterEach(async () => {
    await repo.remove();
  });

  it('keeps both sides of a partial stage and includes new files', async () => {
    await repo.write('file', 'original\n');
    await repo.commitAll('initial');
    await repo.write('file', 'staged\n');
    await repo.git('add', 'file');
    await repo.write('file', 'original\n');
    await repo.write('new file', 'new content\n');
    const repository = await openRepository(repo.dir);
    const { files } = await repository.getStatus();
    const patch = await repository.getUncommittedDiff(files);
    expect(patch).toContain('-original\n+staged');
    expect(patch).toContain('-staged\n+original');
    expect(patch).toContain('+new content');
  });

  it('rejects a reviewed commit if a proposed file or the index changes', async () => {
    await repo.write('one', 'staged');
    await repo.git('add', 'one');
    await repo.write('two', 'new');
    const repository = await openRepository(repo.dir);
    const review = await repository.getStagedSnapshot(['two']);
    await repo.write('two', 'newer');
    await expect(repository.commit('stale', review)).rejects.toThrow('Review');
    await repo.write('two', 'new');
    await repo.write('one', 'different');
    await repo.git('add', 'one');
    await expect(repository.commit('stale', review)).rejects.toThrow('Review');
    expect(await repo.git('status', '--short')).toContain('?? two');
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

    it('lists the files of a new directory one by one', async () => {
      await repo.write('docs/guide/intro.md', '');
      await repo.write('docs/readme.md', '');

      const repository = await openRepository(repo.dir);

      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'docs/guide/intro.md', index: '?' },
        { path: 'docs/readme.md', index: '?' },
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

    it('stages and unstages everything at once', async () => {
      await repo.write('changed.txt', 'one\n');
      await repo.write('removed.txt', 'one\n');
      await repo.commitAll('add files');
      await repo.write('changed.txt', 'two\n');
      await rm(path.join(repo.dir, 'removed.txt'));
      await repo.write('new/file.txt', '');
      const repository = await openRepository(repo.dir);

      await repository.stageAll();
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'changed.txt', index: 'M', worktree: '.' },
        { path: 'new/file.txt', index: 'A', worktree: '.' },
        { path: 'removed.txt', index: 'D', worktree: '.' },
      ]);

      await repository.unstageAll();
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'changed.txt', index: '.', worktree: 'M' },
        { path: 'removed.txt', index: '.', worktree: 'D' },
        { path: 'new/file.txt', index: '?', worktree: '?' },
      ]);
    });

    it('unstages everything before the first commit', async () => {
      await repo.write('first.txt', '');
      const repository = await openRepository(repo.dir);
      await repository.stageAll();

      await repository.unstageAll();

      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'first.txt', index: '?', worktree: '?' },
      ]);
    });

    it('rejects when git refuses the operation', async () => {
      const repository = await openRepository(repo.dir);

      await expect(repository.stage(['missing.txt'])).rejects.toThrow(
        "pathspec 'missing.txt' did not match any files",
      );
    });
  });

  describe('discard', () => {
    const read = (file: string) => readFile(path.join(repo.dir, file), 'utf8');

    it('restores a modified and a deleted file', async () => {
      await repo.write('changed.txt', 'one\n');
      await repo.write('removed.txt', 'one\n');
      await repo.commitAll('add files');
      await repo.write('changed.txt', 'two\n');
      await rm(path.join(repo.dir, 'removed.txt'));
      const repository = await openRepository(repo.dir);
      const { files } = await repository.getStatus();

      for (const file of files) {
        await repository.discard(file);
      }

      expect((await repository.getStatus()).files).toEqual([]);
      await expect(read('changed.txt')).resolves.toBe('one\n');
      await expect(read('removed.txt')).resolves.toBe('one\n');
    });

    it('keeps what is already staged', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('add file');
      await repo.write('file.txt', 'two\n');
      await repo.git('add', 'file.txt');
      await repo.write('file.txt', 'three\n');
      const repository = await openRepository(repo.dir);

      await repository.discard({ path: 'file.txt', index: 'M' });

      await expect(read('file.txt')).resolves.toBe('two\n');
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'file.txt', index: 'M', worktree: '.' },
      ]);
    });

    it('deletes an untracked file and nothing else', async () => {
      await repo.write('scratch/a.txt', '');
      await repo.write('scratch/b.txt', '');
      const repository = await openRepository(repo.dir);

      await repository.discard({ path: 'scratch/a.txt', index: '?' });

      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'scratch/b.txt' },
      ]);
    });
  });

  describe('partial staging', () => {
    async function select(staged: boolean, text: string) {
      const repository = await openRepository(repo.dir);
      const file = (await repository.getStatus()).files[0]!;
      const patch = await repository.getDiff(file, { staged });
      const row = patch.split('\n').findIndex((line) => line.startsWith(text));
      expect(row).toBeGreaterThan(-1);
      await repository.applySelection(file, staged, patch, row);
    }

    it('stages and unstages a later hunk independently of earlier insertions', async () => {
      const base = Array.from({ length: 20 }, (_, i) => i + '\n').join('');
      await repo.write('file', base);
      await repo.commitAll('base');
      await repo.write('file', 'first\n' + base + 'last\n');
      await select(false, '@@ -18');
      expect(await repo.git('show', ':file')).toBe(base + 'last\n');
      await select(false, '@@');
      await select(true, '@@ -18');
      expect(await repo.git('show', ':file')).toBe('first\n' + base);
    });

    it('keeps already staged lines and handles replacements in either direction', async () => {
      await repo.write('file', 'a\nb\nc\n');
      await repo.commitAll('base');
      await repo.write('file', 'A\nb\nc\n');
      await repo.git('add', 'file');
      await repo.write('file', 'A\nB\nc\n');
      await select(false, '-b');
      expect(await repo.git('show', ':file')).toBe('A\nc\n');
      await select(false, '+B');
      await select(true, '+B');
      expect(await repo.git('show', ':file')).toBe('A\nc\n');
      await select(true, '-b');
      expect(await repo.git('show', ':file')).toBe('A\nb\nc\n');
      expect(await readFile(path.join(repo.dir, 'file'), 'utf8')).toBe(
        'A\nB\nc\n',
      );
    });

    it('handles a new file, spaces and a missing final newline', async () => {
      await repo.write('new file', 'first\nlast');
      await select(false, '+last');
      expect(await repo.git('show', ':new file')).toBe('last');
      await select(false, '+first');
      await select(true, '+first');
      expect(await repo.git('show', ':new file')).toBe('last');
      await select(true, '@@');
      expect(await repo.git('ls-files')).toBe('');
    });

    it('can stage part of a deletion and unstage part of a deleted file', async () => {
      await repo.write('file', 'a\nb\n');
      await repo.commitAll('base');
      await rm(path.join(repo.dir, 'file'));
      await select(false, '-a');
      expect(await repo.git('show', ':file')).toBe('b\n');
      await select(false, '@@');
      expect(await repo.git('ls-files')).toBe('');
      await select(true, '-b');
      expect(await repo.git('show', ':file')).toBe('b\n');
    });

    it('refuses a stale selection without changing the index', async () => {
      await repo.write('file', 'a\n');
      await repo.commitAll('base');
      await repo.write('file', 'b\n');
      const repository = await openRepository(repo.dir);
      const file = (await repository.getStatus()).files[0]!;
      const patch = await repository.getDiff(file, { staged: false });
      await repo.write('file', 'c\n');
      await expect(
        repository.applySelection(file, false, patch, 4),
      ).rejects.toThrow('diff changed');
      expect(await repo.git('show', ':file')).toBe('a\n');
    });
  });

  describe('getDiff', () => {
    it('shows unstaged and staged changes of the same file apart', async () => {
      await repo.write('file.txt', 'one\n');
      await repo.commitAll('add file');
      await repo.write('file.txt', 'two\n');
      await repo.git('add', 'file.txt');
      await repo.write('file.txt', 'three\n');
      const repository = await openRepository(repo.dir);
      const file = { path: 'file.txt', index: 'M' } as const;

      const staged = await repository.getDiff(file, { staged: true });
      const unstaged = await repository.getDiff(file, { staged: false });

      expect(staged).toContain('@@ -1 +1 @@\n-one\n+two\n');
      expect(unstaged).toContain('@@ -1 +1 @@\n-two\n+three\n');
    });

    it('shows an untracked file as added lines', async () => {
      await repo.write('notes/new file.txt', 'first\nsecond\n');
      const repository = await openRepository(repo.dir);

      const diff = await repository.getDiff(
        { path: 'notes/new file.txt', index: '?' },
        { staged: false },
      );

      expect(diff).toContain('new file mode');
      expect(diff).toContain('@@ -0,0 +1,2 @@\n+first\n+second\n');
    });

    it('shows a staged rename as a rename', async () => {
      await repo.write('old.txt', 'content\n');
      await repo.commitAll('add file');
      await repo.git('mv', 'old.txt', 'new.txt');
      const repository = await openRepository(repo.dir);
      const [file] = (await repository.getStatus()).files;

      const diff = await repository.getDiff(file!, { staged: true });

      expect(diff).toContain('rename from old.txt\nrename to new.txt\n');
    });

    it('shows a staged file before the first commit', async () => {
      await repo.write('first.txt', 'hello\n');
      await repo.git('add', 'first.txt');
      const repository = await openRepository(repo.dir);

      const diff = await repository.getDiff(
        { path: 'first.txt', index: 'A' },
        { staged: true },
      );

      expect(diff).toContain('@@ -0,0 +1 @@\n+hello\n');
    });

    it('rejects when the untracked file is gone', async () => {
      const repository = await openRepository(repo.dir);

      await expect(
        repository.getDiff({ path: 'gone.txt', index: '?' }, { staged: false }),
      ).rejects.toThrow('gone.txt');
    });
  });

  describe('commit / amend', () => {
    /** Subjects and changed files of all commits, newest first. */
    const history = () => repo.git('log', '--format=> %s', '--name-only');

    it('commits what is staged and leaves the rest', async () => {
      await repo.write('staged.txt', '');
      await repo.write('unstaged.txt', '');
      await repo.git('add', 'staged.txt');
      const repository = await openRepository(repo.dir);

      await repository.commit('add the staged file');

      expect(await history()).toBe('> add the staged file\n\nstaged.txt\n');
      expect((await repository.getStatus()).files).toMatchObject([
        { path: 'unstaged.txt', index: '?' },
      ]);
    });

    it('takes the message as it is', async () => {
      await repo.write('file.txt', '');
      await repo.git('add', 'file.txt');
      const repository = await openRepository(repo.dir);

      await repository.commit('--amend "quotes" $HOME');

      expect(await repo.git('log', '--format=%s')).toBe(
        '--amend "quotes" $HOME\n',
      );
    });

    it('rejects when nothing is staged', async () => {
      await repo.write('file.txt', '');
      await repo.commitAll('add file');
      const repository = await openRepository(repo.dir);

      await expect(repository.commit('empty')).rejects.toThrow(
        'nothing to commit',
      );
    });

    it('adds what is staged to the last commit', async () => {
      await repo.write('first.txt', '');
      await repo.commitAll('add files');
      await repo.write('forgotten.txt', '');
      await repo.git('add', 'forgotten.txt');
      const repository = await openRepository(repo.dir);

      await repository.amend();

      expect(await history()).toBe('> add files\n\nfirst.txt\nforgotten.txt\n');
    });

    it('rejects amending when there is no commit yet', async () => {
      const repository = await openRepository(repo.dir);

      await expect(repository.amend()).rejects.toThrow(
        'You have nothing to amend',
      );
    });
  });
});
