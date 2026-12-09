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
});
