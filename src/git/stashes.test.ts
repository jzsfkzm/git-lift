import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createTempRepo, type TempRepo } from '../test/temp-repo.js';
import { openRepository, type Repository } from './repository.js';
import { parseStashes } from './stashes.js';

describe('parseStashes', () => {
  it('numbers the stashes and reads branch and message', () => {
    const output = [
      'aaa\x00300\0On main: half-done login form',
      'bbb\x00200\0WIP on feature/x: 1a2b3c4 add: parser',
      'ccc\x00100\0WIP on (no branch): 1a2b3c4 detached work',
      'ddd\x0050\0something else entirely',
      '',
    ].join('\n');

    expect(parseStashes(output)).toEqual([
      {
        ref: 'stash@{0}',
        oid: 'aaa',
        createdAt: 300,
        branch: 'main',
        message: 'half-done login form',
      },
      {
        ref: 'stash@{1}',
        oid: 'bbb',
        createdAt: 200,
        branch: 'feature/x',
        message: 'WIP 1a2b3c4 add: parser',
      },
      {
        ref: 'stash@{2}',
        oid: 'ccc',
        createdAt: 100,
        branch: undefined,
        message: 'WIP 1a2b3c4 detached work',
      },
      {
        ref: 'stash@{3}',
        oid: 'ddd',
        createdAt: 50,
        branch: undefined,
        message: 'something else entirely',
      },
    ]);
  });

  it('rejects output it does not understand', () => {
    expect(() => parseStashes('just one field\n')).toThrow(
      'Unexpected stash record',
    );
  });
});

describe('stash operations', () => {
  let repo: TempRepo;
  let repository: Repository;

  beforeEach(async () => {
    repo = await createTempRepo();
    await repo.write('file.txt', 'one\n');
    await repo.commitAll('first commit');
    repository = await openRepository(repo.dir);
  });

  afterEach(async () => {
    await repo.remove();
  });

  const read = (file: string) => readFile(path.join(repo.dir, file), 'utf8');
  const changedPaths = async () =>
    (await repository.getStatus()).files.map((file) => file.path);

  /** Stashes one change to file.txt under the given message. */
  async function stashChange(content: string, message: string) {
    await repo.write('file.txt', content);
    await repository.stash({ message });
  }

  it('has no stashes to begin with', async () => {
    await expect(repository.getStashes()).resolves.toEqual([]);
  });

  describe('stash', () => {
    it('puts tracked changes away and lists them, newest first', async () => {
      await stashChange('two\n', 'older');
      await stashChange('three\n', 'newer');

      await expect(read('file.txt')).resolves.toBe('one\n');
      expect(await repository.getStashes()).toMatchObject([
        { ref: 'stash@{0}', branch: 'main', message: 'newer' },
        { ref: 'stash@{1}', branch: 'main', message: 'older' },
      ]);
    });

    it('describes a stash without a message by the commit it is based on', async () => {
      await repo.write('file.txt', 'two\n');

      await repository.stash();

      expect(await repository.getStashes()).toMatchObject([
        {
          branch: 'main',
          message: expect.stringMatching(/^WIP [0-9a-f]+ first commit$/),
        },
      ]);
    });

    it('leaves new files alone unless asked to include them', async () => {
      await repo.write('file.txt', 'two\n');
      await repo.write('new.txt', '');

      await repository.stash();
      expect(await changedPaths()).toEqual(['new.txt']);

      await repository.stash({ includeUntracked: true });
      expect(await changedPaths()).toEqual([]);
    });

    it('rejects when there is nothing to stash', async () => {
      await expect(repository.stash()).rejects.toThrow(
        'No local changes to stash',
      );

      await stashChange('two\n', 'only one');
      await expect(repository.stash()).rejects.toThrow(
        'No local changes to stash',
      );
      expect(await repository.getStashes()).toHaveLength(1);
    });
  });

  describe('applyStash / popStash / dropStash', () => {
    beforeEach(async () => {
      await stashChange('older\n', 'older');
      await stashChange('newer\n', 'newer');
    });

    const messages = async () =>
      (await repository.getStashes()).map((stash) => stash.message);

    it('applies a stash and keeps it', async () => {
      const [, older] = await repository.getStashes();

      await repository.applyStash(older!);

      await expect(read('file.txt')).resolves.toBe('older\n');
      expect(await messages()).toEqual(['newer', 'older']);
    });

    it('pops a stash: applies it and removes it', async () => {
      const [, older] = await repository.getStashes();

      await repository.popStash(older!);

      await expect(read('file.txt')).resolves.toBe('older\n');
      expect(await messages()).toEqual(['newer']);
    });

    it('drops a stash without applying it', async () => {
      const [newer] = await repository.getStashes();

      await repository.dropStash(newer!);

      await expect(read('file.txt')).resolves.toBe('one\n');
      expect(await messages()).toEqual(['older']);
    });

    it('refuses to pop or drop when the list has shifted', async () => {
      const [newer] = await repository.getStashes();
      await stashChange('newest\n', 'newest');

      // `stash@{0}` now addresses a different stash than the one listed.
      await expect(repository.dropStash(newer!)).rejects.toThrow(
        'The stash list has changed',
      );
      await expect(repository.popStash(newer!)).rejects.toThrow(
        'The stash list has changed',
      );
      expect(await messages()).toEqual(['newest', 'newer', 'older']);
    });

    it('rejects applying a stash that conflicts with local changes', async () => {
      const [newer] = await repository.getStashes();
      await repo.write('file.txt', 'uncommitted\n');

      await expect(repository.applyStash(newer!)).rejects.toThrow('file.txt');
      await expect(read('file.txt')).resolves.toBe('uncommitted\n');
    });
  });

  describe('getStashDiff', () => {
    it('returns the stashed changes, new files included', async () => {
      await repo.write('file.txt', 'two\n');
      await repo.write('new.txt', 'brand new\n');
      await repository.stash({ includeUntracked: true });
      const [stash] = await repository.getStashes();

      const diff = await repository.getStashDiff(stash!);

      expect(diff).toContain('--- a/file.txt\n+++ b/file.txt\n');
      expect(diff).toContain('-one\n+two\n');
      expect(diff).toContain('+++ b/new.txt\n');
      expect(diff).toContain('+brand new\n');
    });
  });
});
